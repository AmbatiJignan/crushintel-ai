import re
from typing import Any

from pydantic import BaseModel, Field

from app.agents.state import AgentState
from app.agents.tools import compute_routing_inputs
from app.services import routing_engine

FORBIDDEN_WORDS_PATTERN = re.compile(r"\b(fraud|fraudster|guilty|liable)\b", re.IGNORECASE)
NUMBER_PATTERN = re.compile(r"\d+(?:\.\d+)?")


class CriticResult(BaseModel):
    """Deterministic verification outcome before finishing an investigation."""

    passed: bool
    issues: list[str] = Field(default_factory=list)
    retry_actions: list[str] = Field(default_factory=list)


def _collect_state_numbers(value: Any, str_tokens: set[str], float_values: set[float]) -> None:
    if value is None or isinstance(value, bool):
        return
    if isinstance(value, (int, float)):
        float_values.add(float(value))
        str_tokens.add(str(value))
        if isinstance(value, float) and value.is_integer():
            str_tokens.add(str(int(value)))
        return
    if isinstance(value, str):
        for match in NUMBER_PATTERN.findall(value):
            str_tokens.add(match)
            try:
                float_values.add(float(match))
            except ValueError:
                pass
        return
    if isinstance(value, BaseModel):
        _collect_state_numbers(value.model_dump(), str_tokens, float_values)
        return
    if isinstance(value, dict):
        for v in value.values():
            _collect_state_numbers(v, str_tokens, float_values)
        return
    if isinstance(value, (list, tuple, set)):
        for item in value:
            _collect_state_numbers(item, str_tokens, float_values)


def _extract_state_numbers(state: AgentState) -> tuple[set[str], set[float]]:
    str_tokens: set[str] = set()
    float_values: set[float] = set()
    sources = (
        state.case_id,
        state.case_input,
        state.facts,
        state.observations,
        state.physics,
        state.findings,
        state.damage_matches,
        state.risk,
        state.route,
        state.gaps,
    )
    for item in sources:
        _collect_state_numbers(item, str_tokens, float_values)
    return str_tokens, float_values


def evaluate_state(state: AgentState) -> CriticResult:
    """Run all pure-code verification checks on AgentState prior to finish."""
    issues: list[str] = []
    retry_actions: list[str] = []

    # 1. Every finding must have two non-empty source references.
    for finding in state.findings:
        refs = [ref.strip() for ref in finding.source_references if ref and ref.strip()]
        if len(refs) != 2:
            issues.append(
                f"Finding '{finding.finding_id}' must have exactly 2 source references (got {len(refs)})."
            )
            if "compare_claim" not in retry_actions:
                retry_actions.append("compare_claim")

    # 2 & 3. Drafted text must contain no forbidden words and no ungrounded numbers.
    state_tokens, state_floats = _extract_state_numbers(state)
    for req in state.drafted_requests:
        text = req.text or ""
        forbidden = FORBIDDEN_WORDS_PATTERN.findall(text)
        if forbidden:
            issues.append(
                f"Drafted request '{req.gap_id}' contains forbidden word(s): {', '.join(sorted(set(forbidden)))}."
            )
            if "draft_evidence_request" not in retry_actions:
                retry_actions.append("draft_evidence_request")

        for num_token in NUMBER_PATTERN.findall(text):
            matches_token = num_token in state_tokens
            matches_float = False
            try:
                matches_float = float(num_token) in state_floats
            except ValueError:
                pass
            if not (matches_token or matches_float):
                issues.append(
                    f"Drafted request '{req.gap_id}' contains number '{num_token}' not present in state."
                )
                if "draft_evidence_request" not in retry_actions:
                    retry_actions.append("draft_evidence_request")

    # 4. Route must equal what routing_engine returns for current state.
    expected_route = routing_engine.route_case(**compute_routing_inputs(state))
    if state.route is None:
        issues.append("Route has not been computed by routing_engine.")
        if "route_case" not in retry_actions:
            retry_actions.append("route_case")
    elif (
        state.route.route != expected_route.route
        or state.route.reason_codes != expected_route.reason_codes
        or state.route.human_review_required is not True
        or state.route.final_claim_decision is not None
    ):
        issues.append(
            f"Route mismatch: state has '{state.route.route}' ({state.route.reason_codes}) "
            f"but routing_engine returned '{expected_route.route}' ({expected_route.reason_codes})."
        )
        if "route_case" not in retry_actions:
            retry_actions.append("route_case")

    return CriticResult(
        passed=len(issues) == 0,
        issues=issues,
        retry_actions=retry_actions,
    )
