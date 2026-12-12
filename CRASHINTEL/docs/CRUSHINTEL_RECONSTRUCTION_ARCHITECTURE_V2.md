# CRUSHINTEL AI — Reconstruction Architecture V2

**Date:** 2026-12-11
**Scope:** End-to-end evidence-driven 3D reconstruction architecture connecting FastAPI backend + Gemini Vision v4 with Three.js / React Three Fiber (`3d-crashworld`) while preserving the existing city (35 road curves, 156 buildings, vegetation), vehicle GLBs (`fortuner_legender.glb`, `mercedes_gls_580.glb`), PDF reporting, and frontend integration.

---

## 1. High-Level Pipeline Architecture

```text
Uploaded Case Inputs (Photos + PDF/FIR + Description + Road/Weather + Skid Measurements)
   │
   ├─► Vision Stage (`vision_service.py`, PROMPT_VERSION="v4", `gemini-3.5-flash-lite` w/ `gemini-2.5-flash` fallback)
   │      ├── Image validation & quality diagnostics (blur Laplacian variance + resolution + exposure)
   │      ├── Per-image structured extraction: vehicle_view, camera_perspective, observed_vehicle_type,
   │      │   observed_make_model, damage_zone, additional_zones, component_damages, damage_direction, severity
   │      ├── Strict view-zone consistency guard (`_enforce_orientation_and_quality`) + `tools.py` SHA-256 deduplication
   │
   ├─► Document & Forensic Stage (`document_service.py`, `forensic_solver.py`, `run_store.py`)
   │      ├── Runs background investigation with DB isolation (`CACHE_ONLY` cleared for uploaded DB cases)
   │      └── Computes skid-to-speed bounds (when skid length & owner are supplied; else UNKNOWN)
   │
   ├─► Secondary Reasoning & Scenario Engine (`evidence_reasoner.py`, `collision_physics.py`)
   │      ├── Multi-photo consolidation & deduplication per vehicle (`consolidate_vehicle_observations`)
   │      ├── Description & cue parser (`parse_accident_description`)
   │      ├── Cross-evidence conflict detection (`detect_evidence_conflicts`: role reversal, side/zone vs description, slot identity, FIR vs photo)
   │      ├── Evidence-ranked scenario generation (`build_scenario_blueprints` -> 1 to 3 candidates)
   │      ├── Fixed-timestep 120 Hz rigid-body kinematic solver (`solve_scenario_kinematics`, `TIMESTEP_S = 1/120`)
   │      └── Evidence Support Level rubric (`evaluate_reconstruction_quality`: HIGH / MODERATE / LIMITED / INSUFFICIENT)
   │
   ├─► Validated JSON Contract (`schemas/reconstruction.py` -> `ReconstructionPayload` v2.0.0)
   │      ├── Explicit `coordinate_system` (`unit: meters`, `up_axis: Y`, `forward_axis: Z`) + `coordinate_convention` (`right_handed`, `rotation_unit: radians`)
   │      ├── Per-field `ProvenanceValue` (`USER_PROVIDED`, `MEASURED`, `AI_OBSERVED`, `CALCULATED`, `ASSUMED`, `UNKNOWN`)
   │      └── Configurable 6-stage `timeline` (`duration_s` query param: 8s, 9s, or 10s default)
   │
   └─► 3D Client Engine (`3d-crashworld/src/reconstruction/`)
          ├── `crashIntelClient.ts` + `App.tsx`: `AbortController` cancellation + case isolation (cleared on switch)
          ├── `ReconstructionTimeline.ts`: `precomputeReconstructionContext()`, backend `motion_anchor` consumption, `applyScenarioSelection()`, braking/impact suspension pitch
          ├── `DamageMappingEngine.ts`: `XHR/KHR_mesh_quantization` Float32 unquantization (`extractNormalizedVec3Array`), door clearance clamping, GLB mesh targeting, memory disposal (`disposeClonedDamageResources`)
          ├── `DamageOverlayRig.tsx`: curved contour-hugging scratch/paint-transfer decals + cracked lens/glass overlays + stage gating
          └── `ReconstructionCameraController.tsx`: stage-driven `cinematic` director + building OBB collision avoidance (`pushCameraClearOfBuildings`) + 11 preset views
```

---

## 2. Modified & Added Files

### Backend (`CRASHINTEL/BACKEND/CrashSentinal_updated (2)/CrashSentinal_updated/CrashSentinalAI/backend/`)
| File | Role in V2 Architecture |
| :--- | :--- |
| `app/schemas/vision.py` | Structured `ComponentDamageItem`, `VehicleComponentName`, `VehicleRegion`, `DamageCategory`, `DamageDirection`, `ConfidenceClass`, `ImageQualityStatus`, `ObservedVehicleType`. |
| `app/services/vision_service.py` | Prompt `v4`, OpenCV quality metrics, view-vs-zone conflict guard, synthesized component breakdown, rate-limit/server retry + `gemini-2.5-flash` fallback. |
| `app/services/evidence_reasoner.py` *(new)* | Cross-image deduplication, description cue extraction, conflict detection, 1–3 plausible scenario blueprints across 10+ configurations, quality rubric. |
| `app/services/collision_physics.py` *(new)* | Deterministic 120 Hz rigid-body collision solver (`solve_scenario_kinematics`, `_simulate_1d_collision_run`) parameterized by catalog dimensions/masses and road friction. |
| `app/schemas/reconstruction.py` | Schema `v2.0.0`: `CoordinateConventionSpec`, `StructuredEvidenceObservation`, `CrossImageFinding`, `AccidentDescriptionAnalysis`, `ScenarioCandidateSpec`, `ReconstructionQualitySpec`, configurable durations. |
| `app/services/reconstruction_service.py` | Correlates GLB mesh names (`fortuner_legender.glb`, `mercedes_gls_580.glb`), scenario candidates, road network anchors (`_ROAD_CATALOG`), physics kinematics, and `UNKNOWN` honest unmeasured impact angles. |
| `app/routes_reconstruction.py` | Exposes `duration_s` query parameter (default `10`, supports `8`, `9`, `10`). |
| `app/agents/tools.py` | Cross-drive path resolution (`resolve_case_file_path`), SHA-256 duplicate photo warning, partial vision preservation, `accident_description` fallback in `run_extraction`. |
| `app/agents/run_store.py` | Clears inherited `CACHE_ONLY` flag on DB uploaded runs, eliminates completion vs `get_run_for_export` HTTP 409 race. |
| `tests/test_reconstruction_v2.py` *(new)* | Unit suite verifying cases 1–5 (rear-end 10s, angled 8s, sideswipe/multi-photo dedupe 9s, insufficient data, conflict detection). |

### Frontend (`CRASHINTEL/3d-crashworld (2)/3d-crashworld/`)
| File | Role in V2 Architecture |
| :--- | :--- |
| `src/types/reconstruction.ts` | Mirrors backend `v2.0.0` contract (`ScenarioCandidateSpec`, `ReconstructionQualitySpec`, `CoordinateConventionSpec`, etc.). |
| `src/api/crashIntelClient.ts` | `AbortSignal` support and `durationS` parameter on `getReconstruction()`. |
| `src/reconstruction/DamageMappingEngine.ts` | Unquantizes `KHR_mesh_quantization` `Int16`/interleaved buffers into `Float32BufferAttribute`, maps exact Fortuner & Mercedes mesh names, clamps door crush against interior clipping, disposes cloned geometries. |
| `src/reconstruction/DamageOverlayRig.tsx` | Curved bumper/corner/side decals (`createCurvedPatchGeometry`), cracked headlight/taillight & glass overlays, zone deduplication, primary wireframe highlight. |
| `src/components/vehicles/VehicleMaterialEnhancer.ts` | Tuned metallic clearcoat/roughness/env intensity to avoid overexposing white paint while preserving glass and trim realism. |
| `src/components/vehicles/ToyotaFortunerLegender.tsx` & `MercedesGls580.tsx` | Invoke `disposeClonedDamageResources()` on unmount cleanly. |
| `src/reconstruction/ReconstructionTimeline.ts` | Precomputes trajectory curves (`precomputeReconstructionContext`), consumes backend physics anchors, supports 8s/9s/10s scaling, scenario switching (`applyScenarioSelection`), suspension pitch, non-reversing fallback. |
| `src/reconstruction/ReconstructionCameraController.tsx` | Stage-driven `cinematic` director camera, building OBB collision avoidance, non-blocking 1.5s intro glide, corrected `fortuner_damage` / `mercedes_damage` framing. |
| `src/reconstruction/ReconstructionEvidenceOverlay.tsx` | Elevated impact badge positioning + trajectory/skid overlays. |
| `src/reconstruction/ReconstructionScene.tsx` | Precomputes trajectory context outside `useFrame`, renders `RestrainedImpactDust`, applies chassis pitch. |
| `src/components/ui/ReconstructionHUD.tsx` & `CaseUploadModal.tsx` & `PresentationGuideBar.tsx` & `App.tsx` | 8/9/10s duration buttons, scenario candidate switcher, Evidence Support badge, conflict alert, enhanced `"Evidence Photo vs 3D View"`, request cancellation (`AbortController`). |

---

## 3. Preserved Existing Functionality
- Zero modifications to city road curves (35), buildings (156), terrain heightfield, vegetation, parking lots, or bridges/flyovers.
- Original GLB assets (`fortuner_legender.glb`, `mercedes_gls_580.glb`) preserved on disk without re-exporting or replacing geometry.
- Backward compatibility maintained on `coordinate_system` (`{unit, up_axis, forward_axis}`), existing investigation camera views, and PDF FIR + 3D screenshot export.
