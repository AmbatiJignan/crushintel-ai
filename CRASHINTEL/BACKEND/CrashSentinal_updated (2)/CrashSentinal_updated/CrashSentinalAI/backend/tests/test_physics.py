import math

import pytest
from pydantic import ValidationError

from app.services.forensic_solver import (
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
