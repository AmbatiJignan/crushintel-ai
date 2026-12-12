import json
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from app.config import BACKEND_DIR
from app.schemas.vision import VehicleLabel, VisionResult
from app.services.vision_service import analyze_image

SAMPLES_DIR = BACKEND_DIR / "data" / "vision_samples"
LABELS_FILE = SAMPLES_DIR / "labels.json"
IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".jfif", ".png", ".bmp", ".webp", ".tif", ".tiff"}
SEVERITY_ORDER: dict[str, int] = {
    "none": 0,
    "minor": 1,
    "moderate": 2,
    "severe": 3,
}


def is_uncropped_path(rel_path: Path) -> bool:
    """Return True if any path segment is 'uncropped'."""
    return "uncropped" in rel_path.parts


def is_severity_near_hit(expected: str, got: str) -> bool:
    """Match within one severity level on none < minor < moderate < severe; unclear matches only unclear."""
    if expected == "unclear" or got == "unclear":
        return expected == "unclear" and got == "unclear"
    if expected not in SEVERITY_ORDER or got not in SEVERITY_ORDER:
        return False
    return abs(SEVERITY_ORDER[expected] - SEVERITY_ORDER[got]) <= 1


def is_primary_in_expected(
    got_zone: str,
    expected_zone: str,
    expected_additional: Sequence[str],
) -> bool:
    """Return True if got_zone equals expected_zone or appears in expected_additional."""
    return got_zone == expected_zone or got_zone in expected_additional


def analyze_with_retry(
    image_path: Path,
    *,
    vehicle_label: VehicleLabel,
    image_id: str,
) -> VisionResult:
    """Run analyze_image and retry once automatically if the first attempt returns FAILED."""
    result = analyze_image(
        image_path,
        vehicle_label=vehicle_label,
        image_id=image_id,
    )
    if result.extraction_status == "FAILED":
        result = analyze_image(
            image_path,
            vehicle_label=vehicle_label,
            image_id=image_id,
        )
    return result


def _format_zones(zones: list[str]) -> str:
    return ",".join(zones) if zones else "-"


def _format_accuracy(hits: int, total: int) -> str:
    pct = (hits / total * 100.0) if total else 0.0
    return f"{hits}/{total} ({pct:.1f}%)"


def _print_table(headers: list[str], rows: list[list[str]]) -> None:
    widths = [len(h) for h in headers]
    for row in rows:
        for idx, cell in enumerate(row):
            widths[idx] = max(widths[idx], len(cell))

    def _fmt_row(values: list[str]) -> str:
        return " | ".join(val.ljust(widths[idx]) for idx, val in enumerate(values))

    separator = "-+-".join("-" * w for w in widths)
    print(_fmt_row(headers))
    print(separator)
    for row in rows:
        print(_fmt_row(row))


def run_samples(
    samples_dir: Path = SAMPLES_DIR,
    labels_file: Path = LABELS_FILE,
) -> int:
    """Evaluate vision_service.analyze_image against labeled samples in data/vision_samples."""
    if not labels_file.is_file():
        print(f"ERROR: Labels file not found: {labels_file}")
        return 1

    raw_labels: dict[str, dict[str, Any]] = json.loads(
        labels_file.read_text(encoding="utf-8")
    )

    active_labels: dict[str, dict[str, Any]] = {}
    for rel_key, spec in raw_labels.items():
        rel_path = Path(rel_key)
        if is_uncropped_path(rel_path):
            continue
        active_labels[rel_path.as_posix()] = spec

    # Warn about image files present in the samples folder without a label.
    if samples_dir.is_dir():
        for candidate in sorted(samples_dir.rglob("*")):
            if not candidate.is_file():
                continue
            rel = candidate.relative_to(samples_dir)
            if is_uncropped_path(rel):
                continue
            if candidate.suffix.lower() not in IMAGE_EXTENSIONS:
                continue
            rel_posix = rel.as_posix()
            if rel_posix not in active_labels:
                print(f"WARNING: Unlabeled image in folder (no entry in labels.json): {rel_posix}")

    headers = [
        "file",
        "expected zone",
        "got zone",
        "expected additional zones",
        "got additional zones",
        "expected severity",
        "got severity",
        "PRIMARY HIT/MISS",
        "ANY-ZONE HIT/MISS",
        "PRIMARY IN EXPECTED",
        "SEVERITY EXACT HIT/MISS",
        "SEVERITY NEAR HIT/MISS",
    ]
    rows: list[list[str]] = []

    total = 0
    failed_count = 0
    primary_hits = 0
    any_zone_hits = 0
    primary_in_expected_hits = 0
    severity_exact_hits = 0
    severity_near_hits = 0

    for rel_posix, expected in active_labels.items():
        image_path = samples_dir / rel_posix
        if not image_path.is_file():
            print(f"WARNING: Listed file in labels.json does not exist: {rel_posix}")
            continue

        expected_zone = str(expected.get("zone", ""))
        expected_additional = [str(z) for z in expected.get("additional_zones", [])]
        expected_severity = str(expected.get("severity", ""))

        result = analyze_with_retry(
            image_path,
            vehicle_label="vehicle_a",
            image_id=Path(rel_posix).stem,
        )

        total += 1
        if result.extraction_status == "COMPLETED" and result.observations:
            obs = result.observations[0]
            got_zone = obs.damage_zone
            got_additional = list(obs.additional_zones)
            got_severity = obs.severity
            got_zones = [got_zone, *got_additional]

            primary_ok = got_zone == expected_zone
            any_zone_ok = expected_zone in got_zones
            primary_in_expected_ok = is_primary_in_expected(
                got_zone,
                expected_zone,
                expected_additional,
            )
            sev_exact_ok = got_severity == expected_severity
            sev_near_ok = is_severity_near_hit(expected_severity, got_severity)
        else:
            note = result.notes[0] if result.notes else "FAILED"
            got_zone = "FAILED"
            got_additional = []
            got_severity = "FAILED"
            primary_ok = False
            any_zone_ok = False
            primary_in_expected_ok = False
            sev_exact_ok = False
            sev_near_ok = False
            failed_count += 1
            print(f"WARNING: Analysis failed for {rel_posix}: {note}")

        if primary_ok:
            primary_hits += 1
        if any_zone_ok:
            any_zone_hits += 1
        if primary_in_expected_ok:
            primary_in_expected_hits += 1
        if sev_exact_ok:
            severity_exact_hits += 1
        if sev_near_ok:
            severity_near_hits += 1

        rows.append(
            [
                rel_posix,
                expected_zone,
                got_zone,
                _format_zones(expected_additional),
                _format_zones(got_additional),
                expected_severity,
                got_severity,
                "HIT" if primary_ok else "MISS",
                "HIT" if any_zone_ok else "MISS",
                "HIT" if primary_in_expected_ok else "MISS",
                "HIT" if sev_exact_ok else "MISS",
                "HIT" if sev_near_ok else "MISS",
            ]
        )

    if rows:
        print()
        _print_table(headers, rows)

    print()
    print(f"Total count: {total}")
    print(f"Still FAILED count: {failed_count}")
    print(f"Primary-zone accuracy: {_format_accuracy(primary_hits, total)}")
    print(f"Any-zone accuracy: {_format_accuracy(any_zone_hits, total)}")
    print(
        f"Primary-in-expected accuracy: "
        f"{_format_accuracy(primary_in_expected_hits, total)}"
    )
    print(f"Severity exact accuracy: {_format_accuracy(severity_exact_hits, total)}")
    print(f"Severity near accuracy: {_format_accuracy(severity_near_hits, total)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(run_samples())
