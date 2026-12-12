import json
import os
import shutil
import threading
import time
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.agents import investigator, planner, run_store
from app.agents.run_store import RunStore
from app.agents.state import AgentRun, TraceEntry
from app.config import BACKEND_DIR
from app.main import create_app
from app.services import document_service, vision_service
from app.services.routing_engine import RoutingResult

SOURCE_CASES_DIR = BACKEND_DIR / "data" / "cases"


@pytest.fixture()
def isolated_store(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> tuple[TestClient, RunStore, Path]:
    cases_dir = tmp_path / "cases"
    runs_dir = tmp_path / "runs"
    cases_dir.mkdir(parents=True, exist_ok=True)
    runs_dir.mkdir(parents=True, exist_ok=True)
    for src in SOURCE_CASES_DIR.glob("case_0*.json"):
        shutil.copy2(src, cases_dir / src.name)

    store = RunStore(cases_dir=cases_dir, runs_dir=runs_dir)
    monkeypatch.setattr(run_store, "default_run_store", store)
    app = create_app(init_db=False)
    with TestClient(app, raise_server_exceptions=False) as client:
        yield client, store, cases_dir


def test_list_demo_cases_and_has_run_flag(
    isolated_store: tuple[TestClient, RunStore, Path],
) -> None:
    client, store, _cases_dir = isolated_store

    res = client.get("/api/demo-cases")
    assert res.status_code == 200
    body = res.json()
    assert [item["case_id"] for item in body] == ["CASE_02", "CASE_03"]
    assert all(item["has_run"] is False for item in body)
    assert all(isinstance(item["title"], str) and item["title"] for item in body)

    store.write_run_atomic(AgentRun(run_id="r1", status="COMPLETED", case_id="CASE_02"))
    res_after = client.get("/api/demo-cases")
    assert res_after.status_code == 200
    by_id = {item["case_id"]: item for item in res_after.json()}
    assert by_id["CASE_02"]["has_run"] is True
    assert by_id["CASE_03"]["has_run"] is False


def test_start_returns_immediately_and_duplicate_start_returns_same_run(
    isolated_store: tuple[TestClient, RunStore, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client, store, _cases_dir = isolated_store
    started = threading.Event()
    release = threading.Event()
    call_count = 0

    def _blocking_run(case_path: str | Path, *, runs_dir: Path | None = None, run_id: str | None = None, **_kw: object) -> AgentRun:
        nonlocal call_count
        call_count += 1
        started.set()
        assert release.wait(timeout=5.0)
        return AgentRun(
            run_id=run_id,
            status="COMPLETED",
            case_id="CASE_02",
            case_input=json.loads(Path(case_path).read_text(encoding="utf-8")),
            route=RoutingResult(
                route="ROUTE_TO_SIU_ADJUSTER",
                reason_codes=["HIGH_RISK_SCORE"],
                human_review_required=True,
                final_claim_decision=None,
            ),
        )

    monkeypatch.setattr(investigator, "run", _blocking_run)

    t0 = time.monotonic()
    first = client.post("/api/runs/CASE_02/start")
    elapsed = time.monotonic() - t0
    assert elapsed < 1.0
    assert first.status_code == 200
    first_body = first.json()
    assert first_body["status"] == "RUNNING"
    assert first_body["run_id"]

    assert started.wait(timeout=2.0)
    duplicate = client.post("/api/runs/CASE_02/start")
    assert duplicate.status_code == 200
    assert duplicate.json() == first_body
    assert call_count == 1

    release.set()
    for _ in range(50):
        polled = client.get("/api/runs/CASE_02")
        if polled.status_code == 200 and polled.json()["status"] == "COMPLETED":
            break
        time.sleep(0.02)
    assert client.get("/api/runs/CASE_02").json()["status"] == "COMPLETED"
    assert call_count == 1


def test_get_shows_trace_growing_and_no_partial_json_served(
    isolated_store: tuple[TestClient, RunStore, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client, store, _cases_dir = isolated_store
    step1_written = threading.Event()
    proceed_to_step2 = threading.Event()
    step2_written = threading.Event()
    proceed_to_finish = threading.Event()

    def _stepwise_run(
        case_path: str | Path,
        *,
        runs_dir: Path | None = None,
        run_id: str | None = None,
        **_kw: object,
    ) -> AgentRun:
        case_input = json.loads(Path(case_path).read_text(encoding="utf-8"))
        trace_1 = [
            TraceEntry(
                step=1,
                node="observe",
                action="run_extraction",
                reason="Extract explicitly stated facts and quotes from the FIR text.",
                planner_note="Step 1",
                status="COMPLETED",
                timestamp="2026-12-10T00:00:01+00:00",
            )
        ]
        store.write_run_atomic(
            AgentRun(
                run_id=run_id,
                status="RUNNING",
                case_id="CASE_03",
                case_input=case_input,
                completed_actions=["run_extraction"],
                trace=trace_1,
            )
        )
        step1_written.set()
        assert proceed_to_step2.wait(timeout=5.0)

        trace_2 = trace_1 + [
            TraceEntry(
                step=2,
                node="observe",
                action="run_vision",
                reason="No vehicle photos provided; vision analysis skipped.",
                planner_note="Step 2",
                status="SKIPPED",
                timestamp="2026-12-10T00:00:02+00:00",
            )
        ]
        store.write_run_atomic(
            AgentRun(
                run_id=run_id,
                status="RUNNING",
                case_id="CASE_03",
                case_input=case_input,
                completed_actions=["run_extraction", "run_vision"],
                trace=trace_2,
            )
        )
        step2_written.set()
        assert proceed_to_finish.wait(timeout=5.0)

        return AgentRun(
            run_id=run_id,
            status="COMPLETED",
            case_id="CASE_03",
            case_input=case_input,
            completed_actions=["run_extraction", "run_vision"],
            trace=trace_2,
            route=RoutingResult(
                route="STANDARD_ADJUSTER_REVIEW",
                reason_codes=["CRITICAL_INPUTS_MISSING"],
                human_review_required=True,
                final_claim_decision=None,
            ),
        )

    monkeypatch.setattr(investigator, "run", _stepwise_run)

    start_res = client.post("/api/runs/CASE_03/start")
    assert start_res.status_code == 200

    assert step1_written.wait(timeout=2.0)
    poll1 = client.get("/api/runs/CASE_03")
    assert poll1.status_code == 200
    body1 = poll1.json()
    assert body1["status"] == "RUNNING"
    assert len(body1["trace"]) == 1

    proceed_to_step2.set()
    assert step2_written.wait(timeout=2.0)
    poll2 = client.get("/api/runs/CASE_03")
    assert poll2.status_code == 200
    body2 = poll2.json()
    assert body2["status"] == "RUNNING"
    assert len(body2["trace"]) == 2

    proceed_to_finish.set()
    for _ in range(50):
        poll3 = client.get("/api/runs/CASE_03")
        if poll3.json()["status"] == "COMPLETED":
            break
        time.sleep(0.02)

    final_body = client.get("/api/runs/CASE_03").json()
    assert final_body["status"] == "COMPLETED"
    assert final_body["route"]["route"] == "STANDARD_ADJUSTER_REVIEW"
    assert "scores" in final_body
    assert final_body["human_review_required"] is True
    assert final_body["final_claim_decision"] is None
@pytest.mark.timeout(30)
def test_polling_while_run_is_written_never_serves_partial_json(
    isolated_store: tuple[TestClient, RunStore, Path],
) -> None:
    client, store, cases_dir = isolated_store
    case_input = json.loads((cases_dir / "case_02.json").read_text(encoding="utf-8"))
    store.write_run_atomic(
        AgentRun(run_id="r-atom", status="RUNNING", case_id="CASE_02", case_input=case_input, trace=[])
    )

    total_steps = 20
    writer_done = threading.Event()
    writer_errors: list[str] = []

    def _writer() -> None:
        try:
            for i in range(1, total_steps + 1):
                trace = [
                    TraceEntry(
                        step=k,
                        node="observe",
                        action="run_physics",
                        reason="Calculate the skid-start speed range from the measured skid length.",
                        status="CALCULATED",
                        timestamp="2026-12-10T00:00:00+00:00",
                    )
                    for k in range(1, i + 1)
                ]
                store.write_run_atomic(
                    AgentRun(
                        run_id="r-atom",
                        status="RUNNING" if i < total_steps else "COMPLETED",
                        case_id="CASE_02",
                        case_input=case_input,
                        trace=trace,
                    )
                )
                time.sleep(0.005)
        except Exception as exc:  # report failures instead of hiding them in the thread
            writer_errors.append(repr(exc))
        finally:
            writer_done.set()

    writer = threading.Thread(target=_writer, daemon=True)
    deadline = time.monotonic() + 5.0
    writer.start()

    polls = 0
    last_len = 0
    try:
        while polls < 100 and time.monotonic() < deadline:
            polls += 1
            res = client.get("/api/runs/CASE_02")
            assert res.status_code == 200, f"poll {polls} returned {res.status_code}"
            payload = res.json()  # raises if the body is not valid JSON
            assert payload["case_id"] == "CASE_02"
            length = len(payload["trace"])
            assert length >= last_len, "trace length went backwards"
            last_len = length
            if writer_done.is_set() and length == total_steps:
                break
    finally:
        writer.join(timeout=5.0)

    assert not writer.is_alive(), "writer thread did not finish within 5 s"
    assert writer_errors == []
    assert time.monotonic() < deadline + 5.0

    final = client.get("/api/runs/CASE_02").json()
    assert final["status"] == "COMPLETED"
    assert len(final["trace"]) == total_steps



def test_resume_validates_input_keeps_versions_writes_audit_and_preserves_case_file(
    isolated_store: tuple[TestClient, RunStore, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client, store, cases_dir = isolated_store
    case_03_file = cases_dir / "case_03.json"
    original_case_bytes = case_03_file.read_bytes()

    prior_run = AgentRun(
        run_id="initial-run",
        status="COMPLETED",
        case_id="CASE_03",
        case_input=json.loads(original_case_bytes.decode("utf-8")),
        route=RoutingResult(
            route="STANDARD_ADJUSTER_REVIEW",
            reason_codes=["CRITICAL_INPUTS_MISSING"],
            human_review_required=True,
            final_claim_decision=None,
        ),
    )
    store.write_run_atomic(prior_run)

    # Validation checks
    for bad_body in (
        {"skid_length_m": 0},
        {"skid_length_m": -5.0},
        {"skid_length_m": True},
        {"skid_length_m": "not_a_number"},
        {"skid_length_m": 18.0, "skid_owner": "VEHICLE_C"},
    ):
        bad_res = client.post("/api/runs/CASE_03/resume", json=bad_body)
        assert bad_res.status_code == 422
        err = bad_res.json()
        assert err["error_code"] == "VALIDATION_ERROR"
        assert "Traceback" not in err["message"]

    captured_patches: list[dict] = []

    def _mock_resume(
        case_path: str | Path,
        new_evidence: dict,
        *,
        runs_dir: Path | None = None,
        run_id: str | None = None,
        **_kw: object,
    ) -> AgentRun:
        captured_patches.append(new_evidence)
        merged_input = json.loads(Path(case_path).read_text(encoding="utf-8"))
        merged_input.setdefault("measurements", {}).update(new_evidence["measurements"])
        return AgentRun(
            run_id=run_id,
            status="COMPLETED",
            case_id="CASE_03",
            case_input=merged_input,
            route=RoutingResult(
                route="STANDARD_ADJUSTER_REVIEW",
                reason_codes=["CONFLICT_DETECTED", "CRITICAL_INPUTS_MISSING"],
                human_review_required=True,
                final_claim_decision=None,
            ),
        )

    monkeypatch.setattr(investigator, "resume", _mock_resume)

    res = client.post(
        "/api/runs/CASE_03/resume",
        json={"skid_length_m": 18.0, "skid_owner": "VEHICLE_A"},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "COMPLETED"
    assert body["route"]["reason_codes"] == ["CONFLICT_DETECTED", "CRITICAL_INPUTS_MISSING"]
    assert captured_patches == [{"measurements": {"skid_length_m": 18.0, "skid_owner": "VEHICLE_A"}}]

    # Previous run archived as CASE_03.v1.json; original case file untouched.
    v1_path = store.runs_dir / "CASE_03.v1.json"
    assert v1_path.is_file()
    v1_data = AgentRun.model_validate_json(v1_path.read_text(encoding="utf-8"))
    assert v1_data.run_id == "initial-run"
    assert case_03_file.read_bytes() == original_case_bytes

    # Audit log appended with expected structure.
    audit_path = store.runs_dir / "CASE_03.audit.json"
    assert audit_path.is_file()
    audit_entries = json.loads(audit_path.read_text(encoding="utf-8"))
    assert len(audit_entries) == 1
    assert audit_entries[0]["actor"] == "demo_user"
    assert audit_entries[0]["action"] == "ADD_MEASUREMENT"
    assert audit_entries[0]["before"] == {"skid_owner": "VEHICLE_A"}
    assert audit_entries[0]["after"] == {"skid_owner": "VEHICLE_A", "skid_length_m": 18.0}
    assert audit_entries[0]["timestamp"]

    # Second resume writes CASE_03.v2.json and appends a second audit entry.
    res2 = client.post("/api/runs/CASE_03/resume", json={"skid_length_m": 22.5})
    assert res2.status_code == 200
    assert (store.runs_dir / "CASE_03.v2.json").is_file()
    audit_entries_2 = json.loads(audit_path.read_text(encoding="utf-8"))
    assert len(audit_entries_2) == 2
    assert audit_entries_2[1]["before"] == {"skid_owner": "VEHICLE_A", "skid_length_m": 18.0}
    assert audit_entries_2[1]["after"] == {"skid_owner": "VEHICLE_A", "skid_length_m": 22.5}


def test_unknown_case_returns_case_not_found_without_paths_or_traces(
    isolated_store: tuple[TestClient, RunStore, Path],
) -> None:
    client, _store, _cases_dir = isolated_store

    for method, url, kwargs in (
        ("POST", "/api/runs/CASE_UNKNOWN/start", {}),
        ("GET", "/api/runs/CASE_UNKNOWN", {}),
        ("POST", "/api/runs/CASE_UNKNOWN/resume", {"json": {"skid_length_m": 18.0}}),
        ("GET", "/api/demo-cases/CASE_UNKNOWN/files/c2_teal_sedan.jpg", {}),
    ):
        res = client.request(method, url, **kwargs)
        assert res.status_code == 404
        body = res.json()
        assert body["error_code"] == "CASE_NOT_FOUND"
        assert "message" in body
        assert "Traceback" not in body["message"]
        assert "\\" not in body["message"]
        assert "/" not in body["message"]


def test_file_serving_whitelist_and_rejects_traversal_and_unlisted_files(
    isolated_store: tuple[TestClient, RunStore, Path],
) -> None:
    client, _store, _cases_dir = isolated_store

    # Whitelisted photo in CASE_02 is served.
    ok_res = client.get("/api/demo-cases/CASE_02/files/c2_teal_sedan.jpg")
    assert ok_res.status_code == 200
    assert ok_res.headers["content-type"].startswith("image/jpeg")
    assert len(ok_res.content) > 0

    # Path traversal attempts rejected.
    for bad_path in (
        "/api/demo-cases/CASE_02/files/..%2Fcase_02.json",
        "/api/demo-cases/CASE_02/files/..%2F..%2F.env",
        "/api/demo-cases/CASE_02/files/data/vision_samples/c2_teal_sedan.jpg",
        "/api/demo-cases/CASE_02/files/..%5Ccase_02.json",
    ):
        res = client.get(bad_path)
        assert res.status_code in {400, 404}, f"{bad_path} returned {res.status_code}"
        body = res.json()
        assert set(body.keys()) == {"error_code", "message"}
        assert "Traceback" not in body["message"]

    # Unlisted file and non-photo FIR file rejected.
    for unlisted in ("fir_en_before_braking.txt", "c1_tree_front.jpg", "nonexistent.jpg"):
        res = client.get(f"/api/demo-cases/CASE_02/files/{unlisted}")
        assert res.status_code == 404
        body = res.json()
        assert body["error_code"] == "FILE_NOT_FOUND"

    # CASE_03 has no photos -> rejected.
    res_03 = client.get("/api/demo-cases/CASE_03/files/c2_teal_sedan.jpg")
    assert res_03.status_code == 404
    assert res_03.json()["error_code"] == "FILE_NOT_FOUND"


def test_demo_mode_forces_cache_only_and_deterministic_planner(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("DEMO_MODE", "true")
    monkeypatch.setenv("CACHE_ONLY", "false")
    monkeypatch.setenv("PLANNER_MODE", "llm")

    create_app(init_db=False)

    assert os.environ["CACHE_ONLY"] == "true"
    assert os.environ["PLANNER_MODE"] == "deterministic"
    assert planner.resolve_planner_mode("llm") == "deterministic"
    assert planner._is_cache_only(False) is True
    assert document_service._is_cache_only(None) is True
    assert vision_service._is_cache_only(None) is True


def test_cors_header_present_for_localhost_3000(
    isolated_store: tuple[TestClient, RunStore, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client, _store, _cases_dir = isolated_store

    res = client.get("/api/demo-cases", headers={"Origin": "http://localhost:3000"})
    assert res.status_code == 200
    assert res.headers.get("access-control-allow-origin") == "http://localhost:3000"

    preflight = client.options(
        "/api/runs/CASE_02/start",
        headers={
            "Origin": "http://localhost:3000",
            "Access-Control-Request-Method": "POST",
        },
    )
    assert preflight.status_code == 200
    assert preflight.headers.get("access-control-allow-origin") == "http://localhost:3000"

    # Custom origin via CORS_ORIGINS env var.
    monkeypatch.setenv("CORS_ORIGINS", "http://localhost:3000,http://localhost:5173")
    custom_app = create_app(init_db=False)
    with TestClient(custom_app, raise_server_exceptions=False) as custom_client:
        custom_res = custom_client.get(
            "/api/demo-cases",
            headers={"Origin": "http://localhost:5173"},
        )
        assert custom_res.headers.get("access-control-allow-origin") == "http://localhost:5173"
