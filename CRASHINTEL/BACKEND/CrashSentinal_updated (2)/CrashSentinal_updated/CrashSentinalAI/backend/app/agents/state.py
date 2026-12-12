from typing import Any, Literal

from pydantic import BaseModel, Field

from app.schemas.documents import DocumentResult
from app.schemas.vision import DamageMatch, VehicleLabel, VisionObservation
from app.services.forensic_solver import ComparisonVerdict, SkidToSpeedResult
from app.services.risk_engine import RiskScoreResult
from app.services.routing_engine import RoutingResult

AgentAction = Literal[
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
]

ALLOWED_ACTIONS: tuple[AgentAction, ...] = (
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


class TraceEntry(BaseModel):
    """Single execution trace record for one agent step."""

    step: int
    node: str
    action: str
    reason: str
    planner_note: str | None = None
    status: str
    timestamp: str


class ToolResult(BaseModel):
    """Uniform return contract for every investigator tool."""

    ok: bool
    data: dict[str, Any] = Field(default_factory=dict)
    status_label: str
    error: str | None = None


class Finding(BaseModel):
    """Verified comparison finding backed by two explicit source references."""

    finding_id: str
    party: str
    kind: Literal["SPEED_CONFLICT", "SPEED_CONSISTENT", "UNKNOWN"]
    verdict: ComparisonVerdict | Literal["UNKNOWN"]
    is_conflict: bool = False
    reason: str | None = None
    claimed_speed_kmh: float | None = None
    calculated_range_kmh: dict[str, float] | None = None
    source_references: list[str] = Field(default_factory=list)
    summary: str = ""


class DamageMatchRecord(BaseModel):
    """Per-vehicle comparison between FIR own_vehicle_zone and vision observation."""

    vehicle_label: VehicleLabel
    party: str
    fir_zone: str | None = None
    vision_zone: str | None = None
    match: DamageMatch | Literal["UNKNOWN"]
    status: Literal["COMPLETED", "UNKNOWN"] = "COMPLETED"
    reason: str | None = None
    review_flag: str | None = None


class EvidenceGap(BaseModel):
    """Missing critical or supporting evidence item detected during investigation."""

    gap_id: str
    category: str
    description: str
    party_or_vehicle: str | None = None


class DraftedRequest(BaseModel):
    """Templated evidence request drafted for one detected gap."""

    gap_id: str
    recipient: str
    text: str


class AgentState(BaseModel):
    """Mutable LangGraph state passed across plan, act, observe, critic, and finish."""

    case_id: str
    case_input: dict[str, Any] = Field(default_factory=dict)
    facts: DocumentResult | None = None
    observations: list[VisionObservation] = Field(default_factory=list)
    physics: SkidToSpeedResult | None = None
    findings: list[Finding] = Field(default_factory=list)
    damage_matches: list[DamageMatchRecord] = Field(default_factory=list)
    review_flags: list[str] = Field(default_factory=list)
    risk: dict[str, RiskScoreResult] = Field(default_factory=dict)
    route: RoutingResult | None = None
    gaps: list[EvidenceGap] = Field(default_factory=list)
    drafted_requests: list[DraftedRequest] = Field(default_factory=list)
    completed_actions: list[str] = Field(default_factory=list)
    failed_actions: list[str] = Field(default_factory=list)
    trace: list[TraceEntry] = Field(default_factory=list)
    step_count: int = 0
    needs_human_attention: bool = False

    # Internal orchestration fields for the graph loop
    current_action: str | None = None
    current_reason: str = ""
    current_planner_note: str | None = None
    last_tool_result: ToolResult | None = None
    critic_retries: int = 0
    critic_issues: list[str] = Field(default_factory=list)


class AgentRun(BaseModel):
    """Persisted output of an autonomous investigator run."""

    run_id: str | None = None
    status: Literal["RUNNING", "COMPLETED", "FAILED"] = "COMPLETED"
    pipeline_stage: str = "COMPLETED"
    error: str | None = None
    case_id: str
    case_input: dict[str, Any] = Field(default_factory=dict)
    facts: DocumentResult | None = None
    observations: list[VisionObservation] = Field(default_factory=list)
    physics: SkidToSpeedResult | None = None
    route: RoutingResult | None = None
    findings: list[Finding] = Field(default_factory=list)
    damage_matches: list[DamageMatchRecord] = Field(default_factory=list)
    review_flags: list[str] = Field(default_factory=list)
    risk: dict[str, RiskScoreResult] = Field(default_factory=dict)
    gaps: list[EvidenceGap] = Field(default_factory=list)
    drafted_requests: list[DraftedRequest] = Field(default_factory=list)
    completed_actions: list[str] = Field(default_factory=list)
    failed_actions: list[str] = Field(default_factory=list)
    trace: list[TraceEntry] = Field(default_factory=list)
    needs_human_attention: bool = False
    human_review_required: Literal[True] = True
    final_claim_decision: None = None
