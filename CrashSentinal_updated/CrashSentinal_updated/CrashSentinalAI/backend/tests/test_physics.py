import io
import math

import pytest
from pydantic import ValidationError
from pypdf import PdfReader

from app.agents import critic, tools
from app.agents.state import AgentRun, AgentState, Finding
from app.schemas.documents import DocumentResult, PersonStatement
from app.services import report_service
from app.services.forensic_solver import (
    PHYSICS_FORMULA,
    MeasurementMetadata,
    SpeedRangeKmh,
    braking_distance,
    compare_claim,
    skid_to_speed,
)


def test_skid_to_speed_18m_returns_three_rounded_speeds_and_metadata() -> None:
    result = skid_to_speed(distance_m=18.0, owner="vehicle_a")

    assert result.check_type == "SKID_TO_SPEED"
    assert result.status == "COMPLETED"
    assert result.reason is None
    assert result.vehicle_attributed == "vehicle_a"
    assert result.skid_distance_m == 18.0
    assert result.friction_range.low == 0.50
    assert result.friction_range.nominal == 0.70
    assert result.friction_range.high == 0.80
    assert result.speed_range_kmh is not None
    assert result.speed_range_kmh.low == 47.8
    assert result.speed_range_kmh.nominal == 56.6
    assert result.speed_range_kmh.high == 60.5
    assert result.speed_reference == "START_OF_MEASURED_SKID"
    assert result.status_label == "CALCULATED"
    assert result.assumptions == ["level road", "friction range supplied"]
    assert result.limitations == [
        "ABS may reduce visible marks",
        "not an impact-speed estimate",
    ]
    assert result.human_verification_required is True


def test_braking_distance_at_25_kmh() -> None:
    result = braking_distance(speed_kmh=25.0)

    expected_v_mps = 25.0 / 3.6
    expected_distance = (expected_v_mps ** 2) / (2.0 * 0.70 * 9.8)

    assert result.status == "SUPPORTING_UNVERIFIED"
    assert result.speed_kmh == 25.0
    assert result.mu == 0.70
    assert math.isclose(result.distance_m, expected_distance, rel_tol=1e-9)
    assert math.isclose(result.distance_m, 3.514964, rel_tol=1e-5)


def test_skid_to_speed_not_run_when_distance_missing() -> None:
    result = skid_to_speed(distance_m=None, owner="vehicle_a")

    assert result.status == "NOT_RUN"
    assert result.reason == "MISSING_MEASUREMENT"
    assert result.speed_range_kmh is None
    assert result.human_verification_required is True


@pytest.mark.parametrize("owner", [None, "", "   "])
def test_skid_to_speed_not_run_when_owner_missing_or_empty(owner: str | None) -> None:
    result = skid_to_speed(distance_m=18.0, owner=owner)

    assert result.status == "NOT_RUN"
    assert result.reason == "SKID_OWNER_UNCONFIRMED"
    assert result.speed_range_kmh is None
    assert result.human_verification_required is True


@pytest.mark.parametrize("bad_distance", [0.0, -5.0])
def test_skid_to_speed_rejects_non_positive_distance(bad_distance: float) -> None:
    with pytest.raises((ValidationError, ValueError)):
        skid_to_speed(distance_m=bad_distance, owner="vehicle_a")


def test_compare_claim_all_outcomes() -> None:
    speed_range = SpeedRangeKmh(low=47.8, nominal=56.6, high=60.5)

    assert compare_claim(40.0, speed_range) == "BELOW_RANGE"
    assert compare_claim(47.8, speed_range) == "WITHIN_RANGE"
    assert compare_claim(55.0, speed_range) == "WITHIN_RANGE"
    assert compare_claim(60.5, speed_range) == "WITHIN_RANGE"
    assert compare_claim(75.0, speed_range) == "ABOVE_RANGE"


def test_skid_to_speed_preserves_metadata_unit_conversion_and_assumed_vs_measured_friction() -> None:
    # Wet road assumption explicitly labeled ASSUMED
    wet = skid_to_speed(
        distance_m=59.0551,
        owner="VEHICLE_A",
        unit="ft",
        road_condition="wet",
        enforce_road_condition=True,
        measurement_metadata=MeasurementMetadata(
            measurement_id="skid_wet_01",
            unit="ft",
            measurement_source="police_sketch",
            measurement_method="steel_tape",
            verification_status="HUMAN_VERIFIED",
        ),
    )
    assert wet.status == "COMPLETED"
    assert wet.formula == PHYSICS_FORMULA
    assert wet.road_condition == "wet"
    assert wet.friction_source == "ASSUMED"
    assert wet.friction_is_assumed is True
    assert wet.friction_range is not None and wet.friction_range.nominal == 0.40
    assert math.isclose(wet.skid_distance_m or 0.0, 18.0, abs_tol=1e-3)
    assert wet.speed_range_kmh == SpeedRangeKmh(low=37.0, nominal=42.8, high=47.8)
    assert any("0.3048" in item for item in wet.unit_conversions)
    assert wet.measurement_metadata is not None
    assert wet.measurement_metadata.measurement_id == "skid_wet_01"
    assert wet.measurement_metadata.measurement_method == "steel_tape"
    assert wet.measurement_metadata.verification_status == "HUMAN_VERIFIED"
    assert any("ASSUMED" in a and "wet" in a for a in wet.assumptions)

    # Measured friction distinguishes MEASURED from ASSUMED
    measured = skid_to_speed(
        distance_m=18.0,
        owner="VEHICLE_A",
        road_condition="icy",
        measured_friction={"low": 0.25, "nominal": 0.30, "high": 0.35},
        enforce_road_condition=True,
    )
    assert measured.status == "COMPLETED"
    assert measured.friction_source == "MEASURED"
    assert measured.friction_is_assumed is False
    assert measured.friction_range is not None and measured.friction_range.nominal == 0.30
    assert any("MEASURED friction" in a for a in measured.assumptions)


@pytest.mark.parametrize(
    "road_condition, expected_reason",
    [
        (None, "MISSING_ROAD_CONDITION"),
        ("", "MISSING_ROAD_CONDITION"),
        ("unknown", "MISSING_ROAD_CONDITION"),
        ("icy", "UNSUPPORTED_ROAD_CONDITION"),
        ("gravel", "UNSUPPORTED_ROAD_CONDITION"),
    ],
)
def test_unknown_or_unsupported_road_condition_returns_not_run_without_dry_fallback(
    road_condition: str | None,
    expected_reason: str,
) -> None:
    state = AgentState(
        case_id="PHYSICS_ROAD_BOUNDARY",
        case_input={
            "case_id": "PHYSICS_ROAD_BOUNDARY",
            "road_condition": road_condition,
            "measurements": {"skid_length_m": 18.0, "skid_owner": "VEHICLE_A"},
        },
    )
    res = tools.run_physics(state)
    assert res.ok is True
    assert res.outcome == "SKIPPED"
    physics = res.data["physics"]
    assert physics["status"] == "NOT_RUN"
    assert physics["reason"] == expected_reason
    assert physics["friction_range"] is None
    assert physics["friction_source"] == "UNAVAILABLE"
    assert physics["speed_range_kmh"] is None


@pytest.mark.parametrize(
    "measurements",
    [
        {"skid_length_m": -4.0, "skid_owner": "VEHICLE_A"},
        {"skid_length_m": 0.0, "skid_owner": "VEHICLE_A"},
        {"skid_length_m": float("nan"), "skid_owner": "VEHICLE_A"},
        {"skid_length_m": "not-a-number", "skid_owner": "VEHICLE_A"},
        {"skid_length_m": 18.0, "skid_owner": "VEHICLE_A", "unit": "parsecs"},
    ],
)
def test_run_physics_rejects_invalid_measurement_inputs(measurements: dict[str, object]) -> None:
    state = AgentState(
        case_id="PHYSICS_INVALID",
        case_input={
            "case_id": "PHYSICS_INVALID",
            "road_condition": "dry",
            "measurements": measurements,
        },
    )
    res = tools.run_physics(state)
    assert res.ok is False
    assert res.outcome == "FAILED"
    assert res.status_label == "FAILED"


@pytest.mark.parametrize(
    "speed_ref, quote_verified, skid_owner, expected_reason_prefix",
    [
        ("AT_IMPACT", True, "VEHICLE_A", "INCOMPATIBLE_SPEED_REFERENCE: AT_IMPACT"),
        ("UNSPECIFIED", True, "VEHICLE_A", "INCOMPATIBLE_SPEED_REFERENCE:"),
        ("BEFORE_BRAKING", False, "VEHICLE_A", "UNVERIFIED_QUOTE"),
        ("BEFORE_BRAKING", True, "VEHICLE_B", "VEHICLE_ATTRIBUTION_MISMATCH"),
    ],
)
def test_compare_claim_blocks_incompatible_unverified_and_mismatched_claims(
    speed_ref: str,
    quote_verified: bool,
    skid_owner: str,
    expected_reason_prefix: str,
) -> None:
    phys = skid_to_speed(
        distance_m=18.0,
        owner=skid_owner,
        road_condition="dry",
        enforce_road_condition=True,
    )
    state = AgentState(
        case_id="CMP_GATE",
        case_input={
            "case_id": "CMP_GATE",
            "road_condition": "dry",
            "measurements": {"skid_length_m": 18.0, "skid_owner": skid_owner},
        },
        facts=DocumentResult(
            statements=[
                PersonStatement(
                    party="DRIVER_A",
                    claimed_speed_kmh=25.0,
                    speed_unit_stated="kmh",
                    speed_reference=speed_ref,  # type: ignore[arg-type]
                    source_quote="I was driving at 25 km/h",
                    source_language="en",
                    quote_verified=quote_verified,
                )
            ],
            extraction_status="COMPLETED",
        ),
        physics=phys,
        action_outcomes={"run_extraction": "COMPLETED", "run_physics": "COMPLETED"},
    )
    cmp_res = tools.compare_claim(state)
    assert cmp_res.ok is True
    findings = cmp_res.data["findings"]
    assert len(findings) == 1
    assert findings[0]["kind"] == "UNKNOWN"
    assert findings[0]["verdict"] == "UNKNOWN"
    assert findings[0]["is_conflict"] is False
    assert findings[0]["reason"] == "NOT_COMPARABLE"
    assert expected_reason_prefix in findings[0]["summary"]

    # Critic also rejects a fabricated SPEED_CONFLICT for mismatched vehicle or AT_IMPACT
    bad_state = state.model_copy(
        update={
            "findings": [
                Finding(
                    finding_id="bad_cmp",
                    party="DRIVER_A",
                    kind="SPEED_CONFLICT",
                    verdict="BELOW_RANGE",
                    is_conflict=True,
                    claimed_speed_kmh=25.0,
                    calculated_range_kmh={"low": 47.8, "nominal": 56.6, "high": 60.5},
                    source_references=['FIR (DRIVER_A): "I was driving at 25 km/h"', "Measurement: 18.0 m"],
                    summary="Fabricated comparison.",
                )
            ]
        }
    )
    critic_res = critic.evaluate_state(bad_state)
    assert critic_res.passed is False


def test_pdf_displays_hardened_physics_metadata_and_unknown_road_not_run() -> None:
    phys_res = skid_to_speed(
        distance_m=18.0,
        owner="VEHICLE_A",
        road_condition="wet",
        enforce_road_condition=True,
        measurement_metadata=MeasurementMetadata(
            measurement_id="skid_pdf_01",
            skid_distance=18.0,
            unit="m",
            vehicle_attribution="VEHICLE_A",
            measurement_source="police_report",
            measurement_method="laser_disto",
            verification_status="UNVERIFIED",
        ),
    )
    run = AgentRun(
        case_id="PDF_PHYS",
        status="COMPLETED",
        case_input={
            "case_id": "PDF_PHYS",
            "road_condition": "wet",
            "measurements": {"skid_length_m": 18.0, "skid_owner": "VEHICLE_A"},
        },
        physics=phys_res,
    )
    pdf_bytes = report_service._render_pdf_bytes(run)
    report_service.verify_report_integrity(pdf_bytes, run)
    text = " ".join(
        ((page.extract_text() or "") for page in PdfReader(io.BytesIO(pdf_bytes)).pages)
    )
    normalized = " ".join(text.split())
    assert "Measurement Metadata: id=skid_pdf_01" in normalized
    assert "method=laser_disto" in normalized
    assert "Friction Range (mu) [ASSUMED (NOT MEASURED)]: low=0.3, nominal=0.4, high=0.5" in normalized
    assert "START_OF_MEASURED_SKID" in normalized

    # Unknown road condition -> NOT_RUN and UNAVAILABLE friction renders cleanly without crash
    unknown_phys = skid_to_speed(
        distance_m=18.0,
        owner="VEHICLE_A",
        road_condition="unknown",
        enforce_road_condition=True,
    )
    unknown_run = run.model_copy(
        update={
            "case_input": {"case_id": "PDF_PHYS", "road_condition": "unknown", "measurements": {"skid_length_m": 18.0, "skid_owner": "VEHICLE_A"}},
            "physics": unknown_phys,
        }
    )
    unknown_pdf = report_service._render_pdf_bytes(unknown_run)
    unknown_text = " ".join(
        " ".join((page.extract_text() or "") for page in PdfReader(io.BytesIO(unknown_pdf)).pages).split()
    )
    assert "Friction Range (mu) [UNAVAILABLE]: UNAVAILABLE" in unknown_text
    assert "Status: NOT_RUN | Reason: MISSING_ROAD_CONDITION" in unknown_text
