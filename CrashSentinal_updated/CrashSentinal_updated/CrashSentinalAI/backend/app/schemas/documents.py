from typing import Literal

from pydantic import BaseModel, Field

PartyRole = Literal["DRIVER_A", "DRIVER_B", "WITNESS", "UNKNOWN"]
SpeedReference = Literal["BEFORE_BRAKING", "AT_IMPACT", "UNSPECIFIED"]
SpeedUnitStated = Literal["kmh", "mph", "unstated"]
BrakeUnitStated = Literal["m", "ft", "unstated"]
SourceLanguage = Literal["en", "te", "hi"]
ExtractionStatus = Literal["COMPLETED", "FAILED"]
ZoneName = Literal[
    "front_bumper",
    "rear_bumper",
    "left_front",
    "right_front",
    "left_door",
    "right_door",
    "left_rear",
    "right_rear",
    "roof",
    "unclear",
]


class PersonStatement(BaseModel):
    """Explicitly stated facts attributed to one person in an FIR or statement."""

    party: PartyRole
    claimed_speed_kmh: float | None = None
    speed_unit_stated: SpeedUnitStated = "unstated"
    speed_reference: SpeedReference = "UNSPECIFIED"
    brake_point_m: float | None = None
    brake_unit_stated: BrakeUnitStated = "unstated"
    signal_claim: str | None = None
    own_vehicle_zone: ZoneName | None = None
    other_vehicle_zone: ZoneName | None = None
    own_vehicle_zone_text: str | None = None
    other_vehicle_zone_text: str | None = None
    source_quote: str
    source_language: SourceLanguage
    quote_verified: bool = False
    evidence_id: str | None = None
    source_file: str | None = None
    page_number: int | None = None
    fact_nature: Literal["DRIVER_ALLEGATION"] = "DRIVER_ALLEGATION"
    evidence_status: Literal["EXTRACTED"] = "EXTRACTED"


class DocumentExtractionPayload(BaseModel):
    """Structured output schema requested from Gemini."""

    statements: list[PersonStatement] = Field(default_factory=list)
    ambiguity_notes: list[str] = Field(default_factory=list)


class DocumentResult(BaseModel):
    """Final extraction output returned by document_service.extract_facts."""

    statements: list[PersonStatement] = Field(default_factory=list)
    extraction_status: ExtractionStatus
    ambiguity_notes: list[str] = Field(default_factory=list)
    cached: bool = False
