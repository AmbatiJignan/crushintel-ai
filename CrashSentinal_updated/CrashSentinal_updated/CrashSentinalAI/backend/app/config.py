import os
import re
from pathlib import Path
from typing import Any, Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent

ExecutionMode = Literal["live", "cache_only"]
ExecutionModePolicy = Literal["auto", "live", "cache_only"]


class Settings(BaseSettings):
    """Application configuration loaded from environment variables."""

    app_env: str = "development"
    database_url: str = f"sqlite:///{(BACKEND_DIR / 'crashintel.db').as_posix()}"
    originals_dir: Path = BACKEND_DIR / "originals"
    max_upload_bytes: int = 10 * 1024 * 1024  # 10 MB
    gemini_api_key: str | None = None
    gemini_model: str = "gemini-3.5-flash-lite"
    cache_only: bool = False
    execution_mode: ExecutionModePolicy = "auto"
    live_user_cases: bool = True
    cache_dir: Path = BACKEND_DIR / "data" / "cache"
    reports_dir: Path = BACKEND_DIR / "data" / "reports"
    audio_dir: Path = BACKEND_DIR / "data" / "audio"
    enable_voice_narration: bool = True
    tts_voice: str = "en-US-AndrewNeural"
    tts_rate: str = "-5%"
    demo_mode: bool = False
    cors_origins: str = "http://localhost:3000"

    model_config = SettingsConfigDict(
        env_file=(BACKEND_DIR.parent / ".env", BACKEND_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )


settings = Settings()


def is_demo_mode() -> bool:
    """Return True when DEMO_MODE is enabled via environment or settings."""
    env_val = os.environ.get("DEMO_MODE")
    if env_val is not None:
        return env_val.strip().lower() in {"1", "true", "yes", "on"}
    return settings.demo_mode


def apply_demo_mode_env() -> bool:
    """Force CACHE_ONLY=true and PLANNER_MODE=deterministic when DEMO_MODE is enabled."""
    if is_demo_mode():
        os.environ["CACHE_ONLY"] = "true"
        os.environ["PLANNER_MODE"] = "deterministic"
        return True
    return False


def is_live_user_cases_enabled() -> bool:
    """Return True when USER_SUPPLIED cases default to live provider calls unless explicitly cached."""
    env_val = os.environ.get("LIVE_USER_CASES")
    if env_val is not None:
        return env_val.strip().lower() in {"1", "true", "yes", "on"}
    return settings.live_user_cases


def resolve_execution_mode(
    case_input: dict[str, Any] | None = None,
    *,
    execution_mode: str | None = None,
    cache_only: bool | None = None,
) -> ExecutionMode:
    """Resolve live vs cache_only execution mode without forcing cache-only onto new user cases."""
    if cache_only is True:
        return "cache_only"
    if cache_only is False:
        return "live"

    if execution_mode is not None:
        cleaned = str(execution_mode).strip().lower()
        if cleaned in {"live", "cache_only"}:
            return cleaned  # type: ignore[return-value]

    raw_policy = os.environ.get("EXECUTION_MODE")
    policy = (raw_policy if raw_policy is not None else settings.execution_mode).strip().lower()
    if policy in {"live", "cache_only"}:
        return policy  # type: ignore[return-value]

    env_cache = os.environ.get("CACHE_ONLY")
    explicit_cache = (
        env_cache.strip().lower() in {"1", "true", "yes", "on"}
        if env_cache is not None
        else settings.cache_only
    )
    demo_active = is_demo_mode()

    data_origin = str((case_input or {}).get("data_origin") or "").strip().upper()
    if data_origin == "USER_SUPPLIED" and is_live_user_cases_enabled():
        if not demo_active and explicit_cache:
            return "cache_only"
        return "live"

    if explicit_cache or demo_active:
        return "cache_only"
    return "live"


_KEY_REDACTION_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"AIza[A-Za-z0-9_-]{12,}"),
    re.compile(r"AQ\.[A-Za-z0-9_-]{12,}"),
    re.compile(r"(?i)(api[_-]?key|key)\s*[=:]\s*[^\s,;\"']+"),
)


def sanitize_secret_text(text: str, *, secret: str | None = None) -> str:
    """Scrub API keys or credential tokens from diagnostic messages before persisting or logging."""
    cleaned = text
    if secret and len(secret.strip()) >= 6:
        cleaned = cleaned.replace(secret.strip(), "[REDACTED]")
    for pattern in _KEY_REDACTION_PATTERNS:
        cleaned = pattern.sub("[REDACTED]", cleaned)
    return cleaned


def format_provider_error(
    exc: Exception,
    *,
    context: str,
    api_key: str | None = None,
) -> str:
    """Format sanitized, actionable diagnostics for network, API key, HTTP, or schema errors."""
    import json

    import httpx
    from google.genai import errors as genai_errors
    from pydantic import ValidationError

    exc_type = type(exc).__name__
    if isinstance(exc, (TimeoutError, ConnectionError, httpx.HTTPError, OSError)):
        return f"{context} failed: Network or timeout error ({exc_type})."

    if isinstance(exc, genai_errors.APIError) or hasattr(exc, "code"):
        raw_code = getattr(exc, "code", None)
        code = int(raw_code) if isinstance(raw_code, (int, float)) else None
        detail = sanitize_secret_text(str(getattr(exc, "message", "") or exc), secret=api_key)
        short_detail = detail[:160]
        if code in {401, 403}:
            return f"{context} failed: Gemini API authentication/permission error (HTTP {code}); verify GEMINI_API_KEY."
        if code == 429:
            return f"{context} failed: Gemini API rate-limit or quota error (HTTP 429)."
        if code is not None and code >= 500:
            return f"{context} failed: Gemini API temporary server error (HTTP {code})."
        if code is not None:
            return f"{context} failed: Gemini API error (HTTP {code}): {short_detail}"

    if isinstance(exc, (ValidationError, json.JSONDecodeError, ValueError)):
        return f"{context} failed: Invalid structured response from provider ({exc_type})."

    safe = sanitize_secret_text(str(exc), secret=api_key)[:160]
    if safe:
        return f"{context} failed: {exc_type}: {safe}"
    return f"{context} failed: {exc_type}"


def get_cors_origins() -> list[str]:
    """Parse allowed CORS origins from CORS_ORIGINS env var or settings."""
    raw = os.environ.get("CORS_ORIGINS")
    if raw is None:
        raw = settings.cors_origins
    origins = [item.strip() for item in raw.split(",") if item.strip()]
    return origins or ["http://localhost:3000"]
