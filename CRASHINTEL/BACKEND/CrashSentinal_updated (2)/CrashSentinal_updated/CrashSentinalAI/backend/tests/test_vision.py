import hashlib
import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

import cv2
import numpy as np
import pytest
from pydantic import ValidationError

from app.schemas.vision import (
    VisionExtractionPayload,
    VisionObservation,
    VisionResult,
)
from app.services.vision_service import (
    DEFAULT_DERIVED_DIR,
    PROMPT_VERSION,
    VISION_SYSTEM_PROMPT,
    analyze_image,
    damage_match,
)
from scripts import run_vision_samples


def _make_non_blank_image(width: int = 320, height: int = 240) -> np.ndarray:
    """Create a synthetic BGR image with clear structure (not blank)."""
    img = np.zeros((height, width, 3), dtype=np.uint8)
    # Gradient + rectangle so std is well above blank threshold
    img[:, :, 0] = np.linspace(20, 220, width, dtype=np.uint8)
    img[:, :, 1] = np.linspace(30, 180, height, dtype=np.uint8)[:, None]
    cv2.rectangle(img, (40, 40), (width - 40, height - 40), (255, 255, 255), thickness=-1)
    cv2.line(img, (0, 0), (width - 1, height - 1), (0, 0, 255), thickness=4)
    return img


def _write_encoded_image(path: Path, ext: str, width: int = 320, height: int = 240) -> bytes:
    img = _make_non_blank_image(width=width, height=height)
    ok, buf = cv2.imencode(ext, img)
    assert ok
    raw = buf.tobytes()
    path.write_bytes(raw)
    return raw


def _mock_client_returning(payload: object, raw_text: str | None = None) -> MagicMock:
    client = MagicMock()
    text_val = raw_text
    if text_val is None and hasattr(payload, "model_dump_json"):
        text_val = payload.model_dump_json()
    client.models.generate_content.return_value = SimpleNamespace(
        parsed=payload,
        text=text_val,
    )
    return client


def test_schema_validators_normalize_additional_zones_and_none_visible() -> None:
    obs = VisionObservation(
        damage_zone="front_bumper",
        additional_zones=["front_bumper", "unclear", "right_front", "right_front", "left_front"],
        severity="moderate",
        description="Front bumper is dented with scraping on the right front fender.",
        model_confidence=0.82,
        image_id="img-1",
        vehicle_label="vehicle_a",
    )
    assert obs.additional_zones == ["right_front", "left_front"]
    assert obs.status_label == "OBSERVED"
    assert obs.verification_status == "UNVERIFIED"

    undamaged = VisionObservation(
        damage_zone="none_visible",
        additional_zones=["unclear"],
        severity="severe",  # must be forced to "none"
        description="No visible exterior damage observed.",
        model_confidence=None,
        image_id="img-2",
        vehicle_label="scene",
    )
    assert undamaged.severity == "none"
    assert undamaged.additional_zones == []

    with pytest.raises(ValidationError):
        VisionObservation(
            damage_zone="front_bumper",
            severity="minor",
            description="Dent.",
            status_label="VERIFIED",  # type: ignore[arg-type]
            image_id="img-3",
            vehicle_label="vehicle_a",
        )

    with pytest.raises(ValidationError):
        VisionObservation(
            damage_zone="front_bumper",
            severity="minor",
            description="Dent.",
            verification_status="VERIFIED",  # type: ignore[arg-type]
            image_id="img-4",
            vehicle_label="vehicle_a",
        )


def test_vehicle_label_and_image_id_come_from_upload_never_model(tmp_path: Path) -> None:
    img_path = tmp_path / "car.jpg"
    _write_encoded_image(img_path, ".jpg")

    # Model returns conflicting vehicle_label and image_id in parsed object and JSON.
    spoofed_parsed = SimpleNamespace(
        damage_zone="left_door",
        additional_zones=["left_front", "unclear", "left_door"],
        severity="moderate",
        description="Creased left door panel.",
        model_confidence=0.75,
        notes=[],
        vehicle_label="vehicle_b",
        image_id="model-spoofed-id",
        status_label="CONFIRMED",
        verification_status="VERIFIED",
    )
    client = _mock_client_returning(spoofed_parsed, raw_text=None)

    result = analyze_image(
        img_path,
        vehicle_label="vehicle_a",
        image_id="upload-42",
        client=client,
        cache_dir=tmp_path / "cache",
        derived_dir=tmp_path / "derived",
    )

    assert result.extraction_status == "COMPLETED"
    assert len(result.observations) == 1
    obs = result.observations[0]
    assert obs.vehicle_label == "vehicle_a"
    assert obs.image_id == "upload-42"
    assert obs.status_label == "OBSERVED"
    assert obs.verification_status == "UNVERIFIED"
    assert obs.additional_zones == ["left_front"]


def test_none_visible_forces_severity_none(tmp_path: Path) -> None:
    img_path = tmp_path / "clean.jpg"
    _write_encoded_image(img_path, ".jpg")

    raw_json = (
        '{"damage_zone": "none_visible", "additional_zones": ["unclear"], '
        '"severity": "minor", "description": "No visible damage on vehicle.", '
        '"model_confidence": 0.91, "notes": []}'
    )
    client = _mock_client_returning(payload=None, raw_text=raw_json)

    result = analyze_image(
        img_path,
        vehicle_label="vehicle_b",
        image_id="clean-1",
        client=client,
        cache_dir=tmp_path / "cache",
        derived_dir=tmp_path / "derived",
    )

    assert result.extraction_status == "COMPLETED"
    assert result.observations[0].damage_zone == "none_visible"
    assert result.observations[0].severity == "none"
    assert result.observations[0].additional_zones == []
    assert result.observations[0].vehicle_label == "vehicle_b"


def test_cache_hit_and_cache_key_format(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("GEMINI_MODEL", "gemini-2.5-flash")
    img_path = tmp_path / "sample.jpg"
    raw_bytes = _write_encoded_image(img_path, ".jpg")
    cache_dir = tmp_path / "cache"
    derived_dir = tmp_path / "derived"

    payload = VisionExtractionPayload(
        damage_zone="rear_bumper",
        additional_zones=["left_rear"],
        severity="minor",
        description="Scuff marks on rear bumper.",
        model_confidence=0.8,
    )
    client = _mock_client_returning(payload)

    first = analyze_image(
        img_path,
        vehicle_label="vehicle_a",
        image_id="img-1",
        client=client,
        cache_dir=cache_dir,
        derived_dir=derived_dir,
    )
    second = analyze_image(
        img_path,
        vehicle_label="vehicle_b",
        image_id="img-2",
        client=client,
        cache_dir=cache_dir,
        derived_dir=derived_dir,
    )

    expected_key = hashlib.sha256(
        raw_bytes + f"{PROMPT_VERSION}gemini-2.5-flash".encode("utf-8")
    ).hexdigest()
    assert (cache_dir / f"{expected_key}.json").exists()
    assert first.cached is False
    assert second.cached is True
    assert second.observations[0].vehicle_label == "vehicle_b"
    assert second.observations[0].image_id == "img-2"
    assert client.models.generate_content.call_count == 1


def test_cache_only_miss_and_hit(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    img_path = tmp_path / "car.jpg"
    _write_encoded_image(img_path, ".jpg")
    cache_dir = tmp_path / "cache"
    derived_dir = tmp_path / "derived"

    monkeypatch.setenv("CACHE_ONLY", "true")
    no_call_client = MagicMock()
    missed = analyze_image(
        img_path,
        vehicle_label="vehicle_a",
        image_id="miss-1",
        client=no_call_client,
        cache_dir=cache_dir,
        derived_dir=derived_dir,
    )
    assert missed.extraction_status == "FAILED"
    assert missed.observations == []
    assert missed.cached is False
    no_call_client.models.generate_content.assert_not_called()
    assert list(cache_dir.glob("*.json")) == []

    # Seed cache with CACHE_ONLY disabled, then replay with CACHE_ONLY enabled.
    monkeypatch.setenv("CACHE_ONLY", "false")
    seed_client = _mock_client_returning(
        VisionExtractionPayload(
            damage_zone="front_bumper",
            additional_zones=[],
            severity="severe",
            description="Crushed front bumper.",
        )
    )
    seeded = analyze_image(
        img_path,
        vehicle_label="vehicle_a",
        image_id="seed-1",
        client=seed_client,
        cache_dir=cache_dir,
        derived_dir=derived_dir,
    )
    assert seeded.extraction_status == "COMPLETED"
    assert seeded.cached is False

    monkeypatch.setenv("CACHE_ONLY", "true")
    cached = analyze_image(
        img_path,
        vehicle_label="scene",
        image_id="replay-1",
        client=no_call_client,
        cache_dir=cache_dir,
        derived_dir=derived_dir,
    )
    assert cached.extraction_status == "COMPLETED"
    assert cached.cached is True
    assert cached.observations[0].vehicle_label == "scene"
    assert cached.observations[0].image_id == "replay-1"
    no_call_client.models.generate_content.assert_not_called()


def test_corrupted_image_returns_failed_without_caching(tmp_path: Path) -> None:
    corrupt_path = tmp_path / "corrupt.jpg"
    corrupt_path.write_bytes(b"\xff\xd8\xff\xe0not-a-valid-jpeg-stream-at-all")
    cache_dir = tmp_path / "cache"
    derived_dir = tmp_path / "derived"
    client = MagicMock()

    result = analyze_image(
        corrupt_path,
        vehicle_label="vehicle_a",
        image_id="bad-1",
        client=client,
        cache_dir=cache_dir,
        derived_dir=derived_dir,
    )

    assert isinstance(result, VisionResult)
    assert result.extraction_status == "FAILED"
    assert result.observations == []
    assert result.cached is False
    client.models.generate_content.assert_not_called()
    assert list(cache_dir.glob("*.json")) == []


def test_too_small_and_blank_images_return_failed(tmp_path: Path) -> None:
    small_path = tmp_path / "small.jpg"
    _write_encoded_image(small_path, ".jpg", width=199, height=250)

    blank_path = tmp_path / "blank.png"
    blank_img = np.full((250, 250, 3), 255, dtype=np.uint8)
    ok, buf = cv2.imencode(".png", blank_img)
    assert ok
    blank_path.write_bytes(buf.tobytes())

    client = MagicMock()
    cache_dir = tmp_path / "cache"
    derived_dir = tmp_path / "derived"

    small_res = analyze_image(
        small_path,
        vehicle_label="vehicle_a",
        image_id="small-1",
        client=client,
        cache_dir=cache_dir,
        derived_dir=derived_dir,
    )
    blank_res = analyze_image(
        blank_path,
        vehicle_label="vehicle_a",
        image_id="blank-1",
        client=client,
        cache_dir=cache_dir,
        derived_dir=derived_dir,
    )

    assert small_res.extraction_status == "FAILED"
    assert blank_res.extraction_status == "FAILED"
    client.models.generate_content.assert_not_called()


def test_jfif_with_jpeg_content_is_accepted_and_sends_jpeg_bytes(tmp_path: Path) -> None:
    jfif_path = tmp_path / "crash_photo.jfif"
    _write_encoded_image(jfif_path, ".jpg", width=400, height=300)

    client = _mock_client_returning(
        VisionExtractionPayload(
            damage_zone="right_front",
            additional_zones=["front_bumper"],
            severity="moderate",
            description="Dented right front fender and bumper corner.",
            model_confidence=0.88,
        )
    )

    result = analyze_image(
        jfif_path,
        vehicle_label="vehicle_a",
        image_id="jfif-1",
        client=client,
        cache_dir=tmp_path / "cache",
        derived_dir=tmp_path / "derived",
    )

    assert result.extraction_status == "COMPLETED"
    assert result.observations[0].damage_zone == "right_front"

    call_kwargs = client.models.generate_content.call_args.kwargs
    assert call_kwargs["config"].http_options.timeout == 30_000
    assert "driver's seat" in VISION_SYSTEM_PROMPT
    contents = call_kwargs["contents"]
    assert len(contents) == 2
    image_part = contents[1]
    assert image_part.inline_data.mime_type == "image/jpeg"
    assert image_part.inline_data.data.startswith(b"\xff\xd8\xff")


def test_original_hash_unchanged_and_derived_copy_exists_and_resized(tmp_path: Path) -> None:
    orig_path = tmp_path / "large_original.png"
    raw_bytes = _write_encoded_image(orig_path, ".png", width=1600, height=1200)
    hash_before = hashlib.sha256(raw_bytes).hexdigest()

    client = _mock_client_returning(
        VisionExtractionPayload(
            damage_zone="front_bumper",
            additional_zones=[],
            severity="severe",
            description="Severe front bumper deformation.",
        )
    )

    image_id = f"test-derived-{hash_before[:8]}"
    expected_derived = DEFAULT_DERIVED_DIR / f"{image_id}_{hash_before[:12]}.jpg"
    try:
        result = analyze_image(
            orig_path,
            vehicle_label="vehicle_a",
            image_id=image_id,
            client=client,
            cache_dir=tmp_path / "cache",
        )

        assert result.extraction_status == "COMPLETED"
        hash_after = hashlib.sha256(orig_path.read_bytes()).hexdigest()
        assert hash_after == hash_before

        assert expected_derived.is_file()
        derived_img = cv2.imread(str(expected_derived))
        assert derived_img is not None
        h, w = derived_img.shape[:2]
        assert max(h, w) == 1024
        assert w == 1024 and h == 768
    finally:
        if expected_derived.exists():
            expected_derived.unlink()


def test_api_retry_and_failure_never_raises_or_caches_failed(tmp_path: Path) -> None:
    img_path = tmp_path / "retry.jpg"
    _write_encoded_image(img_path, ".jpg")
    cache_dir = tmp_path / "cache"
    derived_dir = tmp_path / "derived"

    payload = VisionExtractionPayload(
        damage_zone="left_rear",
        additional_zones=[],
        severity="minor",
        description="Scratch on left rear panel.",
    )
    retry_client = MagicMock()
    retry_client.models.generate_content.side_effect = [
        TimeoutError("transient timeout"),
        SimpleNamespace(parsed=payload, text=payload.model_dump_json()),
    ]
    ok_res = analyze_image(
        img_path,
        vehicle_label="vehicle_a",
        image_id="retry-ok",
        client=retry_client,
        cache_dir=cache_dir,
        derived_dir=derived_dir,
    )
    assert ok_res.extraction_status == "COMPLETED"
    assert retry_client.models.generate_content.call_count == 2

    # Failure after retry must return FAILED without raising and without caching.
    fail_cache_dir = tmp_path / "fail_cache"
    fail_client = MagicMock()
    fail_client.models.generate_content.side_effect = TimeoutError("persistent timeout")
    fail_res = analyze_image(
        img_path,
        vehicle_label="vehicle_a",
        image_id="retry-fail",
        client=fail_client,
        cache_dir=fail_cache_dir,
        derived_dir=derived_dir,
    )
    assert fail_res.extraction_status == "FAILED"
    assert fail_res.observations == []
    assert fail_res.cached is False
    assert fail_client.models.generate_content.call_count == 2
    assert list(fail_cache_dir.glob("*.json")) == []


def test_damage_match_all_branches() -> None:
    # Same concrete zone -> FULL
    for zone in (
        "front_bumper",
        "rear_bumper",
        "left_front",
        "right_front",
        "left_door",
        "right_door",
        "left_rear",
        "right_rear",
        "roof",
    ):
        assert damage_match(zone, zone) == "FULL"  # type: ignore[arg-type]

    # fir_zone None or "unclear", or vision_zone "unclear" -> PARTIAL
    assert damage_match(None, "front_bumper") == "PARTIAL"
    assert damage_match(None, "none_visible") == "PARTIAL"
    assert damage_match(None, "unclear") == "PARTIAL"
    assert damage_match("unclear", "front_bumper") == "PARTIAL"
    assert damage_match("unclear", "none_visible") == "PARTIAL"
    assert damage_match("unclear", "unclear") == "PARTIAL"
    assert damage_match("front_bumper", "unclear") == "PARTIAL"

    # vision_zone "none_visible" with a stated fir_zone -> MISMATCH
    assert damage_match("front_bumper", "none_visible") == "MISMATCH"
    assert damage_match("roof", "none_visible") == "MISMATCH"

    # Adjacent zones -> PARTIAL
    adjacent_pairs = [
        ("front_bumper", "left_front"),
        ("front_bumper", "right_front"),
        ("rear_bumper", "left_rear"),
        ("rear_bumper", "right_rear"),
        ("left_front", "front_bumper"),
        ("left_front", "left_door"),
        ("left_door", "left_front"),
        ("left_door", "left_rear"),
        ("left_rear", "left_door"),
        ("left_rear", "rear_bumper"),
        ("right_front", "front_bumper"),
        ("right_front", "right_door"),
        ("right_door", "right_front"),
        ("right_door", "right_rear"),
        ("right_rear", "right_door"),
        ("right_rear", "rear_bumper"),
    ]
    for fir_z, vis_z in adjacent_pairs:
        assert damage_match(fir_z, vis_z) == "PARTIAL"  # type: ignore[arg-type]

    # Non-adjacent -> MISMATCH
    assert damage_match("front_bumper", "rear_bumper") == "MISMATCH"
    assert damage_match("left_front", "right_front") == "MISMATCH"
    assert damage_match("left_door", "right_door") == "MISMATCH"
    assert damage_match("roof", "front_bumper") == "MISMATCH"
    assert damage_match("front_bumper", "roof") == "MISMATCH"


def test_prompt_version_v2_and_orientation_guidance() -> None:
    assert PROMPT_VERSION == "v5"
    assert "First decide which way the vehicle's front points in the image." in VISION_SYSTEM_PROMPT
    assert (
        "Left and right belong to the vehicle as seen from the driver's seat, not to the image."
        in VISION_SYSTEM_PROMPT
    )
    assert (
        "If the vehicle is upside down or its orientation is unclear, do not use left/right zones; use roof or unclear."
        in VISION_SYSTEM_PROMPT
    )


def test_primary_in_expected_metric_and_script_table(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    assert run_vision_samples.is_primary_in_expected("front_bumper", "front_bumper", ["right_front"]) is True
    assert run_vision_samples.is_primary_in_expected("right_front", "front_bumper", ["right_front"]) is True
    assert run_vision_samples.is_primary_in_expected("left_door", "front_bumper", ["right_front"]) is False
    assert run_vision_samples.is_primary_in_expected("FAILED", "front_bumper", ["right_front"]) is False

    samples_dir = tmp_path / "vision_samples"
    samples_dir.mkdir()
    img_a = samples_dir / "a.jpg"
    img_b = samples_dir / "b.jpg"
    img_c = samples_dir / "c.jpg"
    _write_encoded_image(img_a, ".jpg")
    _write_encoded_image(img_b, ".jpg")
    _write_encoded_image(img_c, ".jpg")

    labels_file = samples_dir / "labels.json"
    labels_file.write_text(
        json.dumps(
            {
                "a.jpg": {"zone": "front_bumper", "additional_zones": ["right_front"], "severity": "severe"},
                "b.jpg": {"zone": "front_bumper", "additional_zones": ["right_front"], "severity": "moderate"},
                "c.jpg": {"zone": "rear_bumper", "additional_zones": ["left_rear"], "severity": "minor"},
            }
        ),
        encoding="utf-8",
    )

    responses = {
        "a.jpg": VisionResult(
            observations=[
                VisionObservation(
                    damage_zone="front_bumper",
                    additional_zones=[],
                    severity="severe",
                    description="Front bumper crushed.",
                    image_id="a",
                    vehicle_label="vehicle_a",
                )
            ],
            extraction_status="COMPLETED",
        ),
        "b.jpg": VisionResult(
            observations=[
                VisionObservation(
                    damage_zone="right_front",  # In expected additional_zones -> PRIMARY IN EXPECTED HIT
                    additional_zones=["front_bumper"],
                    severity="moderate",
                    description="Right front fender dented.",
                    image_id="b",
                    vehicle_label="vehicle_a",
                )
            ],
            extraction_status="COMPLETED",
        ),
        "c.jpg": VisionResult(
            observations=[
                VisionObservation(
                    damage_zone="left_door",  # Not in expected primary or additional -> MISS
                    additional_zones=[],
                    severity="minor",
                    description="Left door scraped.",
                    image_id="c",
                    vehicle_label="vehicle_a",
                )
            ],
            extraction_status="COMPLETED",
        ),
    }

    def _fake_analyze(path: Path, **_kwargs: object) -> VisionResult:
        return responses[path.name]

    monkeypatch.setattr(run_vision_samples, "analyze_image", _fake_analyze)
    exit_code = run_vision_samples.run_samples(samples_dir=samples_dir, labels_file=labels_file)
    out = capsys.readouterr().out

    assert exit_code == 0
    assert "PRIMARY IN EXPECTED" in out
    assert "Total count: 3" in out
    assert "Still FAILED count: 0" in out
    assert "Primary-zone accuracy: 1/3 (33.3%)" in out
    assert "Any-zone accuracy: 2/3 (66.7%)" in out
    assert "Primary-in-expected accuracy: 2/3 (66.7%)" in out


def test_script_retries_failed_image_once_and_reports_still_failed_count(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    samples_dir = tmp_path / "vision_samples"
    samples_dir.mkdir()
    _write_encoded_image(samples_dir / "recovers.jpg", ".jpg")
    _write_encoded_image(samples_dir / "still_fails.jpg", ".jpg")

    labels_file = samples_dir / "labels.json"
    labels_file.write_text(
        json.dumps(
            {
                "recovers.jpg": {"zone": "front_bumper", "additional_zones": [], "severity": "minor"},
                "still_fails.jpg": {"zone": "rear_bumper", "additional_zones": [], "severity": "moderate"},
            }
        ),
        encoding="utf-8",
    )

    calls: dict[str, int] = {"recovers.jpg": 0, "still_fails.jpg": 0}
    failed_res = VisionResult(observations=[], extraction_status="FAILED", notes=["transient error"])
    recovered_res = VisionResult(
        observations=[
            VisionObservation(
                damage_zone="front_bumper",
                additional_zones=[],
                severity="minor",
                description="Minor scuff on front bumper.",
                image_id="recovers",
                vehicle_label="vehicle_a",
            )
        ],
        extraction_status="COMPLETED",
    )

    def _fake_analyze(path: Path, **_kwargs: object) -> VisionResult:
        calls[path.name] += 1
        if path.name == "recovers.jpg" and calls[path.name] == 2:
            return recovered_res
        return failed_res

    monkeypatch.setattr(run_vision_samples, "analyze_image", _fake_analyze)
    exit_code = run_vision_samples.run_samples(samples_dir=samples_dir, labels_file=labels_file)
    out = capsys.readouterr().out

    assert exit_code == 0
    assert calls["recovers.jpg"] == 2
    assert calls["still_fails.jpg"] == 2
    assert "Total count: 2" in out
    assert "Still FAILED count: 1" in out
    assert "Primary-zone accuracy: 1/2 (50.0%)" in out
    assert "Primary-in-expected accuracy: 1/2 (50.0%)" in out


def test_view_zone_conflict_downgrades_to_unclear_and_synthesizes_components(tmp_path: Path) -> None:
    img_path = tmp_path / "front_view.jpg"
    _write_encoded_image(img_path, ".jpg", width=400, height=300)

    payload = VisionExtractionPayload(
        damage_zone="rear_bumper",  # Impossible from strict 'front' view
        additional_zones=["front_bumper", "left_rear"],
        severity="moderate",
        description="Front view photo with mismatched rear zone label.",
        vehicle_view="front",
        observed_vehicle_type="suv",
        observed_make_model="Toyota Fortuner",
        observed_color="white",
        damaged_components=["front_bumper", "headlight"],
        damage_types=["crumple_deformation", "broken_light"],
        has_light_damage=True,
        model_confidence=0.82,
    )
    client = _mock_client_returning(payload)
    res = analyze_image(
        img_path,
        vehicle_label="vehicle_a",
        image_id="conflict-view-1",
        client=client,
        cache_dir=tmp_path / "cache",
        derived_dir=tmp_path / "derived",
    )
    assert res.extraction_status == "COMPLETED"
    obs = res.observations[0]
    assert obs.damage_zone == "unclear"
    assert obs.additional_zones == ["front_bumper"]
    assert any("View-zone conflict" in note for note in obs.evidence_limitations)
    assert obs.observed_vehicle_type == "suv"
    assert len(obs.component_damages) >= 1
    assert obs.component_damages[0].component == "front_bumper"


def test_blurry_uniform_gradient_records_visibility_limitation(tmp_path: Path) -> None:
    # Smooth gradient has near-zero Laplacian variance -> triggers low sharpness note
    smooth = np.zeros((240, 320, 3), dtype=np.uint8)
    smooth[:, :, 0] = np.linspace(40, 200, 320, dtype=np.uint8)
    smooth_path = tmp_path / "blurry.jpg"
    ok, buf = cv2.imencode(".jpg", smooth)
    assert ok
    smooth_path.write_bytes(buf.tobytes())

    client = _mock_client_returning(
        VisionExtractionPayload(
            damage_zone="front_bumper",
            additional_zones=[],
            severity="minor",
            description="Blurry front bumper scuff.",
            vehicle_view="front",
        )
    )
    res = analyze_image(
        smooth_path,
        vehicle_label="vehicle_b",
        image_id="blur-1",
        client=client,
        cache_dir=tmp_path / "cache",
        derived_dir=tmp_path / "derived",
    )
    assert res.extraction_status == "COMPLETED"
    obs = res.observations[0]
    assert obs.image_quality == "BLURRY"
    assert obs.blur_score is not None and obs.blur_score < 28.0
    assert any("sharpness" in n.lower() for n in obs.visibility_limitations)

