import json
import shutil
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.agents import run_store
from app.agents.run_store import RunStore
from app.agents.state import AgentRun
from app.config import BACKEND_DIR
from app.main import create_app

SOURCE_CASES_DIR = BACKEND_DIR / "data" / "cases"
CASE_02_RUN_PATH = BACKEND_DIR / "data" / "runs" / "CASE_02.json"


def _load_case_02_run() -> AgentRun:
    return AgentRun.model_validate_json(CASE_02_RUN_PATH.read_text(encoding="utf-8"))


@pytest.fixture()
def review_client(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> tuple[TestClient, RunStore, Path]:
    cases_dir = tmp_path / "cases"
    runs_dir = tmp_path / "runs"
    cases_dir.mkdir(parents=True, exist_ok=True)
    runs_dir.mkdir(parents=True, exist_ok=True)

    for src in SOURCE_CASES_DIR.glob("*.json"):
        shutil.copy2(src, cases_dir / src.name)

    store = RunStore(cases_dir=cases_dir, runs_dir=runs_dir)
    store.write_run_atomic(_load_case_02_run())
    monkeypatch.setattr(run_store, "default_run_store", store)

    app = create_app(init_db=False)
    with TestClient(app, raise_server_exceptions=False) as client:
        yield client, store, cases_dir


def test_confirm_pre_existing_damage_updates_score_to_90_and_keeps_siu(
    review_client: tuple[TestClient, RunStore, Path],
) -> None:
    client, store, cases_dir = review_client
    case_02_file = cases_dir / "case_02.json"
    original_case_bytes = case_02_file.read_bytes()

    res = client.post(
        "/api/runs/CASE_02/review",
        json={
            "party": "DRIVER_B",
            "indicator_id": "PRE_EXISTING_DAMAGE",
            "decision": "CONFIRMED",
            "reason": "Visible paint oxidation around rear bumper mount",
        },
    )
    assert res.status_code == 200
    body = res.json()

    assert body["scores"]["DRIVER_B"]["score"] == 90
    assert body["scores"]["DRIVER_A"]["score"] == 0
    assert body["route"]["route"] == "ROUTE_TO_SIU_ADJUSTER"
    assert body["human_review_required"] is True
    assert body["final_claim_decision"] is None

    included_by_id = {ind["id"]: ind for ind in body["scores"]["DRIVER_B"]["included"]}
    assert "PRE_EXISTING_DAMAGE" in included_by_id
    assert included_by_id["PRE_EXISTING_DAMAGE"]["source"] == "reviewer_entered"
    assert (
        included_by_id["PRE_EXISTING_DAMAGE"]["reason"]
        == "Visible paint oxidation around rear bumper mount"
    )

    # Version & audit files written; case file untouched.
    v1_path = store.runs_dir / "CASE_02.v1.json"
    audit_path = store.runs_dir / "CASE_02.audit.json"
    assert v1_path.is_file()
    assert audit_path.is_file()
    assert case_02_file.read_bytes() == original_case_bytes

    v1_run = AgentRun.model_validate_json(v1_path.read_text(encoding="utf-8"))
    assert v1_run.risk["DRIVER_B"].score == 75

    audit = json.loads(audit_path.read_text(encoding="utf-8"))
    assert len(audit) == 1
    entry = audit[0]
    assert entry["actor"] == "demo_user"
    assert entry["role"] == "reviewer"
    assert entry["action"] == "REVIEW_INDICATOR"
    assert entry["party"] == "DRIVER_B"
    assert entry["indicator_id"] == "PRE_EXISTING_DAMAGE"
    assert entry["before"] == {
        "status": "NOT_RAISED",
        "score": 75,
        "route": "ROUTE_TO_SIU_ADJUSTER",
    }
    assert entry["after"] == {
        "status": "CONFIRMED",
        "score": 90,
        "route": "ROUTE_TO_SIU_ADJUSTER",
    }
    assert entry["reason"] == "Visible paint oxidation around rear bumper mount"
    assert entry["rule_version"] == "demo-1"
    assert entry["timestamp"]

    # GET /api/runs/CASE_02 exposes review_history matching audit entries.
    get_res = client.get("/api/runs/CASE_02")
    assert get_res.status_code == 200
    assert get_res.json()["review_history"] == audit


def test_reject_then_confirm_abrupt_stop_updates_score_and_route(
    review_client: tuple[TestClient, RunStore, Path],
) -> None:
    client, store, _cases_dir = review_client

    # Reject ABRUPT_STOP_NO_HAZARD -> 50, route STANDARD_ADJUSTER_REVIEW
    rej = client.post(
        "/api/runs/CASE_02/review",
        json={
            "party": "DRIVER_B",
            "indicator_id": "ABRUPT_STOP_NO_HAZARD",
            "decision": "REJECTED",
            "reason": "Dashcam timestamp does not match scene clock",
            "reviewer": "adjuster_jane",
        },
    )
    assert rej.status_code == 200
    rej_body = rej.json()
    assert rej_body["scores"]["DRIVER_B"]["score"] == 50
    assert rej_body["route"]["route"] == "STANDARD_ADJUSTER_REVIEW"
    assert rej_body["human_review_required"] is True
    assert rej_body["final_claim_decision"] is None

    # Confirm ABRUPT_STOP_NO_HAZARD again -> back to 75, route ROUTE_TO_SIU_ADJUSTER
    conf = client.post(
        "/api/runs/CASE_02/review",
        json={
            "party": "DRIVER_B",
            "indicator_id": "ABRUPT_STOP_NO_HAZARD",
            "decision": "CONFIRMED",
            "reason": "Clock offset verified against GPS log",
            "reviewer": "adjuster_jane",
        },
    )
    assert conf.status_code == 200
    conf_body = conf.json()
    assert conf_body["scores"]["DRIVER_B"]["score"] == 75
    assert conf_body["route"]["route"] == "ROUTE_TO_SIU_ADJUSTER"
    assert (store.runs_dir / "CASE_02.v1.json").is_file()
    assert (store.runs_dir / "CASE_02.v2.json").is_file()

    # Marking UNRESOLVED adds 0 and repeating UNRESOLVED returns 409 NO_CHANGE
    unres = client.post(
        "/api/runs/CASE_02/review",
        json={
            "party": "DRIVER_B",
            "indicator_id": "ABRUPT_STOP_NO_HAZARD",
            "decision": "UNRESOLVED",
            "reason": "Awaiting supervisor review of dashcam clip",
        },
    )
    assert unres.status_code == 200
    assert unres.json()["scores"]["DRIVER_B"]["score"] == 50

    unres_dup = client.post(
        "/api/runs/CASE_02/review",
        json={
            "party": "DRIVER_B",
            "indicator_id": "ABRUPT_STOP_NO_HAZARD",
            "decision": "UNRESOLVED",
            "reason": "Still awaiting supervisor review",
        },
    )
    assert unres_dup.status_code == 409
    assert unres_dup.json()["error_code"] == "NO_CHANGE"


def test_record_derived_indicator_not_confirmable_when_unraised(
    review_client: tuple[TestClient, RunStore, Path],
) -> None:
    client, store, _cases_dir = review_client

    res = client.post(
        "/api/runs/CASE_02/review",
        json={
            "party": "DRIVER_A",
            "indicator_id": "POLICY_NEW",
            "decision": "CONFIRMED",
            "reason": "Trying to confirm unraised record indicator",
        },
    )
    assert res.status_code == 422
    assert res.json()["error_code"] == "INDICATOR_NOT_CONFIRMABLE"
    assert not (store.runs_dir / "CASE_02.audit.json").exists()
    assert list(store.runs_dir.glob("CASE_02.v*.json")) == []

    # Rejecting a record-derived indicator is permitted, but still cannot be confirmed later.
    rej = client.post(
        "/api/runs/CASE_02/review",
        json={
            "party": "DRIVER_A",
            "indicator_id": "POLICY_NEW",
            "decision": "REJECTED",
            "reason": "Record confirms policy is seasoned over 1 year",
        },
    )
    assert rej.status_code == 200
    assert rej.json()["scores"]["DRIVER_A"]["score"] == 0
    assert rej.json()["scores"]["DRIVER_B"]["score"] == 75

    conf_after = client.post(
        "/api/runs/CASE_02/review",
        json={
            "party": "DRIVER_A",
            "indicator_id": "POLICY_NEW",
            "decision": "CONFIRMED",
            "reason": "Attempting to confirm reviewer-rejected record indicator",
        },
    )
    assert conf_after.status_code == 422
    assert conf_after.json()["error_code"] == "INDICATOR_NOT_CONFIRMABLE"


def test_validation_422_unknown_case_404_and_no_change_or_running_409(
    review_client: tuple[TestClient, RunStore, Path],
) -> None:
    client, store, _cases_dir = review_client

    # Validation errors -> 422 with {"error_code", "message"}
    for bad_payload in (
        {
            "party": "DRIVER_B",
            "indicator_id": "PRE_EXISTING_DAMAGE",
            "decision": "CONFIRMED",
            "reason": "shrt",
        },
        {
            "party": "DRIVER_B",
            "indicator_id": "PRE_EXISTING_DAMAGE",
            "decision": "CONFIRMED",
            "reason": "    ",
        },
        {
            "party": "DRIVER_B",
            "indicator_id": "UNKNOWN_FLAG",
            "decision": "CONFIRMED",
            "reason": "Valid reason length",
        },
        {
            "party": "DRIVER_C",
            "indicator_id": "PRE_EXISTING_DAMAGE",
            "decision": "CONFIRMED",
            "reason": "Valid reason length",
        },
        {
            "party": "DRIVER_B",
            "indicator_id": "PRE_EXISTING_DAMAGE",
            "decision": "APPROVE",
            "reason": "Valid reason length",
        },
    ):
        bad_res = client.post("/api/runs/CASE_02/review", json=bad_payload)
        assert bad_res.status_code == 422
        err = bad_res.json()
        assert err["error_code"] == "VALIDATION_ERROR"
        assert "message" in err

    # Unchanged decision -> 409 NO_CHANGE, writes nothing
    no_change = client.post(
        "/api/runs/CASE_02/review",
        json={
            "party": "DRIVER_B",
            "indicator_id": "ABRUPT_STOP_NO_HAZARD",
            "decision": "CONFIRMED",
            "reason": "Already confirmed by agent",
        },
    )
    assert no_change.status_code == 409
    assert no_change.json()["error_code"] == "NO_CHANGE"
    assert not (store.runs_dir / "CASE_02.audit.json").exists()
    assert list(store.runs_dir.glob("CASE_02.v*.json")) == []

    # Unknown case -> 404 CASE_NOT_FOUND
    unknown_res = client.post(
        "/api/runs/CASE_UNKNOWN/review",
        json={
            "party": "DRIVER_B",
            "indicator_id": "PRE_EXISTING_DAMAGE",
            "decision": "CONFIRMED",
            "reason": "Valid reason length",
        },
    )
    assert unknown_res.status_code == 404
    assert unknown_res.json()["error_code"] == "CASE_NOT_FOUND"

    # Missing run -> 409
    missing_res = client.post(
        "/api/runs/CASE_03/review",
        json={
            "party": "DRIVER_B",
            "indicator_id": "PRE_EXISTING_DAMAGE",
            "decision": "CONFIRMED",
            "reason": "Valid reason length",
        },
    )
    assert missing_res.status_code == 409

    # RUNNING run -> 409
    store.write_run_atomic(
        AgentRun(run_id="running-1", status="RUNNING", case_id="CASE_03")
    )
    running_res = client.post(
        "/api/runs/CASE_03/review",
        json={
            "party": "DRIVER_B",
            "indicator_id": "PRE_EXISTING_DAMAGE",
            "decision": "CONFIRMED",
            "reason": "Valid reason length",
        },
    )
    assert running_res.status_code == 409
    assert running_res.json()["error_code"] == "RUN_IN_PROGRESS"


def test_driver_a_decision_never_changes_driver_b_score(
    review_client: tuple[TestClient, RunStore, Path],
) -> None:
    client, _store, _cases_dir = review_client

    res = client.post(
        "/api/runs/CASE_02/review",
        json={
            "party": "DRIVER_A",
            "indicator_id": "ABRUPT_STOP_NO_HAZARD",
            "decision": "CONFIRMED",
            "reason": "Reviewer confirmed abrupt stop cue for Driver A",
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["scores"]["DRIVER_A"]["score"] == 25
    assert body["scores"]["DRIVER_B"]["score"] == 75
    assert body["route"]["route"] == "ROUTE_TO_SIU_ADJUSTER"
