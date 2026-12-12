import io
import json
import shutil
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient
from pypdf import PdfReader

from app.agents import critic, investigator, planner, run_store, tools
from app.agents.run_store import RunStore
from app.agents.state import AgentRun, AgentState, Finding
from app.config import BACKEND_DIR, settings
from app.main import create_app
from app.schemas.documents import DocumentResult, PersonStatement
from app.schemas.vision import VisionObservation, VisionResult
from app.services import document_service, report_service, vision_service
from app.services.risk_engine import EvaluatedIndicator, RiskScoreResult
from app.services.routing_engine import RoutingResult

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


def _extract_pdf_text(pdf_bytes: bytes) -> str:
    reader = PdfReader(io.BytesIO(pdf_bytes))
    return " ".join((page.extract_text() or "") for page in reader.pages)


def test_fir_extraction_failure_marks_failed_preserves_other_modules_and_blocks_comparisons(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls = 0

    def _failing_extract(*_args: object, **_kwargs: object) -> DocumentResult:
        nonlocal calls
        calls += 1
        return DocumentResult(
            statements=[],
            extraction_status="FAILED",
            ambiguity_notes=["Simulated Gemini timeout"],
            cached=False,
        )

    monkeypatch.setattr(document_service, "extract_facts", _failing_extract)
    monkeypatch.setattr(vision_service, "analyze_image", _mock_vision_ok)

    result = investigator.run(
        CASE_02_PATH,
        planner_mode="deterministic",
        runs_dir=tmp_path / "runs",
    )

    # Bounded retry: attempted twice (RETRYING -> FAILED), never indefinitely.
    assert calls == 2
    extraction_entries = [e for e in result.trace if e.action == "run_extraction"]
    assert [e.status for e in extraction_entries] == ["RETRYING", "FAILED"]
    assert [e.outcome for e in extraction_entries] == ["RETRYING", "FAILED"]

    # Run cannot be marked COMPLETED even though route_case ran; core extraction failure -> FAILED.
    assert result.status == "FAILED"
    assert result.needs_human_attention is True
    assert "run_extraction" in result.failed_actions
    assert "run_extraction" not in result.completed_actions
    assert result.action_outcomes["run_extraction"] == "FAILED"

    # Comparison and damage matching must not fabricate outputs without FIR facts.
    assert result.facts is None
    assert result.findings == []
    assert result.damage_matches == []
    assert "compare_claim" not in result.completed_actions
    assert "check_damage_match" not in result.completed_actions

    # Independent deterministic & vision modules are preserved.
    assert len(result.observations) == 2
    assert result.physics is not None and result.physics.status == "COMPLETED"
    assert result.risk["DRIVER_B"].score == 75
    assert any(g.gap_id == "MISSING_FIR" for g in result.gaps)
    assert any(r.gap_id == "MISSING_FIR" for r in result.drafted_requests)
    assert result.route is not None
    assert result.critic_issues


def test_vision_failure_with_bounded_retry_produces_partial_and_preserves_other_results(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    vision_calls = 0

    def _failing_vision(*_args: object, **_kwargs: object) -> VisionResult:
        nonlocal vision_calls
        vision_calls += 1
        return VisionResult(
            observations=[],
            extraction_status="FAILED",
            notes=["Simulated vision service error"],
            cached=False,
        )

    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result())
    monkeypatch.setattr(vision_service, "analyze_image", _failing_vision)

    result = investigator.run(
        CASE_02_PATH,
        planner_mode="deterministic",
        runs_dir=tmp_path / "runs",
    )

    # 2 photos per attempt * 2 attempts (1 initial + 1 bounded retry) = 4 calls.
    assert vision_calls == 4
    vision_entries = [e for e in result.trace if e.action == "run_vision"]
    assert [e.status for e in vision_entries] == ["RETRYING", "FAILED"]
    assert result.action_outcomes["run_vision"] == "FAILED"
    assert "run_vision" in result.failed_actions
    assert "run_vision" not in result.completed_actions

    # Supplementary module failure -> PARTIAL, preserving extraction, physics, comparison, risk, routing.
    assert result.status == "PARTIAL"
    assert result.needs_human_attention is True
    assert result.facts is not None and result.facts.extraction_status == "COMPLETED"
    assert result.physics is not None and result.physics.status == "COMPLETED"
    assert len(result.findings) == 1 and result.findings[0].is_conflict is True
    assert result.risk["DRIVER_B"].score == 75
    assert result.route is not None and result.route.route == "ROUTE_TO_SIU_ADJUSTER"
    assert {g.gap_id for g in result.gaps} >= {
        "VISION_UNVERIFIED_VEHICLE_A",
        "VISION_UNVERIFIED_VEHICLE_B",
    }
    assert any("run_vision" in issue for issue in result.critic_issues)


def test_recoverable_action_recovers_within_retry_limit_and_non_recoverable_does_not_retry(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    attempts = 0

    def _flaky_vision(
        path: str | Path,
        vehicle_label: str,
        image_id: str | int,
        **_kwargs: object,
    ) -> VisionResult:
        nonlocal attempts
        attempts += 1
        # Fail first run_vision call on first photo, succeed on retry.
        if attempts == 1:
            raise RuntimeError("Transient connection reset")
        return _mock_vision_ok(path, vehicle_label, image_id)

    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result())
    monkeypatch.setattr(vision_service, "analyze_image", _flaky_vision)

    recovered = investigator.run(
        CASE_02_PATH,
        planner_mode="deterministic",
        runs_dir=tmp_path / "runs_ok",
    )
    vision_entries = [e for e in recovered.trace if e.action == "run_vision"]
    assert [e.outcome for e in vision_entries] == ["RETRYING", "COMPLETED"]
    assert recovered.status == "COMPLETED"
    assert recovered.failed_actions == []
    assert recovered.needs_human_attention is False

    # Non-recoverable failure (missing FIR file) must NOT retry.
    bad_case = json.loads(CASE_03_PATH.read_text(encoding="utf-8"))
    bad_case["evidence"]["fir_text_file"] = "data/fir_samples/does_not_exist.txt"
    bad_case_path = tmp_path / "missing_fir_case.json"
    bad_case_path.write_text(json.dumps(bad_case), encoding="utf-8")

    non_rec = investigator.run(
        bad_case_path,
        planner_mode="deterministic",
        runs_dir=tmp_path / "runs_nonrec",
    )
    ext_entries = [e for e in non_rec.trace if e.action == "run_extraction"]
    assert len(ext_entries) == 1
    assert ext_entries[0].outcome == "FAILED"
    assert non_rec.status == "FAILED"


def test_physics_intentionally_skipped_due_to_missing_measurements_not_treated_as_failure(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result())

    result = investigator.run(
        CASE_03_PATH,
        planner_mode="deterministic",
        runs_dir=tmp_path / "runs",
    )

    assert result.status == "COMPLETED"
    assert result.needs_human_attention is False
    assert result.failed_actions == []
    assert "run_physics" in result.skipped_actions
    assert "run_physics" not in result.failed_actions
    assert result.action_outcomes["run_physics"] == "SKIPPED"

    physics_entries = [e for e in result.trace if e.action == "run_physics"]
    assert len(physics_entries) == 1
    assert physics_entries[0].status == "SKIPPED"
    assert physics_entries[0].outcome == "SKIPPED"
    assert result.physics is not None
    assert result.physics.status == "NOT_RUN"
    assert result.physics.reason == "MISSING_MEASUREMENT"


def test_comparison_attempted_without_extracted_facts_is_rejected_by_tool_planner_and_critic(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # 1. Direct tool call without facts
    no_facts_state = AgentState(case_id="CASE_NO_FACTS")
    tool_res = tools.compare_claim(no_facts_state)
    assert tool_res.ok is False
    assert tool_res.outcome == "FAILED"
    assert tool_res.status_label == "MISSING_PREREQUISITE"
    assert tool_res.data == {}

    # 2. Direct tool call when facts has extraction_status == "FAILED"
    failed_facts_state = AgentState(
        case_id="CASE_FAILED_FACTS",
        facts=DocumentResult(statements=[], extraction_status="FAILED", ambiguity_notes=["err"]),
    )
    failed_res = tools.compare_claim(failed_facts_state)
    assert failed_res.ok is False
    assert failed_res.status_label == "MISSING_PREREQUISITE"

    # 3. LLM planner proposing compare_claim before run_extraction is rejected & falls back
    monkeypatch.setenv("PLANNER_MODE", "llm")
    monkeypatch.setenv("CACHE_ONLY", "false")
    client = MagicMock()
    client.models.generate_content.return_value = SimpleNamespace(
        parsed=planner.PlannerDecision(action="compare_claim", reason="Skip straight to compare."),
        text=json.dumps({"action": "compare_claim", "reason": "Skip straight to compare."}),
    )
    decision = planner.choose_next_action(
        AgentState(case_id="CASE_PLAN"),
        client=client,
        cache_dir=tmp_path / "cache",
    )
    assert decision.action == "run_extraction"
    assert "unmet prerequisites" in decision.reason

    # 4. Critic rejects findings present without valid extracted facts even if route_case ran
    bad_critic_state = AgentState(
        case_id="CASE_02",
        case_input=json.loads(CASE_02_PATH.read_text(encoding="utf-8")),
        facts=None,
        findings=[
            Finding(
                finding_id="speed_comparison_DRIVER_A",
                party="DRIVER_A",
                kind="SPEED_CONFLICT",
                verdict="BELOW_RANGE",
                is_conflict=True,
                claimed_speed_kmh=25.0,
                source_references=['FIR (DRIVER_A): "quote"', "Measurement: 18m"],
            )
        ],
        route=RoutingResult(
            route="STANDARD_ADJUSTER_REVIEW",
            reason_codes=["CRITICAL_INPUTS_MISSING"],
            human_review_required=True,
            final_claim_decision=None,
        ),
    )
    outcome = critic.evaluate_state(bad_critic_state)
    assert outcome.passed is False
    assert any("without valid extracted fir facts" in i.lower() for i in outcome.issues)


def test_critic_enforces_risk_consistency_and_blocks_completion_even_if_route_ran() -> None:
    case_input = json.loads(CASE_02_PATH.read_text(encoding="utf-8"))
    inconsistent_state = AgentState(
        case_id="CASE_02",
        case_input=case_input,
        facts=_sample_fir_result(),
        observations=[
            VisionObservation(
                damage_zone="front_bumper",
                severity="moderate",
                description="Front bumper dent.",
                image_id="img1",
                vehicle_label="vehicle_a",
            ),
            VisionObservation(
                damage_zone="rear_bumper",
                severity="moderate",
                description="Rear bumper dent.",
                image_id="img2",
                vehicle_label="vehicle_b",
            ),
        ],
        physics=tools.run_physics(AgentState(case_id="CASE_02", case_input=case_input)).data["physics"],
        risk={
            "DRIVER_A": RiskScoreResult(party="DRIVER_A", score=0),
            # Deliberately inconsistent score: 90 instead of 25 from included indicator.
            "DRIVER_B": RiskScoreResult(
                party="DRIVER_B",
                score=90,
                included=[
                    EvaluatedIndicator(
                        id="POLICY_NEW",
                        weight=25,
                        source="insurer_records",
                        reason="Bound 9 days prior",
                    )
                ],
            ),
        },
        route=RoutingResult(
            route="RECOMMEND_FAST_TRACK_SETTLEMENT_REVIEW",
            reason_codes=["CLEAN_FAST_TRACK_ELIGIBLE"],
            human_review_required=True,
            final_claim_decision=None,
        ),
    )
    outcome = critic.evaluate_state(inconsistent_state)
    assert outcome.passed is False
    assert any("risk score inconsistency" in i.lower() for i in outcome.issues)
    assert any("route mismatch" in i.lower() for i in outcome.issues)


def test_partial_and_full_investigations_propagate_to_api_and_pdf_report(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    cases_dir = tmp_path / "cases"
    runs_dir = tmp_path / "runs"
    reports_dir = tmp_path / "reports"
    cases_dir.mkdir(parents=True, exist_ok=True)
    runs_dir.mkdir(parents=True, exist_ok=True)
    reports_dir.mkdir(parents=True, exist_ok=True)
    for src in SOURCE_CASES_DIR.glob("*.json"):
        shutil.copy2(src, cases_dir / src.name)

    store = RunStore(cases_dir=cases_dir, runs_dir=runs_dir)
    monkeypatch.setattr(run_store, "default_run_store", store)
    monkeypatch.setattr(settings, "reports_dir", reports_dir)

    # 1. Partial run (vision fails, all other modules succeed)
    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result())
    monkeypatch.setattr(
        vision_service,
        "analyze_image",
        lambda *_a, **_kw: VisionResult(observations=[], extraction_status="FAILED", notes=["Vision offline"]),
    )

    partial_run = investigator.run(
        cases_dir / "case_02.json",
        planner_mode="deterministic",
        runs_dir=runs_dir,
        run_id="partial-run-1",
    )
    assert partial_run.status == "PARTIAL"
    store.write_run_atomic(partial_run)

    app = create_app(init_db=False)
    with TestClient(app, raise_server_exceptions=False) as client:
        api_res = client.get("/api/runs/CASE_02")
        assert api_res.status_code == 200
        body = api_res.json()
        assert body["status"] == "PARTIAL"
        assert "run_vision" in body["failed_actions"]
        assert body["action_outcomes"]["run_vision"] == "FAILED"
        assert body["action_outcomes"]["run_extraction"] == "COMPLETED"
        assert body["route"]["route"] == "ROUTE_TO_SIU_ADJUSTER"

        export_res = client.post("/api/runs/CASE_02/export-pdf")
        assert export_res.status_code == 200
        pdf_res = client.get(export_res.json()["download_url"])
        assert pdf_res.status_code == 200
        pdf_text = _extract_pdf_text(pdf_res.content)
        assert "Agent Run Status: PARTIAL" in pdf_text
        assert "Failed Modules: run_vision" in pdf_text
        assert "Module Execution Summary" in pdf_text

    # 2. Full successful run
    monkeypatch.setattr(vision_service, "analyze_image", _mock_vision_ok)
    full_run = investigator.run(
        cases_dir / "case_02.json",
        planner_mode="deterministic",
        runs_dir=runs_dir,
        run_id="full-run-2",
    )
    assert full_run.status == "COMPLETED"
    assert full_run.failed_actions == []
    assert full_run.needs_human_attention is False
    full_pdf = report_service.build_report(full_run)
    assert "Agent Run Status: COMPLETED" in _extract_pdf_text(full_pdf)
