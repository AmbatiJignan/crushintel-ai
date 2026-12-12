import hashlib
from datetime import datetime, timezone

from fastapi.testclient import TestClient

from app.config import settings

# Minimal valid file headers for content-based detection
PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
JPEG_BYTES = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xff\xd9"
PDF_BYTES = b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n"
EXE_BYTES = b"MZ\x90\x00\x03\x00\x00\x00\x04\x00\x00\x00\xff\xff\x00\x00PE\x00\x00"


def _create_sample_case(client: TestClient) -> dict:
    response = client.post(
        "/api/cases",
        json={
            "accident_type": "rear_end",
            "location_text": "Intersection of 5th Ave and Pine St",
            "road_condition": "wet",
        },
    )
    assert response.status_code == 201
    return response.json()


def test_create_case_returns_zero_padded_case_number(client: TestClient) -> None:
    year = datetime.now(timezone.utc).year

    first = _create_sample_case(client)
    second = _create_sample_case(client)

    assert first["case_number"] == f"CI-{year}-0001"
    assert second["case_number"] == f"CI-{year}-0002"
    assert first["data_origin"] == "SYNTHETIC"
    assert first["accident_type"] == "rear_end"
    assert first["road_condition"] == "wet"


def test_upload_evidence_saves_file_and_never_overwrites(client: TestClient) -> None:
    case = _create_sample_case(client)
    case_id = case["id"]

    res1 = client.post(
        f"/api/cases/{case_id}/evidence",
        data={"label": "vehicle_a"},
        files={"file": ("photo.jpg", JPEG_BYTES, "image/jpeg")},
    )
    res2 = client.post(
        f"/api/cases/{case_id}/evidence",
        data={"label": "document"},
        files={"file": ("photo.jpg", PDF_BYTES, "application/pdf")},
    )

    assert res1.status_code == 201
    assert res2.status_code == 201

    body1 = res1.json()
    body2 = res2.json()

    assert body1["storage_key"] != body2["storage_key"]
    assert body1["mime_type"] == "image/jpeg"
    assert body1["kind"] == "image"
    assert body2["mime_type"] == "application/pdf"
    assert body2["kind"] == "document"

    case_dir = settings.originals_dir / str(case_id)
    saved_files = list(case_dir.iterdir())
    assert len(saved_files) == 2


def test_get_case_returns_details_and_evidence_list(client: TestClient) -> None:
    case = _create_sample_case(client)
    case_id = case["id"]

    upload_res = client.post(
        f"/api/cases/{case_id}/evidence",
        data={"label": "scene"},
        files={"file": ("scene.png", PNG_BYTES, "image/png")},
    )
    assert upload_res.status_code == 201

    detail_res = client.get(f"/api/cases/{case_id}")
    assert detail_res.status_code == 200
    detail = detail_res.json()

    assert detail["id"] == case_id
    assert detail["case_number"] == case["case_number"]
    assert len(detail["evidence_files"]) == 1
    assert detail["evidence_files"][0]["label"] == "scene"
    assert detail["evidence_files"][0]["mime_type"] == "image/png"


def test_get_missing_case_returns_case_not_found(client: TestClient) -> None:
    res = client.get("/api/cases/99999")
    assert res.status_code == 404
    body = res.json()
    assert body["error_code"] == "CASE_NOT_FOUND"
    assert "message" in body


def test_renamed_exe_as_png_is_rejected(client: TestClient) -> None:
    case = _create_sample_case(client)
    case_id = case["id"]

    res = client.post(
        f"/api/cases/{case_id}/evidence",
        data={"label": "vehicle_b"},
        files={"file": ("disguised.png", EXE_BYTES, "image/png")},
    )

    assert res.status_code == 400
    body = res.json()
    assert set(body.keys()) == {"error_code", "message"}
    assert body["error_code"] == "INVALID_FILE_TYPE"
    assert "Traceback" not in body["message"]


def test_oversized_file_is_rejected(client: TestClient) -> None:
    case = _create_sample_case(client)
    case_id = case["id"]

    oversized_png = PNG_BYTES + (b"\x00" * (10 * 1024 * 1024))
    assert len(oversized_png) > 10 * 1024 * 1024

    res = client.post(
        f"/api/cases/{case_id}/evidence",
        data={"label": "scene"},
        files={"file": ("huge.png", oversized_png, "image/png")},
    )

    assert res.status_code == 413
    body = res.json()
    assert set(body.keys()) == {"error_code", "message"}
    assert body["error_code"] == "FILE_TOO_LARGE"


def test_stored_sha256_matches_hashlib(client: TestClient) -> None:
    case = _create_sample_case(client)
    case_id = case["id"]

    payload = PNG_BYTES + b"synthetic-evidence-payload-12345"
    expected_sha256 = hashlib.sha256(payload).hexdigest()

    upload_res = client.post(
        f"/api/cases/{case_id}/evidence",
        data={"label": "vehicle_a"},
        files={"file": ("damage.png", payload, "image/png")},
    )
    assert upload_res.status_code == 201
    uploaded = upload_res.json()
    assert uploaded["sha256"] == expected_sha256

    detail_res = client.get(f"/api/cases/{case_id}")
    assert detail_res.status_code == 200
    stored = detail_res.json()["evidence_files"][0]
    assert stored["sha256"] == expected_sha256
