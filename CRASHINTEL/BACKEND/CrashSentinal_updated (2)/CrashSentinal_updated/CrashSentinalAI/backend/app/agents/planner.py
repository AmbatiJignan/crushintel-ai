import hashlib
import json
import os
from pathlib import Path
from typing import Any, Literal

from google import genai
from google.genai import types
from pydantic import BaseModel

from app.agents.state import ALLOWED_ACTIONS, AgentAction, AgentState
from app.config import is_demo_mode, settings

API_TIMEOUT_MS = 30_000
PLANNER_PROMPT_VERSION = "v1"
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
2. Never repeat an action already listed in completed_actions or failed_actions.
3. Respect tool dependencies:
   - compare_claim requires run_extraction and run_physics.
   - check_damage_match requires run_extraction and run_vision.
   - draft_evidence_request requires detect_gaps (even when gap_count is 0).
   - route_case should run after findings, damage match, risk scoring, and gap detection.
   - Choose finish only after every other action has been completed."""


class PlannerDecision(BaseModel):
    """Structured planner output specifying the next action and planner rationale note."""

    action: str
    reason: str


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


def summarize_state(state: AgentState) -> str:
    """Create a short, untrusted-text-free state summary for the LLM planner."""
    done = set(state.completed_actions) | set(state.failed_actions)
    remaining = [act for act in DETERMINISTIC_ORDER if act not in done]
    summary = {
        "case_id": state.case_id,
        "step_count": state.step_count,
        "completed_actions": state.completed_actions,
        "failed_actions": state.failed_actions,
        "remaining_actions": remaining,
        "has_facts": state.facts is not None,
        "observation_count": len(state.observations),
        "physics_status": state.physics.status if state.physics is not None else None,
        "finding_count": len(state.findings),
        "damage_match_count": len(state.damage_matches),
        "risk_parties": sorted(state.risk.keys()),
        "gap_count": len(state.gaps),
        "drafted_request_count": len(state.drafted_requests),
        "has_route": state.route is not None,
        "critic_issues": state.critic_issues,
    }
    return json.dumps(summary, indent=2)


def _pending_non_finish_actions(state: AgentState) -> list[str]:
    done = set(state.completed_actions) | set(state.failed_actions)
    return [act for act in DETERMINISTIC_ORDER if act != "finish" and act not in done]


def deterministic_plan(
    state: AgentState,
    *,
    reason_prefix: str | None = None,
) -> PlannerDecision:
    """Choose the next unfinished action in fixed deterministic order."""
    done = set(state.completed_actions) | set(state.failed_actions)
    for action in DETERMINISTIC_ORDER:
        if action not in done:
            base_reason = f"Deterministic order: next pending action '{action}'."
            reason = f"{reason_prefix}: {base_reason}" if reason_prefix else base_reason
            return PlannerDecision(action=action, reason=reason)
    return PlannerDecision(
        action="finish",
        reason=reason_prefix or "Deterministic order: all actions finished.",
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
    """Return an error note if decision is invalid, repeated, or prematurely finishes."""
    action = decision.action.strip()
    if action not in ALLOWED_ACTIONS:
        return f"invalid action '{action}'"
    if action in state.completed_actions or action in state.failed_actions:
        return f"repeated action '{action}'"
    if action == "finish" and _pending_non_finish_actions(state):
        return f"premature finish while pending actions remain: {_pending_non_finish_actions(state)}"
    return None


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
    if mode == "deterministic":
        return deterministic_plan(state)

    state_summary = summarize_state(state)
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
                return PlannerDecision(
                    action=clean_action,
                    reason=cached_decision.reason.strip() or f"LLM chose {clean_action}.",
                )
        except Exception:
            pass

    if _is_cache_only(cache_only):
        return deterministic_plan(
            state,
            reason_prefix="Fallback to deterministic planner (CACHE_ONLY=true cache miss)",
        )

    active_client = client
    if active_client is None:
        api_key = _resolve_api_key()
        if not api_key:
            return deterministic_plan(
                state,
                reason_prefix="Fallback to deterministic planner (GEMINI_API_KEY missing)",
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
        )

    validation_error = _validate_decision(state, decision)
    if validation_error is not None:
        return deterministic_plan(
            state,
            reason_prefix=f"Fallback to deterministic planner ({validation_error})",
        )

    clean_decision = PlannerDecision(
        action=decision.action.strip(),
        reason=decision.reason.strip() or f"LLM chose {decision.action.strip()}.",
    )
    try:
        resolved_cache_dir.mkdir(parents=True, exist_ok=True)
        cache_path.write_text(clean_decision.model_dump_json(indent=2), encoding="utf-8")
    except OSError:
        pass

    return clean_decision
