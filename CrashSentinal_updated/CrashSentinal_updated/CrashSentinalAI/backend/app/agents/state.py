from typing import Any, Literal

from pydantic import BaseModel, Field

from app.config import ExecutionMode
from app.schemas.documents import DocumentResult
from app.schemas.narration import NarrationRecord
from app.schemas.provenance import (
    AttributionRole,
    EvidenceRecord,
    EvidenceSourceLocation,
    EvidenceStatus,
    EvidenceType,
    FactNature,
)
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

ActionOutcome = Literal["COMPLETED", "SKIPPED", "FAILED", "RETRYING"]
RunStatus = Literal["RUNNING", "COMPLETED", "PARTIAL", "FAILED"]
PlannerMode = Literal["deterministic", "llm"]
SelectionSource = Literal[
    "DETERMINISTIC_SEQUENCE",
    "LLM_STRUCTURED_OUTPUT",
    "LLM_REPLAN_PREREQUISITE",
    "DETERMINISTIC_FALLBACK",
]

MODE_LABELS: dict[PlannerMode, str] = {
    "deterministic": "DEMO / DETERMINISTIC MODE",
    "llm": "AUTONOMOUS / LLM PLANNER MODE",
}


def format_mode_label(mode: PlannerMode) -> str:
    """Return the explicit display label for deterministic or LLM planner mode."""
    return MODE_LABELS[mode]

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

# Actions that must always finish with COMPLETED for a valid investigation.
CORE_REQUIRED_ACTIONS: tuple[AgentAction, ...] = (
    "run_extraction",
    "score_risk",
    "detect_gaps",
    "route_case",
)

# Actions that are required when their inputs/prerequisites are present, or may intentionally SKIP.
CONDITIONAL_ACTIONS: tuple[AgentAction, ...] = (
    "run_vision",
    "run_physics",
    "compare_claim",
    "check_damage_match",
)

# Optional actions that may legitimately SKIP when not needed (e.g. no gaps).
OPTIONAL_ACTIONS: tuple[AgentAction, ...] = ("draft_evidence_request",)

class ActionDependencySpec(BaseModel):
    """Executable dependency and readiness specification for an agent action."""

    required_outcomes: dict[str, tuple[ActionOutcome, ...]] = Field(default_factory=dict)
    accounted_actions: tuple[str, ...] = ()
    requires_valid_facts: bool = False
    requires_critic_validation: bool = False
    description: str = ""


ACTION_DEPENDENCIES: dict[str, ActionDependencySpec] = {
    "run_extraction": ActionDependencySpec(
        description="Extract explicitly stated facts and quotes from FIR text.",
    ),
    "run_vision": ActionDependencySpec(
        description="Analyze uploaded vehicle photos (intentionally skipped if no photos supplied).",
    ),
    "run_physics": ActionDependencySpec(
        description="Compute skid-to-speed range from scene measurements (intentionally skipped if missing).",
    ),
    "compare_claim": ActionDependencySpec(
        required_outcomes={
            "run_extraction": ("COMPLETED",),
            "run_physics": ("COMPLETED", "SKIPPED"),
        },
        requires_valid_facts=True,
        description="Compare claimed speed against physics output after FIR extraction and physics.",
    ),
    "check_damage_match": ActionDependencySpec(
        required_outcomes={
            "run_extraction": ("COMPLETED",),
            "run_vision": ("COMPLETED", "SKIPPED"),
        },
        requires_valid_facts=True,
        description="Compare FIR damage zones against vision observations.",
    ),
    "score_risk": ActionDependencySpec(
        description="Compute deterministic per-party risk scores.",
    ),
    "detect_gaps": ActionDependencySpec(
        accounted_actions=(
            "run_extraction",
            "run_vision",
            "run_physics",
            "compare_claim",
            "check_damage_match",
            "score_risk",
        ),
        description="Detect missing critical evidence inputs after evidence and risk modules are accounted for.",
    ),
    "draft_evidence_request": ActionDependencySpec(
        required_outcomes={"detect_gaps": ("COMPLETED",)},
        description="Draft templated requests for detected evidence gaps.",
    ),
    "route_case": ActionDependencySpec(
        required_outcomes={
            "score_risk": ("COMPLETED",),
            "detect_gaps": ("COMPLETED",),
        },
        accounted_actions=(
            "run_extraction",
            "run_vision",
            "run_physics",
            "compare_claim",
            "check_damage_match",
            "draft_evidence_request",
        ),
        description="Route case after risk scoring, gap detection, and analysis outcomes are accounted for.",
    ),
    "finish": ActionDependencySpec(
        required_outcomes={
            "score_risk": ("COMPLETED",),
            "detect_gaps": ("COMPLETED",),
            "route_case": ("COMPLETED",),
        },
        accounted_actions=(
            "run_extraction",
            "run_vision",
            "run_physics",
            "compare_claim",
            "check_damage_match",
            "draft_evidence_request",
        ),
        requires_critic_validation=True,
        description="Finalize investigation after all runnable actions resolve and critic validates state.",
    ),
}

ACTION_PREREQUISITES: dict[str, tuple[str, ...]] = {
    action: tuple(spec.required_outcomes.keys())
    for action, spec in ACTION_DEPENDENCIES.items()
    if spec.required_outcomes
}


class PlannerAuditRecord(BaseModel):
    """Structured audit record for every planner decision, validation, and re-planning event."""

    step: int
    execution_mode: PlannerMode = "deterministic"
    mode_label: str = "DEMO / DETERMINISTIC MODE"
    selection_source: SelectionSource = "DETERMINISTIC_SEQUENCE"
    state_summary: dict[str, Any] = Field(default_factory=dict)
    proposed_action: str | None = None
    planner_explanation: str | None = None
    validation_passed: bool = True
    rejected_action: str | None = None
    rejection_reason: str | None = None
    executed_action: str
    replan_reason: str | None = None
    retry_reason: str | None = None
    planner_note: str | None = None
    timestamp: str


class TraceEntry(BaseModel):
    """Single execution trace record for one agent step."""

    step: int
    node: str
    action: str
    reason: str
    planner_note: str | None = None
    status: str
    outcome: ActionOutcome | None = None
    attempt: int = 1
    execution_mode: PlannerMode | None = None
    mode_label: str | None = None
    selection_source: SelectionSource | None = None
    state_summary: dict[str, Any] | None = None
    planner_explanation: str | None = None
    proposed_action: str | None = None
    validation_passed: bool | None = None
    rejected_action: str | None = None
    rejection_reason: str | None = None
    replan_reason: str | None = None
    retry_reason: str | None = None
    tool_ok: bool | None = None
    tool_status_label: str | None = None
    tool_error: str | None = None
    tool_result_summary: str | None = None
    next_action: str | None = None
    next_action_reason: str | None = None
    timestamp: str


class ToolResult(BaseModel):
    """Uniform return contract for every investigator tool."""

    ok: bool
    data: dict[str, Any] = Field(default_factory=dict)
    status_label: str
    outcome: ActionOutcome | None = None
    recoverable: bool = False
    error: str | None = None


def resolve_tool_outcome(result: ToolResult) -> ActionOutcome:
    """Resolve explicit ActionOutcome from a ToolResult (preserving legacy mocks)."""
    if result.outcome is not None:
        return result.outcome
    if not result.ok:
        return "FAILED"
    if result.status_label.strip().upper() in {"SKIPPED", "NOT_RUN"}:
        return "SKIPPED"
    return "COMPLETED"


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
    evidence_ids: list[str] = Field(default_factory=list)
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
    evidence_ids: list[str] = Field(default_factory=list)


class EvidenceGap(BaseModel):
    """Missing critical or supporting evidence item detected during investigation."""

    gap_id: str
    category: str
    description: str
    party_or_vehicle: str | None = None
    evidence_ids: list[str] = Field(default_factory=list)


class DraftedRequest(BaseModel):
    """Templated evidence request drafted for one detected gap."""

    gap_id: str
    recipient: str
    text: str


class AgentState(BaseModel):
    """Mutable LangGraph state passed across plan, act, observe, critic, and finish."""

    case_id: str
    planner_mode: PlannerMode = "deterministic"
    mode_label: str = "DEMO / DETERMINISTIC MODE"
    execution_mode: ExecutionMode | None = None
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
    evidence_records: list[EvidenceRecord] = Field(default_factory=list)
    completed_actions: list[str] = Field(default_factory=list)
    skipped_actions: list[str] = Field(default_factory=list)
    failed_actions: list[str] = Field(default_factory=list)
    action_outcomes: dict[str, ActionOutcome] = Field(default_factory=dict)
    action_attempts: dict[str, int] = Field(default_factory=dict)
    action_errors: dict[str, str] = Field(default_factory=dict)
    planner_history: list[PlannerAuditRecord] = Field(default_factory=list)
    trace: list[TraceEntry] = Field(default_factory=list)
    step_count: int = 0
    needs_human_attention: bool = False

    # Internal orchestration fields for the graph loop
    current_action: str | None = None
    current_reason: str = ""
    current_planner_note: str | None = None
    current_planner_record: PlannerAuditRecord | None = None
    last_tool_result: ToolResult | None = None
    critic_retries: int = 0
    critic_issues: list[str] = Field(default_factory=list)
    critic_validated: bool = False
    narration: NarrationRecord | None = None


class AgentRun(BaseModel):
    """Persisted output of an autonomous investigator run."""

    run_id: str | None = None
    status: RunStatus = "COMPLETED"
    error: str | None = None
    case_id: str
    planner_mode: PlannerMode = "deterministic"
    mode_label: str = "DEMO / DETERMINISTIC MODE"
    execution_mode: ExecutionMode | None = None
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
    evidence_records: list[EvidenceRecord] = Field(default_factory=list)
    completed_actions: list[str] = Field(default_factory=list)
    skipped_actions: list[str] = Field(default_factory=list)
    failed_actions: list[str] = Field(default_factory=list)
    action_outcomes: dict[str, ActionOutcome] = Field(default_factory=dict)
    critic_issues: list[str] = Field(default_factory=list)
    planner_history: list[PlannerAuditRecord] = Field(default_factory=list)
    trace: list[TraceEntry] = Field(default_factory=list)
    narration: NarrationRecord | None = None
    needs_human_attention: bool = False
    human_review_required: Literal[True] = True
    final_claim_decision: None = None


def has_valid_facts(state: AgentState) -> bool:
    """Return True only when FIR extraction completed with non-empty verified statements."""
    return (
        state.facts is not None
        and state.facts.extraction_status == "COMPLETED"
        and bool(state.facts.statements)
        and "run_extraction" not in state.failed_actions
        and state.action_outcomes.get("run_extraction") != "FAILED"
    )


def has_case_photos(state: AgentState) -> bool:
    """Return True when case_input declares at least one evidence photo."""
    evidence = state.case_input.get("evidence") or {}
    photos = evidence.get("photos") or []
    return bool(photos)


def has_skid_measurements(state: AgentState) -> bool:
    """Return True when case_input supplies both skid_length_m (> 0) and skid_owner."""
    measurements = state.case_input.get("measurements") or {}
    skid_len = measurements.get("skid_length_m")
    skid_owner = str(measurements.get("skid_owner") or "").strip()
    if skid_len is None or isinstance(skid_len, bool) or not skid_owner:
        return False
    try:
        return float(skid_len) > 0
    except (TypeError, ValueError):
        return False


def has_valid_friction_inputs(state: AgentState) -> bool:
    """Return True when measured friction exists or road_condition is supported ('dry' or 'wet')."""
    measurements = state.case_input.get("measurements") or {}
    if measurements.get("measured_mu") is not None or measurements.get("measured_friction_range") is not None:
        return True
    road_cond = str(state.case_input.get("road_condition") or "").strip().lower()
    return road_cond in {"dry", "wet"}
