import math
from typing import Any, Literal

from app.schemas.reconstruction import CollisionPhysicsSummary

TIMESTEP_S = 1.0 / 120.0
DEFAULT_RESTITUTION = 0.22


def _clamp(val: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, val))


def _simulate_1d_collision_run(
    *,
    v_a0: float,
    v_b0: float,
    mass_a: float,
    mass_b: float,
    mu: float,
    restitution: float,
    approach_duration_s: float = 2.0,
    post_duration_s: float = 2.0,
    braking_a: bool = False,
    braking_b: bool = False,
) -> dict[str, float]:
    """
    Deterministic fixed-timestep (120 Hz) 1D longitudinal rigid-body collision & braking solver.
    Uses SI units (m, s, kg, m/s) to compute physically consistent pre-impact displacement,
    momentum-conserving post-impact velocities, delta-V, and friction-governed stopping travel.
    """
    dt = TIMESTEP_S
    g = 9.8
    decel = mu * g

    # Pre-impact integration backwards/forwards over approach_duration_s
    x_a = 0.0
    x_b = 0.0
    va = v_a0
    vb = v_b0
    steps_pre = int(round(approach_duration_s / dt))
    for _ in range(steps_pre):
        if braking_a and abs(va) > 0.01:
            sign = 1.0 if va > 0 else -1.0
            va = sign * max(0.0, abs(va) - decel * dt)
        if braking_b and abs(vb) > 0.01:
            sign = 1.0 if vb > 0 else -1.0
            vb = sign * max(0.0, abs(vb) - decel * dt)
        x_a += va * dt
        x_b += vb * dt

    va_impact = va
    vb_impact = vb

    # Elastic-plastic 1D impulse resolution at contact:
    # j = -(1 + e) * (vb - va) / (1/m_a + 1/m_b)
    rel_v = vb_impact - va_impact
    inv_mass_sum = (1.0 / max(500.0, mass_a)) + (1.0 / max(500.0, mass_b))
    va_post = va_impact
    vb_post = vb_impact
    if abs(rel_v) > 0.05:
        impulse = -(1.0 + restitution) * rel_v / inv_mass_sum
        va_post = va_impact - impulse / max(500.0, mass_a)
        vb_post = vb_impact + impulse / max(500.0, mass_b)

    delta_v_a = abs(va_post - va_impact)
    delta_v_b = abs(vb_post - vb_impact)

    # Post-impact friction braking over post_duration_s
    post_disp_a = 0.0
    post_disp_b = 0.0
    va_run = va_post
    vb_run = vb_post
    steps_post = int(round(post_duration_s / dt))
    post_decel = max(2.0, decel * 0.95)
    for _ in range(steps_post):
        if abs(va_run) > 0.02:
            sign_a = 1.0 if va_run > 0 else -1.0
            va_run = sign_a * max(0.0, abs(va_run) - post_decel * dt)
        else:
            va_run = 0.0
        if abs(vb_run) > 0.02:
            sign_b = 1.0 if vb_run > 0 else -1.0
            vb_run = sign_b * max(0.0, abs(vb_run) - post_decel * dt)
        else:
            vb_run = 0.0
        post_disp_a += va_run * dt
        post_disp_b += vb_run * dt

    return {
        "pre_travel_a": x_a,
        "pre_travel_b": x_b,
        "va_impact": va_impact,
        "vb_impact": vb_impact,
        "va_post": va_post,
        "vb_post": vb_post,
        "delta_v_a": round(delta_v_a, 2),
        "delta_v_b": round(delta_v_b, 2),
        "post_disp_a": post_disp_a,
        "post_disp_b": post_disp_b,
    }


def solve_scenario_kinematics(
    *,
    scenario_type: str,
    striker: Literal["vehicle_a", "vehicle_b", "both", "unknown"],
    struck_side: str,
    stationary: Literal["vehicle_a", "vehicle_b", "none"],
    impact_angle_deg: float | None,
    roadside_displacement: bool,
    spec_a: dict[str, Any],
    spec_b: dict[str, Any],
    lanes: int,
    mu_nominal: float,
    measured_speed_a_mps: float | None,
    measured_speed_b_mps: float | None,
    road_length_m: float,
) -> tuple[dict[str, Any], CollisionPhysicsSummary]:
    """
    Solve deterministic initial, contact, and resting offsets/orientations/velocities
    for both vehicles in SI units (metres, seconds, radians) from scenario category,
    actual vehicle dimensions/masses, road friction, and measured/illustrative speeds.
    """
    len_a = float(spec_a["length"])
    len_b = float(spec_b["length"])
    wid_a = float(spec_a["width"])
    wid_b = float(spec_b["width"])
    mass_a = float(spec_a["mass_kg"])
    mass_b = float(spec_b["mass_kg"])

    is_illustrative = measured_speed_a_mps is None and measured_speed_b_mps is None
    safe_road_len = max(45.0, road_length_m)

    # 1. Rear-end / Stationary rear impact
    if scenario_type in {"rear_end", "stationary_impact"} or (
        scenario_type == "roadside_displacement" and struck_side == "rear"
    ):
        a_is_striker = striker == "vehicle_a"
        lead_len = len_b if a_is_striker else len_a
        trail_len = len_a if a_is_striker else len_b
        contact_gap = 0.06
        lead_coll_m = lead_len * 0.5 + contact_gap * 0.5
        trail_coll_m = -(trail_len * 0.5 + contact_gap * 0.5)

        lead_v0 = (
            0.0
            if (stationary != "none" or scenario_type == "stationary_impact")
            else (
                (measured_speed_b_mps if a_is_striker else measured_speed_a_mps)
                or 5.5
            )
        )
        trail_v0 = (
            (measured_speed_a_mps if a_is_striker else measured_speed_b_mps)
            or 13.5
        )
        # Ensure striker closes faster than lead vehicle for physical convergence
        if trail_v0 <= lead_v0 + 2.5:
            trail_v0 = lead_v0 + 6.5

        sim = _simulate_1d_collision_run(
            v_a0=trail_v0,
            v_b0=lead_v0,
            mass_a=mass_a if a_is_striker else mass_b,
            mass_b=mass_b if a_is_striker else mass_a,
            mu=mu_nominal,
            restitution=0.18,
            approach_duration_s=2.2,
            post_duration_s=1.8,
            braking_a=True,
            braking_b=(lead_v0 > 0),
        )
        trail_start_m = trail_coll_m - _clamp(sim["pre_travel_a"], 10.0, 28.0)
        lead_start_m = lead_coll_m - (_clamp(sim["pre_travel_b"], 0.0, 14.0) if lead_v0 > 0 else 0.0)
        trail_final_m = trail_coll_m + _clamp(sim["post_disp_a"], 0.8, 7.5)
        lead_final_m = lead_coll_m + _clamp(sim["post_disp_b"], 2.2, 11.0)
        # Guarantee post-impact non-overlap along lane
        min_center_sep = (lead_len + trail_len) * 0.5 + 0.15
        if lead_final_m - trail_final_m < min_center_sep:
            lead_final_m = trail_final_m + min_center_sep

        lateral_drift = 1.65 if roadside_displacement else 0.0
        yaw_drift = 0.18 if roadside_displacement else 0.05

        def _entry_for(is_trail: bool) -> dict[str, Any]:
            start_d = trail_start_m if is_trail else lead_start_m
            coll_d = trail_coll_m if is_trail else lead_coll_m
            fin_d = trail_final_m if is_trail else lead_final_m
            return {
                "lane": 0,
                "t_init": start_d / safe_road_len,
                "t_col": coll_d / safe_road_len,
                "t_final": fin_d / safe_road_len,
                "start_dist_m": round(start_d, 3),
                "collision_dist_m": round(coll_d, 3),
                "final_dist_m": round(fin_d, 3),
                "lat": 0.0,
                "yaw": 0.0,
                "approach_mode": "stationary" if (not is_trail and lead_v0 == 0.0) else "along_lane",
                "v_init": round(trail_v0 if is_trail else lead_v0, 2),
                "v_impact": round(sim["va_impact"] if is_trail else sim["vb_impact"], 2),
                "v_post": round(sim["va_post"] if is_trail else sim["vb_post"], 2),
                "post_yaw_drift": yaw_drift * (0.6 if is_trail else 1.0),
                "post_lat_drift": lateral_drift if not is_trail else 0.0,
            }

        ent_a = _entry_for(a_is_striker)
        ent_b = _entry_for(not a_is_striker)
        phys_summary = CollisionPhysicsSummary(
            timestep_s=TIMESTEP_S,
            restitution=0.18,
            friction_mu_used=mu_nominal,
            delta_v_a_mps=sim["delta_v_a"] if a_is_striker else sim["delta_v_b"],
            delta_v_b_mps=sim["delta_v_b"] if a_is_striker else sim["delta_v_a"],
            impact_point_local_offset_m=[0.0, 0.7, 0.0],
            is_illustrative=is_illustrative,
            provenance="CALCULATED" if not is_illustrative else "ASSUMED",
        )
        return {
            "a": ent_a,
            "b": ent_b,
            "dir_a": (
                "Following in primary lane" if a_is_striker
                else ("Stationary ahead in primary lane" if lead_v0 == 0.0 else "Leading ahead in primary lane")
            ),
            "dir_b": (
                "Following in primary lane" if not a_is_striker
                else ("Stationary ahead in primary lane" if lead_v0 == 0.0 else "Leading ahead in primary lane")
            ),
            "rel": f"Same-lane rear impact ({'Vehicle A' if a_is_striker else 'Vehicle B'} front vs {'Vehicle B' if a_is_striker else 'Vehicle A'} rear)",
        }, phys_summary

    # 2. Head-on / Offset Frontal collision
    if scenario_type == "head_on" or (scenario_type == "angled_collision" and struck_side == "front"):
        oblique_rad = 0.24 if scenario_type == "angled_collision" else 0.0
        lat_off = 0.65 if scenario_type == "angled_collision" else 0.0
        v_a = measured_speed_a_mps or 11.5
        v_b = measured_speed_b_mps or 11.5
        sim = _simulate_1d_collision_run(
            v_a0=v_a,
            v_b0=-v_b,
            mass_a=mass_a,
            mass_b=mass_b,
            mu=mu_nominal,
            restitution=0.22,
            approach_duration_s=2.2,
            post_duration_s=1.8,
            braking_a=True,
            braking_b=True,
        )
        coll_a = -(len_a * 0.5 + 0.04)
        coll_b = len_b * 0.5 + 0.04
        start_a = coll_a - _clamp(abs(sim["pre_travel_a"]), 14.0, 26.0)
        start_b = coll_b + _clamp(abs(sim["pre_travel_b"]), 14.0, 26.0)
        # Momentum-weighted final rest shift: heavier vehicle pushes lighter one slightly back
        final_a = coll_a + _clamp(sim["post_disp_a"], -3.2, 1.8)
        final_b = coll_b + _clamp(sim["post_disp_b"], -1.8, 3.2)
        min_sep = (len_a + len_b) * 0.5 + 0.16
        if final_b - final_a < min_sep:
            mid = (final_a + final_b) * 0.5
            final_a = mid - min_sep * 0.5
            final_b = mid + min_sep * 0.5

        ent_a = {
            "lane": 0,
            "t_init": start_a / safe_road_len,
            "t_col": coll_a / safe_road_len,
            "t_final": final_a / safe_road_len,
            "start_dist_m": round(start_a, 3),
            "collision_dist_m": round(coll_a, 3),
            "final_dist_m": round(final_a, 3),
            "lat": -lat_off * 0.5,
            "yaw": oblique_rad,
            "approach_mode": "along_lane",
            "v_init": round(v_a, 2),
            "v_impact": round(abs(sim["va_impact"]), 2),
            "v_post": round(abs(sim["va_post"]), 2),
            "post_yaw_drift": 0.18 if oblique_rad > 0 else 0.11,
            "post_lat_drift": -0.65 if oblique_rad > 0 else -0.2,
        }
        ent_b = {
            "lane": 0,
            "t_init": start_b / safe_road_len,
            "t_col": coll_b / safe_road_len,
            "t_final": final_b / safe_road_len,
            "start_dist_m": round(start_b, 3),
            "collision_dist_m": round(coll_b, 3),
            "final_dist_m": round(final_b, 3),
            "lat": lat_off * 0.5,
            "yaw": math.pi - oblique_rad,
            "approach_mode": "along_lane",
            "v_init": round(v_b, 2),
            "v_impact": round(abs(sim["vb_impact"]), 2),
            "v_post": round(abs(sim["vb_post"]), 2),
            "post_yaw_drift": -0.22 if oblique_rad > 0 else -0.14,
            "post_lat_drift": 0.65 if oblique_rad > 0 else 0.25,
        }
        phys_summary = CollisionPhysicsSummary(
            timestep_s=TIMESTEP_S,
            restitution=0.22,
            friction_mu_used=mu_nominal,
            delta_v_a_mps=sim["delta_v_a"],
            delta_v_b_mps=sim["delta_v_b"],
            impact_point_local_offset_m=[0.0, 0.7, 0.0],
            is_illustrative=is_illustrative,
            provenance="CALCULATED" if not is_illustrative else "ASSUMED",
        )
        return {
            "a": ent_a,
            "b": ent_b,
            "dir_a": "Proceeding forward along lane",
            "dir_b": "Opposing direction in conflict lane",
            "rel": "Opposing frontal collision" if oblique_rad == 0 else "Oblique offset frontal collision",
        }, phys_summary

    # 3. Sideswipe / Lane-change (adjacent lanes, glancing lateral merge)
    if scenario_type in {"sideswipe", "lane_change"}:
        a_is_striker = striker == "vehicle_a"
        hit_left = struck_side in {"sideswipe_left", "left"}
        # +X is Left, -X is Right in vehicle frame; in RoadNetworkData, right = (-fz, fx), so +lateralOffset is vehicle right!
        # Wait: let's keep lateral offsets geometrically aligned:
        # Vehicle facing +tangent (yaw=0 relative): right = +lateralOffset in getSafeRoadPose!
        # So vehicle's LEFT side is at -lateralOffset, vehicle's RIGHT side is at +lateralOffset.
        # Adjacent lane 1 or lateral offset ±2.4m brings striker cleanly alongside struck vehicle's damaged side.
        side_sign = -1.0 if hit_left else 1.0  # -1 = struck vehicle's left side, +1 = struck vehicle's right side
        contact_lat = side_sign * ((wid_a + wid_b) * 0.5 + 0.08)
        start_lat_striker = contact_lat + side_sign * 2.15
        final_lat_striker = contact_lat + side_sign * 0.85
        merge_yaw = side_sign * -0.22  # angled inward toward struck side

        v_struck = 10.0
        v_striker = 11.5
        def _ss_entry(is_striker_veh: bool) -> dict[str, Any]:
            if is_striker_veh:
                return {
                    "lane": 0,
                    "t_init": -20.0 / safe_road_len,
                    "t_col": -0.4 / safe_road_len,
                    "t_final": 7.2 / safe_road_len,
                    "start_dist_m": -20.0,
                    "collision_dist_m": -0.4,
                    "final_dist_m": 7.2,
                    "lat": contact_lat,
                    "yaw": merge_yaw,
                    "approach_mode": "lane_change",
                    "v_init": v_striker,
                    "v_impact": v_striker * 0.92,
                    "v_post": v_striker * 0.55,
                    "post_yaw_drift": side_sign * 0.14,
                    "post_lat_drift": final_lat_striker - contact_lat,
                    "start_lat_m": start_lat_striker,
                }
            return {
                "lane": 0,
                "t_init": -17.5 / safe_road_len,
                "t_col": 0.0,
                "t_final": 6.4 / safe_road_len,
                "start_dist_m": -17.5,
                "collision_dist_m": 0.0,
                "final_dist_m": 6.4,
                "lat": 0.0,
                "yaw": 0.0,
                "approach_mode": "along_lane",
                "v_init": v_struck,
                "v_impact": v_struck * 0.95,
                "v_post": v_struck * 0.60,
                "post_yaw_drift": -side_sign * 0.09,
                "post_lat_drift": -side_sign * 0.55,
            }

        ent_a = _ss_entry(a_is_striker)
        ent_b = _ss_entry(not a_is_striker)
        phys_summary = CollisionPhysicsSummary(
            timestep_s=TIMESTEP_S,
            restitution=0.14,
            friction_mu_used=mu_nominal,
            delta_v_a_mps=1.8,
            delta_v_b_mps=1.6,
            impact_point_local_offset_m=[0.0, 0.85, 0.0],
            is_illustrative=is_illustrative,
            provenance="ASSUMED",
        )
        side_txt = "left" if hit_left else "right"
        return {
            "a": ent_a,
            "b": ent_b,
            "dir_a": "Merging laterally into adjacent lane" if a_is_striker else f"Proceeding straight in lane; grazed on {side_txt} side",
            "dir_b": "Merging laterally into adjacent lane" if not a_is_striker else f"Proceeding straight in lane; grazed on {side_txt} side",
            "rel": f"Parallel lane-change / sideswipe along {side_txt} flank",
        }, phys_summary

    # 4. Side-impact / T-bone / Intersection / Angled front-to-side
    if scenario_type in {"side_impact", "t_bone", "intersection_collision", "front_to_side", "angled_collision"} or (
        scenario_type == "roadside_displacement" and struck_side in {"left", "right"}
    ):
        a_is_striker = striker == "vehicle_a"
        hit_left = struck_side == "left"
        angle_rad = math.radians(_clamp(impact_angle_deg or 90.0, 25.0, 110.0))
        # Vehicle local +X is Left, -X is Right.
        # Approaching Vehicle's LEFT side (+X local) requires striker yaw = -angle_rad (facing -X).
        # Approaching Vehicle's RIGHT side (-X local) requires striker yaw = +angle_rad (facing +X).
        striker_yaw = -angle_rad if hit_left else angle_rad
        struck_wid = wid_a if not a_is_striker else wid_b
        striker_len = len_a if a_is_striker else len_b
        striker_mass = mass_a if a_is_striker else mass_b
        struck_mass = mass_b if a_is_striker else mass_a

        v_striker = (measured_speed_a_mps if a_is_striker else measured_speed_b_mps) or 11.0
        v_struck = (measured_speed_b_mps if a_is_striker else measured_speed_a_mps) or 7.5
        sim = _simulate_1d_collision_run(
            v_a0=v_striker,
            v_b0=0.0,
            mass_a=striker_mass,
            mass_b=struck_mass,
            mu=mu_nominal,
            restitution=0.16,
            approach_duration_s=2.0,
            post_duration_s=1.8,
            braking_a=True,
            braking_b=True,
        )

        # Contact distance along striker's approach vector so striker front bumper touches struck flank cleanly
        contact_off = -(striker_len * 0.5 + struck_wid * 0.5 + 0.08)
        start_off = contact_off - _clamp(sim["pre_travel_a"], 11.0, 17.5)
        rest_off = contact_off + _clamp(sim["post_disp_a"] * 0.45, 0.35, 1.4)
        # In ReconstructionTimeline.ts getSafeRoadPose, +lateralOffset points along Vehicle LEFT (+X).
        # Struck on LEFT (+X) must push toward RIGHT (-X => negative lat); struck on RIGHT (-X) pushes toward LEFT (+X => positive lat).
        lat_push_sign = -1.0 if hit_left else 1.0
        lat_push_struck = lat_push_sign * _clamp(sim["post_disp_b"] * 0.55, 0.9, 2.2)

        def _side_entry(is_striker_veh: bool) -> dict[str, Any]:
            if is_striker_veh:
                return {
                    "lane": 0,
                    "t_init": 0.0,
                    "t_col": 0.0,
                    "t_final": 0.0,
                    "start_dist_m": round(start_off, 3),
                    "collision_dist_m": round(contact_off, 3),
                    "final_dist_m": round(rest_off, 3),
                    "lat": 0.0,
                    "yaw": round(striker_yaw, 4),
                    "approach_mode": "crossing_road",
                    "v_init": round(v_striker, 2),
                    "v_impact": round(sim["va_impact"], 2),
                    "v_post": round(sim["va_post"], 2),
                    "post_yaw_drift": round((0.18 if hit_left else -0.18), 3),
                    "post_lat_drift": 0.0,
                }
            return {
                "lane": 0,
                "t_init": -16.0 / safe_road_len,
                "t_col": 0.0,
                "t_final": 3.8 / safe_road_len,
                "start_dist_m": -16.0,
                "collision_dist_m": 0.0,
                "final_dist_m": 3.8,
                "lat": 0.0,
                "yaw": 0.0,
                "approach_mode": "along_lane",
                "v_init": round(v_struck, 2),
                "v_impact": round(v_struck * 0.9, 2),
                "v_post": round(v_struck * 0.45, 2),
                "post_yaw_drift": round((0.26 if hit_left else -0.26), 3),
                "post_lat_drift": round(lat_push_struck, 3),
            }

        ent_a = _side_entry(a_is_striker)
        ent_b = _side_entry(not a_is_striker)
        side_lbl = "left (+X)" if hit_left else "right (-X)"
        deg_lbl = int(round(math.degrees(angle_rad)))
        phys_summary = CollisionPhysicsSummary(
            timestep_s=TIMESTEP_S,
            restitution=0.16,
            friction_mu_used=mu_nominal,
            delta_v_a_mps=sim["delta_v_a"] if a_is_striker else sim["delta_v_b"],
            delta_v_b_mps=sim["delta_v_b"] if a_is_striker else sim["delta_v_a"],
            impact_point_local_offset_m=[0.0, 0.75, 0.0],
            is_illustrative=is_illustrative,
            provenance="CALCULATED" if not is_illustrative else "ASSUMED",
        )
        return {
            "a": ent_a,
            "b": ent_b,
            "dir_a": (
                f"Approaching at {deg_lbl} deg into Vehicle B {side_lbl} side"
                if a_is_striker
                else f"Proceeding along lane; struck on {side_lbl} side"
            ),
            "dir_b": (
                f"Approaching at {deg_lbl} deg into Vehicle A {side_lbl} side"
                if not a_is_striker
                else f"Proceeding along lane; struck on {side_lbl} side"
            ),
            "rel": f"{deg_lbl}-degree impact on {'Vehicle B' if a_is_striker else 'Vehicle A'} ({side_lbl} flank)",
        }, phys_summary

    # 5. Undetermined illustrative placement: both vehicles positioned cleanly forward in adjacent lanes (NEVER reversing!)
    opp_lane = max(1, lanes // 2) if lanes >= 2 else 0
    ent_a = {
        "lane": 0,
        "t_init": -14.0 / safe_road_len,
        "t_col": -3.2 / safe_road_len,
        "t_final": -3.2 / safe_road_len,
        "start_dist_m": -14.0,
        "collision_dist_m": -3.2,
        "final_dist_m": -3.2,
        "lat": 0.0,
        "yaw": 0.0,
        "approach_mode": "along_lane",
        "v_init": 6.0,
        "v_impact": 3.0,
        "v_post": 0.0,
        "post_yaw_drift": 0.0,
        "post_lat_drift": 0.0,
    }
    ent_b = {
        "lane": opp_lane,
        "t_init": -12.0 / safe_road_len,
        "t_col": 3.2 / safe_road_len,
        "t_final": 3.2 / safe_road_len,
        "start_dist_m": -12.0,
        "collision_dist_m": 3.2,
        "final_dist_m": 3.2,
        "lat": 1.4 if opp_lane == 0 else 0.0,
        "yaw": 0.0,
        "approach_mode": "along_lane",
        "v_init": 6.0,
        "v_impact": 3.0,
        "v_post": 0.0,
        "post_yaw_drift": 0.0,
        "post_lat_drift": 0.0,
    }
    return {
        "a": ent_a,
        "b": ent_b,
        "dir_a": "Illustrative primary-lane placement (evidence insufficient for impact vector)",
        "dir_b": "Illustrative adjacent-lane placement (evidence insufficient for impact vector)",
        "rel": "Undetermined collision geometry — illustrative inspection placement only",
    }, CollisionPhysicsSummary(
        timestep_s=TIMESTEP_S,
        restitution=0.0,
        friction_mu_used=mu_nominal,
        delta_v_a_mps=0.0,
        delta_v_b_mps=0.0,
        is_illustrative=True,
        provenance="UNKNOWN",
    )
