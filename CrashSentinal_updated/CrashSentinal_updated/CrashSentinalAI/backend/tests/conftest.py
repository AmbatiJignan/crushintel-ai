import os
from collections.abc import Generator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, sessionmaker

from app.config import settings
from app.database import Base, get_db
from app.main import create_app
from app.services import narration_service

# Keep a clean deterministic minimal MP3 stub for non-TTS unit tests so pytest stays offline/fast;
# test_voice_narrator.py explicitly exercises live edge-tts & failure/retry paths separately.
_REAL_SYNTHESIZE_SPEECH = narration_service.synthesize_speech


@pytest.fixture(autouse=True)
def _clear_mode_env(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Generator[None, None, None]:
    """Ensure tests do not depend on DEMO_MODE, CACHE_ONLY, or PLANNER_MODE in shell or .env."""
    for key in ("DEMO_MODE", "CACHE_ONLY", "PLANNER_MODE", "EXECUTION_MODE", "LIVE_USER_CASES"):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setattr(settings, "demo_mode", False)
    monkeypatch.setattr(settings, "cache_only", False)
    monkeypatch.setattr(settings, "execution_mode", "auto")
    monkeypatch.setattr(settings, "live_user_cases", True)
    monkeypatch.setattr(settings, "audio_dir", tmp_path / "audio")

    def _fast_stub_tts(
        text: str,
        output_path: Path,
        *,
        voice: str | None = None,
        rate: str | None = None,
    ) -> tuple[int, float | None]:
        output_path.parent.mkdir(parents=True, exist_ok=True)
        # Valid minimal MPEG audio frame header padding
        payload = b"\xff\xfb\x90\x64" + (b"\x00" * 413)
        output_path.write_bytes(payload)
        approx_seconds = round(max(1.0, len(text.split()) / 2.5), 2)
        return len(payload), approx_seconds

    monkeypatch.setattr(narration_service, "synthesize_speech", _fast_stub_tts)
    yield
    for key in ("DEMO_MODE", "CACHE_ONLY", "PLANNER_MODE", "EXECUTION_MODE", "LIVE_USER_CASES"):
        os.environ.pop(key, None)


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Generator[TestClient, None, None]:
    """Provide an isolated FastAPI TestClient backed by a temporary SQLite DB and originals dir."""
    db_path = tmp_path / "test.db"
    originals_dir = tmp_path / "originals"

    test_engine = create_engine(
        f"sqlite:///{db_path.as_posix()}",
        connect_args={"check_same_thread": False},
    )

    @event.listens_for(test_engine, "connect")
    def _set_sqlite_pragma(dbapi_connection, _connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    TestingSessionLocal = sessionmaker(
        bind=test_engine,
        autocommit=False,
        autoflush=False,
        expire_on_commit=False,
    )
    Base.metadata.create_all(bind=test_engine)

    monkeypatch.setattr(settings, "originals_dir", originals_dir)

    app = create_app(init_db=False)

    def _override_get_db() -> Generator[Session, None, None]:
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_get_db

    with TestClient(app, raise_server_exceptions=False) as test_client:
        yield test_client

    test_engine.dispose()
