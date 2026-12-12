import os
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent


def is_vercel_runtime() -> bool:
    """Return True when executing inside a Vercel serverless environment."""
    return bool(os.environ.get("VERCEL"))


def _default_runtime_root() -> Path:
    if is_vercel_runtime():
        return Path("/tmp/crushintel")
    return BACKEND_DIR


def _default_database_url() -> str:
    for env_key in ("DATABASE_URL_POOLED", "POSTGRES_URL", "DATABASE_URL"):
        val = os.environ.get(env_key, "").strip()
        if val:
            return val
    if is_vercel_runtime():
        return "sqlite:////tmp/crushintel/crashintel.db"
    return f"sqlite:///{(BACKEND_DIR / 'crashintel.db').as_posix()}"


def normalize_database_url(raw_url: str) -> str:
    """Normalize Postgres connection URLs to SQLAlchemy's psycopg3 dialect."""
    cleaned = raw_url.strip()
    if cleaned.startswith("postgres://"):
        return "postgresql+psycopg://" + cleaned[len("postgres://"):]
    if cleaned.startswith("postgresql://"):
        return "postgresql+psycopg://" + cleaned[len("postgresql://"):]
    return cleaned


class Settings(BaseSettings):
    """Application configuration loaded from environment variables."""

    app_env: str = "development"
    database_url: str = _default_database_url()
    originals_dir: Path = _default_runtime_root() / "originals"
    max_upload_bytes: int = 10 * 1024 * 1024  # 10 MB
    gemini_api_key: str | None = None
    gemini_model: str = "gemini-3.5-flash-lite"
    cache_only: bool = False
    cache_dir: Path = (_default_runtime_root() / "cache") if is_vercel_runtime() else (BACKEND_DIR / "data" / "cache")
    reports_dir: Path = (_default_runtime_root() / "reports") if is_vercel_runtime() else (BACKEND_DIR / "data" / "reports")
    blob_read_write_token: str | None = None
    blob_access: str = "private"
    demo_mode: bool = False
    cors_origins: str = (
        "http://localhost:3000,http://127.0.0.1:3000,http://localhost:5174,http://127.0.0.1:5174,http://localhost:5173"
    )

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


def get_cors_origins() -> list[str]:
    """Parse allowed CORS origins from CORS_ORIGINS env var or settings."""
    raw = os.environ.get("CORS_ORIGINS")
    if raw is None:
        raw = settings.cors_origins
    origins = [item.strip() for item in raw.split(",") if item.strip()]
    return origins or ["http://localhost:3000"]
