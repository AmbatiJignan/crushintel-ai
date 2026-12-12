from __future__ import annotations

import argparse
from pathlib import Path

from app.services.evaluation_service import run_evaluation


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Run reproducible 7-category evaluation for CrashSentinelAI."
    )
    parser.add_argument(
        "--live",
        action="store_true",
        help="Allow live Gemini API calls on cache misses (default is cache-only deterministic replay).",
    )
    parser.add_argument(
        "--json-out",
        type=Path,
        default=None,
        help="Optional output path to save the full JSON EvaluationReport.",
    )
    args = parser.parse_args()

    report = run_evaluation(cache_only=not args.live)
    print(f"Evaluation Mode: {report.evaluation_mode}")
    print(
        f"Total Cases: {report.total_cases} | Passed: {report.passed_cases} | Failed: {report.failed_cases}"
    )
    print(
        f"  Model Benchmarks:    {report.model_benchmark_passed}/{report.model_benchmark_cases}"
    )
    print(
        f"  Deterministic Rules: {report.deterministic_check_passed}/{report.deterministic_check_cases}"
    )
    print("-" * 72)
    for cat in report.categories:
        label = "Model Accuracy" if cat.measurement_type == "MODEL_ACCURACY" else "Rule Pass Rate"
        print(
            f"{cat.title}: {cat.passed_cases}/{cat.total_cases} "
            f"[{label}: {cat.primary_rate_pct:.1f}%]"
        )
        for sub in cat.sub_metrics:
            print(f"  - {sub.name}: {sub.hits}/{sub.total} ({sub.rate_pct:.1f}%) [{sub.kind}]")
    if report.error_categories:
        print("-" * 72)
        print("Observed Error Categories:")
        for err in report.error_categories:
            print(f"  - {err.code}: {err.count} ({err.description})")

    if args.json_out is not None:
        args.json_out.parent.mkdir(parents=True, exist_ok=True)
        args.json_out.write_text(report.model_dump_json(indent=2), encoding="utf-8")
        print(f"Saved JSON report to {args.json_out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
