import math
from typing import Any, Literal

from pydantic import BaseModel, Field, model_validator

GRAVITY_MPS2 = 9.8
MPS_TO_KMH = 3.6
FEET_TO_METRES = 0.3048
PHYSICS_FORMULA = "v = sqrt(2 * mu * 9.8 * d) * 3.6"

ROAD_FRICTION_BY_CONDITION: dict[str, tuple[float, float, float]] = {
    "dry": (0.50, 0.70, 0.80),
    "wet": (0.30, 0.40, 0.50),
}

SkidStatus = Literal["COMPLETED", "NOT_RUN"]
NotRunReason = Literal[
    "MISSING_MEASUREMENT",
    "SKID_OWNER_UNCONFIRMED",
    "MISSING_ROAD_CONDITION",
    "UNSUPPORTED_ROAD_CONDITION",
    "INVALID_MEASUREMENT",
]
ComparisonVerdict = Literal["BELOW_RANGE", "WITHIN_RANGE", "ABOVE_RANGE"]
FrictionSource = Literal["MEASURED", "ASSUMED", "UNAVAILABLE"]


class MeasurementMetadata(BaseModel):
    """Structured metadata describing a physical skid measurement input."""

    measurement_id: str = "skid_mark_1"
    skid_distance: float | None = None
    unit: str = "m"
    vehicle_attribution: str | None = None
    measurement_source: str = "case_input.measurements"
    measurement_method: str = "unspecified"
    verification_status: str = "UNVERIFIED"


class FrictionRange(BaseModel):
    """Supplied road-tire coefficient of friction bounds."""

    low: float = Field(..., gt=0)
    nominal: float = Field(..., gt=0)
    high: float = Field(..., gt=0)

    @model_validator(mode="after")
    def _validate_ordering(self) -> "FrictionRange":
        if not (self.low <= self.nominal <= self.high):
            raise ValueError("friction range must satisfy mu_low <= mu_nominal <= mu_high")
        return self


class SpeedRangeKmh(BaseModel):
    """Calculated speed bounds in km/h."""

    low: float
    nominal: float
    high: float


class SkidToSpeedResult(BaseModel):
    """Result of deterministic skid-to-speed estimation."""

    check_type: Literal["SKID_TO_SPEED"] = "SKID_TO_SPEED"
    status: SkidStatus
    reason: NotRunReason | None = None
    formula: str = PHYSICS_FORMULA
    input_values: dict[str, Any] = Field(default_factory=dict)
    measurement_metadata: MeasurementMetadata | None = None
    unit_conversions: list[str] = Field(
        default_factory=lambda: ["m/s to km/h factor: 3.6"]
    )
    vehicle_attributed: str | None = None
    skid_distance_m: float | None = None
    road_condition: str | None = None
    friction_range: FrictionRange | None = None
    friction_source: FrictionSource = "ASSUMED"
    friction_is_assumed: bool = True
    speed_range_kmh: SpeedRangeKmh | None = None
    speed_reference: Literal["START_OF_MEASURED_SKID"] = "START_OF_MEASURED_SKID"
    status_label: Literal["CALCULATED", "NOT_RUN"]
    assumptions: list[str] = Field(
        default_factory=lambda: ["level road", "friction range supplied"]
    )
    limitations: list[str] = Field(
        default_factory=lambda: [
            "ABS may reduce visible marks",
            "not an impact-speed estimate",
        ]
    )
    human_verification_required: bool = True
    evidence_ids: list[str] = Field(default_factory=list)


class BrakingDistanceResult(BaseModel):
    """Supporting braking distance calculation from a stated speed."""

    check_type: Literal["BRAKING_DISTANCE"] = "BRAKING_DISTANCE"
    status: Literal["SUPPORTING_UNVERIFIED"] = "SUPPORTING_UNVERIFIED"
    speed_kmh: float
    mu: float
    distance_m: float
    human_verification_required: bool = True


class _SkidDistanceInput(BaseModel):
    distance_m: float = Field(..., gt=0)


class _BrakingInput(BaseModel):
    speed_kmh: float = Field(..., ge=0)
    mu: float = Field(..., gt=0)


class _ClaimInput(BaseModel):
    claimed_kmh: float = Field(..., ge=0)


def _skid_speed_kmh(mu: float, distance_m: float) -> float:
    speed_mps = math.sqrt(2.0 * mu * GRAVITY_MPS2 * distance_m)
    return round(speed_mps * MPS_TO_KMH, 1)


def normalize_distance_to_metres(
    distance: float | None,
    unit: str = "m",
) -> tuple[float | None, str, list[str]]:
    """Validate and convert raw skid distance in m or ft to SI metres."""
    clean_unit = (unit or "m").strip().lower()
    if clean_unit in {"m", "meter", "meters", "metre", "metres"}:
        unit_code = "m"
    elif clean_unit in {"ft", "foot", "feet"}:
        unit_code = "ft"
    else:
        raise ValueError(f"Unsupported skid distance unit: {unit!r}")

    if distance is None:
        return None, unit_code, ["m/s to km/h factor: 3.6"]

    if isinstance(distance, bool) or not isinstance(distance, (int, float)):
        raise ValueError("skid_distance must be a numeric value")
    val = float(distance)
    if not math.isfinite(val) or val <= 0:
        raise ValueError("skid_distance must be finite and > 0")

    if unit_code == "ft":
        converted_m = round(val * FEET_TO_METRES, 4)
        conversions = [
            f"{val} ft -> {converted_m} m (factor {FEET_TO_METRES} m/ft)",
            "m/s to km/h factor: 3.6",
        ]
        return converted_m, unit_code, conversions

    conversions = [
        f"{val} m (SI metres; no linear conversion needed)",
        "m/s to km/h factor: 3.6",
    ]
    return val, unit_code, conversions


def resolve_friction_for_case(
    road_condition: str | None,
    measured_friction: FrictionRange | dict[str, float] | float | None = None,
) -> tuple[FrictionRange | None, FrictionSource, str | None, NotRunReason | None, str]:
    """Resolve either directly measured friction or an explicit road-condition assumption.

    Unknown or unsupported road conditions never silently fall back to dry road friction.
    """
    raw_road = road_condition.strip().lower() if isinstance(road_condition, str) else ""
    road_label = raw_road or None

    if measured_friction is not None:
        if isinstance(measured_friction, bool) or isinstance(measured_friction, str):
            raise ValueError("measured_friction must be a numeric coefficient or range")
        if isinstance(measured_friction, (int, float)):
            mu = float(measured_friction)
            if not math.isfinite(mu) or mu <= 0:
                raise ValueError("measured_friction must be finite and > 0")
            fr = FrictionRange(low=mu, nominal=mu, high=mu)
        elif isinstance(measured_friction, FrictionRange):
            fr = measured_friction
        else:
            fr = FrictionRange.model_validate(measured_friction)
            for bound in (fr.low, fr.nominal, fr.high):
                if not math.isfinite(bound):
                    raise ValueError("measured_friction values must be finite")
        return (
            fr,
            "MEASURED",
            road_label,
            None,
            f"MEASURED friction coefficient(s) supplied ({fr.low:.2f}, {fr.nominal:.2f}, {fr.high:.2f})",
        )

    if not road_label or road_label == "unknown":
        return (
            None,
            "UNAVAILABLE",
            road_label,
            "MISSING_ROAD_CONDITION",
            "Road condition is missing or unknown and friction was not measured.",
        )

    if road_label not in ROAD_FRICTION_BY_CONDITION:
        return (
            None,
            "UNAVAILABLE",
            road_label,
            "UNSUPPORTED_ROAD_CONDITION",
            f"Unsupported road condition '{road_label}' and friction was not measured.",
        )

    mu_low, mu_nominal, mu_high = ROAD_FRICTION_BY_CONDITION[road_label]
    return (
        FrictionRange(low=mu_low, nominal=mu_nominal, high=mu_high),
        "ASSUMED",
        road_label,
        None,
        f"ASSUMED: {road_label} road friction range ({mu_low:.2f}, {mu_nominal:.2f}, {mu_high:.2f}) [not measured]",
    )


def skid_to_speed(
    distance_m: float | None,
    owner: str | None,
    mu_low: float = 0.50,
    mu_nominal: float = 0.70,
    mu_high: float = 0.80,
    *,
    unit: str = "m",
    road_condition: str | None = None,
    measured_friction: FrictionRange | dict[str, float] | float | None = None,
    enforce_road_condition: bool = False,
    measurement_metadata: MeasurementMetadata | None = None,
) -> SkidToSpeedResult:
    """Estimate speed range in km/h from skid distance using v = sqrt(2 * mu * 9.8 * d)."""
    converted_m, unit_code, conversions = normalize_distance_to_metres(distance_m, unit=unit)
    cleaned_owner = owner.strip() if owner is not None else ""

    meta = measurement_metadata or MeasurementMetadata(
        skid_distance=distance_m,
        unit=unit_code,
        vehicle_attribution=cleaned_owner or None,
    )
    if meta.skid_distance is None and distance_m is not None:
        meta = meta.model_copy(update={"skid_distance": distance_m})
    if meta.vehicle_attribution is None and cleaned_owner:
        meta = meta.model_copy(update={"vehicle_attribution": cleaned_owner})

    input_values: dict[str, Any] = {
        "raw_skid_distance": distance_m,
        "raw_unit": unit_code,
        "skid_distance_m": converted_m,
        "skid_owner": cleaned_owner or None,
        "road_condition": road_condition.strip().lower() if isinstance(road_condition, str) and road_condition.strip() else None,
        "gravity_mps2": GRAVITY_MPS2,
    }

    if measured_friction is not None or enforce_road_condition:
        friction, friction_source, resolved_road, road_reason, friction_note = resolve_friction_for_case(
            road_condition,
            measured_friction=measured_friction,
        )
        friction_is_assumed = friction_source != "MEASURED"
    else:
        friction = FrictionRange(low=mu_low, nominal=mu_nominal, high=mu_high)
        friction_source = "ASSUMED"
        friction_is_assumed = True
        resolved_road = road_condition.strip().lower() if isinstance(road_condition, str) and road_condition.strip() else None
        road_reason = None
        friction_note = None

    base_assumptions = ["level road"]
    if friction_note:
        base_assumptions.append(friction_note)
    else:
        base_assumptions.append("friction range supplied")

    def _not_run(reason: NotRunReason) -> SkidToSpeedResult:
        return SkidToSpeedResult(
            status="NOT_RUN",
            reason=reason,
            formula=PHYSICS_FORMULA,
            input_values=input_values,
            measurement_metadata=meta,
            unit_conversions=conversions,
            vehicle_attributed=cleaned_owner or None,
            skid_distance_m=converted_m,
            road_condition=resolved_road,
            friction_range=friction,
            friction_source=friction_source,
            friction_is_assumed=friction_is_assumed,
            status_label="NOT_RUN",
            assumptions=base_assumptions,
        )

    if converted_m is None:
        return _not_run("MISSING_MEASUREMENT")

    validated = _SkidDistanceInput(distance_m=converted_m)

    if not cleaned_owner:
        return _not_run("SKID_OWNER_UNCONFIRMED")

    if road_reason is not None or friction is None:
        return _not_run(road_reason or "MISSING_ROAD_CONDITION")

    speed_range = SpeedRangeKmh(
        low=_skid_speed_kmh(friction.low, validated.distance_m),
        nominal=_skid_speed_kmh(friction.nominal, validated.distance_m),
        high=_skid_speed_kmh(friction.high, validated.distance_m),
    )

    return SkidToSpeedResult(
        status="COMPLETED",
        formula=PHYSICS_FORMULA,
        input_values=input_values,
        measurement_metadata=meta,
        unit_conversions=conversions,
        vehicle_attributed=cleaned_owner,
        skid_distance_m=validated.distance_m,
        road_condition=resolved_road,
        friction_range=friction,
        friction_source=friction_source,
        friction_is_assumed=friction_is_assumed,
        speed_range_kmh=speed_range,
        status_label="CALCULATED",
        assumptions=base_assumptions,
    )


def braking_distance(speed_kmh: float, mu: float = 0.70) -> BrakingDistanceResult:
    """Compute supporting braking distance in metres from speed_kmh using d = v^2 / (2 * mu * 9.8)."""
    validated = _BrakingInput(speed_kmh=speed_kmh, mu=mu)
    speed_mps = validated.speed_kmh / MPS_TO_KMH
    distance_m = (speed_mps ** 2) / (2.0 * validated.mu * GRAVITY_MPS2)

    return BrakingDistanceResult(
        speed_kmh=validated.speed_kmh,
        mu=validated.mu,
        distance_m=distance_m,
    )


def compare_claim(
    claimed_kmh: float,
    speed_range: SpeedRangeKmh | dict[str, float],
) -> ComparisonVerdict:
    """Compare a claimed speed in km/h against a calculated speed range."""
    validated_claim = _ClaimInput(claimed_kmh=claimed_kmh)
    bounds = (
        speed_range
        if isinstance(speed_range, SpeedRangeKmh)
        else SpeedRangeKmh.model_validate(speed_range)
    )

    if validated_claim.claimed_kmh < bounds.low:
        return "BELOW_RANGE"
    if validated_claim.claimed_kmh > bounds.high:
        return "ABOVE_RANGE"
    return "WITHIN_RANGE"
