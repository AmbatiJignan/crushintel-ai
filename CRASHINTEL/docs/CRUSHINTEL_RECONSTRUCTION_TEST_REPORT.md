# CRUSHINTEL AI — Automated & Live Integration Test Report

**Date:** 2026-12-11
**Verification Status Definitions:**
- **PASSED:** Executed against real code after the final edit with all assertions succeeding.
- **MOCKED:** Deterministic unit/API integration tests using synthetic images or stubbed AI clients.
- **LIVE_GEMINI:** Uncached live API calls to `gemini-3.5-flash-lite` (with automatic `gemini-2.5-flash` fallback) using genuine crash photographs in `backend/data/vision_samples/`.

---

## 1. Authoritative Backend Automated Suite (`pytest -q`)

Executed after final backend edits (`run_store.py`, `schemas/reconstruction.py`, `evidence_reasoner.py`, `reconstruction_service.py`, `vision_service.py`):
- **Command:** `python -m pytest -q` (run outside restricted sandbox due to `TestClient` loopback socketpairs)
- **Result:** **124 PASSED, 0 FAILED, 8 warnings** in `17.46s`.
- **Classification:** Mix of **PASSED** (pure physics, risk, routing, schema v2.0.0) and **MOCKED** (API/vision unit suites using mock Gemini clients & deterministic planner).

### Coverage Highlights
| Suite | Cases | Classification | Verified Scope |
| :--- | :--- | :--- | :--- |
| `tests/test_reconstruction_v2.py` | 5 passed | **PASSED** (unit) | TC1 Rear-end (10s default, `CALCULATED` speed, `HIGH` support), TC2 Side/angled (8s, 2+ scenarios, `-X`/`+X` yaw), TC3 Sideswipe + multi-photo deduplication (9s), TC4 Insufficient blurry photo (`INSUFFICIENT_DATA`, `undetermined_illustrative`, no reverse driving), TC5 Role-reversal conflict detection (`LIMITED EVIDENCE SUPPORT`). |
| `tests/test_uploaded_pipeline.py` | 9 passed | **MOCKED** (`TestClient`) | Uploaded case E2E PDF FIR + 3D screenshot export (`coordinate_system`, 6-stage timeline, `CALCULATED` pre-braking speed), 5-scenario matrix (`rear_end`, `side_impact` x3, `insufficient_evidence`), scanned image PDF OCR & corrupt file guards, Case A–E isolation matrix (left `+X` vs right `-X` attachment coordinates, road selection, yaw). |
| `tests/test_vision.py`, `test_physics.py`, `test_agent.py`, `test_agent_api.py`, `test_report.py`, `test_cases.py`, `test_risk.py`, `test_routing.py` | 110 passed | **PASSED / MOCKED** | Schema provenance, GLB mesh/cache/retry (`call_count == 2` contract), risk scoring, routing, PDF fidelity. |

---

## 2. Live Uncached Gemini Vision & End-to-End Integration Tests (`gemini-3.5-flash-lite`)

Executed uncached against real crash sample photographs in `backend/data/vision_samples/` with live `GEMINI_API_KEY` (`CACHE_ONLY=false`):

| Test Scenario | Uploaded Inputs | Status | Observed Live Gemini & Solver Output |
| :--- | :--- | :--- | :--- |
| **Single Photo — Rear Damage** | `Car_crash_rear.jpg` (`vehicle_a`) | **PASSED** (`LIVE_GEMINI`) | `COMPLETED`, `damage_zone='rear_bumper'`, `vehicle_view='three_quarter_rear_left'`, `severity='severe'`, `observed_vehicle_type='suv'`. |
| **Single Photo — Front Damage** | `Car_Crash_front.jpg` (`vehicle_b`) | **PASSED** (`LIVE_GEMINI`) | `COMPLETED`, `damage_zone='front_bumper'`, `additional_zones=['right_front','left_front']`, `vehicle_view='front'`, `severity='severe'`, `comps=6`. |
| **Live Case A (Rear-End)** | `Car_crash_rear.jpg` (A) + `Car_Crash_front.jpg` (B) + 16m skid + rear-end desc on Highway | **PASSED** (`LIVE_GEMINI`) | `CI-2026-0012` & browser `CI-2026-0016`: `status='READY'`, `road_id='nh-main-corridor'`, `impact_type='rear_end'`, `support_level='HIGH EVIDENCE SUPPORT'`, `conflicts=[]`, `zones_a=['rear_bumper']`, `zones_b=['front_bumper']`. |
| **Live Case B (Conflicting Door Claim vs Rear/Front Photos)** | `c2_grey_suv.jpg` (A) + `c2_teal_sedan.jpg` (B) + *"struck the side door"* desc | **PASSED** (`LIVE_GEMINI`) | `CI-2026-0013`: Gemini detected `zones_a=['rear_bumper']`, `zones_b=['left_front']`; secondary reasoner flagged `"Description vs Photo conflict: description indicates a side/door impact, yet uploaded photos show strictly rear/front damage."`, `support_level='LIMITED EVIDENCE SUPPORT'`. |
| **Live Case C (Insufficient Evidence / Blurry Photo)** | Synthetic blurred `(320x400)` JPEG + empty description | **PASSED** (`LIVE_GEMINI`) | `CI-2026-0014`: `reconstruction_status='INSUFFICIENT_DATA'`, `impact_type='undetermined_illustrative'`, `support_level='INSUFFICIENT EVIDENCE'`. No fabricated damage or speed. |
| **Live Case D (Role-Reversal Conflict)** | `Car_crash_rear.jpg` (A) + `Car_Crash_front.jpg` (B) + *"Fortuner struck Mercedes from behind"* | **PASSED** (`LIVE_GEMINI`) | `CI-2026-0015`: Flagged `"Role reversal conflict: description states Vehicle A struck Vehicle B..."`, `support_level='LIMITED EVIDENCE SUPPORT'`. |
| **Live Case E (Persistence Across Reload / Store Reset)** | Fresh `RunStore` instance + DB reload of `CI-2026-0012` and browser reload of `CI-2026-0016` | **PASSED** | Restored identical `case_id`, `impact_type`, and `damage_observations` from persisted storage without re-calling Gemini. |
| **Resilience Finding Resolved During Test** | Rapid burst of 7 uncached calls hit transient `429 ClientError` / `503 ServerError` on preview lite model | **FIXED & PASSED** | Updated `_call_gemini_with_retry` in `vision_service.py` to retry rate-limit (`429`/`RESOURCE_EXHAUSTED`) and server/connection errors with `gemini-2.5-flash` fallback (`allow_model_fallback=(client is None)`). Verified `Car_crash_rear.jpg` returns `COMPLETED` immediately afterward. |

---

## 3. Authoritative Frontend Suite (`tsc`, `verifyCityWorld.ts`, `vite build`)

Executed in `CRASHINTEL/3d-crashworld (2)/3d-crashworld/` **after all final TypeScript & Three.js edits**:
- `npm run lint` (`tsc --noEmit`): **PASSED** (0 errors).
- `npm test` (`node scripts/runTests.mjs`): **PASSED** (all 11 city, road network, physics, navigation, GLB Left/Right damage mapping, 8/9/10s timeline, scenario switching, and multi-case isolation suites passed).
- `npm run build` (`tsc -b && vite build`): **PASSED** in `14.57s` (`2837 modules transformed`, cleanly chunked bundle under `dist/`).

---

## 4. Remaining Limitations Explicitly Disclosed
- Live Gemini planner mode (`DEMO_MODE=false`) executes one LLM roundtrip per investigation step (~10 calls/case); interactive browser testing runs `PLANNER_MODE=deterministic` paired with live uncached Gemini Vision (`CACHE_ONLY=false`), keeping total live analysis latency responsive while preserving AI image inspection.
- No ground-truth EDR / total-station laser scan dataset is attached to sample photos; kinetic speeds without skid measurements remain `ASSUMED` and illustrative.
