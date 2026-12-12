from typing import Any, Generic, Literal, TypeVar

from pydantic import BaseModel, Field

ProvenanceCategory = Literal[
    "USER_PROVIDED",
    "MEASURED",
    "AI_OBSERVED",
    "CALCULATED",
    "ASSUMED",
    "UNKNOWN",
]

ReconstructionStatus = Literal[
    "READY",
    "ILLUSTRATIVE_ONLY",
    "INSUFFICIENT_DATA",
]

EvidenceSupportLevel = Literal[
    "HIGH EVIDENCE SUPPORT",
    "MODERATE EVIDENCE SUPPORT",
    "LIMITED EVIDENCE SUPPORT",
    "INSUFFICIENT EVIDENCE",
]

ScenarioCategory = Literal[
    "rear_end",
    "head_on",
    "front_to_side",
    "side_impact",
    "t_bone",
    "sideswipe",
    "angled_collision",
    "intersection_collision",
    "lane_change",
    "stationary_impact",
    "roadside_displacement",
    "undetermined_illustrative",
]

T = TypeVar("T")


class ProvenanceValue(BaseModel, Generic[T]):
    """Strict provenance envelope ensuring unknown facts are never fabricated."""

    value: T | None = None
    unit: str | None = None
    provenance: ProvenanceCategory
    source: str
    confidence: float | None = Field(default=None, ge=0.0, le=1.0)
    explanation: str
    evidence_ref: str | None = None
    eligible_for_physics: bool = False


class CoordinateSystemSpec(BaseModel):
    unit: Literal["meters"] = "meters"
    up_axis: Literal["Y"] = "Y"
    forward_axis: Literal["Z"] = "Z"


class CoordinateConventionSpec(BaseModel):
    position_unit: Literal["meters"] = "meters"
    rotation_unit: Literal["radians"] = "radians"
    up_axis: Literal["Y"] = "Y"
    forward_axis: Literal["Z"] = "Z"
    handedness: Literal["right_handed"] = "right_handed"


class RoadSceneSpec(BaseModel):
    road_id: ProvenanceValue[str]
    road_type: ProvenanceValue[str]
    lane_count: ProvenanceValue[int]
    surface_condition: ProvenanceValue[str]
    weather: ProvenanceValue[str]
    location_label: ProvenanceValue[str]


class DamageAttachmentSpec(BaseModel):
    """Vehicle-local 3D coordinates (+Z forward, +Y up, +X left, -X right) for damage mapping."""

    zone: str
    center_m: list[float]
    normal_m: list[float]
    extents_m: list[float]
    crush_depth_m: float
    target_meshes: list[str] = Field(default_factory=list)
    provenance: ProvenanceCategory = "AI_OBSERVED"


class StructuredEvidenceObservation(BaseModel):
    """Normalized, deduplicated evidence observation record linked to uploaded image(s)."""

    observation_id: str
    case_id: str
    vehicle_id: Literal["vehicle_a", "vehicle_b", "scene"]
    source_image_id: str
    supporting_image_ids: list[str] = Field(default_factory=list)
    vehicle_component: str
    damage_region: str
    damage_type: str
    damage_direction: str = "unknown"
    estimated_severity: Literal["MINOR", "MODERATE", "SEVERE", "NONE", "UNKNOWN"]
    confidence_level: Literal["HIGH", "MEDIUM", "LOW", "UNCERTAIN", "UNKNOWN"] = "MEDIUM"
    provenance: ProvenanceCategory = "AI_OBSERVED"
    uncertainty: str = ""
    supporting_description: str = ""


class DamageObservationRef(BaseModel):
    observation_id: str | None = None
    image_id: str
    supporting_image_ids: list[str] = Field(default_factory=list)
    evidence_url: str | None = None
    damage_zone: str
    additional_zones: list[str] = Field(default_factory=list)
    severity: str
    description: str
    vehicle_view: str = "unknown"
    observed_vehicle_type: str = "unknown"
    observed_make_model: str | None = None
    observed_color: str | None = None
    image_quality: str = "CLEAR"
    damage_direction: str = "unknown"
    damage_types: list[str] = Field(default_factory=list)
    damaged_components: list[str] = Field(default_factory=list)
    visibility_limitations: list[str] = Field(default_factory=list)
    evidence_limitations: list[str] = Field(default_factory=list)
    has_glass_damage: bool = False
    has_light_damage: bool = False
    paint_transfer_color: str | None = None
    attachments: list[DamageAttachmentSpec] = Field(default_factory=list)
    confidence: float | None = None
    provenance: ProvenanceCategory = "AI_OBSERVED"
    verification_status: str = "UNVERIFIED"
    fir_match_status: str | None = None


class LaneMotionAnchor(BaseModel):
    road_id: str
    lane_index: int
    t_initial: float
    t_collision: float
    t_final: float
    lateral_offset_m: float = 0.0
    yaw_offset_rad: float = 0.0
    start_dist_m: float = 0.0
    collision_dist_m: float = 0.0
    final_dist_m: float = 0.0
    approach_mode: Literal["along_lane", "crossing_road", "lane_change", "stationary"] = "along_lane"
    initial_speed_mps: float = 0.0
    impact_speed_mps: float = 0.0
    post_impact_speed_mps: float = 0.0
    post_yaw_drift_rad: float = 0.0
    post_lateral_drift_m: float = 0.0
    speed_provenance: ProvenanceCategory = "ASSUMED"
    provenance: ProvenanceCategory = "ASSUMED"


class VehicleTransformSpec(BaseModel):
    position_m: list[float] = Field(default_factory=lambda: [0.0, 0.0, 0.0])
    rotation_rad: list[float] = Field(default_factory=lambda: [0.0, 0.0, 0.0])
    provenance: ProvenanceCategory = "ASSUMED"


class VehicleReconstructionSpec(BaseModel):
    vehicle_id: Literal["vehicle_a", "vehicle_b"]
    party: Literal["DRIVER_A", "DRIVER_B"]
    model: Literal["toyota_fortuner", "mercedes_gls_580"]
    asset_reference: str = ""
    display_name: str
    dimensions_m: dict[str, ProvenanceValue[float]]
    mass_kg: ProvenanceValue[float]
    travel_direction: ProvenanceValue[str]
    speed_pre_braking_kmh: ProvenanceValue[dict[str, float]]
    speed_claimed_kmh: ProvenanceValue[float]
    speed_at_impact_kmh: ProvenanceValue[float]
    initial_transform: VehicleTransformSpec = Field(default_factory=VehicleTransformSpec)
    final_transform: VehicleTransformSpec = Field(default_factory=VehicleTransformSpec)
    motion_anchor: LaneMotionAnchor
    damage_observations: list[DamageObservationRef] = Field(default_factory=list)
    evidence_references: list[str] = Field(default_factory=list)


class CollisionPhysicsSummary(BaseModel):
    """Fixed-timestep planar rigid-body collision parameters (marked ASSUMED when unmeasured)."""

    timestep_s: float = 1.0 / 120.0
    restitution: float = 0.22
    friction_mu_used: float = 0.70
    delta_v_a_mps: float = 0.0
    delta_v_b_mps: float = 0.0
    impact_point_local_offset_m: list[float] = Field(default_factory=lambda: [0.0, 0.0, 0.0])
    is_illustrative: bool = True
    provenance: ProvenanceCategory = "ASSUMED"


class CollisionSpec(BaseModel):
    impact_type: ProvenanceValue[str]
    road_id: str
    collision_t: float
    impact_angle_deg: ProvenanceValue[float]
    relative_direction: ProvenanceValue[str]
    skid_length_m: ProvenanceValue[float]
    skid_owner: ProvenanceValue[str]
    friction_mu: ProvenanceValue[dict[str, float]]
    physics_simulation: CollisionPhysicsSummary = Field(default_factory=CollisionPhysicsSummary)


class TimelineStageSpec(BaseModel):
    stage_number: int
    phase: Literal[
        "INITIAL_SCENE",
        "PRE_IMPACT",
        "COLLISION",
        "POST_IMPACT",
        "FINAL_POSITIONS",
        "DAMAGE_INSPECTION",
    ]
    label: str
    t_start_s: float
    t_end_s: float
    description: str
    provenance: ProvenanceCategory


class EvidenceReferenceSpec(BaseModel):
    evidence_id: str
    kind: str
    label: str
    url: str | None = None
    sha256: str | None = None


class CrossImageFinding(BaseModel):
    finding_id: str
    vehicle_id: Literal["vehicle_a", "vehicle_b", "both", "scene"]
    severity: Literal["INFO", "WARNING", "CONFLICT"]
    summary: str
    image_ids: list[str] = Field(default_factory=list)


class AccidentDescriptionAnalysis(BaseModel):
    raw_description: str | None = None
    inferred_scenarios: list[str] = Field(default_factory=list)
    striker_vehicle: Literal["vehicle_a", "vehicle_b", "unknown"] = "unknown"
    stationary_vehicle: Literal["vehicle_a", "vehicle_b", "none", "unknown"] = "unknown"
    described_zones_a: list[str] = Field(default_factory=list)
    described_zones_b: list[str] = Field(default_factory=list)
    road_cues: list[str] = Field(default_factory=list)
    provenance: ProvenanceCategory = "USER_PROVIDED"


class ScenarioCandidateSpec(BaseModel):
    scenario_id: str
    scenario_type: ScenarioCategory
    title: str
    summary: str
    support_rank: int
    support_level: Literal["PRIMARY", "ALTERNATIVE", "LIMITED"]
    is_illustrative: bool = True
    supporting_observations: list[str] = Field(default_factory=list)
    conflicting_observations: list[str] = Field(default_factory=list)
    assumptions: list[str] = Field(default_factory=list)
    unknown_parameters: list[str] = Field(default_factory=list)
    evidence_references: list[str] = Field(default_factory=list)
    vehicles: list[VehicleReconstructionSpec] = Field(default_factory=list)
    collision: CollisionSpec


class ReconstructionQualitySpec(BaseModel):
    support_level: EvidenceSupportLevel
    image_quality_summary: str
    vehicle_identification_status: str
    cross_image_consistency: str
    description_consistency: str
    measurement_availability: str
    evidence_supported_findings: list[str] = Field(default_factory=list)
    uncertain_findings: list[str] = Field(default_factory=list)
    missing_information: list[str] = Field(default_factory=list)
    conflicts: list[str] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)


class ReconstructionPayload(BaseModel):
    """Validated JSON contract consumed by the 3D CRUSHINTEL reconstruction engine."""

    schema_version: str = "2.0.0"
    reconstruction_id: str = ""
    reconstruction_version: str = "2.0.0"
    case_id: str
    run_id: str | None = None
    pipeline_stage: str
    reconstruction_status: ReconstructionStatus
    is_illustrative_only: bool = True
    coordinate_system: CoordinateSystemSpec = Field(default_factory=CoordinateSystemSpec)
    coordinate_convention: CoordinateConventionSpec = Field(default_factory=CoordinateConventionSpec)
    accident_description: ProvenanceValue[str]
    occurred_at: ProvenanceValue[str]
    road_scene: RoadSceneSpec
    vehicles: list[VehicleReconstructionSpec]
    collision: CollisionSpec
    timeline: list[TimelineStageSpec]
    default_duration_s: float = 10.0
    supported_durations_s: list[int] = Field(default_factory=lambda: [8, 9, 10])
    evidence: list[EvidenceReferenceSpec] = Field(default_factory=list)
    evidence_observations: list[StructuredEvidenceObservation] = Field(default_factory=list)
    cross_image_findings: list[CrossImageFinding] = Field(default_factory=list)
    accident_description_analysis: AccidentDescriptionAnalysis = Field(
        default_factory=AccidentDescriptionAnalysis
    )
    scenario_candidates: list[ScenarioCandidateSpec] = Field(default_factory=list)
    selected_scenario_id: str = "SCENARIO_A"
    quality_assessment: ReconstructionQualitySpec | None = None
    conflicts: list[str] = Field(default_factory=list)
    unknown_parameters: list[str] = Field(default_factory=list)
    findings_summary: list[dict[str, Any]] = Field(default_factory=list)
    assumptions: list[str] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)
