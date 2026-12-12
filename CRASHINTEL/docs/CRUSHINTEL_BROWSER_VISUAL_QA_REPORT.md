# CRUSHINTEL AI — Real Browser Visual QA Report

**Date:** 2026-12-11
**Environment:** FastAPI (`uvicorn` on `http://127.0.0.1:8000`) + Vite 6 (`http://127.0.0.1:5174/`) inspected in live WebView browser (`BROWSER_HOST_FACTS` verified origin: `http://127.0.0.1:5174`, `blocked_origins: none`).

---

## 1. Runtime & Visual Checklist Results

| Check | Result | Verified Evidence / Observations |
| :--- | :--- | :--- |
| **City, Roads, Lighting & Materials** | **PASSED** | Full city, buildings, medians, lane markings, and clearcoat GLB shaders rendered cleanly without blown-out white vehicle paint. |
| **Vehicle GLBs & Grounding** | **PASSED** | Both `fortuner_legender.glb` and `mercedes_gls_580.glb` loaded cleanly with HTTP 200 (no looping downloads after load), wheels seated cleanly on asphalt without floating or ground penetration. |
| **Case 1 Live Gemini & Rear-End Scene (`CI-2026-0016`)** | **PASSED** | Uploaded `Car_crash_rear.jpg` (Vehicle A) + `Car_Crash_front.jpg` (Vehicle B) + 16m skid + highway rear-end description. Active road: `nh-main-corridor`. HUD: `HIGH EVIDENCE SUPPORT`, `10s` timeline. Fortuner displayed rear impact marker (`rear_bumper`); Mercedes trailed behind with front impact marker (`front_bumper`). |
| **10-Second Timeline & Scenario Switching** | **PASSED** | Verified Stage 1 (`0.5s / 10.0s`), Stage 3 (`4.5s / 10.0s` Collision Event), and Stage 6 (`9.2s / 10.0s` Forensic Inspection). Switched between `SCENARIO_A` (`REAR END`) and `SCENARIO_B` (`STATIONARY IMPACT`) cleanly with zero errors. |
| **Side-by-Side Evidence Photo vs 3D View** | **PASSED** | Selecting Fortuner `rear_bumper` opened `"Evidence Photo vs 3D View"` displaying original `Car_crash_rear.jpg` (`CI-2026-0016_ev_29`), view `three_quarter_rear_left`, quality `CLEAR`, components `rear_bumper, rear_quarter_left, door_rear_left`, and highlighted rear wireframe box. |
| **Visual Bugs Found & Fixed During QA** | **FIXED & RE-VERIFIED** | Initial Stage 3/6 visual inspection (`case1_stage3_collision_prepolish.png`, `case1_stage6_inspection_prepolish.png`) revealed inward door crush clipping exposing cabin seats, dark door decal seam, primary wireframe highlighting secondary zones, `Fortuner` camera facing front-left instead of rear-left, and close-range HTML badge overlap. Clamped door crush in `DamageMappingEngine.ts`, adjusted decal offset/opacity & primary-only wireframe in `DamageOverlayRig.tsx`, corrected `fortuner_damage`/`mercedes_damage` angles in `ReconstructionCameraController.tsx`, and raised impact pill Y in `ReconstructionEvidenceOverlay.tsx`. Re-verified after page reload (`case1_stage6_inspection_polished.png`). |
| **DB Persistence Across Reload** | **PASSED** | Full browser reload of `http://127.0.0.1:5174/` and reopening `CI-2026-0016` restored case from persisted DB without re-running Gemini (`/start`). |
| **Case 2 Live Isolation (`CI-2026-0017`)** | **PASSED** | Uploaded `c5_blue_suv.jpg` + `c5_grey_front.jpg` (`head_on`, *"Coastal Ring Bend Sector 4"*). Scene switched to curved `ring-inner-north` road, `HEAD ON` opposing frontal geometry, `LIMITED EVIDENCE SUPPORT`, Fortuner `right_front (severe · 90%)`, Mercedes `front_bumper (severe)`. Zero stale `rear_bumper` damage or Case 1 state remained. |
| **PDF Export w/ Embedded 3D Views** | **PASSED** | Clicking **Export PDF Report** on `CI-2026-0017` returned HTTP 200: `PDF Verified (8 3D WebGL view(s) embedded)`. |
| **Console & Network Errors** | **PASSED** | **0 console errors** and **0 failed HTTP 4xx/5xx API requests** observed across both cases, reload persistence, scenario switches, and PDF export. |

---

## 2. Captured Verification Screenshots (Host-Verified)

All screenshots below were captured during live browser execution and copied into [screenshots](file:///d:/crashsentil-ai/CRASHINTEL/docs/screenshots/):

1. **[case1_stage1_initial.png](file:///d:/crashsentil-ai/CRASHINTEL/docs/screenshots/case1_stage1_initial.png)** (`CI-2026-0016`, Stage 1 `0.5s / 10.0s`, `Aerial`) — Initial highway lane setup showing trailing Mercedes GLS 580 and leading Toyota Fortuner along trajectory path.
2. **[case1_stage3_collision_prepolish.png](file:///d:/crashsentil-ai/CRASHINTEL/docs/screenshots/case1_stage3_collision_prepolish.png)** (`CI-2026-0016`, Stage 3 `4.5s / 10.0s`, `Cinematic`, pre-polish baseline) — Captured bumper contact and identified pre-fix door indentation clipping.
3. **[case1_stage6_inspection_prepolish.png](file:///d:/crashsentil-ai/CRASHINTEL/docs/screenshots/case1_stage6_inspection_prepolish.png)** (`CI-2026-0016`, Stage 6 `9.2s / 10.0s`, pre-polish baseline) — Initial side-by-side `"Evidence Photo vs 3D View"`.
4. **[case1_stage6_inspection_polished.png](file:///d:/crashsentil-ai/CRASHINTEL/docs/screenshots/case1_stage6_inspection_polished.png)** (`CI-2026-0016`, Stage 6 `9.2s / 10.0s`, `Fortuner` camera, post-reload & post-polish) — Intact exterior doors (no interior clipping), clean scuff streaks, rear-left inspection framing, rear bumper wireframe highlight, and side-by-side uploaded `Car_crash_rear.jpg`.
5. **[case2_headon_collision.png](file:///d:/crashsentil-ai/CRASHINTEL/docs/screenshots/case2_headon_collision.png)** (`CI-2026-0017`, Stage 3 `4.5s / 10.0s`, `Aerial`) — Opposing `HEAD ON` collision on curved `ring-inner-north` roadway showing `SEVERE Front-Right (-X) Fender / Corner · 90%` on Fortuner, `SEVERE Front Impact Zone` on Mercedes, zero stale rear damage, and `PDF Verified (8 3D WebGL view(s) embedded)` banner.
