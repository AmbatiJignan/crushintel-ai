import hashlib
import uuid
from dataclasses import dataclass
from pathlib import Path

from fastapi import UploadFile

from app.errors import AppError

CHUNK_SIZE = 64 * 1024


@dataclass(frozen=True)
class DetectedFileType:
    """File type attributes inferred strictly from magic bytes."""

    mime_type: str
    extension: str
    kind: str


@dataclass(frozen=True)
class StoredEvidence:
    """Result of validating and persisting an uploaded evidence file."""

    storage_key: str
    sha256: str
    mime_type: str
    kind: str
    size_bytes: int
    absolute_path: Path


def detect_file_type(content: bytes) -> DetectedFileType:
    """Detect JPEG, PNG, or PDF solely from file content signatures."""
    if content.startswith(b"\xff\xd8\xff"):
        return DetectedFileType(mime_type="image/jpeg", extension="jpg", kind="image")
    if content.startswith(b"\x89PNG\r\n\x1a\n"):
        return DetectedFileType(mime_type="image/png", extension="png", kind="image")
    if content.startswith(b"%PDF-"):
        return DetectedFileType(mime_type="application/pdf", extension="pdf", kind="document")
    raise AppError(
        status_code=400,
        error_code="INVALID_FILE_TYPE",
        message="Only JPEG, PNG, and PDF files are supported.",
    )


async def read_upload_bounded(upload: UploadFile, max_bytes: int) -> bytes:
    """Read uploaded stream up to max_bytes, rejecting oversized payloads early."""
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await upload.read(CHUNK_SIZE)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            raise AppError(
                status_code=413,
                error_code="FILE_TOO_LARGE",
                message="Uploaded file exceeds the 10 MB size limit.",
            )
        chunks.append(chunk)
    return b"".join(chunks)


async def save_evidence_file(
    upload: UploadFile,
    case_id: int,
    originals_dir: Path,
    max_bytes: int,
) -> StoredEvidence:
    """Validate content, compute SHA-256, and store under originals/{case_id}/ without overwriting."""
    content = await read_upload_bounded(upload, max_bytes)
    detected = detect_file_type(content)
    digest = hashlib.sha256(content).hexdigest()

    case_dir = originals_dir / str(case_id)
    case_dir.mkdir(parents=True, exist_ok=True)

    # Exclusive open ('xb') guarantees an existing file is never overwritten.
    while True:
        filename = f"{uuid.uuid4().hex}.{detected.extension}"
        dest_path = case_dir / filename
        try:
            with dest_path.open("xb") as handle:
                handle.write(content)
            break
        except FileExistsError:
            continue

    return StoredEvidence(
        storage_key=f"{case_id}/{filename}",
        sha256=digest,
        mime_type=detected.mime_type,
        kind=detected.kind,
        size_bytes=len(content),
        absolute_path=dest_path,
    )
