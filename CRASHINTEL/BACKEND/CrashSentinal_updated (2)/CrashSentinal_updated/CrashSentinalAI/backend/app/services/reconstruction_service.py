import zlib
from pathlib import Path
from typing import Any

from app.agents.state import AgentRun
from app.schemas.reconstruction import (
    CollisionSpec,
    DamageAttachmentSpec,
    DamageObservationRef,
    EvidenceReferenceSpec,
    LaneMotionAnchor,
    ProvenanceCategory,
    ProvenanceValue,
    ReconstructionPayload,
    ReconstructionStatus,
    RoadSceneSpec,
    ScenarioCandidateSpec,
    TimelineStageSpec,
    VehicleReconstructionSpec,
    VehicleTransformSpec,
)
from app.schemas.vision import VisionObservation
from app.services.collision_physics import solve_scenario_kinematics
from app.services.evidence_reasoner import (
    build_scenario_blueprints,
    consolidate_vehicle_observations,
    detect_evidence_conflicts,
    evaluate_reconstruction_quality,
    parse_accident_description,
)

# Grounded catalog matching 3d-crashworld/src/vehicles/VehicleCatalog.ts
_VEHICLE_SPECS: dict[str, dict[str, Any]] = {
    "toyota_fortuner": {
        "display_name": "Toyota Fortuner Legender 4x4",
        "asset_reference": "/assets/models/vehicles/fortuner/fortuner/fortuner-legender/models/fortuner_legender.glb",
        "length": 4.782,
        "width": 1.856,
        "height": 1.814,
        "mass_kg": 2180.0,
    },
    "mercedes_gls_580": {
        "display_name": "Mercedes-Benz GLS 580 4MATIC",
        "asset_reference": "/assets/models/vehicles/mercedes/mercedes_gls_580.glb",
        "length": 5.212,
        "width": 1.997,
        "height": 1.823,
        "mass_kg": 2555.0,
    },
}

# Grounded road mapping matching 3d-crashworld/src/city/RoadNetworkData.ts
_ROAD_CATALOG: dict[str, dict[str, Any]] = {
    "straight_urban": {"road_id": "art-nw-cbd", "road_type": "straight_urban", "lanes": 6, "t": 0.48, "length_m": 460.0},
    "curved_urban": {"road_id": "ring-inner-north", "road_type": "curved_urban", "lanes": 4, "t": 0.52, "length_m": 520.0},
    "curved_road": {"road_id": "ring-inner-north", "road_type": "curved_road", "lanes": 4, "t": 0.52, "length_m": 520.0},
    "s_curve": {"road_id": "hill-scenic-drive", "road_type": "s_curve", "lanes": 2, "t": 0.52, "length_m": 640.0},
    "four_lane_highway": {"road_id": "sh-coastal-corridor", "road_type": "four_lane_highway", "lanes": 4, "t": 0.34, "length_m": 900.0},
    "highway": {"road_id": "nh-main-corridor", "road_type": "highway", "lanes": 8, "t": 0.16, "length_m": 1600.0},
    "highway_merge": {"road_id": "ramp-nh-east-merge", "road_type": "highway_merge", "lanes": 1, "t": 0.50, "length_m": 180.0},
    "highway_exit": {"road_id": "ramp-nh-west-exit", "road_type": "highway_exit", "lanes": 1, "t": 0.50, "length_m": 180.0},
    "t_junction": {"road_id": "art-ne-lakefront", "road_type": "t_junction", "lanes": 4, "t": 0.44, "length_m": 420.0},
    "four_way": {"road_id": "comm-sw-boulevard", "road_type": "four_way", "lanes": 4, "t": 0.455, "length_m": 480.0},
    "four_way_intersection": {"road_id": "comm-sw-boulevard", "road_type": "four_way_intersection", "lanes": 4, "t": 0.455, "length_m": 480.0},
    "skewed": {"road_id": "sec-west-connector", "road_type": "skewed", "lanes": 2, "t": 0.38, "length_m": 320.0},
    "roundabout": {"road_id": "art-nw-cbd", "road_type": "roundabout", "lanes": 6, "t": 0.08, "length_m": 460.0},
    "flyover": {"road_id": "flyover-main-viaduct", "road_type": "flyover", "lanes": 4, "t": 0.48, "length_m": 620.0},
    "underpass": {"road_id": "sec-underpass-tube", "road_type": "underpass", "lanes": 4, "t": 0.46, "length_m": 340.0},
    "tunnel": {"road_id": "tunnel-kailasagiri", "road_type": "tunnel", "lanes": 2, "t": 0.28, "length_m": 420.0},
    "hill": {"road_id": "hill-scenic-drive", "road_type": "sloping_road", "lanes": 2, "t": 0.34, "length_m": 640.0},
    "hill_road": {"road_id": "hill-scenic-drive", "road_type": "sloping_road", "lanes": 2, "t": 0.34, "length_m": 640.0},
    "narrow_residential": {"road_id": "conn-villa-lane", "road_type": "narrow_residential", "lanes": 2, "t": 0.46, "length_m": 240.0},
    "parking": {"road_id": "park-mall-plaza", "road_type": "parking_area", "lanes": 2, "t": 0.50, "length_m": 140.0},
}


_CRUSH_BY_SEVERITY: dict[str, float] = {
    "MINOR": 0.05,
    "MODERATE": 0.13,
    "SEVERE": 0.22,
    "UNKNOWN": 0.06,
}

# Verified GLB mesh names in fortuner_legender.glb (276 meshes) and mercedes_gls_580.glb (14 meshes)
# Coordinate system for BOTH GLBs: +Y = Up, +Z = Front, -Z = Rear, +X = Left, -X = Right.
_FORTUNER_MESHES_BY_ZONE: dict[str, list[str]] = {
    "front_bumper": [
        "Front_Bumper",
        "Front_Grille_Upper",
        "Front_Grille_Lower",
        "Front_Grille_UpperBar_0",
        "Front_Grille_UpperBar_1",
        "Front_Grille_UpperBar_2",
        "Lower_Grille_SideFrame",
        "Lower_Grille_TopBar",
        "Front_Skid_Plate",
        "Hood",
        "FogLamp_Bezel_Left",
        "FogLamp_Bezel_Right",
    ],
    "left_front": ["Front_Bumper", "Front_Fender", "Headlight_Lens_Left", "Headlight_Housing_Left", "Hood"],
    "right_front": ["Front_Bumper", "Front_Fender", "Headlight_Lens_Right", "Headlight_Housing_Right", "Hood"],
    "left_door": ["Doors_Front", "Doors_Rear", "Mirror_Housing_L", "Window_Front", "Window_Rear"],
    "right_door": ["Doors_Front", "Doors_Rear", "Mirror_Housing_R", "Window_Front", "Window_Rear"],
    "rear_bumper": [
        "Rear_Bumper",
        "Rear_Diffuser_Trim",
        "Rear_Lower_Diffuser",
        "Tailgate",
        "TailLight_Lens_Left",
        "TailLight_Lens_Right",
        "Rear_Windshield",
    ],
    "left_rear": ["Rear_Bumper", "Rear_Quarter", "TailLight_Lens_Left", "Tailgate"],
    "right_rear": ["Rear_Bumper", "Rear_Quarter", "TailLight_Lens_Right", "Tailgate"],
    "roof": ["Roof", "Windshield", "Hood"],
    "roof_or_windshield": ["Windshield", "Roof", "Hood"],
    "undercarriage": ["Front_Skid_Plate", "Underbody_Chassis"],
}

_MERCEDES_MESHES_BY_ZONE: dict[str, list[str]] = {
    "front_bumper": ["Body_Panels", "Front_Grille_Badge", "Headlights_Front"],
    "left_front": ["Body_Panels", "Headlights_Front"],
    "right_front": ["Body_Panels", "Headlights_Front"],
    "left_door": ["Body_Panels", "Windows_Side_Rear"],
    "right_door": ["Body_Panels", "Windows_Side_Rear"],
    "rear_bumper": ["Body_Panels", "Taillights_Rear"],
    "left_rear": ["Body_Panels", "Taillights_Rear"],
    "right_rear": ["Body_Panels", "Taillights_Rear"],
    "roof": ["Body_Panels", "Windshield_Front"],
    "roof_or_windshield": ["Windshield_Front", "Body_Panels"],
    "undercarriage": ["Underbody_Chassis", "Body_Panels"],
}


def map_damage_zone_to_vehicle_anchor(
    model_key: str,
    zone: str,
    severity: str,
) -> DamageAttachmentSpec | None:
    """Compute exact vehicle-local attachment box and target GLB meshes for a damage zone."""
    spec = _VEHICLE_SPECS.get(model_key, _VEHICLE_SPECS["toyota_fortuner"])
    half_l = spec["length"] * 0.5
    half_w = spec["width"] * 0.5
    height = spec["height"]
    crush = _CRUSH_BY_SEVERITY.get(severity.upper(), 0.10)
    mesh_map = _MERCEDES_MESHES_BY_ZONE if model_key == "mercedes_gls_580" else _FORTUNER_MESHES_BY_ZONE
    target_meshes = list(mesh_map.get(zone, []))

    zone_coords: dict[str, tuple[list[float], list[float], list[float]]] = {
        "front_bumper": ([0.0, 0.58, half_l - 0.14], [0.0, 0.0, 1.0], [spec["width"] * 0.86, 0.52, 0.45]),
        "left_front": ([half_w - 0.08, 0.72, half_l * 0.62], [0.72, 0.0, 0.69], [0.46, 0.64, 0.96]),
        "right_front": ([-(half_w - 0.08), 0.72, half_l * 0.62], [-0.72, 0.0, 0.69], [0.46, 0.64, 0.96]),
        "left_door": ([half_w - 0.04, 0.88, 0.08], [1.0, 0.0, 0.0], [0.38, 0.72, half_l * 0.74]),
        "right_door": ([-(half_w - 0.04), 0.88, 0.08], [-1.0, 0.0, 0.0], [0.38, 0.72, half_l * 0.74]),
        "rear_bumper": ([0.0, 0.62, -(half_l - 0.14)], [0.0, 0.0, -1.0], [spec["width"] * 0.86, 0.56, 0.45]),
        "left_rear": ([half_w - 0.08, 0.78, -(half_l * 0.64)], [0.72, 0.0, -0.69], [0.46, 0.66, 0.96]),
        "right_rear": ([-(half_w - 0.08), 0.78, -(half_l * 0.64)], [-0.72, 0.0, -0.69], [0.46, 0.66, 0.96]),
        "roof": ([0.0, height * 0.86, 0.15], [0.0, 1.0, 0.0], [spec["width"] * 0.72, 0.36, half_l * 0.85]),
        "roof_or_windshield": ([0.0, height * 0.78, 0.48], [0.0, 0.68, 0.73], [spec["width"] * 0.72, 0.48, 0.85]),
        "undercarriage": ([0.0, 0.30, 0.0], [0.0, -1.0, 0.0], [spec["width"] * 0.70, 0.32, half_l * 0.70]),
    }
    coords = zone_coords.get(zone)
    if coords is None:
        return None
    center, normal, extents = coords
    return DamageAttachmentSpec(
        zone=zone,
        center_m=center,
        normal_m=normal,
        extents_m=extents,
        crush_depth_m=crush,
        target_meshes=target_meshes,
        provenance="AI_OBSERVED",
    )


def _select_road_anchor(
    case_input: dict[str, Any],
    impact_type_hint: str = "",
    road_cues: list[str] | None = None,
    case_id: str = "",
) -> tuple[dict[str, Any], ProvenanceCategory, str]:
    raw_road_type = str(case_input.get("road_type") or "").strip().lower()
    location_text = str(case_input.get("location_text") or "").strip().lower()
    desc_text = str(case_input.get("accident_description") or "").strip().lower()

    jitter = ((zlib.crc32(case_id.encode("utf-8")) % 9) - 4) * 0.012 if case_id else 0.0

    def _with_jitter(entry: dict[str, Any]) -> dict[str, Any]:
        out = dict(entry)
        # Preserve exact junction node centers on intersections/roundabouts so crossing arms meet cleanly
        if entry.get("road_type") in {"four_way", "four_way_intersection", "t_junction", "roundabout"}:
            out["t"] = float(entry["t"])
        else:
            out["t"] = max(0.10, min(0.88, float(entry["t"]) + jitter))
        return out

    if raw_road_type in _ROAD_CATALOG:
        return (
            _with_jitter(_ROAD_CATALOG[raw_road_type]),
            "USER_PROVIDED",
            f"Matched user-provided road_type '{raw_road_type}'.",
        )

    keyword_map: list[tuple[tuple[str, ...], str]] = [
        (("tunnel",), "tunnel"),
        (("underpass",), "underpass"),
        (("flyover", "overpass", "viaduct"), "flyover"),
        (("roundabout", "circle"), "roundabout"),
        (("t-junction", "t junction"), "t_junction"),
        (("4-way", "four-way", "intersection", "square", "signal", "mg road", "crossroad"), "four_way"),
        (("merge",), "highway_merge"),
        (("exit", "off-ramp"), "highway_exit"),
        (("nh-65", "nh-16", "expressway", "highway", "corridor"), "highway"),
        (("hill", "mountain", "hairpin", "slope", "uphill", "downhill"), "hill"),
        (("parking", "lot", "mall"), "parking"),
        (("narrow", "residential", "colony", "lane"), "narrow_residential"),
        (("curve", "bend", "lakefront"), "curved_urban"),
    ]
    combined = f"{raw_road_type} {location_text} {desc_text} {' '.join(road_cues or [])}"
    for keys, target in keyword_map:
        if any(k in combined for k in keys):
            return (
                _with_jitter(_ROAD_CATALOG[target]),
                "ASSUMED",
                f"Inferred road configuration '{target}' from case location/description cues.",
            )

    default_key = "four_way"
    if impact_type_hint in {"rear_end", "stationary_impact", "sideswipe", "lane_change"}:
        default_key = "straight_urban"
    elif impact_type_hint in {"head_on", "angled_collision"}:
        default_key = "skewed"
    elif impact_type_hint in {"intersection_collision", "t_bone", "front_to_side", "side_impact"}:
        default_key = "four_way"
    elif impact_type_hint == "undetermined_illustrative":
        default_key = "curved_urban"

    return (
        _with_jitter(_ROAD_CATALOG[default_key]),
        "ASSUMED",
        f"No road_type specified; selected illustrative '{default_key}' geometry matching '{impact_type_hint or 'case'}' scenario.",
    )


def _map_weather(raw_weather: str | None, road_condition: str) -> tuple[str, ProvenanceCategory]:
    if raw_weather and raw_weather.strip():
        return raw_weather.strip().lower(), "USER_PROVIDED"
    rc = road_condition.strip().lower()
    if "heavy" in rc:
        return "heavy_rain", "ASSUMED"
    if "wet" in rc or "rain" in rc:
        return "light_rain", "ASSUMED"
    return "clear", "ASSUMED"


def build_timeline_stages(
    *,
    duration_s: float,
    road_id: str,
    road_type: str,
    impact_type: str,
    impact_prov: ProvenanceCategory,
    skid_len: float | None,
    phys_range: dict[str, float] | None,
    has_any_obs: bool,
) -> list[TimelineStageSpec]:
    """
    Build the 6-stage presentation timeline scaled cleanly to 8s, 9s, or 10s (default 10.0s).
    For 10s default:
      0.0-1.5s: Scene Introduction
      1.5-4.0s: Pre-Impact Approach
      4.0-5.5s: Collision Event
      5.5-7.0s: Post-Impact Motion
      7.0-8.5s: Final Positions
      8.5-10.0s: Forensic Inspection
    """
    scale = duration_s / 10.0
    boundaries = [round(t * scale, 2) for t in (0.0, 1.5, 4.0, 5.5, 7.0, 8.5, 10.0)]
    boundaries[-1] = float(duration_s)

    return [
        TimelineStageSpec(
            stage_number=1,
            phase="INITIAL_SCENE",
            label="Stage 1 — Scene Introduction",
            t_start_s=boundaries[0],
            t_end_s=boundaries[1],
            description=f"Establishing road layout ({road_id}, {road_type}) and initial positions of both vehicles.",
            provenance="ASSUMED",
        ),
        TimelineStageSpec(
            stage_number=2,
            phase="PRE_IMPACT",
            label="Stage 2 — Pre-Impact Approach",
            t_start_s=boundaries[1],
            t_end_s=boundaries[2],
            description=(
                f"Vehicles approach collision zone with {skid_len} m measured skid ({phys_range['low']}-{phys_range['high']} km/h)."
                if phys_range is not None and skid_len is not None
                else "Vehicles approach along scenario lanes using clearly labeled ASSUMED speeds."
            ),
            provenance="CALCULATED" if phys_range is not None else "ASSUMED",
        ),
        TimelineStageSpec(
            stage_number=3,
            phase="COLLISION",
            label="Stage 3 — Collision Event",
            t_start_s=boundaries[2],
            t_end_s=boundaries[3],
            description=f"Contact alignment for {impact_type.replace('_', ' ')} scenario with non-penetrating OBB separation.",
            provenance=impact_prov,
        ),
        TimelineStageSpec(
            stage_number=4,
            phase="POST_IMPACT",
            label="Stage 4 — Post-Impact Motion",
            t_start_s=boundaries[3],
            t_end_s=boundaries[4],
            description="Post-impact momentum and friction-governed deceleration along carriageway.",
            provenance="ASSUMED",
        ),
        TimelineStageSpec(
            stage_number=5,
            phase="FINAL_POSITIONS",
            label="Stage 5 — Final Positions",
            t_start_s=boundaries[4],
            t_end_s=boundaries[5],
            description="Vehicles settled at final resting arrangement with hazard warning lamps.",
            provenance="ASSUMED",
        ),
        TimelineStageSpec(
            stage_number=6,
            phase="DAMAGE_INSPECTION",
            label="Stage 6 — Forensic Inspection",
            t_start_s=boundaries[5],
            t_end_s=boundaries[6],
            description="Close-up forensic camera inspection of AI-observed damage regions and photo evidence.",
            provenance="AI_OBSERVED" if has_any_obs else "UNKNOWN",
        ),
    ]


def build_reconstruction_payload(
    agent_run: AgentRun,
    *,
    duration_s: int = 10,
) -> ReconstructionPayload:
    """Construct a strict, evidence-driven, provenance-tagged 3D reconstruction JSON payload."""
    clamped_dur = float(duration_s if duration_s in (8, 9, 10) else 10)
    case_input = agent_run.case_input or {}
    db_case_id = case_input.get("db_case_id")

    model_a = str(case_input.get("vehicle_a_model") or "toyota_fortuner")
    if model_a not in _VEHICLE_SPECS:
        model_a = "toyota_fortuner"
    model_b = str(case_input.get("vehicle_b_model") or "mercedes_gls_580")
    if model_b not in _VEHICLE_SPECS:
        model_b = "mercedes_gls_580"

    raw_cond = str(case_input.get("road_condition") or "").strip()
    cond_val = raw_cond or "dry"
    cond_prov: ProvenanceCategory = "USER_PROVIDED" if raw_cond else "ASSUMED"
    weather_val, weather_prov = _map_weather(case_input.get("weather"), cond_val)
    loc_text = str(case_input.get("location_text") or "").strip()

    # 1. Evidence Inventory
    photos = (case_input.get("evidence") or {}).get("photos") or []
    photo_url_by_id: dict[str, str] = {}
    evidence_refs: list[EvidenceReferenceSpec] = []
    photo_ids_by_vehicle: dict[str, list[str]] = {"vehicle_a": [], "vehicle_b": []}

    for idx, p in enumerate(photos, start=1):
        if not isinstance(p, dict):
            continue
        ev_id = p.get("evidence_id")
        raw_file = str(p.get("file") or "")
        img_id = str(p.get("image_id") or f"{agent_run.case_id}_{idx}_{Path(raw_file).stem}")
        v_lbl = str(p.get("vehicle_label") or "scene")
        if db_case_id and ev_id:
            url = f"/api/cases/{db_case_id}/evidence/{ev_id}/file"
        elif raw_file:
            url = f"/api/demo-cases/{agent_run.case_id}/files/{Path(raw_file).name}"
        else:
            url = None
        if url:
            photo_url_by_id[img_id] = url
        if v_lbl in photo_ids_by_vehicle:
            photo_ids_by_vehicle[v_lbl].append(img_id)
        evidence_refs.append(
            EvidenceReferenceSpec(
                evidence_id=img_id,
                kind="image",
                label=v_lbl,
                url=url,
                sha256=p.get("sha256"),
            )
        )

    # 2. Consolidate multi-image observations per vehicle (no double counting)
    dm_by_vehicle = {dm.vehicle_label: dm.match for dm in agent_run.damage_matches}
    raw_by_vehicle: dict[str, list[VisionObservation]] = {"vehicle_a": [], "vehicle_b": [], "scene": []}
    for obs in agent_run.observations:
        raw_by_vehicle.setdefault(obs.vehicle_label, []).append(obs)

    obs_a, struct_a, cross_a = consolidate_vehicle_observations(
        agent_run.case_id, "vehicle_a", raw_by_vehicle["vehicle_a"], photo_url_by_id, dm_by_vehicle.get("vehicle_a")
    )
    obs_b, struct_b, cross_b = consolidate_vehicle_observations(
        agent_run.case_id, "vehicle_b", raw_by_vehicle["vehicle_b"], photo_url_by_id, dm_by_vehicle.get("vehicle_b")
    )
    _obs_s, struct_s, cross_s = consolidate_vehicle_observations(
        agent_run.case_id, "scene", raw_by_vehicle["scene"], photo_url_by_id, None
    )

    def _attach_anchors(refs: list[DamageObservationRef], model_key: str) -> list[DamageObservationRef]:
        out: list[DamageObservationRef] = []
        for r in refs:
            zones: list[str] = []
            for z in [r.damage_zone, *r.additional_zones]:
                if z and z not in {"unclear", "none_visible"} and z not in zones:
                    zones.append(z)
            attachments = [
                att
                for att in (map_damage_zone_to_vehicle_anchor(model_key, z, r.severity) for z in zones)
                if att is not None
            ]
            out.append(r.model_copy(update={"attachments": attachments}))
        return out

    obs_a = _attach_anchors(obs_a, model_a)
    obs_b = _attach_anchors(obs_b, model_b)
    structured_observations = struct_a + struct_b + struct_s
    cross_findings = cross_a + cross_b + cross_s

    # 3. Parse Accident Description + Detect Conflicts + Generate 1..3 Scenario Blueprints
    desc_analysis = parse_accident_description(case_input)
    conflicts = detect_evidence_conflicts(agent_run, obs_a, obs_b, desc_analysis, cross_findings)
    blueprints = build_scenario_blueprints(case_input, obs_a, obs_b, desc_analysis, conflicts)

    primary_bp = blueprints[0]
    road_anchor, road_prov, road_expl = _select_road_anchor(
        case_input,
        impact_type_hint=primary_bp["scenario_type"],
        road_cues=desc_analysis.road_cues,
        case_id=agent_run.case_id,
    )
    road_id: str = road_anchor["road_id"]
    lanes: int = road_anchor["lanes"]
    base_t: float = road_anchor["t"]
    road_length_m: float = float(road_anchor.get("length_m", 460.0))

    spec_a = _VEHICLE_SPECS[model_a]
    spec_b = _VEHICLE_SPECS[model_b]

    # 4. Extract claimed speeds & physics speed if available
    claimed_speeds: dict[str, float | None] = {"DRIVER_A": None, "DRIVER_B": None}
    if agent_run.facts:
        for stmt in agent_run.facts.statements:
            if stmt.party in claimed_speeds and stmt.claimed_speed_kmh is not None:
                claimed_speeds[stmt.party] = stmt.claimed_speed_kmh

    phys = agent_run.physics
    skid_owner = phys.vehicle_attributed if phys else None
    skid_len = phys.skid_distance_m if phys else None
    phys_range = (
        phys.speed_range_kmh.model_dump()
        if (phys and phys.status == "COMPLETED" and phys.speed_range_kmh)
        else None
    )
    mu_nominal = float(phys.friction_range.nominal) if phys else 0.70

    measured_mps_a: float | None = None
    measured_mps_b: float | None = None
    if phys_range is not None and skid_owner:
        nom_mps = float(phys_range["nominal"]) / 3.6
        if skid_owner.upper() in {"VEHICLE_A", "DRIVER_A"}:
            measured_mps_a = nom_mps
        elif skid_owner.upper() in {"VEHICLE_B", "DRIVER_B"}:
            measured_mps_b = nom_mps

    def _speed_pre(party_tag: str, vehicle_tag: str) -> ProvenanceValue[dict[str, float]]:
        if phys_range is not None and skid_owner and skid_owner.upper() in {vehicle_tag, party_tag}:
            return ProvenanceValue(
                value=phys_range,
                unit="km/h",
                provenance="CALCULATED",
                source="forensic_solver.skid_to_speed",
                explanation=f"Calculated start-of-skid speed from {skid_len} m skid mark.",
                eligible_for_physics=True,
            )
        return ProvenanceValue(
            value=None,
            unit="km/h",
            provenance="UNKNOWN",
            source="forensic_solver",
            explanation="No verified skid measurement attributed to this vehicle.",
            eligible_for_physics=False,
        )

    def _speed_claim(party_tag: str) -> ProvenanceValue[float]:
        val = claimed_speeds.get(party_tag)
        if val is not None:
            return ProvenanceValue(
                value=val,
                unit="km/h",
                provenance="USER_PROVIDED",
                source=f"FIR ({party_tag})",
                explanation="Speed claimed in extracted statement.",
                eligible_for_physics=False,
            )
        return ProvenanceValue(
            value=None,
            unit="km/h",
            provenance="UNKNOWN",
            source=f"FIR ({party_tag})",
            explanation="No numeric speed stated by this driver.",
            eligible_for_physics=False,
        )

    def _dim_map(spec: dict[str, Any], model_key: str) -> dict[str, ProvenanceValue[float]]:
        return {
            dim: ProvenanceValue(
                value=spec[dim],
                unit="m",
                provenance="ASSUMED",
                source=f"VehicleCatalog.{model_key}",
                explanation=f"Reference {dim} of {spec['display_name']} 3D model.",
                eligible_for_physics=True,
            )
            for dim in ("length", "width", "height")
        }

    clamp_t = lambda val: max(0.04, min(0.96, base_t + val))

    def _build_vehicle_pair_and_collision(bp: dict[str, Any]) -> tuple[list[VehicleReconstructionSpec], CollisionSpec]:
        kin, phys_summary = solve_scenario_kinematics(
            scenario_type=bp["scenario_type"],
            striker=bp["striker"],
            struck_side=bp["struck_side"],
            stationary=bp["stationary"],
            impact_angle_deg=bp["impact_angle_deg"],
            roadside_displacement=bp["roadside_displacement"],
            spec_a=spec_a,
            spec_b=spec_b,
            lanes=lanes,
            mu_nominal=mu_nominal,
            measured_speed_a_mps=measured_mps_a,
            measured_speed_b_mps=measured_mps_b,
            road_length_m=road_length_m,
        )
        ka = kin["a"]
        kb = kin["b"]

        def _make_vehicle(
            vid: str,
            party: str,
            model_key: str,
            spec: dict[str, Any],
            k: dict[str, Any],
            dir_text: str,
            obs_list: list[DamageObservationRef],
            ev_ids: list[str],
        ) -> VehicleReconstructionSpec:
            speed_pre = _speed_pre(party, vid.upper())
            return VehicleReconstructionSpec(
                vehicle_id=vid,  # type: ignore[arg-type]
                party=party,  # type: ignore[arg-type]
                model=model_key,  # type: ignore[arg-type]
                asset_reference=spec["asset_reference"],
                display_name=spec["display_name"],
                dimensions_m=_dim_map(spec, model_key),
                mass_kg=ProvenanceValue(
                    value=spec["mass_kg"],
                    unit="kg",
                    provenance="ASSUMED",
                    source=f"VehicleCatalog.{model_key}.massKg",
                    explanation="Standard curb mass from vehicle catalog; occupant/cargo load unknown.",
                    eligible_for_physics=False,
                ),
                travel_direction=ProvenanceValue(
                    value=dir_text,
                    provenance="ASSUMED",
                    source="evidence_reasoner",
                    explanation="Aligned to selected road carriageway and scenario geometry.",
                ),
                speed_pre_braking_kmh=speed_pre,
                speed_claimed_kmh=_speed_claim(party),
                speed_at_impact_kmh=ProvenanceValue(
                    value=None,
                    unit="km/h",
                    provenance="UNKNOWN",
                    source="forensic_solver.limitations",
                    explanation="Impact speed cannot be verified from photographs alone.",
                    eligible_for_physics=False,
                ),
                initial_transform=VehicleTransformSpec(
                    position_m=[float(k["lat"]), 0.0, float(k["start_dist_m"])],
                    rotation_rad=[0.0, float(k["yaw"]), 0.0],
                    provenance="ASSUMED",
                ),
                final_transform=VehicleTransformSpec(
                    position_m=[float(k["lat"] + k.get("post_lat_drift", 0.0)), 0.0, float(k["final_dist_m"])],
                    rotation_rad=[0.0, float(k["yaw"] + k.get("post_yaw_drift", 0.0)), 0.0],
                    provenance="ASSUMED",
                ),
                motion_anchor=LaneMotionAnchor(
                    road_id=road_id,
                    lane_index=int(k["lane"]),
                    t_initial=clamp_t(float(k["t_init"])),
                    t_collision=clamp_t(float(k["t_col"])),
                    t_final=clamp_t(float(k["t_final"])),
                    lateral_offset_m=float(k.get("start_lat_m", k["lat"])),
                    yaw_offset_rad=float(k["yaw"]),
                    start_dist_m=float(k["start_dist_m"]),
                    collision_dist_m=float(k["collision_dist_m"]),
                    final_dist_m=float(k["final_dist_m"]),
                    approach_mode=k["approach_mode"],
                    initial_speed_mps=float(k["v_init"]),
                    impact_speed_mps=float(k["v_impact"]),
                    post_impact_speed_mps=float(k["v_post"]),
                    post_yaw_drift_rad=float(k.get("post_yaw_drift", 0.0)),
                    post_lateral_drift_m=float(k.get("post_lat_drift", 0.0)),
                    speed_provenance="CALCULATED" if speed_pre.provenance == "CALCULATED" else "ASSUMED",
                    provenance="ASSUMED",
                ),
                damage_observations=obs_list,
                evidence_references=ev_ids,
            )

        v_a = _make_vehicle("vehicle_a", "DRIVER_A", model_a, spec_a, ka, kin["dir_a"], obs_a, photo_ids_by_vehicle["vehicle_a"])
        v_b = _make_vehicle("vehicle_b", "DRIVER_B", model_b, spec_b, kb, kin["dir_b"], obs_b, photo_ids_by_vehicle["vehicle_b"])

        impact_prov: ProvenanceCategory = (
            "AI_OBSERVED"
            if (any(o.damage_zone not in {"none_visible", "unclear"} for o in obs_a) and any(o.damage_zone not in {"none_visible", "unclear"} for o in obs_b))
            else "UNKNOWN"
            if bp["scenario_type"] == "undetermined_illustrative"
            else "ASSUMED"
        )
        measured_angle = (case_input.get("measurements") or {}).get("impact_angle_deg")
        angle_val = float(measured_angle) if isinstance(measured_angle, (int, float)) else None
        col_spec = CollisionSpec(
            impact_type=ProvenanceValue(
                value=bp["scenario_type"],
                provenance=impact_prov,
                source="evidence_reasoner",
                explanation="Derived by correlating photo damage zones, accident description, and FIR cues.",
            ),
            road_id=road_id,
            collision_t=base_t,
            impact_angle_deg=ProvenanceValue(
                value=angle_val,
                unit="deg",
                provenance="MEASURED" if angle_val is not None else "UNKNOWN",
                source="case_input.measurements.impact_angle_deg" if angle_val is not None else "forensic_solver.limitations",
                explanation=(
                    "Measured collision approach angle supplied in case measurements."
                    if angle_val is not None
                    else "Collision angle cannot be verified without scene survey or dashcam angular telemetry."
                ),
                eligible_for_physics=angle_val is not None,
            ),
            relative_direction=ProvenanceValue(
                value=kin["rel"],
                provenance=impact_prov,
                source="collision_physics",
                explanation="Relative approach geometry of Vehicle A vs Vehicle B.",
            ),
            skid_length_m=ProvenanceValue(
                value=skid_len,
                unit="m",
                provenance="MEASURED" if skid_len is not None else "UNKNOWN",
                source="case_input.measurements.skid_length_m",
                explanation=(
                    "Scene skid measurement entered in case."
                    if skid_len is not None
                    else "Skid mark length not supplied."
                ),
                eligible_for_physics=skid_len is not None,
            ),
            skid_owner=ProvenanceValue(
                value=skid_owner,
                provenance="MEASURED" if skid_owner else "UNKNOWN",
                source="case_input.measurements.skid_owner",
                explanation=(
                    f"Skid attributed to {skid_owner}."
                    if skid_owner
                    else "Skid owner not confirmed."
                ),
                eligible_for_physics=bool(skid_owner),
            ),
            friction_mu=ProvenanceValue(
                value=phys.friction_range.model_dump() if phys else None,
                unit="mu",
                provenance="ASSUMED" if phys else "UNKNOWN",
                source="forensic_solver.friction_range",
                explanation="Supplied coefficient of friction bounds for road condition.",
                eligible_for_physics=phys is not None,
            ),
            physics_simulation=phys_summary,
        )
        return [v_a, v_b], col_spec

    scenario_candidates: list[ScenarioCandidateSpec] = []
    for bp in blueprints:
        cand_vehicles, cand_collision = _build_vehicle_pair_and_collision(bp)
        scenario_candidates.append(
            ScenarioCandidateSpec(
                scenario_id=bp["scenario_id"],
                scenario_type=bp["scenario_type"],
                title=bp["title"],
                summary=bp["summary"],
                support_rank=bp["support_rank"],
                support_level=bp["support_level"],
                is_illustrative=True,
                supporting_observations=bp["supporting_observations"],
                conflicting_observations=bp["conflicting_observations"],
                assumptions=bp["assumptions"],
                unknown_parameters=bp["unknown_parameters"],
                evidence_references=bp["evidence_references"],
                vehicles=cand_vehicles,
                collision=cand_collision,
            )
        )

    primary_candidate = scenario_candidates[0]
    has_any_usable_obs = any(
        o.damage_zone not in {"none_visible", "unclear"} for o in (obs_a + obs_b)
    )
    has_physics = phys_range is not None
    rec_status: ReconstructionStatus = (
        "READY"
        if (has_any_usable_obs and has_physics and primary_candidate.scenario_type != "undetermined_illustrative")
        else "ILLUSTRATIVE_ONLY"
        if (has_any_usable_obs or primary_candidate.scenario_type != "undetermined_illustrative")
        else "INSUFFICIENT_DATA"
    )

    quality_assessment = evaluate_reconstruction_quality(
        agent_run, obs_a, obs_b, desc_analysis, cross_findings, conflicts, has_physics
    )

    assumptions = [
        road_expl,
        "Vehicle motion uses a fixed-timestep (120 Hz) planar rigid-body collision model with catalog curb masses; unmeasured speeds are explicitly marked ASSUMED.",
        *primary_candidate.assumptions,
    ]
    if phys and phys.assumptions:
        assumptions.extend(phys.assumptions)

    limitations = [
        "3D motion is an evidence-guided illustrative simulation, not a certified forensic reconstruction.",
        "Exact impact speeds, crush energy, and restitution angles remain UNKNOWN unless field measurements are supplied.",
    ]
    if not has_any_usable_obs:
        limitations.append("No clear vehicle damage regions were localized from photos; damage overlays are omitted or marked unclear.")
    if not has_physics:
        limitations.append("Skid mark length/owner unavailable; speed calculation not executed.")

    desc_raw = str(case_input.get("accident_description") or "").strip()
    occurred_raw = str(case_input.get("occurred_at") or "").strip()

    timeline = build_timeline_stages(
        duration_s=clamped_dur,
        road_id=road_id,
        road_type=road_anchor["road_type"],
        impact_type=primary_candidate.scenario_type,
        impact_prov=primary_candidate.collision.impact_type.provenance,
        skid_len=skid_len,
        phys_range=phys_range,
        has_any_obs=has_any_usable_obs,
    )

    return ReconstructionPayload(
        reconstruction_id=f"REC_{agent_run.case_id}_{agent_run.run_id or 'saved'}",
        case_id=agent_run.case_id,
        run_id=agent_run.run_id,
        pipeline_stage=agent_run.pipeline_stage,
        reconstruction_status=rec_status,
        is_illustrative_only=not has_physics or primary_candidate.collision.physics_simulation.is_illustrative,
        accident_description=ProvenanceValue(
            value=desc_raw or None,
            provenance="USER_PROVIDED" if desc_raw else "UNKNOWN",
            source="case_input.accident_description",
            explanation="User-supplied description." if desc_raw else "No accident description provided.",
        ),
        occurred_at=ProvenanceValue(
            value=occurred_raw or None,
            unit="ISO-8601",
            provenance="USER_PROVIDED" if occurred_raw else "UNKNOWN",
            source="case_input.occurred_at",
            explanation="User-supplied timestamp." if occurred_raw else "Accident date/time not supplied.",
        ),
        road_scene=RoadSceneSpec(
            road_id=ProvenanceValue(
                value=road_id,
                provenance=road_prov,
                source="reconstruction_service.road_catalog",
                explanation=road_expl,
            ),
            road_type=ProvenanceValue(
                value=road_anchor["road_type"],
                provenance=road_prov,
                source="case_input.road_type",
                explanation=road_expl,
            ),
            lane_count=ProvenanceValue(
                value=lanes,
                unit="lanes",
                provenance="MEASURED",
                source=f"RoadNetworkData.{road_id}",
                explanation="Lane count from CRUSHINTEL 3D city road geometry.",
                eligible_for_physics=True,
            ),
            surface_condition=ProvenanceValue(
                value=cond_val,
                provenance=cond_prov,
                source="case_input.road_condition",
                explanation="Road surface condition used for tire-road friction range.",
                eligible_for_physics=True,
            ),
            weather=ProvenanceValue(
                value=weather_val,
                provenance=weather_prov,
                source="case_input.weather",
                explanation="Environmental lighting/weather preset for 3D scene.",
            ),
            location_label=ProvenanceValue(
                value=loc_text or None,
                provenance="USER_PROVIDED" if loc_text else "UNKNOWN",
                source="case_input.location_text",
                explanation="User-supplied accident location." if loc_text else "Location text not supplied.",
            ),
        ),
        vehicles=primary_candidate.vehicles,
        collision=primary_candidate.collision,
        timeline=timeline,
        default_duration_s=clamped_dur,
        supported_durations_s=[8, 9, 10],
        evidence=evidence_refs,
        evidence_observations=structured_observations,
        cross_image_findings=cross_findings,
        accident_description_analysis=desc_analysis,
        scenario_candidates=scenario_candidates,
        selected_scenario_id=primary_candidate.scenario_id,
        quality_assessment=quality_assessment,
        conflicts=conflicts,
        unknown_parameters=primary_candidate.unknown_parameters,
        findings_summary=[f.model_dump() for f in agent_run.findings],
        assumptions=assumptions,
        limitations=limitations,
    )
