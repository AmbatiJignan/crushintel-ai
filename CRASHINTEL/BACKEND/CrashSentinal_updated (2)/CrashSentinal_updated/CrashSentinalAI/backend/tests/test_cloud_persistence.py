import sys
import types
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.dialects import postgresql
from sqlalchemy.schema import CreateTable

from app import blob_storage
from app.config import normalize_database_url, settings
from app.database import Base, _build_engine

JPEG_BYTES = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xff\xd9"


def test_normalize_database_url_maps_postgres_schemes_to_psycopg() -> None:
    assert normalize_database_url("postgres://u:p@h:5432/db") == "postgresql+psycopg://u:p@h:5432/db"
    assert (
        normalize_database_url("postgresql://u:p@h:5432/db?sslmode=require")
        == "postgresql+psycopg://u:p@h:5432/db?sslmode=require"
    )
    assert normalize_database_url("sqlite:///./crashintel.db") == "sqlite:///./crashintel.db"


def test_postgres_engine_and_ddl_compile_with_psycopg() -> None:
    pg_engine = _build_engine("postgres://user:pass@db.render.internal:5432/crushintel?sslmode=require")
    try:
        assert pg_engine.url.drivername == "postgresql+psycopg"
        assert pg_engine.pool._pre_ping is True
        dialect = postgresql.dialect()
        table_names = set(Base.metadata.tables.keys())
        assert {"cases", "evidence_files", "agent_runs", "report_records"}.issubset(table_names)
        for table in Base.metadata.sorted_tables:
            sql = str(CreateTable(table).compile(dialect=dialect))
            assert f"CREATE TABLE {table.name}" in sql
    finally:
        pg_engine.dispose()


def test_health_endpoint_reports_database_status_without_secrets(client: TestClient) -> None:
    resp = client.get("/api/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["database"] == "connected"
    assert body["database_dialect"] == "sqlite"
    assert isinstance(body["blob_storage_enabled"], bool)
    assert isinstance(body["gemini_configured"], bool)
    assert "gemini_api_key" not in body
    assert "database_url" not in body


def test_local_upload_and_download_work_when_blob_disabled(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("BLOB_READ_WRITE_TOKEN", raising=False)
    monkeypatch.setattr(settings, "blob_read_write_token", None)
    assert blob_storage.is_blob_enabled() is False

    create_resp = client.post(
        "/api/cases",
        json={
            "accident_type": "side_impact",
            "location_text": "Local SQLite Integration Check",
            "road_condition": "dry",
            "data_origin": "USER_UPLOADED",
        },
    )
    assert create_resp.status_code == 201
    case_num = create_resp.json()["case_number"]

    up_resp = client.post(
        f"/api/cases/{case_num}/evidence",
        data={"label": "vehicle_a"},
        files={"file": ("front.jpg", JPEG_BYTES, "image/jpeg")},
    )
    assert up_resp.status_code == 201
    ev = up_resp.json()

    dl_resp = client.get(f"/api/cases/{case_num}/evidence/{ev['id']}/file")
    assert dl_resp.status_code == 200
    assert dl_resp.content == JPEG_BYTES


def test_blob_upload_hydration_and_delete_when_token_configured(
    client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store: dict[str, bytes] = {}
    deleted_targets: list[str] = []

    class FakeNotFoundError(Exception):
        pass

    def fake_put_blob(pathname: str, content: bytes, **_kwargs):
        store[pathname] = bytes(content)
        return types.SimpleNamespace(url=f"https://blob.example/{pathname}")

    def fake_get_blob(target: str, **_kwargs):
        key = target.replace("https://blob.example/", "")
        if key not in store:
            raise FakeNotFoundError(key)
        return types.SimpleNamespace(body=store[key])

    def fake_delete_blob(target: str):
        key = target.replace("https://blob.example/", "")
        deleted_targets.append(key)
        store.pop(key, None)

    fake_blob_mod = types.ModuleType("vercel.blob")
    fake_blob_mod.BlobNotFoundError = FakeNotFoundError  # type: ignore[attr-defined]
    fake_sync_mod = types.SimpleNamespace(
        put_blob=fake_put_blob,
        get_blob=fake_get_blob,
        delete_blob=fake_delete_blob,
    )
    fake_blob_mod.sync = fake_sync_mod  # type: ignore[attr-defined]
    fake_vercel_pkg = types.ModuleType("vercel")
    fake_vercel_pkg.blob = fake_blob_mod  # type: ignore[attr-defined]

    monkeypatch.setitem(sys.modules, "vercel", fake_vercel_pkg)
    monkeypatch.setitem(sys.modules, "vercel.blob", fake_blob_mod)
    monkeypatch.setattr(settings, "blob_read_write_token", "vercel_blob_test_token")
    monkeypatch.setenv("BLOB_READ_WRITE_TOKEN", "vercel_blob_test_token")

    create_resp = client.post(
        "/api/cases",
        json={
            "accident_type": "rear_end",
            "location_text": "Blob Persistence Test",
            "road_condition": "wet",
        },
    )
    assert create_resp.status_code == 201
    case_num = create_resp.json()["case_number"]

    up_resp = client.post(
        f"/api/cases/{case_num}/evidence",
        data={"label": "vehicle_b"},
        files={"file": ("rear.jpg", JPEG_BYTES, "image/jpeg")},
    )
    assert up_resp.status_code == 201
    ev = up_resp.json()
    blob_key = f"originals/{ev['storage_key']}"
    assert store.get(blob_key) == JPEG_BYTES

    # Simulate ephemeral container restart by deleting local disk file; route must hydrate from Blob
    local_file = settings.originals_dir / ev["storage_key"]
    local_file.unlink()
    assert not local_file.exists()

    dl_resp = client.get(f"/api/cases/{case_num}/evidence/{ev['id']}/file")
    assert dl_resp.status_code == 200
    assert dl_resp.content == JPEG_BYTES
    assert local_file.is_file()

    del_resp = client.delete(f"/api/cases/{case_num}")
    assert del_resp.status_code == 200
    assert blob_key in deleted_targets
