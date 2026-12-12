import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from app.agents import critic, investigator, planner, tools
from app.agents.state import AgentRun, AgentState, DraftedRequest, Finding
from app.config import BACKEND_DIR
from app.schemas.documents import DocumentResult, PersonStatement
from app.schemas.vision import VisionObservation, VisionResult
from app.services import document_service, vision_service
from scripts import run_agent

CASE_02_PATH = BACKEND_DIR / "data" / "cases" / "case_02.json"
CASE_03_PATH = BACKEND_DIR / "data" / "cases" / "case_03.json"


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


def _mock_vision_for_case_02(
    path: str | Path,
    vehicle_label: str,
    image_id: str | int,
    **_kwargs: object,
) -> VisionResult:
    zone = "front_bumper" if vehicle_label == "vehicle_a" else "rear_bumper"
    severity = "moderate" if vehicle_label == "vehicle_a" else "minor"
    return VisionResult(
        observations=[
            VisionObservation(
                damage_zone=zone,  # type: ignore[arg-type]
                additional_zones=[],
                severity=severity,  # type: ignore[arg-type]
                description=f"Visible damage on {zone}.",
                model_confidence=0.85,
                image_id=str(image_id),
                vehicle_label=vehicle_label,  # type: ignore[arg-type]
            )
        ],
        extraction_status="COMPLETED",
        notes=[],
        cached=False,
    )


def _mock_llm_planner_client(actions: list[tuple[str, str]]) -> MagicMock:
    client = MagicMock()
    side_effects = [
        SimpleNamespace(
            parsed=planner.PlannerDecision(action=act, reason=why),
            text=json.dumps({"action": act, "reason": why}),
        )
        for act, why in actions
    ]
    client.models.generate_content.side_effect = side_effects
    return client


def test_case_02_end_to_end_findings_scores_route_and_persistence(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result())
    monkeypatch.setattr(vision_service, "analyze_image", _mock_vision_for_case_02)

    runs_dir = tmp_path / "runs"
    result = investigator.run(
        CASE_02_PATH,
        planner_mode="deterministic",
        runs_dir=runs_dir,
    )

    assert isinstance(result, AgentRun)
    assert result.case_id == "CASE_02"
    assert result.physics is not None
    assert result.physics.status == "COMPLETED"
    assert result.physics.speed_range_kmh is not None
    assert result.physics.speed_range_kmh.low == pytest.approx(47.8, abs=0.1)
    assert result.physics.speed_range_kmh.nominal == pytest.approx(56.6, abs=0.1)
    assert result.physics.speed_range_kmh.high == pytest.approx(60.5, abs=0.1)

    conflict_findings = [f for f in result.findings if f.is_conflict]
    assert len(conflict_findings) == 1
    assert conflict_findings[0].party == "DRIVER_A"
    assert conflict_findings[0].verdict == "BELOW_RANGE"
    assert len(conflict_findings[0].source_references) == 2

    assert result.risk["DRIVER_A"].score == 0
    assert result.risk["DRIVER_B"].score == 75
    assert result.gaps == []
    assert result.drafted_requests == []
    assert result.route is not None
    assert result.route.route == "ROUTE_TO_SIU_ADJUSTER"
    assert result.human_review_required is True
    assert result.final_claim_decision is None
    assert result.needs_human_attention is False

    # Review flags list speed conflict even when route is SIU.
    assert any("SPEED_CONFLICT (DRIVER_A)" in flag for flag in result.review_flags)

    # Trace integrity: steps 1..N consecutive and every completed/skipped action appears in trace.
    assert [entry.step for entry in result.trace] == list(range(1, len(result.trace) + 1))
    trace_actions = [entry.action for entry in result.trace]
    for action in result.completed_actions:
        assert action in trace_actions
    assert "draft_evidence_request" in result.skipped_actions
    assert "draft_evidence_request" not in result.completed_actions
    assert "draft_evidence_request" in trace_actions
    draft_entry = next(e for e in result.trace if e.action == "draft_evidence_request")
    assert draft_entry.status == "SKIPPED"
    assert draft_entry.outcome == "SKIPPED"
    assert draft_entry.reason
    assert len(result.completed_actions) + len(result.skipped_actions) == len(result.trace)

    # CASE_02 input has DRIVER_A insurer record as specified.
    assert result.case_input["insurer_records"]["DRIVER_A"] == {
        "policy_days_before_incident": 400,
        "prior_rear_end_claims_24m": 0,
    }

    saved_file = runs_dir / "CASE_02.json"
    assert saved_file.is_file()
    reloaded = AgentRun.model_validate_json(saved_file.read_text(encoding="utf-8"))
    assert reloaded.route is not None
    assert reloaded.route.route == "ROUTE_TO_SIU_ADJUSTER"


def test_case_03_missing_inputs_not_run_gaps_drafts_and_standard_route(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result())

    runs_dir = tmp_path / "runs"
    result = investigator.run(
        CASE_03_PATH,
        planner_mode="deterministic",
        runs_dir=runs_dir,
    )

    assert result.physics is not None
    assert result.physics.status == "NOT_RUN"
    assert result.physics.reason == "MISSING_MEASUREMENT"
    assert result.physics.speed_range_kmh is None

    assert result.risk["DRIVER_B"].score == 0
    assert result.risk["DRIVER_A"].score == 0

    gap_categories = {gap.category for gap in result.gaps}
    assert "skid_length" in gap_categories
    assert "photos" in gap_categories
    assert "insurer_records" in gap_categories
    assert len(result.drafted_requests) == len(result.gaps)
    assert len(result.drafted_requests) > 0

    assert result.route is not None
    assert result.route.route == "STANDARD_ADJUSTER_REVIEW"
    assert result.route.reason_codes == ["CRITICAL_INPUTS_MISSING"]
    assert "DAMAGE_MATCH_NOT_FULL" not in result.route.reason_codes
    assert result.needs_human_attention is False

    # No photos -> check_damage_match records UNKNOWN with reason MISSING_PHOTOS, run_vision SKIPPED.
    assert len(result.damage_matches) == 2
    for dm in result.damage_matches:
        assert dm.status == "UNKNOWN"
        assert dm.match == "UNKNOWN"
        assert dm.reason == "MISSING_PHOTOS"
    dmg_entry = next(e for e in result.trace if e.action == "check_damage_match")
    assert dmg_entry.status == "UNKNOWN"
    assert "MISSING_PHOTOS" in dmg_entry.reason
    vision_entry = next(e for e in result.trace if e.action == "run_vision")
    assert vision_entry.status == "SKIPPED"
    assert vision_entry.reason

    # No invented numbers in drafted requests (verified by critic too).
    critic_outcome = critic.evaluate_state(
        AgentState(
            case_id=result.case_id,
            case_input=result.case_input,
            facts=result.facts,
            observations=result.observations,
            physics=result.physics,
            findings=result.findings,
            damage_matches=result.damage_matches,
            review_flags=result.review_flags,
            risk=result.risk,
            route=result.route,
            gaps=result.gaps,
            drafted_requests=result.drafted_requests,
            evidence_records=result.evidence_records,
        )
    )
    assert critic_outcome.passed is True


def test_tool_failure_does_not_crash_and_records_failed_step(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result())

    def _exploding_vision(*_args: object, **_kwargs: object) -> VisionResult:
        raise RuntimeError("Simulated OpenCV/Gemini crash")

    monkeypatch.setattr(vision_service, "analyze_image", _exploding_vision)

    result = investigator.run(
        CASE_02_PATH,
        planner_mode="deterministic",
        runs_dir=tmp_path / "runs",
    )

    vision_entries = [entry for entry in result.trace if entry.action == "run_vision"]
    assert [entry.status for entry in vision_entries] == ["RETRYING", "FAILED"]
    assert "run_vision" in result.failed_actions
    assert result.status == "PARTIAL"
    assert result.needs_human_attention is True
    assert result.route is not None
    assert result.route.route == "ROUTE_TO_SIU_ADJUSTER"


def test_invalid_and_repeated_planner_action_falls_back_to_deterministic(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("PLANNER_MODE", "llm")
    monkeypatch.setenv("CACHE_ONLY", "false")
    state = AgentState(
        case_id="CASE_TEST",
        completed_actions=["run_extraction"],
    )

    invalid_client = _mock_llm_planner_client([("invented_tool", "hallucinated")])
    decision_invalid = planner.choose_next_action(
        state,
        client=invalid_client,
        cache_dir=tmp_path / "planner_cache",
    )
    assert decision_invalid.action == "run_vision"
    assert "Fallback to deterministic planner" in decision_invalid.reason

    repeated_client = _mock_llm_planner_client([("run_extraction", "repeat")])
    decision_repeat = planner.choose_next_action(
        state,
        client=repeated_client,
        cache_dir=tmp_path / "planner_cache",
    )
    assert decision_repeat.action == "run_vision"
    assert "Fallback to deterministic planner" in decision_repeat.reason

    premature_finish_client = _mock_llm_planner_client([("finish", "skip remaining steps")])
    decision_premature = planner.choose_next_action(
        state,
        client=premature_finish_client,
        cache_dir=tmp_path / "planner_cache",
    )
    assert decision_premature.action == "run_vision"
    assert "Fallback to deterministic planner" in decision_premature.reason


def test_critic_rejects_forbidden_words_bad_numbers_missing_refs_and_forces_attention(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Direct unit test of critic rejection on forbidden word "fraud", ungrounded number, and bad refs.
    bad_state = AgentState(
        case_id="CASE_03",
        case_input=json.loads(CASE_03_PATH.read_text(encoding="utf-8")),
        findings=[
            Finding(
                finding_id="f1",
                party="DRIVER_A",
                kind="UNKNOWN",
                verdict="UNKNOWN",
                source_references=["only_one_ref"],
            )
        ],
        drafted_requests=[
            DraftedRequest(
                gap_id="MISSING_SKID_LENGTH",
                recipient="Unit",
                text="Suspected fraud detected; claimed 999 km/h.",
            )
        ],
    )
    outcome = critic.evaluate_state(bad_state)
    assert outcome.passed is False
    assert any("forbidden word" in issue.lower() for issue in outcome.issues)
    assert any("999" in issue for issue in outcome.issues)
    assert any("2 source references" in issue for issue in outcome.issues)

    # End-to-end graph test: draft_evidence_request repeatedly returns "fraud" -> 1 retry -> needs_human_attention=True.
    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result())

    def _bad_draft(state: AgentState) -> tools.ToolResult:
        return tools.ToolResult(
            ok=True,
            data={
                "drafted_requests": [
                    DraftedRequest(
                        gap_id="MISSING_SKID_LENGTH",
                        recipient="Unit",
                        text="Potential fraud indicator in statement.",
                    ).model_dump()
                ]
            },
            status_label="COMPLETED",
        )

    monkeypatch.setitem(tools.TOOL_REGISTRY, "draft_evidence_request", _bad_draft)
    result = investigator.run(
        CASE_03_PATH,
        planner_mode="deterministic",
        runs_dir=tmp_path / "runs",
    )
    assert result.needs_human_attention is True
    # draft_evidence_request ran initially and once on critic retry = 2 times.
    draft_steps = [t for t in result.trace if t.action == "draft_evidence_request"]
    assert len(draft_steps) == 2


def test_max_steps_stops_loop_and_flags_human_attention(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result())
    monkeypatch.setattr(
        planner,
        "choose_next_action",
        lambda *_args, **_kwargs: planner.PlannerDecision(
            action="run_physics",
            reason="Forced loop for max-steps test.",
        ),
    )

    result = investigator.run(
        CASE_03_PATH,
        runs_dir=tmp_path / "runs",
        max_steps=12,
    )

    assert len(result.trace) == 12
    assert result.needs_human_attention is True


def test_resume_reruns_only_affected_actions(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    extraction_calls = 0
    risk_calls = 0
    physics_calls = 0

    orig_physics = tools.TOOL_REGISTRY["run_physics"]
    orig_risk = tools.TOOL_REGISTRY["score_risk"]

    def _counting_extraction(state: AgentState) -> tools.ToolResult:
        nonlocal extraction_calls
        extraction_calls += 1
        return tools.ToolResult(
            ok=True,
            data={"facts": _sample_fir_result().model_dump()},
            status_label="COMPLETED",
        )

    def _counting_risk(state: AgentState) -> tools.ToolResult:
        nonlocal risk_calls
        risk_calls += 1
        return orig_risk(state)

    def _counting_physics(state: AgentState) -> tools.ToolResult:
        nonlocal physics_calls
        physics_calls += 1
        return orig_physics(state)

    monkeypatch.setitem(tools.TOOL_REGISTRY, "run_extraction", _counting_extraction)
    monkeypatch.setitem(tools.TOOL_REGISTRY, "score_risk", _counting_risk)
    monkeypatch.setitem(tools.TOOL_REGISTRY, "run_physics", _counting_physics)

    runs_dir = tmp_path / "runs"
    initial = investigator.run(
        CASE_03_PATH,
        planner_mode="deterministic",
        runs_dir=runs_dir,
    )
    assert initial.physics is not None and initial.physics.status == "NOT_RUN"
    assert extraction_calls == 1
    assert risk_calls == 1
    assert physics_calls == 1
    initial_steps = len(initial.trace)

    resumed = investigator.resume(
        CASE_03_PATH,
        {"measurements": {"skid_length_m": 18.0, "skid_owner": "VEHICLE_A"}},
        planner_mode="deterministic",
        runs_dir=runs_dir,
    )

    # Unaffected actions did not re-run; affected physics did re-run.
    assert extraction_calls == 1
    assert risk_calls == 1
    assert physics_calls == 2
    assert resumed.physics is not None and resumed.physics.status == "COMPLETED"
    assert any(f.is_conflict and f.party == "DRIVER_A" for f in resumed.findings)

    resumed_new_actions = [t.action for t in resumed.trace[initial_steps:]]
    assert resumed_new_actions == [
        "run_physics",
        "compare_claim",
        "detect_gaps",
        "draft_evidence_request",
        "route_case",
    ]


def test_deterministic_and_mocked_llm_planners_produce_same_route(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result())
    monkeypatch.setattr(vision_service, "analyze_image", _mock_vision_for_case_02)
    monkeypatch.setenv("PLANNER_MODE", "llm")
    monkeypatch.setenv("CACHE_ONLY", "false")

    det_run = investigator.run(
        CASE_02_PATH,
        planner_mode="deterministic",
        runs_dir=tmp_path / "det_runs",
    )

    llm_actions = [
        ("run_extraction", "LLM note: extract FIR statements first."),
        ("run_physics", "LLM note: compute skid speed from 18m marks."),
        ("run_vision", "LLM note: observe vehicle damage photos."),
        ("score_risk", "LLM note: evaluate party risk indicators."),
        ("compare_claim", "LLM note: compare Driver A speed claim against physics."),
        ("check_damage_match", "LLM note: verify FIR zones match vision zones."),
        ("detect_gaps", "LLM note: check for missing critical records."),
        ("draft_evidence_request", "LLM note: draft requests if any gaps exist."),
        ("route_case", "LLM note: determine claim routing."),
        ("finish", "LLM note: all investigation steps complete."),
    ]
    llm_client = _mock_llm_planner_client(llm_actions)
    llm_run = investigator.run(
        CASE_02_PATH,
        planner_client=llm_client,
        planner_mode="llm",
        planner_cache_dir=tmp_path / "planner_cache",
        runs_dir=tmp_path / "llm_runs",
    )

    assert llm_client.models.generate_content.call_count == len(llm_actions)
    assert det_run.route is not None and llm_run.route is not None
    assert llm_run.route.route == det_run.route.route
    assert llm_run.route.reason_codes == det_run.route.reason_codes
    assert llm_run.risk == det_run.risk

    # Verify trace uses code templates for reason and keeps LLM text in planner_note.
    physics_entry = next(e for e in llm_run.trace if e.action == "run_physics")
    assert physics_entry.reason == "Calculate the skid-start speed range from the measured skid length."
    assert physics_entry.planner_note == "LLM note: compute skid speed from 18m marks."
    for entry in llm_run.trace:
        if entry.status in {"SKIPPED", "UNKNOWN"}:
            assert entry.reason
        else:
            assert entry.reason == planner.get_action_reason(entry.action)
        assert "collision dynamics" not in entry.reason.lower()
        assert "trajectories" not in entry.reason.lower()

    # Also test CASE_02 and CASE_03 under deterministic and mocked-LLM for trace invariants.
    case_03_det = investigator.run(
        CASE_03_PATH,
        planner_mode="deterministic",
        runs_dir=tmp_path / "det_runs_03",
    )
    llm_client_03 = _mock_llm_planner_client(llm_actions)
    case_03_llm = investigator.run(
        CASE_03_PATH,
        planner_client=llm_client_03,
        planner_mode="llm",
        planner_cache_dir=tmp_path / "planner_cache_03",
        runs_dir=tmp_path / "llm_runs_03",
    )
    assert case_03_det.route is not None and case_03_llm.route is not None
    assert case_03_det.route.route == case_03_llm.route.route == "STANDARD_ADJUSTER_REVIEW"
    assert case_03_det.route.reason_codes == case_03_llm.route.reason_codes == ["CRITICAL_INPUTS_MISSING"]

    for run_obj in (det_run, llm_run, case_03_det, case_03_llm):
        assert [e.step for e in run_obj.trace] == list(range(1, len(run_obj.trace) + 1))
        trace_actions = [e.action for e in run_obj.trace]
        for completed in run_obj.completed_actions:
            assert completed in trace_actions
        if run_obj.drafted_requests:
            assert "draft_evidence_request" in trace_actions


def test_risk_scoring_respects_unconfirmed_cues_and_damage_match_flag_never_changes_numbers(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result())

    # Return a mismatched vision zone for vehicle_b to trigger review flag without altering numbers.
    def _mismatch_vision(
        path: str | Path,
        vehicle_label: str,
        image_id: str | int,
        **_kwargs: object,
    ) -> VisionResult:
        zone = "front_bumper" if vehicle_label == "vehicle_a" else "front_bumper"
        return VisionResult(
            observations=[
                VisionObservation(
                    damage_zone=zone,  # type: ignore[arg-type]
                    additional_zones=[],
                    severity="minor",
                    description="Front bumper damage.",
                    image_id=str(image_id),
                    vehicle_label=vehicle_label,  # type: ignore[arg-type]
                )
            ],
            extraction_status="COMPLETED",
        )

    monkeypatch.setattr(vision_service, "analyze_image", _mismatch_vision)

    case_data = json.loads(CASE_02_PATH.read_text(encoding="utf-8"))
    case_data["insurer_records"]["DRIVER_A"] = {"pre_existing_damage": True}
    case_data["dashcam_events"].append(
        {"party": "DRIVER_A", "event": "abrupt_stop_no_hazard", "confirmed_by": ""}
    )
    custom_case = tmp_path / "custom_case.json"
    custom_case.write_text(json.dumps(case_data), encoding="utf-8")

    result = investigator.run(
        custom_case,
        planner_mode="deterministic",
        runs_dir=tmp_path / "runs",
    )

    # Pre-existing damage and unconfirmed dashcam must stay UNCONFIRMED (score remains 0).
    assert result.risk["DRIVER_A"].score == 0
    assert result.risk["DRIVER_B"].score == 75
    assert result.route is not None and result.route.route == "ROUTE_TO_SIU_ADJUSTER"
    assert any("SPEED_CONFLICT (DRIVER_A)" in flag for flag in result.review_flags)
    assert any(
        "DAMAGE_MATCH_MISMATCH_VEHICLE_B" in flag
        and "FIR=rear_bumper vs vision=front_bumper" in flag
        for flag in result.review_flags
    )
    assert any("UNCONFIRMED_INDICATOR (DRIVER_A): PRE_EXISTING_DAMAGE" in flag for flag in result.review_flags)
    assert any("UNCONFIRMED_INDICATOR (DRIVER_A): ABRUPT_STOP_NO_HAZARD" in flag for flag in result.review_flags)
    # Physics and risk numbers remain untouched by review flags.
    assert result.physics is not None and result.physics.speed_range_kmh is not None
    assert result.physics.speed_range_kmh.nominal == pytest.approx(56.6, abs=0.1)

    # When photos DO exist and match is PARTIAL or MISMATCH (and score < 60), DAMAGE_MATCH_NOT_FULL is used.
    low_risk_case = json.loads(CASE_02_PATH.read_text(encoding="utf-8"))
    low_risk_case["insurer_records"]["DRIVER_B"] = {
        "policy_days_before_incident": 400,
        "prior_rear_end_claims_24m": 0,
    }
    low_risk_case["dashcam_events"] = []
    low_risk_path = tmp_path / "low_risk_mismatch.json"
    low_risk_path.write_text(json.dumps(low_risk_case), encoding="utf-8")

    low_risk_run = investigator.run(
        low_risk_path,
        planner_mode="deterministic",
        runs_dir=tmp_path / "runs",
    )
    assert low_risk_run.route is not None
    assert low_risk_run.route.route == "STANDARD_ADJUSTER_REVIEW"
    assert "DAMAGE_MATCH_NOT_FULL" in low_risk_run.route.reason_codes


def test_insufficient_data_vs_not_comparable_reasons(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result())

    # 1. Missing skid_length_m -> INSUFFICIENT_DATA naming skid_length_m
    case_03_run = investigator.run(
        CASE_03_PATH,
        planner_mode="deterministic",
        runs_dir=tmp_path / "runs",
    )
    assert len(case_03_run.findings) == 1
    f_missing_len = case_03_run.findings[0]
    assert f_missing_len.verdict == "UNKNOWN"
    assert f_missing_len.reason is not None
    assert f_missing_len.reason.startswith("INSUFFICIENT_DATA")
    assert "skid_length_m" in f_missing_len.reason
    assert any("GAP (MISSING_SKID_LENGTH)" in flag for flag in case_03_run.review_flags)

    # 2. Missing skid_owner -> INSUFFICIENT_DATA naming skid_owner
    no_owner_case = json.loads(CASE_03_PATH.read_text(encoding="utf-8"))
    no_owner_case["measurements"] = {"skid_length_m": 18.0}
    no_owner_path = tmp_path / "no_owner.json"
    no_owner_path.write_text(json.dumps(no_owner_case), encoding="utf-8")
    no_owner_run = investigator.run(
        no_owner_path,
        planner_mode="deterministic",
        runs_dir=tmp_path / "runs",
    )
    assert no_owner_run.findings[0].reason is not None
    assert no_owner_run.findings[0].reason.startswith("INSUFFICIENT_DATA")
    assert "skid_owner" in no_owner_run.findings[0].reason

    # 3. Skid owner mismatch (VEHICLE_B skid vs DRIVER_A speed claim) -> NOT_COMPARABLE
    mismatch_owner_case = json.loads(CASE_02_PATH.read_text(encoding="utf-8"))
    mismatch_owner_case["measurements"]["skid_owner"] = "VEHICLE_B"
    mismatch_owner_path = tmp_path / "mismatch_owner.json"
    mismatch_owner_path.write_text(json.dumps(mismatch_owner_case), encoding="utf-8")
    monkeypatch.setattr(vision_service, "analyze_image", _mock_vision_for_case_02)
    mismatch_owner_run = investigator.run(
        mismatch_owner_path,
        planner_mode="deterministic",
        runs_dir=tmp_path / "runs",
    )
    assert mismatch_owner_run.findings[0].verdict == "UNKNOWN"
    assert mismatch_owner_run.findings[0].reason == "NOT_COMPARABLE"

    # 4. Different speed_reference (AT_IMPACT) with valid skid -> NOT_COMPARABLE
    at_impact_doc = _sample_fir_result()
    at_impact_doc.statements[0].speed_reference = "AT_IMPACT"
    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: at_impact_doc)
    at_impact_run = investigator.run(
        CASE_02_PATH,
        planner_mode="deterministic",
        runs_dir=tmp_path / "runs",
    )
    assert at_impact_run.findings[0].verdict == "UNKNOWN"
    assert at_impact_run.findings[0].reason == "NOT_COMPARABLE"


def test_planner_cache_and_cache_only_never_calls_llm(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import hashlib

    monkeypatch.setenv("PLANNER_MODE", "llm")
    monkeypatch.setenv("GEMINI_MODEL", "gemini-2.5-flash")
    cache_dir = tmp_path / "planner_cache"
    state = AgentState(case_id="CASE_CACHE")

    # CACHE_ONLY=true on cache miss must NOT call LLM and must fall back cleanly.
    monkeypatch.setenv("CACHE_ONLY", "true")
    no_call_client = MagicMock()
    missed = planner.choose_next_action(state, client=no_call_client, cache_dir=cache_dir)
    assert missed.action == "run_extraction"
    assert "CACHE_ONLY=true" in missed.reason
    no_call_client.models.generate_content.assert_not_called()
    assert list(cache_dir.glob("*.json")) == []

    # With CACHE_ONLY=false, LLM runs once and caches decision under sha256(summary + version + model).
    monkeypatch.setenv("CACHE_ONLY", "false")
    llm_client = _mock_llm_planner_client([("run_physics", "Check skid physics first.")])
    first = planner.choose_next_action(state, client=llm_client, cache_dir=cache_dir)
    assert first.action == "run_physics"
    assert llm_client.models.generate_content.call_count == 1

    expected_key = hashlib.sha256(
        f"{planner.summarize_state(state)}{planner.PLANNER_PROMPT_VERSION}gemini-2.5-flash".encode(
            "utf-8"
        )
    ).hexdigest()
    assert (cache_dir / f"{expected_key}.json").is_file()

    # Second call (even with CACHE_ONLY=true) hits cache and never calls LLM.
    monkeypatch.setenv("CACHE_ONLY", "true")
    second = planner.choose_next_action(state, client=no_call_client, cache_dir=cache_dir)
    assert second.action == "run_physics"
    assert second.reason == "Check skid physics first."
    no_call_client.models.generate_content.assert_not_called()


def test_run_agent_script_review_flags_and_verbose_planner_note(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    fake_run = AgentRun(
        case_id="CASE_02",
        review_flags=["SPEED_CONFLICT (DRIVER_A): claimed 25.0 km/h"],
        trace=[
            {
                "step": 1,
                "node": "observe",
                "action": "run_physics",
                "reason": planner.get_action_reason("run_physics"),
                "planner_note": "LLM chose physics first",
                "status": "CALCULATED",
                "timestamp": "2026-12-09T00:00:00+00:00",
            }
        ],
    )
    monkeypatch.setattr(investigator, "run", lambda *_a, **_kw: fake_run)

    # Without --verbose: Review Flags shown, planner_note hidden.
    assert run_agent.main(["data/cases/case_02.json"]) == 0
    out_normal = capsys.readouterr().out
    assert "=== Review Flags ===" in out_normal
    assert "SPEED_CONFLICT (DRIVER_A)" in out_normal
    assert "Calculate the skid-start speed range from the measured skid length." in out_normal
    assert "LLM chose physics first" not in out_normal

    # With --verbose: planner_note shown.
    assert run_agent.main(["data/cases/case_02.json", "--verbose"]) == 0
    out_verbose = capsys.readouterr().out
    assert "planner_note: LLM chose physics first" in out_verbose


def _assert_complete_sentence_reason(reason: str) -> None:
    stripped = reason.strip()
    assert stripped
    assert stripped[-1] in ".!?"
    assert not stripped.endswith("...")
    assert not stripped[-1].isalnum()


def test_trace_reasons_are_complete_sentences_without_truncation(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.agents.state import ALLOWED_ACTIONS

    for action in ALLOWED_ACTIONS:
        _assert_complete_sentence_reason(planner.get_action_reason(action))

    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result())
    monkeypatch.setattr(vision_service, "analyze_image", _mock_vision_for_case_02)
    monkeypatch.setenv("PLANNER_MODE", "llm")
    monkeypatch.setenv("CACHE_ONLY", "false")

    long_note = (
        "Extract explicitly stated facts, claimed speeds, brake points, and vehicle damage zones "
        "from the FIR document so all subsequent physics calculations, vision checks, and claim "
        "comparisons rely strictly on verified evidentiary records without any truncation."
    )
    assert len(long_note) > 200

    valid_llm_actions = [
        (act, long_note if act == "run_extraction" else f"Execute {act} in sequence.")
        for act in planner.DETERMINISTIC_ORDER
    ]

    det_case_02 = investigator.run(
        CASE_02_PATH,
        planner_mode="deterministic",
        runs_dir=tmp_path / "det_02",
    )
    det_case_03 = investigator.run(
        CASE_03_PATH,
        planner_mode="deterministic",
        runs_dir=tmp_path / "det_03",
    )
    llm_case_02 = investigator.run(
        CASE_02_PATH,
        planner_client=_mock_llm_planner_client(valid_llm_actions),
        planner_mode="llm",
        planner_cache_dir=tmp_path / "cache_02",
        runs_dir=tmp_path / "llm_02",
    )
    llm_case_03 = investigator.run(
        CASE_03_PATH,
        planner_client=_mock_llm_planner_client(valid_llm_actions),
        planner_mode="llm",
        planner_cache_dir=tmp_path / "cache_03",
        runs_dir=tmp_path / "llm_03",
    )

    for run_obj in (det_case_02, det_case_03, llm_case_02, llm_case_03):
        for entry in run_obj.trace:
            _assert_complete_sentence_reason(entry.reason)
            assert entry.planner_note is not None
            _assert_complete_sentence_reason(entry.planner_note)

    extraction_entry = next(e for e in llm_case_02.trace if e.action == "run_extraction")
    assert extraction_entry.planner_note == long_note


@pytest.mark.parametrize("case_path,expected_case_id", [
    (CASE_02_PATH, "CASE_02"),
    (CASE_03_PATH, "CASE_03"),
])
@pytest.mark.parametrize(
    "scenario",
    [
        "deterministic",
        "llm_valid_order",
        "llm_invalid_action_once",
        "llm_repeated_action_once",
        "llm_early_finish",
    ],
)
def test_trace_invariants_deterministic_and_llm_planner_cases(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    case_path: Path,
    expected_case_id: str,
    scenario: str,
) -> None:
    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result())
    monkeypatch.setattr(vision_service, "analyze_image", _mock_vision_for_case_02)
    monkeypatch.setenv("CACHE_ONLY", "false")

    base_order = list(planner.DETERMINISTIC_ORDER)

    if scenario == "deterministic":
        monkeypatch.setenv("PLANNER_MODE", "deterministic")
        result = investigator.run(
            case_path,
            runs_dir=tmp_path / "runs",
        )
    else:
        monkeypatch.setenv("PLANNER_MODE", "llm")
        if scenario == "llm_valid_order":
            actions = [(act, f"LLM chose {act}.") for act in base_order]
        elif scenario == "llm_invalid_action_once":
            # Step 1 returns an invalid action -> fallback executes run_extraction.
            actions = [("invented_tool", "Hallucinated tool.")] + [
                (act, f"LLM chose {act}.") for act in base_order[1:]
            ]
        elif scenario == "llm_repeated_action_once":
            # Step 1 runs run_extraction; step 2 repeats run_extraction -> fallback executes run_vision.
            actions = (
                [("run_extraction", "First step.")]
                + [("run_extraction", "Repeat extraction.")]
                + [(act, f"LLM chose {act}.") for act in base_order[2:]]
            )
        elif scenario == "llm_early_finish":
            # Step 1 runs run_extraction; step 2 tries finish early -> fallback executes run_vision.
            actions = (
                [("run_extraction", "First step.")]
                + [("finish", "Stop early.")]
                + [(act, f"LLM chose {act}.") for act in base_order[2:]]
            )
        else:
            raise AssertionError(f"Unexpected scenario: {scenario}")

        client = _mock_llm_planner_client(actions)
        result = investigator.run(
            case_path,
            planner_client=client,
            planner_cache_dir=tmp_path / "planner_cache",
            runs_dir=tmp_path / "runs",
        )
        assert client.models.generate_content.call_count == len(actions)

    assert result.case_id == expected_case_id
    assert [entry.step for entry in result.trace] == list(range(1, len(result.trace) + 1))
    assert len(result.trace) == 9

    trace_actions = [entry.action for entry in result.trace]
    for completed in result.completed_actions:
        assert completed in trace_actions

    for entry in result.trace:
        _assert_complete_sentence_reason(entry.reason)

    if scenario == "llm_invalid_action_once":
        assert result.trace[0].action == "run_extraction"
        assert result.trace[0].planner_note is not None
        assert "invalid action 'invented_tool'" in result.trace[0].planner_note
    elif scenario == "llm_repeated_action_once":
        assert result.trace[1].action == "run_vision"
        assert result.trace[1].planner_note is not None
        assert "repeated action 'run_extraction'" in result.trace[1].planner_note
    elif scenario == "llm_early_finish":
        assert result.trace[1].action == "run_vision"
        assert result.trace[1].planner_note is not None
        assert "premature finish" in result.trace[1].planner_note

    assert result.route is not None
    if expected_case_id == "CASE_02":
        assert result.route.route == "ROUTE_TO_SIU_ADJUSTER"
    else:
        assert result.route.route == "STANDARD_ADJUSTER_REVIEW"
        assert "CRITICAL_INPUTS_MISSING" in result.route.reason_codes
        assert "DAMAGE_MATCH_NOT_FULL" not in result.route.reason_codes
        assert len(result.damage_matches) == 2
        assert all(dm.status == "UNKNOWN" and dm.reason == "MISSING_PHOTOS" for dm in result.damage_matches)
        dmg_entry = next(e for e in result.trace if e.action == "check_damage_match")
        assert dmg_entry.status == "UNKNOWN"
        assert "MISSING_PHOTOS" in dmg_entry.reason


def test_finish_rejected_while_required_actions_through_route_case_pending(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("PLANNER_MODE", "llm")
    monkeypatch.setenv("CACHE_ONLY", "false")
    required_actions = [act for act in planner.DETERMINISTIC_ORDER if act != "finish"]
    assert required_actions[-1] == "route_case"

    for completed_count in range(len(required_actions)):
        state = AgentState(
            case_id="CASE_FINISH_CHECK",
            completed_actions=list(required_actions[:completed_count]),
        )
        client = _mock_llm_planner_client([("finish", "Finish prematurely.")])
        decision = planner.choose_next_action(
            state,
            client=client,
            cache_dir=tmp_path / f"cache_{completed_count}",
        )
        assert decision.action == required_actions[completed_count]
        assert decision.action != "finish"
        assert "premature finish" in decision.reason

    # Even if route_case ran, finish must still be rejected if an earlier required action is pending.
    missing_draft_state = AgentState(
        case_id="CASE_FINISH_MISSING_EARLIER",
        completed_actions=[act for act in required_actions if act != "draft_evidence_request"],
    )
    client_missing_draft = _mock_llm_planner_client([("finish", "Skip drafting.")])
    decision_missing_draft = planner.choose_next_action(
        missing_draft_state,
        client=client_missing_draft,
        cache_dir=tmp_path / "cache_missing_draft",
    )
    assert decision_missing_draft.action == "draft_evidence_request"
    assert "premature finish" in decision_missing_draft.reason

    # Only after all required actions through route_case are completed is finish accepted.
    complete_state = AgentState(
        case_id="CASE_FINISH_READY",
        completed_actions=list(required_actions),
    )
    client_ready = _mock_llm_planner_client([("finish", "All required actions complete.")])
    decision_ready = planner.choose_next_action(
        complete_state,
        client=client_ready,
        cache_dir=tmp_path / "cache_ready",
    )
    assert decision_ready.action == "finish"
    assert decision_ready.reason == "All required actions complete."
