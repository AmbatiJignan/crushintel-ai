from app.services.risk_engine import MAX_RISK_SCORE, RULE_VERSION, score_risk


def test_three_confirmed_indicators_score_75() -> None:
    result = score_risk(
        party="vehicle_a",
        indicators=[
            {
                "id": "POLICY_NEW",
                "source": "policy_record",
                "status": "CONFIRMED",
                "explanation": "Policy activated 8 days before incident.",
            },
            {
                "id": "PRIOR_REAR_END_CLAIMS",
                "source": "claims_history",
                "status": "CONFIRMED",
                "explanation": "2 prior rear-end claims in past 24 months.",
            },
            {
                "id": "ABRUPT_STOP_NO_HAZARD",
                "source": "witness_statement",
                "status": "CONFIRMED",
                "explanation": "Abrupt stop reported without road hazard.",
            },
        ],
    )

    assert result.party == "vehicle_a"
    assert result.score == 75
    assert result.score_type == "RISK_INDICATOR_NOT_PROBABILITY"
    assert result.rule_version == RULE_VERSION == "demo-1"
    assert len(result.included) == 3
    assert [item.weight for item in result.included] == [25, 25, 25]
    assert result.excluded == []


def test_unconfirmed_pre_existing_damage_adds_zero() -> None:
    result = score_risk(
        party="vehicle_b",
        indicators=[
            {
                "id": "PRE_EXISTING_DAMAGE",
                "source": "photo_inspection",
                "status": "UNCONFIRMED",
                "explanation": "Possible prior bumper scuff; needs adjuster check.",
            }
        ],
    )

    assert result.score == 0
    assert result.included == []
    assert len(result.excluded) == 1
    assert result.excluded[0].id == "PRE_EXISTING_DAMAGE"
    assert result.excluded[0].weight == 0
    assert result.excluded[0].source == "photo_inspection"
    assert result.excluded[0].reason == "STATUS_UNCONFIRMED"


def test_duplicate_confirmed_indicator_counts_once() -> None:
    result = score_risk(
        party="vehicle_a",
        indicators=[
            {
                "id": "POLICY_NEW",
                "source": "policy_record",
                "status": "CONFIRMED",
                "explanation": "Policy activated 5 days before incident.",
            },
            {
                "id": "POLICY_NEW",
                "source": "underwriting_note",
                "status": "CONFIRMED",
                "explanation": "Duplicate confirmation from underwriting.",
            },
        ],
    )

    assert result.score == 25
    assert len(result.included) == 1
    assert result.included[0].id == "POLICY_NEW"
    assert result.included[0].weight == 25
    assert len(result.excluded) == 1
    assert result.excluded[0].id == "POLICY_NEW"
    assert result.excluded[0].weight == 0
    assert result.excluded[0].reason == "DUPLICATE_INDICATOR"


def test_rejected_indicator_adds_zero() -> None:
    result = score_risk(
        party="vehicle_a",
        indicators=[
            {
                "id": "ABRUPT_STOP_NO_HAZARD",
                "source": "telematics",
                "status": "REJECTED",
                "explanation": "Dashcam showed emergency vehicle ahead.",
            }
        ],
    )

    assert result.score == 0
    assert result.included == []
    assert len(result.excluded) == 1
    assert result.excluded[0].id == "ABRUPT_STOP_NO_HAZARD"
    assert result.excluded[0].weight == 0
    assert result.excluded[0].reason == "STATUS_REJECTED"


def test_empty_list_scores_zero() -> None:
    result = score_risk(party="vehicle_b", indicators=[])

    assert result.score == 0
    assert result.score_type == "RISK_INDICATOR_NOT_PROBABILITY"
    assert result.included == []
    assert result.excluded == []
    assert result.rule_version == "demo-1"


def test_all_four_confirmed_indicators_hit_max_90() -> None:
    result = score_risk(
        party="vehicle_a",
        indicators=[
            {"id": "POLICY_NEW", "source": "s1", "status": "CONFIRMED", "explanation": "ok"},
            {"id": "PRIOR_REAR_END_CLAIMS", "source": "s2", "status": "CONFIRMED", "explanation": "ok"},
            {"id": "ABRUPT_STOP_NO_HAZARD", "source": "s3", "status": "CONFIRMED", "explanation": "ok"},
            {"id": "PRE_EXISTING_DAMAGE", "source": "s4", "status": "CONFIRMED", "explanation": "ok"},
        ],
    )

    assert result.score == MAX_RISK_SCORE == 90
