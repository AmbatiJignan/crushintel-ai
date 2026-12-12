import copy
import json
from collections.abc import Callable
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from langgraph.graph import END, StateGraph

from app.agents import critic, planner, provenance, tools
from app.agents.run_store import atomic_write_text
from app.agents.state import (
    ACTION_DEPENDENCIES,
    CORE_REQUIRED_ACTIONS,
    ActionOutcome,
    AgentRun,
    AgentState,
    DamageMatchRecord,
    DraftedRequest,
    EvidenceGap,
    Finding,
    PlannerAuditRecord,
    PlannerMode,
    RunStatus,
    ToolResult,
    TraceEntry,
    format_mode_label,
    resolve_tool_outcome,
)
from app.config import BACKEND_DIR, ExecutionMode, resolve_execution_mode, settings
from app.schemas.documents import DocumentResult
from app.schemas.narration import NarrationRecord
from app.schemas.provenance import EvidenceRecord
from app.schemas.vision import VisionObservation
from app.services.forensic_solver import SkidToSpeedResult
from app.services.risk_engine import RiskScoreResult
from app.services.routing_engine import RoutingResult

MAX_STEPS = 16
MAX_ACTION_RETRIES = 1
CORE_FATAL_ACTIONS: frozenset[str] = frozenset(CORE_REQUIRED_ACTIONS)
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

    incoming_records = [
        EvidenceRecord.model_validate(item)
        for item in (data.get("evidence_records") or [])
    ]
    if action == "detect_gaps":
        referenced_ids = {
            eid
            for dm in updates.get("damage_matches", state.damage_matches)
            for eid in (dm.evidence_ids if hasattr(dm, "evidence_ids") else dm.get("evidence_ids", []))
        } | {
            eid
            for f in updates.get("findings", state.findings)
            for eid in (f.evidence_ids if hasattr(f, "evidence_ids") else f.get("evidence_ids", []))
        }
        base_records = [
            rec
            for rec in state.evidence_records
            if not rec.evidence_id.startswith("ev_unavail_") or rec.evidence_id in referenced_ids
        ]
        if incoming_records:
            updates["evidence_records"] = provenance.merge_evidence_records(
                base_records, incoming_records
            )
        elif len(base_records) != len(state.evidence_records):
            updates["evidence_records"] = base_records
    elif incoming_records:
        updates["evidence_records"] = provenance.merge_evidence_records(
            state.evidence_records, incoming_records
        )
    return updates


def _summarize_tool_result(
    action: str,
    result: ToolResult | None,
    outcome: ActionOutcome,
) -> str:
    """Build a concise, factual summary strictly from ToolResult outputs."""
    if result is None:
        return "No tool result returned."
    data = result.data or {}
    if outcome == "FAILED":
        return f"Failed ({result.status_label}): {result.error or 'execution error'}"
    if outcome == "RETRYING":
        return f"Recoverable error ({result.status_label}): {result.error or 'transient error'}"
    if outcome == "SKIPPED":
        skip_reason = data.get("skip_reason") or data.get("trace_reason")
        if skip_reason:
            return str(skip_reason)
        if action == "run_physics" and isinstance(data.get("physics"), dict):
            return f"Physics NOT_RUN ({data['physics'].get('reason') or 'MISSING_MEASUREMENT'})."
        return f"Skipped ({result.status_label})."

    if action == "run_extraction":
        stmts = (data.get("facts") or {}).get("statements") or []
        return f"Extracted {len(stmts)} verified FIR statement(s)."
    if action == "run_vision":
        obs = data.get("observations") or []
        return f"Observed {len(obs)} vehicle damage photo(s)."
    if action == "run_physics":
        sr = (data.get("physics") or {}).get("speed_range_kmh") or {}
        if sr:
            return f"Calculated skid-start speed range {sr.get('low')}-{sr.get('high')} km/h (nominal {sr.get('nominal')} km/h)."
        return "Physics calculation completed."
    if action == "compare_claim":
        findings = data.get("findings") or []
        conflicts = sum(1 for f in findings if f.get("is_conflict"))
        return f"Produced {len(findings)} speed comparison finding(s) ({conflicts} conflict)."
    if action == "check_damage_match":
        dms = data.get("damage_matches") or []
        return f"Evaluated {len(dms)} vehicle damage match record(s)."
    if action == "score_risk":
        risk = data.get("risk") or {}
        score_bits = [f"{party}={val.get('score')}" for party, val in risk.items() if isinstance(val, dict)]
        return f"Computed deterministic risk scores: {', '.join(score_bits) or 'none'}."
    if action == "detect_gaps":
        gaps = data.get("gaps") or []
        return f"Detected {len(gaps)} missing evidence gap(s)."
    if action == "draft_evidence_request":
        reqs = data.get("drafted_requests") or []
        return f"Drafted {len(reqs)} templated evidence request(s)."
    if action == "route_case":
        route_info = data.get("route") or {}
        return f"Recommended route: {route_info.get('route')} ({', '.join(route_info.get('reason_codes') or [])})."
    return f"Completed ({result.status_label})."


def _build_graph(
    *,
    planner_client: Any = None,
    planner_mode: str | None = None,
    planner_cache_dir: Path | None = None,
    max_steps: int = MAX_STEPS,
    on_step: Callable[[AgentState], None] | None = None,
    audio_dir: Path | None = None,
    run_id: str | None = None,
) -> Any:
    effective_mode: PlannerMode = planner.resolve_planner_mode(planner_mode)
    effective_mode_label = format_mode_label(effective_mode)

    def _update_last_trace_next(
        trace: list[TraceEntry],
        *,
        next_action: str,
        next_action_reason: str,
    ) -> list[TraceEntry]:
        if not trace:
            return trace
        updated = list(trace)
        updated[-1] = updated[-1].model_copy(
            update={
                "next_action": next_action,
                "next_action_reason": next_action_reason,
            }
        )
        return updated

    def plan_node(state: AgentState) -> dict[str, Any]:
        if state.step_count >= max_steps:
            note = f"Reached max steps ({max_steps}); routing to critic before finish."
            summary_dict = planner.build_state_summary_dict(state)
            record = PlannerAuditRecord(
                step=len(state.trace) + 1,
                execution_mode=effective_mode,
                mode_label=effective_mode_label,
                selection_source=(
                    "DETERMINISTIC_SEQUENCE"
                    if effective_mode == "deterministic"
                    else "DETERMINISTIC_FALLBACK"
                ),
                state_summary=summary_dict,
                proposed_action="finish",
                planner_explanation=note,
                validation_passed=True,
                executed_action="finish",
                replan_reason=note,
                planner_note=note,
                timestamp=_utc_now_iso(),
            )
            return {
                "planner_mode": effective_mode,
                "mode_label": effective_mode_label,
                "current_action": "finish",
                "current_reason": planner.get_action_reason("finish"),
                "current_planner_note": note,
                "current_planner_record": record,
                "planner_history": [*state.planner_history, record],
                "trace": _update_last_trace_next(
                    state.trace,
                    next_action="finish",
                    next_action_reason=note,
                ),
                "needs_human_attention": True,
            }
        decision = planner.choose_next_action(
            state,
            client=planner_client,
            planner_mode=effective_mode,
            cache_dir=planner_cache_dir,
        )
        prior_retry_err = (
            state.action_errors.get(decision.action)
            if state.action_outcomes.get(decision.action) == "RETRYING"
            else None
        )
        explanation = decision.planner_explanation or decision.reason
        record = PlannerAuditRecord(
            step=len(state.trace) + 1,
            execution_mode=decision.execution_mode,
            mode_label=decision.mode_label,
            selection_source=decision.selection_source,
            state_summary=decision.state_summary,
            proposed_action=decision.proposed_action or decision.action,
            planner_explanation=explanation,
            validation_passed=decision.validation_passed,
            rejected_action=decision.rejected_action,
            rejection_reason=decision.rejection_reason,
            executed_action=decision.action,
            replan_reason=decision.replan_reason,
            retry_reason=prior_retry_err,
            planner_note=decision.reason,
            timestamp=_utc_now_iso(),
        )
        next_reason_for_prev = decision.replan_reason or explanation
        return {
            "planner_mode": effective_mode,
            "mode_label": effective_mode_label,
            "current_action": decision.action,
            "current_reason": planner.get_action_reason(decision.action),
            "current_planner_note": decision.reason,
            "current_planner_record": record,
            "planner_history": [*state.planner_history, record],
            "trace": _update_last_trace_next(
                state.trace,
                next_action=decision.action,
                next_action_reason=next_reason_for_prev,
            ),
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
        skipped = list(state.skipped_actions)
        failed = list(state.failed_actions)
        outcomes: dict[str, ActionOutcome] = dict(state.action_outcomes)
        attempts: dict[str, int] = dict(state.action_attempts)
        action_errors: dict[str, str] = dict(state.action_errors)
        updates: dict[str, Any] = {}

        attempt_num = attempts.get(action, 0) + 1
        if action:
            attempts[action] = attempt_num

        prior_error = action_errors.get(action)
        retry_reason: str | None = (
            f"Retrying after prior failure: {prior_error}" if attempt_num > 1 and prior_error else None
        )

        if result is not None and result.ok:
            updates.update(_apply_tool_data(state, action, result.data))
            resolved_outcome = resolve_tool_outcome(result)
            if resolved_outcome == "SKIPPED":
                if action and action not in skipped:
                    skipped.append(action)
                if action in completed:
                    completed.remove(action)
                if action in failed:
                    failed.remove(action)
                if action:
                    outcomes[action] = "SKIPPED"
            else:
                if action and action not in completed:
                    completed.append(action)
                if action in skipped:
                    skipped.remove(action)
                if action in failed:
                    failed.remove(action)
                if action:
                    outcomes[action] = "COMPLETED"
            action_errors.pop(action, None)
            status = result.status_label
        else:
            if result is not None and result.data:
                updates.update(_apply_tool_data(state, action, result.data))
            err_msg = (result.error if result is not None else None) or "Tool execution failed."
            if action:
                action_errors[action] = err_msg
            max_retries = MAX_ACTION_RETRIES if (result is not None and result.recoverable) else 0
            can_retry = (
                bool(action)
                and attempt_num <= max_retries
                and (state.step_count + 1) < max_steps
            )
            if can_retry:
                resolved_outcome = "RETRYING"
                status = "RETRYING"
                retry_reason = err_msg
                if action in completed:
                    completed.remove(action)
                if action in skipped:
                    skipped.remove(action)
                if action in failed:
                    failed.remove(action)
                outcomes[action] = "RETRYING"
            else:
                resolved_outcome = "FAILED"
                status = "FAILED"
                if action and action not in failed:
                    failed.append(action)
                if action in completed:
                    completed.remove(action)
                if action in skipped:
                    skipped.remove(action)
                if action:
                    outcomes[action] = "FAILED"

        trace_reason = ""
        if resolved_outcome == "RETRYING":
            err_detail = (result.error if result is not None else None) or planner.get_action_reason(action)
            trace_reason = f"{err_detail} Retrying (attempt {attempt_num + 1} of {MAX_ACTION_RETRIES + 1})."
        elif resolved_outcome == "FAILED":
            trace_reason = (result.error if result is not None else None) or ""
        elif result is not None and result.data:
            trace_reason = str(
                result.data.get("skip_reason") or result.data.get("trace_reason") or ""
            ).strip()

        planner_rec = state.current_planner_record
        updates["completed_actions"] = completed
        updates["skipped_actions"] = skipped
        updates["failed_actions"] = failed
        updates["action_outcomes"] = outcomes
        updates["action_attempts"] = attempts
        updates["action_errors"] = action_errors
        updates["step_count"] = state.step_count + 1

        post_state = state.model_copy(update=updates)
        if post_state.step_count >= max_steps:
            provisional_next = "critic"
            provisional_next_reason = (
                f"Reached max steps ({max_steps}); routing to critic validation."
            )
        elif resolved_outcome == "RETRYING":
            provisional_next = action
            provisional_next_reason = (
                f"Retry '{action}' (attempt {attempt_num + 1} of {MAX_ACTION_RETRIES + 1}) "
                f"after recoverable failure: {retry_reason}"
            )
        elif effective_mode == "deterministic":
            nxt = planner.deterministic_plan(post_state)
            provisional_next = nxt.action
            provisional_next_reason = nxt.planner_explanation or nxt.reason
        else:
            pending = planner._pending_non_finish_actions(post_state)
            if pending:
                provisional_next = "awaiting_llm_replan"
                provisional_next_reason = (
                    f"Re-plan via LLM from updated state (pending: {', '.join(pending)})."
                )
            else:
                provisional_next = "finish"
                provisional_next_reason = (
                    "All runnable actions resolved; routing to critic validation before finish."
                )

        trace_entry = TraceEntry(
            step=len(state.trace) + 1,
            node="observe",
            action=action,
            reason=trace_reason or planner.get_action_reason(action),
            planner_note=state.current_planner_note,
            status=status,
            outcome=resolved_outcome,
            attempt=attempt_num,
            execution_mode=planner_rec.execution_mode if planner_rec else effective_mode,
            mode_label=planner_rec.mode_label if planner_rec else effective_mode_label,
            selection_source=(
                planner_rec.selection_source
                if planner_rec
                else (
                    "DETERMINISTIC_SEQUENCE"
                    if effective_mode == "deterministic"
                    else "DETERMINISTIC_FALLBACK"
                )
            ),
            state_summary=planner_rec.state_summary if planner_rec else planner.build_state_summary_dict(state),
            planner_explanation=(
                (planner_rec.planner_explanation if planner_rec else None)
                or state.current_planner_note
            ),
            proposed_action=planner_rec.proposed_action if planner_rec else action,
            validation_passed=planner_rec.validation_passed if planner_rec else True,
            rejected_action=planner_rec.rejected_action if planner_rec else None,
            rejection_reason=planner_rec.rejection_reason if planner_rec else None,
            replan_reason=planner_rec.replan_reason if planner_rec else None,
            retry_reason=retry_reason or (planner_rec.retry_reason if planner_rec else None),
            tool_ok=result.ok if result is not None else False,
            tool_status_label=result.status_label if result is not None else "FAILED",
            tool_error=result.error if result is not None else "Missing tool result",
            tool_result_summary=_summarize_tool_result(action, result, resolved_outcome),
            next_action=provisional_next,
            next_action_reason=provisional_next_reason,
            timestamp=_utc_now_iso(),
        )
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
            return {
                "critic_issues": [],
                "critic_validated": True,
                "trace": _update_last_trace_next(
                    state.trace,
                    next_action="finish",
                    next_action_reason="Critic validation passed; finalizing investigation.",
                ),
            }

        effective_retries = [
            act
            for act in outcome.retry_actions
            if act not in state.failed_actions
            and state.action_outcomes.get(act) != "FAILED"
            and state.action_attempts.get(act, 0) <= MAX_ACTION_RETRIES
        ]

        if effective_retries and state.critic_retries < 1 and state.step_count < max_steps:
            retry_set = set(effective_retries)
            completed = [act for act in state.completed_actions if act not in retry_set]
            skipped = [act for act in state.skipped_actions if act not in retry_set]
            failed = [act for act in state.failed_actions if act not in retry_set]
            outcomes = {act: val for act, val in state.action_outcomes.items() if act not in retry_set}
            return {
                "critic_retries": state.critic_retries + 1,
                "critic_issues": outcome.issues,
                "critic_validated": False,
                "completed_actions": completed,
                "skipped_actions": skipped,
                "failed_actions": failed,
                "action_outcomes": outcomes,
                "trace": _update_last_trace_next(
                    state.trace,
                    next_action=effective_retries[0],
                    next_action_reason=(
                        f"Critic validation flagged issue ({outcome.issues[0]}); "
                        f"re-planning '{effective_retries[0]}'."
                    ),
                ),
            }

        return {
            "critic_issues": outcome.issues,
            "critic_validated": False,
            "needs_human_attention": True,
            "trace": _update_last_trace_next(
                state.trace,
                next_action="finish",
                next_action_reason=(
                    f"Critic validation did not pass ({outcome.issues[0] if outcome.issues else 'review required'}); "
                    "stopping with preserved partial/failed outputs."
                ),
            ),
        }

    def route_after_critic(state: AgentState) -> str:
        if state.critic_issues and not state.needs_human_attention and state.step_count < max_steps:
            return "plan"
        return "finish"

    def finish_node(state: AgentState) -> dict[str, Any]:
        needs_attention = (
            state.needs_human_attention
            or not state.critic_validated
            or bool(state.failed_actions)
            or bool(state.critic_issues)
            or (state.step_count >= max_steps and "route_case" not in state.completed_actions)
        )
        return {
            "needs_human_attention": needs_attention,
            "review_flags": tools.build_review_flags(state),
        }

    def narrate_node(state: AgentState) -> dict[str, Any]:
        from app.services import narration_service

        eval_outcome = critic.evaluate_state(state)
        resolved_status, resolved_error = determine_run_status(state, eval_outcome)
        resolved_issues = eval_outcome.issues or state.critic_issues
        candidate_run = _state_to_agent_run(
            state,
            run_id=run_id,
            status=resolved_status,
            error=resolved_error,
            critic_issues=resolved_issues,
        )
        if resolved_status not in {"COMPLETED", "PARTIAL"}:
            script = narration_service.generate_narration_script(candidate_run)
            return {
                "narration": NarrationRecord(
                    case_id=state.case_id,
                    run_id=run_id,
                    status="SKIPPED",
                    voice=settings.tts_voice,
                    rate=settings.tts_rate,
                    script=script,
                    error="Investigation ended with FAILED status; voice narration not auto-generated.",
                )
            }
        narration = narration_service.generate_case_narration(
            candidate_run,
            audio_dir=audio_dir,
        )
        return {"narration": narration}

    graph = StateGraph(AgentState)
    graph.add_node("plan", plan_node)
    graph.add_node("act", act_node)
    graph.add_node("observe", observe_node)
    graph.add_node("critic", critic_node)
    graph.add_node("finish", finish_node)
    graph.add_node("narrate", narrate_node)

    graph.set_entry_point("plan")
    graph.add_conditional_edges("plan", route_after_plan, {"act": "act", "critic": "critic"})
    graph.add_edge("act", "observe")
    graph.add_conditional_edges("observe", route_after_observe, {"plan": "plan", "critic": "critic"})
    graph.add_conditional_edges("critic", route_after_critic, {"plan": "plan", "finish": "finish"})
    graph.add_edge("finish", "narrate")
    graph.add_edge("narrate", END)
    return graph.compile()


def determine_run_status(
    final_state: AgentState,
    critic_outcome: critic.CriticResult,
) -> tuple[RunStatus, str | None]:
    """Determine explicit final RunStatus (COMPLETED, PARTIAL, or FAILED) from state and critic."""
    if (
        critic_outcome.passed
        and not final_state.failed_actions
        and not final_state.needs_human_attention
    ):
        return "COMPLETED", None

    parts: list[str] = []
    if final_state.failed_actions:
        parts.append(f"Failed module(s): {', '.join(final_state.failed_actions)}.")
    issues = critic_outcome.issues or final_state.critic_issues
    if issues:
        parts.append(issues[0])
    error_summary = " ".join(parts).strip() or "Investigation did not pass completion checks."

    core_failed = any(
        act in final_state.failed_actions or final_state.action_outcomes.get(act) == "FAILED"
        for act in CORE_FATAL_ACTIONS
    )
    if core_failed or final_state.route is None or not final_state.risk:
        return "FAILED", error_summary

    return "PARTIAL", error_summary


def _state_to_agent_run(
    final_state: AgentState,
    *,
    run_id: str | None = None,
    status: RunStatus = "COMPLETED",
    error: str | None = None,
    critic_issues: list[str] | None = None,
) -> AgentRun:
    resolved_issues = (
        list(critic_issues)
        if critic_issues is not None
        else list(final_state.critic_issues)
    )
    return AgentRun(
        run_id=run_id,
        status=status,
        error=error,
        case_id=final_state.case_id,
        planner_mode=final_state.planner_mode,
        mode_label=final_state.mode_label,
        execution_mode=final_state.execution_mode,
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
        evidence_records=final_state.evidence_records,
        completed_actions=final_state.completed_actions,
        skipped_actions=final_state.skipped_actions,
        failed_actions=final_state.failed_actions,
        action_outcomes=final_state.action_outcomes,
        critic_issues=resolved_issues,
        planner_history=final_state.planner_history,
        trace=final_state.trace,
        narration=final_state.narration,
        needs_human_attention=final_state.needs_human_attention or status != "COMPLETED",
        human_review_required=True,
        final_claim_decision=None,
    )


def _write_run_output(agent_run: AgentRun, runs_dir: Path) -> Path:
    out_path = runs_dir / f"{agent_run.case_id}.json"
    return atomic_write_text(out_path, agent_run.model_dump_json(indent=2))


def _load_case_json(case_path: str | Path) -> dict[str, Any]:
    resolved = tools.resolve_case_file_path(case_path)
    return json.loads(resolved.read_text(encoding="utf-8"))


def compute_downstream_actions(seed_actions: set[str]) -> set[str]:
    """Compute all actions invalidated by seed_actions using ACTION_DEPENDENCIES."""
    affected = set(seed_actions)
    changed = True
    while changed:
        changed = False
        for action, spec in ACTION_DEPENDENCIES.items():
            if action == "finish" or action in affected:
                continue
            deps = set(spec.required_outcomes.keys()) | set(spec.accounted_actions)
            if deps & affected:
                affected.add(action)
                changed = True
    return affected


def _merge_evidence(case_input: dict[str, Any], new_evidence: dict[str, Any]) -> tuple[dict[str, Any], set[str]]:
    """Deep-merge new_evidence into case_input and invalidate only affected actions & downstream deps."""
    merged = copy.deepcopy(case_input)
    seeds: set[str] = set()

    if "measurements" in new_evidence and isinstance(new_evidence["measurements"], dict):
        meas = merged.setdefault("measurements", {})
        meas.update(new_evidence["measurements"])
        meas.setdefault("input_source", "resume_measurement")
        meas["timestamp"] = _utc_now_iso()
        seeds.add("run_physics")

    if "skid_length_m" in new_evidence or "skid_owner" in new_evidence:
        meas = merged.setdefault("measurements", {})
        if "skid_length_m" in new_evidence:
            meas["skid_length_m"] = new_evidence["skid_length_m"]
        if "skid_owner" in new_evidence:
            meas["skid_owner"] = new_evidence["skid_owner"]
        meas["input_source"] = "resume_measurement"
        meas["timestamp"] = _utc_now_iso()
        seeds.add("run_physics")

    if "road_condition" in new_evidence:
        merged["road_condition"] = new_evidence["road_condition"]
        seeds.add("run_physics")

    evidence_patch = new_evidence.get("evidence")
    if isinstance(evidence_patch, dict):
        merged_ev = merged.setdefault("evidence", {})
        if "fir_text_file" in evidence_patch or "fir_text" in evidence_patch:
            if "fir_text_file" in evidence_patch:
                merged_ev["fir_text_file"] = evidence_patch["fir_text_file"]
            if "fir_text" in evidence_patch:
                merged_ev["fir_text"] = evidence_patch["fir_text"]
            seeds.add("run_extraction")
        if "photos" in evidence_patch:
            existing_photos = list(merged_ev.get("photos") or [])
            merged_ev["photos"] = existing_photos + list(evidence_patch["photos"] or [])
            seeds.add("run_vision")

    if "fir_text_file" in new_evidence or "fir_text" in new_evidence:
        merged_ev = merged.setdefault("evidence", {})
        if "fir_text_file" in new_evidence:
            merged_ev["fir_text_file"] = new_evidence["fir_text_file"]
        if "fir_text" in new_evidence:
            merged_ev["fir_text"] = new_evidence["fir_text"]
        seeds.add("run_extraction")

    if "photos" in new_evidence:
        merged_ev = merged.setdefault("evidence", {})
        existing_photos = list(merged_ev.get("photos") or [])
        merged_ev["photos"] = existing_photos + list(new_evidence["photos"] or [])
        seeds.add("run_vision")

    if "insurer_records" in new_evidence and isinstance(new_evidence["insurer_records"], dict):
        merged.setdefault("insurer_records", {}).update(new_evidence["insurer_records"])
        seeds.add("score_risk")

    if "dashcam_events" in new_evidence and isinstance(new_evidence["dashcam_events"], list):
        existing_events = list(merged.get("dashcam_events") or [])
        merged["dashcam_events"] = existing_events + list(new_evidence["dashcam_events"])
        seeds.add("score_risk")

    return merged, compute_downstream_actions(seeds)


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
    target_audio_dir = (
        target_runs_dir.parent / "audio" if runs_dir is not None else settings.audio_dir
    )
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
        audio_dir=target_audio_dir,
        run_id=run_id,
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
    critic_outcome = critic.evaluate_state(final_state)
    final_issues = critic_outcome.issues or final_state.critic_issues
    run_status, run_error = determine_run_status(final_state, critic_outcome)
    agent_run = _state_to_agent_run(
        final_state,
        run_id=run_id,
        status=run_status,
        error=run_error,
        critic_issues=final_issues,
    )
    _write_run_output(agent_run, target_runs_dir)
    return agent_run


def run(
    case_path: str | Path,
    *,
    planner_client: Any = None,
    planner_mode: str | None = None,
    execution_mode: ExecutionMode | None = None,
    planner_cache_dir: Path | None = None,
    runs_dir: Path | None = None,
    max_steps: int = MAX_STEPS,
    run_id: str | None = None,
) -> AgentRun:
    """Execute the autonomous investigation workflow on a case JSON file."""
    case_input = _load_case_json(case_path)
    case_id = str(case_input.get("case_id") or Path(case_path).stem)
    effective_mode = planner.resolve_planner_mode(planner_mode)
    effective_exec_mode = resolve_execution_mode(case_input, execution_mode=execution_mode)
    initial_state = AgentState(
        case_id=case_id,
        planner_mode=effective_mode,
        mode_label=format_mode_label(effective_mode),
        execution_mode=effective_exec_mode,
        case_input=case_input,
    )
    return _invoke_graph(
        initial_state,
        planner_client=planner_client,
        planner_mode=planner_mode,
        planner_cache_dir=planner_cache_dir,
        runs_dir=runs_dir,
        max_steps=max_steps,
        run_id=run_id,
    )


def resume(
    case_path: str | Path,
    new_evidence: dict[str, Any],
    *,
    planner_client: Any = None,
    planner_mode: str | None = None,
    execution_mode: ExecutionMode | None = None,
    planner_cache_dir: Path | None = None,
    runs_dir: Path | None = None,
    max_steps: int = MAX_STEPS,
    run_id: str | None = None,
) -> AgentRun:
    """Merge new evidence into a prior case run and re-run only affected actions."""
    case_input = _load_case_json(case_path)
    case_id = str(case_input.get("case_id") or Path(case_path).stem)
    target_runs_dir = runs_dir if runs_dir is not None else DEFAULT_RUNS_DIR
    prior_path = target_runs_dir / f"{case_id}.json"

    effective_mode = planner.resolve_planner_mode(planner_mode)
    effective_mode_label = format_mode_label(effective_mode)

    if not prior_path.is_file():
        merged_input, _ = _merge_evidence(case_input, new_evidence)
        effective_exec_mode = resolve_execution_mode(merged_input, execution_mode=execution_mode)
        initial_state = AgentState(
            case_id=case_id,
            planner_mode=effective_mode,
            mode_label=effective_mode_label,
            execution_mode=effective_exec_mode,
            case_input=merged_input,
        )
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
    effective_exec_mode = resolve_execution_mode(
        merged_input,
        execution_mode=execution_mode or prior_run.execution_mode,
    )

    remaining_completed = [act for act in prior_run.completed_actions if act not in affected]
    remaining_skipped = [act for act in prior_run.skipped_actions if act not in affected]
    remaining_failed = [act for act in prior_run.failed_actions if act not in affected]
    remaining_outcomes = {
        act: outcome
        for act, outcome in prior_run.action_outcomes.items()
        if act not in affected
    }

    resumed_state = AgentState(
        case_id=prior_run.case_id,
        planner_mode=effective_mode,
        mode_label=effective_mode_label,
        execution_mode=effective_exec_mode,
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
        evidence_records=list(prior_run.evidence_records),
        completed_actions=remaining_completed,
        skipped_actions=remaining_skipped,
        failed_actions=remaining_failed,
        action_outcomes=remaining_outcomes,
        planner_history=list(prior_run.planner_history),
        trace=prior_run.trace,
        step_count=0,
        needs_human_attention=False,
        critic_validated=False,
        narration=None,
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
