import json
import shutil
import time
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient

from app.agents import investigator, planner, run_store
from app.agents.run_store import RunStore
from app.config import BACKEND_DIR
from app.main import create_app
from app.schemas.documents import DocumentResult, PersonStatement
from app.schemas.vision import VisionObservation, VisionResult
from app.services import document_service, vision_service

CASE_02_PATH = BACKEND_DIR / "data" / "cases" / "case_02.json"
CASE_03_PATH = BACKEND_DIR / "data" / "cases" / "case_03.json"
SOURCE_CASES_DIR = BACKEND_DIR / "data" / "cases"


def _sample_fir_result() -> DocumentResult:
    return DocumentResult(
        statements=[
            PersonStatement(
                party="DRIVER_A",
                claimed_speed_kmh=25.0,
                speed_unit_stated="kmh",
                speed_reference="BEFORE_BRAKING",
                brake_point_m=15.0,
                brake_unit_stated="m",
                signal_claim="green",
                own_vehicle_zone="front_bumper",
                other_vehicle_zone="rear_bumper",
                own_vehicle_zone_text="front bumper",
                other_vehicle_zone_text="rear bumper",
                source_quote=(
                    "I was approaching the signal on a green light at 25 km/h, "
                    "braked 15 m before impact when Vehicle B stopped abruptly ahead "
                    "of me without hazard lights. My front bumper hit the rear bumper of Vehicle B."
                ),
                source_language="en",
                quote_verified=True,
            ),
            PersonStatement(
                party="DRIVER_B",
                claimed_speed_kmh=None,
                speed_unit_stated="unstated",
                speed_reference="UNSPECIFIED",
                brake_point_m=None,
                brake_unit_stated="unstated",
                signal_claim=None,
                own_vehicle_zone="rear_bumper",
                other_vehicle_zone=None,
                own_vehicle_zone_text="rear bumper",
                other_vehicle_zone_text=None,
                source_quote=(
                    "I slowed down due to traffic ahead and felt an impact from behind "
                    "on my rear bumper."
                ),
                source_language="en",
                quote_verified=True,
            ),
        ],
        extraction_status="COMPLETED",
        ambiguity_notes=[],
        cached=False,
    )


def _mock_vision_ok(
    _path: str | Path,
    vehicle_label: str,
    image_id: str | int,
    **_kwargs: object,
) -> VisionResult:
    zone = "front_bumper" if vehicle_label == "vehicle_a" else "rear_bumper"
    return VisionResult(
        observations=[
            VisionObservation(
                damage_zone=zone,  # type: ignore[arg-type]
                additional_zones=[],
                severity="moderate",
                description=f"Visible damage on {zone}.",
                model_confidence=0.9,
                image_id=str(image_id),
                vehicle_label=vehicle_label,  # type: ignore[arg-type]
            )
        ],
        extraction_status="COMPLETED",
        notes=[],
        cached=False,
    )


def _parse_summary_from_prompt(contents: str) -> dict:
    marker = "Current investigation state summary:\n"
    idx = contents.find(marker)
    assert idx != -1, f"Prompt missing state summary marker: {contents}"
    return json.loads(contents[idx + len(marker) :])


def _make_state_aware_llm_client() -> MagicMock:
    """Simulated autonomous LLM planner that adapts action order based on state_summary."""
    client = MagicMock()

    def _generate_content(*, contents: str, **_kwargs: object) -> SimpleNamespace:
        summary = _parse_summary_from_prompt(contents)
        done = (
            set(summary["completed_actions"])
            | set(summary["skipped_actions"])
            | set(summary["failed_actions"])
        )
        blocked = set(summary["blocked_actions"].keys())
        has_photos = bool(summary["has_photos"])
        retrying = summary["retrying_actions"]

        if retrying:
            act = retrying[0]
            why = f"Retry recoverable action '{act}' after previous error."
        elif not has_photos and "score_risk" not in done:
            # When no photos exist, prioritize deterministic risk scoring first.
            act = "score_risk"
            why = "No vehicle photos present; evaluate insurer/dashcam risk indicators first."
        elif "run_extraction" not in done:
            act = "run_extraction"
            why = "Extract FIR party claims and damage zones."
        elif has_photos and "run_vision" not in done:
            act = "run_vision"
            why = "Case includes uploaded photos; inspect damage zones next."
        elif "run_physics" not in done:
            act = "run_physics"
            why = "Evaluate skid-to-speed physics from scene measurements."
        elif not has_photos and "run_vision" not in done:
            act = "run_vision"
            why = "Confirm missing-photo skip state explicitly for vision module."
        elif "compare_claim" not in done and "compare_claim" not in blocked:
            act = "compare_claim"
            why = "Compare FIR speed claim against physics output."
        elif "check_damage_match" not in done and "check_damage_match" not in blocked:
            act = "check_damage_match"
            why = "Cross-check FIR damage zones with vision observations."
        elif "score_risk" not in done:
            act = "score_risk"
            why = "Evaluate deterministic party risk scores."
        elif "detect_gaps" not in done:
            act = "detect_gaps"
            why = "Identify missing evidence gaps from updated state."
        elif "draft_evidence_request" not in done:
            act = "draft_evidence_request"
            why = "Draft requests for detected gaps (or skip if none)."
        elif "route_case" not in done:
            act = "route_case"
            why = "Determine final adjuster route from risk, conflicts, and gaps."
        else:
            act = "finish"
            why = "All runnable modules resolved; proceed to critic validation."

        return SimpleNamespace(
            parsed=planner.PlannerDecision(action=act, reason=why),
            text=json.dumps({"action": act, "reason": why}),
        )

    client.models.generate_content.side_effect = _generate_content
    return client


def _assert_structured_trace_complete(run_obj) -> None:
    assert run_obj.trace
    for idx, entry in enumerate(run_obj.trace):
        assert entry.step == idx + 1
        assert entry.state_summary is not None
        assert "case_id" in entry.state_summary
        assert entry.proposed_action
        assert entry.planner_explanation
        assert entry.validation_passed is not None
        assert entry.action
        assert entry.tool_result_summary
        assert entry.tool_ok is not None
        assert entry.next_action
        assert entry.next_action_reason


def test_deterministic_and_autonomous_modes_expose_distinct_labels_and_structured_trace(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result())
    monkeypatch.setattr(vision_service, "analyze_image", _mock_vision_ok)
    monkeypatch.setenv("CACHE_ONLY", "false")

    # 1. DEMO / DETERMINISTIC MODE
    det_run = investigator.run(
        CASE_02_PATH,
        planner_mode="deterministic",
        runs_dir=tmp_path / "det",
    )
    assert det_run.planner_mode == "deterministic"
    assert det_run.mode_label == "DEMO / DETERMINISTIC MODE"
    assert det_run.status == "COMPLETED"
    _assert_structured_trace_complete(det_run)
    for entry in det_run.trace:
        assert entry.execution_mode == "deterministic"
        assert entry.mode_label == "DEMO / DETERMINISTIC MODE"
        assert entry.selection_source == "DETERMINISTIC_SEQUENCE"
        assert "no llm" in (entry.planner_explanation or "").lower()

    # 2. AUTONOMOUS / LLM PLANNER MODE
    llm_client = _make_state_aware_llm_client()
    llm_run = investigator.run(
        CASE_02_PATH,
        planner_client=llm_client,
        planner_mode="llm",
        planner_cache_dir=tmp_path / "cache_02",
        runs_dir=tmp_path / "llm",
    )
    assert llm_run.planner_mode == "llm"
    assert llm_run.mode_label == "AUTONOMOUS / LLM PLANNER MODE"
    assert llm_run.status == "COMPLETED"
    assert llm_client.models.generate_content.call_count > 0
    _assert_structured_trace_complete(llm_run)
    for entry in llm_run.trace:
        assert entry.execution_mode == "llm"
        assert entry.mode_label == "AUTONOMOUS / LLM PLANNER MODE"
        assert entry.selection_source == "LLM_STRUCTURED_OUTPUT"
        assert entry.validation_passed is True
    assert llm_run.trace[-1].next_action == "finish"


def test_autonomous_mode_selects_different_valid_actions_for_different_case_states(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result())
    monkeypatch.setattr(vision_service, "analyze_image", _mock_vision_ok)
    monkeypatch.setenv("PLANNER_MODE", "llm")
    monkeypatch.setenv("CACHE_ONLY", "false")

    # Case A: CASE_02 (has photos, skid measurement, conflicting speed claim, high risk)
    client_a = _make_state_aware_llm_client()
    run_with_photos_and_conflict = investigator.run(
        CASE_02_PATH,
        planner_client=client_a,
        planner_mode="llm",
        planner_cache_dir=tmp_path / "cache_a",
        runs_dir=tmp_path / "runs_a",
    )

    # Case B: CASE_03 (no photos, missing skid measurement)
    client_b = _make_state_aware_llm_client()
    run_missing_skid_and_photos = investigator.run(
        CASE_03_PATH,
        planner_client=client_b,
        planner_mode="llm",
        planner_cache_dir=tmp_path / "cache_b",
        runs_dir=tmp_path / "runs_b",
    )

    seq_a = [e.action for e in run_with_photos_and_conflict.trace]
    seq_b = [e.action for e in run_missing_skid_and_photos.trace]
    assert seq_a != seq_b
    assert seq_a[0] == "run_extraction"
    assert seq_b[0] == "score_risk"
    assert run_with_photos_and_conflict.status == "COMPLETED"
    assert run_missing_skid_and_photos.status == "COMPLETED"
    assert run_with_photos_and_conflict.route.route == "ROUTE_TO_SIU_ADJUSTER"
    assert run_missing_skid_and_photos.route.route == "STANDARD_ADJUSTER_REVIEW"


def test_conditional_examples_in_autonomous_and_resume_workflows(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result())
    monkeypatch.setenv("PLANNER_MODE", "llm")
    monkeypatch.setenv("CACHE_ONLY", "false")

    # 1. Missing skid measurement + 4. New measurement supplied after investigation
    runs_dir = tmp_path / "runs_cond"
    initial = investigator.run(
        CASE_03_PATH,
        planner_client=_make_state_aware_llm_client(),
        planner_mode="llm",
        planner_cache_dir=tmp_path / "cache_init",
        runs_dir=runs_dir,
    )
    assert "run_physics" in initial.skipped_actions
    assert initial.physics is not None and initial.physics.status == "NOT_RUN"
    assert any(g.gap_id == "MISSING_SKID_LENGTH" for g in initial.gaps)

    resumed = investigator.resume(
        CASE_03_PATH,
        {"measurements": {"skid_length_m": 18.0, "skid_owner": "VEHICLE_A"}},
        planner_client=_make_state_aware_llm_client(),
        planner_mode="llm",
        planner_cache_dir=tmp_path / "cache_resume",
        runs_dir=runs_dir,
    )
    assert resumed.physics is not None and resumed.physics.status == "COMPLETED"
    # 2. Conflicting evidence detected after supplying measurement
    assert any(f.is_conflict and f.kind == "SPEED_CONFLICT" for f in resumed.findings)
    assert "CONFLICT_DETECTED" in resumed.route.reason_codes

    # 5. Retry after a transient error -> recovers to COMPLETED
    flaky_calls = 0

    def _transient_once(path: str | Path, vehicle_label: str, image_id: str | int, **_kw: object) -> VisionResult:
        nonlocal flaky_calls
        flaky_calls += 1
        if flaky_calls == 1:
            raise RuntimeError("Transient 503 Vision API error")
        return _mock_vision_ok(path, vehicle_label, image_id)

    monkeypatch.setattr(vision_service, "analyze_image", _transient_once)
    retried_run = investigator.run(
        CASE_02_PATH,
        planner_client=_make_state_aware_llm_client(),
        planner_mode="llm",
        planner_cache_dir=tmp_path / "cache_retry",
        runs_dir=tmp_path / "runs_retry",
    )
    vision_trace = [e for e in retried_run.trace if e.action == "run_vision"]
    assert [e.outcome for e in vision_trace] == ["RETRYING", "COMPLETED"]
    assert vision_trace[0].next_action == "run_vision"
    assert vision_trace[0].retry_reason is not None
    assert retried_run.status == "COMPLETED"

    # 3. Failed vision API request permanently -> PARTIAL with preserved outputs
    monkeypatch.setattr(
        vision_service,
        "analyze_image",
        lambda *_a, **_kw: VisionResult(observations=[], extraction_status="FAILED", notes=["Vision API 500"]),
    )
    failed_vision_run = investigator.run(
        CASE_02_PATH,
        planner_client=_make_state_aware_llm_client(),
        planner_mode="llm",
        planner_cache_dir=tmp_path / "cache_fail_vis",
        runs_dir=tmp_path / "runs_fail_vis",
    )
    assert failed_vision_run.status == "PARTIAL"
    assert "run_vision" in failed_vision_run.failed_actions
    assert failed_vision_run.route is not None
    _assert_structured_trace_complete(failed_vision_run)


def test_api_propagates_planner_mode_and_demo_mode_enforces_deterministic(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    cases_dir = tmp_path / "cases"
    runs_dir = tmp_path / "runs"
    cases_dir.mkdir(parents=True, exist_ok=True)
    runs_dir.mkdir(parents=True, exist_ok=True)
    for src in SOURCE_CASES_DIR.glob("*.json"):
        shutil.copy2(src, cases_dir / src.name)

    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result())
    monkeypatch.setattr(vision_service, "analyze_image", _mock_vision_ok)

    store = RunStore(cases_dir=cases_dir, runs_dir=runs_dir)
    monkeypatch.setattr(run_store, "default_run_store", store)
    app = create_app(init_db=False)

    with TestClient(app, raise_server_exceptions=False) as client:
        # Request explicit deterministic mode
        monkeypatch.setenv("DEMO_MODE", "false")
        monkeypatch.setenv("CACHE_ONLY", "true")
        res_det = client.post("/api/runs/CASE_02/start?planner_mode=deterministic")
        assert res_det.status_code == 200
        assert res_det.json()["planner_mode"] == "deterministic"
        assert res_det.json()["mode_label"] == "DEMO / DETERMINISTIC MODE"

        for _ in range(250):
            polled = client.get("/api/runs/CASE_02")
            if polled.status_code == 200 and polled.json()["status"] != "RUNNING":
                break
            time.sleep(0.02)
        det_body = client.get("/api/runs/CASE_02").json()
        assert det_body["status"] != "RUNNING"
        assert det_body["planner_mode"] == "deterministic"
        assert det_body["mode_label"] == "DEMO / DETERMINISTIC MODE"
        assert det_body["trace"][0]["selection_source"] == "DETERMINISTIC_SEQUENCE"

        # Request explicit llm mode when DEMO_MODE=false (falls back safely without API key, labelled honestly)
        res_llm = client.post("/api/runs/CASE_03/start?planner_mode=llm")
        assert res_llm.status_code == 200
        assert res_llm.json()["planner_mode"] == "llm"
        assert res_llm.json()["mode_label"] == "AUTONOMOUS / LLM PLANNER MODE"

        for _ in range(250):
            polled = client.get("/api/runs/CASE_03")
            if polled.status_code == 200 and polled.json()["status"] != "RUNNING":
                break
            time.sleep(0.02)
        llm_body = client.get("/api/runs/CASE_03").json()
        assert llm_body["status"] != "RUNNING"
        assert llm_body["planner_mode"] == "llm"
        assert llm_body["mode_label"] == "AUTONOMOUS / LLM PLANNER MODE"

        # DEMO_MODE=true forces deterministic even if ?planner_mode=llm is passed
        monkeypatch.setenv("DEMO_MODE", "true")
        res_forced = client.post("/api/runs/CASE_02/start?planner_mode=llm")
        assert res_forced.status_code == 200
        assert res_forced.json()["planner_mode"] == "deterministic"
        assert res_forced.json()["mode_label"] == "DEMO / DETERMINISTIC MODE"
