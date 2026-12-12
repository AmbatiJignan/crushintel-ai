# CRUSHINTEL — 3D Accident Reconstruction Root-Cause Audit

**Audit Scope:** Read-only code, data-flow, GLB binary, and runtime environment inspection across:
- FastAPI Backend: `d:\crashsentil-ai\CRASHINTEL\BACKEND\CrashSentinal_updated (2)\CrashSentinal_updated\CrashSentinalAI\backend\`
- 3D Reconstruction Frontend: `d:\crashsentil-ai\CRASHINTEL\3d-crashworld (2)\3d-crashworld\`
- Vehicle Assets: `fortuner_legender.glb` (`5,237,528` bytes) and `mercedes_gls_580.glb` (`1,830,580` bytes)

---

## 1. Executive Summary of Why Current Reconstructions Fail

The existing CRUSHINTEL system passes its basic unit tests, yet produces generic, visually unconvincing, and sometimes contradictory 3D reconstructions because **the pipeline drops or overrides case-specific evidence at multiple stages**:

1. **All GLB vertex crush deformation is silently dead (`0` vertices deformed)** due to `KHR_mesh_quantization` (`Int16Array`, `normalized=True`) in both GLBs being read as raw `Float32Array` meters (`±32,767` vs `±2.5m`).
2. **`ReconstructionTimeline.ts` discards backend motion anchors** (`t_initial`, `t_collision`, `t_final`) and substitutes 4 hardcoded animation templates (`±22m`, `±2.6m`, `±19m`) — making every case of a given category look nearly identical.
3. **`accident_description` is ignored by the 3D scenario/geometry solver** (`reconstruction_service.py:_infer_impact_geometry`) and is misrouted through the FIR statement extractor (`tools.py:run_extraction`), where driverless narrative descriptions produce `party="UNKNOWN"` and `own_vehicle_zone=null`.
4. **Only 4 collision types exist** (`head_on`, `side_impact`, `rear_end`, `undetermined_illustrative`); `sideswipe`, `angled_collision`, `intersection_collision`, `lane_change`, `stationary_impact`, and `roadside_displacement` do not exist, and `undetermined_illustrative` drives Vehicle B backward in reverse.
5. **Single-image Gemini Vision extraction has no vehicle identity check, no per-component structure, and no cross-image reasoning**: multiple photos of the same vehicle duplicate pins/overlays, and photos showing a wrong vehicle or contradicting the description are never reconciled.
6. **Non-existent Fortuner mesh names** (`Front_Grille_Mesh`, `Skid_Plate`, `Roof_Panel`, `FogLight_Lens_*`) are targeted by `DamageMappingEngine.ts` and `reconstruction_service.py`, while `DamageOverlayRig.tsx` places flat floating/clipping planes instead of contour-fitted decals and restrained effects.
7. **Timeline duration mismatch**: backend generates a **6.0s** timeline, `ReconstructionTimeline.ts` defaults to **12.0s**, and `App.tsx` (`applyPresentationStep`) jumps to `10.6s`/`10.8s`, while a 5.0s `introActive` camera sweep blocks the user from seeing Stages 1–4.
8. **`DEMO_MODE = true` in `.env` + `resume_run()` cache side-effect**: `resume_run()` calls `apply_demo_mode_env()` unconditionally, turning `CACHE_ONLY=true` back on globally for the process; additionally, `run_store.py` persisted `C:\CRASHINTEL\...` absolute file paths in `CI-2026-0001..0007.json`.

---

## 2. Stage-by-Stage Data Flow Inspection (15 Checkpoints + Gemini Audit)

| # | Pipeline Stage | Confirmed Finding | Exact Code Location |
|---|---|---|---|
| 1 | **Uploaded photos reach AI Vision?** | **PARTIAL.** Uploaded files reach `vision_service.analyze_image()` via `run_store._build_case_input_from_db_case()` -> `tools.run_vision()`, EXCEPT `.env` sets `DEMO_MODE = true`, and `resume_run()` (`run_store.py:752`) re-invokes `apply_demo_mode_env()` setting `os.environ["CACHE_ONLY"] = "true"` process-wide. Also `CI-2026-0001..0007.json` store hardcoded `C:\CRASHINTEL\...` paths instead of `BACKEND_DIR`-relative paths. | `backend/.env`, `run_store.py:222,560-564,752` |
| 2 | **Correct photo association (Veh A vs Veh B)?** | **FRAGILE.** Photos are tagged purely by the upload form slot (`vehicle_a`, `vehicle_b`, `scene`). Gemini never verifies whether the image actually depicts Vehicle A, Vehicle B, a scene, or an unrelated/unusable object, nor detects swapped Vehicle A / Vehicle B photos (`CI-2026-0005` vs `CI-2026-0006`). | `schemas/vision.py:42-60`, `vision_service.py:206-222` |
| 3 | **Are image analysis results saved?** | **YES, IN RUN JSON ONLY.** Saved to `backend/data/runs/{case_id}.json` (`AgentRun.observations`) and SHA-256 cached in `data/cache/`. Not normalized into an evidence-observation store with per-observation IDs, provenance, and uncertainty metadata. | `run_store.py:488-496`, `vision_service.py:333-338` |
| 4 | **Damage locations extracted correctly?** | **COARSE & INCOMPLETE.** `VisionExtractionPayload` forces ONE `damage_zone` + flat `additional_zones` + ONE `severity` per image. Cannot represent distinct severities per component, damage direction (`front_to_rear`, `lateral_inward`, `glancing_scrape`), or vehicle-vs-camera orientation consistency checks. | `schemas/vision.py:73-99`, `vision_service.py:44-60` |
| 5 | **Vehicle identities mapped correctly?** | **NO.** `VisionObservation` does not record observed make/model/body type/color. Only `case_input.vehicle_a_model` (`toyota_fortuner`) and `vehicle_b_model` (`mercedes_gls_580`) are forwarded. | `reconstruction_service.py:404-410` |
| 6 | **Accident descriptions actually used?** | **MOSTLY IGNORED.** `tools.run_extraction()` passes `accident_description` to FIR extraction (`document_service.extract_facts`), which fails when no driver (`DRIVER_A`/`DRIVER_B`) is named (`CI-2026-0005` -> `party="UNKNOWN"`, `own_vehicle_zone=null`). Worse, `tools.py:95` skips `accident_description` whenever `notes` is non-empty (e.g. scanned PDF warning). Most critically, **`reconstruction_service._infer_impact_geometry()` never reads `accident_description` at all!** | `tools.py:93-96`, `reconstruction_service.py:215-396` |
| 7 | **Road conditions affect reconstruction?** | **ONLY FRICTION & WEATHER PRESET.** `road_condition` maps to `_ROAD_FRICTION_BOUNDS` in `tools.py:179-187` for `skid_to_speed()` and to `weather` in `reconstruction_service.py:204-212`. It does **not** affect braking/post-impact stopping distances or kinematics in 3D playback (`ReconstructionTimeline.ts` only passes `weather` to `getDrivableSurfaceInfo`). | `tools.py:179-214`, `ReconstructionTimeline.ts:246-358` |
| 8 | **Reconstruction calculations use actual case data?** | **ONLY SKID LENGTH + `obs[0]`.** `skid_to_speed()` runs only when both `skid_length_m` and `skid_owner` are provided. `_infer_impact_geometry()` only reads `obs_a[0].damage_zone` and `obs_b[0].damage_zone` (ignoring additional zones and additional photos `obs[1:]`), ignoring vehicle speeds, masses, and description cues. | `reconstruction_service.py:221-396`, `forensic_solver.py:89-132` |
| 9 | **Reconstruction JSON contains meaningful transforms?** | **NO (PARTIAL / IGNORED).** Backend outputs normalized spline `t_initial`, `t_collision`, `t_final`, `lateral_offset_m`, `yaw_offset_rad` (all hardcoded constants per 4 scenarios), NOT metric positions/velocities/rotations, and no `final_position`/`initial_position` transforms or multi-scenario candidates. | `reconstruction_service.py:238-396,604-656` |
| 10 | **Frontend receives correct reconstruction response?** | **YES, VIA `GET /api/runs/{case_id}/reconstruction`.** Payload schema validates cleanly, though it lacks `scenario_candidates`, `conflicts`, `quality_assessment`, and per-observation structured provenance records. | `routes_reconstruction.py:14-34`, `crashIntelClient.ts:239-243` |
| 11 | **3D renderer actually uses returned values?** | **ONLY PARTIALLY.** Uses `road_id`, `collision_t`, `impact_type`, `weather`, `damage_observations`, `skid_length_m`. **Discards** `t_initial`, `t_collision`, `t_final`, `speed_pre_braking_kmh` (for motion), `mass_kg`, `dimensions_m` (uses `VEHICLE_CATALOG`), and in `sideMode` discards `lateral_offset_m`. | `ReconstructionTimeline.ts:213-358,495-503` |
| 12 | **Demo scene overrides case-specific data?** | **NO DIRECT OVERRIDE, BUT FIXED TEMPLATES DO.** Uploaded cases do not load `CASE_02`/`CASE_03` JSON, *however* `ReconstructionTimeline.ts` maps all cases in the same `impact_type` to identical hardcoded meter offsets (`-22 -> -2.6 -> -0.8`), making distinct cases look nearly identical. Also `CaseUploadModal` lacks request cancellation when switching cases. | `ReconstructionTimeline.ts:248-281`, `CaseUploadModal.tsx:191-246` |
| 13 | **Damage observations reach correct vehicle?** | **YES, BY UPLOAD LABEL — WITH DUPLICATION.** `obs_a` maps to `vehicle_a` and `obs_b` to `vehicle_b`, but `resolveAllMappedDamageZones` keys by `${image_id}:${zone}`, duplicating pins/overlays when multiple photos show the same zone on one vehicle. | `reconstruction_service.py:449-485`, `DamageMappingEngine.ts:181-199` |
| 14 | **Vehicle coordinate systems interpreted correctly?** | **COORDINATE CONVENTION OK, GLB ACCESSOR BUG BREAKS DEFORMATION.** Both GLBs use `+Y` up, `+Z` forward, `+X` left, `-X` right. **CRITICAL BUG:** Both GLBs use `KHR_mesh_quantization` (`componentType: 5122` `Int16Array`, `normalized: True`), so `clonedPos.array` holds integers `[-32767..32767]` instead of meters! `DamageMappingEngine.ts:279,339` reads raw `orig[ix]` (`±32767`), causing `distSq > 1.25` to skip 100% of vertices! | `DamageMappingEngine.ts:266-383`, binary GLB headers (`fortuner_legender.glb`, `mercedes_gls_580.glb`) |
| 15 | **Animation uses reconstruction response or hardcoded coords?** | **HARDCODED METER OFFSETS.** `interpolateVehicleAlongTimeline()` ignores backend `t_initial`/`t_collision`/`t_final`, uses fixed `±22m`/`±18m`/`±19m` starts, keeps lead vehicle motionless until impact in `rear_end`, drives Vehicle B in reverse in `undetermined_illustrative`, and applies fixed `±0.05..0.16 rad` yaw drift. | `ReconstructionTimeline.ts:246-358` |

---

## 3. Gemini Vision Pipeline Audit (`vision_service.py` & `document_service.py`)

- **Configured Model:** `settings.gemini_model = "gemini-3.5-flash-lite"` (`backend/.env` & `app/config.py:16`), SDK `google-genai>=1.0.0` (`2.22.0` installed).
- **Image Preprocessing:** OpenCV `imdecode` validates `>= 200x200` and `std >= 1.0`, resizes max side to `1024px` (`JPEG` quality `90`) in `backend/derived/`.
- **Cache Key Flaw:** `_compute_cache_key(image_bytes, model_name)` hashes `raw_bytes + PROMPT_VERSION + model_name` — it is independent of `vehicle_label` (good for rebinding metadata via `_apply_upload_metadata`), **but** `vision_service.py` does NOT store image quality metrics (blur variance via Laplacian, exposure, obstruction), vehicle make/model/color identification, or multi-component damage granularity.
- **No Multi-Image Consolidation or Cross-Image Reasoning:**
  - Photographs of the same vehicle are never merged to deduplicate overlapping damage or detect contradictory views.
  - Photographs of Vehicle A vs Vehicle B are never cross-checked against each other or against `accident_description` + `FIR` statements (only `damage_match(fir_zone, vision_zone)` runs, and only when FIR explicitly populates `own_vehicle_zone`).
- **Silent Failure / Misleading Status Risks:**
  - `tools.run_vision()` fails the entire `run_vision` tool if *any* single image fails (`if errors: return ToolResult(ok=False, ...)`), rather than recording per-image failure/uncertainty while preserving valid observations from other photos.
  - `Case` / `AgentRun` in `CI-2026-0005` and `CI-2026-0006` had identical `observations` despite swapped `vehicle_a` / `vehicle_b` slots? Wait: in `CI-2026-0005`, `ev_9` (`vehicle_a`) had `front_bumper` (`sha256: 024b...`, *"The front of the vehicle..."*) and `ev_10` (`vehicle_b`) had `rear_bumper` (`sha256: 6631...`, *"The rear bumper is detached..."*), while in `CI-2026-0006`, `ev_11` (`vehicle_a`) had the same `024b...` photo and `ev_12` (`vehicle_b`) had `6631...` — yet `accident_description` in both said *"Fortuner struck Mercedes rear bumper"*, which contradicts `ev_9` being a sedan/car rather than a Fortuner if not verified.

---

## 4. GLB Asset Inspection & Damage Mapping Failures

Direct binary glTF chunk inspection confirmed:
- **`fortuner_legender.glb`** (`5,237,528` bytes): `305` nodes, `276` meshes, `39` materials, `29` embedded WebP textures. Uses `EXT_meshopt_compression`, `KHR_mesh_quantization`, `EXT_texture_webp`, `KHR_texture_transform`.
- **`mercedes_gls_580.glb`** (`1,830,580` bytes): `23` nodes, `14` meshes (`Body_Panels` = `58,513` vertices), `17` materials, `0` textures. Uses `EXT_meshopt_compression`, `KHR_mesh_quantization`.

Confirmed GLB mapping bugs:
1. **Quantized Int16 Position Bug (`DamageMappingEngine.ts:279,339`):** Both GLBs store `POSITION` as `componentType: 5122` (`INT16`, `normalized: True`). Reading `posAttr.array[ix]` bypasses Three.js normalization (`getX`/`fromBufferAttribute`), yielding `±32,767` instead of `[-1, +1]`. Consequently, `applyClonedMeshDamageDeformation()` skips **every vertex** on both vehicles.
2. **Wrong Fortuner Mesh Names (`DamageMappingEngine.ts:39-49,235-251` & `reconstruction_service.py:73-84`):**
   - References `Front_Grille_Mesh`, `Skid_Plate`, `Roof_Panel`, `FogLight_Lens_Left/Right` — **none of which exist** in `fortuner_legender.glb` (actual names: `Front_Grille_Upper`, `Front_Grille_Lower`, `Front_Grille_UpperBar_0..2`, `Front_Skid_Plate`, `Roof`, `FogLamp_Bezel_Left/Right`, `FogLamp_LED_Left/Right`, `Headlight_Lens_Left/Right`, `TailLight_Lens_Left/Right`).
3. **Symmetric Shared-Mesh Droop Bug (`DamageMappingEngine.ts:317-330`):**
   - In `fortuner_legender.glb`, `Doors_Front`, `Doors_Rear`, `Front_Fender`, and `Rear_Quarter` span **both left and right sides** in one mesh each (`Doors_Front` is not split `_L`/`_R`). Currently `node.position`/`node.rotation` transforms apply to the whole mesh when triggered, and Mercedes' single `Body_Panels` mesh cannot be tilted per panel.
4. **Flat Decal Clipping (`DamageOverlayRig.tsx:138-157`):**
   - `planeGeometry` decals placed at `z = ±(halfL - 0.02)` or `x = ±(halfW - 0.015)` float off tapered front/rear corners or z-fight/clip inside curved bumpers.
5. **Memory Leak on Case Switch (`ToyotaFortunerLegender.tsx:213`, `MercedesGls580.tsx:143`):**
   - Cloned `BufferGeometry` objects created in `applyClonedMeshDamageDeformation()` are never `.dispose()`d on component unmount when `ReconstructionScene` remounts with a new `${case_id}-${run_id}` key.

---

## 5. Physics, Timeline, Camera & Performance Limitations

1. **No Vehicle-to-Vehicle Collision Physics or Mass/Speed Coupling:**
   - `ReconstructionTimeline.ts` is purely a piecewise smoothstep keyframe curve with post-hoc `resolveVehicleSeparation()` push-apart. It never uses `mass_kg` (`2180 kg` vs `2555 kg`), `speed_pre_braking_kmh`, `friction_mu`, restitution, or momentum impulse.
   - `side_impact` always spawns the striking vehicle at `-19.0m` perpendicular to the road — which places it inside buildings/sidewalks on narrow urban roads (`art-nw-cbd`, `comm-sw-boulevard`) instead of approaching along a crossing road or adjacent lane!
2. **Timeline & Camera Defects:**
   - Backend emits a `6.0s` timeline; user requires a **configurable 8s / 9s / 10s** sequence (default **10.0s**) across 6 stages (`0-1.5s`, `1.5-4.0s`, `4.0-5.5s`, `5.5-7.0s`, `7.0-8.5s`, `8.5-10.0s` for 10s).
   - `App.tsx:491-500` Presentation Guide seeks to `5.2s`, `10.6s`, `10.8s`, exceeding the 6.0s backend timeline.
   - `ReconstructionCameraController.tsx` locks onto a 5.0s `introActive` swoop that hides Stages 1–4, has no building OBB collision avoidance (cameras can clip inside city buildings), and does not drive stage-aware cinematic transitions.
3. **Per-Frame CPU Allocation & React Re-Render Overhead (`ReconstructionScene.tsx:241`, `ReconstructionTimeline.ts:447-471`):**
   - `useFrame` calls `computeReconstructionFrame()` on every frame, which recomputes a 25-sample trajectory (50 calls to `getDrivableSurfaceInfo()`, iterating all 35 road curves) at 60 Hz = ~3,000 road sweeps/sec!
   - `frameRef.current` is read during React render while `onTimeUpdate` triggers React re-renders every `65ms` (`~15 Hz`).
4. **Baseline Environment & Test Observations (Verified During Audit):**
   - Frontend `node_modules` had macOS `@esbuild/darwin-arm64` binary; `npm test` and `tsc` failed until Windows dependencies are installed.
   - Backend `pytest` pure unit suites (`test_physics.py`, `test_risk.py`, `test_routing.py`) passed (`24 passed in 0.13s`); `TestClient`-based suites (`test_cases.py`, `test_agent_api.py`, `test_uploaded_pipeline.py`) hang inside the network-restricted sandbox when Starlette `BlockingPortal` tries to open a loopback socketpair (requiring unsandboxed execution for API/live-server tests).

---

## 6. Recommended Solutions Architecture (Phased Remediation Plan)

1. **Multi-Image Gemini Vision + Structured Evidence Layer:** Upgrade `vision_service.py` (`PROMPT_VERSION = "v4"`) to output vehicle identity verification (`observed_vehicle_type`, `observed_color`, `observed_make_model`), image quality/visibility (`quality_status`, `obstruction_notes`), and structured per-component damage observations (`component`, `region`, `damage_type`, `damage_direction`, `severity`, `confidence`, `uncertainty`). Add unique `observation_id`s and explicit provenance (`USER_PROVIDED | MEASURED | AI_OBSERVED | CALCULATED | ASSUMED | UNKNOWN`).
2. **Secondary Cross-Image & Description Reasoning Engine:** Add a dedicated backend reasoning stage (`evidence_reasoner.py`) that deduplicates multi-photo observations of the same vehicle component, detects cross-photo contradictions, parses `accident_description` + `FIR` + `road_type` + `weather`, detects description-vs-photo conflicts, evaluates reconstruction evidence quality (`HIGH / MODERATE / LIMITED / INSUFFICIENT EVIDENCE SUPPORT`), and generates **1 to 3 ranked plausible `scenario_candidates`** (covering all 10 collision categories) only when evidence supports alternatives.
3. **Fixed-Timestep 2D Rigid-Body Collision Physics Solver:** Add a deterministic fixed-timestep (`120 Hz`) planar collision/kinematic solver (backend + mirrored/consumed in `ReconstructionTimeline.ts`) honoring vehicle mass (`2180 kg` / `2555 kg`), dimensions, road friction `mu`, approach velocities (marked `ASSUMED` unless measured/calculated), OBB/SAT contact detection, and impulse response without clipping or bouncing. Keep presentation timing (`8s / 9s / 10s`) decoupled from physical simulation timing.
4. **Fix GLB Quantized Deformation & Surface-Conforming Damage Visualization:** Fix `DamageMappingEngine.ts` to read normalized `BufferAttribute` positions via `fromBufferAttribute` into `Float32Array` (and dispose cloned geometries on unmount), correct all Fortuner GLB mesh names, support curved/multi-plane surface-hugging decals, broken-light emissive/lens crack shaders, and restrained collision dust/spark/suspension response.
5. **Precompute Static Trajectories + Stage-Aware Cinematic Cameras + Forensic UI:** Precompute trajectory splines once per payload/scenario change (`useMemo`) instead of every `useFrame`, add building OBB camera clearance, support 8s/9s/10s duration selection, add multi-scenario switcher + quality/conflict panel + side-by-side Evidence Photo vs 3D inspection, and ensure strict case isolation with request cancellation.
