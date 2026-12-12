from typing import Literal, Self

from pydantic import BaseModel, Field, model_validator

from app.schemas.documents import ExtractionStatus, ZoneName

DamageZone = ZoneName | Literal["none_visible"]
DamageSeverity = Literal["none", "minor", "moderate", "severe", "unclear"]
VehicleLabel = Literal["vehicle_a", "vehicle_b", "scene"]
StatusLabel = Literal["OBSERVED"]
VerificationStatus = Literal["UNVERIFIED"]
DamageMatch = Literal["FULL", "PARTIAL", "MISMATCH"]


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


class VisionObservation(BaseModel):
    """Observed visible damage for a single uploaded image."""

    damage_zone: DamageZone
    additional_zones: list[ZoneName] = Field(default_factory=list)
    severity: DamageSeverity
    description: str
    status_label: StatusLabel = "OBSERVED"
    verification_status: VerificationStatus = "UNVERIFIED"
    model_confidence: float | None = None
    image_id: str
    vehicle_label: VehicleLabel
    evidence_id: str | None = None
    source_file: str | None = None
    evidence_status: Literal["OBSERVED"] = "OBSERVED"
    timestamp: str | None = None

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
