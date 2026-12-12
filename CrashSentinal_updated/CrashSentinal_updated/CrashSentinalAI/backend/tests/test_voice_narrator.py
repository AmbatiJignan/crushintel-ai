from __future__ import annotations

import shutil
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.agents import investigator, run_store
from app.agents.run_store import RunStore
from app.config import BACKEND_DIR
from app.errors import AppError
from app.main import create_app
from app.schemas.documents import DocumentResult, PersonStatement
from app.schemas.vision import VisionObservation, VisionResult
from app.services import document_service, narration_service, vision_service
from tests.conftest import _REAL_SYNTHESIZE_SPEECH

CASE_02_PATH = BACKEND_DIR / "data" / "cases" / "case_02.json"
CASE_03_PATH = BACKEND_DIR / "data" / "cases" / "case_03.json"
SOURCE_CASES_DIR = BACKEND_DIR / "data" / "cases"

JPEG_BYTES = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xff\xd9"


def _sample_fir_result(speed_kmh: float = 25.0) -> DocumentResult:
    return DocumentResult(
        statements=[
            PersonStatement(
                party="DRIVER_A",
                claimed_speed_kmh=speed_kmh,
                speed_unit_stated="kmh",
                speed_reference="BEFORE_BRAKING",
                brake_point_m=15.0,
                brake_unit_stated="m",
                signal_claim="green",
                own_vehicle_zone="front_bumper",
                other_vehicle_zone="rear_bumper",
                own_vehicle_zone_text="front bumper",
                other_vehicle_zone_text="rear bumper",
                source_quote=(
                    f"I was approaching the signal on a green light at {int(speed_kmh)} km/h, "
                    "braked 15 m before impact when Vehicle B stopped abruptly ahead "
                    "of me without hazard lights. My front bumper hit the rear bumper of Vehicle B."
                ),
                source_language="en",
                quote_verified=True,
            ),
            PersonStatement(
                party="DRIVER_B",
                claimed_speed_kmh=None,
                speed_unit_stated="unstated",
                speed_reference="UNSPECIFIED",
                brake_point_m=None,
                brake_unit_stated="unstated",
                signal_claim=None,
                own_vehicle_zone="rear_bumper",
                other_vehicle_zone=None,
                own_vehicle_zone_text="rear bumper",
                other_vehicle_zone_text=None,
                source_quote=(
                    "I slowed down due to traffic ahead and felt an impact from behind "
                    "on my rear bumper."
                ),
                source_language="en",
                quote_verified=True,
            ),
        ],
        extraction_status="COMPLETED",
        ambiguity_notes=[],
        cached=False,
    )


def _mock_vision_ok(
    _path: str | Path,
    vehicle_label: str,
    image_id: str | int,
    **_kwargs: object,
) -> VisionResult:
    zone = "front_bumper" if vehicle_label == "vehicle_a" else "rear_bumper"
    return VisionResult(
        observations=[
            VisionObservation(
                damage_zone=zone,  # type: ignore[arg-type]
                additional_zones=[],
                severity="moderate",
                description=f"Visible crush damage on {zone}.",
                model_confidence=0.91,
                image_id=str(image_id),
                vehicle_label=vehicle_label,  # type: ignore[arg-type]
            )
        ],
        extraction_status="COMPLETED",
        notes=[],
        cached=False,
    )


@pytest.fixture()
def isolated_narrator_env(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> tuple[TestClient, RunStore, Path, Path, Path]:
    cases_dir = tmp_path / "cases"
    runs_dir = tmp_path / "runs"
    uploads_dir = tmp_path / "uploads"
    audio_dir = tmp_path / "audio"
    for directory in (cases_dir, runs_dir, uploads_dir, audio_dir):
        directory.mkdir(parents=True, exist_ok=True)
    for src in SOURCE_CASES_DIR.glob("case_0*.json"):
        shutil.copy2(src, cases_dir / src.name)

    store = RunStore(
        cases_dir=cases_dir,
        runs_dir=runs_dir,
        uploads_dir=uploads_dir,
        audio_dir=audio_dir,
    )
    monkeypatch.setattr(run_store, "default_run_store", store)
    app = create_app(init_db=False)
    with TestClient(app, raise_server_exceptions=False) as client:
        yield client, store, cases_dir, runs_dir, audio_dir


def test_auto_narration_generated_after_existing_cases_case_02_and_case_03(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result(25.0))
    monkeypatch.setattr(vision_service, "analyze_image", _mock_vision_ok)

    runs_dir = tmp_path / "runs"
    audio_dir = tmp_path / "audio"

    run_02 = investigator.run(
        CASE_02_PATH,
        planner_mode="deterministic",
        runs_dir=runs_dir,
    )
    run_03 = investigator.run(
        CASE_03_PATH,
        planner_mode="deterministic",
        runs_dir=runs_dir,
    )

    assert run_02.status == "COMPLETED"
    assert run_02.narration is not None
    assert run_02.narration.status == "COMPLETED"
    assert run_02.narration.case_id == "CASE_02"
    assert run_02.narration.audio_file == "CASE_02.mp3"
    assert run_02.narration.audio_url == "/api/runs/CASE_02/audio"
    assert (audio_dir / "CASE_02.mp3").is_file()

    script_02 = run_02.narration.script
    for section in (
        "Forensic investigation briefing for Case CASE 02",
        "Accident description.",
        "Evidence analysis.",
        "Forensic physics and validation findings.",
        "Risk indicator and anomaly review.",
        "Final investigation outcome and recommendations.",
    ):
        assert section in script_02
    assert "CASE 02" in script_02
    assert "kilometres per hour" in script_02

    assert run_03.narration is not None
    assert run_03.narration.status == "COMPLETED"
    assert run_03.narration.case_id == "CASE_03"
    assert run_03.narration.audio_file == "CASE_03.mp3"
    assert (audio_dir / "CASE_03.mp3").is_file()
    assert run_03.narration.script != script_02
    assert run_03.narration.script_sha256 != run_02.narration.script_sha256
    assert "not available" in run_03.narration.script.lower()


def test_dynamic_new_case_gets_distinct_narration_and_streams_audio(
    isolated_narrator_env: tuple[TestClient, RunStore, Path, Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client, store, cases_dir, runs_dir, audio_dir = isolated_narrator_env
    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result(30.0))
    monkeypatch.setattr(vision_service, "analyze_image", _mock_vision_ok)

    create_res = client.post(
        "/api/demo-cases",
        data={
            "case_title": "Outer Ring Road Junction Collision",
            "road_condition": "wet",
            "fir_text": (
                "I was approaching the signal on a green light at 30 km/h, "
                "braked 15 m before impact when Vehicle B stopped abruptly ahead "
                "of me without hazard lights. My front bumper hit the rear bumper of Vehicle B. "
                "I slowed down due to traffic ahead and felt an impact from behind on my rear bumper."
            ),
            "skid_length_m": "18.5",
            "skid_owner": "VEHICLE_A",
        },
        files={
            "photo_vehicle_a": ("front_a.jpg", JPEG_BYTES, "image/jpeg"),
            "photo_vehicle_b": ("rear_b.jpg", JPEG_BYTES, "image/jpeg"),
        },
    )
    assert create_res.status_code == 201
    new_case_id = create_res.json()["case_id"]
    assert new_case_id == "CASE_U1"

    run_02 = investigator.run(
        cases_dir / "case_02.json",
        planner_mode="deterministic",
        runs_dir=runs_dir,
    )
    store.write_run_atomic(run_02)

    run_u1 = investigator.run(
        cases_dir / f"{new_case_id}.json",
        planner_mode="deterministic",
        runs_dir=runs_dir,
    )
    store.write_run_atomic(run_u1)

    assert run_u1.status == "COMPLETED"
    assert run_u1.narration is not None
    assert run_u1.narration.status == "COMPLETED"
    assert run_u1.narration.case_id == new_case_id
    assert run_u1.narration.audio_file == f"{new_case_id}.mp3"
    assert (audio_dir / f"{new_case_id}.mp3").is_file()
    assert run_u1.narration.script_sha256 != run_02.narration.script_sha256  # type: ignore[union-attr]
    assert "CASE U1" in run_u1.narration.script

    meta_res = client.get(f"/api/runs/{new_case_id}/narration")
    assert meta_res.status_code == 200
    assert meta_res.json()["case_id"] == new_case_id
    assert meta_res.json()["attempts"] == 1

    audio_res = client.get(f"/api/runs/{new_case_id}/audio")
    assert audio_res.status_code == 200
    assert audio_res.headers["content-type"].startswith("audio/mpeg")
    assert len(audio_res.content) > 0


def test_refresh_does_not_regenerate_or_duplicate_audio(
    isolated_narrator_env: tuple[TestClient, RunStore, Path, Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client, store, cases_dir, runs_dir, audio_dir = isolated_narrator_env
    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result(25.0))
    monkeypatch.setattr(vision_service, "analyze_image", _mock_vision_ok)

    synth_calls = 0
    original_synth = narration_service.synthesize_speech

    def _counting_synth(text: str, output_path: Path, **kw: object) -> tuple[int, float | None]:
        nonlocal synth_calls
        synth_calls += 1
        return original_synth(text, output_path, **kw)

    monkeypatch.setattr(narration_service, "synthesize_speech", _counting_synth)

    run_02 = investigator.run(
        cases_dir / "case_02.json",
        planner_mode="deterministic",
        runs_dir=runs_dir,
    )
    store.write_run_atomic(run_02)
    assert synth_calls == 1
    assert run_02.narration is not None
    assert run_02.narration.attempts == 1

    # Simulated page refreshes (GET run + GET narration) must not trigger regeneration.
    assert client.get("/api/runs/CASE_02").status_code == 200
    assert client.get("/api/runs/CASE_02/narration").status_code == 200
    assert client.get("/api/runs/CASE_02/narration").json()["attempts"] == 1
    assert synth_calls == 1

    # Non-forced narration call with matching script hash skips duplicate synthesis.
    cached = narration_service.generate_case_narration(run_02, audio_dir=audio_dir)
    assert cached.attempts == 1
    assert synth_calls == 1


def test_failed_tts_preserves_investigation_and_retry_endpoint_recovers(
    isolated_narrator_env: tuple[TestClient, RunStore, Path, Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client, store, cases_dir, runs_dir, audio_dir = isolated_narrator_env
    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result(25.0))
    monkeypatch.setattr(vision_service, "analyze_image", _mock_vision_ok)

    stub_synth = narration_service.synthesize_speech

    def _failing_synth(*_args: object, **_kwargs: object) -> tuple[int, float | None]:
        raise RuntimeError("Simulated TTS outage")

    monkeypatch.setattr(narration_service, "synthesize_speech", _failing_synth)

    run_02 = investigator.run(
        cases_dir / "case_02.json",
        planner_mode="deterministic",
        runs_dir=runs_dir,
    )
    store.write_run_atomic(run_02)

    # Investigation result and findings remain completely intact despite TTS failure.
    assert run_02.status == "COMPLETED"
    assert run_02.route is not None
    assert len(run_02.findings) >= 1
    assert run_02.narration is not None
    assert run_02.narration.status == "FAILED"
    assert run_02.narration.attempts == 1
    assert "Simulated TTS outage" in (run_02.narration.error or "")
    assert "Forensic investigation briefing for Case CASE 02" in run_02.narration.script
    assert client.get("/api/runs/CASE_02/audio").status_code == 404

    # Restore healthy TTS synthesizer and trigger retry via POST /api/runs/{case_id}/narrate.
    monkeypatch.setattr(narration_service, "synthesize_speech", stub_synth)
    retry_res = client.post("/api/runs/CASE_02/narrate")
    assert retry_res.status_code == 200
    body = retry_res.json()
    assert body["narration"]["status"] == "COMPLETED"
    assert body["narration"]["attempts"] == 2
    assert (audio_dir / "CASE_02.mp3").is_file()

    audio_res = client.get("/api/runs/CASE_02/audio")
    assert audio_res.status_code == 200
    assert audio_res.headers["content-type"].startswith("audio/mpeg")


def test_invalid_case_id_rejected_by_validation_and_audio_endpoint(
    isolated_narrator_env: tuple[TestClient, RunStore, Path, Path, Path],
) -> None:
    client, _store, _cases, _runs, _audio = isolated_narrator_env

    with pytest.raises(AppError) as exc:
        narration_service.validate_safe_case_id("../secret")
    assert exc.value.status_code == 400

    res = client.get("/api/runs/bad%20id/audio")
    assert res.status_code == 400
    assert res.json()["error_code"] == "INVALID_CASE_ID"


def test_real_edge_tts_synthesis_writes_valid_mp3_audio(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result(25.0))
    monkeypatch.setattr(vision_service, "analyze_image", _mock_vision_ok)
    monkeypatch.setattr(narration_service, "synthesize_speech", _REAL_SYNTHESIZE_SPEECH)

    runs_dir = tmp_path / "runs"
    audio_dir = tmp_path / "audio"
    run_02 = investigator.run(
        CASE_02_PATH,
        planner_mode="deterministic",
        runs_dir=runs_dir,
    )

    assert run_02.narration is not None
    assert run_02.narration.status == "COMPLETED"
    audio_path = audio_dir / "CASE_02.mp3"
    assert audio_path.is_file()
    raw = audio_path.read_bytes()
    assert len(raw) > 5000
    assert raw.startswith(b"ID3") or (raw[0] == 0xFF and (raw[1] & 0xE0) == 0xE0)
    assert (run_02.narration.duration_seconds or 0) > 1.0
