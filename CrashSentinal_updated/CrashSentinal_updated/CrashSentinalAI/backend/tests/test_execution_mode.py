from __future__ import annotations

import hashlib
import shutil
import time
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.agents import investigator, run_store
from app.agents.run_store import RunStore
from app.config import BACKEND_DIR, resolve_execution_mode
from app.main import create_app
from app.schemas.documents import DocumentExtractionPayload, PersonStatement
from app.schemas.vision import VisionExtractionPayload
from app.services import document_service, evaluation_service, vision_service

SOURCE_CASES_DIR = BACKEND_DIR / "data" / "cases"


def _make_photo_bytes(ext: str, seed_color: tuple[int, int, int], width: int = 320, height: int = 240) -> bytes:
    img = np.zeros((height, width, 3), dtype=np.uint8)
    img[:, :, 0] = np.linspace(15, 225, width, dtype=np.uint8)
    img[:, :, 1] = np.linspace(25, 195, height, dtype=np.uint8)[:, None]
    cv2.rectangle(img, (40, 40), (width - 40, height - 40), seed_color, thickness=-1)
    cv2.line(img, (0, 0), (width - 1, height - 1), (0, 0, 255), thickness=4)
    ok, buf = cv2.imencode(ext, img)
    assert ok
    return buf.tobytes()


def _live_fir_payload() -> DocumentExtractionPayload:
    return DocumentExtractionPayload(
        statements=[
            PersonStatement(
                party="DRIVER_A",
                claimed_speed_kmh=25.0,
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
                    "Driver A stated 25 km/h before braking, braked 15 m before impact, "
                    "front bumper hit rear bumper."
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
                source_quote="Driver B felt impact on rear bumper.",
                source_language="en",
                quote_verified=True,
            ),
        ],
        ambiguity_notes=[],
    )


@pytest.fixture()
def isolated_execution_env(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> tuple[TestClient, RunStore, Path, Path, Path]:
    cases_dir = tmp_path / "cases"
    runs_dir = tmp_path / "runs"
    uploads_dir = tmp_path / "uploads"
    audio_dir = tmp_path / "audio"
    cache_dir = tmp_path / "cache"
    derived_dir = tmp_path / "derived"
    for directory in (cases_dir, runs_dir, uploads_dir, audio_dir, cache_dir, derived_dir):
        directory.mkdir(parents=True, exist_ok=True)
    for src in SOURCE_CASES_DIR.glob("case_0*.json"):
        shutil.copy2(src, cases_dir / src.name)

    monkeypatch.setattr(document_service.settings, "cache_dir", cache_dir)
    monkeypatch.setattr(vision_service.settings, "cache_dir", cache_dir)
    monkeypatch.setattr(vision_service, "DEFAULT_DERIVED_DIR", derived_dir)

    store = RunStore(
        cases_dir=cases_dir,
        runs_dir=runs_dir,
        uploads_dir=uploads_dir,
        audio_dir=audio_dir,
    )
    monkeypatch.setattr(run_store, "default_run_store", store)
    app = create_app(init_db=False)
    with TestClient(app, raise_server_exceptions=False) as client:
        yield client, store, cases_dir, runs_dir, cache_dir


def test_execution_mode_resolution_policy() -> None:
    user_case = {"case_id": "CASE_U1", "data_origin": "USER_SUPPLIED"}
    synth_case = {"case_id": "CASE_02", "data_origin": "SYNTHETIC"}

    assert resolve_execution_mode(user_case) == "live"
    assert resolve_execution_mode(user_case, execution_mode="cache_only") == "cache_only"
    assert resolve_execution_mode(synth_case, execution_mode="live") == "live"


def test_cache_hit_in_cache_only_mode(
    isolated_execution_env: tuple[TestClient, RunStore, Path, Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _client, _store, cases_dir, runs_dir, cache_dir = isolated_execution_env
    monkeypatch.setenv("GEMINI_MODEL", "gemini-2.5-flash")
    monkeypatch.setenv("CACHE_ONLY", "false")
    monkeypatch.setenv("GEMINI_API_KEY", "fake-test-secret-key-0001")

    fir_text = (
        "Driver A stated 25 km/h before braking, braked 15 m before impact, "
        "front bumper hit rear bumper. Driver B felt impact on rear bumper."
    )
    photo_a = cases_dir / "va.jpg"
    photo_a.write_bytes(_make_photo_bytes(".jpg", (40, 120, 200)))

    case_path = cases_dir / "CASE_SYN.json"
    case_path.write_text(
        (
            '{"case_id": "CASE_SYN", "data_origin": "SYNTHETIC", "road_condition": "dry", '
            '"measurements": {"skid_length_m": 18.0, "skid_owner": "VEHICLE_A"}, '
            f'"evidence": {{"fir_text": "{fir_text}", "photos": [{{"file": "{photo_a.as_posix()}", "vehicle_label": "vehicle_a"}}]}}}}'
        ),
        encoding="utf-8",
    )

    doc_client = MagicMock()
    doc_client.models.generate_content.return_value = SimpleNamespace(
        parsed=_live_fir_payload(), text=None
    )
    vis_client = MagicMock()
    vis_client.models.generate_content.return_value = SimpleNamespace(
        parsed=VisionExtractionPayload(
            damage_zone="front_bumper",
            additional_zones=[],
            severity="moderate",
            description="Front bumper dent visible.",
            model_confidence=0.88,
        ),
        text=None,
    )

    # Seed cache cleanly first in live mode
    seeded_doc = document_service.extract_facts(fir_text, "CASE_SYN", client=doc_client, cache_dir=cache_dir)
    seeded_vis = vision_service.analyze_image(
        photo_a, vehicle_label="vehicle_a", image_id="va", client=vis_client, cache_dir=cache_dir
    )
    assert seeded_doc.extraction_status == "COMPLETED"
    assert seeded_vis.extraction_status == "COMPLETED"
    assert doc_client.models.generate_content.call_count == 1
    assert vis_client.models.generate_content.call_count == 1

    # Now switch to strict CACHE_ONLY mode and ensure provider build_client is never called on cache hit
    monkeypatch.setenv("CACHE_ONLY", "true")
    monkeypatch.setattr(
        document_service,
        "_build_client",
        lambda *_a, **_kw: pytest.fail("Document API should not be called on cache hit"),
    )
    monkeypatch.setattr(
        vision_service,
        "_build_client",
        lambda *_a, **_kw: pytest.fail("Vision API should not be called on cache hit"),
    )

    run_res = investigator.run(
        case_path,
        planner_mode="deterministic",
        execution_mode="cache_only",
        runs_dir=runs_dir,
    )
    assert run_res.status == "COMPLETED"
    assert run_res.execution_mode == "cache_only"
    assert run_res.facts is not None and run_res.facts.cached is True
    assert len(run_res.observations) == 1 and run_res.observations[0].vehicle_label == "vehicle_a"


def test_cache_miss_in_cache_only_mode_never_fabricates_or_calls_api(
    isolated_execution_env: tuple[TestClient, RunStore, Path, Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _client, _store, cases_dir, runs_dir, cache_dir = isolated_execution_env
    monkeypatch.setenv("DEMO_MODE", "false")
    monkeypatch.setenv("CACHE_ONLY", "true")

    monkeypatch.setattr(
        document_service,
        "_build_client",
        lambda *_a, **_kw: pytest.fail("Document API must not run on CACHE_ONLY miss"),
    )
    monkeypatch.setattr(
        vision_service,
        "_build_client",
        lambda *_a, **_kw: pytest.fail("Vision API must not run on CACHE_ONLY miss"),
    )

    photo_a = cases_dir / "miss_a.jpg"
    photo_a.write_bytes(_make_photo_bytes(".jpg", (100, 100, 220)))
    case_path = cases_dir / "CASE_U_MISS.json"
    case_path.write_text(
        (
            '{"case_id": "CASE_U_MISS", "data_origin": "USER_SUPPLIED", "road_condition": "wet", '
            '"measurements": {"skid_length_m": 16.0, "skid_owner": "VEHICLE_A"}, '
            f'"evidence": {{"fir_text": "Unseen statement 35 km/h before braking.", "photos": [{{"file": "{photo_a.as_posix()}", "vehicle_label": "vehicle_a"}}]}}}}'
        ),
        encoding="utf-8",
    )

    res = investigator.run(case_path, planner_mode="deterministic", runs_dir=runs_dir)
    assert res.execution_mode == "cache_only"
    assert res.status == "FAILED"
    assert res.facts is None
    assert res.observations == []
    assert list(cache_dir.glob("*.json")) == []
    ext_trace = [t for t in res.trace if t.action == "run_extraction"]
    vis_trace = [t for t in res.trace if t.action == "run_vision"]
    assert ext_trace and "CACHE_ONLY=true" in (ext_trace[-1].tool_error or "")
    assert vis_trace and "CACHE_ONLY=true" in (vis_trace[-1].tool_error or "")

    # Confirm evaluation remains strictly cache-only by default
    eval_report = evaluation_service.run_evaluation(cache_only=True)
    assert eval_report.evaluation_mode == "CACHE_ONLY_REPRODUCIBLE"


def test_cache_miss_in_live_mode_calls_provider_even_when_demo_mode_true(
    isolated_execution_env: tuple[TestClient, RunStore, Path, Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _client, _store, cases_dir, runs_dir, cache_dir = isolated_execution_env
    # Simulate .env having DEMO_MODE=true while user submits a new USER_SUPPLIED case
    monkeypatch.setenv("DEMO_MODE", "true")
    monkeypatch.setenv("GEMINI_API_KEY", "AQ.FakeTestLiveKey0123456789")
    monkeypatch.setenv("GEMINI_MODEL", "gemini-3.5-flash-lite")

    photo_a = cases_dir / "live_a.jpg"
    photo_b = cases_dir / "live_b.png"
    photo_a.write_bytes(_make_photo_bytes(".jpg", (180, 90, 40)))
    photo_b.write_bytes(_make_photo_bytes(".png", (50, 170, 90)))

    case_path = cases_dir / "CASE_U_LIVE.json"
    case_path.write_text(
        (
            '{"case_id": "CASE_U_LIVE", "data_origin": "USER_SUPPLIED", "road_condition": "wet", '
            '"measurements": {"skid_length_m": 18.0, "skid_owner": "VEHICLE_A"}, '
            '"evidence": {"fir_text": "Driver A stated 25 km/h before braking, braked 15 m before impact, front bumper hit rear bumper. Driver B felt impact on rear bumper.", '
            f'"photos": [{{"file": "{photo_a.as_posix()}", "vehicle_label": "vehicle_a"}}, {{"file": "{photo_b.as_posix()}", "vehicle_label": "vehicle_b"}}]}} }}'
        ),
        encoding="utf-8",
    )

    doc_calls = 0
    vis_calls = 0

    def _mock_doc_client(api_key: str) -> MagicMock:
        assert api_key == "AQ.FakeTestLiveKey0123456789"
        c = MagicMock()

        def _gen(**_kw: object) -> SimpleNamespace:
            nonlocal doc_calls
            doc_calls += 1
            return SimpleNamespace(parsed=_live_fir_payload(), text=None)

        c.models.generate_content.side_effect = _gen
        return c

    def _mock_vis_client(api_key: str) -> MagicMock:
        assert api_key == "AQ.FakeTestLiveKey0123456789"
        c = MagicMock()

        def _gen(**_kw: object) -> SimpleNamespace:
            nonlocal vis_calls
            vis_calls += 1
            zone = "front_bumper" if vis_calls == 1 else "rear_bumper"
            return SimpleNamespace(
                parsed=VisionExtractionPayload(
                    damage_zone=zone,  # type: ignore[arg-type]
                    additional_zones=[],
                    severity="moderate",
                    description=f"Visible crush damage on {zone}.",
                    model_confidence=0.91,
                ),
                text=None,
            )

        c.models.generate_content.side_effect = _gen
        return c

    monkeypatch.setattr(document_service, "_build_client", _mock_doc_client)
    monkeypatch.setattr(vision_service, "_build_client", _mock_vis_client)

    res = investigator.run(case_path, runs_dir=runs_dir)

    assert res.execution_mode == "live"
    assert res.status == "COMPLETED"
    assert doc_calls == 1
    assert vis_calls == 2
    assert res.facts is not None and len(res.facts.statements) == 2
    assert len(res.observations) == 2
    assert res.physics is not None and res.physics.status == "COMPLETED"
    assert len(list(cache_dir.glob("*.json"))) == 3

    # Verify synthetic CASE_02 still uses cache_only under DEMO_MODE=true
    synth_case = {"case_id": "CASE_02", "data_origin": "SYNTHETIC"}
    assert resolve_execution_mode(synth_case) == "cache_only"


def test_live_mode_provider_failures_missing_key_network_bad_json_and_unsupported_image(
    isolated_execution_env: tuple[TestClient, RunStore, Path, Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _client, _store, cases_dir, runs_dir, _cache_dir = isolated_execution_env

    # 1. Missing GEMINI_API_KEY in live mode
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.setattr(document_service.settings, "gemini_api_key", None)
    monkeypatch.setattr(vision_service.settings, "gemini_api_key", None)

    fir_text = "Driver A stated 25 km/h before braking."
    doc_missing = document_service.extract_facts(fir_text, "CASE_ERR1", cache_only=False)
    assert doc_missing.extraction_status == "FAILED"
    assert doc_missing.statements == []
    assert "GEMINI_API_KEY is not configured." in doc_missing.ambiguity_notes[0]

    # 2. Network timeout + secret scrubbing in live mode (must never leak API key)
    secret_key = "AQ.SuperSecretDoNotLeak12345"
    monkeypatch.setenv("GEMINI_API_KEY", secret_key)

    def _timeout_client(_api_key: str) -> MagicMock:
        c = MagicMock()
        c.models.generate_content.side_effect = TimeoutError(f"Dial timed out with {secret_key}")
        return c

    monkeypatch.setattr(document_service, "_build_client", _timeout_client)
    doc_timeout = document_service.extract_facts(fir_text, "CASE_ERR2", cache_only=False)
    assert doc_timeout.extraction_status == "FAILED"
    assert doc_timeout.statements == []
    assert "Network or timeout error" in doc_timeout.ambiguity_notes[0]
    assert secret_key not in " ".join(doc_timeout.ambiguity_notes)

    # 3. Invalid provider response in live mode (must not fabricate observations)
    photo_a = cases_dir / "bad_resp.jpg"
    photo_a.write_bytes(_make_photo_bytes(".jpg", (10, 80, 140)))
    bad_vis_client = MagicMock()
    bad_vis_client.models.generate_content.return_value = SimpleNamespace(parsed=None, text="{invalid json")
    vis_bad = vision_service.analyze_image(
        photo_a,
        vehicle_label="vehicle_a",
        image_id="v_bad",
        client=bad_vis_client,
        cache_only=False,
    )
    assert vis_bad.extraction_status == "FAILED"
    assert vis_bad.observations == []
    assert "Invalid structured response" in vis_bad.notes[0]

    # 4. Unsupported image format (.bmp / .txt)
    unsupported = cases_dir / "diagram.bmp"
    unsupported.write_bytes(b"BM\x00\x00not_supported")
    vis_unsupported = vision_service.analyze_image(
        unsupported,
        vehicle_label="vehicle_a",
        image_id="v_bmp",
        cache_only=False,
    )
    assert vis_unsupported.extraction_status == "FAILED"
    assert vis_unsupported.observations == []
    assert "Unsupported image format '.bmp'" in vis_unsupported.notes[0]


def test_user_supplied_case_with_two_photos_runs_live_via_api_and_never_exposes_key(
    isolated_execution_env: tuple[TestClient, RunStore, Path, Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client, _store, _cases_dir, _runs_dir, _cache_dir = isolated_execution_env
    secret_key = "AQ.SecretBackendOnlyKey987654"
    monkeypatch.setenv("DEMO_MODE", "true")
    monkeypatch.setenv("GEMINI_API_KEY", secret_key)

    jpeg_bytes = _make_photo_bytes(".jpg", (200, 70, 40))
    png_bytes = _make_photo_bytes(".png", (40, 180, 120))

    create_res = client.post(
        "/api/demo-cases",
        data={
            "case_title": "Two Photo Live Intake",
            "road_condition": "wet",
            "fir_text": (
                "Driver A stated 25 km/h before braking, braked 15 m before impact, "
                "front bumper hit rear bumper. Driver B felt impact on rear bumper."
            ),
            "skid_length_m": "18.0",
            "skid_owner": "VEHICLE_A",
        },
        files={
            "photo_vehicle_a": ("vehicle_a.jpg", jpeg_bytes, "image/jpeg"),
            "photo_vehicle_b": ("vehicle_b.png", png_bytes, "image/png"),
        },
    )
    assert create_res.status_code == 201
    case_id = create_res.json()["case_id"]
    assert case_id.startswith("CASE_U")

    def _mock_doc_client(_api_key: str) -> MagicMock:
        c = MagicMock()
        c.models.generate_content.return_value = SimpleNamespace(
            parsed=_live_fir_payload(), text=None
        )
        return c

    vis_counter = 0

    def _mock_vis_client(_api_key: str) -> MagicMock:
        c = MagicMock()

        def _gen(**_kw: object) -> SimpleNamespace:
            nonlocal vis_counter
            vis_counter += 1
            zone = "front_bumper" if vis_counter == 1 else "rear_bumper"
            return SimpleNamespace(
                parsed=VisionExtractionPayload(
                    damage_zone=zone,  # type: ignore[arg-type]
                    additional_zones=[],
                    severity="moderate",
                    description=f"Observed damage on {zone}.",
                    model_confidence=0.9,
                ),
                text=None,
            )

        c.models.generate_content.side_effect = _gen
        return c

    monkeypatch.setattr(document_service, "_build_client", _mock_doc_client)
    monkeypatch.setattr(vision_service, "_build_client", _mock_vis_client)

    start_res = client.post(f"/api/runs/{case_id}/start")
    assert start_res.status_code == 200
    assert start_res.json()["execution_mode"] == "live"

    run_body = None
    for _ in range(40):
        poll = client.get(f"/api/runs/{case_id}")
        if poll.status_code == 200 and poll.json()["status"] != "RUNNING":
            run_body = poll.json()
            break
        time.sleep(0.05)

    assert run_body is not None
    assert run_body["status"] == "COMPLETED"
    assert run_body["execution_mode"] == "live"
    assert len(run_body["observations"]) == 2
    assert {o["vehicle_label"] for o in run_body["observations"]} == {"vehicle_a", "vehicle_b"}
    assert all(o["status_label"] == "OBSERVED" and o["verification_status"] == "UNVERIFIED" for o in run_body["observations"])
    assert run_body["physics"]["status"] == "COMPLETED"
    assert secret_key not in str(run_body)
