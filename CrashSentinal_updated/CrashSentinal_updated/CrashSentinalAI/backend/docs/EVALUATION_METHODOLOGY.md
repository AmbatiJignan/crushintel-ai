# CrashSentinelAI Evaluation Methodology

## Purpose & Design Principles

CrashSentinelAI separates **real-world empirical model accuracy** from **deterministic rule & invariant pass rates**.

1. **No Fabricated Metrics**: Every reported number is computed directly at evaluation time by `backend/app/services/evaluation_service.py` from manually labelled ground-truth files and deterministic module invocations.
2. **Model Self-Reported Confidence Is Not Accuracy**: Gemini self-reported confidence values on `VisionObservation` are logged strictly as uncalibrated diagnostic context and never used to score correctness. Notice that the vision benchmark records confidence values near `0.95-1.00` even on misclassified zones/severities.
3. **Strict Separation of Benchmark Types**:
   - **Model Accuracy Benchmarks (`MODEL_ACCURACY`)**: Evaluated against manually authored ground truth (`backend/data/evaluation/fir_ground_truth.json` and `backend/data/vision_samples/labels.json`) using cached Gemini outputs (`CACHE_ONLY=true`) for reproducibility.
   - **Deterministic Check Suites (`DETERMINISTIC_CHECK`)**: Verify mathematical formulas, boundary rejection, safety locks, provenance linking, risk/routing logic, agent dependency gates, and PDF numeric integrity. Passing 100% of deterministic checks measures engineering invariant compliance, not real-world ML accuracy.

## Evaluation Categories

| # | Category | Measurement Type | What Is Evaluated | Ground Truth / Source |
|---|----------|------------------|-------------------|-----------------------|
| 1 | **Document Extraction** | `MODEL_ACCURACY` | Party attribution, speed extraction, speed reference (`BEFORE_BRAKING`, `AT_IMPACT`, `UNSPECIFIED`), unit normalization (`km/h`, `mph`), verbatim `quote_verified`, EN/HI/TE performance, missing/empty input rejection | `backend/data/evaluation/fir_ground_truth.json` (6 synthetic FIR texts) + deterministic unit checks |
| 2 | **Vision Analysis** | `MODEL_ACCURACY` | Primary damage-zone exact accuracy, any-zone overlap, severity exact & ±1 near-hit, `unclear` image classification, left/right mirror confusion, `+1` severity overestimation, `vehicle_label` & `UNVERIFIED` lock | `backend/data/vision_samples/labels.json` (11 public-sample photos) |
| 3 | **Physics Solver** | `DETERMINISTIC_CHECK` | Skid-to-speed formula tolerance, `ft -> m` conversion (`0.3048`), missing skid/owner/unknown-road/unsupported-road `NOT_RUN`, negative/invalid measurement rejection, speed-reference & friction assumption tags | Deterministic bounds & closed-form reference math |
| 4 | **Evidence Engine** | `DETERMINISTIC_CHECK` | Conflict detection vs consistent speed, blocking `AT_IMPACT` false conflicts, blocking mismatched vehicle attribution, critic rejection of dangling `evidence_id` references | `tools.compare_claim` & `critic.validate_provenance_integrity` |
| 5 | **Agent Orchestration** | `DETERMINISTIC_CHECK` | Valid execution on `CASE_02` and `CASE_03` (`SKIPPED` physics/vision, gap requests), `planner._validate_decision` dependency enforcement, `FAILED` status propagation on required tool failure | `investigator.run`, `planner`, `critic` |
| 6 | **Risk & Routing** | `DETERMINISTIC_CHECK` | Exact weight arithmetic, `UNCONFIRMED`/`REJECTED` & duplicate indicator exclusion, party isolation, threshold routing (`>=60` SIU, `30..59`/conflicts/gaps Standard, `<30` clean Fast-Track), `human_review_required=True` lock | `risk_engine.score_risk` & `routing_engine.route_case` |
| 7 | **PDF Report** | `DETERMINISTIC_CHECK` | `verify_report_integrity` numeric verification via `pypdf`, `Evidence Provenance Registry` traceability, `NOT_RUN` missing-data disclosure, `PRELIMINARY - HUMAN REVIEW REQUIRED` status | `report_service._render_pdf_bytes` |

## Known Limitations

- **Small Benchmark Sample Size**: 6 synthetic FIR texts (4 English, 1 Hindi, 1 Telugu) and 11 public-sample vehicle photos demonstrate prototype behavior and failure modes rather than production statistical significance.
- **Vision Orientation & Calibration**: Mirror left/right confusion (e.g., `left_front` vs `right_front`) and systematic `+1` severity overestimation occur on cached samples with high self-reported confidence. All vision outputs stay `OBSERVED` / `UNVERIFIED`.
- **Physics Assumptions**: Skid-to-speed assumes level road geometry and constant friction unless measured coefficients are supplied; unknown or unsupported road conditions explicitly return `NOT_RUN`.

## How to Run

### Backend CLI
```bash
cd backend
python -m scripts.run_evaluation
```

### API Endpoint
`GET /api/evaluation?cache_only=true`

### Automated Test Suite
```bash
cd backend
pytest tests/test_evaluation.py -q
```
