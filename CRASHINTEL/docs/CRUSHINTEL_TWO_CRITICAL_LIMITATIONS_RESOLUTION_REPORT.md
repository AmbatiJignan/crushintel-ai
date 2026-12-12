# CRUSHINTEL — Two Critical Limitations Resolution Report

**Date:** 2026-12-10  
**Status Legend:**  
`PASS` = Actually tested and successful | `FAIL` = Tested and unsuccessful | `MOCKED` = Tested using simulated responses | `NOT TESTED` = Not executed | `BLOCKED` = Could not execute due to missing credentials or dependencies

*(Where detailed distinctions apply for Limitation 1 tests, test labels `LIVE_GEMINI_TEST`, `MOCKED_GEMINI_TEST`, `LIVE_PDF_EXTRACTION_TEST`, and `MOCKED_PDF_TEST` are reported alongside the mandatory status.)*

---

## 1. Original Problems Identified
1. **Limitation 1 — Live Gemini AI & Scanned PDF Extraction/OCR:**
   - Previous automated backend tests mocked Gemini calls (`extract_facts` and `analyze_image`).
   - `document_service.extract_text_from_pdf()` extracted embedded digital PDF text via `pypdf`, but lacked OCR support for image-only scanned PDFs (returning empty text with manual-review warning only).
   - `vision_service._call_gemini_with_retry()` and `document_service._call_gemini_with_retry()` retried immediately without delay under rapid burst calls.
   - `run_store._build_case_input_from_db_case()` inherited SQLite default `data_origin="SYNTHETIC"`, causing uploaded-case PDF exports to label real uploaded cases as `PUBLIC-SAMPLE DEMO DATA`.
2. **Limitation 2 — Actual Browser-Based 3D Reconstruction Validation:**
   - Needed complete end-to-end Chrome validation creating a **brand-new uploaded case** from two actual crash photos + FIR PDF, verifying live case-specific reconstruction JSON, both original GLBs grounded across all 6 timeline stages & 10 cameras, evidence comparison, and inspecting the **actual exported PDF bytes/embedded images** on disk.

---

## 2. Root Cause of Each Problem
- **Scanned PDF OCR Gap:** `pypdf.PdfReader.pages[i].extract_text()` returns `""` on raster-image PDFs; `extract_text_from_pdf()` did not extract `page.images` or invoke Gemini Vision transcription.
- **Transient Rate-Limit Sensitivity:** `_call_gemini_with_retry` looped immediately with `0s` pause on HTTP 429/503 transient errors during consecutive rapid calls.
- **PDF Origin Banner Misclassification:** `Case.data_origin` defaults to `"SYNTHETIC"` (expected on `POST /api/cases` creation by existing `test_cases.py`), so `case.data_origin or "USER_UPLOADED"` preserved `"SYNTHETIC"` even when evidence files were uploaded.

---

## 3. Files Modified
- [document_service.py](file:///C:/CRASHINTEL/BACKEND/CrashSentinal_updated%20(2)/CrashSentinal_updated/CrashSentinalAI/backend/app/services/document_service.py) — Added `_ocr_page_images()` + Gemini Vision OCR fallback in `extract_text_from_pdf()`, explicit offline/missing-key diagnostics, and `0.8s`/`1.6s` backoff on retry.
- [vision_service.py](file:///C:/CRASHINTEL/BACKEND/CrashSentinal_updated%20(2)/CrashSentinal_updated/CrashSentinalAI/backend/app/services/vision_service.py) — Added `0.8s`/`1.6s` backoff on `_call_gemini_with_retry()`.
- [run_store.py](file:///C:/CRASHINTEL/BACKEND/CrashSentinal_updated%20(2)/CrashSentinal_updated/CrashSentinalAI/backend/app/agents/run_store.py) — Marked DB runs with uploaded evidence as `data_origin="USER_UPLOADED"`.
- [report_service.py](file:///C:/CRASHINTEL/BACKEND/CrashSentinal_updated%20(2)/CrashSentinal_updated/CrashSentinalAI/backend/app/services/report_service.py) — Printed `DATA ORIGIN: USER-UPLOADED CASE EVIDENCE` when `data_origin == "USER_UPLOADED"` while preserving `SYNTHETIC` demo banners.
- [test_uploaded_pipeline.py](file:///C:/CRASHINTEL/BACKEND/CrashSentinal_updated%20(2)/CrashSentinal_updated/CrashSentinalAI/backend/tests/test_uploaded_pipeline.py) — Added `test_scanned_image_pdf_ocr_and_corrupt_file_error_handling()` and verified uploaded-case PDF origin banner.

---

## 4. Gemini API Live Testing Results
- **Credential Loading & Model Check (`scratch/live_ai_validation.py`):** **`PASS` (`LIVE_GEMINI_TEST`)** — Loaded `GEMINI_API_KEY` from backend `.env` without exposing secret values; configured model `gemini-3.5-flash-lite` authenticated and returned structured Pydantic responses (`cached=False`).
- **Missing Credential / Cache-Only Error Handling:** **`PASS`** — Verified `GEMINI_API_KEY is not configured for OCR` and `Vision analysis failed: ...` diagnostics via `test_scanned_image_pdf_ocr_and_corrupt_file_error_handling`.
- **Mocked Pytest Suite (`tests/test_uploaded_pipeline.py`):** **`MOCKED` (`MOCKED_GEMINI_TEST`)** — All mocked pipeline scenarios passed (`pytest -q`).

---

## 5. Real Accident Image Analysis Results
- **Live Uncached Vision (`Car_crash_rear.jpg`, `vehicle_a`) — `PASS` (`LIVE_GEMINI_TEST`):**
  - `extraction_status="COMPLETED"`, `cached=False`, `damage_zone="rear_bumper"`, `additional_zones=["left_rear", "left_door"]`, `severity="severe"`, `model_confidence=0.98`.
  - Description: *"The rear bumper is detached and hanging, with significant dents visible on the left rear quarter panel and left side."*
- **Live Uncached Vision (`Car_Crash_front.jpg`, `vehicle_b`) — `PASS` (`LIVE_GEMINI_TEST`):**
  - `extraction_status="COMPLETED"`, `cached=False`, `damage_zone="front_bumper"`, `additional_zones=["left_front", "right_front"]`, `severity="severe"`, `model_confidence=0.98`.
  - Description: *"The front bumper, hood, and front body panels show severe damage and deformation."*
- **Corrupt / Undersized Images & Invalid Uploads:** **`PASS`** — Corrupt JPEG, `< 200x200` JPEG, and `malware.exe` binary upload rejected cleanly (`FAILED` / `HTTP 400 INVALID_FILE_TYPE`).

---

## 6. PDF Extraction and OCR Results
- **Digital Text FIR PDF (`LIVE_PDF_EXTRACTION_TEST`) — `PASS`:** Extracted `258` chars cleanly page-by-page; `extract_facts` parsed `DRIVER_A` (`10.0 km/h`, `rear_bumper`, `quote_verified=True`) and `DRIVER_B` (`46.0 km/h`, `front_bumper`, `quote_verified=True`).
- **Scanned Image-Only Raster PDF (`LIVE_PDF_EXTRACTION_TEST` + `LIVE_GEMINI_TEST`) — `PASS`:**
  - Verified raw `pypdf` text length = `0`, embedded image count = `1`.
  - Gemini Vision OCR transcribed `[Page 1 (OCR)]` (`160` chars verbatim) -> `extract_facts` parsed `DRIVER_A` (`0.0 km/h`, `AT_IMPACT`, `rear_bumper`, `quote_verified=True`) and `DRIVER_B` (`52.0 km/h`, `BEFORE_BRAKING`, `front_bumper`, `quote_verified=True`).
- **Mocked Scanned PDF & Corrupt PDF (`MOCKED_PDF_TEST`) — `MOCKED` / `PASS`:** Unit tests verified OCR path with mock client plus `"Failed to read PDF"` on malformed `%PDF` bytes.
- **Note on Rasterized Vector Scans (no embedded XObject `page.images`):** **`NOT TESTED` / `BLOCKED`** (requires `pdf2image`/`poppler` or `PyMuPDF`; current OCR operates on embedded raster page images `page.images`).

---

## 7. Actual Browser Testing Results — `PASS`
- Created brand-new uploaded case **`CI-2026-0004`** (`NH-16 Open Corridor Mile 4`, `NH-16 Highway Corridor`, `Dry Asphalt`, `18 m` skid length) in live Chrome (`http://127.0.0.1:5174/`) connected to live FastAPI (`http://127.0.0.1:8000/`).
- Uploaded `fortuner_rear.jpg`, `mercedes_front.jpg`, and `fir_sample.pdf`; executed real Gemini Vision + FIR extraction + LangGraph (`GET /api/runs/4/reconstruction`).
- **Console Errors:** `0` | **Failed Network Requests:** `0` out of all session requests.

---

## 8. Vehicle Positioning Results — `PASS`
- Original `fortuner_legender.glb` and `mercedes_gls_580.glb` loaded via HTTP `200`, rendered grounded on open NH-16 asphalt (`nh-main-corridor` at `t=0.16`) away from any overhead viaduct, with zero floating, zero road penetration, and zero building overlap.
- Claimed vs calculated telemetry preserved strictly (`Fortuner`: `10 km/h` `USER_PROVIDED` / skid `UNKNOWN`; `Mercedes`: `46 km/h` `USER_PROVIDED` / `47.8-60.5 km/h` `CALCULATED`).

---

## 9. Six-Stage Timeline Results — `PASS`
All 6 timeline stages verified in paused scrubbing/clicking and playback on `CI-2026-0004`:
1. Stage 1 — Initial Scene (`0.4s / 6.0s`): Separated along lane.
2. Stage 2 — Pre-Impact Approach (`1.6s / 6.0s`): Mercedes closes in behind Fortuner.
3. Stage 3 — Collision Event (`2.5s / 6.0s`): Bumper-to-bumper at POI with **`OBB Gap = 0.17 m`**.
4. Stage 4 — Post-Impact Motion (`3.4s / 6.0s`): Fortuner advances cleanly ahead while Mercedes separates behind.
5. Stage 5 — Final Resting Positions (`4.4s / 6.0s`): Settled resting separation.
6. Stage 6 — Damage Inspection (`5.4s / 6.0s`): Damage pins and zone highlights emphasized.

---

## 10. Ten-Camera Testing Results — `PASS`
Tested all 10 investigation views in Chrome (`Aerial`, `Top-Down`, `Front`, `Rear`, `Left`, `Right`, `Impact`, `Fortuner`, `Mercedes`, `Orbit`): smooth camera damping, clear sightlines, zero terrain clipping, and close inspection framing.

---

## 11. Damage Overlay & Evidence Comparison Results — `PASS`
- Fortuner highlighted `rear_bumper (severe)` (`Conf: 98% · FIR: FULL`); Mercedes highlighted `front_bumper (severe)` (`Conf: 99% · FIR: FULL`) respecting Mercedes' single combined `Body_Panels` mesh via non-destructive zone overlays.
- Clicking observation cards opened **Evidence Photo vs 3D View** showing the real uploaded JPEG from `/api/cases/4/evidence/6/file`, and **Return to Scene** dismissed cleanly.

---

## 12. Actual PDF Screenshot Verification — `PASS`
- Exported `CI-2026-0004-6a35a904b2794966ad2ae1ee12c5b694.pdf` directly from the live browser (`9,108,294 bytes`, **`5 pages`**).
- Inspected the generated PDF bytes directly via `pypdf.PdfReader`:
  - Verified **8 embedded WebGL PNG screenshots** (`['I1.png'..'I8.png']`) inside the PDF.
  - Extracted `I1.png` (`scratch/pdf_extracted_view0.png`) and visually inspected it: confirmed real rendered 3D scene of both Fortuner and Mercedes on NH-16 asphalt with POI reticle, skid ribbon, and red damage markers (no black frames or placeholders).
  - Confirmed extracted PDF text contains exact `CI-2026-0004` run ID, quoted FIR statements, `47.8-60.5 km/h` speed range, and `0.98` confidence damage findings.

---

## 13. Bugs Discovered and Fixed
1. **Scanned PDF OCR Absence:** Implemented `_ocr_page_images()` using `pypdf` (`page.images`) + `PIL` + Gemini Vision transcription with explicit honest fallback when key absent or unreadable.
2. **Immediate API Retry Without Backoff:** Added `0.8s`/`1.6s` backoff in `_call_gemini_with_retry()` across both `vision_service.py` and `document_service.py`.
3. **Uploaded Case PDF Banner Saying `PUBLIC-SAMPLE DEMO DATA`:** Updated `_build_case_input_from_db_case()` (`run_store.py`) and header badge formatting in `report_service.py` so real uploaded cases print `DATA ORIGIN: USER-UPLOADED CASE EVIDENCE`.

---

## 14. Remaining Limitations
- Vector-drawn-to-paths PDFs with zero embedded text AND zero raster XObjects (`page.images` empty) cannot be rasterized without an external renderer such as `PyMuPDF` or `poppler` (**`BLOCKED`** for vector-only obfuscated PDFs; works on standard digital PDFs and raster-scanned PDFs).
- Quantitative browser FPS profiling was not measured (**`NOT TESTED`**).
- Live HTTP >10 MB payload upload rejection was verified in code/config (`max_upload_bytes`), not triggered over live Chrome (`NOT TESTED` via browser UI).

---

## 15. Exact Commands to Run the Application
```powershell
# Terminal 1 — FastAPI Backend
cd "C:\CRASHINTEL\BACKEND\CrashSentinal_updated (2)\CrashSentinal_updated\CrashSentinalAI\backend"
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000

# Terminal 2 — 3D WebGL Frontend
cd "C:\CRASHINTEL\3d-crashworld (2)\3d-crashworld"
npm run dev -- --host 127.0.0.1 --port 5174
```
Open **`http://127.0.0.1:5174/`**.
