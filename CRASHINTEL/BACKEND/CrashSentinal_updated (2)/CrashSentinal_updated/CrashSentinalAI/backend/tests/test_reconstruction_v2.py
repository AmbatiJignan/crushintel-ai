from app.agents.state import AgentRun
from app.schemas.vision import VisionObservation
from app.services.forensic_solver import skid_to_speed
from app.services.reconstruction_service import build_reconstruction_payload


def _obs(
    image_id: str,
    vehicle_label: str,
    zone: str,
    *,
    additional: list[str] | None = None,
    severity: str = "moderate",
    view: str = "unknown",
    quality: str = "CLEAR",
    make_model: str | None = None,
) -> VisionObservation:
    return VisionObservation(
        image_id=image_id,
        vehicle_label=vehicle_label,  # type: ignore[arg-type]
        damage_zone=zone,  # type: ignore[arg-type]
        additional_zones=additional or [],  # type: ignore[arg-type]
        severity=severity,  # type: ignore[arg-type]
        description=f"Observed {severity} damage on {zone}.",
        vehicle_view=view,  # type: ignore[arg-type]
        image_quality=quality,  # type: ignore[arg-type]
        observed_make_model=make_model,
        model_confidence=0.9,
    )


def test_case1_fortuner_rear_mercedes_front_rear_end_10s_default() -> None:
    run = AgentRun(
        case_id="TC_REAR_END",
        run_id="run_1",
        case_input={
            "accident_type": "vehicle_collision",
            "location_text": "NH-16 Highway Mile 12",
            "road_condition": "dry",
            "road_type": "highway",
            "accident_description": "Mercedes travelling behind Toyota Fortuner collided with its rear bumper on a straight highway.",
            "vehicle_a_model": "toyota_fortuner",
            "vehicle_b_model": "mercedes_gls_580",
            "measurements": {"skid_length_m": 18.0, "skid_owner": "VEHICLE_B"},
        },
        observations=[
            _obs("img_a1", "vehicle_a", "rear_bumper", severity="severe", view="rear"),
            _obs("img_b1", "vehicle_b", "front_bumper", severity="severe", view="front"),
        ],
        physics=skid_to_speed(18.0, "VEHICLE_B"),
    )
    payload = build_reconstruction_payload(run)
    assert payload.default_duration_s == 10.0
    assert payload.timeline[0].t_start_s == 0.0
    assert payload.timeline[-1].t_end_s == 10.0
    assert payload.collision.impact_type.value == "rear_end"
    assert payload.vehicles[0].vehicle_id == "vehicle_a"
    assert payload.vehicles[0].motion_anchor.collision_dist_m > payload.vehicles[1].motion_anchor.collision_dist_m
    assert payload.vehicles[0].motion_anchor.start_dist_m > payload.vehicles[1].motion_anchor.start_dist_m
    assert payload.vehicles[1].speed_pre_braking_kmh.provenance == "CALCULATED"
    assert payload.quality_assessment is not None
    assert payload.quality_assessment.support_level in {"HIGH EVIDENCE SUPPORT", "MODERATE EVIDENCE SUPPORT"}
    assert len(payload.conflicts) == 0


def test_case2_fortuner_side_mercedes_front_angled_and_multiple_scenarios() -> None:
    run = AgentRun(
        case_id="TC_SIDE_ANGLED",
        run_id="run_2",
        case_input={
            "accident_type": "vehicle_collision",
            "location_text": "Banjara Hills Four-Way Junction",
            "road_condition": "wet",
            "accident_description": "Mercedes struck the left side doors of Fortuner at an angled intersection entry.",
            "vehicle_a_model": "toyota_fortuner",
            "vehicle_b_model": "mercedes_gls_580",
        },
        observations=[
            _obs("img_a1", "vehicle_a", "left_door", additional=["left_front"], severity="severe", view="left_side"),
            _obs("img_b1", "vehicle_b", "front_bumper", additional=["right_front"], severity="moderate", view="three_quarter_front_right"),
        ],
    )
    payload = build_reconstruction_payload(run, duration_s=8)
    assert payload.default_duration_s == 8.0
    assert payload.timeline[-1].t_end_s == 8.0
    assert payload.collision.impact_type.value in {"front_to_side", "angled_collision", "intersection_collision"}
    assert len(payload.scenario_candidates) >= 2
    assert payload.vehicles[1].motion_anchor.approach_mode == "crossing_road"
    # Left side (+X) impact requires negative yaw approach
    assert payload.vehicles[1].motion_anchor.yaw_offset_rad < -0.3


def test_case3_sideswipe_different_road_and_multi_photo_deduplication() -> None:
    run = AgentRun(
        case_id="TC_SIDESWIPE",
        run_id="run_3",
        case_input={
            "accident_type": "vehicle_collision",
            "location_text": "Coastal 4-Lane Curve",
            "road_type": "curved_road",
            "road_condition": "dry",
            "accident_description": "Fortuner sideswiped Mercedes right door while changing lanes.",
            "vehicle_a_model": "toyota_fortuner",
            "vehicle_b_model": "mercedes_gls_580",
        },
        observations=[
            _obs("img_a1", "vehicle_a", "left_door", severity="minor", view="left_side"),
            _obs("img_a2", "vehicle_a", "left_door", severity="moderate", view="three_quarter_front_left"),
            _obs("img_b1", "vehicle_b", "right_door", severity="moderate", view="right_side"),
        ],
    )
    payload = build_reconstruction_payload(run, duration_s=9)
    assert payload.default_duration_s == 9.0
    assert payload.timeline[-1].t_end_s == 9.0
    assert payload.collision.impact_type.value in {"sideswipe", "lane_change"}
    # Two photos of Fortuner left_door must be consolidated into ONE DamageObservationRef
    assert len(payload.vehicles[0].damage_observations) == 1
    assert set(payload.vehicles[0].damage_observations[0].supporting_image_ids) == {"img_a1", "img_a2"}
    assert payload.vehicles[0].damage_observations[0].severity == "moderate"


def test_case4_insufficient_evidence_honest_status() -> None:
    run = AgentRun(
        case_id="TC_INSUFFICIENT",
        run_id="run_4",
        case_input={
            "accident_type": "vehicle_collision",
            "location_text": "Unknown street",
            "road_condition": "dry",
            "accident_description": "",
            "vehicle_a_model": "toyota_fortuner",
            "vehicle_b_model": "mercedes_gls_580",
        },
        observations=[
            _obs("img_blur", "vehicle_a", "unclear", severity="unclear", quality="BLURRY"),
        ],
    )
    payload = build_reconstruction_payload(run)
    assert payload.reconstruction_status == "INSUFFICIENT_DATA"
    assert payload.collision.impact_type.value == "undetermined_illustrative"
    assert payload.quality_assessment is not None
    assert payload.quality_assessment.support_level == "INSUFFICIENT EVIDENCE"
    assert len(payload.scenario_candidates) == 1
    # Neither vehicle drives in reverse
    assert payload.vehicles[0].motion_anchor.yaw_offset_rad == 0.0
    assert payload.vehicles[1].motion_anchor.yaw_offset_rad == 0.0
    assert payload.vehicles[1].motion_anchor.final_dist_m >= payload.vehicles[1].motion_anchor.start_dist_m


def test_case5_conflicting_description_and_photos_flagged() -> None:
    run = AgentRun(
        case_id="TC_CONFLICT",
        run_id="run_5",
        case_input={
            "accident_type": "rear_end",
            "location_text": "MG Road",
            "road_condition": "dry",
            "accident_description": "Fortuner rear-ended the Mercedes from behind.",
            "vehicle_a_model": "toyota_fortuner",
            "vehicle_b_model": "mercedes_gls_580",
        },
        observations=[
            _obs("img_a1", "vehicle_a", "rear_bumper", severity="severe", view="rear"),
            _obs("img_b1", "vehicle_b", "front_bumper", severity="severe", view="front"),
        ],
    )
    payload = build_reconstruction_payload(run)
    assert len(payload.conflicts) >= 1
    assert any("Role reversal conflict" in c for c in payload.conflicts)
    assert payload.quality_assessment is not None
    assert payload.quality_assessment.support_level == "LIMITED EVIDENCE SUPPORT"


def test_case6_side_impact_four_way_with_frontal_phrase_stays_front_to_side() -> None:
    """
    Regression test: mentioning 'frontal impact involving the side-door region' at a
    four-way intersection with Fortuner side-door + Mercedes front-end damage must select
    front-to-side crossing impact (NEVER opposing head-on).
    """
    run = AgentRun(
        case_id="CI_SIDE_REPRO",
        run_id="run_side_repro",
        case_input={
            "accident_type": "side_impact",
            "location_text": "NH-16 Urban Four-Way Intersection",
            "road_type": "four_way",
            "road_condition": "dry",
            "weather": "clear",
            "accident_description": (
                "Evaluate a possible frontal impact involving the side-door region of the other vehicle "
                "where one vehicle approaches the four-way intersection from a crossing road."
            ),
            "vehicle_a_model": "toyota_fortuner",
            "vehicle_b_model": "mercedes_gls_580",
        },
        observations=[
            _obs("ev_a", "vehicle_a", "right_door", additional=["right_front", "right_rear"], severity="moderate", view="right_side"),
            _obs("ev_b", "vehicle_b", "left_front", additional=["front_bumper"], severity="severe", view="three_quarter_front_left"),
        ],
    )
    payload = build_reconstruction_payload(run, duration_s=10)
    assert payload.collision.impact_type.value == "side_impact"
    assert payload.collision.road_id == "comm-sw-boulevard"
    assert abs(payload.collision.collision_t - 0.455) < 1e-6

    veh_a, veh_b = payload.vehicles[0], payload.vehicles[1]
    assert veh_a.model == "toyota_fortuner"
    assert veh_b.model == "mercedes_gls_580"
    assert veh_a.motion_anchor.approach_mode == "along_lane"
    assert veh_b.motion_anchor.approach_mode == "crossing_road"
    # Vehicle A damaged on right_door (-X) -> Mercedes approaches from -X facing +X (+pi/2 rad)
    assert abs(veh_b.motion_anchor.yaw_offset_rad - 1.5708) < 0.05
    # Struck on -X (right) pushes Fortuner toward +X (+lat) away from striking Mercedes
    assert veh_a.motion_anchor.post_lateral_drift_m > 0.5
    assert "head_on" not in (payload.accident_description_analysis.inferred_scenarios if payload.accident_description_analysis else [])
    assert len(payload.scenario_candidates) >= 2


def test_case7_distinct_side_front_and_rear_configurations() -> None:
    """Verify front-to-side (left vs right), sideswipe, head-on, and rear-end remain distinct."""
    def _build(acc_type: str, desc: str, za: str, zb: str):
        return build_reconstruction_payload(
            AgentRun(
                case_id=f"TC_{acc_type}_{za}_{zb}",
                run_id="r1",
                case_input={
                    "accident_type": acc_type,
                    "road_type": "four_way" if "side" in acc_type else "straight_urban",
                    "road_condition": "dry",
                    "accident_description": desc,
                    "vehicle_a_model": "toyota_fortuner",
                    "vehicle_b_model": "mercedes_gls_580",
                },
                observations=[_obs("a", "vehicle_a", za), _obs("b", "vehicle_b", zb)],
            )
        )

    left_side_hit = _build("side_impact", "Crossing vehicle struck left doors.", "left_door", "front_bumper")
    right_side_hit = _build("side_impact", "Crossing vehicle struck right doors.", "right_door", "front_bumper")
    head_on = _build("head_on", "Wrong-way opposing frontal collision.", "front_bumper", "front_bumper")
    rear_end = _build("rear_end", "Trailing vehicle hit rear.", "rear_bumper", "front_bumper")

    assert left_side_hit.collision.impact_type.value == "side_impact"
    assert right_side_hit.collision.impact_type.value == "side_impact"
    assert left_side_hit.vehicles[1].motion_anchor.yaw_offset_rad < -1.2
    assert right_side_hit.vehicles[1].motion_anchor.yaw_offset_rad > 1.2
    assert head_on.collision.impact_type.value == "head_on"
    assert rear_end.collision.impact_type.value == "rear_end"
