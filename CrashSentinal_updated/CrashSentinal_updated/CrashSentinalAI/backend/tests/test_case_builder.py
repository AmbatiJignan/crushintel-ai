import hashlib
import io
import json
import math
import shutil
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pypdf import PdfReader

from app.agents import case_builder, run_store, tools
from app.agents.run_store import RunStore
from app.agents.state import AgentRun, AgentState
from app.config import BACKEND_DIR
from app.main import create_app
from app.services import report_service

SOURCE_CASES_DIR = BACKEND_DIR / "data" / "cases"
CASE_02_RUN_PATH = BACKEND_DIR / "data" / "runs" / "CASE_02.json"

JPEG_BYTES = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xff\xd9"
PNG_BYTES = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde"
EXE_BYTES = b"MZ\x90\x00\x03\x00\x00\x00\x04\x00\x00\x00\xff\xff\x00\x00"


@pytest.fixture()
def upload_client(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> tuple[TestClient, RunStore, Path, Path]:
    cases_dir = tmp_path / "cases"
    runs_dir = tmp_path / "runs"
    uploads_dir = tmp_path / "uploads"
    cases_dir.mkdir(parents=True, exist_ok=True)
    runs_dir.mkdir(parents=True, exist_ok=True)
    uploads_dir.mkdir(parents=True, exist_ok=True)

    for src in SOURCE_CASES_DIR.glob("case_0*.json"):
        shutil.copy2(src, cases_dir / src.name)

    store = RunStore(cases_dir=cases_dir, runs_dir=runs_dir, uploads_dir=uploads_dir)
    monkeypatch.setattr(run_store, "default_run_store", store)
    app = create_app(init_db=False)
    with TestClient(app, raise_server_exceptions=False) as client:
        yield client, store, cases_dir, uploads_dir


def _extract_pdf_text(pdf_bytes: bytes) -> str:
    reader = PdfReader(io.BytesIO(pdf_bytes))
    return "\n".join((page.extract_text() or "") for page in reader.pages)


def test_valid_create_with_jfif_and_files_and_no_auto_run(
    upload_client: tuple[TestClient, RunStore, Path, Path],
) -> None:
    client, store, cases_dir, uploads_dir = upload_client

    insurer_json = json.dumps(
        {"DRIVER_B": {"policy_days_before_incident": 7, "prior_rear_end_claims_24m": 2}}
    )
    dashcam_json = json.dumps(
        [{"party": "DRIVER_B", "event": "abrupt_stop_no_hazard", "confirmed_by": "adj_demo"}]
    )

    res = client.post(
        "/api/demo-cases",
        data={
            "case_title": "Wet Junction Rear End",
            "road_condition": "wet",
            "fir_text": "Driver A stated 25 km/h before braking on wet asphalt.",
            "skid_length_m": "18.0",
            "skid_owner": "VEHICLE_A",
            "insurer_records": insurer_json,
            "dashcam_events": dashcam_json,
        },
        files={
            "photo_vehicle_a": ("front_damage.jfif", JPEG_BYTES, "application/octet-stream"),
            "photo_vehicle_b": ("rear_damage.png", PNG_BYTES, "image/png"),
        },
    )
    assert res.status_code == 201
    body = res.json()
    assert body["case_id"] == "CASE_U1"
    assert body["title"] == "Wet Junction Rear End"
    assert body["data_origin"] == "USER_SUPPLIED"
    assert body["road_condition"] == "wet"
    assert body["has_run"] is False

    # Run was NOT started automatically
    assert client.get("/api/runs/CASE_U1").status_code == 404

    # Case JSON written with USER_SUPPLIED and paths under data/uploads/CASE_U1/
    case_file = cases_dir / "CASE_U1.json"
    assert case_file.is_file()
    saved = json.loads(case_file.read_text(encoding="utf-8"))
    assert saved["case_id"] == "CASE_U1"
    assert saved["title"] == "Wet Junction Rear End"
    assert saved["data_origin"] == "USER_SUPPLIED"
    assert saved["road_condition"] == "wet"
    assert saved["measurements"] == {"skid_length_m": 18.0, "skid_owner": "VEHICLE_A"}
    assert saved["insurer_records"]["DRIVER_B"]["policy_days_before_incident"] == 7
    assert saved["dashcam_events"][0]["confirmed_by"] == "adj_demo"

    photos = saved["evidence"]["photos"]
    assert len(photos) == 2
    assert photos[0]["vehicle_label"] == "vehicle_a"
    assert photos[0]["file"].startswith("data/uploads/CASE_U1/")
    assert photos[0]["sha256"] == hashlib.sha256(JPEG_BYTES).hexdigest()
    assert photos[1]["vehicle_label"] == "vehicle_b"
    assert photos[1]["sha256"] == hashlib.sha256(PNG_BYTES).hexdigest()

    saved_photo_a = uploads_dir / "CASE_U1" / Path(photos[0]["file"]).name
    assert saved_photo_a.is_file()
    assert saved_photo_a.read_bytes() == JPEG_BYTES

    # GET /api/demo-cases lists it with title and data_origin
    list_res = client.get("/api/demo-cases")
    assert list_res.status_code == 200
    by_id = {item["case_id"]: item for item in list_res.json()}
    assert by_id["CASE_U1"]["title"] == "Wet Junction Rear End"
    assert by_id["CASE_U1"]["data_origin"] == "USER_SUPPLIED"
    assert by_id["CASE_02"]["data_origin"] == "SYNTHETIC"


def test_missing_road_condition_returns_422(
    upload_client: tuple[TestClient, RunStore, Path, Path],
) -> None:
    client, _store, _cases_dir, _uploads_dir = upload_client
    res = client.post(
        "/api/demo-cases",
        data={
            "case_title": "Missing Road Case",
            "fir_text": "Statement text present here.",
        },
    )
    assert res.status_code == 422
    body = res.json()
    assert body["error_code"]
    assert "road_condition" in body["message"]


def test_both_fir_text_and_fir_file_returns_422(
    upload_client: tuple[TestClient, RunStore, Path, Path],
) -> None:
    client, _store, _cases_dir, _uploads_dir = upload_client
    res = client.post(
        "/api/demo-cases",
        data={
            "case_title": "Duplicate FIR Case",
            "road_condition": "dry",
            "fir_text": "Inline FIR statement.",
        },
        files={
            "fir_file": ("fir.txt", b"File FIR statement.", "text/plain"),
        },
    )
    assert res.status_code == 422
    assert res.json()["error_code"] == "INVALID_FIR_INPUT"

    # Valid fir_file alone succeeds and stores .txt under data/uploads/CASE_U1/
    ok_res = client.post(
        "/api/demo-cases",
        data={"case_title": "File FIR Case", "road_condition": "dry"},
        files={"fir_file": ("fir.txt", b"File FIR statement.", "text/plain")},
    )
    assert ok_res.status_code == 201


def test_oversized_or_renamed_exe_image_rejected_422(
    upload_client: tuple[TestClient, RunStore, Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client, _store, _cases_dir, _uploads_dir = upload_client

    # Renamed .exe disguised as .jpg
    exe_res = client.post(
        "/api/demo-cases",
        data={
            "case_title": "Bad Image Content",
            "road_condition": "dry",
            "fir_text": "Statement text.",
        },
        files={
            "photo_vehicle_a": ("malicious.jpg", EXE_BYTES, "image/jpeg"),
        },
    )
    assert exe_res.status_code == 422
    assert exe_res.json()["error_code"] == "INVALID_IMAGE_TYPE"

    # Oversized image (> MAX_PHOTO_BYTES)
    monkeypatch.setattr(case_builder, "MAX_PHOTO_BYTES", 64)
    big_jpeg = JPEG_BYTES + (b"\x00" * 100)
    big_res = client.post(
        "/api/demo-cases",
        data={
            "case_title": "Oversized Image",
            "road_condition": "dry",
            "fir_text": "Statement text.",
        },
        files={
            "photo_vehicle_a": ("huge.jpg", big_jpeg, "image/jpeg"),
        },
    )
    assert big_res.status_code == 422
    assert big_res.json()["error_code"] == "FILE_TOO_LARGE"


def test_skid_length_without_owner_returns_422(
    upload_client: tuple[TestClient, RunStore, Path, Path],
) -> None:
    client, _store, _cases_dir, _uploads_dir = upload_client
    res = client.post(
        "/api/demo-cases",
        data={
            "case_title": "Missing Skid Owner",
            "road_condition": "dry",
            "fir_text": "Statement text.",
            "skid_length_m": "18.0",
        },
    )
    assert res.status_code == 422
    body = res.json()
    assert body["error_code"] == "VALIDATION_ERROR"
    assert "skid_owner" in body["message"]


def test_unique_ids_on_repeat_and_photos_served_only_for_right_case(
    upload_client: tuple[TestClient, RunStore, Path, Path],
) -> None:
    client, _store, _cases_dir, _uploads_dir = upload_client

    r1 = client.post(
        "/api/demo-cases",
        data={
            "case_title": "First User Case",
            "road_condition": "dry",
            "fir_text": "First FIR.",
        },
        files={"photo_vehicle_a": ("car1.jpg", JPEG_BYTES, "image/jpeg")},
    )
    r2 = client.post(
        "/api/demo-cases",
        data={
            "case_title": "Second User Case",
            "road_condition": "wet",
            "fir_text": "Second FIR.",
        },
        files={"photo_vehicle_a": ("car2.png", PNG_BYTES, "image/png")},
    )
    assert r1.status_code == 201
    assert r2.status_code == 201
    assert r1.json()["case_id"] == "CASE_U1"
    assert r2.json()["case_id"] == "CASE_U2"

    photo1_name = Path(r1.json()["uploaded_files"][0]["file"]).name
    photo2_name = Path(r2.json()["uploaded_files"][0]["file"]).name

    # Served for matching case
    ok_1 = client.get(f"/api/demo-cases/CASE_U1/files/{photo1_name}")
    assert ok_1.status_code == 200
    assert ok_1.content == JPEG_BYTES

    # Rejected for wrong cases
    assert client.get(f"/api/demo-cases/CASE_U2/files/{photo1_name}").status_code == 404
    assert client.get(f"/api/demo-cases/CASE_02/files/{photo1_name}").status_code == 404
    assert client.get(f"/api/demo-cases/CASE_U1/files/{photo2_name}").status_code == 404


def test_wet_road_physics_range_and_case_02_numbers_unchanged() -> None:
    wet_state = AgentState(
        case_id="CASE_U1",
        case_input={
            "case_id": "CASE_U1",
            "road_condition": "wet",
            "measurements": {"skid_length_m": 18.0, "skid_owner": "VEHICLE_A"},
        },
    )
    wet_res = tools.run_physics(wet_state)
    assert wet_res.ok is True
    wet_physics = wet_res.data["physics"]
    assert wet_physics["friction_range"] == {"low": 0.3, "nominal": 0.4, "high": 0.5}
    expected_nominal = round(math.sqrt(2.0 * 0.4 * 9.8 * 18.0) * 3.6, 1)
    assert expected_nominal == 42.8
    assert wet_physics["speed_range_kmh"] == {"low": 37.0, "nominal": 42.8, "high": 47.8}
    assert any("ASSUMED" in item and "wet" in item for item in wet_physics["assumptions"])

    # CASE_02 (dry) numbers must remain exact
    case_02_input = json.loads((SOURCE_CASES_DIR / "case_02.json").read_text(encoding="utf-8"))
    dry_state = AgentState(case_id="CASE_02", case_input=case_02_input)
    dry_res = tools.run_physics(dry_state)
    dry_physics = dry_res.data["physics"]
    assert dry_physics["friction_range"] == {"low": 0.5, "nominal": 0.7, "high": 0.8}
    assert dry_physics["speed_range_kmh"] == {"low": 47.8, "nominal": 56.6, "high": 60.5}
    assert any("ASSUMED" in item and "dry" in item for item in dry_physics["assumptions"])


def test_pdf_header_badge_for_synthetic_and_user_supplied() -> None:
    syn_run = AgentRun.model_validate_json(CASE_02_RUN_PATH.read_text(encoding="utf-8"))
    syn_pdf = report_service.build_report(syn_run)
    syn_text = " ".join(_extract_pdf_text(syn_pdf).split())
    assert "DATA ORIGIN: SYNTHETIC / PUBLIC-SAMPLE DEMO DATA" in syn_text
    assert "USER-SUPPLIED DEMO INPUT - NOT VERIFIED" not in syn_text

    user_case_input = dict(syn_run.case_input)
    user_case_input["data_origin"] = "USER_SUPPLIED"
    user_run = syn_run.model_copy(update={"case_id": "CASE_U1", "case_input": user_case_input})
    user_pdf = report_service.build_report(user_run)
    user_text = " ".join(_extract_pdf_text(user_pdf).split())
    assert "USER-SUPPLIED DEMO INPUT - NOT VERIFIED" in user_text
    assert "synthetic" not in user_text.lower()
