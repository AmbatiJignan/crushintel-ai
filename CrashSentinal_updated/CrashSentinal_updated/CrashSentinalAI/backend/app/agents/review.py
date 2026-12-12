import copy
from collections.abc import Mapping, Sequence
from datetime import datetime, timezone
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

from app.agents import provenance
from app.agents.state import AgentRun, AgentState
from app.agents.tools import build_review_flags, compute_overall_damage_match
from app.errors import AppError
from app.schemas.provenance import EvidenceRecord, EvidenceSourceLocation
from app.services import risk_engine, routing_engine
from app.services.risk_engine import IndicatorInput, IndicatorStatus, RiskScoreResult

KnownParty = Literal["DRIVER_A", "DRIVER_B"]
KnownIndicatorId = Literal[
    "POLICY_NEW",
    "PRIOR_REAR_END_CLAIMS",
    "ABRUPT_STOP_NO_HAZARD",
    "PRE_EXISTING_DAMAGE",
]
ReviewDecision = Literal["CONFIRMED", "REJECTED", "UNRESOLVED"]

RECORD_DERIVED_INDICATORS: frozenset[str] = frozenset(
    {"POLICY_NEW", "PRIOR_REAR_END_CLAIMS"}
)
REVIEWER_ASSERTABLE_INDICATORS: frozenset[str] = frozenset(
    {"ABRUPT_STOP_NO_HAZARD", "PRE_EXISTING_DAMAGE"}
)


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class ReviewRequest(BaseModel):
    """Validated payload for human reviewer indicator adjudication."""

    party: KnownParty
    indicator_id: KnownIndicatorId
    decision: ReviewDecision
    reason: str
    reviewer: str = "demo_user"

    @field_validator("reason")
    @classmethod
    def _validate_reason_min_length(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 5:
            raise ValueError("reason must be at least 5 characters")
        return cleaned

    @field_validator("reviewer")
    @classmethod
    def _validate_reviewer_non_empty(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("reviewer must not be empty")
        return cleaned


class ReviewAuditEntry(BaseModel):
    """Structured audit entry appended when a reviewer adjudicates a risk indicator."""

    actor: str
    role: Literal["reviewer"] = "reviewer"
    action: Literal["REVIEW_INDICATOR"] = "REVIEW_INDICATOR"
    party: KnownParty
    indicator_id: str
    before: dict[str, Any] = Field(default_factory=dict)
    after: dict[str, Any] = Field(default_factory=dict)
    reason: str
    rule_version: str
    timestamp: str


def _reconstruct_indicators(party_risk: RiskScoreResult | None) -> list[IndicatorInput]:
    """Rebuild an ordered IndicatorInput list from a party's RiskScoreResult."""
    if party_risk is None:
        return []
    items: list[IndicatorInput] = []
    for ind in party_risk.included:
        items.append(
            IndicatorInput(
                id=ind.id,
                source=ind.source,
                status="CONFIRMED",
                explanation=ind.reason,
                evidence_ids=list(ind.evidence_ids),
            )
        )
    for ind in party_risk.excluded:
        status: IndicatorStatus = (
            "REJECTED" if ind.reason == "STATUS_REJECTED" else "UNCONFIRMED"
        )
        items.append(
            IndicatorInput(
                id=ind.id,
                source=ind.source,
                status=status,
                explanation="",
                evidence_ids=list(ind.evidence_ids),
            )
        )
    return items


def _current_indicator_status(
    party_risk: RiskScoreResult | None,
    party: str,
    indicator_id: str,
    audit_entries: Sequence[Mapping[str, Any]],
) -> str:
    """Determine the current review status of (party, indicator_id) from run and audit history."""
    if party_risk is not None:
        for ind in party_risk.included:
            if ind.id == indicator_id:
                return "CONFIRMED"
        for ind in party_risk.excluded:
            if ind.id == indicator_id:
                if ind.reason == "STATUS_REJECTED":
                    return "REJECTED"
                for entry in reversed(audit_entries):
                    if (
                        entry.get("action") == "REVIEW_INDICATOR"
                        and entry.get("party") == party
                        and entry.get("indicator_id") == indicator_id
                    ):
                        after_status = (entry.get("after") or {}).get("status")
                        if isinstance(after_status, str) and after_status:
                            return after_status
                        break
                return "UNCONFIRMED"
    return "NOT_RAISED"


def apply_indicator_review(
    agent_run: AgentRun,
    payload: ReviewRequest,
    *,
    audit_entries: Sequence[Mapping[str, Any]] = (),
) -> tuple[AgentRun, ReviewAuditEntry]:
    """Apply a reviewer indicator decision to a copy of the run and recompute risk & routing."""
    party_risk = agent_run.risk.get(payload.party)
    indicators = _reconstruct_indicators(party_risk)
    existing = next((item for item in indicators if item.id == payload.indicator_id), None)

    current_status = _current_indicator_status(
        party_risk, payload.party, payload.indicator_id, audit_entries
    )
    if payload.decision == current_status:
        raise AppError(
            status_code=409,
            error_code="NO_CHANGE",
            message=(
                f"Indicator '{payload.indicator_id}' for '{payload.party}' "
                f"is already '{current_status}'."
            ),
        )

    if (
        payload.indicator_id in RECORD_DERIVED_INDICATORS
        and payload.decision == "CONFIRMED"
        and (existing is None or existing.source == "reviewer_entered")
    ):
        raise AppError(
            status_code=422,
            error_code="INDICATOR_NOT_CONFIRMABLE",
            message=(
                f"Record-derived indicator '{payload.indicator_id}' cannot be confirmed "
                f"for '{payload.party}' because it was not raised from case records."
            ),
        )

    timestamp_now = _utc_now_iso()
    review_ev_id = f"ev_review_{payload.party}_{payload.indicator_id.lower()}"
    review_record = EvidenceRecord(
        evidence_id=review_ev_id,
        source_file="human_review_audit_log",
        evidence_type="HUMAN_REVIEW_DECISION",
        attribution=payload.party,
        attribution_role="PARTY",
        fact_nature="HUMAN_VERIFIED_FACT",
        source_location=EvidenceSourceLocation(
            record_id=f"{payload.party}:{payload.indicator_id}",
            input_source=f"reviewer:{payload.reviewer}",
        ),
        evidence_status="HUMAN_VERIFIED",
        verification_status=payload.decision,
        timestamp=timestamp_now,
        record_version=str(party_risk.rule_version if party_risk else risk_engine.RULE_VERSION),
        summary=f"{payload.reviewer} marked {payload.indicator_id} as {payload.decision}: {payload.reason}",
    )

    risk_status: IndicatorStatus = (
        "UNCONFIRMED" if payload.decision == "UNRESOLVED" else payload.decision
    )
    updated_indicators: list[IndicatorInput] = []
    replaced = False
    for item in indicators:
        if item.id == payload.indicator_id:
            merged_ids = list(dict.fromkeys([*item.evidence_ids, review_ev_id]))
            updated_indicators.append(
                IndicatorInput(
                    id=item.id,
                    source=item.source,
                    status=risk_status,
                    explanation=payload.reason,
                    evidence_ids=merged_ids,
                )
            )
            replaced = True
        else:
            updated_indicators.append(item)

    if not replaced:
        updated_indicators.append(
            IndicatorInput(
                id=payload.indicator_id,
                source="reviewer_entered",
                status=risk_status,
                explanation=payload.reason,
                evidence_ids=[review_ev_id],
            )
        )

    rule_version = (
        party_risk.rule_version
        if party_risk is not None and party_risk.rule_version
        else risk_engine.RULE_VERSION
    )
    new_party_risk = risk_engine.score_risk(
        party=payload.party,
        indicators=updated_indicators,
        rule_version=rule_version,
    )

    new_risk = copy.deepcopy(agent_run.risk)
    new_risk[payload.party] = new_party_risk

    scores = {p: res.score for p, res in new_risk.items()}
    has_conflict = any(finding.is_conflict for finding in agent_run.findings)
    critical_inputs_missing = [gap.gap_id for gap in agent_run.gaps]
    damage_match = compute_overall_damage_match(
        AgentState(
            case_id=agent_run.case_id,
            damage_matches=agent_run.damage_matches,
        )
    )
    new_route = routing_engine.route_case(
        scores=scores,
        has_conflict=has_conflict,
        critical_inputs_missing=critical_inputs_missing,
        damage_match=damage_match,
    )

    temp_state = AgentState(
        case_id=agent_run.case_id,
        case_input=copy.deepcopy(agent_run.case_input),
        facts=agent_run.facts,
        observations=list(agent_run.observations),
        physics=agent_run.physics,
        findings=list(agent_run.findings),
        damage_matches=list(agent_run.damage_matches),
        risk=new_risk,
        route=new_route,
        gaps=list(agent_run.gaps),
    )
    new_review_flags = build_review_flags(temp_state)

    updated_records = provenance.merge_evidence_records(
        list(agent_run.evidence_records), [review_record]
    )
    updated_run = agent_run.model_copy(
        update={
            "risk": new_risk,
            "route": new_route,
            "review_flags": new_review_flags,
            "evidence_records": updated_records,
            "human_review_required": True,
            "final_claim_decision": None,
        }
    )

    before_score = party_risk.score if party_risk is not None else 0
    before_route = agent_run.route.route if agent_run.route is not None else None
    audit_entry = ReviewAuditEntry(
        actor=payload.reviewer,
        role="reviewer",
        action="REVIEW_INDICATOR",
        party=payload.party,
        indicator_id=payload.indicator_id,
        before={
            "status": current_status,
            "score": before_score,
            "route": before_route,
        },
        after={
            "status": payload.decision,
            "score": new_party_risk.score,
            "route": new_route.route,
        },
        reason=payload.reason,
        rule_version=new_party_risk.rule_version,
        timestamp=timestamp_now,
    )
    return updated_run, audit_entry
