from collections.abc import Mapping, Sequence
from typing import Any, Literal

from pydantic import BaseModel, Field

RULE_VERSION = "demo-1"
MAX_RISK_SCORE = 90

INDICATOR_WEIGHTS: dict[str, int] = {
    "POLICY_NEW": 25,
    "PRIOR_REAR_END_CLAIMS": 25,
    "ABRUPT_STOP_NO_HAZARD": 25,
    "PRE_EXISTING_DAMAGE": 15,
}

IndicatorStatus = Literal["CONFIRMED", "UNCONFIRMED", "REJECTED"]


class IndicatorInput(BaseModel):
    """Single risk indicator signal supplied for a party."""

    id: str = Field(..., min_length=1)
    source: str = Field(..., min_length=1)
    status: IndicatorStatus
    explanation: str = ""
    evidence_ids: list[str] = Field(default_factory=list)


class EvaluatedIndicator(BaseModel):
    """Indicator entry recorded as included or excluded in the risk score."""

    id: str
    weight: int
    source: str
    reason: str
    evidence_ids: list[str] = Field(default_factory=list)


class RiskScoreResult(BaseModel):
    """Deterministic risk indicator evaluation for one party."""

    party: str
    score: int = Field(..., ge=0, le=MAX_RISK_SCORE)
    score_type: Literal["RISK_INDICATOR_NOT_PROBABILITY"] = "RISK_INDICATOR_NOT_PROBABILITY"
    included: list[EvaluatedIndicator] = Field(default_factory=list)
    excluded: list[EvaluatedIndicator] = Field(default_factory=list)
    rule_version: str = RULE_VERSION


def score_risk(
    party: str,
    indicators: Sequence[IndicatorInput | Mapping[str, Any]] | None = None,
    indicator_weights: Mapping[str, int] | None = None,
    rule_version: str = RULE_VERSION,
) -> RiskScoreResult:
    """Compute a deterministic risk indicator score for a single party."""
    cleaned_party = party.strip()
    if not cleaned_party:
        raise ValueError("party must not be empty")

    weights = dict(INDICATOR_WEIGHTS if indicator_weights is None else indicator_weights)
    items = list(indicators) if indicators is not None else []

    included: list[EvaluatedIndicator] = []
    excluded: list[EvaluatedIndicator] = []
    counted_ids: set[str] = set()
    total_score = 0

    for raw_item in items:
        item = (
            raw_item
            if isinstance(raw_item, IndicatorInput)
            else IndicatorInput.model_validate(raw_item)
        )

        if item.status != "CONFIRMED":
            excluded.append(
                EvaluatedIndicator(
                    id=item.id,
                    weight=0,
                    source=item.source,
                    reason=f"STATUS_{item.status}",
                    evidence_ids=list(item.evidence_ids),
                )
            )
            continue

        if item.id not in weights:
            excluded.append(
                EvaluatedIndicator(
                    id=item.id,
                    weight=0,
                    source=item.source,
                    reason="UNKNOWN_INDICATOR",
                    evidence_ids=list(item.evidence_ids),
                )
            )
            continue

        if item.id in counted_ids:
            excluded.append(
                EvaluatedIndicator(
                    id=item.id,
                    weight=0,
                    source=item.source,
                    reason="DUPLICATE_INDICATOR",
                    evidence_ids=list(item.evidence_ids),
                )
            )
            continue

        weight = weights[item.id]
        counted_ids.add(item.id)
        total_score += weight
        included.append(
            EvaluatedIndicator(
                id=item.id,
                weight=weight,
                source=item.source,
                reason=item.explanation.strip() or "CONFIRMED",
                evidence_ids=list(item.evidence_ids),
            )
        )

    bounded_score = min(total_score, MAX_RISK_SCORE)

    return RiskScoreResult(
        party=cleaned_party,
        score=bounded_score,
        included=included,
        excluded=excluded,
        rule_version=rule_version,
    )
