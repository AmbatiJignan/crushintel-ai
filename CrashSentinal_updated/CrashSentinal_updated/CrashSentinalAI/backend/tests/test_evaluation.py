from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import create_app
from app.services.evaluation_service import EvaluationReport, run_evaluation


def test_run_evaluation_produces_all_seven_categories_and_separates_model_vs_rule_checks() -> None:
    report = run_evaluation(cache_only=True)

    assert report.evaluation_mode == "CACHE_ONLY_REPRODUCIBLE"
    category_names = [cat.category for cat in report.categories]
    assert category_names == [
        "DOCUMENT_EXTRACTION",
        "VISION_ANALYSIS",
        "PHYSICS",
        "EVIDENCE_ENGINE",
        "AGENT",
        "RISK_AND_ROUTING",
        "REPORT",
    ]

    # Case counts reconcile without overlap
    assert report.passed_cases + report.failed_cases == report.total_cases
    assert report.model_benchmark_cases + report.deterministic_check_cases == report.total_cases
    assert report.model_benchmark_cases == 17  # 6 FIR + 11 labelled photos
    assert report.deterministic_check_passed == report.deterministic_check_cases

    # Dataset composition matches synthetic & public-sample ground-truth fixtures
    comp = report.dataset_composition
    assert comp.fir_sample_count == 6
    assert comp.fir_languages == {"en": 4, "hi": 1, "te": 1}
    assert comp.vision_sample_count == 11
    assert comp.vision_unclear_count == 1

    # Vision accuracy honestly reflects cached model misses rather than self-reported confidence
    vis_cat = next(c for c in report.categories if c.category == "VISION_ANALYSIS")
    assert vis_cat.measurement_type == "MODEL_ACCURACY"
    assert vis_cat.total_cases == 11
    assert vis_cat.failed_cases > 0
    assert any(err.code == "VISION_LEFT_RIGHT_CONFUSION" for err in report.error_categories)
    assert any("self-reported confidence" in lim.lower() for lim in report.known_limitations)
    assert "never counted as accuracy" in report.separation_notice.lower()


def test_run_evaluation_is_reproducible_across_repeated_calls() -> None:
    first = run_evaluation(cache_only=True)
    second = run_evaluation(cache_only=True)

    assert first.total_cases == second.total_cases
    assert first.passed_cases == second.passed_cases
    assert first.failed_cases == second.failed_cases
    assert first.model_benchmark_passed == second.model_benchmark_passed
    assert first.deterministic_check_passed == second.deterministic_check_passed
    assert first.error_categories == second.error_categories
    for cat_a, cat_b in zip(first.categories, second.categories, strict=True):
        assert cat_a.passed_cases == cat_b.passed_cases
        assert cat_a.primary_rate_pct == cat_b.primary_rate_pct
        assert cat_a.sub_metrics == cat_b.sub_metrics


def test_get_evaluation_endpoint_returns_validated_report() -> None:
    client = TestClient(create_app(init_db=False))
    res = client.get("/api/evaluation?cache_only=true")
    assert res.status_code == 200
    parsed = EvaluationReport.model_validate(res.json())
    assert parsed.total_cases == 39
    assert len(parsed.categories) == 7
