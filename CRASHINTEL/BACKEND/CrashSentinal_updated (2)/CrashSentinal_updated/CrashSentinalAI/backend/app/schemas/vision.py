from typing import Literal, Self

from pydantic import BaseModel, Field, model_validator

from app.schemas.documents import ExtractionStatus, ZoneName

DamageZone = ZoneName | Literal["none_visible"]
DamageSeverity = Literal["none", "minor", "moderate", "severe", "unclear"]
VehicleViewAngle = Literal[
    "front",
    "rear",
    "left_side",
    "right_side",
    "three_quarter_front_left",
    "three_quarter_front_right",
    "three_quarter_rear_left",
    "three_quarter_rear_right",
    "unknown",
]
VehicleLabel = Literal["vehicle_a", "vehicle_b", "scene"]
StatusLabel = Literal["OBSERVED"]
VerificationStatus = Literal["UNVERIFIED"]
DamageMatch = Literal["FULL", "PARTIAL", "MISMATCH"]

VehicleComponentName = Literal[
    "front_bumper",
    "front_grille",
    "hood",
    "headlight_left",
    "headlight_right",
    "foglamp_left",
    "foglamp_right",
    "front_fender_left",
    "front_fender_right",
    "windshield",
    "roof",
    "door_front_left",
    "door_rear_left",
    "door_front_right",
    "door_rear_right",
    "side_mirror_left",
    "side_mirror_right",
    "window_left",
    "window_right",
    "rear_quarter_left",
    "rear_quarter_right",
    "rear_bumper",
    "tailgate",
    "taillight_left",
    "taillight_right",
    "rear_windshield",
    "wheel_front_left",
    "wheel_front_right",
    "wheel_rear_left",
    "wheel_rear_right",
    "underbody",
    "unknown",
]

VehicleRegion = Literal[
    "front_left",
    "front_center",
    "front_right",
    "rear_left",
    "rear_center",
    "rear_right",
    "left_side",
    "right_side",
    "roof",
    "underbody",
    "unknown",
]

DamageCategory = Literal[
    "STRUCTURAL_DEFORMATION",
    "COMPONENT_DAMAGE",
    "SURFACE_DAMAGE",
    "UNKNOWN_OR_UNCERTAIN",
]

DamageDirection = Literal[
    "front_to_rear",
    "rear_to_front",
    "left_to_right",
    "right_to_left",
    "oblique_front_left",
    "oblique_front_right",
    "oblique_rear_left",
    "oblique_rear_right",
    "vertical_top_down",
    "glancing_lateral",
    "unknown",
]

ConfidenceClass = Literal["HIGH", "MEDIUM", "LOW", "UNCERTAIN", "UNKNOWN"]
ImageQualityStatus = Literal[
    "CLEAR",
    "BLURRY",
    "DARK_OR_LOW_LIGHT",
    "PARTIALLY_OBSTRUCTED",
    "TOO_CLOSE_CROP",
    "UNUSABLE",
]
ObservedVehicleType = Literal[
    "suv",
    "sedan",
    "hatchback",
    "truck",
    "van",
    "motorcycle",
    "multiple_vehicles",
    "non_vehicle",
    "unknown",
]


def _normalize_additional_zones(
    damage_zone: DamageZone,
    additional_zones: list[ZoneName],
) -> list[ZoneName]:
    """Remove 'unclear', the primary damage_zone, and duplicates while preserving order."""
    cleaned: list[ZoneName] = []
    seen: set[str] = set()
    for zone in additional_zones:
        if zone == "unclear" or zone == damage_zone:
            continue
        if zone not in seen:
            seen.add(zone)
            cleaned.append(zone)
    return cleaned


class ComponentDamageItem(BaseModel):
    """Structured per-component damage item extracted from a single vehicle photograph."""

    component: VehicleComponentName = "unknown"
    region: VehicleRegion = "unknown"
    zone: ZoneName = "unclear"
    damage_category: DamageCategory = "UNKNOWN_OR_UNCERTAIN"
    damage_type: str = "unclear"
    damage_direction: DamageDirection = "unknown"
    severity: DamageSeverity = "unclear"
    visible_description: str = ""
    confidence_level: ConfidenceClass = "MEDIUM"
    uncertainty_reason: str | None = None


class VisionObservation(BaseModel):
    """Observed visible damage for a single uploaded image."""

    damage_zone: DamageZone
    additional_zones: list[ZoneName] = Field(default_factory=list)
    severity: DamageSeverity
    description: str
    vehicle_view: VehicleViewAngle = "unknown"
    observed_vehicle_type: ObservedVehicleType = "unknown"
    observed_make_model: str | None = None
    observed_color: str | None = None
    camera_perspective: str = "unknown"
    vehicle_orientation_confidence: ConfidenceClass = "UNKNOWN"
    image_quality: ImageQualityStatus = "CLEAR"
    visibility_limitations: list[str] = Field(default_factory=list)
    damage_direction: DamageDirection = "unknown"
    damage_types: list[str] = Field(default_factory=list)
    damaged_components: list[str] = Field(default_factory=list)
    component_damages: list[ComponentDamageItem] = Field(default_factory=list)
    evidence_limitations: list[str] = Field(default_factory=list)
    has_glass_damage: bool = False
    has_light_damage: bool = False
    paint_transfer_color: str | None = None
    image_sha256: str | None = None
    blur_score: float | None = None
    status_label: StatusLabel = "OBSERVED"
    verification_status: VerificationStatus = "UNVERIFIED"
    model_confidence: float | None = None
    image_id: str
    vehicle_label: VehicleLabel

    @model_validator(mode="after")
    def _enforce_observation_invariants(self) -> Self:
        self.additional_zones = _normalize_additional_zones(
            self.damage_zone,
            self.additional_zones,
        )
        if self.damage_zone == "none_visible":
            self.severity = "none"
        self.description = self.description.strip()
        return self


class VisionExtractionPayload(BaseModel):
    """Structured output schema requested from Gemini for one image."""

    damage_zone: DamageZone
    additional_zones: list[ZoneName] = Field(default_factory=list)
    severity: DamageSeverity
    description: str
    vehicle_view: VehicleViewAngle = "unknown"
    observed_vehicle_type: ObservedVehicleType = "unknown"
    observed_make_model: str | None = None
    observed_color: str | None = None
    camera_perspective: str = "unknown"
    vehicle_orientation_confidence: ConfidenceClass = "UNKNOWN"
    image_quality: ImageQualityStatus = "CLEAR"
    visibility_limitations: list[str] = Field(default_factory=list)
    damage_direction: DamageDirection = "unknown"
    damage_types: list[str] = Field(default_factory=list)
    damaged_components: list[str] = Field(default_factory=list)
    component_damages: list[ComponentDamageItem] = Field(default_factory=list)
    evidence_limitations: list[str] = Field(default_factory=list)
    has_glass_damage: bool = False
    has_light_damage: bool = False
    paint_transfer_color: str | None = None
    model_confidence: float | None = None
    notes: list[str] = Field(default_factory=list)

    @model_validator(mode="after")
    def _enforce_payload_invariants(self) -> Self:
        self.additional_zones = _normalize_additional_zones(
            self.damage_zone,
            self.additional_zones,
        )
        if self.damage_zone == "none_visible":
            self.severity = "none"
        self.description = self.description.strip()
        return self


class VisionResult(BaseModel):
    """Final observation output returned by vision_service.analyze_image."""

    observations: list[VisionObservation] = Field(default_factory=list)
    extraction_status: ExtractionStatus
    notes: list[str] = Field(default_factory=list)
    cached: bool = False
