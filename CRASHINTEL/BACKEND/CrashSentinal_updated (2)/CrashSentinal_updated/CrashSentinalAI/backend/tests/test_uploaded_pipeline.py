import base64
import io
import time
from pathlib import Path

import cv2
import numpy as np
import pytest
from fpdf import FPDF
from pypdf import PdfReader

from app.agents import run_store
from app.agents.run_store import RunStore
from app.config import settings
from app.schemas.documents import DocumentResult, PersonStatement
from app.schemas.vision import VisionObservation, VisionResult
from app.services import document_service, vision_service


def _make_jpeg_bytes(r: int = 40, g: int = 80, b: int = 120) -> bytes:
    img = np.full((64, 64, 3), (b, g, r), dtype=np.uint8)
    ok, buf = cv2.imencode(".jpg", img)
    assert ok
    return bytes(buf)


def _make_png_data_url() -> str:
    img = np.full((32, 32, 3), (20, 120, 220), dtype=np.uint8)
    ok, buf = cv2.imencode(".png", img)
    assert ok
    return "data:image/png;base64," + base64.b64encode(bytes(buf)).decode("ascii")


def _make_text_pdf_bytes(lines: list[str]) -> bytes:
    pdf = FPDF()
    pdf.add_page()
    pdf.set_font("Helvetica", size=11)
    for line in lines:
        pdf.cell(0, 8, line, ln=1)
    return bytes(pdf.output())


def _make_empty_pdf_bytes() -> bytes:
    pdf = FPDF()
    pdf.add_page()
    return bytes(pdf.output())


def _wait_for_run_terminal(client, run_key: str, timeout_s: float = 15.0) -> dict:
    deadline = time.monotonic() + timeout_s
    last_data = {}
    while time.monotonic() < deadline:
        resp = client.get(f"/api/runs/{run_key}")
        assert resp.status_code == 200, resp.text
        last_data = resp.json()
        if last_data["status"] in ("COMPLETED", "FAILED"):
            return last_data
        time.sleep(0.05)
    raise AssertionError(f"Run for {run_key} did not finish within {timeout_s}s: {last_data}")


@pytest.fixture()
def isolated_storage(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("PLANNER_MODE", "deterministic")
    runs_dir = tmp_path / "runs"
    reports_dir = tmp_path / "reports"
    runs_dir.mkdir(parents=True, exist_ok=True)
    reports_dir.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(settings, "reports_dir", reports_dir)
    store = RunStore(runs_dir=runs_dir)
    monkeypatch.setattr(run_store, "default_run_store", store)
    return store


def test_pdf_text_extraction_and_scanned_pdf_detection(tmp_path: Path):
    text_pdf = tmp_path / "fir_sample.pdf"
    text_pdf.write_bytes(
        _make_text_pdf_bytes(
            [
                "FIRST INFORMATION REPORT",
                "Driver A statement: I was driving north at 38 km/h on NH Highway.",
                "Driver B statement: I slowed down due to heavy rain ahead.",
            ]
        )
    )
    txt, notes = document_service.extract_text_from_pdf(text_pdf)
    assert notes == []
    assert "38 km/h" in txt

    scanned_pdf = tmp_path / "scanned.pdf"
    scanned_pdf.write_bytes(_make_empty_pdf_bytes())
    scan_txt, scan_notes = document_service.extract_text_from_pdf(scanned_pdf)
    assert scan_txt == ""
    assert any("OCR or manual review is required" in n for n in scan_notes)


def test_uploaded_case_end_to_end_pdf_fir_and_3d_screenshot_export(
    client, isolated_storage, monkeypatch: pytest.MonkeyPatch
):
    def _fake_extract_facts(text: str, case_id, **kwargs):
        assert "42 km/h" in text
        return DocumentResult(
            statements=[
                PersonStatement(
                    party="DRIVER_A",
                    claimed_speed_kmh=0.0,
                    speed_unit_stated="kmh",
                    speed_reference="BEFORE_BRAKING",
                    own_vehicle_zone="rear_bumper",
                    source_quote="Driver A: My Fortuner was rear-ended while stopped at 0 km/h.",
                    source_language="en",
                    quote_verified=True,
                ),
                PersonStatement(
                    party="DRIVER_B",
                    claimed_speed_kmh=42.0,
                    speed_unit_stated="kmh",
                    speed_reference="BEFORE_BRAKING",
                    own_vehicle_zone="front_bumper",
                    source_quote="Driver B: My Mercedes GLS was travelling at 42 km/h when brakes locked.",
                    source_language="en",
                    quote_verified=True,
                ),
            ],
            extraction_status="COMPLETED",
            ambiguity_notes=[],
        )

    def _fake_analyze(image_path, *, vehicle_label="UNKNOWN", image_id=None, **kwargs):
        label_norm = str(vehicle_label).lower()
        zone = "rear_bumper" if "a" in label_norm else "front_bumper"
        return VisionResult(
            observations=[
                VisionObservation(
                    damage_zone=zone,
                    additional_zones=[],
                    severity="moderate",
                    description=f"Visible denting on {zone} captured in uploaded photo.",
                    status_label="OBSERVED",
                    verification_status="UNVERIFIED",
                    model_confidence=0.84,
                    image_id=str(image_id or "img"),
                    vehicle_label=vehicle_label,
                )
            ],
            extraction_status="COMPLETED",
        )

    monkeypatch.setattr(document_service, "extract_facts", _fake_extract_facts)
    monkeypatch.setattr(vision_service, "analyze_image", _fake_analyze)

    # 1. Create uploaded case
    create_resp = client.post(
        "/api/cases",
        json={
            "accident_type": "rear_end",
            "location_text": "NH-16 Main Corridor Junction",
            "road_condition": "wet",
            "accident_description": "Rear-end collision in slow traffic on NH-16.",
            "occurred_at": "2026-10-12 08:45",
            "road_type": "highway",
            "weather": "wet",
            "vehicle_a_model": "toyota_fortuner",
            "vehicle_b_model": "mercedes_gls_580",
            "skid_length_m": 18.0,
            "skid_owner": "VEHICLE_B",
        },
    )
    assert create_resp.status_code == 201, create_resp.text
    case_data = create_resp.json()
    case_db_id = case_data["id"]
    case_number = case_data["case_number"]
    assert case_data["pipeline_stage"] == "CREATED"

    # 2. Upload Fortuner photo (initially 'scene', relabeled to 'vehicle_a'), Mercedes photo, and PDF FIR
    up_a = client.post(
        f"/api/cases/{case_db_id}/evidence",
        data={"label": "scene"},
        files={"file": ("fortuner_rear.jpg", _make_jpeg_bytes(200, 50, 50), "image/jpeg")},
    )
    assert up_a.status_code == 201, up_a.text
    ev_a_id = up_a.json()["id"]

    up_b = client.post(
        f"/api/cases/{case_db_id}/evidence",
        data={"label": "vehicle_b"},
        files={"file": ("mercedes_front.jpg", _make_jpeg_bytes(50, 50, 200), "image/jpeg")},
    )
    assert up_b.status_code == 201, up_b.text

    pdf_fir = _make_text_pdf_bytes(
        [
            "Accident Location: NH-16 Main Corridor",
            "Driver A: My Fortuner was rear-ended while stopped at 0 km/h.",
            "Driver B: My Mercedes GLS was travelling at 42 km/h when brakes locked.",
        ]
    )
    up_pdf = client.post(
        f"/api/cases/{case_db_id}/evidence",
        data={"label": "document"},
        files={"file": ("fir_report.pdf", pdf_fir, "application/pdf")},
    )
    assert up_pdf.status_code == 201, up_pdf.text

    # Relabel first photo to vehicle_a via PATCH
    patch_a = client.patch(
        f"/api/cases/{case_db_id}/evidence/{ev_a_id}",
        json={"label": "vehicle_a"},
    )
    assert patch_a.status_code == 200
    assert patch_a.json()["label"] == "vehicle_a"

    # Verify uploaded evidence file can be served safely
    file_resp = client.get(f"/api/cases/{case_db_id}/evidence/{ev_a_id}/file")
    assert file_resp.status_code == 200
    assert file_resp.content.startswith(b"\xff\xd8")

    # Verify GET /api/cases lists our uploaded case
    list_resp = client.get("/api/cases")
    assert list_resp.status_code == 200
    assert any(c["id"] == case_db_id for c in list_resp.json())

    # 3. Start investigator run on uploaded case
    start_resp = client.post(f"/api/cases/{case_db_id}/start")
    assert start_resp.status_code == 200, start_resp.text
    run_state = _wait_for_run_terminal(client, str(case_db_id))
    assert run_state["status"] == "COMPLETED"
    assert run_state["pipeline_stage"] in ("RECONSTRUCTION_READY", "NEEDS_REVIEW", "COMPLETED")
    assert run_state["physics"] is not None
    assert run_state["physics"]["speed_range_kmh"] is not None

    # 4. Retrieve strict provenance 3D reconstruction JSON
    recon_resp = client.get(f"/api/runs/{case_db_id}/reconstruction")
    assert recon_resp.status_code == 200, recon_resp.text
    recon = recon_resp.json()
    assert recon["case_id"] == case_number
    assert recon["coordinate_system"] == {"unit": "meters", "up_axis": "Y", "forward_axis": "Z"}
    assert recon["collision"]["impact_type"]["value"] == "rear_end"
    assert recon["collision"]["impact_type"]["provenance"] == "AI_OBSERVED"
    assert recon["collision"]["impact_angle_deg"]["value"] is None
    assert recon["collision"]["impact_angle_deg"]["provenance"] == "UNKNOWN"
    assert len(recon["timeline"]) == 6
    assert recon["vehicles"][0]["model"] == "toyota_fortuner"
    assert recon["vehicles"][1]["model"] == "mercedes_gls_580"
    assert recon["vehicles"][1]["speed_pre_braking_kmh"]["provenance"] == "CALCULATED"
    assert recon["vehicles"][1]["speed_pre_braking_kmh"]["eligible_for_physics"] is True

    # 5. Export PDF with embedded WebGL 3D screenshot
    export_resp = client.post(
        f"/api/runs/{case_db_id}/export-pdf",
        json={
            "screenshots": [
                {
                    "view_name": "Aerial Overview",
                    "caption": "Uploaded case 3D highway scene overview.",
                    "data_url": _make_png_data_url(),
                }
            ]
        },
    )
    assert export_resp.status_code == 200, export_resp.text
    export_data = export_resp.json()
    assert export_data["screenshots_included"] == 1
    assert export_data["numbers_verified"] is True

    dl_resp = client.get(export_data["download_url"])
    assert dl_resp.status_code == 200
    assert dl_resp.headers["content-type"] == "application/pdf"
    reader = PdfReader(io.BytesIO(dl_resp.content))
    full_text = "\n".join((p.extract_text() or "") for p in reader.pages)
    assert "DATA ORIGIN: USER-UPLOADED CASE EVIDENCE" in full_text
    assert "3D Reconstruction Summary and Provenance" in full_text
    assert "3D Reconstruction Visual Views" in full_text
    assert "Camera View: Aerial Overview" in full_text
    image_count = sum(len(page.images) for page in reader.pages)
    assert image_count >= 1


@pytest.mark.parametrize(
    "scenario_name,zone_a,zone_b,road_type,skid_m,expected_impact,expected_status",
    [
        ("fortuner_rear_merc_front", "rear_bumper", "front_bumper", "straight_urban", 14.0, "rear_end", "READY"),
        ("fortuner_front_merc_side", "front_bumper", "right_door", "straight_urban", 12.0, "side_impact", "READY"),
        ("dual_side_impact", "left_door", "right_door", "roundabout", 10.0, "side_impact", "READY"),
        ("four_way_intersection", "front_bumper", "left_door", "four_way_intersection", None, "side_impact", "ILLUSTRATIVE_ONLY"),
        ("insufficient_evidence", None, None, None, None, None, "INSUFFICIENT_DATA"),
    ],
)
def test_five_reconstruction_scenarios(
    client,
    isolated_storage,
    monkeypatch: pytest.MonkeyPatch,
    scenario_name: str,
    zone_a: str | None,
    zone_b: str | None,
    road_type: str | None,
    skid_m: float | None,
    expected_impact: str | None,
    expected_status: str,
):
    def _scenario_extract_facts(text: str, case_id, **kwargs):
        return DocumentResult(
            statements=[
                PersonStatement(
                    party="DRIVER_A",
                    source_quote="Driver A: travelling along lane.",
                    source_language="en",
                    quote_verified=True,
                ),
                PersonStatement(
                    party="DRIVER_B",
                    source_quote="Driver B: entered lane.",
                    source_language="en",
                    quote_verified=True,
                ),
            ],
            extraction_status="COMPLETED",
        )

    def _scenario_vision(image_path, *, vehicle_label="UNKNOWN", image_id=None, **kwargs):
        label_norm = str(vehicle_label).lower()
        zone = zone_a if "a" in label_norm else zone_b
        if zone is None:
            return VisionResult(
                observations=[],
                extraction_status="FAILED",
                notes=["Image blurry or insufficient vehicle framing."],
            )
        return VisionResult(
            observations=[
                VisionObservation(
                    damage_zone=zone,
                    additional_zones=[],
                    severity="severe",
                    description=f"Observed impact marks at {zone}.",
                    status_label="OBSERVED",
                    verification_status="UNVERIFIED",
                    model_confidence=0.78,
                    image_id=str(image_id or "img"),
                    vehicle_label=vehicle_label,
                )
            ],
            extraction_status="COMPLETED",
        )

    monkeypatch.setattr(document_service, "extract_facts", _scenario_extract_facts)
    monkeypatch.setattr(vision_service, "analyze_image", _scenario_vision)

    create_resp = client.post(
        "/api/cases",
        json={
            "accident_type": scenario_name,
            "location_text": f"Scenario Test Location - {scenario_name}",
            "road_condition": "dry",
            "accident_description": f"Automated test for {scenario_name}",
            "road_type": road_type,
            "weather": "clear",
            "skid_length_m": skid_m,
            "skid_owner": "VEHICLE_A" if skid_m else None,
        },
    )
    assert create_resp.status_code == 201, create_resp.text
    case_db_id = create_resp.json()["id"]

    up_a = client.post(
        f"/api/cases/{case_db_id}/evidence",
        data={"label": "vehicle_a"},
        files={"file": ("a.jpg", _make_jpeg_bytes(180, 40, 40), "image/jpeg")},
    )
    assert up_a.status_code == 201
    up_b = client.post(
        f"/api/cases/{case_db_id}/evidence",
        data={"label": "vehicle_b"},
        files={"file": ("b.jpg", _make_jpeg_bytes(40, 40, 180), "image/jpeg")},
    )
    assert up_b.status_code == 201

    if expected_status != "INSUFFICIENT_DATA":
        up_doc = client.post(
            f"/api/cases/{case_db_id}/evidence",
            data={"label": "document"},
            files={"file": ("fir.txt", b"Driver A: travelling along lane.\nDriver B: entered lane.", "text/plain")},
        )
        assert up_doc.status_code == 201

    start = client.post(f"/api/cases/{case_db_id}/start")
    assert start.status_code == 200
    run_state = _wait_for_run_terminal(client, str(case_db_id))
    assert run_state["status"] == "COMPLETED"

    recon_resp = client.get(f"/api/runs/{case_db_id}/reconstruction")
    assert recon_resp.status_code == 200
    recon = recon_resp.json()
    assert recon["reconstruction_status"] == expected_status

    if expected_impact is not None:
        assert recon["collision"]["impact_type"]["value"] == expected_impact
    else:
        assert recon["collision"]["impact_type"]["value"] == "undetermined_illustrative"
        assert recon["collision"]["impact_type"]["provenance"] in ("ASSUMED", "UNKNOWN")

    if skid_m is None:
        assert recon["collision"]["skid_length_m"]["value"] is None
        assert recon["collision"]["skid_length_m"]["provenance"] == "UNKNOWN"
        assert recon["vehicles"][0]["speed_pre_braking_kmh"]["value"] is None
        assert recon["vehicles"][0]["speed_pre_braking_kmh"]["eligible_for_physics"] is False


def _make_scanned_image_pdf_bytes(text_on_image: str) -> bytes:
    """Create a genuine image-only PDF (zero PDF text layer, 1 raster image XObject)."""
    canvas = np.full((320, 640, 3), 255, dtype=np.uint8)
    cv2.putText(canvas, text_on_image, (24, 150), cv2.FONT_HERSHEY_SIMPLEX, 0.75, (15, 15, 15), 2)
    ok, encoded = cv2.imencode(".png", canvas)
    assert ok
    pdf = FPDF()
    pdf.add_page()
    pdf.image(io.BytesIO(bytes(encoded)), x=10, y=10, w=180)
    return bytes(pdf.output())


def test_scanned_image_pdf_ocr_and_corrupt_file_error_handling(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    scanned_pdf = tmp_path / "scanned_fir.pdf"
    scanned_pdf.write_bytes(_make_scanned_image_pdf_bytes("FIR Speed 40 kmh NH16"))

    # Verify pypdf digital layer alone sees 0 text
    raw_reader = PdfReader(str(scanned_pdf))
    assert (raw_reader.pages[0].extract_text() or "").strip() == ""
    assert len(raw_reader.pages[0].images) == 1

    # Mock Gemini OCR client for deterministic unit test
    class _FakeResp:
        text = "FIR Speed 40 kmh NH16"

    class _FakeModels:
        def generate_content(self, **kwargs):
            return _FakeResp()

    class _FakeClient:
        models = _FakeModels()

    txt_ocr, notes_ocr = document_service.extract_text_from_pdf(
        scanned_pdf, client=_FakeClient(), cache_only=False
    )
    assert "[Page 1 (OCR)]" in txt_ocr
    assert "FIR Speed 40 kmh NH16" in txt_ocr
    assert any("OCR" in n for n in notes_ocr)

    # Without key & cache_only=False -> honest OCR unavailable diagnostic
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.setattr(document_service.settings, "gemini_api_key", None)
    txt_nokey, notes_nokey = document_service.extract_text_from_pdf(scanned_pdf, cache_only=False)
    assert txt_nokey == ""
    assert any("GEMINI_API_KEY is not configured for OCR" in n for n in notes_nokey)

    # Corrupt image & tiny image validation inside vision_service
    corrupt_img = tmp_path / "corrupt.jpg"
    corrupt_img.write_bytes(b"not-a-valid-jpeg-payload")
    res_corrupt = vision_service.analyze_image(corrupt_img, vehicle_label="vehicle_a", image_id="c1")
    assert res_corrupt.extraction_status == "FAILED"
    assert "decoded" in res_corrupt.notes[0].lower()

    small_img = tmp_path / "small.jpg"
    ok, small_buf = cv2.imencode(".jpg", np.zeros((64, 64, 3), dtype=np.uint8))
    assert ok
    small_img.write_bytes(bytes(small_buf))
    res_small = vision_service.analyze_image(small_img, vehicle_label="vehicle_a", image_id="s1")
    assert res_small.extraction_status == "FAILED"
    assert "below minimum" in res_small.notes[0].lower()

    # Corrupt PDF handling
    corrupt_pdf = tmp_path / "corrupt.pdf"
    corrupt_pdf.write_bytes(b"%PDF-broken-garbage")
    txt_bad_pdf, notes_bad_pdf = document_service.extract_text_from_pdf(corrupt_pdf)
    assert txt_bad_pdf == ""
    assert any("Failed to read PDF" in n for n in notes_bad_pdf)


def test_case_specific_reconstruction_matrix_a_through_e(
    client, isolated_storage, monkeypatch: pytest.MonkeyPatch
):
    """Verify Test Cases A-E generate distinct reconstructions, left(+X)/right(-X) damage anchors, and zero static fallback."""

    scenario_map: dict[str, dict[str, dict]] = {
        "case_a": {
            "vehicle_a": {
                "zone": "front_bumper",
                "view": "front",
                "sev": "severe",
                "types": ["crush", "broken_light", "dent"],
                "comps": ["Front_Bumper", "Hood", "Front_Grille_Mesh"],
                "glass": False,
                "light": True,
                "paint": "silver",
            },
            "vehicle_b": {
                "zone": "rear_bumper",
                "view": "rear",
                "sev": "moderate",
                "types": ["crush", "dent"],
                "comps": ["Body_Panels", "Taillights_Rear"],
                "glass": False,
                "light": True,
                "paint": "white",
            },
        },
        "case_b": {
            "vehicle_a": {
                "zone": "right_door",
                "view": "right_side",
                "sev": "severe",
                "types": ["dent", "scratch", "broken_glass", "paint_transfer"],
                "comps": ["Doors_Front", "Doors_Rear", "Window_Front"],
                "glass": True,
                "light": False,
                "paint": "black",
            },
            "vehicle_b": {
                "zone": "front_bumper",
                "view": "front",
                "sev": "moderate",
                "types": ["crush", "broken_light"],
                "comps": ["Body_Panels", "Front_Grille_Badge", "Headlights_Front"],
                "glass": False,
                "light": True,
                "paint": "white",
            },
        },
        "case_c": {
            "vehicle_a": {
                "zone": "rear_bumper",
                "view": "rear",
                "sev": "moderate",
                "types": ["dent", "scratch"],
                "comps": ["Rear_Bumper", "Tailgate"],
                "glass": False,
                "light": False,
                "paint": "blue",
            },
            "vehicle_b": {
                "zone": "left_door",
                "view": "left_side",
                "sev": "severe",
                "types": ["dent", "broken_glass", "paint_transfer"],
                "comps": ["Body_Panels", "Windows_Side_Rear"],
                "glass": True,
                "light": False,
                "paint": "grey",
            },
        },
        "case_d": {
            "vehicle_a": {
                "zone": "left_front",
                "view": "three_quarter_front_left",
                "sev": "severe",
                "types": ["crush", "broken_light", "cracked_glass"],
                "comps": ["Front_Bumper", "Front_Fender", "Headlight_Lens_Left", "Windshield"],
                "glass": True,
                "light": True,
                "paint": None,
            },
            "vehicle_b": {
                "zone": "right_front",
                "view": "three_quarter_front_right",
                "sev": "severe",
                "types": ["crush", "broken_light"],
                "comps": ["Body_Panels", "Headlights_Front"],
                "glass": False,
                "light": True,
                "paint": None,
            },
        },
    }

    active_key = {"current": "case_a"}

    def _fake_vision(image_path, *, vehicle_label="UNKNOWN", image_id=None, **kwargs):
        key = active_key["current"]
        if key == "case_e":
            return VisionResult(
                observations=[],
                extraction_status="INSUFFICIENT_DATA",
                notes=["Image too blurry to isolate vehicle damage."],
            )
        cfg = scenario_map[key]["vehicle_a" if "a" in str(vehicle_label).lower() else "vehicle_b"]
        return VisionResult(
            observations=[
                VisionObservation(
                    damage_zone=cfg["zone"],
                    additional_zones=[],
                    severity=cfg["sev"],
                    description=f"[{key}] Observed {cfg['zone']} damage ({cfg['sev']}).",
                    vehicle_view=cfg["view"],
                    damage_types=cfg["types"],
                    damaged_components=cfg["comps"],
                    has_glass_damage=cfg["glass"],
                    has_light_damage=cfg["light"],
                    paint_transfer_color=cfg["paint"],
                    status_label="OBSERVED",
                    verification_status="UNVERIFIED",
                    model_confidence=0.89,
                    image_id=str(image_id or "img"),
                    vehicle_label=vehicle_label,
                )
            ],
            extraction_status="COMPLETED",
        )

    def _fake_extract(text: str, case_id, **kwargs):
        return DocumentResult(statements=[], extraction_status="COMPLETED", ambiguity_notes=[])

    monkeypatch.setattr(vision_service, "analyze_image", _fake_vision)
    monkeypatch.setattr(document_service, "extract_facts", _fake_extract)

    def _run_case(key: str, acc_type: str, road_type: str | None, weather: str | None, loc: str) -> dict:
        active_key["current"] = key
        payload = {
            "accident_type": acc_type,
            "location_text": loc,
            "road_condition": "wet" if weather == "heavy_rain" else "dry",
            "road_type": road_type,
            "weather": weather,
            "vehicle_a_model": "toyota_fortuner",
            "vehicle_b_model": "mercedes_gls_580",
        }
        c_resp = client.post("/api/cases", json=payload)
        assert c_resp.status_code == 201, c_resp.text
        cid = c_resp.json()["id"]
        for lbl, col in (("vehicle_a", (180, 40, 40)), ("vehicle_b", (40, 40, 180))):
            up = client.post(
                f"/api/cases/{cid}/evidence",
                data={"label": lbl},
                files={"file": (f"{key}_{lbl}.jpg", _make_jpeg_bytes(*col), "image/jpeg")},
            )
            assert up.status_code == 201
        st = client.post(f"/api/cases/{cid}/start")
        assert st.status_code == 200
        _wait_for_run_terminal(client, str(cid))
        rec = client.get(f"/api/runs/{cid}/reconstruction")
        assert rec.status_code == 200
        return rec.json()

    rec_a = _run_case("case_a", "vehicle_collision", "highway", "clear", "Outer Ring Sector A")
    rec_b = _run_case("case_b", "vehicle_collision", "four_way", "cloudy", "Central Crosswalk B")
    rec_c = _run_case("case_c", "side_impact", "curved_urban", "clear", "Lakefront Bend C")
    rec_d = _run_case("case_d", "head_on", "hill", "heavy_rain", "Ghat Steep Climb D")
    rec_e = _run_case("case_e", "vehicle_collision", "", "", "Unclear Snapshot E")

    case_ids = {r["case_id"] for r in (rec_a, rec_b, rec_c, rec_d, rec_e)}
    assert len(case_ids) == 5
    assert "CASE_02" not in case_ids and "CASE_03" not in case_ids

    # Case A: Fortuner front + Mercedes rear on nh-main-corridor
    assert rec_a["road_scene"]["road_id"]["value"] == "nh-main-corridor"
    assert rec_a["collision"]["impact_type"]["value"] == "rear_end"
    assert rec_a["vehicles"][0]["damage_observations"][0]["damage_zone"] == "front_bumper"
    assert rec_a["vehicles"][0]["damage_observations"][0]["attachments"][0]["center_m"][2] > 1.5
    assert rec_a["vehicles"][1]["damage_observations"][0]["damage_zone"] == "rear_bumper"
    assert rec_a["vehicles"][1]["damage_observations"][0]["attachments"][0]["center_m"][2] < -1.5

    # Case B: Fortuner right_door (-X!) struck perpendicularly by Mercedes
    assert rec_b["road_scene"]["road_id"]["value"] == "comm-sw-boulevard"
    assert rec_b["collision"]["impact_type"]["value"] == "side_impact"
    att_b_a = rec_b["vehicles"][0]["damage_observations"][0]["attachments"][0]
    assert att_b_a["zone"] == "right_door"
    assert att_b_a["center_m"][0] < -0.5, "Right door MUST map to negative X (-X)"
    assert rec_b["vehicles"][0]["damage_observations"][0]["has_glass_damage"] is True
    assert abs(rec_b["vehicles"][1]["motion_anchor"]["yaw_offset_rad"] - 1.57) < 0.05

    # Case C: Mercedes left_door (+X!) struck perpendicularly by Fortuner
    assert rec_c["road_scene"]["road_id"]["value"] == "ring-inner-north"
    assert rec_c["collision"]["impact_type"]["value"] == "side_impact"
    att_c_b = rec_c["vehicles"][1]["damage_observations"][0]["attachments"][0]
    assert att_c_b["zone"] == "left_door"
    assert att_c_b["center_m"][0] > 0.5, "Left door MUST map to positive X (+X)"
    assert abs(rec_c["vehicles"][0]["motion_anchor"]["yaw_offset_rad"] - (-1.57)) < 0.05

    # Case D: Head-on on hill road in heavy_rain with opposing +Z front corner attachments
    assert rec_d["road_scene"]["road_id"]["value"] == "hill-scenic-drive"
    assert rec_d["road_scene"]["weather"]["value"] == "heavy_rain"
    assert rec_d["collision"]["impact_type"]["value"] == "head_on"
    assert rec_d["vehicles"][0]["damage_observations"][0]["attachments"][0]["center_m"][0] > 0.4
    assert rec_d["vehicles"][1]["damage_observations"][0]["attachments"][0]["center_m"][0] < -0.4

    # Case E: Insufficient images -> zero damage observations fabricated
    assert rec_e["reconstruction_status"] == "INSUFFICIENT_DATA"
    assert rec_e["vehicles"][0]["damage_observations"] == []
    assert rec_e["vehicles"][1]["damage_observations"] == []


