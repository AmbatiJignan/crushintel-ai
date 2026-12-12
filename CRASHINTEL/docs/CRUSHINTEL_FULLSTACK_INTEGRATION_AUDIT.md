# CRUSHINTEL AI — Full-Stack Integration Architecture Audit & Plan

**Date:** 2026-12-11
**Phase:** 1 — Read-Only Architecture Audit & Integration Plan (Pre-Modification Baseline)

---

## 1. Folder Identification & Authoritative Designation

| Component Role | Directory Path | Technology Stack | Status in Integrated System |
| :--- | :--- | :--- | :--- |
| **A. Primary User Frontend** *(Teammate's App)* | `D:\crashsentil-ai\CrashSentinal_updated\CrashSentinal_updated\CrashSentinalAI\frontend\` | Next.js `15.5.7`, React `19.0.0`, Tailwind CSS `3.4`, Lucide Icons, Vitest `3.1.3` (Port `3000`) | **PRESERVED & INTEGRATED AS PRIMARY UI** (Dashboard, Navigation, Case Creation, Case Registry, Evidence/Decision Panels, Reports, plus new `/reconstruction` & integrated `SceneViewer`). |
| **B. Reference Teammate Backend** *(Do Not Run)* | `D:\crashsentil-ai\CrashSentinal_updated\CrashSentinal_updated\CrashSentinalAI\backend\` | Older FastAPI fork (no SQLite `/api/cases`, no `routes_reconstruction.py`, no `evidence_reasoner.py`, no `collision_physics.py`) | **REFERENCE ONLY — NOT RUN / DO NOT MERGE BLINDLY.** Untouched. |
| **C. Authoritative FastAPI Backend** | `d:\crashsentil-ai\CRASHINTEL\BACKEND\CrashSentinal_updated (2)\CrashSentinal_updated\CrashSentinalAI\backend\` | FastAPI + SQLAlchemy (`crashintel.db` SQLite) + LangGraph + Gemini Vision `v4` (`gemini-3.5-flash-lite` w/ `gemini-2.5-flash` fallback) + `collision_physics.py` + `evidence_reasoner.py` + PDF Reports (Port `8000`) | **AUTHORITATIVE BACKEND & SINGLE SOURCE OF TRUTH** for cases, evidence files, Gemini Vision analysis, 3D reconstruction payloads, and PDF reports. |
| **D. Existing 3D Reconstruction World** | `d:\crashsentil-ai\CRASHINTEL\3d-crashworld (2)\3d-crashworld\` | React `19`, Vite `6.4`, Three.js, React Three Fiber, `fortuner_legender.glb`, `mercedes_gls_580.glb`, 35-road / 156-building Indian city + 10s collision timeline & GLB damage mapping (Port `5174`) | **PRESERVED & EMBEDDED 3D RECONSTRUCTION ENGINE** connected via URL query params + origin-validated `postMessage` bridge. |

---

## 2. Current State, Contracts & Identified Integration Conflicts

### A. Database & Case Management (`routes.py` vs `routes_agent.py`)
- **Authoritative Backend (`8000`):** Stores user-uploaded cases in SQLite (`cases` + `evidence_files` tables, integer `id` + unique string `case_number` such as `CI-2026-0016`) AND legacy/synthetic cases (`CASE_02`, `CASE_03`) in `data/cases/` + `data/runs/`.
- **Teammate Next.js Frontend (`3000`):** Currently only calls `GET /api/demo-cases`, `POST /api/runs/{case_id}/start`, `GET /api/runs/{case_id}`, and `POST /api/demo-cases` (a route that only existed in teammate's backend!).
- **Conflicts Found:**
  1. `POST /api/demo-cases`, `DELETE /api/cases/{id}`, `PATCH /api/cases/{id}`, and `GET /api/reports` do not exist on Authoritative Backend cleanly for the Next.js UI.
  2. Creating a case through teammate's `NewCaseForm.tsx` calls `POST /api/demo-cases` instead of persisting into Authoritative Backend's SQLite `cases` + `evidence_files` tables!
  3. `GET /api/cases/{case_id}` in Authoritative Backend currently only accepts `case_id: int` (rejecting string `case_number` like `CI-2026-0016` with `422`), whereas `run_store` uses `CI-2026-XXXX` and `CASE_02`.
  4. `fileUrl()` in Next.js builds `/api/demo-cases/{id}/files/{name}` unconditionally, breaking thumbnails for SQLite uploaded cases whose files live at `/api/cases/{id}/evidence/{ev_id}/file`!
  5. Next.js `CommandCenterOverview` and `WorkbenchClient` list `/api/demo-cases` ONLY, hiding newly uploaded SQLite DB cases (`/api/cases`) unless `/api/cases` + `/api/demo-cases` are unified!
  6. Authoritative Backend `routes.py` sets `data_origin="SYNTHETIC"` on `POST /api/cases` instead of `"USER_UPLOADED"` / `"USER_SUPPLIED"` for user-submitted cases, and `start_case_run` does not accept optional `planner_mode` query arg expected by `WorkbenchClient`.

### B. CORS, Ports & Environment Configuration
- Authoritative Backend default `CORS_ORIGINS` only lists `http://localhost:3000` (and Vite dev origins), missing `http://127.0.0.1:3000`.
- Port allocation with zero conflicts:
  - **Next.js Primary Frontend:** `http://127.0.0.1:3000` (also accessible as `http://localhost:3000`)
  - **Vite 3D World Engine:** `http://127.0.0.1:5174` (`?embed=1&caseId=<id>`)
  - **Authoritative FastAPI Backend:** `http://127.0.0.1:8000`

### C. 3D Reconstruction Integration (`SceneViewer.tsx` Placeholder)
- `frontend/src/components/SceneViewer.tsx` currently renders *"3D Scene Viewport — 3D module not connected — ready for future React Three Fiber / Three.js integration"*.
- Next.js `next.config.ts` and Vite `vite.config.ts` use incompatible bundling/GLB asset pipelines if merged directly into one `package.json`.
- **Chosen Safe Integration Architecture (Controlled Dual Runtime + Origin-Validated `postMessage` Bridge):**
  - Keep Next.js (`3000`), Vite 3D World (`5174`), and FastAPI (`8000`) cleanly decoupled as separate runtimes.
  - Embed the real `3d-crashworld` (`http://127.0.0.1:5174/?embed=1&caseId=<id>`) directly inside:
    1. A new dedicated **`/reconstruction`** page linked from `"3D Reconstruction"` in `SiteHeader.tsx`, with Case Selector, **"RECONSTRUCT ACCIDENT"** button, real-time stage status, and **"Generate & Download Report"** actions.
    2. An upgraded **`SceneViewer.tsx`** inside the Workbench `3D scene` tab.
  - Implement typed, origin-validated `postMessage` synchronization (`CRUSHINTEL_HOST_READY`, `CRUSHINTEL_SELECT_CASE`, `CRUSHINTEL_RECONSTRUCT_RESULT`, `CRUSHINTEL_STAGE_UPDATE`, `CRUSHINTEL_REQUEST_SCREENSHOTS`, `CRUSHINTEL_EXPORT_COMPLETE`) so switching cases, re-running reconstruction, clearing stale scenes, and exporting reports w/ 3D screenshots all stay synchronized under the single persistent `case_number` / `case_id`.

### D. Optional Teammate Features (`/evaluation`, `narrate`/`audio`)
- Check how Next.js handles `/evaluation` and `VoiceNarrationPanel`: ensure Authoritative Backend exposes `/api/cases` management + `/api/reports` history + `/api/cases/{id}` PATCH/DELETE + `planner_mode` support cleanly, and check whether `/evaluation` gracefully handles unavailability or works cleanly.

---

## 3. Execution Plan (Phases)
1. **Phase 1 (Done):** Audit all three projects, confirm Authoritative Backend, run Next.js baseline tests.
2. **Phase 2:** Upgrade Authoritative Backend (`config.py`, `routes.py`, `routes_agent.py`, `routes_reports.py`, `run_store.py`) to unify `/api/cases` + `/api/demo-cases`, add `DELETE`/`PATCH` case endpoints, add `GET /api/reports/{case_id}` report history, allow both `127.0.0.1:3000` & `localhost:3000` CORS, and map `case_number` (`CI-2026-XXXX`) everywhere.
3. **Phase 3:** Upgrade 3D CrashWorld (`src/integration/hostBridge.ts`, `App.tsx`, `CaseUploadModal.tsx`, `ReconstructionHUD.tsx`) to support clean embedded mode (`?embed=1&caseId=...`), deep-link loading directly into Reconstruction without Explore homepage clutter, strict case-change cleanup, and origin-validated `postMessage` sync.
4. **Phase 4:** Upgrade Teammate Next.js Frontend (`api.ts`, `types.ts`, `SiteHeader.tsx`, `CommandCenterOverview.tsx`, `NewCaseForm.tsx`, `EvidencePanel.tsx`, `SceneViewer.tsx`, `WorkbenchClient.tsx`, `/cases`, `/reconstruction`, `/reports`) to save cases directly into Authoritative SQLite `/api/cases`, provide **"RECONSTRUCT ACCIDENT"** + real-time stage polling, embed real 3D CrashWorld, and integrate PDF preview/download & report history.
5. **Phase 5:** Create single-command unified dev startup scripts (`start-crushintel.ps1`), run all automated test suites (Backend `pytest`, 3D World `lint/test/build`, Next.js `vitest`/`lint`/`build`), and execute full browser E2E visual validation across all 10 required tests.
6. **Phase 6:** Deliver final integration & run documentation (`CRUSHINTEL_FULLSTACK_INTEGRATION_REPORT.md` + updated run guide).
