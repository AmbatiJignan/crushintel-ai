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


@pytest.fixture(autouse=True)
def _clear_mode_env(monkeypatch: pytest.MonkeyPatch) -> Generator[None, None, None]:
    """Ensure tests do not depend on DEMO_MODE, CACHE_ONLY, or PLANNER_MODE in shell or .env."""
    for key in ("DEMO_MODE", "CACHE_ONLY", "PLANNER_MODE"):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setattr(settings, "demo_mode", False)
    monkeypatch.setattr(settings, "cache_only", False)
    yield
    for key in ("DEMO_MODE", "CACHE_ONLY", "PLANNER_MODE"):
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
