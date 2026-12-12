from collections.abc import Mapping, Sequence
from typing import Literal

from pydantic import BaseModel, Field, field_validator

DamageMatch = Literal["FULL", "PARTIAL", "MISMATCH"]
RouteDecision = Literal[
    "ROUTE_TO_SIU_ADJUSTER",
    "STANDARD_ADJUSTER_REVIEW",
    "RECOMMEND_FAST_TRACK_SETTLEMENT_REVIEW",
]


class RoutingInput(BaseModel):
    """Validated inputs for deterministic claim routing."""

    scores: dict[str, int] = Field(default_factory=dict)
    has_conflict: bool = False
    critical_inputs_missing: list[str] = Field(default_factory=list)
    damage_match: DamageMatch = "FULL"

    @field_validator("scores")
    @classmethod
    def _validate_non_negative_scores(cls, values: dict[str, int]) -> dict[str, int]:
        for party, score in values.items():
            if score < 0:
                raise ValueError(f"score for '{party}' must be non-negative")
        return values


class RoutingResult(BaseModel):
    """Deterministic routing recommendation requiring human review."""

    route: RouteDecision
    reason_codes: list[str]
    human_review_required: Literal[True] = True
    final_claim_decision: None = None


def route_case(
    scores: Mapping[str, int] | None = None,
    has_conflict: bool = False,
    critical_inputs_missing: Sequence[str] | None = None,
    damage_match: DamageMatch = "FULL",
) -> RoutingResult:
    """Determine adjuster routing purely from risk scores, conflicts, missing inputs, and damage match."""
    validated = RoutingInput(
        scores=dict(scores) if scores is not None else {},
        has_conflict=has_conflict,
        critical_inputs_missing=[
            item.strip() for item in (critical_inputs_missing or []) if item and item.strip()
        ],
        damage_match=damage_match,
    )

    highest_score = max(validated.scores.values(), default=0)
    reason_codes: list[str] = []

    if highest_score >= 60:
        reason_codes.append("HIGH_RISK_SCORE")
        route: RouteDecision = "ROUTE_TO_SIU_ADJUSTER"
    elif (
        30 <= highest_score <= 59
        or validated.has_conflict
        or bool(validated.critical_inputs_missing)
        or validated.damage_match != "FULL"
    ):
        if 30 <= highest_score <= 59:
            reason_codes.append("MODERATE_RISK_SCORE")
        if validated.has_conflict:
            reason_codes.append("CONFLICT_DETECTED")
        if validated.critical_inputs_missing:
            reason_codes.append("CRITICAL_INPUTS_MISSING")
        if validated.damage_match != "FULL":
            reason_codes.append("DAMAGE_MATCH_NOT_FULL")
        route = "STANDARD_ADJUSTER_REVIEW"
    else:
        reason_codes.append("CLEAN_FAST_TRACK_ELIGIBLE")
        route = "RECOMMEND_FAST_TRACK_SETTLEMENT_REVIEW"

    return RoutingResult(
        route=route,
        reason_codes=reason_codes,
        human_review_required=True,
        final_claim_decision=None,
    )
