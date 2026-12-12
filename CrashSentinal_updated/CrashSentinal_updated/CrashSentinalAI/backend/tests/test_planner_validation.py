import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from app.agents import investigator, planner, tools
from app.agents.state import ACTION_DEPENDENCIES, AgentState
from app.config import BACKEND_DIR
from app.schemas.documents import DocumentResult, PersonStatement
from app.schemas.vision import VisionObservation, VisionResult
from app.services import document_service, vision_service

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


def _mock_llm_client(actions: list[tuple[str, str]]) -> MagicMock:
    client = MagicMock()
    client.models.generate_content.side_effect = [
        SimpleNamespace(
            parsed=planner.PlannerDecision(action=act, reason=why),
            text=json.dumps({"action": act, "reason": why}),
        )
        for act, why in actions
    ]
    return client


def test_action_dependencies_mapping_covers_all_actions_and_enforces_finish_critic_gate() -> None:
    from app.agents.state import ALLOWED_ACTIONS

    assert set(ACTION_DEPENDENCIES.keys()) == set(ALLOWED_ACTIONS)
    assert "run_extraction" in ACTION_DEPENDENCIES["compare_claim"].required_outcomes
    assert "run_physics" in ACTION_DEPENDENCIES["compare_claim"].required_outcomes
    assert "run_extraction" in ACTION_DEPENDENCIES["check_damage_match"].required_outcomes
    assert "run_vision" in ACTION_DEPENDENCIES["check_damage_match"].required_outcomes
    assert "detect_gaps" in ACTION_DEPENDENCIES["draft_evidence_request"].required_outcomes
    assert "score_risk" in ACTION_DEPENDENCIES["route_case"].required_outcomes
    assert "detect_gaps" in ACTION_DEPENDENCIES["route_case"].required_outcomes
    assert ACTION_DEPENDENCIES["finish"].requires_critic_validation is True

    # Validate finish requires critic validation when require_critic_for_finish=True.
    all_done_state = AgentState(
        case_id="CASE_FIN",
        completed_actions=[a for a in planner.DETERMINISTIC_ORDER if a != "finish"],
        critic_validated=False,
    )
    res_no_critic = planner.validate_action(all_done_state, "finish", require_critic_for_finish=True)
    assert res_no_critic.valid is False
    assert "critic" in (res_no_critic.error or "").lower()

    res_with_critic = planner.validate_action(
        all_done_state.model_copy(update={"critic_validated": True}),
        "finish",
        require_critic_for_finish=True,
    )
    assert res_with_critic.valid is True


def test_llm_wrong_order_selects_missing_prerequisite_and_records_audit_fields(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("PLANNER_MODE", "llm")
    monkeypatch.setenv("CACHE_ONLY", "false")
    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result())
    monkeypatch.setattr(vision_service, "analyze_image", _mock_vision_ok)

    # Unit check: run_extraction is done, run_vision & run_physics are pending.
    # LLM asks for compare_claim -> must select missing prerequisite 'run_physics' (not run_vision!).
    state_after_extraction = AgentState(
        case_id="CASE_02",
        case_input=json.loads(CASE_02_PATH.read_text(encoding="utf-8")),
        facts=_sample_fir_result(),
        completed_actions=["run_extraction"],
        action_outcomes={"run_extraction": "COMPLETED"},
    )
    client_prereq = _mock_llm_client([("compare_claim", "Jump directly to claim comparison.")])
    decision = planner.choose_next_action(
        state_after_extraction,
        client=client_prereq,
        cache_dir=tmp_path / "cache_unit",
    )
    assert decision.proposed_action == "compare_claim"
    assert decision.validation_passed is False
    assert decision.rejected_action == "compare_claim"
    assert "run_physics" in (decision.rejection_reason or "")
    assert decision.action == "run_physics"
    assert decision.replanned is True
    assert "run_physics" in (decision.replan_reason or "")

    # End-to-end wrong-order LLM sequence:
    # Step 1: proposes route_case -> missing score_risk/detect_gaps/analysis -> resolves runnable prerequisite.
    # Step 2: proposes compare_claim -> missing run_physics -> selects run_physics!
    # Step 3: proposes check_damage_match -> missing run_vision -> selects run_vision!
    # Step 4: proposes draft_evidence_request -> missing detect_gaps -> resolves score_risk (accounted by detect_gaps)!
    # Remaining steps run in valid order.
    wrong_order_actions = [
        ("route_case", "Try routing first."),
        ("compare_claim", "Compare claims before physics."),
        ("check_damage_match", "Check damage before vision."),
        ("draft_evidence_request", "Draft before gap detection."),
        ("compare_claim", "Now compare claim."),
        ("check_damage_match", "Now check damage match."),
        ("detect_gaps", "Detect gaps."),
        ("draft_evidence_request", "Draft requests."),
        ("route_case", "Route case."),
        ("finish", "Finish."),
    ]
    llm_client = _mock_llm_client(wrong_order_actions)
    result = investigator.run(
        CASE_02_PATH,
        planner_client=llm_client,
        planner_mode="llm",
        planner_cache_dir=tmp_path / "cache_e2e",
        runs_dir=tmp_path / "runs_e2e",
    )

    assert result.status == "COMPLETED"
    assert result.route is not None and result.route.route == "ROUTE_TO_SIU_ADJUSTER"
    assert [e.action for e in result.trace[:4]] == [
        "score_risk",
        "run_extraction",
        "run_vision",
        "run_physics",
    ]
    # Check explicit audit fields on TraceEntry and planner_history for rejected wrong-order steps.
    rejected_steps = [t for t in result.trace if t.validation_passed is False]
    assert len(rejected_steps) == 4
    assert rejected_steps[0].rejected_action == "route_case"
    assert rejected_steps[0].action == "score_risk"
    assert rejected_steps[0].replan_reason is not None
    assert rejected_steps[0].tool_ok is True

    compare_rej = next(t for t in rejected_steps if t.rejected_action == "compare_claim")
    assert compare_rej.proposed_action == "compare_claim"
    assert compare_rej.action in {"run_extraction", "run_physics"}
    assert compare_rej.rejection_reason is not None

    damage_rej = next(t for t in rejected_steps if t.rejected_action == "check_damage_match")
    assert damage_rej.proposed_action == "check_damage_match"
    assert damage_rej.action in {"run_extraction", "run_vision"}

    assert len(result.planner_history) == len(result.trace) + 1  # +1 for final finish
    assert result.planner_history[-1].executed_action == "finish"
    assert result.planner_history[-1].validation_passed is True


def test_llm_wrong_order_compare_before_extraction_and_finish_early_are_rejected(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("PLANNER_MODE", "llm")
    monkeypatch.setenv("CACHE_ONLY", "false")
    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result())
    monkeypatch.setattr(vision_service, "analyze_image", _mock_vision_ok)

    actions = [
        ("compare_claim", "Try compare_claim at step 1."),
        ("check_damage_match", "Try check_damage_match before vision."),
        ("run_physics", "Run physics."),
        ("compare_claim", "Compare claim."),
        ("check_damage_match", "Check damage match."),
        ("finish", "Finish before score_risk and route_case."),
        ("detect_gaps", "Detect gaps."),
        ("draft_evidence_request", "Draft requests."),
        ("route_case", "Route case."),
        ("finish", "Finish properly."),
    ]
    client = _mock_llm_client(actions)
    result = investigator.run(
        CASE_02_PATH,
        planner_client=client,
        planner_mode="llm",
        planner_cache_dir=tmp_path / "cache",
        runs_dir=tmp_path / "runs",
    )

    assert result.status == "COMPLETED"
    # Step 1 proposed compare_claim -> rejected -> chose run_extraction
    assert result.trace[0].proposed_action == "compare_claim"
    assert result.trace[0].validation_passed is False
    assert result.trace[0].rejected_action == "compare_claim"
    assert result.trace[0].action == "run_extraction"
    assert result.trace[0].tool_ok is True

    # Step 2 proposed check_damage_match -> rejected -> chose run_vision
    assert result.trace[1].proposed_action == "check_damage_match"
    assert result.trace[1].validation_passed is False
    assert result.trace[1].action == "run_vision"

    # Premature finish was rejected -> chose score_risk
    premature = next(t for t in result.trace if t.rejected_action == "finish")
    assert premature.validation_passed is False
    assert premature.action == "score_risk"
    assert "premature finish" in (premature.rejection_reason or "")


def test_transient_retry_records_retry_reason_and_invalid_files_do_not_retry(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result())

    # 1. Partial vision output preserved + transient error retried with recorded reason
    case_data = json.loads(CASE_02_PATH.read_text(encoding="utf-8"))
    case_path = tmp_path / "case_partial_vision.json"
    case_path.write_text(json.dumps(case_data), encoding="utf-8")

    call_idx = 0

    def _partial_then_fail(
        path: str | Path,
        vehicle_label: str,
        image_id: str | int,
        **_kwargs: object,
    ) -> VisionResult:
        nonlocal call_idx
        call_idx += 1
        if vehicle_label == "vehicle_a":
            return _mock_vision_ok(path, vehicle_label, image_id)
        raise RuntimeError("Transient 503 Vision API error")

    monkeypatch.setattr(vision_service, "analyze_image", _partial_then_fail)
    partial_run = investigator.run(
        case_path,
        planner_mode="deterministic",
        runs_dir=tmp_path / "runs_partial",
    )

    vision_steps = [e for e in partial_run.trace if e.action == "run_vision"]
    assert [e.outcome for e in vision_steps] == ["RETRYING", "FAILED"]
    assert vision_steps[0].retry_reason is not None
    assert "RuntimeError: Transient 503 Vision API error" in vision_steps[0].retry_reason
    assert vision_steps[1].retry_reason is not None
    assert "Transient 503 Vision API error" in vision_steps[1].retry_reason
    # Partial vehicle_a observation was preserved even though vehicle_b failed.
    assert len(partial_run.observations) == 1
    assert partial_run.observations[0].vehicle_label == "vehicle_a"
    assert partial_run.status == "PARTIAL"

    # 2. Invalid/missing image file must NOT retry (calls run_vision exactly once)
    bad_img_case = json.loads(CASE_02_PATH.read_text(encoding="utf-8"))
    bad_img_case["evidence"]["photos"] = [
        {"file": "data/vision_samples/nonexistent_photo.jpg", "vehicle_label": "vehicle_a"}
    ]
    bad_img_path = tmp_path / "bad_img_case.json"
    bad_img_path.write_text(json.dumps(bad_img_case), encoding="utf-8")

    monkeypatch.undo()
    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result())
    # Force analyze_image to validate file on disk (no cache hit)
    monkeypatch.setenv("CACHE_ONLY", "true")
    no_retry_run = investigator.run(
        bad_img_path,
        planner_mode="deterministic",
        runs_dir=tmp_path / "runs_no_retry",
    )
    img_steps = [e for e in no_retry_run.trace if e.action == "run_vision"]
    assert len(img_steps) == 1
    assert img_steps[0].outcome == "FAILED"
    assert img_steps[0].attempt == 1
    assert no_retry_run.status == "PARTIAL"


def test_new_evidence_invalidates_only_affected_actions_and_downstream_dependencies(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    extraction_calls = 0
    physics_calls = 0
    vision_calls = 0
    risk_calls = 0

    orig_physics = tools.TOOL_REGISTRY["run_physics"]
    orig_risk = tools.TOOL_REGISTRY["score_risk"]

    def _cnt_ext(state: AgentState) -> tools.ToolResult:
        nonlocal extraction_calls
        extraction_calls += 1
        return tools.ToolResult(
            ok=True,
            data={"facts": _sample_fir_result().model_dump()},
            status_label="COMPLETED",
            outcome="COMPLETED",
        )

    def _cnt_phys(state: AgentState) -> tools.ToolResult:
        nonlocal physics_calls
        physics_calls += 1
        return orig_physics(state)

    def _cnt_vis(state: AgentState) -> tools.ToolResult:
        nonlocal vision_calls
        vision_calls += 1
        return tools.ToolResult(
            ok=True,
            data={"observations": []},
            status_label="SKIPPED",
            outcome="SKIPPED",
        ) if not (state.case_input.get("evidence") or {}).get("photos") else tools.ToolResult(
            ok=True,
            data={
                "observations": [
                    VisionObservation(
                        damage_zone="front_bumper",
                        severity="moderate",
                        description="Front bumper dent.",
                        image_id="img_new",
                        vehicle_label="vehicle_a",
                    ).model_dump()
                ]
            },
            status_label="COMPLETED",
            outcome="COMPLETED",
        )

    def _cnt_risk(state: AgentState) -> tools.ToolResult:
        nonlocal risk_calls
        risk_calls += 1
        return orig_risk(state)

    monkeypatch.setitem(tools.TOOL_REGISTRY, "run_extraction", _cnt_ext)
    monkeypatch.setitem(tools.TOOL_REGISTRY, "run_physics", _cnt_phys)
    monkeypatch.setitem(tools.TOOL_REGISTRY, "run_vision", _cnt_vis)
    monkeypatch.setitem(tools.TOOL_REGISTRY, "score_risk", _cnt_risk)

    runs_dir = tmp_path / "runs"
    investigator.run(CASE_03_PATH, planner_mode="deterministic", runs_dir=runs_dir)
    assert (extraction_calls, physics_calls, vision_calls, risk_calls) == (1, 1, 1, 1)

    # Supplying photos invalidates ONLY run_vision -> check_damage_match -> detect_gaps -> draft_evidence_request -> route_case.
    resumed_photos = investigator.resume(
        CASE_03_PATH,
        {"photos": [{"file": "data/vision_samples/c2_teal_sedan.jpg", "vehicle_label": "vehicle_a"}]},
        planner_mode="deterministic",
        runs_dir=runs_dir,
    )
    assert (extraction_calls, physics_calls, vision_calls, risk_calls) == (1, 1, 2, 1)
    assert resumed_photos.damage_matches[0].status == "COMPLETED"
    assert resumed_photos.damage_matches[0].match == "FULL"
    assert resumed_photos.status == "COMPLETED"
