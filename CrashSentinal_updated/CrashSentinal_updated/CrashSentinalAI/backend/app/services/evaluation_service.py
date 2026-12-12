from __future__ import annotations

import io
import json
import math
import os
import tempfile
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

from pypdf import PdfReader
from pydantic import BaseModel, ConfigDict, Field

from app.agents import critic, investigator, planner, provenance, tools
from app.agents.state import AgentRun, AgentState, DamageMatchRecord, Finding
from app.config import BACKEND_DIR
from app.schemas.documents import DocumentExtractionPayload, DocumentResult, PersonStatement
from app.schemas.vision import VisionObservation
from app.services import (
    document_service,
    forensic_solver,
    report_service,
    risk_engine,
    routing_engine,
    vision_service,
)

EvaluationCategoryName = Literal[
    "DOCUMENT_EXTRACTION",
    "VISION_ANALYSIS",
    "PHYSICS",
    "EVIDENCE_ENGINE",
    "AGENT",
    "RISK_AND_ROUTING",
    "REPORT",
]
MeasurementType = Literal["MODEL_ACCURACY", "DETERMINISTIC_CHECK"]

FIR_GROUND_TRUTH_PATH = BACKEND_DIR / "data" / "evaluation" / "fir_ground_truth.json"
VISION_SAMPLES_DIR = BACKEND_DIR / "data" / "vision_samples"
VISION_LABELS_PATH = VISION_SAMPLES_DIR / "labels.json"
CASES_DIR = BACKEND_DIR / "data" / "cases"

SEVERITY_ORDER: dict[str, int] = {
    "none": 0,
    "minor": 1,
    "moderate": 2,
    "severe": 3,
}


class CaseCheckOutcome(BaseModel):
    """Single evaluated fixture, benchmark item, or deterministic boundary check."""

    case_id: str
    passed: bool
    check_kind: Literal["MODEL_BENCHMARK", "DETERMINISTIC_CHECK"] = "DETERMINISTIC_CHECK"
    expected: str
    actual: str
    error_category: str | None = None
    details: str = ""


class MetricAccuracy(BaseModel):
    """Exact hit/total breakdown for one sub-metric within an evaluation category."""

    name: str
    hits: int
    total: int
    rate_pct: float
    kind: Literal["MODEL_ACCURACY", "DETERMINISTIC_PASS_RATE"]


class CategoryEvaluationResult(BaseModel):
    """Evaluation summary for one of the 7 CrashSentinelAI evaluation categories."""

    category: EvaluationCategoryName
    title: str
    measurement_type: MeasurementType
    total_cases: int
    passed_cases: int
    failed_cases: int
    primary_rate_pct: float | None = None
    sub_metrics: list[MetricAccuracy] = Field(default_factory=list)
    error_categories: dict[str, int] = Field(default_factory=dict)
    cases: list[CaseCheckOutcome] = Field(default_factory=list)
    notes: list[str] = Field(default_factory=list)


class ErrorCategorySummary(BaseModel):
    """Aggregated error mode observed during reproducible evaluation."""

    code: str
    category: str
    count: int
    description: str


class DatasetComposition(BaseModel):
    """Inventory of synthetic / public-sample ground-truth fixtures evaluated."""

    fir_sample_count: int
    fir_languages: dict[str, int]
    vision_sample_count: int
    vision_unclear_count: int
    case_fixtures: list[str]
    ground_truth_files: list[str]


class EvaluationReport(BaseModel):
    """Complete reproducible evaluation output separated into model benchmarks and rule checks."""

    model_config = ConfigDict(protected_namespaces=())

    generated_at: str
    evaluation_mode: str
    total_cases: int
    passed_cases: int
    failed_cases: int
    model_benchmark_cases: int
    model_benchmark_passed: int
    deterministic_check_cases: int
    deterministic_check_passed: int
    dataset_composition: DatasetComposition
    categories: list[CategoryEvaluationResult]
    error_categories: list[ErrorCategorySummary]
    known_limitations: list[str]
    separation_notice: str


_ERROR_DESCRIPTIONS: dict[str, str] = {
    "VISION_LEFT_RIGHT_CONFUSION": "Vision model confused left vs right vehicle orientation (e.g., left_front vs right_front).",
    "VISION_SEVERITY_OVERESTIMATION": "Vision model overestimated damage severity by one level compared to manual ground truth.",
    "VISION_ZONE_AND_SEVERITY_MISMATCH": "Vision model missed both exact primary zone and exact severity level.",
    "VISION_UNCLEAR_MISMATCH": "Vision model failed to classify an unclear/aerial scene as 'unclear'.",
    "VISION_ATTRIBUTION_VIOLATION": "Vision observation vehicle_label or UNVERIFIED safeguard failed.",
    "CACHE_MISS_OR_EXTRACTION_FAILED": "Cached Gemini output missing or extraction returned FAILED under offline evaluation.",
    "FIR_PARTY_MISMATCH": "Document extraction misattributed party role.",
    "FIR_SPEED_MISMATCH": "Document extraction returned incorrect numeric speed value.",
    "FIR_SPEED_REFERENCE_MISMATCH": "Document extraction misclassified BEFORE_BRAKING / AT_IMPACT / UNSPECIFIED.",
    "FIR_UNIT_MISMATCH": "Document extraction unit normalization mismatched ground truth.",
    "FIR_QUOTE_UNVERIFIED": "Extracted source quotation could not be verbatim-verified against source text.",
    "FIR_LANGUAGE_MISMATCH": "Extracted source_language mismatched ground truth.",
}


def _pct(hits: int, total: int) -> float:
    return round((hits / total * 100.0), 1) if total > 0 else 0.0


def _evaluate_document_extraction(*, cache_only: bool) -> tuple[CategoryEvaluationResult, dict[str, int], dict[str, int]]:
    gt_payload = json.loads(FIR_GROUND_TRUTH_PATH.read_text(encoding="utf-8"))
    samples: list[dict[str, Any]] = gt_payload.get("samples", [])
    lang_counts: Counter[str] = Counter()

    cases: list[CaseCheckOutcome] = []
    err_counts: Counter[str] = Counter()

    stmt_total = 0
    party_hits = 0
    speed_hits = 0
    ref_hits = 0
    unit_hits = 0
    quote_hits = 0
    lang_hits = 0
    lang_metrics: dict[str, dict[str, int]] = {
        "en": {"hits": 0, "total": 0},
        "hi": {"hits": 0, "total": 0},
        "te": {"hits": 0, "total": 0},
    }

    for sample in samples:
        sid = str(sample["sample_id"])
        lang = str(sample["language"])
        lang_counts[lang] += 1
        lang_metrics.setdefault(lang, {"hits": 0, "total": 0})
        lang_metrics[lang]["total"] += 1

        fir_path = BACKEND_DIR / str(sample["file"])
        text = fir_path.read_text(encoding="utf-8")
        res = document_service.extract_facts(text, f"EVAL_{sid}", cache_only=cache_only)

        expected_list: list[dict[str, Any]] = sample["expected_statements"]
        if res.extraction_status != "COMPLETED" or len(res.statements) != len(expected_list):
            err_counts["CACHE_MISS_OR_EXTRACTION_FAILED"] += 1
            stmt_total += len(expected_list)
            cases.append(
                CaseCheckOutcome(
                    case_id=sid,
                    passed=False,
                    check_kind="MODEL_BENCHMARK",
                    expected=f"{len(expected_list)} statements (COMPLETED)",
                    actual=f"{len(res.statements)} statements ({res.extraction_status})",
                    error_category="CACHE_MISS_OR_EXTRACTION_FAILED",
                    details="; ".join(res.ambiguity_notes or []),
                )
            )
            continue

        sample_ok = True
        sample_errs: list[str] = []
        by_party_got = {s.party: s for s in res.statements}

        for idx, exp in enumerate(expected_list):
            stmt_total += 1
            exp_party = str(exp["party"])
            got = by_party_got.get(exp_party) or (
                res.statements[idx] if idx < len(res.statements) else None
            )
            if got is None or got.party != exp_party:
                sample_ok = False
                sample_errs.append("FIR_PARTY_MISMATCH")
                err_counts["FIR_PARTY_MISMATCH"] += 1
                continue
            party_hits += 1

            exp_speed = exp.get("claimed_speed_kmh")
            if (exp_speed is None and got.claimed_speed_kmh is None) or (
                exp_speed is not None
                and got.claimed_speed_kmh is not None
                and math.isclose(got.claimed_speed_kmh, float(exp_speed), abs_tol=1e-6)
            ):
                speed_hits += 1
            else:
                sample_ok = False
                sample_errs.append("FIR_SPEED_MISMATCH")
                err_counts["FIR_SPEED_MISMATCH"] += 1

            if got.speed_reference == exp.get("speed_reference"):
                ref_hits += 1
            else:
                sample_ok = False
                sample_errs.append("FIR_SPEED_REFERENCE_MISMATCH")
                err_counts["FIR_SPEED_REFERENCE_MISMATCH"] += 1

            if got.speed_unit_stated == exp.get("speed_unit_stated"):
                unit_hits += 1
            else:
                sample_ok = False
                sample_errs.append("FIR_UNIT_MISMATCH")
                err_counts["FIR_UNIT_MISMATCH"] += 1

            if got.quote_verified is bool(exp.get("quote_verified", True)) and bool(got.source_quote.strip()):
                quote_hits += 1
            else:
                sample_ok = False
                sample_errs.append("FIR_QUOTE_UNVERIFIED")
                err_counts["FIR_QUOTE_UNVERIFIED"] += 1

            if got.source_language == lang:
                lang_hits += 1
            else:
                sample_ok = False
                sample_errs.append("FIR_LANGUAGE_MISMATCH")
                err_counts["FIR_LANGUAGE_MISMATCH"] += 1

        if sample_ok:
            lang_metrics[lang]["hits"] += 1

        cases.append(
            CaseCheckOutcome(
                case_id=sid,
                passed=sample_ok,
                check_kind="MODEL_BENCHMARK",
                expected=f"party/speed/ref/unit/quote/lang ({lang})",
                actual=(
                    "Matched ground truth"
                    if sample_ok
                    else ", ".join(sorted(set(sample_errs)))
                ),
                error_category=sample_errs[0] if sample_errs else None,
                details=f"statements={len(res.statements)}, cached={res.cached}",
            )
        )

    # Deterministic guardrail checks inside document extraction: mph normalization, unverified quote & empty text
    mph_payload = DocumentExtractionPayload(
        statements=[
            PersonStatement(
                party="DRIVER_A",
                claimed_speed_kmh=30.0,
                speed_unit_stated="mph",
                speed_reference="BEFORE_BRAKING",
                source_quote="moving at 30 mph",
                source_language="en",
                quote_verified=False,
            )
        ]
    )
    norm_mph = document_service._validate_and_normalize(
        mph_payload,
        'Statement of Driver A: "moving at 30 mph before braking."',
    )
    mph_ok = (
        len(norm_mph.statements) == 1
        and math.isclose(norm_mph.statements[0].claimed_speed_kmh or 0.0, round(30.0 * 1.60934, 2), abs_tol=1e-6)
        and norm_mph.statements[0].quote_verified is True
    )
    cases.append(
        CaseCheckOutcome(
            case_id="doc_unit_normalization_mph_to_kmh",
            passed=mph_ok,
            check_kind="DETERMINISTIC_CHECK",
            expected="48.28 km/h (round(30 mph * 1.60934, 2))",
            actual=f"{norm_mph.statements[0].claimed_speed_kmh} km/h" if norm_mph.statements else "empty",
            details="Deterministic unit normalization check",
        )
    )

    bad_quote_payload = DocumentExtractionPayload(
        statements=[
            PersonStatement(
                party="DRIVER_A",
                claimed_speed_kmh=70.0,
                speed_unit_stated="kmh",
                speed_reference="BEFORE_BRAKING",
                source_quote="I was driving 70 km/h on the highway",
                source_language="en",
            )
        ]
    )
    norm_bad_quote = document_service._validate_and_normalize(
        bad_quote_payload,
        "I stopped safely at the intersection.",
    )
    quote_guard_ok = (
        norm_bad_quote.extraction_status == "COMPLETED"
        and len(norm_bad_quote.statements) == 1
        and norm_bad_quote.statements[0].quote_verified is False
        and norm_bad_quote.statements[0].source_quote == ""
    )
    cases.append(
        CaseCheckOutcome(
            case_id="doc_unverified_quote_rejection",
            passed=quote_guard_ok,
            expected="quote_verified=False, source_quote=''",
            actual=f"quote_verified={norm_bad_quote.statements[0].quote_verified if norm_bad_quote.statements else None}",
            details="Deterministic quotation verification guardrail",
        )
    )

    empty_res = document_service.extract_facts("   ", "EVAL_EMPTY", cache_only=True)
    empty_ok = empty_res.extraction_status == "FAILED" and not empty_res.statements
    cases.append(
        CaseCheckOutcome(
            case_id="doc_missing_field_empty_text",
            passed=empty_ok,
            expected="FAILED with empty statements",
            actual=f"{empty_res.extraction_status} ({len(empty_res.statements)} statements)",
            details="Deterministic empty-input handling",
        )
    )

    passed_total = sum(1 for c in cases if c.passed)
    failed_total = len(cases) - passed_total
    model_sample_hits = sum(1 for c in cases[: len(samples)] if c.passed)

    sub_metrics = [
        MetricAccuracy(name="Party Attribution Accuracy", hits=party_hits, total=stmt_total, rate_pct=_pct(party_hits, stmt_total), kind="MODEL_ACCURACY"),
        MetricAccuracy(name="Speed Extraction Accuracy", hits=speed_hits, total=stmt_total, rate_pct=_pct(speed_hits, stmt_total), kind="MODEL_ACCURACY"),
        MetricAccuracy(name="Speed Reference Classification", hits=ref_hits, total=stmt_total, rate_pct=_pct(ref_hits, stmt_total), kind="MODEL_ACCURACY"),
        MetricAccuracy(name="Unit Normalization Check (FIR)", hits=unit_hits, total=stmt_total, rate_pct=_pct(unit_hits, stmt_total), kind="MODEL_ACCURACY"),
        MetricAccuracy(name="Source Quote Verification", hits=quote_hits, total=stmt_total, rate_pct=_pct(quote_hits, stmt_total), kind="MODEL_ACCURACY"),
        MetricAccuracy(name="English FIR Sample Accuracy", hits=lang_metrics["en"]["hits"], total=lang_metrics["en"]["total"], rate_pct=_pct(lang_metrics["en"]["hits"], lang_metrics["en"]["total"]), kind="MODEL_ACCURACY"),
        MetricAccuracy(name="Hindi FIR Sample Accuracy", hits=lang_metrics["hi"]["hits"], total=lang_metrics["hi"]["total"], rate_pct=_pct(lang_metrics["hi"]["hits"], lang_metrics["hi"]["total"]), kind="MODEL_ACCURACY"),
        MetricAccuracy(name="Telugu FIR Sample Accuracy", hits=lang_metrics["te"]["hits"], total=lang_metrics["te"]["total"], rate_pct=_pct(lang_metrics["te"]["hits"], lang_metrics["te"]["total"]), kind="MODEL_ACCURACY"),
    ]

    result = CategoryEvaluationResult(
        category="DOCUMENT_EXTRACTION",
        title="1. Document Extraction (Multilingual FIR Benchmark + Guardrails)",
        measurement_type="MODEL_ACCURACY",
        total_cases=len(cases),
        passed_cases=passed_total,
        failed_cases=failed_total,
        primary_rate_pct=_pct(model_sample_hits, len(samples)),
        sub_metrics=sub_metrics,
        error_categories=dict(err_counts),
        cases=cases,
        notes=[
            f"Evaluated {len(samples)} synthetic FIR ground-truth files across EN/HI/TE plus 3 deterministic normalization/verification checks.",
        ],
    )
    return result, dict(err_counts), dict(lang_counts)


def _evaluate_vision_analysis(*, cache_only: bool) -> tuple[CategoryEvaluationResult, dict[str, int], int, int]:
    labels: dict[str, dict[str, Any]] = json.loads(
        VISION_LABELS_PATH.read_text(encoding="utf-8")
    )
    cases: list[CaseCheckOutcome] = []
    err_counts: Counter[str] = Counter()

    total_imgs = len(labels)
    primary_hits = 0
    any_zone_hits = 0
    sev_exact_hits = 0
    sev_near_hits = 0
    unclear_total = 0
    unclear_hits = 0
    attribution_ok_count = 0
    misclassified_confidences: list[float] = []

    for rel_name, expected in labels.items():
        img_path = VISION_SAMPLES_DIR / rel_name
        exp_zone = str(expected["zone"])
        exp_add = list(expected.get("additional_zones") or [])
        exp_sev = str(expected["severity"])
        if exp_zone == "unclear":
            unclear_total += 1

        res = vision_service.analyze_image(
            img_path,
            vehicle_label="vehicle_a",
            image_id=rel_name,
            cache_only=cache_only,
        )
        if res.extraction_status != "COMPLETED" or not res.observations:
            err_counts["CACHE_MISS_OR_EXTRACTION_FAILED"] += 1
            cases.append(
                CaseCheckOutcome(
                    case_id=rel_name,
                    passed=False,
                    check_kind="MODEL_BENCHMARK",
                    expected=f"zone={exp_zone}, severity={exp_sev}",
                    actual=f"{res.extraction_status} ({'; '.join(res.notes or [])})",
                    error_category="CACHE_MISS_OR_EXTRACTION_FAILED",
                )
            )
            continue

        obs = res.observations[0]
        got_zone = obs.damage_zone
        got_sev = obs.severity
        got_zones = [obs.damage_zone, *obs.additional_zones]

        if obs.vehicle_label == "vehicle_a" and obs.verification_status == "UNVERIFIED":
            attribution_ok_count += 1
        else:
            err_counts["VISION_ATTRIBUTION_VIOLATION"] += 1

        is_primary = got_zone == exp_zone
        if is_primary:
            primary_hits += 1

        is_any_zone = is_primary or any(z in {exp_zone, *exp_add} for z in got_zones)
        if is_any_zone:
            any_zone_hits += 1

        is_sev_exact = got_sev == exp_sev
        if is_sev_exact:
            sev_exact_hits += 1

        if exp_sev == "unclear" or got_sev == "unclear":
            is_sev_near = exp_sev == "unclear" and got_sev == "unclear"
        else:
            is_sev_near = abs(SEVERITY_ORDER.get(exp_sev, -9) - SEVERITY_ORDER.get(got_sev, 9)) <= 1
        if is_sev_near:
            sev_near_hits += 1

        if exp_zone == "unclear":
            if got_zone == "unclear" and got_sev == "unclear":
                unclear_hits += 1
            else:
                err_counts["VISION_UNCLEAR_MISMATCH"] += 1

        # Classify observed real-world error modes without hiding misses
        error_code: str | None = None
        passed = is_primary and is_sev_exact
        if not passed:
            if obs.model_confidence is not None:
                misclassified_confidences.append(obs.model_confidence)
            left_right_pair = {exp_zone, got_zone} in (
                {"left_front", "right_front"},
                {"left_door", "right_door"},
                {"left_rear", "right_rear"},
            )
            sev_delta = (
                SEVERITY_ORDER.get(got_sev, 0) - SEVERITY_ORDER.get(exp_sev, 0)
                if exp_sev != "unclear" and got_sev != "unclear"
                else 0
            )
            if left_right_pair:
                error_code = "VISION_LEFT_RIGHT_CONFUSION"
            elif is_primary and sev_delta == 1:
                error_code = "VISION_SEVERITY_OVERESTIMATION"
            elif exp_zone == "unclear":
                error_code = "VISION_UNCLEAR_MISMATCH"
            else:
                error_code = "VISION_ZONE_AND_SEVERITY_MISMATCH"
            err_counts[error_code] += 1

        conf_txt = f"{obs.model_confidence:.2f}" if obs.model_confidence is not None else "none"
        cases.append(
            CaseCheckOutcome(
                case_id=rel_name,
                passed=passed,
                check_kind="MODEL_BENCHMARK",
                expected=f"zone={exp_zone}, severity={exp_sev}",
                actual=f"zone={got_zone}, severity={got_sev} (self_conf={conf_txt})",
                error_category=error_code,
                details=f"vehicle_label={obs.vehicle_label}, verification_status={obs.verification_status}",
            )
        )

    passed_total = sum(1 for c in cases if c.passed)
    failed_total = len(cases) - passed_total
    avg_err_conf = (
        round(sum(misclassified_confidences) / len(misclassified_confidences), 2)
        if misclassified_confidences
        else None
    )

    sub_metrics = [
        MetricAccuracy(name="Primary Damage Zone Exact Accuracy", hits=primary_hits, total=total_imgs, rate_pct=_pct(primary_hits, total_imgs), kind="MODEL_ACCURACY"),
        MetricAccuracy(name="Any Expected Zone Overlap", hits=any_zone_hits, total=total_imgs, rate_pct=_pct(any_zone_hits, total_imgs), kind="MODEL_ACCURACY"),
        MetricAccuracy(name="Severity Exact Match", hits=sev_exact_hits, total=total_imgs, rate_pct=_pct(sev_exact_hits, total_imgs), kind="MODEL_ACCURACY"),
        MetricAccuracy(name="Severity Near-Hit (+/-1 level)", hits=sev_near_hits, total=total_imgs, rate_pct=_pct(sev_near_hits, total_imgs), kind="MODEL_ACCURACY"),
        MetricAccuracy(name="Unclear Image Handling", hits=unclear_hits, total=unclear_total, rate_pct=_pct(unclear_hits, unclear_total), kind="MODEL_ACCURACY"),
        MetricAccuracy(name="Vehicle Attribution & UNVERIFIED Lock", hits=attribution_ok_count, total=total_imgs, rate_pct=_pct(attribution_ok_count, total_imgs), kind="DETERMINISTIC_PASS_RATE"),
    ]

    notes = [
        f"Evaluated against {total_imgs} manually labelled photos in backend/data/vision_samples/labels.json (primary zone exact: {primary_hits}/{total_imgs}, severity exact: {sev_exact_hits}/{total_imgs}).",
    ]
    if avg_err_conf is not None:
        notes.append(
            f"Model self-reported confidence averaged {avg_err_conf:.2f} even on misclassified images; self-reported confidence is NOT used as accuracy."
        )

    result = CategoryEvaluationResult(
        category="VISION_ANALYSIS",
        title="2. Vision Analysis (Labelled Photo Benchmark)",
        measurement_type="MODEL_ACCURACY",
        total_cases=len(cases),
        passed_cases=passed_total,
        failed_cases=failed_total,
        primary_rate_pct=_pct(primary_hits, total_imgs),
        sub_metrics=sub_metrics,
        error_categories=dict(err_counts),
        cases=cases,
        notes=notes,
    )
    return result, dict(err_counts), total_imgs, unclear_total


def _evaluate_physics() -> CategoryEvaluationResult:
    cases: list[CaseCheckOutcome] = []

    dry_res = forensic_solver.skid_to_speed(18.0, "VEHICLE_A", road_condition="dry", enforce_road_condition=True)
    dry_expected = (47.8, 56.6, 60.5)
    dry_ok = (
        dry_res.status == "COMPLETED"
        and dry_res.speed_range_kmh is not None
        and (dry_res.speed_range_kmh.low, dry_res.speed_range_kmh.nominal, dry_res.speed_range_kmh.high) == dry_expected
        and dry_res.friction_source == "ASSUMED"
        and dry_res.speed_reference == "START_OF_MEASURED_SKID"
    )
    cases.append(
        CaseCheckOutcome(
            case_id="physics_dry_formula_tolerance",
            passed=dry_ok,
            expected="47.8 / 56.6 / 60.5 km/h (ASSUMED dry)",
            actual=f"{dry_res.speed_range_kmh.low if dry_res.speed_range_kmh else None} / {dry_res.speed_range_kmh.nominal if dry_res.speed_range_kmh else None} / {dry_res.speed_range_kmh.high if dry_res.speed_range_kmh else None}",
        )
    )

    ft_res = forensic_solver.skid_to_speed(59.0551, "VEHICLE_A", unit="ft", road_condition="wet", enforce_road_condition=True)
    ft_ok = (
        ft_res.status == "COMPLETED"
        and ft_res.skid_distance_m is not None
        and math.isclose(ft_res.skid_distance_m, 18.0, abs_tol=1e-3)
        and ft_res.speed_range_kmh is not None
        and (ft_res.speed_range_kmh.low, ft_res.speed_range_kmh.nominal, ft_res.speed_range_kmh.high) == (37.0, 42.8, 47.8)
    )
    cases.append(
        CaseCheckOutcome(
            case_id="physics_feet_to_metres_conversion",
            passed=ft_ok,
            expected="18.0 m -> 37.0 / 42.8 / 47.8 km/h",
            actual=f"{ft_res.skid_distance_m} m -> {ft_res.speed_range_kmh.nominal if ft_res.speed_range_kmh else None}",
        )
    )

    missing_res = forensic_solver.skid_to_speed(None, "VEHICLE_A", road_condition="dry", enforce_road_condition=True)
    cases.append(
        CaseCheckOutcome(
            case_id="physics_missing_skid_not_run",
            passed=missing_res.status == "NOT_RUN" and missing_res.reason == "MISSING_MEASUREMENT",
            expected="NOT_RUN (MISSING_MEASUREMENT)",
            actual=f"{missing_res.status} ({missing_res.reason})",
        )
    )

    unknown_road = forensic_solver.skid_to_speed(18.0, "VEHICLE_A", road_condition="unknown", enforce_road_condition=True)
    cases.append(
        CaseCheckOutcome(
            case_id="physics_unknown_road_no_dry_fallback",
            passed=unknown_road.status == "NOT_RUN" and unknown_road.reason == "MISSING_ROAD_CONDITION" and unknown_road.friction_range is None,
            expected="NOT_RUN (MISSING_ROAD_CONDITION, friction=None)",
            actual=f"{unknown_road.status} ({unknown_road.reason})",
        )
    )

    bad_unit_res = tools.run_physics(
        AgentState(
            case_id="EVAL_BAD_UNIT",
            case_input={"case_id": "EVAL_BAD_UNIT", "road_condition": "dry", "measurements": {"skid_length_m": -5.0, "skid_owner": "VEHICLE_A"}},
        )
    )
    cases.append(
        CaseCheckOutcome(
            case_id="physics_invalid_negative_distance",
            passed=(not bad_unit_res.ok and bad_unit_res.outcome == "FAILED"),
            expected="FAILED on negative skid length",
            actual=f"ok={bad_unit_res.ok}, outcome={bad_unit_res.outcome}",
        )
    )

    passed_total = sum(1 for c in cases if c.passed)
    return CategoryEvaluationResult(
        category="PHYSICS",
        title="3. Physics Solver (Deterministic Formula & Boundary Checks)",
        measurement_type="DETERMINISTIC_CHECK",
        total_cases=len(cases),
        passed_cases=passed_total,
        failed_cases=len(cases) - passed_total,
        primary_rate_pct=_pct(passed_total, len(cases)),
        sub_metrics=[
            MetricAccuracy(name="Deterministic Physics Check Pass Rate", hits=passed_total, total=len(cases), rate_pct=_pct(passed_total, len(cases)), kind="DETERMINISTIC_PASS_RATE"),
        ],
        cases=cases,
        notes=["Deterministic rule verification (NOT an empirical ML accuracy figure)."],
    )


def _evaluate_evidence_engine() -> CategoryEvaluationResult:
    cases: list[CaseCheckOutcome] = []
    phys_a = forensic_solver.skid_to_speed(18.0, "VEHICLE_A", road_condition="dry", enforce_road_condition=True)

    # 1. Verified conflict
    conflict_state = AgentState(
        case_id="EVAL_CONFLICT",
        case_input={"case_id": "EVAL_CONFLICT", "road_condition": "dry", "measurements": {"skid_length_m": 18.0, "skid_owner": "VEHICLE_A"}},
        facts=DocumentResult(
            statements=[
                PersonStatement(
                    party="DRIVER_A",
                    claimed_speed_kmh=25.0,
                    speed_unit_stated="kmh",
                    speed_reference="BEFORE_BRAKING",
                    source_quote="I was approaching at 25 km/h",
                    source_language="en",
                    quote_verified=True,
                    evidence_id="ev_fir_DRIVER_A_1",
                )
            ],
            extraction_status="COMPLETED",
        ),
        physics=phys_a.model_copy(update={"evidence_ids": ["ev_meas_skid_1", "ev_phys_skid_1"]}),
        action_outcomes={"run_extraction": "COMPLETED", "run_physics": "COMPLETED"},
    )
    cmp_conflict = tools.compare_claim(conflict_state).data["findings"][0]
    cases.append(
        CaseCheckOutcome(
            case_id="evidence_conflict_identification",
            passed=cmp_conflict["kind"] == "SPEED_CONFLICT" and cmp_conflict["verdict"] == "BELOW_RANGE",
            expected="SPEED_CONFLICT (BELOW_RANGE)",
            actual=f"{cmp_conflict['kind']} ({cmp_conflict['verdict']})",
        )
    )

    # 2. Impact speed MUST NOT generate conflict -> UNKNOWN
    impact_state = conflict_state.model_copy(
        update={
            "facts": DocumentResult(
                statements=[
                    conflict_state.facts.statements[0].model_copy(update={"speed_reference": "AT_IMPACT"})  # type: ignore[union-attr]
                ],
                extraction_status="COMPLETED",
            )
        }
    )
    cmp_impact = tools.compare_claim(impact_state).data["findings"][0]
    cases.append(
        CaseCheckOutcome(
            case_id="evidence_blocks_at_impact_false_conflict",
            passed=cmp_impact["kind"] == "UNKNOWN" and cmp_impact["is_conflict"] is False,
            expected="UNKNOWN (no conflict on AT_IMPACT)",
            actual=f"{cmp_impact['kind']} (is_conflict={cmp_impact['is_conflict']})",
        )
    )

    # 3. Vehicle mismatch blocked -> UNKNOWN
    phys_b = forensic_solver.skid_to_speed(18.0, "VEHICLE_B", road_condition="dry", enforce_road_condition=True)
    mismatch_state = conflict_state.model_copy(update={"physics": phys_b})
    cmp_mismatch = tools.compare_claim(mismatch_state).data["findings"][0]
    cases.append(
        CaseCheckOutcome(
            case_id="evidence_blocks_wrong_vehicle_attribution",
            passed=cmp_mismatch["kind"] == "UNKNOWN" and cmp_mismatch["is_conflict"] is False,
            expected="UNKNOWN on VEHICLE_B vs DRIVER_A",
            actual=f"{cmp_mismatch['kind']} ({cmp_mismatch['reason']})",
        )
    )

    # 4. Critic detects invalid reference / mismatched party attribution
    bad_ref_finding = Finding(
        finding_id="f_bad",
        party="DRIVER_A",
        kind="UNKNOWN",
        verdict="UNKNOWN",
        source_references=['FIR (DRIVER_A): "q"', "Meas"],
        evidence_ids=["ev_nonexistent_999"],
        summary="Bad ref",
    )
    bad_prov_issues = critic.validate_provenance_integrity(
        AgentState(case_id="EVAL_PROV", findings=[bad_ref_finding])
    )
    cases.append(
        CaseCheckOutcome(
            case_id="evidence_detects_dangling_reference",
            passed=any("ev_nonexistent_999" in msg for msg in bad_prov_issues),
            expected="Provenance error referencing ev_nonexistent_999",
            actual=bad_prov_issues[0] if bad_prov_issues else "none",
        )
    )

    passed_total = sum(1 for c in cases if c.passed)
    return CategoryEvaluationResult(
        category="EVIDENCE_ENGINE",
        title="4. Evidence Engine (Conflict, Unknown & Provenance Validation)",
        measurement_type="DETERMINISTIC_CHECK",
        total_cases=len(cases),
        passed_cases=passed_total,
        failed_cases=len(cases) - passed_total,
        primary_rate_pct=_pct(passed_total, len(cases)),
        sub_metrics=[
            MetricAccuracy(name="Deterministic Evidence Rule Pass Rate", hits=passed_total, total=len(cases), rate_pct=_pct(passed_total, len(cases)), kind="DETERMINISTIC_PASS_RATE"),
        ],
        cases=cases,
        notes=["Verifies conflict detection, AT_IMPACT safeguard, attribution matching, and provenance integrity."],
    )


def _evaluate_agent(*, cache_only: bool) -> CategoryEvaluationResult:
    cases: list[CaseCheckOutcome] = []

    prev_cache_only = os.environ.get("CACHE_ONLY")
    if cache_only:
        os.environ["CACHE_ONLY"] = "true"
    try:
        with tempfile.TemporaryDirectory() as tmp:
            runs_dir = Path(tmp) / "runs"

            # 1. Full deterministic investigation on CASE_02
            run_02 = investigator.run(CASES_DIR / "case_02.json", planner_mode="deterministic", runs_dir=runs_dir)
            case_02_ok = (
                run_02.status == "COMPLETED"
                and run_02.route is not None
                and run_02.route.route == "ROUTE_TO_SIU_ADJUSTER"
                and len(run_02.findings) == 1
                and run_02.critic_issues == []
            )
            cases.append(
                CaseCheckOutcome(
                    case_id="agent_case_02_full_deterministic_run",
                    passed=case_02_ok,
                    expected="COMPLETED -> ROUTE_TO_SIU_ADJUSTER (0 critic issues)",
                    actual=f"{run_02.status} -> {run_02.route.route if run_02.route else None} (issues={len(run_02.critic_issues)})",
                )
            )

            # 2. CASE_03 intentional skip & missing-evidence request generation
            run_03 = investigator.run(CASES_DIR / "case_03.json", planner_mode="deterministic", runs_dir=runs_dir)
            case_03_ok = (
                run_03.status == "COMPLETED"
                and run_03.action_outcomes.get("run_physics") == "SKIPPED"
                and run_03.action_outcomes.get("run_vision") == "SKIPPED"
                and len(run_03.drafted_requests) == len(run_03.gaps) > 0
            )
            cases.append(
                CaseCheckOutcome(
                    case_id="agent_case_03_skip_and_gap_drafting",
                    passed=case_03_ok,
                    expected="COMPLETED with SKIPPED physics/vision and drafted gap requests",
                    actual=f"{run_03.status}, phys={run_03.action_outcomes.get('run_physics')}, drafts={len(run_03.drafted_requests)}/{len(run_03.gaps)}",
                )
            )
    finally:
        if prev_cache_only is None:
            os.environ.pop("CACHE_ONLY", None)
        else:
            os.environ["CACHE_ONLY"] = prev_cache_only

    # 3. Dependency validation rejects premature compare_claim & finish
    empty_state = AgentState(case_id="EVAL_DEPS")
    dep_check = planner.validate_action(empty_state, "compare_claim")
    finish_check = planner.validate_action(empty_state, "finish")
    cases.append(
        CaseCheckOutcome(
            case_id="agent_dependency_enforcement_compare_and_finish",
            passed=(not dep_check.valid and not finish_check.valid),
            expected="Reject premature compare_claim & finish",
            actual=f"compare_valid={dep_check.valid} ({dep_check.error}), finish_valid={finish_check.valid}",
        )
    )

    # 4. Failed required module NEVER produces COMPLETED
    failed_state = AgentState(
        case_id="EVAL_FAIL_STATUS",
        action_outcomes={"run_extraction": "FAILED", "score_risk": "COMPLETED", "route_case": "COMPLETED"},
        failed_actions=["run_extraction"],
        completed_actions=["score_risk", "route_case"],
    )
    eval_fail = critic.evaluate_state(failed_state)
    fail_status, _ = investigator.determine_run_status(failed_state, eval_fail)
    cases.append(
        CaseCheckOutcome(
            case_id="agent_no_silent_success_after_extraction_failure",
            passed=(fail_status == "FAILED" and eval_fail.passed is False),
            expected="FAILED status + critic failed",
            actual=f"status={fail_status}, critic_passed={eval_fail.passed}",
        )
    )

    passed_total = sum(1 for c in cases if c.passed)
    return CategoryEvaluationResult(
        category="AGENT",
        title="5. Agent Orchestration (Action Selection, Skips, Failures & Dependencies)",
        measurement_type="DETERMINISTIC_CHECK",
        total_cases=len(cases),
        passed_cases=passed_total,
        failed_cases=len(cases) - passed_total,
        primary_rate_pct=_pct(passed_total, len(cases)),
        sub_metrics=[
            MetricAccuracy(name="Deterministic Agent Orchestration Pass Rate", hits=passed_total, total=len(cases), rate_pct=_pct(passed_total, len(cases)), kind="DETERMINISTIC_PASS_RATE"),
        ],
        cases=cases,
        notes=["Executes live Case 02/03 deterministic runs in isolated temp storage plus dependency/failure checks."],
    )


def _evaluate_risk_and_routing() -> CategoryEvaluationResult:
    cases: list[CaseCheckOutcome] = []

    # 1. Score arithmetic + cap + duplicate prevention + unconfirmed exclusion
    scored_b = risk_engine.score_risk(
        "DRIVER_B",
        indicators=[
            {"id": "POLICY_NEW", "source": "insurer_records", "status": "CONFIRMED"},
            {"id": "POLICY_NEW", "source": "insurer_records", "status": "CONFIRMED"},
            {"id": "PRIOR_REAR_END_CLAIMS", "source": "insurer_records", "status": "CONFIRMED"},
            {"id": "ABRUPT_STOP_NO_HAZARD", "source": "dashcam_events", "status": "CONFIRMED"},
            {"id": "PRE_EXISTING_DAMAGE", "source": "insurer_records", "status": "UNCONFIRMED"},
        ],
    )
    risk_ok = (
        scored_b.score == 75
        and len(scored_b.included) == 3
        and any(ind.reason == "DUPLICATE_INDICATOR" for ind in scored_b.excluded)
        and any(ind.reason == "STATUS_UNCONFIRMED" for ind in scored_b.excluded)
    )
    cases.append(
        CaseCheckOutcome(
            case_id="risk_arithmetic_duplicate_and_unconfirmed_exclusion",
            passed=risk_ok,
            expected="score=75, 3 included, duplicate + unconfirmed excluded",
            actual=f"score={scored_b.score}, included={len(scored_b.included)}, excluded={len(scored_b.excluded)}",
        )
    )

    # 2. Party isolation
    scored_a = risk_engine.score_risk("DRIVER_A", indicators=[])
    cases.append(
        CaseCheckOutcome(
            case_id="risk_party_isolation",
            passed=scored_a.score == 0 and scored_b.score == 75,
            expected="DRIVER_A=0, DRIVER_B=75",
            actual=f"DRIVER_A={scored_a.score}, DRIVER_B={scored_b.score}",
        )
    )

    # 3. Routing thresholds & human review invariant
    route_siu = routing_engine.route_case(scores={"DRIVER_A": 0, "DRIVER_B": 60})
    route_fast = routing_engine.route_case(scores={"DRIVER_A": 10, "DRIVER_B": 0}, has_conflict=False, critical_inputs_missing=[], damage_match="FULL")
    route_std = routing_engine.route_case(scores={"DRIVER_A": 0, "DRIVER_B": 0}, has_conflict=True)
    routing_ok = (
        route_siu.route == "ROUTE_TO_SIU_ADJUSTER"
        and route_fast.route == "RECOMMEND_FAST_TRACK_SETTLEMENT_REVIEW"
        and route_std.route == "STANDARD_ADJUSTER_REVIEW"
        and route_siu.human_review_required is True
        and route_siu.final_claim_decision is None
    )
    cases.append(
        CaseCheckOutcome(
            case_id="routing_thresholds_and_human_review_lock",
            passed=routing_ok,
            expected="SIU (>=60), FAST_TRACK (<30 clean), STANDARD (conflict)",
            actual=f"{route_siu.route} / {route_fast.route} / {route_std.route}",
        )
    )

    passed_total = sum(1 for c in cases if c.passed)
    return CategoryEvaluationResult(
        category="RISK_AND_ROUTING",
        title="6. Risk Scoring & Routing (Deterministic Rules)",
        measurement_type="DETERMINISTIC_CHECK",
        total_cases=len(cases),
        passed_cases=passed_total,
        failed_cases=len(cases) - passed_total,
        primary_rate_pct=_pct(passed_total, len(cases)),
        sub_metrics=[
            MetricAccuracy(name="Deterministic Risk & Routing Pass Rate", hits=passed_total, total=len(cases), rate_pct=_pct(passed_total, len(cases)), kind="DETERMINISTIC_PASS_RATE"),
        ],
        cases=cases,
        notes=["Verifies exact risk weights, party isolation, duplicate rejection, and human-review routing boundaries."],
    )


def _evaluate_report(*, cache_only: bool) -> CategoryEvaluationResult:
    cases: list[CaseCheckOutcome] = []

    saved_02 = BACKEND_DIR / "data" / "runs" / "CASE_02.json"
    saved_03 = BACKEND_DIR / "data" / "runs" / "CASE_03.json"

    for label, run_path in (("report_case_02_integrity", saved_02), ("report_case_03_missing_disclosure", saved_03)):
        if not run_path.is_file():
            cases.append(
                CaseCheckOutcome(
                    case_id=label,
                    passed=False,
                    expected="Saved run fixture exists and passes PDF integrity",
                    actual=f"Missing {run_path.name}",
                )
            )
            continue
        run_obj = AgentRun.model_validate_json(run_path.read_text(encoding="utf-8"))
        pdf_bytes = report_service._render_pdf_bytes(run_obj)
        report_service.verify_report_integrity(pdf_bytes, run_obj)
        text = " ".join(
            " ".join((p.extract_text() or "") for p in PdfReader(io.BytesIO(pdf_bytes)).pages).split()
        )
        has_review_banner = "PRELIMINARY - HUMAN REVIEW REQUIRED" in text and "Human Review Required: True" in text
        has_not_run = True if run_obj.physics is None or run_obj.physics.status != "NOT_RUN" else "Status: NOT_RUN" in text
        cases.append(
            CaseCheckOutcome(
                case_id=label,
                passed=has_review_banner and has_not_run,
                expected="verify_report_integrity pass + human-review banner + missing-data disclosure",
                actual=f"review_banner={has_review_banner}, not_run_disclosed={has_not_run}",
            )
        )

    # Fresh run PDF provenance check
    prev_cache_only = os.environ.get("CACHE_ONLY")
    if cache_only:
        os.environ["CACHE_ONLY"] = "true"
    try:
        with tempfile.TemporaryDirectory() as tmp:
            fresh_02 = investigator.run(CASES_DIR / "case_02.json", planner_mode="deterministic", runs_dir=Path(tmp) / "runs")
            pdf_bytes = report_service._render_pdf_bytes(fresh_02)
            report_service.verify_report_integrity(pdf_bytes, fresh_02)
            text = " ".join(
                " ".join((p.extract_text() or "") for p in PdfReader(io.BytesIO(pdf_bytes)).pages).split()
            )
            trace_ok = "Evidence Provenance Registry" in text and "Evidence References (IDs):" in text
            cases.append(
                CaseCheckOutcome(
                    case_id="report_fresh_run_provenance_traceability",
                    passed=trace_ok,
                    expected="Evidence Provenance Registry & Evidence References (IDs) rendered",
                    actual=f"trace_ok={trace_ok}",
                )
            )
    finally:
        if prev_cache_only is None:
            os.environ.pop("CACHE_ONLY", None)
        else:
            os.environ["CACHE_ONLY"] = prev_cache_only

    passed_total = sum(1 for c in cases if c.passed)
    return CategoryEvaluationResult(
        category="REPORT",
        title="7. PDF Report (Numeric Integrity, Provenance & Disclosure)",
        measurement_type="DETERMINISTIC_CHECK",
        total_cases=len(cases),
        passed_cases=passed_total,
        failed_cases=len(cases) - passed_total,
        primary_rate_pct=_pct(passed_total, len(cases)),
        sub_metrics=[
            MetricAccuracy(name="Deterministic PDF Report Check Pass Rate", hits=passed_total, total=len(cases), rate_pct=_pct(passed_total, len(cases)), kind="DETERMINISTIC_PASS_RATE"),
        ],
        cases=cases,
        notes=["Verifies pypdf numeric cross-checks, provenance traceability sections, NOT_RUN disclosure, and review lock."],
    )


def run_evaluation(*, cache_only: bool = True) -> EvaluationReport:
    """Run all 7 CrashSentinelAI evaluation modules reproducibly and return structured metrics."""
    doc_cat, doc_errs, fir_langs = _evaluate_document_extraction(cache_only=cache_only)
    vis_cat, vis_errs, vis_total, vis_unclear = _evaluate_vision_analysis(cache_only=cache_only)
    phys_cat = _evaluate_physics()
    ev_cat = _evaluate_evidence_engine()
    agent_cat = _evaluate_agent(cache_only=cache_only)
    risk_cat = _evaluate_risk_and_routing()
    report_cat = _evaluate_report(cache_only=cache_only)

    categories = [
        doc_cat,
        vis_cat,
        phys_cat,
        ev_cat,
        agent_cat,
        risk_cat,
        report_cat,
    ]

    merged_errs: Counter[str] = Counter(doc_errs)
    merged_errs.update(vis_errs)
    error_summaries: list[ErrorCategorySummary] = []
    for code, count in merged_errs.most_common():
        if count <= 0:
            continue
        cat_label = "VISION_ANALYSIS" if code.startswith("VISION_") else "DOCUMENT_EXTRACTION"
        error_summaries.append(
            ErrorCategorySummary(
                code=code,
                category=cat_label,
                count=count,
                description=_ERROR_DESCRIPTIONS.get(code, code),
            )
        )

    total_cases = sum(c.total_cases for c in categories)
    passed_cases = sum(c.passed_cases for c in categories)
    failed_cases = sum(c.failed_cases for c in categories)

    all_cases = [case for cat in categories for case in cat.cases]
    model_cases = [c for c in all_cases if c.check_kind == "MODEL_BENCHMARK"]
    det_cases = [c for c in all_cases if c.check_kind == "DETERMINISTIC_CHECK"]

    model_total = len(model_cases)
    model_passed = sum(1 for c in model_cases if c.passed)
    det_total = len(det_cases)
    det_passed = sum(1 for c in det_cases if c.passed)

    fir_gt_raw = json.loads(FIR_GROUND_TRUTH_PATH.read_text(encoding="utf-8"))
    fir_count = len(fir_gt_raw.get("samples", []))
    case_fixtures = sorted(p.name for p in CASES_DIR.glob("*.json")) if CASES_DIR.is_dir() else []

    known_limitations: list[str] = [
        f"Small synthetic benchmark size: {fir_count} multilingual FIR texts and {vis_total} public-sample photos; metrics indicate prototype behavior rather than production statistical significance.",
        f"Vision left/right orientation errors observed: {vis_errs.get('VISION_LEFT_RIGHT_CONFUSION', 0)} case(s) confused mirror sides (e.g., left_front vs right_front).",
        f"Vision severity +1 overestimation observed: {vis_errs.get('VISION_SEVERITY_OVERESTIMATION', 0)} case(s) rated minor/moderate damage one tier higher than manual ground truth.",
        "Model self-reported confidence (e.g. 0.95-1.00) is uncalibrated and excluded from all accuracy metrics; all vision outputs remain UNVERIFIED.",
        "Skid-to-speed physics assumes level road geometry and constant tire-road friction unless measured friction is explicitly provided.",
    ]

    return EvaluationReport(
        generated_at=datetime.now(timezone.utc).isoformat(),
        evaluation_mode="CACHE_ONLY_REPRODUCIBLE" if cache_only else "LIVE_API",
        total_cases=total_cases,
        passed_cases=passed_cases,
        failed_cases=failed_cases,
        model_benchmark_cases=model_total,
        model_benchmark_passed=model_passed,
        deterministic_check_cases=det_total,
        deterministic_check_passed=det_passed,
        dataset_composition=DatasetComposition(
            fir_sample_count=fir_count,
            fir_languages=fir_langs,
            vision_sample_count=vis_total,
            vision_unclear_count=vis_unclear,
            case_fixtures=case_fixtures,
            ground_truth_files=[
                "backend/data/evaluation/fir_ground_truth.json",
                "backend/data/vision_samples/labels.json",
            ],
        ),
        categories=categories,
        error_categories=error_summaries,
        known_limitations=known_limitations,
        separation_notice=(
            "Model Accuracy benchmarks (Document Extraction & Vision Analysis against manually labelled ground truth) "
            "are strictly separated from Deterministic Check pass rates (Physics, Evidence Engine, Agent Orchestration, Risk & Routing, PDF Report). "
            "Model self-reported confidence is never counted as accuracy."
        ),
    )
