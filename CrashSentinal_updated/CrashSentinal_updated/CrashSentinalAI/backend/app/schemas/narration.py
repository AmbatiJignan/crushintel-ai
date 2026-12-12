from typing import Literal

from pydantic import BaseModel, Field

NarrationStatus = Literal["PENDING", "COMPLETED", "FAILED", "SKIPPED"]


class NarrationRecord(BaseModel):
    """Per-case autonomous AI forensic voice narration metadata and script."""

    case_id: str = Field(..., min_length=1)
    run_id: str | None = None
    status: NarrationStatus = "PENDING"
    voice: str = "en-US-AndrewNeural"
    rate: str = "-5%"
    script: str = ""
    script_sha256: str | None = None
    audio_file: str | None = None
    audio_url: str | None = None
    mime_type: str = "audio/mpeg"
    duration_seconds: float | None = None
    size_bytes: int | None = None
    generated_at: str | None = None
    error: str | None = None
    attempts: int = 0
