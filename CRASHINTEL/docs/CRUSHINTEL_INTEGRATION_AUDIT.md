# CRUSHINTEL — Complete Architecture & Integration Audit

> **Audit Scope & Status:** Read-only inspection of `c:\CRASHINTEL` covering the backend (`BACKEND\CrashSentinal_updated (2)\CrashSentinal_updated\CrashSentinalAI\backend`), the 3D world (`3d-crashworld (2)\3d-crashworld`), and the binary 3D vehicle models (`fortuner_legender.glb`, `mercedes_gls_580.glb`). No source files, assets, or dependencies were modified during this audit.

---

## Table of Contents

1. [Actual Project Folder Structure](#1-actual-project-folder-structure)
2. [Backend Architecture](#2-backend-architecture)
3. [3D Architecture](#3-3d-architecture)
4. [Vehicle Asset Inspection](#4-vehicle-asset-inspection)
5. [Existing API Endpoint List](#5-existing-api-endpoint-list)
6. [Actual Backend Workflow (End-to-End Code Path Trace)](#6-actual-backend-workflow-end-to-end-code-path-trace)
7. [Existing 3D Capabilities & Road Environment Audit](#7-existing-3d-capabilities--road-environment-audit)
8. [Missing Capabilities](#8-missing-capabilities)
9. [Integration Problems](#9-integration-problems)
10. [Proposed Architecture (3D Reconstruction Engine, Cameras, Timeline & Report)](#10-proposed-architecture-3d-reconstruction-engine-cameras-timeline--report)
11. [Proposed JSON Data Contract with Example](#11-proposed-json-data-contract-with-example)
12. [Required File Modifications](#12-required-file-modifications)
13. [Required New Files](#13-required-new-files)
14. [Dependencies and Installation Requirements](#14-dependencies-and-installation-requirements)
15. [Testing Strategy](#15-testing-strategy)
16. [Implementation Phases](#16-implementation-phases)
17. [Technical Risks](#17-technical-risks)
18. [Security Considerations](#18-security-considerations)
19. [Recommended Execution Order](#19-recommended-execution-order)

---

## 1. Actual Project Folder Structure

The workspace root `c:\CRASHINTEL` contains two independent, unlinked sub-projects (plus source archives):

```text
c:\CRASHINTEL\
├── 3d-crashworld (2).zip                                    # Archive snapshot (582.4 MB)
├── 3d-crashworld (2)\
│   └── 3d-crashworld\                                       # Frontend + Three.js/R3F 3D World
│       ├── index.html
│       ├── package.json                                     # React 19 + R3F 9 + Three 0.187 + Vite 6
│       ├── tsconfig.json / tsconfig.app.json / tsconfig.node.json
│       ├── vite.config.ts                                   # Dev server port 5174
│       ├── CITY_ASSET_INVENTORY.md
│       ├── DRIVING_SYSTEM_REPORT.md
│       ├── PROJECT_PROGRESS.md
│       ├── fortuner.zip                                     # Raw Fortuner asset archive (140.4 MB)
│       ├── 32-mercedes-benz-gls-580-2020.zip                # Raw Mercedes Blend archive (27.5 MB)
│       ├── public\assets\
│       │   ├── hdri\.gitkeep
│       │   ├── textures\{buildings,roads,terrain,vegetation}\.gitkeep
│       │   └── models\
│       │       ├── buildings\.gitkeep
│       │       ├── infrastructure\.gitkeep
│       │       ├── vegetation\.gitkeep
│       │       └── vehicles\
│       │           ├── fortuner\fortuner\fortuner-legender\models\fortuner_legender.glb
│       │           └── mercedes\mercedes_gls_580.glb
│       ├── scripts\
│       │   ├── runTests.mjs                                 # esbuild runner for verifyCityWorld.ts
│       │   └── verifyCityWorld.ts                           # 7 spatial/physics/nav verification suites
│       └── src\
│           ├── main.tsx / App.tsx / index.css
│           ├── audio\VehicleAudioEngine.ts
│           ├── city\
│           │   ├── BuildingLayoutData.ts
│           │   ├── CityConfig.ts
│           │   ├── CityZones.ts
│           │   ├── RacingCircuitData.ts
│           │   ├── RoadNavigation.ts
│           │   ├── RoadNetworkData.ts
│           │   ├── SteeringSettings.ts
│           │   ├── SurfaceGrip.ts
│           │   ├── TerrainHeight.ts
│           │   └── VegetationData.ts
│           ├── components\
│           │   ├── buildings\IndianCityBuildings.tsx
│           │   ├── environment\WeatherEffects.tsx
│           │   ├── infrastructure\CityInfrastructure.tsx
│           │   ├── lighting\CityLighting.tsx
│           │   ├── roads\{CityBoundariesAndCircuit.tsx, RoadGeometryBuilder.ts, RoadNetwork.tsx}
│           │   ├── terrain\NaturalTerrain.tsx
│           │   ├── ui\{CityNavigationModal.tsx, CrashIntelHUD.tsx, DrivingHUD.tsx, SceneErrorBoundary.tsx, SteeringSettingsModal.tsx, VehicleGarageModal.tsx}
│           │   ├── vegetation\IndianVegetation.tsx
│           │   └── vehicles\{MercedesGls580.tsx, PlayerVehicleRig.tsx, TireEffects.tsx, ToyotaFortunerLegender.tsx, VehicleCabinDetails.tsx, VehicleGeometryUtils.ts, VehicleModelLoader.tsx, VehicleWheelAssembly.tsx}
│           ├── controls\{CameraController.tsx, CameraModes.ts, DrivingInput.ts}
│           ├── physics\VehiclePhysics.ts
│           ├── scenes\CityScene.tsx
│           ├── utils\PBRTextures.ts
│           └── vehicles\VehicleCatalog.ts
│
└── BACKEND\
    ├── CrashSentinal_updated (2).zip                        # Archive snapshot (3.96 MB)
    └── CrashSentinal_updated (2)\CrashSentinal_updated\CrashSentinalAI\
        ├── .env / .env.example
        └── backend\                                         # FastAPI + LangGraph Backend
            ├── README.md
            ├── requirements.txt
            ├── pytest.ini
            ├── crashintel.db                                # SQLite DB for Track A (/api/cases)
            ├── run_fixtures.py
            ├── docs\api-contracts.md
            ├── data\
            │   ├── cache\ (+ cache\planner\)               # SHA-256 cached Gemini responses
            │   ├── cases\{case_02.json, case_03.json}       # Static synthetic demo case JSONs
            │   ├── fir_samples\                             # Sample FIR .txt files (en, te, hi)
            │   ├── reports\                                 # Exported PDF reports
            │   ├── runs\                                    # Persisted AgentRun & .audit.json files
            │   └── vision_samples\                          # Sample crash photos
            ├── derived\                                     # Resized JPEGs (<=1024px) for Gemini Vision
            ├── scripts\{__init__.py, run_agent.py, run_vision_samples.py}
            ├── tests\                                       # 11 pytest modules (conftest.py + 10 suites)
            └── app\
                ├── __init__.py / config.py / database.py / errors.py / main.py / models.py
                ├── routes.py                                # Track A: SQLite case & upload endpoints
                ├── routes_agent.py                          # Track B: Demo-case investigator run endpoints
                ├── routes_reports.py                        # Track B: PDF export & download endpoints
                ├── storage.py                               # Magic-byte validation & originals/ writer
                ├── agents\
                │   ├── critic.py                            # Deterministic post-plan verification
                │   ├── investigator.py                      # LangGraph StateGraph (plan->act->observe->critic->finish)
                │   ├── planner.py                           # Gemini / deterministic action selector
                │   ├── review.py                            # Human indicator adjudication
                │   ├── run_store.py                         # File-backed RunStore & background thread runner
                │   ├── state.py                             # AgentState, AgentRun, Finding, DamageMatchRecord
                │   └── tools.py                             # 9 tool implementations in TOOL_REGISTRY
                ├── schemas\
                │   ├── __init__.py                          # CaseCreateRequest, EvidenceResponse, CaseDetailResponse
                │   ├── documents.py                         # PersonStatement, DocumentResult, ZoneName
                │   └── vision.py                            # VisionObservation, VisionResult, DamageZone
                └── services\
                    ├── document_service.py                  # Gemini FIR text extraction + verbatim verification
                    ├── forensic_solver.py                   # Skid-to-speed & braking distance formulas
                    ├── report_service.py                    # fpdf2 PDF generator + pypdf numeric verifier
                    ├── risk_engine.py                       # Rule-based risk indicator scoring (0..90)
                    ├── routing_engine.py                    # Adjuster routing (SIU / Standard / Fast-Track)
                    └── vision_service.py                    # OpenCV validation + Gemini Vision damage analysis
```

---

## 2. Backend Architecture

| Component | File & Key Symbols | Implementation Summary |
|---|---|---|
| **Entry Point & App Factory** | `backend/app/main.py` (`create_app`, `app`) | Creates FastAPI `"CRASHINTEL AI Backend"`, applies `DEMO_MODE` env overrides, runs `Base.metadata.create_all(bind=engine)` on lifespan, adds `CORSMiddleware`, registers exception handlers, includes `cases_router`, `agent_router`, `reports_router`. |
| **Configuration** | `backend/app/config.py` (`Settings`, `settings`, `is_demo_mode`, `apply_demo_mode_env`, `get_cors_origins`) | Pydantic `BaseSettings` reading `.env`. Defaults: `sqlite:///./crashintel.db`, `originals_dir=./originals`, `max_upload_bytes=10MB`, `gemini_model="gemini-3.5-flash-lite"`, `cors_origins="http://localhost:3000"`. |
| **Database & ORM** | `backend/app/database.py` (`Base`, `engine`, `SessionLocal`, `get_db`); `backend/app/models.py` (`Case`, `EvidenceFile`) | SQLite with `PRAGMA foreign_keys=ON`. `Case` stores `id`, `case_number` (`CI-YYYY-NNNN`), `accident_type`, `location_text`, `road_condition`, `status`, `data_origin`. `EvidenceFile` stores `case_id`, `kind`, `label`, `storage_key`, `sha256`, `mime_type`, `size_bytes`. |
| **Error Handling** | `backend/app/errors.py` (`AppError`, `register_exception_handlers`) | Normalizes `AppError`, `RequestValidationError` (422), `HTTPException`, and unhandled exceptions (500) to `{"error_code": ..., "message": ...}` without stack traces or filesystem paths. |
| **File Storage** | `backend/app/storage.py` (`detect_file_type`, `read_upload_bounded`, `save_evidence_file`) | Validates magic bytes strictly for JPEG (`\xff\xd8\xff`), PNG (`\x89PNG\r\n\x1a\n`), and PDF (`%PDF-`), enforces 10 MB streaming cap, computes SHA-256, writes exclusively (`"xb"`) to `originals/{case_id}/{uuid}.{ext}`. |
| **Authentication** | *None* | No auth middleware, API keys, JWT, or user roles exist anywhere in the backend. Reviewer identity defaults to `"demo_user"`. |
| **Vision Integration** | `backend/app/services/vision_service.py` (`analyze_image`, `damage_match`, `VISION_SYSTEM_PROMPT`) | Uses `cv2.imdecode` (>=200×200px, non-blank `std >= 1.0`), saves <=1024px JPEG to `derived/`, checks SHA-256 cache (`data/cache/`), calls `google.genai.Client` with `response_schema=VisionExtractionPayload`. Explicitly forbids Gemini from estimating speed, impact angle, crush depth, fault, fraud, or timing. |
| **Document / FIR Extraction** | `backend/app/services/document_service.py` (`extract_facts`, `_validate_and_normalize`, `EXTRACTION_SYSTEM_PROMPT`) | Encloses FIR text in `<FIR_TEXT>...</FIR_TEXT>`, calls Gemini with `DocumentExtractionPayload`, verifies verbatim `source_quote`, script language (`en`/`te`/`hi`), numeric tokens, and verbatim zone text. Converts `mph`→`kmh` and `ft`→`m`. |
| **LangGraph Investigator** | `backend/app/agents/investigator.py` (`_build_graph`, `run`, `resume`), `planner.py`, `critic.py`, `tools.py`, `state.py` | `StateGraph(AgentState)` with nodes `plan → act → observe → critic → finish`. `planner.choose_next_action` uses Gemini or deterministic order (`DETERMINISTIC_ORDER`, forced in `DEMO_MODE`). `critic.evaluate_state` checks 2 source refs per finding, zero forbidden words (`fraud|fraudster|guilty|liable`), grounded numbers, and route consistency. `MAX_STEPS = 12`. |
| **Forensic Solver** | `backend/app/services/forensic_solver.py` (`skid_to_speed`, `braking_distance`, `compare_claim`) | Computes skid-start speed range using $v = \sqrt{2 \mu g d} \times 3.6$ with $g = 9.8\text{ m/s}^2$ and hardcoded default $\mu \in [0.50, 0.70, 0.80]$. Returns `NOT_RUN` if `distance_m` is missing or `owner` is unconfirmed. |
| **Damage Matching** | `backend/app/services/vision_service.py` (`damage_match`) & `tools.py` (`check_damage_match`) | Compares FIR `own_vehicle_zone` vs Vision `damage_zone` per vehicle (`FULL`, `PARTIAL` via `ADJACENT_ZONES` or `unclear`, `MISMATCH`, or `UNKNOWN` if photos missing). |
| **Risk & Routing** | `backend/app/services/risk_engine.py` (`score_risk`), `routing_engine.py` (`route_case`), `agents/review.py` (`apply_indicator_review`) | Deterministic weighted sum (max 90) over 4 `CONFIRMED` indicators (`POLICY_NEW: 25`, `PRIOR_REAR_END_CLAIMS: 25`, `ABRUPT_STOP_NO_HAZARD: 25`, `PRE_EXISTING_DAMAGE: 15`). Routes to `ROUTE_TO_SIU_ADJUSTER` (>=60), `STANDARD_ADJUSTER_REVIEW` (30–59, conflict, missing inputs, or non-FULL damage match), or `RECOMMEND_FAST_TRACK_SETTLEMENT_REVIEW`. |
| **PDF Report Service** | `backend/app/services/report_service.py` (`build_report`, `_render_pdf_bytes`, `verify_report_integrity`) | Builds A4 PDF via `fpdf2` (`FPDF`), sanitizes non-Latin-1 chars (`sanitize_latin1`), then parses output with `pypdf.PdfReader` to assert `Run ID`, risk scores, speed ranges, claimed speeds, and route match `AgentRun` exactly. |
| **Run Persistence** | `backend/app/agents/run_store.py` (`RunStore`, `default_run_store`) | Loads static cases from `data/cases/*.json`, spawns `threading.Thread` workers, persists `data/runs/{case_id}.json`, archives prior runs to `.v{n}.json`, and logs `ADD_MEASUREMENT` / `REVIEW_INDICATOR` to `.audit.json`. |

---

## 3. 3D Architecture

| Aspect | File & Key Symbols | Implementation Summary |
|---|---|---|
| **App Entry & State** | `src/main.tsx`, `src/App.tsx` (`App`) | React 19 + `@react-three/fiber` `<Canvas shadows="percentage" dpr={[1, 2]} gl={{ antialias: true, toneMapping: THREE.ACESFilmicToneMapping }}>`. Top-level state toggles `appMode: 'explore' | 'drive'`, lighting/weather presets, modal flags, and single-vehicle `DrivingTelemetry`. |
| **Scene Composition** | `src/scenes/CityScene.tsx` (`CityScene`) | Renders `<CityLighting>`, `<WeatherEffects>`, either `<CameraController>` (`explore`) or `<PlayerVehicleRig>` (`drive`), `<NaturalTerrain>`, `<RoadNetwork>`, `<CityBoundariesAndCircuit>`, `<IndianCityBuildings>`, `<IndianVegetation>`, `<CityInfrastructure>`, and clickable district `<Html>` pins. |
| **Coordinate System & Scale** | `src/city/CityConfig.ts` (`WORLD_CONFIG`) | Right-handed Y-up (`1 unit = 1 metre`). World footprint `3000m × 3000m` (`[-1500, +1500]` in X and Z), `PLAYABLE_CITY_RADIUS = 1280m`. |
| **Camera System** | `src/controls/CameraModes.ts` (`CAMERA_MODE_PRESETS`), `CameraController.tsx`, `PlayerVehicleRig.tsx` | **Explore (6 presets):** `aerial`, `top`, `street`, `side`, `follow`, `cinematic` using `OrbitControls` + exponential damping (`1 - exp(-lambda * dt)`) + WASD/QE collision against building OBBs. **Drive (9 presets):** `chase`, `close`, `far`, `cockpit`, `driver_eye`, `hood`, `rear`, `cinematic`, `orbit`. |
| **Lighting & Weather** | `src/components/lighting/CityLighting.tsx`, `environment/WeatherEffects.tsx`, `CityConfig.ts` | 5 lighting presets (`morning`, `afternoon`, `golden_hour`, `evening`, `night`) and 5 weather presets (`clear`, `cloudy`, `light_rain`, `heavy_rain`, `light_fog`) modulating sun intensity, fog, rain particles, and night streetlights. |
| **City Environment** | `NaturalTerrain.tsx` (`TerrainHeight.ts`), `IndianCityBuildings.tsx` (`BuildingLayoutData.ts`), `IndianVegetation.tsx`, `CityInfrastructure.tsx` | `280×280` sculpted terrain (`-5.33m` to `+152.77m`) with Eastern Lake, River, Park Pond (`WATER_SURFACE_Y = -1.4m`), 160 road-aligned buildings across 18 archetypes (0 road/water overlaps), ~1,815 trees & 1,763 shrubs, streetlights, traffic signals, gantries, and bus shelters. |
| **Road Network** | `src/city/RoadNetworkData.ts` (`ROAD_SEGMENTS`, `INTERSECTION_NODES`, `CENTRAL_ROUNDABOUT`), `RoadNetwork.tsx`, `RoadGeometryBuilder.ts`, `RoadNavigation.ts` | Continuous `THREE.CatmullRomCurve3` splines rendered as ribbons with lane markings, medians, sidewalks, W-beam crash barriers, flyover girders/T-piers, and underpass walls. Includes an 874-node A* road navigation graph (`computeRoadRoute`). |
| **Vehicle Loading & Rigging** | `VehicleCatalog.ts`, `VehicleModelLoader.tsx`, `ToyotaFortunerLegender.tsx`, `MercedesGls580.tsx`, `PlayerVehicleRig.tsx`, `TireEffects.tsx` | **Single-vehicle architecture**: `PlayerVehicleRig` mounts one `<VehicleModelLoader vehicleId={...}>` inside `player-vehicle-root` and drives steering knuckles, wheel spin, chassis pitch/roll, headlights/indicators, and `TireEffects` (skid marks/smoke/spray). |
| **Physics & Collisions** | `src/physics/VehiclePhysics.ts` (`stepVehiclePhysics`, `resolveVehicleCollisions`), `src/city/SurfaceGrip.ts` (`getDrivableSurfaceInfo`, `getRoadBoundaryContainment`) | 120 Hz fixed-timestep single-vehicle bicycle/tire model with 4-wheel surface height sampling (supporting elevated flyovers/bridges and ground roads), weather-coupled friction (`dry_asphalt: 1.0`, `wet_asphalt: 0.8`, `heavy_rain: 0.62`, `racing_asphalt: 1.16`, `gravel: 0.54`), building OBB collision, perimeter wall collision, and `damageLevel (0..3)` bumper/grille drop. **No vehicle-to-vehicle collision solver exists.** |
| **UI & API Client** | `src/components/ui/*.tsx` | `CrashIntelHUD`, `DrivingHUD`, `VehicleGarageModal`, `SteeringSettingsModal`, `CityNavigationModal`, `SceneErrorBoundary`. **Zero backend API communication** (`fetch`, `axios`, `/api/`, and `localhost:8000` do not appear anywhere in `src/`). |

---

## 4. Vehicle Asset Inspection

Both vehicle assets were directly inspected via their binary GLB headers (`fortuner_legender.glb` and `mercedes_gls_580.glb`), TypeScript wrappers, and `VEHICLE_CATALOG` (`src/vehicles/VehicleCatalog.ts`).

| Property | Toyota Fortuner Legender 4x4 | Mercedes-Benz GLS 580 4MATIC |
|---|---|---|
| **GLB File Path** | `public/assets/models/vehicles/fortuner/fortuner/fortuner-legender/models/fortuner_legender.glb` | `public/assets/models/vehicles/mercedes/mercedes_gls_580.glb` |
| **Format & Size** | glTF Binary (`.glb` v2), `28,669,372` bytes (~28.67 MB) | glTF Binary (`.glb` v2), `9,507,544` bytes (~9.51 MB) |
| **Geometry Complexity** | `305` nodes, `276` meshes (~407,312 triangles) | `23` nodes, `14` semantic meshes |
| **Materials & Textures** | `39` materials (in GLB header; 40 in docs), `34` textures, `29` embedded images | `17` materials, `0` textures, `0` embedded images (PBR colors/roughness) |
| **Local Accessor Bounds** | `min: [-0.930, -0.470, -2.395]`, `max: [0.930, 1.812, 2.388]` | `min: [-1.073, -0.387, -2.606]`, `max: [1.073, 1.823, 2.606]` |
| **Catalog Dimensions** | `4.782m` L × `1.856m` W (`2.063m` mirrors) × `1.814m` H | `5.212m` L × `1.997m` W (`2.145m` mirrors) × `1.823m` H |
| **Wheelbase / Track / Mass** | `2.745m` WB / `1.570m` track / `0.388m` tyre radius / `2180 kg` | `3.128m` WB / `1.690m` track / `0.387m` tyre radius / `2555 kg` |
| **Coordinate System & Origin** | `1 unit = 1m`, `+Y` up, `+Z` forward, ground contact `Y = 0`, RHD driver (`cockpitEyeOffset: [-0.38, 1.29, -0.06]`) | `1 unit = 1m`, `+Y` up, `+Z` forward, ground contact `Y = 0`, LHD driver (`cockpitEyeOffset: [0.41, 1.38, -0.04]`) |
| **Wheel Node Translations** | `Front_Left: [0.785, 0.388, 1.395]`<br>`Front_Right: [-0.785, 0.388, 1.395]`<br>`Rear_Left: [0.785, 0.388, -1.350]`<br>`Rear_Right: [-0.785, 0.388, -1.350]` | `Front_Left: [0.836, 0.387, 1.681]`<br>`Front_Right: [-0.836, 0.387, 1.681]`<br>`Rear_Left: [0.862, 0.387, -1.447]`<br>`Rear_Right: [-0.861, 0.387, -1.447]` |
| **Root Hierarchy** | `Fortuner_Legender` → `Exterior` (`Body`, `Doors`, `Mirrors`), `Interior`, `Lighting`, `Wheels` (`Front_Left/Right` + `*_Spin`) | `Mercedes_GLS_580` → `Exterior` (`Body_Panels`, `Chrome_Window_Trim`, `Front_Grille_Badge`, `License_Plates`, `Underbody_Chassis`, `Windows_Side_Rear`, `Windshield_Front`), `Interior` (`Interior_Cabin`), `Lighting` (`Headlights_Front`, `Taillights_Rear`), `Wheels` |
| **Scene Integration Status** | Integrated in `ToyotaFortunerLegender.tsx` + `VehicleModelLoader.tsx` + `VehicleGarageModal.tsx` (single-vehicle only) | Integrated in `MercedesGls580.tsx` + `VehicleModelLoader.tsx` + `VehicleGarageModal.tsx` (single-vehicle only) |
| **Component Visibility & Damage Readiness** | **High granularity:** 276 individually named parts (`Front_Bumper`, `Rear_Bumper`, `Hood`, `Tailgate`, `Doors_Front`, `Doors_Rear`, `Front_Fender`, `Rear_Quarter`, `Roof`, `Mirror_Housing_L/R`, `Headlight_*`, `TailLight_*`, `Steering_Wheel`, `Wiper_Front_0/1`). Currently only `Front_Bumper`/`Front_Skid_Plate` drop on `damageLevel >= 2` and headlights dim on `damageLevel >= 3`. | **Coarse granularity:** `Body_Panels` is a single combined mesh (`mesh=0`), `Doors` are not split L/R/Front/Rear, `Headlights_Front` (`mesh=8`) and `Taillights_Rear` (`mesh=9`) are single meshes, `Front_Grille_Badge` (`mesh=2`) is separate. Supports zone-anchored 3D damage overlays/decals/deformation shaders or bounding-box zone highlights rather than per-panel hiding. |

> **Important Note on Legacy Files:** `src/components/vehicles/VehicleCabinDetails.tsx` and `src/components/vehicles/VehicleWheelAssembly.tsx` remain in the repo from earlier procedural vehicles, while `VehicleGeometryUtils.ts` is unused by the GLB loaders (`ToyotaFortunerLegender.tsx`, `MercedesGls580.tsx`).

---

## 5. Existing API Endpoint List

Verified from `app/routes.py`, `app/routes_agent.py`, `app/routes_reports.py`, and `docs/api-contracts.md`:

| Method & Path | Router / Handler | Backing Store | Functional Status |
|---|---|---|---|
| `POST /api/cases` | `routes.py` → `create_case` | SQLite `cases` table | **Works for DB CRUD only.** Assigns `CI-YYYY-NNNN` and saves metadata. **Disconnected from investigator.** |
| `POST /api/cases/{case_id}/evidence` | `routes.py` → `upload_evidence` | SQLite `evidence_files` + `originals/{id}/` | **Works for file storage only.** Stores JPEG/PNG/PDF up to 10 MB with SHA-256. **Never analyzed.** |
| `GET /api/cases/{case_id}` | `routes.py` → `get_case` | SQLite `cases` + `evidence_files` | **Works for DB read only.** Returns uploaded file metadata; no run/analysis state. |
| `GET /api/demo-cases` | `routes_agent.py` → `list_demo_cases` | `data/cases/*.json` + `data/runs/*.json` | **Working (Demo JSON track).** Lists `CASE_02`, `CASE_03`. |
| `GET /api/demo-cases/{case_id}/files/{name}` | `routes_agent.py` → `get_demo_case_file` | `data/cases/*.json` whitelist | **Working (Demo JSON track).** Serves whitelisted photos; rejects FIR text files and traversal. |
| `POST /api/runs/{case_id}/start` | `routes_agent.py` → `start_case_run` | `RunStore` + `data/cases/*.json` | **Working (Demo JSON track ONLY).** Rejects DB-uploaded cases with `404 CASE_NOT_FOUND`. |
| `GET /api/runs/{case_id}` | `routes_agent.py` → `get_case_run` | `data/runs/{case_id}.json` | **Working (Demo JSON track ONLY).** Polls `AgentRun` + `scores` + `review_history`. |
| `POST /api/runs/{case_id}/resume` | `routes_agent.py` → `resume_case_run` | `RunStore` + `investigator.resume` | **Working (Demo JSON track ONLY).** Re-runs physics/claims/gaps/routing with `skid_length_m` & `skid_owner`. |
| `POST /api/runs/{case_id}/review` | `routes_agent.py` → `review_case_indicator` | `RunStore` + `review.apply_indicator_review` | **Working (Demo JSON track ONLY).** Updates risk score & routing with audit trail. |
| `POST /api/runs/{case_id}/export-pdf` | `routes_reports.py` → `export_case_report_pdf` | `report_service.build_report` | **Working (Demo JSON track ONLY).** Text-only A4 PDF verified by `pypdf`; no 3D screenshots. |
| `GET /api/reports/{report_id}/download` | `routes_reports.py` → `download_report_pdf` | `data/reports/{report_id}.pdf` | **Working.** Serves generated PDF with path-traversal protection. |

---

## 6. Actual Backend Workflow (End-to-End Code Path Trace)

Tracing the 10-step real accident case workflow against the actual codebase reveals **two completely disconnected tracks**:

| Workflow Step | Track A: Real Uploaded Case (`POST /api/cases`) | Track B: Demo JSON Case (`data/cases/case_02.json`) |
|---|---|---|
| **1. Create Case** | `routes.create_case()` inserts row in SQLite `cases` (`id=1`, `case_number="CI-2026-0001"`). | Static JSON files `case_02.json` / `case_03.json` manually authored in `backend/data/cases/`. |
| **2. Upload Photos & FIR** | `routes.upload_evidence()` validates magic bytes (JPEG/PNG/PDF), writes `originals/{id}/{uuid}.{ext}`, inserts `EvidenceFile` (`label` in `vehicle_a|vehicle_b|scene|document`). | Hardcoded paths inside JSON (`data/vision_samples/...`, `data/fir_samples/...`). |
| **3. Store Evidence** | **Implemented** in `storage.save_evidence_file()`. | Pre-populated static files on disk. |
| **4. Image Analysis** | **NOT CONNECTED.** No endpoint or trigger calls `vision_service.analyze_image()` on `EvidenceFile` rows. | **Implemented** in `tools.run_vision()` → `vision_service.analyze_image()` (OpenCV + Gemini Vision + SHA-256 cache). |
| **5. Extract Accident Info** | **NOT CONNECTED.** Also, `upload_evidence` accepts PDF (`kind="document"`), whereas `document_service.extract_facts()` only accepts plain `str` text and never parses PDFs via `pypdf`. | **Implemented** in `tools.run_extraction()` → `document_service.extract_facts()` on `.txt` FIR files. |
| **6. Run Investigator** | **DEAD END.** Calling `POST /api/runs/1/start` or `CI-2026-0001/start` fails with `404 CASE_NOT_FOUND` because `RunStore.resolve_case()` only checks `data/cases/*.json`. | **Implemented** via `RunStore.start_run()` → `investigator.run()` (`StateGraph`: `plan→act→observe→critic→finish`). |
| **7. Forensic Calculations** | **NOT CONNECTED** to uploaded cases; **no 3D/spatial reconstruction** (no impact point, trajectories, heading, or road-condition $\mu$ mapping). | **Partial:** `tools.run_physics()` calls `forensic_solver.skid_to_speed()` with hardcoded $\mu=[0.5, 0.7, 0.8]$, ignoring `case_input.road_condition`. |
| **8. Damage Matching** | **NOT CONNECTED.** | **Implemented** in `tools.check_damage_match()` → `vision_service.damage_match()`. |
| **9. Findings & Risk** | **NOT CONNECTED.** | **Implemented** in `tools.compare_claim()`, `tools.score_risk()`, `tools.detect_gaps()`, `tools.route_case()`. |
| **10. Report Generation** | **NOT CONNECTED.** | **Implemented** in `routes_reports.export_case_report_pdf()` → `report_service.build_report()` (text-only PDF; no 3D screenshots). |

**Bottom Line:** Uploaded cases **never reach the investigator workflow**. The investigator currently operates exclusively on predefined demo JSON files in `backend/data/cases/` and returns claim-review JSON (`AgentRun`), **not** any 3D spatial reconstruction payload.

---

## 7. Existing 3D Capabilities & Road Environment Audit

### 7.1 Existing 3D Capabilities
- **High-detail 3000m × 3000m Indian City:** Terrain, water bodies, 160 buildings (18 archetypes), vegetation, streetlights, traffic signals, gantries, perimeter guardrails, and a 2,149m GP circuit.
- **Both target GLBs loaded at 1:1m scale:** `ToyotaFortunerLegender.tsx` and `MercedesGls580.tsx` with working wheel steer/spin pivots, suspension tilt, glass transparency, and emissive lighting.
- **120 Hz Vehicle Physics & Surface Sampling:** `getDrivableSurfaceInfo` resolves ground roads vs elevated flyover/bridge decks; `stepVehiclePhysics` handles longitudinal acceleration/braking, lateral slip, yaw rate, and road-grade pitch/roll.
- **874-node A\* Road Navigation:** `RoadNavigation.ts` already computes continuous road paths (`computeRoadRoute`) across curves and stitched intersections.
- **Smooth Camera Damping & Weather/Lighting:** `CameraController.tsx` already implements smooth exponential lerp transitions and 5 lighting + 5 weather presets.

### 7.2 Road & Environment Support Audit (`src/city/RoadNetworkData.ts`)

| Requested Road / Environment Type | Current Status | Exact Asset / Code Reference | Gap for Reconstruction |
|---|---|---|---|
| **Straight roads** | **Present** | Segments in `ROAD_SEGMENTS` (e.g., `art-nw-cbd`, `nh-main-corridor`, `res-street-1`) | No road-type query API for reconstruction placement |
| **Curved roads** | **Present** | All `26` segments use `CatmullRomCurve3`; `hill-scenic-drive` has S-curves & hairpins | Need arc-length lane-offset sampler (`getLanePoseAt`) |
| **Multi-lane roads** | **Present** | `lanes: 4` and `lanes: 6` with `hasMedian` / `medianWidth` (e.g., `nh-main-corridor` 32m, `art-nw-cbd` 26m) | `getGroundRoadProximity` only computes distance to centerline, not per-lane centerlines |
| **Highways** | **Present** | `nh-main-corridor` (`national_highway`, 80 km/h), `sh-coastal-corridor`, `perimeter-ring-west/south` | Present |
| **T-junctions** | **Present** | `int-lakefront-t`, `int-se-parkway-t` in `INTERSECTION_NODES` | Need intersection-approach vector helper for crossing collisions |
| **Four-way intersections** | **Present** | `int-cbd-4way`, `int-commercial-4way` | Need signal/phase & crossing-arm pose lookup |
| **Roundabouts** | **Present** | `int-central-roundabout` (`CENTRAL_ROUNDABOUT`, r=26–46m, 5-way) | Need circular lane-angle pose helper |
| **Urban roads** | **Present** | `commercial`, `residential`, `industrial`, `connecting`, `service` categories | Present |
| **Flyovers** | **Present** | `flyover-main-viaduct` (up to y=12.6m), `flyover-cross-overpass` (y=10.5m) | `getNearestSafeRoadPose` skips `isElevated`; reconstruction sampler must support elevated decks |
| **Underpasses** | **Present** | `sec-underpass-tube` & `int-underpass-cbd` (down to y=-4.6m) | `getNearestSafeRoadPose` skips `isUnderpass`; reconstruction sampler must support `y_grade < 0` |
| **Sloping roads** | **Present** | `hill-scenic-drive` (y=0.8→26.5m), `perimeter-ring-west` (up to y=20m), flyover & underpass ramps | `forensic_solver.py` assumes `"level road"`; grade slope should be fed from 3D terrain/road tangent |
| **Parking areas** | **MISSING** | Hero mall/hospital/terminal exist in `BuildingLayoutData.ts`, **no parking lot geometry or drivable surface exists** | Add dedicated drivable parking bay/lot polygons (e.g., near `hero-central-mall`, `hero-city-hospital`, `hero-transit-terminal`) in `SurfaceGrip.ts` + `RoadNetwork.tsx` |
| **Road merging & exit areas** | **PARTIAL** | `flyover-ramp-west`, `flyover-ramp-east`, `int-nh-west-interchange`, `nh-service-south/north` exist, **but `flyover-ramp-west/east` have `connectedIntersections: []` and lack gore-taper acceleration/deceleration lanes** | Add explicit merge/exit taper anchor definitions + gore markings without altering existing road splines |

---

## 8. Missing Capabilities

### Backend Missing Capabilities
1. **Unified Case Pipeline:** Ability to start `investigator.run` on DB-backed uploaded cases (`Case` / `EvidenceFile`) and persist/serve `AgentRun` linked to `case_id` / `case_number`.
2. **PDF & Description Ingestion:** `pypdf` text extraction for uploaded PDF FIR documents; structured ingestion of user-typed accident descriptions, date/time, road type, weather/visibility, and vehicle metadata (make/model/mass).
3. **Structured 3D Reconstruction Output:** No schema, service, or endpoint produces vehicle identities, dimensions, road-type classification, initial/collision/final poses, trajectories, timeline keyframes, or provenance-wrapped physical parameters.
4. **Road-Condition Friction Coupling:** `forensic_solver.skid_to_speed` does not adjust $\mu$ for `wet` / `heavy_rain` / `gravel` / `slope`.
5. **Screenshot-Enabled PDF Reports:** `report_service.py` cannot receive or embed 3D viewport screenshots (`PNG`/`JPEG`) or render 3D reconstruction provenance/uncertainty sections.

### 3D Frontend Missing Capabilities
1. **API Client & Upload Workflow:** No UI or HTTP service to create cases, upload Vehicle A/B photos + FIR text/PDF + accident metadata, poll `/api/runs/{case_id}`, submit missing skid measurements (`/resume`), or export PDFs.
2. **Dual-Vehicle Scene Mode (`reconstruct`):** `PlayerVehicleRig` only spawns a single vehicle; no multi-vehicle scene rig mounts `ToyotaFortunerLegender` and `MercedesGls580` simultaneously.
3. **Reconstruction & Timeline Engine:** No keyframe/physics-guided interpolation across `INITIAL_SCENE → PRE_IMPACT → COLLISION → POST_IMPACT → FINAL_REST → DAMAGE_INSPECTION` with `PLAY`, `PAUSE`, `REPLAY`, `SLOW MOTION`, and `SCRUB TIMELINE`.
4. **Road Anchor & Lane Positioning Resolver:** No module maps backend road type / description + lane index to exact 3D `(x, y, z, yaw, pitch)` coordinates across all 13+ road environments (including parking and merge/exit areas).
5. **Forensic Visual Overlays:** No 3D path ribbons, skid-mark overlays from backend measurements, collision impact marker, photograph-guided damage zone highlights/callouts, evidence pin markers, or uncertainty cones/bands.
6. **Investigation Camera Suite & Screenshot Capture:** Missing dedicated investigation cameras (Front, Rear, Left-Side, Right-Side, Three-Quarter, Collision-Point, Vehicle Damage Close-Up) and `gl.domElement.toDataURL('image/png')` multi-angle capture pipeline for the PDF report.

---

## 9. Integration Problems

1. **Two Isolated Backend Case Worlds (`routes.py` vs `routes_agent.py`):**
   - `routes.py` uses integer SQLite `Case.id` and `originals/{case_id}/`.
   - `routes_agent.py` uses string demo IDs (`CASE_02`) from `data/cases/*.json` via `RunStore.resolve_case()`.
   - Uploading evidence through `/api/cases` can never invoke the LangGraph investigator or PDF exporter.
2. **CORS Port Mismatch:**
   - `backend/app/config.py` defaults `cors_origins` to `"http://localhost:3000"`.
   - `3d-crashworld/vite.config.ts` serves the frontend on port `5174`. Browser requests from `http://localhost:5174` will be blocked by CORS unless `CORS_ORIGINS` is updated.
3. **Missing `vehicle_model` / `vehicle_type` Binding:**
   - Backend `EvidenceLabel` is only `"vehicle_a" | "vehicle_b" | "scene" | "document"`; `VisionObservation` does not identify whether an uploaded photo is a Toyota Fortuner or Mercedes-Benz GLS 580, nor does `CaseCreateRequest` accept vehicle selections.
4. **Prompt Constraint vs 3D Reconstruction Needs:**
   - `vision_service.py` (`VISION_SYSTEM_PROMPT` rule 9) explicitly forbids Gemini from estimating speed, impact angle, or crush depth. This is great for forensic honesty (`OBSERVED` vs `CALCULATED`), meaning **a dedicated deterministic reconstruction builder service** must translate verified damage zones + road geometry + available measurements into plausible 3D keyframes while preserving `UNKNOWN` provenance where measurements are absent.
5. **PDF Integrity Verifier Coupling:**
   - `report_service.verify_report_integrity()` uses regexes on `pypdf`-extracted text (`Run ID:`, `Risk Score for ...`, `Calculated Speed Range ...`, `Recommended Route:`). Any extension to `report_service.py` must keep these exact strings intact or update the verifier in lockstep.
6. **Single-Vehicle Assumption in 3D State:**
   - `App.tsx` and `CityScene.tsx` treat `vehicleId` as a single global selection. Reconstruction mode requires independent state for `vehicle_a` and `vehicle_b` (each with its own `VehicleId`, pose, damage zones, and telemetry).

---

## 10. Proposed Architecture (3D Reconstruction Engine, Cameras, Timeline & Report)

### 10.1 High-Level System Architecture

```text
+-----------------------------------------------------------------------------------+
|                        FRONTEND (3d-crashworld: React + R3F)                      |
|                                                                                   |
|  [Case Intake & Evidence Drawer]   [ReconstructionHUD & Timeline]   [Report Modal] |
|     - Upload Vehicle A/B photos       - Play/Pause/Replay/SlowMo     - Capture    |
|     - Upload FIR (.txt/.pdf)          - Timeline Scrub (0..100%)       Multi-View |
|     - Case & Vehicle Metadata         - 10 Investigation Cameras       Screenshots|
|     - Submit Skid / Review            - Overlays & Provenance Panel  - Export PDF |
|                 |                                  ^                       |      |
|                 v                                  |                       |      |
|  [src/api/crashIntelClient.ts] <-------------------+-----------------------+      |
|                 |  REST JSON + Multipart Upload + Base64/Multipart Screenshots    |
+-----------------|-----------------------------------------------------------------+
                  v
+-----------------------------------------------------------------------------------+
|                      BACKEND (FastAPI + LangGraph: CrashSentinalAI)               |
|                                                                                   |
|  [routes_cases_v2 / unified RunStore]                                             |
|     - Resolves BOTH DB Cases (CI-YYYY-NNNN / id) AND Demo Cases (CASE_02/03)      |
|     - Extracts PDF FIR text via pypdf when evidence.kind == "document"            |
|                 |                                                                 |
|                 v                                                                 |
|  [LangGraph Investigator] ---> [ReconstructionService (NEW)]                      |
|     - document_service           - Maps road_type/condition/damage_zones/physics  |
|     - vision_service             - Outputs strict ProvenanceValue<T> fields       |
|     - forensic_solver            - Never invents UNKNOWN physical numbers         |
|     - risk/routing_engine        - Emits 3D ReconstructionPayload JSON            |
|                                                |                                  |
|  [report_service.py (Extended)] <--------------+ (embeds 3D screenshots + views)  |
+-----------------------------------------------------------------------------------+
```

### 10.2 3D Reconstruction Engine (Using Existing World & Vehicles)
- **Preserve Existing World & Models:** Keep `NaturalTerrain`, `RoadNetwork`, `IndianCityBuildings`, `IndianVegetation`, `CityInfrastructure`, `CityLighting`, `WeatherEffects`, and both GLBs (`ToyotaFortunerLegender.tsx` and `MercedesGls580.tsx`) unmodified in visual style and rendering engine (`Three.js` + `R3F`).
- **New `appMode: 'reconstruct'` in `App.tsx` & `CityScene.tsx`:**
  - Mounts `<ReconstructionScene>` containing **two independent `<VehicleModelLoader>` instances** (`vehicle_a` and `vehicle_b`), each with its own `chassisTiltRef`, `flSteerRef`, `frSteerRef`, `wheelSpinRefs`, and damage-zone visualization props.
  - **Never** merges the two GLBs and **never** creates substitute vehicle meshes.
- **Road & Environment Anchor Resolver (`src/reconstruction/RoadSceneResolver.ts`):**
  - Indexes all 26 `ROAD_SEGMENTS`, 8 `INTERSECTION_NODES`, `CENTRAL_ROUNDABOUT`, and new **Parking Areas** + **Merge/Exit Taper Anchors**.
  - Given `road_type` (e.g., `four_way`, `t_junction`, `roundabout`, `highway`, `flyover`, `underpass`, `sloping_road`, `curved_road`, `straight_road`, `urban_road`, `parking_area`, `merge_exit`) and optional `location_text` keywords (e.g., `"MG Road"`, `"NH-65"`, `"Lakefront"`, `"Hill"`), selects the canonical road/junction anchor and computes exact lane-offset world transforms `(x, y, z, yaw, pitch)` using `getDrivableSurfaceInfo` & curve tangents.
- **Trajectory & Timeline Engine (`src/reconstruction/TimelineEngine.ts`):**
  - Evaluates vehicle transforms across normalized/seconds-based timeline phases:
    1. `INITIAL_SCENE` ($t = 0\text{ s}$)
    2. `PRE_IMPACT` ($0 \to t_{\text{impact}}$: approach along lane spline + braking pitch dive + skid-mark growth if `skid_length_m` is `MEASURED`)
    3. `COLLISION` ($t_{\text{impact}}$: contact alignment matching observed `damage_zone` on Vehicle A & Vehicle B + impact flash/ring marker)
    4. `POST_IMPACT` ($t_{\text{impact}} \to t_{\text{rest}}$: damped post-impact separation/yaw deflection; labeled `ASSUMED` / illustrative if post-impact measurements are `UNKNOWN`)
    5. `FINAL_REST` ($t_{\text{rest}}$: resting poses + hazard blinkers)
    6. `DAMAGE_INSPECTION` (focus hold for close-up inspection)
  - Supports **PLAY**, **PAUSE**, **REPLAY**, **SLOW MOTION** (`0.1x`, `0.25x`, `0.5x`, `1.0x`), and **SCRUB TIMELINE** (`0%–100%`).
- **Photograph-Guided Damage Visualization (`src/reconstruction/DamageOverlayRig.tsx`):**
  - Maps backend `DamageZone` (`front_bumper`, `rear_bumper`, `left_front`, `right_front`, `left_door`, `right_door`, `left_rear`, `right_rear`, `roof`) to vehicle-local 3D bounding anchors derived from `VEHICLE_CATALOG` dimensions (`length`, `width`, `height`).
  - Renders translucent severity-coded volumetric highlight shells (`minor` amber, `moderate` orange, `severe` red, `unclear` slate) + 3D callout pins linking directly to the uploaded evidence photo ID and AI-observed description.
  - For `ToyotaFortunerLegender`, optional subtle local offset/tint on matching named parts (`Front_Bumper`, `Rear_Bumper`, `Hood`, `Doors_Front`, `Doors_Rear`); for `MercedesGls580` (single `Body_Panels` mesh), uses zone-anchored overlay meshes + `Front_Grille_Badge` / light dimming so both vehicles support all 9 zones consistently.
- **Visual Overlays (`src/reconstruction/ForensicOverlays.tsx`):**
  - Pre-impact & post-impact trajectory ribbons (solid when `MEASURED`/`CALCULATED`, dashed when `ASSUMED`).
  - Collision point 3D reticle + impulse vector arrow.
  - Evidence markers (skid start/end pins with measured length label, photo camera frustum markers).
  - Measurement annotations (`<Html>` badges showing value + provenance badge, e.g., `18.0 m [MEASURED]`, `56.6 km/h [CALCULATED]`, `Impact Speed: UNKNOWN`).
  - Uncertainty indicators (translucent positional uncertainty ellipse / angular cone around `ASSUMED` paths and `UNKNOWN` pre-impact bounds).

### 10.3 Investigation Camera Design (`src/reconstruction/ReconstructionCameras.ts`)
Uses smooth exponential damping (`1 - exp(-lambda * dt)`, extending `CameraController.tsx`) across all 10 required camera modes:
1. **Aerial Overview** — Elevated 45° overview framing the full road corridor, both vehicles, and surrounding landmarks.
2. **Top-Down** — Near-orthographic overhead plan view (`maxPolarAngle ~ 0.08`) ideal for lane alignment, skid marks, and trajectory diagrams.
3. **Front** — Vehicle-aligned front elevation facing the primary striking/front-damaged vehicle.
4. **Rear** — Rear elevation behind the struck/trailing vehicle showing rear-bumper impact & lane position.
5. **Left-Side** — Lateral profile perpendicular to the collision axis from `-X` local side.
6. **Right-Side** — Lateral profile perpendicular to the collision axis from `+X` local side.
7. **Three-Quarter** — Classic forensic 3/4 isometric perspective of the collision pair.
8. **Collision-Point** — Tight focus centered on the exact `collision_point` coordinates.
9. **Vehicle Damage Close-Up** — Cycles/targets each vehicle's primary `damage_zone` local anchor at ~3.2m distance for photo-vs-3D comparison.
10. **Free Orbit** — Unconstrained `OrbitControls` around the collision centroid or selected vehicle.

### 10.4 Report Integration (`report_service.py` + `routes_reports.py`)
- Extend `POST /api/runs/{case_id}/export-pdf` to optionally accept JSON/multipart screenshot payloads captured from the Three.js `<Canvas>` (`gl={{ preserveDrawingBuffer: true }}` or synchronous render-before-capture):
  - `overview_top_down`, `overview_aerial`, `collision_point`, `damage_vehicle_a`, `damage_vehicle_b`, `three_quarter`.
- Validate uploaded screenshots (PNG/JPEG magic bytes, max size, safe temp/memory buffer—no arbitrary paths).
- Embed into a new **"3D Scene Reconstruction & Visual Views"** section in `_ReconstructionReportPDF` via `FPDF.image(...)`, alongside:
  - Vehicle specs (make/model, dimensions, mass) & road environment metadata.
  - Provenance-tagged reconstruction parameters (`USER_PROVIDED`, `MEASURED`, `AI_OBSERVED`, `CALCULATED`, `ASSUMED`, `UNKNOWN`).
  - Explicit **Reconstruction Uncertainty & Limitations** block reiterating illustrative status when physical inputs are `ASSUMED` or `UNKNOWN`.
- Preserve all existing `verify_report_integrity(pdf_bytes, parsed_run)` regex assertions so existing tests continue to pass untouched.

---

## 11. Proposed JSON Data Contract with Example

Endpoint: `GET /api/runs/{case_id}/reconstruction` (and optionally embedded under `reconstruction` in `GET /api/runs/{case_id}`).

### 11.1 Provenance Envelope (`ProvenanceValue<T>`)
Every important value in the contract uses a strict provenance wrapper:
- `provenance`: `"USER_PROVIDED" | "MEASURED" | "AI_OBSERVED" | "CALCULATED" | "ASSUMED" | "UNKNOWN"`
- `value`: actual typed value, or `null` when `provenance === "UNKNOWN"` (**never invent a number for `UNKNOWN`**)
- `unit`: e.g. `"m"`, `"km/h"`, `"kg"`, `"deg"`, `"mu"`, or `null`
- `source`: exact origin (e.g., `"case_input.measurements.skid_length_m"`, `"vision:CASE_02_1_c2_teal_sedan"`, `"forensic_solver.skid_to_speed"`)
- `confidence`: `0.0–1.0` where meaningful (e.g., AI vision), otherwise `null`
- `explanation`: human-readable justification
- `usable_for_physics`: `boolean` (`true` only for verified `MEASURED`, `CALCULATED`, or confirmed `USER_PROVIDED` physical inputs; `false` for `AI_OBSERVED`, `ASSUMED`, and `UNKNOWN`)

### 11.2 Complete Example JSON Payload

```json
{
  "schema_version": "1.0.0",
  "case_info": {
    "case_id": "CI-2026-0001",
    "case_number": "CI-2026-0001",
    "run_id": "81ada57789db45eea55a1d673e5638b1",
    "accident_description": {
      "value": "Rear-end collision at urban signalized commercial junction when leading SUV stopped abruptly.",
      "unit": null,
      "provenance": "USER_PROVIDED",
      "source": "case_create_request.accident_description",
      "confidence": null,
      "explanation": "Supplied by investigator at case creation.",
      "usable_for_physics": false
    },
    "accident_location": {
      "value": "MG Commercial Square 4-Way Junction",
      "unit": null,
      "provenance": "USER_PROVIDED",
      "source": "case_create_request.location_text",
      "confidence": null,
      "explanation": "Matched to 3D city anchor int-commercial-4way.",
      "usable_for_physics": false
    },
    "occurred_at_iso": {
      "value": null,
      "unit": "ISO-8601",
      "provenance": "UNKNOWN",
      "source": "case_create_request.occurred_at",
      "confidence": null,
      "explanation": "Date and time of collision were not provided.",
      "usable_for_physics": false
    },
    "road_type": {
      "value": "four_way",
      "unit": null,
      "provenance": "USER_PROVIDED",
      "source": "case_create_request.road_type",
      "confidence": null,
      "explanation": "User selected 4-way urban intersection.",
      "usable_for_physics": false
    },
    "road_condition": {
      "value": "dry",
      "unit": null,
      "provenance": "USER_PROVIDED",
      "source": "case_create_request.road_condition",
      "confidence": null,
      "explanation": "Used to select dry asphalt surface preset and friction bounds.",
      "usable_for_physics": true
    },
    "weather_visibility": {
      "value": "clear",
      "unit": null,
      "provenance": "ASSUMED",
      "source": "default_clear_daylight_assumption",
      "confidence": null,
      "explanation": "Weather/visibility not supplied; defaulting scene render to clear afternoon.",
      "usable_for_physics": false
    }
  },
  "vehicles": [
    {
      "vehicle_id": "vehicle_a",
      "party": "DRIVER_A",
      "vehicle_type": "suv",
      "vehicle_model": "toyota_fortuner",
      "display_name": "Toyota Fortuner Legender 4x4",
      "dimensions_m": {
        "length": { "value": 4.782, "unit": "m", "provenance": "ASSUMED", "source": "VehicleCatalog.toyota_fortuner", "confidence": null, "explanation": "Catalog dimensions for selected 3D model.", "usable_for_physics": true },
        "width": { "value": 1.856, "unit": "m", "provenance": "ASSUMED", "source": "VehicleCatalog.toyota_fortuner", "confidence": null, "explanation": "Body width excluding mirrors.", "usable_for_physics": true },
        "height": { "value": 1.814, "unit": "m", "provenance": "ASSUMED", "source": "VehicleCatalog.toyota_fortuner", "confidence": null, "explanation": "Catalog height.", "usable_for_physics": true }
      },
      "mass_kg": {
        "value": 2180.0,
        "unit": "kg",
        "provenance": "ASSUMED",
        "source": "VehicleCatalog.toyota_fortuner.massKg",
        "confidence": null,
        "explanation": "Curb weight from catalog; actual passenger/cargo load unknown.",
        "usable_for_physics": false
      },
      "initial_position": {
        "value": [-248.4, 0.25, 189.2],
        "unit": "m",
        "provenance": "ASSUMED",
        "source": "road_anchor:comm-sw-boulevard:lane_1",
        "confidence": null,
        "explanation": "Placed 24.0 m upstream of collision point along approach lane centerline.",
        "usable_for_physics": false
      },
      "final_position": {
        "value": [-266.8, 0.25, 202.9],
        "unit": "m",
        "provenance": "ASSUMED",
        "source": "illustrative_post_impact_stop",
        "confidence": null,
        "explanation": "Illustrative resting position 1.1 m behind Vehicle B; no field survey coordinates provided.",
        "usable_for_physics": false
      },
      "orientation_yaw_rad": {
        "value": -2.214,
        "unit": "rad",
        "provenance": "ASSUMED",
        "source": "road_tangent:comm-sw-boulevard",
        "confidence": null,
        "explanation": "Aligned with carriageway forward tangent (+Z model forward).",
        "usable_for_physics": false
      },
      "direction_of_travel": "Approaching int-commercial-4way southwest along MG Commercial Boulevard",
      "speed_pre_braking_kmh": {
        "value": { "low": 47.8, "nominal": 56.6, "high": 60.5 },
        "unit": "km/h",
        "provenance": "CALCULATED",
        "source": "forensic_solver.skid_to_speed",
        "confidence": null,
        "explanation": "Calculated from 18.0 m measured skid mark using mu=[0.50, 0.70, 0.80] (start-of-skid speed, not impact speed).",
        "usable_for_physics": true
      },
      "speed_claimed_kmh": {
        "value": 25.0,
        "unit": "km/h",
        "provenance": "USER_PROVIDED",
        "source": "FIR (DRIVER_A): quote_verified=true",
        "confidence": null,
        "explanation": "Driver A claimed 25 km/h BEFORE_BRAKING; conflicts with calculated range.",
        "usable_for_physics": false
      },
      "speed_at_impact_kmh": {
        "value": null,
        "unit": "km/h",
        "provenance": "UNKNOWN",
        "source": "forensic_solver.limitations",
        "confidence": null,
        "explanation": "Skid-to-speed yields start-of-skid speed only; impact speed cannot be computed without crush/post-impact measurements.",
        "usable_for_physics": false
      },
      "evidence_refs": ["ev_1_fortuner_front.jpg", "fir_statement.txt"]
    },
    {
      "vehicle_id": "vehicle_b",
      "party": "DRIVER_B",
      "vehicle_type": "suv",
      "vehicle_model": "mercedes_gls_580",
      "display_name": "Mercedes-Benz GLS 580 4MATIC",
      "dimensions_m": {
        "length": { "value": 5.212, "unit": "m", "provenance": "ASSUMED", "source": "VehicleCatalog.mercedes_gls_580", "confidence": null, "explanation": "Catalog dimensions.", "usable_for_physics": true },
        "width": { "value": 1.997, "unit": "m", "provenance": "ASSUMED", "source": "VehicleCatalog.mercedes_gls_580", "confidence": null, "explanation": "Body width excluding mirrors.", "usable_for_physics": true },
        "height": { "value": 1.823, "unit": "m", "provenance": "ASSUMED", "source": "VehicleCatalog.mercedes_gls_580", "confidence": null, "explanation": "Catalog height.", "usable_for_physics": true }
      },
      "mass_kg": {
        "value": 2555.0,
        "unit": "kg",
        "provenance": "ASSUMED",
        "source": "VehicleCatalog.mercedes_gls_580.massKg",
        "confidence": null,
        "explanation": "Catalog curb weight.",
        "usable_for_physics": false
      },
      "initial_position": {
        "value": [-266.2, 0.25, 202.4],
        "unit": "m",
        "provenance": "ASSUMED",
        "source": "road_anchor:comm-sw-boulevard:lane_1",
        "confidence": null,
        "explanation": "Placed ahead of Vehicle A in same lane approaching stop line.",
        "usable_for_physics": false
      },
      "final_position": {
        "value": [-271.5, 0.25, 206.4],
        "unit": "m",
        "provenance": "ASSUMED",
        "source": "illustrative_post_impact_rest",
        "confidence": null,
        "explanation": "Illustrative post-impact resting offset; exact rest position not measured.",
        "usable_for_physics": false
      },
      "orientation_yaw_rad": {
        "value": -2.214,
        "unit": "rad",
        "provenance": "ASSUMED",
        "source": "road_tangent:comm-sw-boulevard",
        "confidence": null,
        "explanation": "Aligned with carriageway forward tangent.",
        "usable_for_physics": false
      },
      "direction_of_travel": "Slowing/stopped ahead of Vehicle A in same lane",
      "speed_pre_braking_kmh": {
        "value": null,
        "unit": "km/h",
        "provenance": "UNKNOWN",
        "source": "FIR (DRIVER_B)",
        "confidence": null,
        "explanation": "Driver B did not state a numeric speed and no skid marks are attributed to Vehicle B.",
        "usable_for_physics": false
      },
      "speed_claimed_kmh": {
        "value": null,
        "unit": "km/h",
        "provenance": "UNKNOWN",
        "source": "FIR (DRIVER_B)",
        "confidence": null,
        "explanation": "No numeric speed stated.",
        "usable_for_physics": false
      },
      "speed_at_impact_kmh": {
        "value": null,
        "unit": "km/h",
        "provenance": "UNKNOWN",
        "source": "missing_vehicle_b_telemetry",
        "confidence": null,
        "explanation": "Impact speed unknown.",
        "usable_for_physics": false
      },
      "evidence_refs": ["ev_2_mercedes_rear.jpg", "fir_statement.txt"]
    }
  ],
  "damages": [
    {
      "vehicle_id": "vehicle_a",
      "damaged_component": "front_bumper_left_fender",
      "damage_zone": "left_front",
      "additional_zones": ["front_bumper"],
      "damage_severity": "severe",
      "visible_deformation": {
        "value": "Severe crush damage to left front hood and front bumper.",
        "unit": null,
        "provenance": "AI_OBSERVED",
        "source": "vision:ev_1_fortuner_front.jpg",
        "confidence": 0.95,
        "explanation": "Unverified Gemini Vision observation; requires human confirmation.",
        "usable_for_physics": false
      },
      "evidence_image_id": "ev_1_fortuner_front",
      "evidence_image_url": "/api/cases/1/evidence/2/file",
      "fir_match_status": "PARTIAL",
      "ai_findings": [
        "FIR stated front_bumper; Vision observed left_front + front_bumper (PARTIAL match)."
      ]
    },
    {
      "vehicle_id": "vehicle_b",
      "damaged_component": "rear_bumper_assembly",
      "damage_zone": "rear_bumper",
      "additional_zones": [],
      "damage_severity": "moderate",
      "visible_deformation": {
        "value": "Visible deformation and scuffing across rear bumper.",
        "unit": null,
        "provenance": "AI_OBSERVED",
        "source": "vision:ev_2_mercedes_rear.jpg",
        "confidence": 0.95,
        "explanation": "Unverified Gemini Vision observation; requires human confirmation.",
        "usable_for_physics": false
      },
      "evidence_image_id": "ev_2_mercedes_rear",
      "evidence_image_url": "/api/cases/1/evidence/3/file",
      "fir_match_status": "FULL",
      "ai_findings": [
        "FIR rear_bumper matches Vision rear_bumper (FULL match)."
      ]
    }
  ],
  "reconstruction": {
    "road_geometry": {
      "city_segment_id": "comm-sw-boulevard",
      "intersection_id": "int-commercial-4way",
      "road_type": "four_way",
      "lanes": 4,
      "width_m": 25.0,
      "grade_slope_rad": 0.0,
      "provenance": "ASSUMED"
    },
    "collision_location": {
      "value": [-264.5, 0.25, 200.8],
      "unit": "m",
      "provenance": "ASSUMED",
      "source": "junction_approach_anchor",
      "confidence": null,
      "explanation": "Anchored upstream of int-commercial-4way stop line; exact GPS coordinates not provided.",
      "usable_for_physics": false
    },
    "collision_sequence": "Rear-end impact: Vehicle A front/left-front contacts Vehicle B rear bumper during braking.",
    "movement_paths": {
      "vehicle_a": {
        "waypoints": [[-248.4, 0.25, 189.2], [-253.8, 0.25, 193.2], [-264.5, 0.25, 200.8], [-266.8, 0.25, 202.9]],
        "skid_start_point": [-250.1, 0.25, 190.4],
        "skid_end_point": [-264.5, 0.25, 200.8],
        "provenance": "ASSUMED"
      },
      "vehicle_b": {
        "waypoints": [[-266.2, 0.25, 202.4], [-268.2, 0.25, 203.9], [-271.5, 0.25, 206.4]],
        "provenance": "ASSUMED"
      }
    },
    "physical_measurements": {
      "skid_length_m": {
        "value": 18.0,
        "unit": "m",
        "provenance": "MEASURED",
        "source": "case_input.measurements.skid_length_m",
        "confidence": null,
        "explanation": "Measured scene skid mark attributed to VEHICLE_A.",
        "usable_for_physics": true
      },
      "friction_mu_range": {
        "value": { "low": 0.50, "nominal": 0.70, "high": 0.80 },
        "unit": "mu",
        "provenance": "ASSUMED",
        "source": "forensic_solver.default_dry_asphalt_range",
        "confidence": null,
        "explanation": "Standard dry asphalt tire-road friction bounds.",
        "usable_for_physics": true
      },
      "brake_point_claimed_m": {
        "value": 15.0,
        "unit": "m",
        "provenance": "USER_PROVIDED",
        "source": "FIR (DRIVER_A)",
        "confidence": null,
        "explanation": "Driver A stated braking 15 m before impact.",
        "usable_for_physics": false
      }
    },
    "uncertainty": {
      "position_radius_m": 6.0,
      "heading_tolerance_deg": 5.0,
      "is_illustrative_only": true,
      "limitations": [
        "Absolute world coordinates are anchored to matching synthetic 3D city geometry because GPS/total-station survey coordinates were not supplied.",
        "Post-impact resting displacements and impact speeds are UNKNOWN/ASSUMED and shown for spatial visualization only."
      ]
    }
  },
  "timeline": [
    {
      "phase": "INITIAL_SCENE",
      "label": "Initial Approach",
      "t_start_s": 0.0,
      "t_end_s": 0.5,
      "description": "Vehicle A (Fortuner) approaching intersection behind Vehicle B (Mercedes GLS 580).",
      "provenance": "ASSUMED"
    },
    {
      "phase": "PRE_IMPACT",
      "label": "Braking & Measured Skid",
      "t_start_s": 0.5,
      "t_end_s": 2.0,
      "description": "Vehicle A brakes, leaving 18.0 m measured skid marks (start-of-skid speed 47.8-60.5 km/h).",
      "provenance": "CALCULATED"
    },
    {
      "phase": "COLLISION",
      "label": "Estimated Impact",
      "t_start_s": 2.0,
      "t_end_s": 2.2,
      "description": "Vehicle A left_front/front_bumper impacts Vehicle B rear_bumper.",
      "provenance": "AI_OBSERVED"
    },
    {
      "phase": "POST_IMPACT",
      "label": "Post-Impact Separation",
      "t_start_s": 2.2,
      "t_end_s": 3.4,
      "description": "Illustrative forward roll-out to resting positions (impact speed UNKNOWN).",
      "provenance": "ASSUMED"
    },
    {
      "phase": "FINAL_REST",
      "label": "Final Resting Positions",
      "t_start_s": 3.4,
      "t_end_s": 4.4,
      "description": "Both vehicles stationary with hazard lamps active.",
      "provenance": "ASSUMED"
    },
    {
      "phase": "DAMAGE_INSPECTION",
      "label": "Damage Zone Inspection",
      "t_start_s": 4.4,
      "t_end_s": 6.0,
      "description": "Interactive inspection of AI-observed damage zones vs FIR statements.",
      "provenance": "AI_OBSERVED"
    }
  ]
}
```

---

## 12. Required File Modifications

### Backend (`BACKEND/.../backend/`)
1. `app/config.py`: Expand default `cors_origins` to include `http://localhost:5174,http://127.0.0.1:5174,http://localhost:5173,http://localhost:3000`.
2. `app/models.py` & `app/schemas/__init__.py`: Extend `Case` and `CaseCreateRequest` with optional structured fields (`accident_description`, `occurred_at`, `road_type`, `weather`, `vehicle_a_model`, `vehicle_b_model`, `vehicle_a_mass_kg`, `vehicle_b_mass_kg`, `skid_length_m`, `skid_owner`).
3. `app/routes.py`: Add `GET /api/cases` (list cases), `GET /api/cases/{case_id}/evidence/{evidence_id}/file` (safe `FileResponse` for uploaded photos so the 3D UI can display them), and `POST /api/cases/{case_id}/start` (or bridge directly inside `routes_agent.py` + `RunStore`).
4. `app/agents/run_store.py`: Teach `RunStore` to resolve both demo cases (`data/cases/*.json`) AND SQLite DB cases (`Case` + `EvidenceFile`), constructing `case_input` dynamically from DB records without altering demo case behavior.
5. `app/agents/tools.py`:
   - In `run_extraction`: support reading PDF text via `pypdf.PdfReader` when the uploaded `document` file is a `.pdf`.
   - In `run_physics`: map `road_condition` (`dry`, `wet`, `heavy_rain`, `gravel`) to appropriate `mu_low/nominal/high` bounds passed into `forensic_solver.skid_to_speed` while recording the chosen friction assumption.
6. `app/routes_reports.py` & `app/services/report_service.py`: Allow `export_case_report_pdf` to receive optional 3D screenshot uploads (`PNG`/`JPEG`) + reconstruction summary, embed them in `_ReconstructionReportPDF`, and keep `verify_report_integrity` passing.

### 3D Frontend (`3d-crashworld (2)/3d-crashworld/`)
7. `src/App.tsx`: Add `'reconstruct'` to `appMode` (`'explore' | 'drive' | 'reconstruct'`), manage active case/run state, and wire the Case Intake / Reconstruction HUD / Report Export modals.
8. `src/scenes/CityScene.tsx`: Render `<ReconstructionScene>` when `appMode === 'reconstruct'`, keeping all existing `explore` and `drive` behaviors intact.
9. `src/city/RoadNetworkData.ts` & `src/city/SurfaceGrip.ts` & `src/components/roads/RoadNetwork.tsx`: Add drivable parking lot aprons/bays (e.g., adjacent to Mall, Hospital, Transit Terminal) and explicit merge/exit gore metadata without breaking existing splines or `verifyCityWorld.ts`.
10. `src/components/vehicles/ToyotaFortunerLegender.tsx` & `MercedesGls580.tsx`: Accept optional `damageZones` / `highlightZone` props (non-breaking defaults) for photograph-guided damage highlighting and zone-specific damage cues.
11. `src/components/ui/CrashIntelHUD.tsx`: Add a clean entry button (`"Accident Reconstruction"` / `"Upload Case"`) to launch the reconstruction workflow from the main HUD.

---

## 13. Required New Files

### Backend (`BACKEND/.../backend/`)
1. `app/schemas/reconstruction.py` — Pydantic v2 schemas for `ProvenanceCategory`, `ProvenanceValue`, `VehicleReconstruction`, `DamageReconstruction`, `TimelinePhase`, and `ReconstructionPayload`.
2. `app/services/reconstruction_service.py` — Deterministic builder transforming `AgentRun` + `Case` metadata + `VehicleCatalog` defaults into `ReconstructionPayload` (never inventing `UNKNOWN` values).
3. `app/routes_reconstruction.py` — Exposes `GET /api/runs/{case_id}/reconstruction` (and registers into `app/main.py`).
4. `tests/test_uploaded_case_pipeline.py` & `tests/test_reconstruction.py` — End-to-end tests for DB case → evidence upload → investigator run → reconstruction contract → PDF with screenshots.

### 3D Frontend (`3d-crashworld (2)/3d-crashworld/`)
1. `src/api/crashIntelClient.ts` — Typed REST client for `/api/cases`, `/api/demo-cases`, `/api/runs/{id}/start|resume|review|reconstruction|export-pdf`, and report download.
2. `src/types/reconstruction.ts` — TypeScript interfaces mirroring `app/schemas/reconstruction.py` (`ProvenanceValue<T>`, `ReconstructionPayload`, etc.).
3. `src/reconstruction/RoadSceneResolver.ts` — Maps backend `road_type`, `location_text`, and `lane` to exact 3D splines, intersections, roundabout, flyovers, underpasses, sloping roads, parking areas, and merge/exit zones.
4. `src/reconstruction/TimelineEngine.ts` — Pure TypeScript timeline evaluator (`INITIAL_SCENE` through `DAMAGE_INSPECTION`) computing vehicle pose, steering angle, wheel spin, pitch/roll, and active skid length at any timestamp $t$.
5. `src/reconstruction/ReconstructionScene.tsx` — Mounts both `ToyotaFortunerLegender` and `MercedesGls580` simultaneously, drives timeline playback, and renders overlays & cameras.
6. `src/reconstruction/ReconstructionCameras.ts` — Smooth 10-camera controller (`aerial`, `top`, `front`, `rear`, `left`, `right`, `three_quarter`, `collision`, `damage_closeup`, `orbit`) + synchronous multi-angle screenshot capture helper.
7. `src/reconstruction/DamageOverlayRig.tsx` & `src/reconstruction/ForensicOverlays.tsx` — 3D paths, collision marker, skid marks, damage zone shells, evidence pins, measurement badges, and uncertainty cones.
8. `src/components/ui/CaseUploadModal.tsx`, `src/components/ui/ReconstructionHUD.tsx`, `src/components/ui/DamageInspectorPanel.tsx` — UI for uploading photos/FIR/details, scrubbing timeline, switching 10 cameras, inspecting provenance & AI findings, submitting missing skid measurements, and exporting the PDF report.

---

## 14. Dependencies and Installation Requirements

- **Backend:** Inspecting `backend/requirements.txt` shows `fastapi`, `uvicorn`, `pydantic`, `pydantic-settings`, `sqlalchemy`, `python-multipart`, `google-genai`, `pytest`, `httpx`, `opencv-python-headless`, `langgraph`, `fpdf2`, and `pypdf` are **already listed**. No new Python packages are strictly required (`pypdf` already handles PDF FIR extraction, `fpdf2` already embeds PNG/JPEG images via `pdf.image()`, and `Pillow` is a transitive dependency of `fpdf2` or can be avoided by validating PNG/JPEG magic bytes directly).
- **Frontend (`3d-crashworld`):** `react`, `react-dom`, `three`, `@react-three/fiber`, `@react-three/drei`, `lucide-react`, `typescript`, and `vite` are **already installed**. No new npm packages are needed (use native `fetch` + `FormData`, and Three.js/R3F `gl.domElement.toDataURL` for screenshots).
- **Environment Setup:**
  - Set `GEMINI_API_KEY` in `CrashSentinalAI/.env` for live Gemini Vision + FIR extraction on newly uploaded cases (otherwise `CACHE_ONLY=true` only replays pre-cached demo samples).
  - Set `CORS_ORIGINS=http://localhost:5174,http://localhost:3000` in `CrashSentinalAI/.env`.

---

## 15. Testing Strategy

1. **Backend Unit & Integration Tests (`pytest`):**
   - Existing 11 test modules must remain green (`test_cases.py`, `test_documents.py`, `test_vision.py`, `test_physics.py`, `test_risk.py`, `test_routing.py`, `test_agent.py`, `test_agent_api.py`, `test_review_api.py`, `test_report.py`).
   - New tests: DB case creation → multipart upload (JPEG + PNG + PDF FIR) → `start` run → verify `AgentRun` uses uploaded files (not hardcoded demos) → `GET /reconstruction` provenance & `UNKNOWN` invariance → `POST /export-pdf` with mock PNG screenshots verified via `pypdf`.
2. **3D World & Reconstruction Math Tests (`npm test` / `verifyCityWorld.ts`):**
   - Keep all 7 existing city validation suites passing.
   - Add deterministic assertions for `RoadSceneResolver` (all 13 road/environment types resolve finite, on-road 3D poses with 0 building collisions) and `TimelineEngine` (monotonic phases, collision alignment at `t_impact`, exact skid-mark length matching `MEASURED` input).
3. **Typecheck & Build (`npm run lint` / `npm run build`):**
   - Zero TypeScript errors across `tsc --noEmit` and Vite production bundle.
4. **Live End-to-End Browser Verification:**
   - Start FastAPI (`uvicorn app.main:app --port 8000`) + Vite (`npm run dev` on `5174`), upload two vehicle crash photos + FIR, run investigator, verify both `fortuner_legender.glb` and `mercedes_gls_580.glb` render simultaneously on the selected road type, scrub timeline, cycle all 10 cameras, and download a PDF containing embedded 3D screenshots.

---

## 16. Implementation Phases

1. **Phase 1 — Backend Pipeline Unification & CORS:** Bridge `routes.py` SQLite cases into `RunStore`, add PDF FIR text extraction (`pypdf`), add road-condition friction mapping, enable photo serving for uploaded cases, and update `CORS_ORIGINS`.
2. **Phase 2 — Reconstruction Data Contract & Service:** Implement `app/schemas/reconstruction.py`, `app/services/reconstruction_service.py`, and `GET /api/runs/{case_id}/reconstruction` with strict `ProvenanceValue` semantics.
3. **Phase 3 — 3D Road Resolver, Dual-Vehicle Rig & Timeline:** Build `RoadSceneResolver.ts` (including parking areas & merge/exit anchors), `TimelineEngine.ts`, and `ReconstructionScene.tsx` mounting both existing GLBs independently.
4. **Phase 4 — Investigation Cameras, Damage Visuals & Overlays:** Implement the 10-camera controller, `DamageOverlayRig.tsx`, `ForensicOverlays.tsx`, and provenance/uncertainty badges.
5. **Phase 5 — Frontend Case Intake UI & Timeline HUD:** Build `crashIntelClient.ts`, `CaseUploadModal.tsx`, `ReconstructionHUD.tsx`, and `DamageInspectorPanel.tsx` (including `/resume` for missing skid measurements and `/review` indicator controls).
6. **Phase 6 — Multi-View Screenshot Capture & PDF Report Integration:** Capture 3D views from WebGL canvas, extend `routes_reports.py` + `report_service.py` to embed screenshots & 3D provenance tables, and run full E2E verification.

---

## 17. Technical Risks

1. **WebGL Screenshot Buffer Clearing (`preserveDrawingBuffer`):** By default Three.js clears the drawing buffer after composite; `canvas.toDataURL()` returns blank black frames unless `gl={{ preserveDrawingBuffer: true }}` is set or screenshots are captured synchronously inside a `useFrame` / post-render callback (`gl.render(scene, camera)`).
2. **Mercedes GLS 580 Single-Mesh Exterior (`Body_Panels`):** Unlike the Fortuner (276 meshes), Mercedes body panels are one mesh (`mesh=0`), so per-zone deformation/hiding is impossible without modifying the GLB. **Mitigation:** Use zone-anchored 3D damage overlays/decals + bounding-box zone callouts rather than mesh splitting.
3. **Coordinate & Orientation Drift Across Road Types:** Elevated flyovers (`y = 12.6m`) and underpasses (`y = -4.6m`) overlap ground roads in `(x, z)`. **Mitigation:** Always pass `hintY` from the selected road segment into `getDrivableSurfaceInfo(x, z, hintY, weather)`.
4. **LLM Vision Left/Right & Severity Bias:** Documented in `report_service.py` line 640 (`"Vision labels can confuse left and right and tend to overestimate severity by one level"`). **Mitigation:** Always display `AI_OBSERVED | UNVERIFIED` badges and allow human inspection/override.
5. **SQLite Concurrent Writes:** Background agent threads + FastAPI requests hitting SQLite concurrently. **Mitigation:** Copy case/evidence metadata under a short DB session before spawning the worker thread, keeping `RunStore` JSON persistence atomic.

---

## 18. Security Considerations

1. **Path Traversal & File Upload Hardening:** Maintain `storage.py` magic-byte checks, 10 MB size cap, UUID filenames, and `resolve().is_relative_to(...)` checks for both uploaded case evidence serving and screenshot uploads for PDF export.
2. **Prompt Injection Isolation:** Keep `<FIR_TEXT>...</FIR_TEXT>` delimiter sanitization (`document_service.py`) and untrusted-image instructions (`vision_service.py`) intact for user-uploaded cases.
3. **CORS & Error Leakage:** Replace wildcard/wrong-port defaults with explicit `http://localhost:5174` origin allowlist; preserve `errors.py` sanitization (never expose filesystem paths or stack traces).
4. **PDF Memory & Image Validation:** Validate screenshot payloads uploaded to `/export-pdf` via magic bytes (PNG/JPEG only), enforce max resolution/byte limits (e.g., 5 MB per image, max 8 images), and write via `atomic_write_bytes`.
5. **Authentication Note:** Currently there is **zero authentication** on all endpoints. Before any non-local deployment, add session/JWT auth and per-case ownership checks.

---

## 19. Recommended Execution Order

1. **Step 1 (Backend Foundation):** Fix `CORS_ORIGINS` (`config.py`), add DB case upload/listing/file-serving & `CaseCreateRequest` vehicle/accident metadata (`models.py`, `schemas/__init__.py`, `routes.py`), and add `pypdf` PDF text extraction (`tools.py`).
2. **Step 2 (Bridge to Investigator):** Update `RunStore` (`run_store.py`) to accept both DB cases and demo JSON cases; wire `road_condition` → friction bounds in `tools.run_physics`. Verify with `pytest`.
3. **Step 3 (3D Data Contract):** Create `app/schemas/reconstruction.py`, `app/services/reconstruction_service.py`, and `app/routes_reconstruction.py`; verify `UNKNOWN` provenance rules with unit tests.
4. **Step 4 (3D Road & Asset Primitives):** Add parking bays & merge/exit anchors (`RoadNetworkData.ts`, `SurfaceGrip.ts`, `RoadNetwork.tsx`), build `RoadSceneResolver.ts` and `TimelineEngine.ts`, and verify with `npm test`.
5. **Step 5 (3D Reconstruction Scene & Cameras):** Implement `ReconstructionScene.tsx` (dual `VehicleModelLoader` instances), `ReconstructionCameras.ts` (10 cameras + screenshot capture), `DamageOverlayRig.tsx`, and `ForensicOverlays.tsx`.
6. **Step 6 (Frontend Intake & Investigation UI):** Build `crashIntelClient.ts`, `CaseUploadModal.tsx`, `ReconstructionHUD.tsx`, and `DamageInspectorPanel.tsx`, integrated cleanly via `App.tsx` and `CityScene.tsx`.
7. **Step 7 (PDF Report Integration & Final QA):** Extend `routes_reports.py` and `report_service.py` to embed 3D screenshots and provenance tables while keeping `verify_report_integrity` passing; run full `pytest`, `npm test`, `npm run build`, and live browser QA.
