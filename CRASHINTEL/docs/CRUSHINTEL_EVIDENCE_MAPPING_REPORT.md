# CRUSHINTEL AI — Evidence & GLB Damage Mapping Report

**Date:** 2026-12-11
**Scope:** Multi-image Gemini Vision analysis, vehicle-relative orientation enforcement, cross-image deduplication, and coordinate-verified 3D damage mapping onto `fortuner_legender.glb` and `mercedes_gls_580.glb`.

---

## 1. GLB Asset Coordinate & Mesh Hierarchy Inspection

Both vehicle GLB files (`3d-crashworld/public/assets/models/vehicles/...`) share the verified vehicle-local right-handed coordinate convention:
- **`+Y`**: Up (ground contact at `Y = 0`)
- **`+Z`**: Vehicle Front (`-Z` = Vehicle Rear)
- **`+X`**: Vehicle Left (Driver/Left passenger side looking forward)
- **`-X`**: Vehicle Right

| Vehicle Model | GLB Path | Verified Dimensions (`L x W x H`) | Curb Mass | Mesh Structure |
| :--- | :--- | :--- | :--- | :--- |
| **Toyota Fortuner Legender 4x4** | `/assets/models/vehicles/fortuner/.../fortuner_legender.glb` | `4.782m x 1.856m x 1.814m` | `2180 kg` | **276 granular panel meshes** (`EXT_meshopt_compression` + `KHR_mesh_quantization` `Int16` vertex attributes): `Front_Bumper`, `Hood`, `Front_Fender`, `Doors_Front`, `Doors_Rear`, `Rear_Quarter`, `Rear_Bumper`, `Tailgate`, `Mirror_Housing_L`, `Mirror_Housing_R`, `Headlight_Lens_*`, `Taillight_Lens_*`. Note: several meshes span L+R symmetrically (`Front_Fender`, `Doors_Front`, `Doors_Rear`, `Rear_Quarter`), so deformation is strictly gated by 3D vehicle-local distance falloff `(x - center_x)^2 / rx^2`. |
| **Mercedes-Benz GLS 580 4MATIC** | `/assets/models/vehicles/mercedes/mercedes_gls_580.glb` | `5.212m x 1.997m x 1.823m` | `2555 kg` | **14 combined meshes** (`KHR_mesh_quantization`): single `Body_Panels` (58,513 vertices), `Front_Grille_Badge`, `Headlights_Front`, `Taillights_Rear`, `Windows_Side_Rear`, wheels & interior. Uses softer `0.68x` local region-bounded vertex denting (`<= 0.088m`) paired with curved exterior decals and cracked lens overlays. |

---

## 2. Structured Evidence Interpretation & Orientation Enforcement

Every uploaded image passes through `vision_service.py` (`PROMPT_VERSION = "v4"`):
1. **Quality Checks (`_assess_image_quality`):** OpenCV computes dimensions (`>= 200x200`), brightness distribution, and Laplacian sharpness variance (`BLUR_WARN_THRESHOLD = 28.0`), tagging `CLEAR`, `BLURRY`, `DARK`, or `OBSTRUCTED`.
2. **Vehicle-Relative Coordinate Guard (`_enforce_orientation_and_quality`):**
   - Strictly forbids camera-left vs vehicle-left confusion via `_IMPOSSIBLE_ZONES_BY_STRICT_VIEW`.
   - For example, if `vehicle_view == "front"`, any rear-zone claim (`rear_bumper`, `left_rear`, `right_rear`) is downgraded/removed with an explicit `evidence_limitations` note.
3. **Structured Per-Component Classification (`ComponentDamageItem`):**
   - Classifies components (`front_bumper`, `rear_bumper`, `hood`, `tailgate`, `door_front_left`, `door_rear_right`, `headlight_left`, etc.) into `STRUCTURAL_DEFORMATION`, `COMPONENT_DAMAGE`, `SURFACE_DAMAGE`, or `UNKNOWN_OR_UNCERTAIN` with `damage_direction` (`front_to_rear`, `rear_to_front`, `left_to_right`, `right_to_left`, `oblique`, `unknown`).
4. **Cross-Image Consolidation (`evidence_reasoner.consolidate_vehicle_observations`):**
   - Multiple photos of the same vehicle and zone (e.g., two views of `left_door`) are merged into a single `DamageObservationRef` with `supporting_image_ids` instead of double-counting damage.
   - Conflicting damage reports across multiple photos of one vehicle generate a `CrossImageFinding` (`severity="CONFLICT"`).
   - SHA-256 identical photos uploaded to both Vehicle A and Vehicle B trigger a duplicate-evidence warning in `tools.py`.

---

## 3. Verification of Left (`+X`) vs Right (`-X`) & Front (`+Z`) vs Rear (`-Z`) Mapping

| Evidence Zone | Local Anchor Axis | Target Fortuner Meshes | Target Mercedes Meshes | 3D Overlay Behavior |
| :--- | :--- | :--- | :--- | :--- |
| `front_bumper` | `+Z > +2.0m`, `X = 0` | `Front_Bumper`, `Front_Grille_*`, `Hood` | `Body_Panels`, `Front_Grille_Badge` | Curved front fascia scuff decal + subtle bumper tilt + headlight crack overlay when `has_light_damage=true` |
| `rear_bumper` | `-Z < -2.0m`, `X = 0` | `Rear_Bumper`, `Tailgate`, `Rear_Diffuser_*` | `Body_Panels`, `Taillights_Rear` | Curved rear bumper decal + taillight crack overlay + localized vertex crush `<= 0.115m` |
| `left_door` / `left_front` / `left_rear` | `+X > +0.5m` (Vehicle Left) | `Doors_Front`/`Doors_Rear`/`Front_Fender`/`Rear_Quarter` (+X clamped) + `Mirror_Housing_L` | `Body_Panels` (+X region only) | Clamped exterior door dent (`<= 0.048m`, cabin interior protected) + side decal |
| `right_door` / `right_front` / `right_rear` | `-X < -0.5m` (Vehicle Right) | `Doors_Front`/`Doors_Rear`/`Front_Fender`/`Rear_Quarter` (-X clamped) + `Mirror_Housing_R` | `Body_Panels` (-X region only) | Clamped exterior door dent (`<= 0.048m`, cabin interior protected) + side decal |
| `unclear` / `none_visible` | None | None | None | **Zero damage rendered**; marked `UNKNOWN` / `INSUFFICIENT_DATA` |

---

## 4. Scientific Guardrails Preserved
- **No Unobserved Deformation:** Damage overlays remain invisible (`damageActive=false`) during Stages 1 & 2 (`0.0s–4.0s`) and appear exclusively on the specific vehicle and zone reported by Gemini Vision after Stage 3 (`>= 4.0s`).
- **Provenance Separation:** AI observations are always labeled `AI_OBSERVED`, never `MEASURED`. Uncalibrated model confidences (`Conf: N/A` when unavailable) are never fabricated as probabilities.
- **No Cabin Clipping:** Visual QA caught inward crush piercing through `Doors_Front` on severe observations; added thin-panel depth cap (`0.048m` doors) and minimum X cabin clearance (`max(0.76, origAbsX - maxPanelDepth)`), eliminating seat clipping while keeping exterior dents visible.
