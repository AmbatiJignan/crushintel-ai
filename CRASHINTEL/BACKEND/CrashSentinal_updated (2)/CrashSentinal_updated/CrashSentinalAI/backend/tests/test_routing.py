from app.services.routing_engine import route_case


def test_score_29_recommends_fast_track_settlement_review() -> None:
    result = route_case(
        scores={"vehicle_a": 29, "vehicle_b": 0},
        has_conflict=False,
        critical_inputs_missing=[],
        damage_match="FULL",
    )

    assert result.route == "RECOMMEND_FAST_TRACK_SETTLEMENT_REVIEW"
    assert result.reason_codes == ["CLEAN_FAST_TRACK_ELIGIBLE"]
    assert result.human_review_required is True
    assert result.final_claim_decision is None


def test_score_30_routes_to_standard_adjuster_review() -> None:
    result = route_case(
        scores={"vehicle_a": 30, "vehicle_b": 0},
        has_conflict=False,
        critical_inputs_missing=[],
        damage_match="FULL",
    )

    assert result.route == "STANDARD_ADJUSTER_REVIEW"
    assert result.reason_codes == ["MODERATE_RISK_SCORE"]
    assert result.human_review_required is True
    assert result.final_claim_decision is None


def test_score_59_routes_to_standard_adjuster_review() -> None:
    result = route_case(
        scores={"vehicle_a": 59, "vehicle_b": 0},
        has_conflict=False,
        critical_inputs_missing=[],
        damage_match="FULL",
    )

    assert result.route == "STANDARD_ADJUSTER_REVIEW"
    assert "MODERATE_RISK_SCORE" in result.reason_codes
    assert result.human_review_required is True
    assert result.final_claim_decision is None


def test_score_60_routes_to_siu_adjuster() -> None:
    result = route_case(
        scores={"vehicle_a": 60, "vehicle_b": 15},
        has_conflict=False,
        critical_inputs_missing=[],
        damage_match="FULL",
    )

    assert result.route == "ROUTE_TO_SIU_ADJUSTER"
    assert result.reason_codes == ["HIGH_RISK_SCORE"]
    assert result.human_review_required is True
    assert result.final_claim_decision is None


def test_has_conflict_forces_standard_adjuster_review() -> None:
    result = route_case(
        scores={"vehicle_a": 0, "vehicle_b": 0},
        has_conflict=True,
        critical_inputs_missing=[],
        damage_match="FULL",
    )

    assert result.route == "STANDARD_ADJUSTER_REVIEW"
    assert result.reason_codes == ["CONFLICT_DETECTED"]
    assert result.human_review_required is True
    assert result.final_claim_decision is None


def test_missing_inputs_force_standard_adjuster_review() -> None:
    result = route_case(
        scores={"vehicle_a": 10},
        has_conflict=False,
        critical_inputs_missing=["skid_distance_m"],
        damage_match="FULL",
    )

    assert result.route == "STANDARD_ADJUSTER_REVIEW"
    assert result.reason_codes == ["CRITICAL_INPUTS_MISSING"]
    assert result.human_review_required is True
    assert result.final_claim_decision is None


def test_partial_damage_match_forces_standard_adjuster_review() -> None:
    result = route_case(
        scores={"vehicle_a": 0},
        has_conflict=False,
        critical_inputs_missing=[],
        damage_match="PARTIAL",
    )

    assert result.route == "STANDARD_ADJUSTER_REVIEW"
    assert result.reason_codes == ["DAMAGE_MATCH_NOT_FULL"]
    assert result.human_review_required is True
    assert result.final_claim_decision is None


def test_clean_case_recommends_fast_track_settlement_review() -> None:
    result = route_case(
        scores={"vehicle_a": 15, "vehicle_b": 0},
        has_conflict=False,
        critical_inputs_missing=[],
        damage_match="FULL",
    )

    assert result.route == "RECOMMEND_FAST_TRACK_SETTLEMENT_REVIEW"
    assert result.reason_codes == ["CLEAN_FAST_TRACK_ELIGIBLE"]
    assert result.human_review_required is True
    assert result.final_claim_decision is None


def test_multiple_standard_rules_record_all_reason_codes() -> None:
    result = route_case(
        scores={"vehicle_a": 40},
        has_conflict=True,
        critical_inputs_missing=["police_report"],
        damage_match="MISMATCH",
    )

    assert result.route == "STANDARD_ADJUSTER_REVIEW"
    assert result.reason_codes == [
        "MODERATE_RISK_SCORE",
        "CONFLICT_DETECTED",
        "CRITICAL_INPUTS_MISSING",
        "DAMAGE_MATCH_NOT_FULL",
    ]
    assert result.human_review_required is True
    assert result.final_claim_decision is None
