# CRASHINTEL AI — Driving & Racing System Report

## 1. Vehicle Assets & Reference Matching

> **Asset Source:** Both selectable vehicles use real 3D assets integrated at 1:1 metre world scale:
> - **Vehicle 1 (`toyota_fortuner`):** Uploaded `fortuner_legender.glb` (`28,669,372` bytes) extracted from `fortuner.zip` into `public/assets/models/vehicles/fortuner/`.
> - **Vehicle 2 (`mercedes_gls_580`):** Converted `mercedes_gls_580.glb` (`9,507,544` bytes) from the uploaded `32-mercedes-benz-gls-580-2020.zip` (`uploads_files_2787791_Mercedes+Benz+GLS+580.blend`) via Blender 5.2, replacing the legacy procedural BMW 3 Series.

### Vehicle 1: Toyota Fortuner Legender 4x4 ([ToyotaFortunerLegender.tsx](file:///d:/3d-crashworld/src/components/vehicles/ToyotaFortunerLegender.tsx))
- **Model File:** `/assets/models/vehicles/fortuner/fortuner/fortuner-legender/models/fortuner_legender.glb` (`276` meshes, `205,138` vertices, `407,312` triangles, `40` PBR materials, `1:1` metre scale, `Y=0` ground plane, `+Z` forward, `-X` RHD driver).
- **Dimensions:** `4.782m` L × `1.856m` body W (`2.063m` w/ mirrors) × `1.814m` H, `2.745m` wheelbase, `1.570m` track width, `0.388m` tyre radius (`250mm` ride height in catalog), `2180 kg` curb mass.
- **Integrated Controls & Details:** Dual-tone Pearl White & Attitude Black finish, transparent `Automotive_Glass_Tinted` (`opacity: 0.24`), sprung `Exterior`+`Interior`+`Lighting` vs unsprung `Wheels`, wired steering pivots (`Front_Left`/`Front_Right`) & spin nodes (`*_Spin`), animated RHD `Steering_Wheel` & `Wiper_Front_0`/`Wiper_Front_1`, and dynamic emissive hooks (`LED_Headlight_Beam`, `LED_DRL_White`, `LED_Fog_Lamp`, `LED_Tail_Red`, `LED_Reverse_White`, split L/R `LED_Turn_Amber`).

### Vehicle 2: Mercedes-Benz GLS 580 4MATIC ([MercedesGls580.tsx](file:///d:/3d-crashworld/src/components/vehicles/MercedesGls580.tsx))
- **Model File:** `/assets/models/vehicles/mercedes/mercedes_gls_580.glb` (converted in Blender 5.2 from `uploads_files_2787791_Mercedes+Benz+GLS+580.blend`, `14` semantic component meshes, `17` PBR materials, `1:1` metre scale via uniform factor `0.3685`, `Y=0` ground plane, `+Z` forward, `+X` LHD driver).
- **Dimensions:** `5.212m` L × `1.997m` body W (`2.145m` w/ mirrors) × `1.823m` H, `3.128m` wheelbase, `1.69m` track width, `0.387m` tyre radius, `2555 kg` curb mass, `250 km/h` top speed.
- **Integrated Hierarchy & Details:** Independent roots (`Exterior`, `Interior`, `Lighting`, `Wheels`) with `Body_Panels`, `Front_Grille_Badge`, `Chrome_Window_Trim`, `Underbody_Chassis`, `License_Plates`, `Windshield_Front` (`opacity: 0.18`), `Windows_Side_Rear` (`opacity: 0.36`), `Headlights_Front`, `Taillights_Rear`, `Interior_Cabin`, and 4 separated wheel assemblies (`Front_Left`/`Front_Right` steer + `*_Spin` rotation pivots). Ready for independent two-vehicle CrashIntel accident reconstruction.

---

## 2. Driving Controls & Steering Settings

- **Accelerate / Brake & Reverse:** `W` / `↑` and `S` / `↓`
- **Steer Left / Right:** `A` / `←` and `D` / `→`
- **Handbrake / Drift:** `Space` | **Boost:** `Shift`
- **Camera Switch (9 Modes):** `C` | **Reset to Nearest Road:** `R` | **Pause:** `Esc`
- **Lights & Signals:** `L` (Headlights), `Z` (Left), `X` (Right), `H` (Hazard)
- **Gamepad API:** Automatic detection (`RT` throttle, `LT` brake, Left Stick steer, `A` handbrake, `Y` camera, `B` reset, `Start` pause)
- **Steering Settings Modal ([SteeringSettingsModal.tsx](file:///d:/3d-crashworld/src/components/ui/SteeringSettingsModal.tsx)):** Persistent `localStorage` sliders/toggles for sensitivity, response speed, return speed, dead zone, max steering angle, speed-sensitive steering, steering assist, invert steering, camera sensitivity/smoothing, and road-only containment toggle.

---

## 3. Physics, Surface Grip & Road-Only Containment ([VehiclePhysics.ts](file:///d:/3d-crashworld/src/physics/VehiclePhysics.ts), [SurfaceGrip.ts](file:///d:/3d-crashworld/src/city/SurfaceGrip.ts))

- **120Hz Fixed-Timestep Solver:** Longitudinal drive/drag/slope gravity + lateral tire friction + speed-sensitive Ackermann steering + handbrake oversteer drift + 4-wheel terrain/flyover contact pitch & roll + dynamic squat/dive/body roll.
- **Surface & Weather Grip Coupling:** `dry_asphalt` (100%), `racing_asphalt` (116%), `wet_asphalt` (80%), `heavy_rain` (62%), `gravel` (54%), `dirt` (62%), `grass` (56%).
- **Road-Only Driving Containment:** `getRoadBoundaryContainment` detects when the vehicle leaves paved roads/shoulders/bridges/circuit, applies progressive shoulder resistance, and clamps cleanly at `2.4m` past pavement edge (preventing driving into lakes, hills, or off-world without teleporting).
- **Collisions & Damage:** OBB building collisions + circular city perimeter guardrails with proportional visual damage (`damageLevel 0..3`: bumper drop, dimmed/broken left headlight, cockpit windshield crack overlay) + `Repair` button.

---

## 4. Camera System (9 Driving Modes + 6 City Views)

- **Driving Cameras ([PlayerVehicleRig.tsx](file:///d:/3d-crashworld/src/components/vehicles/PlayerVehicleRig.tsx)):** Third-Person Chase, Close Follow, Far Follow, Cockpit View, Driver Eye, Hood/Bonnet, Rear Camera, Cinematic Tracking, Free Orbit.
- **City Exploration Cameras:** Preserved intact (`Aerial`, `Top`, `Street`, `Side`, `Follow`, `Cinematic`).

---

## 5. A* GPS Navigation & Racing Circuit

- **A* Road Pathfinding ([RoadNavigation.ts](file:///d:/3d-crashworld/src/city/RoadNavigation.ts)):** 874-node connected road graph across all city districts, intersections, roundabout, bridges, and flyovers; 10 curated destinations + clickable full-city map ([CityNavigationModal.tsx](file:///d:/3d-crashworld/src/components/ui/CityNavigationModal.tsx)), live 3D route ribbon, minimap route overlay, turn instructions, and automatic recalculation.
- **CRASHINTEL GP Racing Circuit ([RacingCircuitData.ts](file:///d:/3d-crashworld/src/city/RacingCircuitData.ts)):** `2149m` continuous closed loop with start/finish gantry, grid boxes, red/white kerbs, gravel run-off, 8 ordered checkpoints, lap counter, lap timer, and best lap tracking.

---

## 6. Test & Live Browser Verification Results

- **`npm test`:** Passed all 7 validation suites (`Terrain`, `29` Roads, `160` Buildings, `1815` Trees/`1763` Shrubs, `2149m` Racing Circuit, `Fortuner vs Mercedes GLS 580` 120Hz physics, and `10`-destination A* Navigation).
- **`npm run build`:** Passed (`tsc -b && vite build`, 0 errors).
- **Live Browser QA (`http://localhost:5174/`):** Verified HTTP 200 (`fortuner_legender.glb` & `mercedes_gls_580.glb`), 0 console/network errors, legacy BMW removed, Garage turntables, Fortuner Legender & Mercedes GLS 580 exterior/cockpit views, transparent windshield road visibility, GPS route guidance, and Steering Settings modal.
