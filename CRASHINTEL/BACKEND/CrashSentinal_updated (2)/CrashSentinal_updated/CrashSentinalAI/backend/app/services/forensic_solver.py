import math
from typing import Literal

from pydantic import BaseModel, Field, model_validator

GRAVITY_MPS2 = 9.8
MPS_TO_KMH = 3.6

SkidStatus = Literal["COMPLETED", "NOT_RUN"]
NotRunReason = Literal["MISSING_MEASUREMENT", "SKID_OWNER_UNCONFIRMED"]
ComparisonVerdict = Literal["BELOW_RANGE", "WITHIN_RANGE", "ABOVE_RANGE"]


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
    vehicle_attributed: str | None = None
    skid_distance_m: float | None = None
    friction_range: FrictionRange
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


def skid_to_speed(
    distance_m: float | None,
    owner: str | None,
    mu_low: float = 0.50,
    mu_nominal: float = 0.70,
    mu_high: float = 0.80,
) -> SkidToSpeedResult:
    """Estimate speed range in km/h from skid distance using v = sqrt(2 * mu * 9.8 * d)."""
    friction = FrictionRange(low=mu_low, nominal=mu_nominal, high=mu_high)

    if distance_m is None:
        return SkidToSpeedResult(
            status="NOT_RUN",
            reason="MISSING_MEASUREMENT",
            friction_range=friction,
            status_label="NOT_RUN",
        )

    validated = _SkidDistanceInput(distance_m=distance_m)

    cleaned_owner = owner.strip() if owner is not None else ""
    if not cleaned_owner:
        return SkidToSpeedResult(
            status="NOT_RUN",
            reason="SKID_OWNER_UNCONFIRMED",
            skid_distance_m=validated.distance_m,
            friction_range=friction,
            status_label="NOT_RUN",
        )

    speed_range = SpeedRangeKmh(
        low=_skid_speed_kmh(friction.low, validated.distance_m),
        nominal=_skid_speed_kmh(friction.nominal, validated.distance_m),
        high=_skid_speed_kmh(friction.high, validated.distance_m),
    )

    return SkidToSpeedResult(
        status="COMPLETED",
        vehicle_attributed=cleaned_owner,
        skid_distance_m=validated.distance_m,
        friction_range=friction,
        speed_range_kmh=speed_range,
        status_label="CALCULATED",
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
