import logging
import os
from pathlib import Path

from app.config import settings

logger = logging.getLogger(__name__)


def _blob_token() -> str | None:
    token = settings.blob_read_write_token or os.environ.get("BLOB_READ_WRITE_TOKEN")
    if token and token.strip():
        return token.strip()
    return None


def is_blob_enabled() -> bool:
    """Return True when a Vercel Blob token is configured in the environment."""
    return _blob_token() is not None


def _blob_access() -> str:
    val = (settings.blob_access or os.environ.get("BLOB_ACCESS") or "private").strip().lower()
    return "public" if val == "public" else "private"


def upload_bytes(pathname: str, content: bytes, content_type: str | None = None) -> str | None:
    """Persist bytes to Vercel Blob when configured; return Blob URL or None if disabled."""
    if not is_blob_enabled():
        return None
    try:
        from vercel.blob import sync as vercel_blob
    except ImportError as exc:
        raise RuntimeError("vercel SDK is required when BLOB_READ_WRITE_TOKEN is set.") from exc

    clean_path = pathname.lstrip("/")
    os.environ.setdefault("BLOB_READ_WRITE_TOKEN", _blob_token() or "")
    result = vercel_blob.put_blob(
        clean_path,
        content,
        access=_blob_access(),  # type: ignore[arg-type]
        content_type=content_type,
        add_random_suffix=False,
        allow_overwrite=True,
    )
    return str(getattr(result, "url", "") or clean_path)


def download_bytes(pathname_or_url: str) -> bytes | None:
    """Download bytes from Vercel Blob by pathname or delivery URL, returning None if absent."""
    if not is_blob_enabled():
        return None
    try:
        from vercel.blob import BlobNotFoundError
        from vercel.blob import sync as vercel_blob
    except ImportError:
        return None

    os.environ.setdefault("BLOB_READ_WRITE_TOKEN", _blob_token() or "")
    target = pathname_or_url.lstrip("/") if not pathname_or_url.startswith("http") else pathname_or_url
    try:
        result = vercel_blob.get_blob(target, access=_blob_access())  # type: ignore[arg-type]
        return bytes(result.body)
    except BlobNotFoundError:
        return None
    except Exception as exc:
        logger.warning("Vercel Blob download failed for %s (%s)", pathname_or_url, type(exc).__name__)
        return None


def delete_blob(pathname_or_url: str) -> None:
    """Best-effort delete a stored blob without failing the caller if missing."""
    if not is_blob_enabled() or not pathname_or_url:
        return
    try:
        from vercel.blob import sync as vercel_blob
    except ImportError:
        return

    os.environ.setdefault("BLOB_READ_WRITE_TOKEN", _blob_token() or "")
    target = pathname_or_url.lstrip("/") if not pathname_or_url.startswith("http") else pathname_or_url
    try:
        vercel_blob.delete_blob(target)
    except Exception as exc:
        logger.warning("Vercel Blob delete skipped for %s (%s)", pathname_or_url, type(exc).__name__)


def ensure_local_file(local_path: Path, blob_pathname: str) -> Path | None:
    """Ensure a file exists on local/tmp disk, hydrating from Vercel Blob if needed."""
    if local_path.is_file():
        return local_path
    content = download_bytes(blob_pathname)
    if content is None:
        return None
    local_path.parent.mkdir(parents=True, exist_ok=True)
    local_path.write_bytes(content)
    return local_path
