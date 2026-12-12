from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

EvidenceLabel = Literal["vehicle_a", "vehicle_b", "scene", "document"]


class CaseCreateRequest(BaseModel):
    """Request payload for creating a synthetic case."""

    accident_type: str = Field(..., min_length=1, max_length=100)
    location_text: str = Field(..., min_length=1, max_length=500)
    road_condition: str = Field(..., min_length=1, max_length=100)
    status: str = Field(default="OPEN", min_length=1, max_length=50)

    @field_validator("accident_type", "location_text", "road_condition", "status")
    @classmethod
    def _strip_and_require_non_empty(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("must not be empty or whitespace")
        return cleaned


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
    created_at: datetime


class CaseDetailResponse(CaseResponse):
    """Serialized case record with attached evidence files."""

    evidence_files: list[EvidenceResponse] = Field(default_factory=list)


class ErrorResponse(BaseModel):
    """Standard error payload."""

    error_code: str
    message: str
