# CRUSHINTEL AI — Collision Physics & 10-Second Timeline Report

**Date:** 2026-12-11
**Scope:** Fixed-timestep planar rigid-body solver (`collision_physics.py`), configurable 8–10 second 6-stage cinematic presentation timeline (`ReconstructionTimeline.ts`), and camera system (`ReconstructionCameraController.tsx`).

---

## 1. Collision Physics Architecture (`backend/app/services/collision_physics.py`)

### Units & Coordinate Convention
- **Length / Position:** Metres (`m`), world up `+Y`, forward `+Z`, right-handed (`X` left `+`, right `-`).
- **Time:** Seconds (`s`), fixed simulation timestep **`TIMESTEP_S = 1.0 / 120.0`** (120 Hz deterministic Euler integration).
- **Mass:** Curb masses from `VehicleCatalog` (`toyota_fortuner`: `2180 kg`, `mercedes_gls_580`: `2555 kg`), explicitly tagged `ASSUMED` (occupant/cargo loads unknown).
- **Rotation:** Radians (`rad`).

### Physical Constraints & Non-Penetration
1. **Verified Measurement Separation:**
   - When skid mark length & owner are supplied (`measurements.skid_length_m`, `measurements.skid_owner`), `forensic_solver.skid_to_speed` calculates `CALCULATED` pre-braking speed bounds (`v = sqrt(2 * mu * g * d)`) constrained by road friction `mu` (e.g., dry asphalt `0.70` nominal, wet/heavy rain attenuated).
   - When unmeasured, illustrative approach speeds (`~11.0–13.5 m/s` or `0 m/s` for stationary targets) are clearly labeled `ASSUMED` and `is_illustrative_only = true`.
   - `collision.impact_angle_deg` remains `None` (`provenance="UNKNOWN"`) unless measured angular telemetry is provided.
2. **120 Hz Impulse-Momentum Substep Solver (`_simulate_1d_collision_run`):**
   - Advances both bodies over pre-impact deceleration under `mu * g`, resolves elastic-plastic restitution (`e = 0.14–0.22`) at contact conserving linear momentum (`m_a * v_a + m_b * v_b`), and integrates post-impact braking/friction displacement.
   - Enforces minimum longitudinal & lateral AABB/OBB separation (`min_center_sep = (len_a + len_b) * 0.5 + 0.15 m`) at contact (`t = collision_t`) and final rest so Fortuner and Mercedes never pass through one another or float above ground (`y` snapped via terrain/deck heightfield).
3. **Fallback Behavior (`undetermined_illustrative`):**
   - When visual evidence is insufficient, both vehicles remain in adjacent parallel forward lanes (`yaw_offset_rad = 0.0`, no backward driving) for honest side-by-side inspection.

---

## 2. Configurable 8–10 Second Cinematic Timeline (`ReconstructionTimeline.ts`)

Separated presentation timing (`8s`, `9s`, or `10s` default) from underlying physical 120 Hz simulation steps. `getScaledTimelineStages(durationS)` scales the 6 stages proportionally:

| Stage | Default (10.0s) Window | Description | Visual & Physics Behavior |
| :--- | :--- | :--- | :--- |
| **1. Scene Introduction** | `0.0s – 1.5s` | `INITIAL_SCENE` | Wide establishing glide along the active road (`nh-main-corridor`, `comm-sw-boulevard`, etc.); both intact vehicles visible in evidence-consistent lanes; zero damage overlays. |
| **2. Pre-Impact Approach** | `1.5s – 4.0s` | `PRE_IMPACT` | Vehicles traverse Hermite/smooth-step longitudinal + lateral/yaw paths along road curves derived from backend `motion_anchor`; brake nose-dive (`chassisPitchRad < 0`), wheel spin proportional to displacement, and brake lights active where braking applies. |
| **3. Collision Event** | `4.0s – 5.5s` | `COLLISION` | Accurate contact positioning at `collisionPoint`; restrained `RestrainedImpactDust` puff + brief impact pulse (no explosions); chassis pitch rebound; evidence-linked localized damage overlays activate (`damageActive = true` for `t >= impactT`). |
| **4. Post-Impact Motion** | `5.5s – 7.0s` | `POST_IMPACT` | Controlled deceleration, slight yaw drift, and roadside lateral displacement (only when supported by scenario) settling toward final rest while keeping ground contact. |
| **5. Final Positions** | `7.0s – 8.5s` | `FINAL_POSITIONS` | Vehicles come to complete halt at rest transforms; hazard flashers active; camera smoothly widens for clear post-crash arrangement view. |
| **6. Forensic Inspection** | `8.5s – 10.0s` | `DAMAGE_INSPECTION` | Smooth forensic orbit around collision site / damaged panels with clickable red evidence markers and optional wireframe region highlight when selected. |

---

## 3. Cinematic & Investigation Camera System (`ReconstructionCameraController.tsx`)

- **11 Presets Preserved & Enhanced:** `Cinematic` Director (stage-aware smooth exponential damping), `Aerial`, `Top-Down`, `Front`, `Rear`, `Left`, `Right`, `Impact`, `Fortuner` (rear/three-quarter inspection), `Mercedes` (front/three-quarter inspection), and `Orbit` (manual user control with auto-handover on drag via `onUserOrbitStart`).
- **Building & Terrain Safety (`pushCameraClearOfBuildings`):** Every camera frame queries cached city buildings (`getCityBuildings()`) in building-local OBB space + terrain heightfield (`getTerrainHeight()`) to push camera positions cleanly outside buildings and at least `+1.05m` above road/terrain elevation.

---

## 4. Scientific Limitations Documented in UI & JSON
- Illustrative timing/animation does **not** represent verified vehicle speeds when skid marks or EDR data are absent.
- Vertical roll/pitch suspension dynamics and multi-body structural crush energy absorption are excluded from the planar rigid-body contact model; rotational post-impact moments use bounded kinematic drift approximations unless tire-mark yaw trajectories are measured.
