# CRUSHINTEL AI — Build, Execution & Demo Run Guide

**Date:** 2026-12-11
**Platform:** Windows (Python 3.13 + Node.js / Vite 6)

---

## 1. Authoritative Directories

- **FastAPI Backend:**
  `d:\crashsentil-ai\CRASHINTEL\BACKEND\CrashSentinal_updated (2)\CrashSentinal_updated\CrashSentinalAI\backend`
- **3D CrashWorld Frontend:**
  `d:\crashsentil-ai\CRASHINTEL\3d-crashworld (2)\3d-crashworld`

---

## 2. Starting the Application

### Step 1: Start the FastAPI Backend (`127.0.0.1:8000`)
Using system Python 3.13 (note: zipped `venv/` contains macOS `bin/` binaries, so use Windows system Python or a fresh Windows venv):
```powershell
cd "d:\crashsentil-ai\CRASHINTEL\BACKEND\CrashSentinal_updated (2)\CrashSentinal_updated\CrashSentinalAI\backend"
$env:CACHE_ONLY = "false"
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```
- Uses `GEMINI_API_KEY` and `GEMINI_MODEL=gemini-3.5-flash-lite` from `.env` (automatically falls back to `gemini-2.5-flash` on transient `429`/`503`/connection errors).
- Uploaded database cases automatically bypass `DEMO_MODE` `CACHE_ONLY` lock (`run_store.py`), running live Gemini Vision on uploaded images.

### Step 2: Start the 3D CrashWorld Dev Server (`127.0.0.1:5174`)
```powershell
cd "d:\crashsentil-ai\CRASHINTEL\3d-crashworld (2)\3d-crashworld"
npm run dev -- --host 127.0.0.1 --port 5174 --strictPort
```
Vite proxies `/api` requests cleanly to `http://127.0.0.1:8000`. Open `http://127.0.0.1:5174/` in Google Chrome or Edge.

---

## 3. Running Automated Verification Suites

### Backend Suite (`pytest`)
*(On Windows under sandboxed tools, FastAPI `TestClient` uses `anyio` socketpair loopbacks; run outside restricted sandbox or directly in normal terminal):*
```powershell
cd "d:\crashsentil-ai\CRASHINTEL\BACKEND\CrashSentinal_updated (2)\CrashSentinal_updated\CrashSentinalAI\backend"
python -m pytest -q
```
Includes unit & API integration tests plus `tests/test_reconstruction_v2.py` (5 V2 scenario tests) and `tests/test_uploaded_pipeline.py` (E2E PDF FIR + 3D screenshot export + 5-scenario matrix + A–E isolation matrix).

### Frontend TypeScript, 3D World Invariants & Production Build
```powershell
cd "d:\crashsentil-ai\CRASHINTEL\3d-crashworld (2)\3d-crashworld"
npm run lint    # tsc --noEmit
npm test        # node scripts/runTests.mjs (City, Roads, Physics, Navigation, GLB Damage Mapping & Timeline)
npm run build   # tsc -b && vite build
```

---

## 4. Demonstrating Evidence-Driven Reconstruction in the UI
1. Click **Switch / Upload Case** in the top bar.
2. Under **Upload New Case**, select road type, enter location and accident description, optionally supply measured skid length (`m`) and owner (`VEHICLE_A` / `VEHICLE_B`), upload photographs for **Vehicle A** (`Toyota Fortuner Legender`) and **Vehicle B** (`Mercedes-Benz GLS 580`), and optionally a PDF/TXT FIR.
3. Click **Upload & Analyze Case**. While Gemini Vision analyzes each photo and the secondary reasoner evaluates scenario candidates, genuine backend stages display (`Analyzing...`).
4. Once complete:
   - Inspect **Evidence Support Level** badge (`HIGH` / `MODERATE` / `LIMITED` / `INSUFFICIENT`) and any **Evidence Conflict** banner.
   - Switch between **8s**, **9s**, and **10s** sequence durations or scrub any of the **6 stages**.
   - Click any red 3D damage marker or item in **Forensic Inspector** (`Damage` tab) to view **Evidence Photo vs 3D View** side-by-side with exact image ID, component classification, and uncertainty notes.
   - Switch between plausible scenarios (`SCENARIO_A`, `SCENARIO_B`, etc.) in the **Provenance** tab.
   - Click **Export PDF Report** to embed multi-view 3D WebGL captures + FIR provenance into a downloadable forensic PDF.
