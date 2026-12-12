from typing import Literal

from pydantic import BaseModel, Field

EvidenceStatus = Literal[
    "EXTRACTED",
    "OBSERVED",
    "MEASURED",
    "CALCULATED",
    "HUMAN_VERIFIED",
    "UNAVAILABLE",
]

EvidenceType = Literal[
    "FIR_STATEMENT",
    "VEHICLE_PHOTO",
    "SCENE_MEASUREMENT",
    "PHYSICS_CALCULATION",
    "INSURER_RECORD",
    "DASHCAM_EVENT",
    "HUMAN_REVIEW_DECISION",
]

FactNature = Literal[
    "DRIVER_ALLEGATION",
    "AI_OBSERVATION_UNVERIFIED",
    "PHYSICAL_MEASUREMENT",
    "DETERMINISTIC_CALCULATION",
    "EXTERNAL_RECORD",
    "HUMAN_VERIFIED_FACT",
    "UNAVAILABLE",
]

AttributionRole = Literal["PARTY", "VEHICLE", "SCENE", "UNATTRIBUTED"]


class EvidenceSourceLocation(BaseModel):
    """Exact source anchor for an evidence item without fabricated locations."""

    page_number: int | None = None
    quotation: str | None = None
    image_id: str | None = None
    observation_summary: str | None = None
    measurement_id: str | None = None
    input_source: str | None = None
    record_id: str | None = None


class EvidenceRecord(BaseModel):
    """Structured provenance record for one fact, observation, measurement, or review."""

    evidence_id: str = Field(..., min_length=1)
    source_file: str = Field(..., min_length=1)
    evidence_type: EvidenceType
    attribution: str = Field(..., min_length=1)
    attribution_role: AttributionRole = "UNATTRIBUTED"
    fact_nature: FactNature
    source_location: EvidenceSourceLocation = Field(default_factory=EvidenceSourceLocation)
    evidence_status: EvidenceStatus
    verification_status: str = Field(..., min_length=1)
    timestamp: str | None = None
    record_version: str | None = None
    source_sha256: str | None = None
    summary: str = ""


def normalize_attribution_group(value: str | None) -> str | None:
    """Normalize DRIVER_A/VEHICLE_A -> 'A', DRIVER_B/VEHICLE_B -> 'B', scene -> 'SCENE'."""
    if not value:
        return None
    upper = value.strip().upper()
    if upper in {"DRIVER_A", "VEHICLE_A", "A"}:
        return "A"
    if upper in {"DRIVER_B", "VEHICLE_B", "B"}:
        return "B"
    if upper == "SCENE":
        return "SCENE"
    return upper


def attributions_compatible(party_or_vehicle_a: str | None, party_or_vehicle_b: str | None) -> bool:
    """Return True if two party/vehicle attributions belong to the same entity (or scene/witness)."""
    norm_a = normalize_attribution_group(party_or_vehicle_a)
    norm_b = normalize_attribution_group(party_or_vehicle_b)
    if norm_a is None or norm_b is None:
        return False
    if norm_a == "SCENE" or norm_b == "SCENE":
        return norm_a == norm_b
    return norm_a == norm_b
