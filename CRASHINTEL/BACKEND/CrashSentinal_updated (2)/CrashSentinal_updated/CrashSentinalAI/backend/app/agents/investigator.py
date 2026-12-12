import copy
import json
from collections.abc import Callable
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

from langgraph.graph import END, StateGraph

from app.agents import critic, planner, tools
from app.agents.run_store import atomic_write_text
from app.agents.state import (
    AgentRun,
    AgentState,
    DamageMatchRecord,
    DraftedRequest,
    EvidenceGap,
    Finding,
    TraceEntry,
)
from app.config import BACKEND_DIR
from app.schemas.documents import DocumentResult
from app.schemas.vision import VisionObservation
from app.services.forensic_solver import SkidToSpeedResult
from app.services.risk_engine import RiskScoreResult
from app.services.routing_engine import RoutingResult

MAX_STEPS = 12
DEFAULT_RUNS_DIR = BACKEND_DIR / "data" / "runs"


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _apply_tool_data(state: AgentState, action: str, data: dict[str, Any]) -> dict[str, Any]:
    """Map tool output payloads into AgentState updates without altering tool numbers."""
    updates: dict[str, Any] = {}
    if action == "run_extraction" and "facts" in data:
        updates["facts"] = DocumentResult.model_validate(data["facts"])
    elif action == "run_vision" and "observations" in data:
        updates["observations"] = [
            VisionObservation.model_validate(item) for item in data["observations"]
        ]
    elif action == "run_physics" and "physics" in data:
        updates["physics"] = SkidToSpeedResult.model_validate(data["physics"])
    elif action == "compare_claim" and "findings" in data:
        updates["findings"] = [Finding.model_validate(item) for item in data["findings"]]
    elif action == "check_damage_match":
        if "damage_matches" in data:
            updates["damage_matches"] = [
                DamageMatchRecord.model_validate(item) for item in data["damage_matches"]
            ]
        if "review_flags" in data:
            updates["review_flags"] = list(data["review_flags"])
    elif action == "score_risk" and "risk" in data:
        updates["risk"] = {
            party: RiskScoreResult.model_validate(val)
            for party, val in data["risk"].items()
        }
    elif action == "detect_gaps" and "gaps" in data:
        updates["gaps"] = [EvidenceGap.model_validate(item) for item in data["gaps"]]
    elif action == "draft_evidence_request" and "drafted_requests" in data:
        updates["drafted_requests"] = [
            DraftedRequest.model_validate(item) for item in data["drafted_requests"]
        ]
    elif action == "route_case" and "route" in data:
        updates["route"] = RoutingResult.model_validate(data["route"])
    return updates


def _build_graph(
    *,
    planner_client: Any = None,
    planner_mode: str | None = None,
    planner_cache_dir: Path | None = None,
    max_steps: int = MAX_STEPS,
    on_step: Callable[[AgentState], None] | None = None,
) -> Any:
    def plan_node(state: AgentState) -> dict[str, Any]:
        if state.step_count >= max_steps:
            return {
                "current_action": "finish",
                "current_reason": planner.get_action_reason("finish"),
                "current_planner_note": f"Reached max steps ({max_steps}); routing to critic before finish.",
                "needs_human_attention": True,
            }
        decision = planner.choose_next_action(
            state,
            client=planner_client,
            planner_mode=planner_mode,
            cache_dir=planner_cache_dir,
        )
        return {
            "current_action": decision.action,
            "current_reason": planner.get_action_reason(decision.action),
            "current_planner_note": decision.reason,
        }

    def route_after_plan(state: AgentState) -> str:
        if state.current_action == "finish" or state.step_count >= max_steps:
            return "critic"
        return "act"

    def act_node(state: AgentState) -> dict[str, Any]:
        action = state.current_action or "finish"
        tool_result = tools.execute_action(state, action)
        return {
            "last_tool_result": tool_result,
        }

    def observe_node(state: AgentState) -> dict[str, Any]:
        action = state.current_action or ""
        result = state.last_tool_result
        completed = list(state.completed_actions)
        failed = list(state.failed_actions)
        updates: dict[str, Any] = {}

        if result is not None and result.ok:
            updates.update(_apply_tool_data(state, action, result.data))
            if action and action not in completed:
                completed.append(action)
            if action in failed:
                failed.remove(action)
            status = result.status_label
        else:
            if result is not None and result.data:
                updates.update(_apply_tool_data(state, action, result.data))
            if action and action not in failed:
                failed.append(action)
            status = "FAILED"

        trace_reason = ""
        if result is not None and result.data:
            trace_reason = str(
                result.data.get("skip_reason") or result.data.get("trace_reason") or ""
            ).strip()

        trace_entry = TraceEntry(
            step=len(state.trace) + 1,
            node="observe",
            action=action,
            reason=trace_reason or planner.get_action_reason(action),
            planner_note=state.current_planner_note,
            status=status,
            timestamp=_utc_now_iso(),
        )
        updates["completed_actions"] = completed
        updates["failed_actions"] = failed
        updates["step_count"] = state.step_count + 1
        updates["trace"] = [*state.trace, trace_entry]
        if on_step is not None:
            on_step(state.model_copy(update=updates))
        return updates

    def route_after_observe(state: AgentState) -> str:
        if state.step_count >= max_steps:
            return "critic"
        return "plan"

    def critic_node(state: AgentState) -> dict[str, Any]:
        outcome = critic.evaluate_state(state)
        if outcome.passed:
            return {"critic_issues": []}

        if state.critic_retries < 1 and state.step_count < max_steps:
            completed = [
                act for act in state.completed_actions if act not in set(outcome.retry_actions)
            ]
            failed = [
                act for act in state.failed_actions if act not in set(outcome.retry_actions)
            ]
            return {
                "critic_retries": state.critic_retries + 1,
                "critic_issues": outcome.issues,
                "completed_actions": completed,
                "failed_actions": failed,
            }

        return {
            "critic_issues": outcome.issues,
            "needs_human_attention": True,
        }

    def route_after_critic(state: AgentState) -> str:
        if state.critic_issues and not state.needs_human_attention and state.step_count < max_steps:
            return "plan"
        return "finish"

    def finish_node(state: AgentState) -> dict[str, Any]:
        needs_attention = state.needs_human_attention or (
            state.step_count >= max_steps and "route_case" not in state.completed_actions
        )
        return {
            "needs_human_attention": needs_attention,
            "review_flags": tools.build_review_flags(state),
        }

    graph = StateGraph(AgentState)
    graph.add_node("plan", plan_node)
    graph.add_node("act", act_node)
    graph.add_node("observe", observe_node)
    graph.add_node("critic", critic_node)
    graph.add_node("finish", finish_node)

    graph.set_entry_point("plan")
    graph.add_conditional_edges("plan", route_after_plan, {"act": "act", "critic": "critic"})
    graph.add_edge("act", "observe")
    graph.add_conditional_edges("observe", route_after_observe, {"plan": "plan", "critic": "critic"})
    graph.add_conditional_edges("critic", route_after_critic, {"plan": "plan", "finish": "finish"})
    graph.add_edge("finish", END)
    return graph.compile()


def _derive_pipeline_stage(
    final_state: AgentState,
    status: Literal["RUNNING", "COMPLETED", "FAILED"],
) -> str:
    if status == "FAILED":
        return "FAILED"
    if status == "RUNNING":
        completed = set(final_state.completed_actions)
        if "run_extraction" in completed or "run_vision" in completed:
            if "run_physics" in completed or "compare_claim" in completed or "route_case" in completed:
                return "INVESTIGATING"
        return "ANALYZING"
    if final_state.needs_human_attention or final_state.review_flags or final_state.gaps:
        return "NEEDS_REVIEW"
    return "RECONSTRUCTION_READY"


def _state_to_agent_run(
    final_state: AgentState,
    *,
    run_id: str | None = None,
    status: Literal["RUNNING", "COMPLETED", "FAILED"] = "COMPLETED",
    error: str | None = None,
) -> AgentRun:
    return AgentRun(
        run_id=run_id,
        status=status,
        pipeline_stage=_derive_pipeline_stage(final_state, status),
        error=error,
        case_id=final_state.case_id,
        case_input=final_state.case_input,
        facts=final_state.facts,
        observations=final_state.observations,
        physics=final_state.physics,
        route=final_state.route,
        findings=final_state.findings,
        damage_matches=final_state.damage_matches,
        review_flags=tools.build_review_flags(final_state),
        risk=final_state.risk,
        gaps=final_state.gaps,
        drafted_requests=final_state.drafted_requests,
        completed_actions=final_state.completed_actions,
        failed_actions=final_state.failed_actions,
        trace=final_state.trace,
        needs_human_attention=final_state.needs_human_attention,
        human_review_required=True,
        final_claim_decision=None,
    )


def _write_run_output(agent_run: AgentRun, runs_dir: Path) -> Path:
    out_path = runs_dir / f"{agent_run.case_id}.json"
    return atomic_write_text(out_path, agent_run.model_dump_json(indent=2))


def _load_case_json(case_path: str | Path) -> dict[str, Any]:
    resolved = tools.resolve_case_file_path(case_path)
    return json.loads(resolved.read_text(encoding="utf-8"))


def _merge_evidence(case_input: dict[str, Any], new_evidence: dict[str, Any]) -> tuple[dict[str, Any], set[str]]:
    """Deep-merge new_evidence into case_input and determine which actions must re-run."""
    merged = copy.deepcopy(case_input)
    affected: set[str] = set()

    if "measurements" in new_evidence and isinstance(new_evidence["measurements"], dict):
        merged.setdefault("measurements", {}).update(new_evidence["measurements"])
        affected.update({"run_physics", "compare_claim", "detect_gaps", "draft_evidence_request", "route_case"})

    if "skid_length_m" in new_evidence or "skid_owner" in new_evidence:
        meas = merged.setdefault("measurements", {})
        if "skid_length_m" in new_evidence:
            meas["skid_length_m"] = new_evidence["skid_length_m"]
        if "skid_owner" in new_evidence:
            meas["skid_owner"] = new_evidence["skid_owner"]
        affected.update({"run_physics", "compare_claim", "detect_gaps", "draft_evidence_request", "route_case"})

    if "road_condition" in new_evidence:
        merged["road_condition"] = new_evidence["road_condition"]
        affected.update({"run_physics", "compare_claim", "detect_gaps", "draft_evidence_request", "route_case"})

    evidence_patch = new_evidence.get("evidence")
    if isinstance(evidence_patch, dict):
        merged_ev = merged.setdefault("evidence", {})
        if "fir_text_file" in evidence_patch or "fir_text" in evidence_patch:
            if "fir_text_file" in evidence_patch:
                merged_ev["fir_text_file"] = evidence_patch["fir_text_file"]
            if "fir_text" in evidence_patch:
                merged_ev["fir_text"] = evidence_patch["fir_text"]
            affected.update({"run_extraction", "compare_claim", "check_damage_match", "detect_gaps", "draft_evidence_request", "route_case"})
        if "photos" in evidence_patch:
            existing_photos = list(merged_ev.get("photos") or [])
            merged_ev["photos"] = existing_photos + list(evidence_patch["photos"] or [])
            affected.update({"run_vision", "check_damage_match", "detect_gaps", "draft_evidence_request", "route_case"})

    if "fir_text_file" in new_evidence or "fir_text" in new_evidence:
        merged_ev = merged.setdefault("evidence", {})
        if "fir_text_file" in new_evidence:
            merged_ev["fir_text_file"] = new_evidence["fir_text_file"]
        if "fir_text" in new_evidence:
            merged_ev["fir_text"] = new_evidence["fir_text"]
        affected.update({"run_extraction", "compare_claim", "check_damage_match", "detect_gaps", "draft_evidence_request", "route_case"})

    if "photos" in new_evidence:
        merged_ev = merged.setdefault("evidence", {})
        existing_photos = list(merged_ev.get("photos") or [])
        merged_ev["photos"] = existing_photos + list(new_evidence["photos"] or [])
        affected.update({"run_vision", "check_damage_match", "detect_gaps", "draft_evidence_request", "route_case"})

    if "insurer_records" in new_evidence and isinstance(new_evidence["insurer_records"], dict):
        merged.setdefault("insurer_records", {}).update(new_evidence["insurer_records"])
        affected.update({"score_risk", "detect_gaps", "draft_evidence_request", "route_case"})

    if "dashcam_events" in new_evidence and isinstance(new_evidence["dashcam_events"], list):
        existing_events = list(merged.get("dashcam_events") or [])
        merged["dashcam_events"] = existing_events + list(new_evidence["dashcam_events"])
        affected.update({"score_risk", "detect_gaps", "draft_evidence_request", "route_case"})

    return merged, affected


def _invoke_graph(
    initial_state: AgentState,
    *,
    planner_client: Any = None,
    planner_mode: str | None = None,
    planner_cache_dir: Path | None = None,
    runs_dir: Path | None = None,
    max_steps: int = MAX_STEPS,
    run_id: str | None = None,
) -> AgentRun:
    target_runs_dir = runs_dir if runs_dir is not None else DEFAULT_RUNS_DIR
    latest_state = initial_state

    def _persist_step(step_state: AgentState) -> None:
        nonlocal latest_state
        latest_state = step_state
        _write_run_output(
            _state_to_agent_run(step_state, run_id=run_id, status="RUNNING"),
            target_runs_dir,
        )

    _write_run_output(
        _state_to_agent_run(initial_state, run_id=run_id, status="RUNNING"),
        target_runs_dir,
    )

    app = _build_graph(
        planner_client=planner_client,
        planner_mode=planner_mode,
        planner_cache_dir=planner_cache_dir,
        max_steps=max_steps,
        on_step=_persist_step,
    )
    try:
        raw_final = app.invoke(initial_state, config={"recursion_limit": max_steps * 5 + 20})
    except Exception as exc:
        _write_run_output(
            _state_to_agent_run(
                latest_state,
                run_id=run_id,
                status="FAILED",
                error=f"Investigation failed ({type(exc).__name__}).",
            ),
            target_runs_dir,
        )
        raise

    final_state = AgentState.model_validate(raw_final)
    agent_run = _state_to_agent_run(final_state, run_id=run_id, status="COMPLETED")
    _write_run_output(agent_run, target_runs_dir)
    return agent_run


def run_from_input(
    case_id: str,
    case_input: dict[str, Any],
    *,
    planner_client: Any = None,
    planner_mode: str | None = None,
    planner_cache_dir: Path | None = None,
    runs_dir: Path | None = None,
    max_steps: int = MAX_STEPS,
    run_id: str | None = None,
) -> AgentRun:
    """Execute the autonomous investigation workflow directly on a provided case_input dict."""
    initial_state = AgentState(case_id=case_id, case_input=copy.deepcopy(case_input))
    return _invoke_graph(
        initial_state,
        planner_client=planner_client,
        planner_mode=planner_mode,
        planner_cache_dir=planner_cache_dir,
        runs_dir=runs_dir,
        max_steps=max_steps,
        run_id=run_id,
    )


def run(
    case_path: str | Path,
    *,
    planner_client: Any = None,
    planner_mode: str | None = None,
    planner_cache_dir: Path | None = None,
    runs_dir: Path | None = None,
    max_steps: int = MAX_STEPS,
    run_id: str | None = None,
) -> AgentRun:
    """Execute the autonomous investigation workflow on a case JSON file."""
    case_input = _load_case_json(case_path)
    case_id = str(case_input.get("case_id") or Path(case_path).stem)
    return run_from_input(
        case_id,
        case_input,
        planner_client=planner_client,
        planner_mode=planner_mode,
        planner_cache_dir=planner_cache_dir,
        runs_dir=runs_dir,
        max_steps=max_steps,
        run_id=run_id,
    )


def resume_from_input(
    case_id: str,
    case_input: dict[str, Any],
    new_evidence: dict[str, Any],
    *,
    planner_client: Any = None,
    planner_mode: str | None = None,
    planner_cache_dir: Path | None = None,
    runs_dir: Path | None = None,
    max_steps: int = MAX_STEPS,
    run_id: str | None = None,
) -> AgentRun:
    """Merge new evidence into a prior case run (without requiring a static JSON file) and re-run affected actions."""
    target_runs_dir = runs_dir if runs_dir is not None else DEFAULT_RUNS_DIR
    prior_path = target_runs_dir / f"{case_id}.json"

    if not prior_path.is_file():
        merged_input, _ = _merge_evidence(case_input, new_evidence)
        initial_state = AgentState(case_id=case_id, case_input=merged_input)
        return _invoke_graph(
            initial_state,
            planner_client=planner_client,
            planner_mode=planner_mode,
            planner_cache_dir=planner_cache_dir,
            runs_dir=target_runs_dir,
            max_steps=max_steps,
            run_id=run_id,
        )

    prior_run = AgentRun.model_validate_json(prior_path.read_text(encoding="utf-8"))
    base_input = prior_run.case_input or case_input
    merged_input, affected = _merge_evidence(base_input, new_evidence)

    remaining_completed = [act for act in prior_run.completed_actions if act not in affected]
    remaining_failed = [act for act in prior_run.failed_actions if act not in affected]

    resumed_state = AgentState(
        case_id=prior_run.case_id,
        case_input=merged_input,
        facts=None if "run_extraction" in affected else prior_run.facts,
        observations=[] if "run_vision" in affected else prior_run.observations,
        physics=None if "run_physics" in affected else prior_run.physics,
        findings=[] if "compare_claim" in affected else prior_run.findings,
        damage_matches=[] if "check_damage_match" in affected else prior_run.damage_matches,
        review_flags=[] if "check_damage_match" in affected else prior_run.review_flags,
        risk={} if "score_risk" in affected else prior_run.risk,
        route=None if "route_case" in affected else prior_run.route,
        gaps=[] if "detect_gaps" in affected else prior_run.gaps,
        drafted_requests=[] if "draft_evidence_request" in affected else prior_run.drafted_requests,
        completed_actions=remaining_completed,
        failed_actions=remaining_failed,
        trace=prior_run.trace,
        step_count=0,
        needs_human_attention=False,
    )
    return _invoke_graph(
        resumed_state,
        planner_client=planner_client,
        planner_mode=planner_mode,
        planner_cache_dir=planner_cache_dir,
        runs_dir=target_runs_dir,
        max_steps=max_steps,
        run_id=run_id,
    )


def resume(
    case_path: str | Path,
    new_evidence: dict[str, Any],
    *,
    planner_client: Any = None,
    planner_mode: str | None = None,
    planner_cache_dir: Path | None = None,
    runs_dir: Path | None = None,
    max_steps: int = MAX_STEPS,
    run_id: str | None = None,
) -> AgentRun:
    """Merge new evidence into a prior case run and re-run only affected actions."""
    case_input = _load_case_json(case_path)
    case_id = str(case_input.get("case_id") or Path(case_path).stem)
    return resume_from_input(
        case_id,
        case_input,
        new_evidence,
        planner_client=planner_client,
        planner_mode=planner_mode,
        planner_cache_dir=planner_cache_dir,
        runs_dir=runs_dir,
        max_steps=max_steps,
        run_id=run_id,
    )
