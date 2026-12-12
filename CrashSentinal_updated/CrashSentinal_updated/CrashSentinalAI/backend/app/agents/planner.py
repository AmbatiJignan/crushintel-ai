import hashlib
import json
import os
from pathlib import Path
from typing import Any, Literal

from google import genai
from google.genai import types
from pydantic import BaseModel, Field

from app.agents.state import (
    ACTION_DEPENDENCIES,
    ACTION_PREREQUISITES,
    ALLOWED_ACTIONS,
    CORE_REQUIRED_ACTIONS,
    OPTIONAL_ACTIONS,
    ActionOutcome,
    AgentAction,
    AgentState,
    PlannerMode,
    SelectionSource,
    format_mode_label,
    has_case_photos,
    has_valid_facts,
)
from app.config import is_demo_mode, settings

API_TIMEOUT_MS = 30_000
PLANNER_PROMPT_VERSION = "v2"
DEFAULT_PLANNER_CACHE_DIR = settings.cache_dir / "planner"

DETERMINISTIC_ORDER: tuple[AgentAction, ...] = (
    "run_extraction",
    "run_vision",
    "run_physics",
    "compare_claim",
    "check_damage_match",
    "score_risk",
    "detect_gaps",
    "draft_evidence_request",
    "route_case",
    "finish",
)

ACTION_REASON_TEMPLATES: dict[str, str] = {
    "run_extraction": "Extract explicitly stated facts and quotes from the FIR text.",
    "run_vision": "Inspect uploaded vehicle photos for visible exterior damage zones and severity.",
    "run_physics": "Calculate the skid-start speed range from the measured skid length.",
    "compare_claim": "Compare claimed pre-braking speed against the calculated skid-start speed range.",
    "check_damage_match": "Compare FIR-stated vehicle damage zones against observed photo damage zones.",
    "score_risk": "Evaluate deterministic risk indicators from insurer records and confirmed dashcam events.",
    "detect_gaps": "Identify missing critical evidence inputs needed for full case verification.",
    "draft_evidence_request": "Draft templated requests for each missing evidence item.",
    "route_case": "Determine the claim review route from risk scores, conflicts, missing inputs, and damage match.",
    "finish": "Complete verification checks and finalize the case summary.",
}

PLANNER_SYSTEM_PROMPT = """You are the planning module for an autonomous accident investigation workflow.
Given a concise JSON summary of the current investigation state, choose the single best next action from the allowed enum and provide a brief reason.

Rules:
1. Choose ONLY from the allowed actions: run_extraction, run_vision, run_physics, compare_claim, check_damage_match, score_risk, detect_gaps, draft_evidence_request, route_case, finish.
2. Never repeat an action already listed in completed_actions, skipped_actions, or failed_actions. Actions in retrying_actions may be retried.
3. Respect tool dependencies and do not run actions whose prerequisites failed:
   - compare_claim requires run_extraction (COMPLETED) and run_physics (COMPLETED or SKIPPED).
   - check_damage_match requires run_extraction (COMPLETED) and run_vision (COMPLETED or SKIPPED).
   - draft_evidence_request requires detect_gaps (COMPLETED).
   - route_case requires score_risk (COMPLETED) and detect_gaps (COMPLETED), and should run after findings, damage match, risk scoring, and gap detection.
   - Choose finish only after every non-blocked action has reached a terminal outcome."""


class PlannerDecision(BaseModel):
    """Structured planner output specifying mode, selection source, validation, and re-planning audit."""

    action: str
    reason: str
    execution_mode: PlannerMode = "deterministic"
    mode_label: str = "DEMO / DETERMINISTIC MODE"
    selection_source: SelectionSource = "DETERMINISTIC_SEQUENCE"
    state_summary: dict[str, Any] = Field(default_factory=dict)
    planner_explanation: str = ""
    proposed_action: str | None = None
    validation_passed: bool = True
    validation_error: str | None = None
    rejected_action: str | None = None
    rejection_reason: str | None = None
    replanned: bool = False
    replan_reason: str | None = None


class ActionValidationResult(BaseModel):
    """Executable validation result for a proposed planner action."""

    valid: bool
    error: str | None = None
    missing_prerequisites: list[str] = Field(default_factory=list)
    blocked_reason: str | None = None


class GeminiPlannerSchema(BaseModel):
    """Strict schema passed to Gemini structured output."""

    action: AgentAction
    reason: str


def get_action_reason(action: str) -> str:
    """Return the fixed plain-language trace reason template for an action."""
    return ACTION_REASON_TEMPLATES.get(action, f"Execute investigation step '{action}'.")


def resolve_planner_mode(override: str | None = None) -> Literal["deterministic", "llm"]:
    """Resolve PLANNER_MODE from DEMO_MODE, override, env, or settings (default 'llm')."""
    if is_demo_mode():
        return "deterministic"
    raw = override
    if raw is None:
        raw = os.environ.get("PLANNER_MODE")
    if raw is None:
        raw = getattr(settings, "planner_mode", None)
    if raw is not None and str(raw).strip().lower() == "deterministic":
        return "deterministic"
    return "llm"


def _is_cache_only(override: bool | None = None) -> bool:
    if is_demo_mode():
        return True
    if override is not None:
        return override
    env_val = os.environ.get("CACHE_ONLY")
    if env_val is not None:
        return env_val.strip().lower() in {"1", "true", "yes", "on"}
    return settings.cache_only


def _resolve_api_key() -> str | None:
    return os.environ.get("GEMINI_API_KEY") or settings.gemini_api_key


def _resolve_model() -> str:
    return os.environ.get("GEMINI_MODEL") or settings.gemini_model


def _compute_planner_cache_key(state_summary: str, model_name: str) -> str:
    raw = f"{state_summary}{PLANNER_PROMPT_VERSION}{model_name}".encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


_SKIPPABLE_PREREQS = frozenset({"run_physics", "run_vision"})


def _effective_outcome(state: AgentState, action: str) -> ActionOutcome | None:
    """Resolve current outcome for an action from action_outcomes or legacy lists."""
    outcome = state.action_outcomes.get(action)
    if outcome is not None:
        return outcome
    if action in state.failed_actions:
        return "FAILED"
    if action in state.skipped_actions:
        return "SKIPPED"
    if action in state.completed_actions:
        return "COMPLETED"
    return None


def _terminal_actions(state: AgentState) -> set[str]:
    """Actions that reached COMPLETED, SKIPPED, or permanent FAILED (excludes RETRYING)."""
    terminal = set(state.completed_actions) | set(state.skipped_actions) | set(state.failed_actions)
    for act, outcome in state.action_outcomes.items():
        if outcome in {"COMPLETED", "SKIPPED", "FAILED"}:
            terminal.add(act)
    return terminal


def _retrying_actions(state: AgentState) -> list[str]:
    return [
        act
        for act in DETERMINISTIC_ORDER
        if act != "finish"
        and state.action_outcomes.get(act) == "RETRYING"
        and act not in _terminal_actions(state)
    ]


def _blocked_reason(state: AgentState, action: str) -> str | None:
    """Return a reason string if an upstream strict prerequisite permanently failed."""
    spec = ACTION_DEPENDENCIES.get(action)
    if spec is None:
        return None
    for prereq, allowed in spec.required_outcomes.items():
        outcome = _effective_outcome(state, prereq)
        if outcome == "FAILED" and "FAILED" not in allowed:
            return f"blocked because prerequisite '{prereq}' failed"
    return None


def _is_action_accounted_for(state: AgentState, action: str) -> bool:
    """Return True if action reached a terminal outcome or is blocked by a failed prerequisite."""
    if action in _terminal_actions(state):
        return True
    return _blocked_reason(state, action) is not None


def _unmet_prerequisites(state: AgentState, action: str) -> list[str]:
    """Return prerequisite action names that have not yet reached an allowed outcome."""
    spec = ACTION_DEPENDENCIES.get(action)
    if spec is None:
        return []
    unmet: list[str] = []
    for prereq, allowed in spec.required_outcomes.items():
        outcome = _effective_outcome(state, prereq)
        if action == "finish":
            # Finish can run once required actions are either satisfied or permanently failed
            # (so the graph reaches critic -> FAILED/PARTIAL instead of looping forever).
            satisfied = outcome in allowed or outcome == "FAILED"
        else:
            satisfied = outcome in allowed
        if not satisfied and prereq not in unmet:
            unmet.append(prereq)

    for acc in spec.accounted_actions:
        if not _is_action_accounted_for(state, acc) and acc not in unmet:
            unmet.append(acc)
    return unmet


def validate_action(
    state: AgentState,
    action: str,
    *,
    require_critic_for_finish: bool = False,
) -> ActionValidationResult:
    """Validate a proposed action against allowed actions, outcomes, dependencies, evidence, and state."""
    cleaned = action.strip()
    if cleaned not in ALLOWED_ACTIONS:
        return ActionValidationResult(valid=False, error=f"invalid action '{cleaned}'")

    if cleaned in _terminal_actions(state):
        outcome = _effective_outcome(state, cleaned) or "RESOLVED"
        return ActionValidationResult(
            valid=False,
            error=f"repeated action '{cleaned}' (already {outcome})",
        )

    spec = ACTION_DEPENDENCIES[cleaned]

    if cleaned != "finish":
        blocked = _blocked_reason(state, cleaned)
        if blocked is not None:
            return ActionValidationResult(
                valid=False,
                error=f"action '{cleaned}' is {blocked}",
                blocked_reason=blocked,
            )

        unmet = _unmet_prerequisites(state, cleaned)
        if unmet:
            return ActionValidationResult(
                valid=False,
                error=f"unmet prerequisites for '{cleaned}': {unmet}",
                missing_prerequisites=unmet,
            )

        # Evidence availability & investigation state checks
        if spec.requires_valid_facts:
            if state.facts is not None and state.facts.extraction_status != "COMPLETED":
                return ActionValidationResult(
                    valid=False,
                    error=f"action '{cleaned}' requires valid extracted FIR facts (extraction_status={state.facts.extraction_status})",
                    missing_prerequisites=["run_extraction"],
                )
            if state.facts is None and _effective_outcome(state, "run_extraction") != "COMPLETED":
                return ActionValidationResult(
                    valid=False,
                    error=f"action '{cleaned}' requires extracted FIR facts from 'run_extraction'",
                    missing_prerequisites=["run_extraction"],
                )

        if cleaned == "compare_claim":
            physics_outcome = _effective_outcome(state, "run_physics")
            if state.physics is None and physics_outcome not in {"COMPLETED", "SKIPPED"}:
                return ActionValidationResult(
                    valid=False,
                    error="action 'compare_claim' requires physics output from 'run_physics'",
                    missing_prerequisites=["run_physics"],
                )

        if cleaned == "check_damage_match":
            vision_outcome = _effective_outcome(state, "run_vision")
            if (
                has_case_photos(state)
                and not state.observations
                and vision_outcome not in {"COMPLETED", "SKIPPED"}
            ):
                return ActionValidationResult(
                    valid=False,
                    error="action 'check_damage_match' requires vision observations for uploaded photos",
                    missing_prerequisites=["run_vision"],
                )
    else:
        pending = _pending_non_finish_actions(state)
        if pending:
            return ActionValidationResult(
                valid=False,
                error=f"premature finish while pending actions remain: {pending}",
                missing_prerequisites=pending,
            )
        retrying = _retrying_actions(state)
        if retrying:
            return ActionValidationResult(
                valid=False,
                error=f"premature finish while actions are retrying: {retrying}",
                missing_prerequisites=retrying,
            )
        if require_critic_for_finish and spec.requires_critic_validation and not state.critic_validated:
            return ActionValidationResult(
                valid=False,
                error="finish requires critic validation to pass",
            )

    return ActionValidationResult(valid=True)


def _resolve_missing_prerequisite(
    state: AgentState,
    action: str,
    missing_prerequisites: list[str] | None = None,
    _visited: set[str] | None = None,
) -> str | None:
    """Resolve the first runnable prerequisite action for an invalid out-of-order action."""
    visited = set() if _visited is None else set(_visited)
    if action in visited:
        return None
    visited.add(action)

    candidates = (
        list(missing_prerequisites)
        if missing_prerequisites is not None
        else _unmet_prerequisites(state, action)
    )
    for prereq in candidates:
        if prereq in _terminal_actions(state) or _blocked_reason(state, prereq) is not None:
            continue
        check = validate_action(state, prereq)
        if check.valid:
            return prereq
        deeper = _resolve_missing_prerequisite(
            state,
            prereq,
            check.missing_prerequisites or _unmet_prerequisites(state, prereq),
            visited,
        )
        if deeper is not None:
            return deeper
    return None


def _blocked_actions(state: AgentState) -> dict[str, str]:
    blocked: dict[str, str] = {}
    for act in DETERMINISTIC_ORDER:
        if act == "finish" or act in _terminal_actions(state):
            continue
        reason = _blocked_reason(state, act)
        if reason is not None:
            blocked[act] = reason
    return blocked


def build_state_summary_dict(state: AgentState) -> dict[str, Any]:
    """Create a structured, untrusted-text-free state summary dictionary."""
    terminal = _terminal_actions(state)
    blocked = _blocked_actions(state)
    remaining = [
        act
        for act in DETERMINISTIC_ORDER
        if act not in terminal and act not in blocked
    ]
    dependencies_summary = {
        act: {
            "required": {k: list(v) for k, v in spec.required_outcomes.items()},
            "accounted": list(spec.accounted_actions),
        }
        for act, spec in ACTION_DEPENDENCIES.items()
    }
    return {
        "case_id": state.case_id,
        "step_count": state.step_count,
        "completed_actions": list(state.completed_actions),
        "skipped_actions": list(state.skipped_actions),
        "failed_actions": list(state.failed_actions),
        "retrying_actions": _retrying_actions(state),
        "blocked_actions": blocked,
        "action_outcomes": dict(state.action_outcomes),
        "action_errors": dict(state.action_errors),
        "required_actions": list(CORE_REQUIRED_ACTIONS),
        "optional_actions": list(OPTIONAL_ACTIONS),
        "dependencies": dependencies_summary,
        "remaining_actions": remaining,
        "has_facts": has_valid_facts(state),
        "has_photos": has_case_photos(state),
        "observation_count": len(state.observations),
        "physics_status": state.physics.status if state.physics is not None else None,
        "finding_count": len(state.findings),
        "damage_match_count": len(state.damage_matches),
        "risk_parties": sorted(state.risk.keys()),
        "gap_count": len(state.gaps),
        "drafted_request_count": len(state.drafted_requests),
        "has_route": state.route is not None,
        "critic_validated": state.critic_validated,
        "critic_issues": list(state.critic_issues),
    }


def summarize_state(state: AgentState) -> str:
    """Create a short, untrusted-text-free state summary JSON string for the LLM planner."""
    return json.dumps(build_state_summary_dict(state), indent=2)


def _pending_non_finish_actions(state: AgentState) -> list[str]:
    terminal = _terminal_actions(state)
    return [
        act
        for act in DETERMINISTIC_ORDER
        if act != "finish" and act not in terminal and _blocked_reason(state, act) is None
    ]


def deterministic_plan(
    state: AgentState,
    *,
    reason_prefix: str | None = None,
    proposed_action: str | None = None,
    validation_error: str | None = None,
    replanned: bool = False,
    replan_reason: str | None = None,
    execution_mode: PlannerMode = "deterministic",
    selection_source: SelectionSource = "DETERMINISTIC_SEQUENCE",
    state_summary: dict[str, Any] | None = None,
) -> PlannerDecision:
    """Choose the next runnable unfinished action using the shared executable validation rules."""
    summary_dict = state_summary if state_summary is not None else build_state_summary_dict(state)
    mode_label = format_mode_label(execution_mode)

    for action in DETERMINISTIC_ORDER:
        if action == "finish":
            break
        if not validate_action(state, action).valid:
            continue
        is_retry = _effective_outcome(state, action) == "RETRYING"
        if is_retry:
            prior_err = state.action_errors.get(action, "recoverable failure")
            base_reason = (
                f"Deterministic retry: retrying recoverable action '{action}' after failure ({prior_err})."
            )
            explanation = (
                f"Predefined deterministic sequence retrying '{action}' after recoverable failure: {prior_err}."
                if execution_mode == "deterministic"
                else f"Re-planning retry of '{action}' after recoverable failure: {prior_err}."
            )
            effective_replan = replan_reason or f"Retry after recoverable failure: {prior_err}"
            effective_replanned = True
        else:
            base_reason = f"Deterministic order: next pending action '{action}'."
            explanation = (
                f"Predefined deterministic sequence selected '{action}' (no LLM selection)."
                if execution_mode == "deterministic"
                else f"{reason_prefix or 'Deterministic fallback'} selected '{action}'."
            )
            effective_replan = replan_reason
            effective_replanned = replanned
        reason = f"{reason_prefix}: {base_reason}" if reason_prefix else base_reason
        return PlannerDecision(
            action=action,
            reason=reason,
            execution_mode=execution_mode,
            mode_label=mode_label,
            selection_source=selection_source,
            state_summary=summary_dict,
            planner_explanation=explanation,
            proposed_action=proposed_action or action,
            validation_passed=validation_error is None,
            validation_error=validation_error,
            rejected_action=proposed_action if validation_error is not None else None,
            rejection_reason=validation_error,
            replanned=effective_replanned,
            replan_reason=effective_replan,
        )
    finish_reason = reason_prefix or "Deterministic order: all runnable actions finished."
    finish_explanation = (
        "Predefined deterministic sequence completed all runnable actions; routing to critic before finish (no LLM selection)."
        if execution_mode == "deterministic"
        else f"{reason_prefix or 'Deterministic fallback'}: all runnable actions finished; routing to critic."
    )
    return PlannerDecision(
        action="finish",
        reason=finish_reason,
        execution_mode=execution_mode,
        mode_label=mode_label,
        selection_source=selection_source,
        state_summary=summary_dict,
        planner_explanation=finish_explanation,
        proposed_action=proposed_action or "finish",
        validation_passed=validation_error is None,
        validation_error=validation_error,
        rejected_action=proposed_action if validation_error is not None else None,
        rejection_reason=validation_error,
        replanned=replanned,
        replan_reason=replan_reason,
    )


def _parse_llm_decision(response: Any) -> PlannerDecision:
    parsed = getattr(response, "parsed", None)
    if parsed is not None:
        if isinstance(parsed, PlannerDecision):
            return parsed
        if isinstance(parsed, dict):
            return PlannerDecision.model_validate(parsed)
        return PlannerDecision.model_validate(parsed, from_attributes=True)

    raw_text = getattr(response, "text", None)
    if raw_text:
        return PlannerDecision.model_validate_json(raw_text)

    raise ValueError("Planner LLM response contained neither parsed payload nor JSON text.")


def _validate_decision(state: AgentState, decision: PlannerDecision) -> str | None:
    """Return an error note if decision is invalid, repeated, blocked, or prematurely finishes."""
    return validate_action(state, decision.action).error


def _replan_after_rejection(
    state: AgentState,
    decision: PlannerDecision,
    validation: ActionValidationResult,
    *,
    state_summary: dict[str, Any],
) -> PlannerDecision:
    """Reject an invalid LLM decision and choose a valid prerequisite or fallback action."""
    rejected = decision.action.strip()
    err = validation.error or "validation failed"
    prereq = _resolve_missing_prerequisite(state, rejected, validation.missing_prerequisites)
    if prereq is not None:
        replan_why = (
            f"Rejected '{rejected}' ({err}); selected prerequisite action '{prereq}'."
        )
        explanation = (
            f"LLM proposed '{rejected}' ({decision.reason}), rejected ({err}); "
            f"re-planned to prerequisite '{prereq}'."
        )
        return PlannerDecision(
            action=prereq,
            reason=f"Fallback to deterministic planner ({err}): Selected prerequisite '{prereq}'.",
            execution_mode="llm",
            mode_label=format_mode_label("llm"),
            selection_source="LLM_REPLAN_PREREQUISITE",
            state_summary=state_summary,
            planner_explanation=explanation,
            proposed_action=rejected,
            validation_passed=False,
            validation_error=err,
            rejected_action=rejected,
            rejection_reason=err,
            replanned=True,
            replan_reason=replan_why,
        )

    fallback = deterministic_plan(
        state,
        reason_prefix=f"Fallback to deterministic planner ({err})",
        proposed_action=rejected,
        validation_error=err,
        replanned=True,
        replan_reason=f"Rejected '{rejected}' ({err}); fell back to deterministic plan.",
        execution_mode="llm",
        selection_source="DETERMINISTIC_FALLBACK",
        state_summary=state_summary,
    )
    return fallback


def choose_next_action(
    state: AgentState,
    *,
    client: Any = None,
    planner_mode: str | None = None,
    cache_dir: Path | None = None,
    cache_only: bool | None = None,
) -> PlannerDecision:
    """Choose the next action via LLM structured output with caching and deterministic fallback."""
    mode = resolve_planner_mode(planner_mode)
    summary_dict = build_state_summary_dict(state)
    if mode == "deterministic":
        return deterministic_plan(
            state,
            execution_mode="deterministic",
            selection_source="DETERMINISTIC_SEQUENCE",
            state_summary=summary_dict,
        )

    state_summary = json.dumps(summary_dict, indent=2)
    model_name = _resolve_model()
    resolved_cache_dir = (
        cache_dir
        if cache_dir is not None
        else (settings.cache_dir / "planner")
    )
    cache_key = _compute_planner_cache_key(state_summary, model_name)
    cache_path = resolved_cache_dir / f"{cache_key}.json"

    if cache_path.exists():
        try:
            cached_decision = PlannerDecision.model_validate_json(
                cache_path.read_text(encoding="utf-8")
            )
            if _validate_decision(state, cached_decision) is None:
                clean_action = cached_decision.action.strip()
                clean_reason = cached_decision.reason.strip() or f"LLM chose {clean_action}."
                is_retry = _effective_outcome(state, clean_action) == "RETRYING"
                return PlannerDecision(
                    action=clean_action,
                    reason=clean_reason,
                    execution_mode="llm",
                    mode_label=format_mode_label("llm"),
                    selection_source="LLM_STRUCTURED_OUTPUT",
                    state_summary=summary_dict,
                    planner_explanation=clean_reason,
                    proposed_action=clean_action,
                    validation_passed=True,
                    replanned=is_retry,
                    replan_reason=(
                        f"Retrying '{clean_action}' after failure: {state.action_errors.get(clean_action, 'recoverable failure')}"
                        if is_retry
                        else None
                    ),
                )
        except Exception:
            pass

    if _is_cache_only(cache_only):
        return deterministic_plan(
            state,
            reason_prefix="Fallback to deterministic planner (CACHE_ONLY=true cache miss)",
            replanned=True,
            replan_reason="CACHE_ONLY=true cache miss; used deterministic planner.",
            execution_mode="llm",
            selection_source="DETERMINISTIC_FALLBACK",
            state_summary=summary_dict,
        )

    active_client = client
    if active_client is None:
        api_key = _resolve_api_key()
        if not api_key:
            return deterministic_plan(
                state,
                reason_prefix="Fallback to deterministic planner (GEMINI_API_KEY missing)",
                replanned=True,
                replan_reason="GEMINI_API_KEY missing; used deterministic planner.",
                execution_mode="llm",
                selection_source="DETERMINISTIC_FALLBACK",
                state_summary=summary_dict,
            )
        active_client = genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(timeout=API_TIMEOUT_MS),
        )

    try:
        config = types.GenerateContentConfig(
            system_instruction=PLANNER_SYSTEM_PROMPT,
            temperature=0.0,
            response_mime_type="application/json",
            response_schema=GeminiPlannerSchema,
            http_options=types.HttpOptions(timeout=API_TIMEOUT_MS),
        )
        prompt = f"Current investigation state summary:\n{state_summary}"
        response = active_client.models.generate_content(
            model=model_name,
            contents=prompt,
            config=config,
        )
        decision = _parse_llm_decision(response)
    except Exception as exc:
        return deterministic_plan(
            state,
            reason_prefix=f"Fallback to deterministic planner (LLM error: {type(exc).__name__})",
            replanned=True,
            replan_reason=f"LLM planner error ({type(exc).__name__}); used deterministic planner.",
            execution_mode="llm",
            selection_source="DETERMINISTIC_FALLBACK",
            state_summary=summary_dict,
        )

    validation = validate_action(state, decision.action)
    if not validation.valid:
        return _replan_after_rejection(state, decision, validation, state_summary=summary_dict)

    clean_action = decision.action.strip()
    clean_reason = decision.reason.strip() or f"LLM chose {clean_action}."
    is_retry = _effective_outcome(state, clean_action) == "RETRYING"
    clean_decision = PlannerDecision(
        action=clean_action,
        reason=clean_reason,
        execution_mode="llm",
        mode_label=format_mode_label("llm"),
        selection_source="LLM_STRUCTURED_OUTPUT",
        state_summary=summary_dict,
        planner_explanation=clean_reason,
        proposed_action=clean_action,
        validation_passed=True,
        replanned=is_retry,
        replan_reason=(
            f"Retrying '{clean_action}' after failure: {state.action_errors.get(clean_action, 'recoverable failure')}"
            if is_retry
            else None
        ),
    )
    try:
        resolved_cache_dir.mkdir(parents=True, exist_ok=True)
        cache_path.write_text(clean_decision.model_dump_json(indent=2), encoding="utf-8")
    except OSError:
        pass

    return clean_decision
