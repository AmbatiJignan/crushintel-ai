from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

EvidenceLabel = Literal["vehicle_a", "vehicle_b", "scene", "document"]
VehicleModelChoice = Literal["toyota_fortuner", "mercedes_gls_580"]
PipelineStage = Literal[
    "CREATED",
    "UPLOADING",
    "EVIDENCE_READY",
    "ANALYZING",
    "INVESTIGATING",
    "RECONSTRUCTION_READY",
    "COMPLETED",
    "FAILED",
    "NEEDS_REVIEW",
]


class CaseCreateRequest(BaseModel):
    """Request payload for creating an accident investigation case."""

    accident_type: str = Field(..., min_length=1, max_length=100)
    location_text: str = Field(..., min_length=1, max_length=500)
    road_condition: str = Field(..., min_length=1, max_length=100)
    status: str = Field(default="OPEN", min_length=1, max_length=50)
    data_origin: Literal["SYNTHETIC", "USER_UPLOADED", "USER_SUPPLIED"] = "SYNTHETIC"
    accident_description: str | None = Field(default=None, max_length=2000)
    occurred_at: str | None = Field(default=None, max_length=64)
    road_type: str | None = Field(default=None, max_length=64)
    weather: str | None = Field(default=None, max_length=64)
    vehicle_a_model: VehicleModelChoice = "toyota_fortuner"
    vehicle_b_model: VehicleModelChoice = "mercedes_gls_580"
    skid_length_m: float | None = Field(default=None, gt=0)
    skid_owner: Literal["VEHICLE_A", "VEHICLE_B"] | None = None

    @field_validator("accident_type", "location_text", "road_condition", "status")
    @classmethod
    def _strip_and_require_non_empty(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("must not be empty or whitespace")
        return cleaned


class CaseUpdateRequest(BaseModel):
    """Partial update payload for editable case fields."""

    accident_type: str | None = Field(default=None, min_length=1, max_length=100)
    location_text: str | None = Field(default=None, min_length=1, max_length=500)
    road_condition: str | None = Field(default=None, min_length=1, max_length=100)
    status: str | None = Field(default=None, min_length=1, max_length=50)
    accident_description: str | None = Field(default=None, max_length=2000)
    occurred_at: str | None = Field(default=None, max_length=64)
    road_type: str | None = Field(default=None, max_length=64)
    weather: str | None = Field(default=None, max_length=64)
    vehicle_a_model: VehicleModelChoice | None = None
    vehicle_b_model: VehicleModelChoice | None = None
    skid_length_m: float | None = Field(default=None, gt=0)
    skid_owner: Literal["VEHICLE_A", "VEHICLE_B"] | None = None


class EvidenceLabelUpdateRequest(BaseModel):
    """Payload to review/correct an uploaded evidence item's vehicle/document label."""

    label: EvidenceLabel


class EvidenceResponse(BaseModel):
    """Serialized evidence file metadata."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    case_id: int
    kind: str
    label: EvidenceLabel
    storage_key: str
    sha256: str
    mime_type: str
    size_bytes: int
    uploaded_at: datetime


class CaseResponse(BaseModel):
    """Serialized case record returned on creation."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    case_number: str
    accident_type: str
    location_text: str
    road_condition: str
    status: str
    data_origin: str
    accident_description: str | None = None
    occurred_at: str | None = None
    road_type: str | None = None
    weather: str | None = None
    vehicle_a_model: str = "toyota_fortuner"
    vehicle_b_model: str = "mercedes_gls_580"
    skid_length_m: float | None = None
    skid_owner: str | None = None
    pipeline_stage: str = "CREATED"
    created_at: datetime


class CaseDetailResponse(CaseResponse):
    """Serialized case record with attached evidence files."""

    evidence_files: list[EvidenceResponse] = Field(default_factory=list)


class ErrorResponse(BaseModel):
    """Standard error payload."""

    error_code: str
    message: str
