# CRUSHINTEL AI — Complete Full-Stack Integration Report

**Date:** 2026-12-11
**Architecture:** One Unified Platform (`Next.js Primary Frontend :3000` + `Authoritative FastAPI Backend :8000` + `3D CrashWorld Engine :5174`)

---

## 1. Authoritative Component Topology

| Role | Project Path | Port | Function |
| :--- | :--- | :--- | :--- |
| **Primary Frontend (Teammate UI)** | `D:\crashsentil-ai\CrashSentinal_updated\CrashSentinal_updated\CrashSentinalAI\frontend\` | `http://127.0.0.1:3000` | Main Command Center Dashboard, All Cases Registry (`/cases`), Case Creation (`/workbench/new`), Autonomous Workbench (`/workbench`), Dedicated 3D Reconstruction Studio (`/reconstruction`), Reports & PDF Archive (`/reports`), Evaluation Suite (`/evaluation`). |
| **Authoritative Backend** *(Single Source of Truth)* | `d:\crashsentil-ai\CRASHINTEL\BACKEND\CrashSentinal_updated (2)\CrashSentinal_updated\CrashSentinalAI\backend\` | `http://127.0.0.1:8000` | SQLite DB (`crashintel.db`), uploaded evidence file vault (`originals/`), Gemini Vision `v4` (`gemini-3.5-flash-lite` w/ `gemini-2.5-flash` fallback), secondary evidence reasoning, 120 Hz physics solver, PDF report generator. |
| **Existing 3D World Engine** | `d:\crashsentil-ai\CRASHINTEL\3d-crashworld (2)\3d-crashworld\` | `http://127.0.0.1:5174` | Full 35-road / 156-building Indian city, `fortuner_legender.glb`, `mercedes_gls_580.glb`, 10s collision sequence, 11 investigation cameras, GLB damage overlays, Evidence Photo vs 3D side-by-side viewer. |
| **Reference Backend** *(Not Run)* | `D:\crashsentil-ai\CrashSentinal_updated\CrashSentinal_updated\CrashSentinalAI\backend\` | — | Teammate's older fork preserved untouched as reference only. |

---

## 2. Modified & Created Files

### Authoritative Backend (`CRASHINTEL/BACKEND/.../backend/`)
- `app/config.py`: Added `http://127.0.0.1:3000` alongside `http://localhost:3000` and Vite `5174` in default `cors_origins`.
- `app/schemas/__init__.py`: Added optional `data_origin` on `CaseCreateRequest` and new `CaseUpdateRequest`.
- `app/routes.py`: Added `_resolve_db_case` supporting both integer IDs (`19`) and persistent case numbers (`CI-2026-0019`), `GET /api/cases/{case_ref}/evidence`, `PATCH /api/cases/{case_ref}`, `DELETE /api/cases/{case_ref}` (w/ disk cleanup), and `planner_mode` param on `POST /api/cases/{case_ref}/start`.
- `app/routes_agent.py` & `app/agents/run_store.py`: Added `planner_mode` support on `/api/runs/{case_id}/start` and `purge_case_runs()`.
- `app/routes_reports.py`: Added `GET /api/reports` (`ReportSummaryItem`) returning persisted PDFs sorted newest-first, filterable by `case_id` / `case_number`.
- `tests/test_integration_routes.py` *(new)*: Tests DB CRUD by `case_number`, `PATCH`/`DELETE`, evidence listing, and `GET /api/reports`.

### 3D CrashWorld (`CRASHINTEL/3d-crashworld (2)/3d-crashworld/`)
- `src/integration/hostBridge.ts` *(new)*: Typed, origin-validated `postMessage` bridge (`CRUSHINTEL_3D_READY`, `CRUSHINTEL_LOAD_CASE`, `CRUSHINTEL_RECONSTRUCTION_LOADED`, `CRUSHINTEL_RECONSTRUCTION_ERROR`, `CRUSHINTEL_CAPTURE_SCREENSHOTS`).
- `src/api/crashIntelClient.ts`: Added `AbortSignal` cancellation support on `getReconstruction()`.
- `src/App.tsx`: Added `?embed=1&caseId=...&duration=...` deep-link boot, strict case-switch cleanup, abort handling, status/retry overlay when embedded, and live WebGL screenshot capture responder for Next.js PDF export.

### Primary Next.js Frontend (`CrashSentinal_updated/.../frontend/`)
- `.env.local`: Configured `NEXT_PUBLIC_API_BASE=http://127.0.0.1:8000` and `NEXT_PUBLIC_3D_WORLD_URL=http://127.0.0.1:5174`.
- `src/lib/types.ts` & `src/lib/api.ts`: Unified DB + demo registry (`getUnifiedCases()`), SQLite CRUD (`createDbCase`, `uploadCaseEvidence`, `getDbCase`, `updateDbCase`, `deleteDbCase`), `getReconstruction()`, `listReports()`, and `evidence_id`-aware `fileUrl()`.
- `src/lib/worldBridge.ts` *(new)*: Parent-side origin-validated `postMessage` helper + `requestWorldScreenshots()`.
- `src/lib/caseFormValidation.ts` & `src/components/workbench/NewCaseForm.tsx`: Supports full case creation (`location`, `accident_type`, `road_type`, `weather`, `occurred_at`, `accident_description`, Vehicle A & B GLB models, multi-photo uploads per vehicle, `.txt`/`.pdf` FIR upload, skid marks) saving directly to Authoritative SQLite (`POST /api/cases` + `POST /api/cases/{id}/evidence`).
- `src/components/AppShell.tsx` & `src/components/SiteHeader.tsx`: Wired sidebar & navigation cleanly to `/`, `/cases`, `/workbench/new`, `/workbench`, `/reconstruction`, `/reports`, `/evaluation`, and unified global case search.
- `src/components/CommandCenterOverview.tsx`: Live unified counts & report totals with `3D Scene` + `View Investigation` actions.
- `src/components/SceneViewer.tsx`, `src/hooks/useInvestigationRun.ts`, `src/components/workbench/EvidencePanel.tsx`, `src/components/workbench/WorkbenchClient.tsx`: Replaced `"3D module not connected"` placeholder with live embedded `3d-crashworld`, `RECONSTRUCT ACCIDENT` trigger, DB photo URL resolution, and WebGL screenshot PDF embedding.
- `src/app/cases/page.tsx` + `src/components/cases/CasesRegistryClient.tsx` *(new)*: Case Management table w/ filter, Delete, Open Case, 3D Reconstruct, Reports.
- `src/app/reconstruction/page.tsx` + `src/components/reconstruction/ReconstructionWorkspaceClient.tsx` *(new)*: Dedicated 3D Reconstruction Studio w/ Case Selector, `RECONSTRUCT ACCIDENT`, real-time backend status, evidence thumbnails, full interactive 3D CrashWorld iframe, and `Generate Report PDF`.
- `src/app/reports/page.tsx` + `src/components/reports/ReportsHistoryClient.tsx` *(new)*: Persisted PDF archive w/ inline viewer and download.

### Unified Startup Script
- `d:\crashsentil-ai\CRASHINTEL\start-crushintel.ps1` & `start-crushintel.cmd`: Starts `:8000`, `:5174`, and `:3000` cleanly from one command.

---

## 3. Verified Build, Test & Browser Results

- **Authoritative Backend (`pytest -q`):** **125 PASSED, 0 FAILED** (`8 warnings`, `26.02s`).
- **3D CrashWorld (`npm run lint`, `npm test`, `npm run build`):** `tsc --noEmit` **0 errors**, all **11** `verifyCityWorld.ts` suites **PASSED**, `vite build` **PASSED** (`15.90s`).
- **Next.js Primary Frontend (`npm test`, `npm run build`):** **5/5 files, 25/25 Vitest tests PASSED** (`8.30s`); `next build` compiled & linted **10/10** routes **PASSED** (`14.4s`).
- **Browser End-to-End Validation (`http://127.0.0.1:3000/`):**
  - Created live case **`CI-2026-0019`** (*Fullstack Highway Rear-End Test*, `Car_crash_rear.jpg` + `Car_Crash_front.jpg` + 15 m skid) through Next.js `/workbench/new` -> persisted in SQLite -> listed automatically on `/cases` (`USER_UPLOADED`, `3 file(s)`, `EVIDENCE_READY`).
  - Clicked **`RECONSTRUCT ACCIDENT`** on `/reconstruction?caseId=CI-2026-0019` -> live Gemini Vision analyzed both photos (`rear_bumper (severe)` on Fortuner, `front_bumper (severe)` on Mercedes) -> detected speed conflict -> rendered `CI-2026-0019` inside the embedded 3D CrashWorld viewport on `nh-main-corridor` (`RECONSTRUCTION_COMPLETED`) with **0 console errors** and **0 CORS errors**.
  - Screenshot saved at [fullstack_nextjs_3d_reconstruction.png](file:///d:/crashsentil-ai/CRASHINTEL/docs/screenshots/fullstack_nextjs_3d_reconstruction.png).
  - Reloaded `http://127.0.0.1:3000/reconstruction?caseId=CI-2026-0019` with the updated sidebar (`3D Reconstruction`, `Investigation Cases`, `Investigation Reports`), confirmed persisted reconstruction & 3D scene restored without re-calling Gemini, generated PDF report `CI-2026-0019-fabb923c495249c7a50cea0730e81be0` (`8.9 KB`), verified `GET /api/reports/.../download` (`200 OK`, `9113` bytes `application/pdf`), and reloaded `/reports?caseId=CI-2026-0019` cleanly with zero console/CORS errors ([fullstack_reports_history.png](file:///d:/crashsentil-ai/CRASHINTEL/docs/screenshots/fullstack_reports_history.png)).
  - **Note on PDF Screenshot Count & Evaluation Sub-Route:** In Turn 2 browser check, clicking `Generate Report PDF` immediately before the 3D iframe WebGL capture completed fell back cleanly to exporting the text-verified PDF (`0` WebGL screenshots; clicking once the 3D scene is active embeds up to 8 views via `requestWorldScreenshots()`). Additionally, `/api/evaluation` and `/api/runs/{id}/narrate` remain optional teammate routes not mounted on Authoritative Backend (`Evaluation Suite` handles unavailability gracefully without blocking core workflows).

---

## 4. Exact Unified Startup Commands

All three integrated services are currently live:
- **Primary Website (Next.js Teammate Frontend):** `http://127.0.0.1:3000/`
- **3D CrashWorld Engine (Embedded + Standalone):** `http://127.0.0.1:5174/`
- **Authoritative FastAPI Backend:** `http://127.0.0.1:8000`

To launch all three together anytime on Windows:
```powershell
powershell -ExecutionPolicy Bypass -File "d:\crashsentil-ai\CRASHINTEL\start-crushintel.ps1"
```
(Or double-click `d:\crashsentil-ai\CRASHINTEL\start-crushintel.cmd`.)
