import threading
from collections.abc import Generator

from sqlalchemy import create_engine, event, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import normalize_database_url, settings


class Base(DeclarativeBase):
    """Base class for SQLAlchemy ORM models."""


def ensure_sqlite_case_columns(target_engine: Engine | None = None) -> None:
    """Idempotently add new columns to an existing SQLite `cases` table without data loss."""
    eng = target_engine or engine
    if not str(eng.url).startswith("sqlite"):
        return
    expected_columns: dict[str, str] = {
        "accident_description": "VARCHAR(2000)",
        "occurred_at": "VARCHAR(64)",
        "road_type": "VARCHAR(64)",
        "weather": "VARCHAR(64)",
        "vehicle_a_model": "VARCHAR(64) NOT NULL DEFAULT 'toyota_fortuner'",
        "vehicle_b_model": "VARCHAR(64) NOT NULL DEFAULT 'mercedes_gls_580'",
        "skid_length_m": "FLOAT",
        "skid_owner": "VARCHAR(32)",
        "pipeline_stage": "VARCHAR(64) NOT NULL DEFAULT 'CREATED'",
    }
    with eng.begin() as conn:
        table_exists = conn.execute(
            text("SELECT name FROM sqlite_master WHERE type='table' AND name='cases'")
        ).first()
        if not table_exists:
            return
        existing = {
            row[1]
            for row in conn.execute(text("PRAGMA table_info(cases)")).fetchall()
        }
        for col_name, col_def in expected_columns.items():
            if col_name not in existing:
                conn.execute(
                    text(f"ALTER TABLE cases ADD COLUMN {col_name} {col_def}")
                )


def _build_engine(database_url: str):
    normalized = normalize_database_url(database_url)
    is_sqlite = normalized.startswith("sqlite")
    connect_args = {"check_same_thread": False} if is_sqlite else {}
    engine_kwargs = {"connect_args": connect_args}
    if not is_sqlite:
        engine_kwargs["pool_pre_ping"] = True
        engine_kwargs["pool_recycle"] = 300
    eng = create_engine(normalized, **engine_kwargs)
    if is_sqlite:
        @event.listens_for(eng, "connect")
        def _set_sqlite_pragma(dbapi_connection, _connection_record):
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()
    return eng


engine = _build_engine(settings.database_url)
SessionLocal = sessionmaker(bind=engine, autocommit=False, autoflush=False, expire_on_commit=False)
_schema_lock = threading.Lock()
_schema_initialized = False


def ensure_schema_initialized() -> None:
    """Create database tables idempotently on first access (including serverless cold starts)."""
    global _schema_initialized
    if _schema_initialized:
        return
    with _schema_lock:
        if _schema_initialized:
            return
        import app.models  # noqa: F401
        Base.metadata.create_all(bind=engine)
        ensure_sqlite_case_columns(engine)
        _schema_initialized = True


def get_db() -> Generator[Session, None, None]:
    """Provide a transactional SQLAlchemy session per request."""
    ensure_schema_initialized()
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
