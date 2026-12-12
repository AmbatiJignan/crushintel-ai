import re
from typing import Any, Literal

from app.agents.state import AgentRun
from app.schemas.reconstruction import (
    AccidentDescriptionAnalysis,
    CrossImageFinding,
    DamageObservationRef,
    EvidenceSupportLevel,
    ReconstructionQualitySpec,
    ScenarioCategory,
    StructuredEvidenceObservation,
)
from app.schemas.vision import VisionObservation

_FRONT_ZONES = frozenset({"front_bumper", "left_front", "right_front"})
_REAR_ZONES = frozenset({"rear_bumper", "left_rear", "right_rear"})
_LEFT_ZONES = frozenset({"left_front", "left_door", "left_rear"})
_RIGHT_ZONES = frozenset({"right_front", "right_door", "right_rear"})
_SIDE_ZONES = frozenset({"left_door", "right_door"})

_SEVERITY_RANK = {
    "none": 0,
    "unclear": 1,
    "minor": 2,
    "moderate": 3,
    "severe": 4,
}


def _norm_severity(raw: str) -> Literal["MINOR", "MODERATE", "SEVERE", "NONE", "UNKNOWN"]:
    s = (raw or "").strip().lower()
    if s == "minor":
        return "MINOR"
    if s == "moderate":
        return "MODERATE"
    if s == "severe":
        return "SEVERE"
    if s == "none":
        return "NONE"
    return "UNKNOWN"


def _conf_to_class(conf: float | None, quality: str = "CLEAR") -> Literal["HIGH", "MEDIUM", "LOW", "UNCERTAIN", "UNKNOWN"]:
    if quality in {"BLURRY", "DARK_OR_LOW_LIGHT", "PARTIALLY_OBSTRUCTED", "UNUSABLE"}:
        return "UNCERTAIN" if (conf is None or conf < 0.75) else "MEDIUM"
    if conf is None:
        return "UNKNOWN"
    if conf >= 0.85:
        return "HIGH"
    if conf >= 0.60:
        return "MEDIUM"
    return "LOW"


def consolidate_vehicle_observations(
    case_id: str,
    vehicle_id: Literal["vehicle_a", "vehicle_b", "scene"],
    raw_observations: list[VisionObservation],
    photo_url_by_id: dict[str, str],
    fir_match_status: str | None,
) -> tuple[list[DamageObservationRef], list[StructuredEvidenceObservation], list[CrossImageFinding]]:
    """
    Merge multi-angle photos for one vehicle without double-counting identical zones,
    detect cross-image contradictions, and emit normalized StructuredEvidenceObservation records.
    """
    cross_findings: list[CrossImageFinding] = []
    if not raw_observations:
        return [], [], cross_findings

    # Check if one photo shows none_visible while another shows concrete damage
    has_none_visible = [o.image_id for o in raw_observations if o.damage_zone == "none_visible"]
    has_damaged = [o.image_id for o in raw_observations if o.damage_zone not in {"none_visible", "unclear"}]
    if has_none_visible and has_damaged:
        cross_findings.append(
            CrossImageFinding(
                finding_id=f"CROSS_VIEW_DIFF_{vehicle_id.upper()}",
                vehicle_id=vehicle_id,
                severity="INFO",
                summary=(
                    f"Multi-angle difference on {vehicle_id}: image(s) {', '.join(has_none_visible)} "
                    f"show undamaged angles while {', '.join(has_damaged)} show visible damage."
                ),
                image_ids=has_none_visible + has_damaged,
            )
        )

    # Check duplicate SHA-256 or conflicting identity cues across images
    for o in raw_observations:
        for lim in getattr(o, "evidence_limitations", []) or []:
            if "Duplicate image content" in lim:
                cross_findings.append(
                    CrossImageFinding(
                        finding_id=f"DUP_IMAGE_{o.image_id}",
                        vehicle_id=vehicle_id,
                        severity="CONFLICT",
                        summary=lim,
                        image_ids=[o.image_id],
                    )
                )
        obs_type = getattr(o, "observed_vehicle_type", "unknown")
        if obs_type in {"non_vehicle", "multiple_vehicles"}:
            cross_findings.append(
                CrossImageFinding(
                    finding_id=f"OBS_TYPE_WARN_{o.image_id}",
                    vehicle_id=vehicle_id,
                    severity="WARNING",
                    summary=f"Image {o.image_id} classified as '{obs_type}'; single-vehicle isolation may be limited.",
                    image_ids=[o.image_id],
                )
            )

    # Deduplicate DamageObservationRefs by zone while retaining all supporting image IDs
    zone_merged: dict[str, dict[str, Any]] = {}
    passthrough_refs: list[DamageObservationRef] = []

    for o in raw_observations:
        z = o.damage_zone
        if z in {"none_visible", "unclear"}:
            passthrough_refs.append(
                DamageObservationRef(
                    observation_id=f"OBS_{case_id}_{vehicle_id}_{o.image_id}",
                    image_id=o.image_id,
                    supporting_image_ids=[o.image_id],
                    evidence_url=photo_url_by_id.get(o.image_id),
                    damage_zone=z,
                    additional_zones=list(o.additional_zones),
                    severity=o.severity,
                    description=o.description,
                    vehicle_view=getattr(o, "vehicle_view", "unknown"),
                    observed_vehicle_type=getattr(o, "observed_vehicle_type", "unknown"),
                    observed_make_model=getattr(o, "observed_make_model", None),
                    observed_color=getattr(o, "observed_color", None),
                    image_quality=getattr(o, "image_quality", "CLEAR"),
                    damage_direction=getattr(o, "damage_direction", "unknown"),
                    damage_types=list(getattr(o, "damage_types", []) or []),
                    damaged_components=list(getattr(o, "damaged_components", []) or []),
                    visibility_limitations=list(getattr(o, "visibility_limitations", []) or []),
                    evidence_limitations=list(getattr(o, "evidence_limitations", []) or []),
                    has_glass_damage=bool(getattr(o, "has_glass_damage", False)),
                    has_light_damage=bool(getattr(o, "has_light_damage", False)),
                    paint_transfer_color=getattr(o, "paint_transfer_color", None),
                    attachments=[],
                    confidence=o.model_confidence,
                    provenance="AI_OBSERVED",
                    verification_status=o.verification_status,
                    fir_match_status=fir_match_status,
                )
            )
            continue

        existing = zone_merged.get(z)
        if existing is None:
            zone_merged[z] = {
                "primary": o,
                "supporting_ids": [o.image_id],
                "additional": list(o.additional_zones),
                "damage_types": list(getattr(o, "damage_types", []) or []),
                "components": list(getattr(o, "damaged_components", []) or []),
                "vis_limits": list(getattr(o, "visibility_limitations", []) or []),
                "ev_limits": list(getattr(o, "evidence_limitations", []) or []),
                "glass": bool(getattr(o, "has_glass_damage", False)),
                "light": bool(getattr(o, "has_light_damage", False)),
                "paint": getattr(o, "paint_transfer_color", None),
                "best_sev": o.severity,
                "best_conf": o.model_confidence,
            }
        else:
            if o.image_id not in existing["supporting_ids"]:
                existing["supporting_ids"].append(o.image_id)
            for az in o.additional_zones:
                if az != z and az not in existing["additional"]:
                    existing["additional"].append(az)
            for dt in getattr(o, "damage_types", []) or []:
                if dt not in existing["damage_types"]:
                    existing["damage_types"].append(dt)
            for dc in getattr(o, "damaged_components", []) or []:
                if dc not in existing["components"]:
                    existing["components"].append(dc)
            for lim in getattr(o, "visibility_limitations", []) or []:
                if lim not in existing["vis_limits"]:
                    existing["vis_limits"].append(lim)
            for lim in getattr(o, "evidence_limitations", []) or []:
                if lim not in existing["ev_limits"]:
                    existing["ev_limits"].append(lim)
            existing["glass"] = existing["glass"] or bool(getattr(o, "has_glass_damage", False))
            existing["light"] = existing["light"] or bool(getattr(o, "has_light_damage", False))
            if not existing["paint"]:
                existing["paint"] = getattr(o, "paint_transfer_color", None)
            if _SEVERITY_RANK.get(o.severity, 0) > _SEVERITY_RANK.get(existing["best_sev"], 0):
                existing["best_sev"] = o.severity
                existing["primary"] = o
            if (o.model_confidence or 0.0) > (existing["best_conf"] or 0.0):
                existing["best_conf"] = o.model_confidence

    consolidated_refs: list[DamageObservationRef] = []
    structured_records: list[StructuredEvidenceObservation] = []
    obs_counter = 1

    for z, bundle in zone_merged.items():
        prim: VisionObservation = bundle["primary"]
        obs_id = f"OBS_{case_id}_{vehicle_id}_{obs_counter:02d}"
        obs_counter += 1
        consolidated_refs.append(
            DamageObservationRef(
                observation_id=obs_id,
                image_id=prim.image_id,
                supporting_image_ids=list(bundle["supporting_ids"]),
                evidence_url=photo_url_by_id.get(prim.image_id),
                damage_zone=z,
                additional_zones=list(bundle["additional"]),
                severity=bundle["best_sev"],
                description=prim.description,
                vehicle_view=getattr(prim, "vehicle_view", "unknown"),
                observed_vehicle_type=getattr(prim, "observed_vehicle_type", "unknown"),
                observed_make_model=getattr(prim, "observed_make_model", None),
                observed_color=getattr(prim, "observed_color", None),
                image_quality=getattr(prim, "image_quality", "CLEAR"),
                damage_direction=getattr(prim, "damage_direction", "unknown"),
                damage_types=list(bundle["damage_types"]),
                damaged_components=list(bundle["components"]),
                visibility_limitations=list(bundle["vis_limits"]),
                evidence_limitations=list(bundle["ev_limits"]),
                has_glass_damage=bool(bundle["glass"]),
                has_light_damage=bool(bundle["light"]),
                paint_transfer_color=bundle["paint"],
                attachments=[],
                confidence=bundle["best_conf"],
                provenance="AI_OBSERVED",
                verification_status=prim.verification_status,
                fir_match_status=fir_match_status,
            )
        )

        # Emit per-component normalized evidence records (or one zone-level record)
        comp_items = getattr(prim, "component_damages", []) or []
        if comp_items:
            for c_item in comp_items:
                structured_records.append(
                    StructuredEvidenceObservation(
                        observation_id=f"{obs_id}_{c_item.component}",
                        case_id=case_id,
                        vehicle_id=vehicle_id,
                        source_image_id=prim.image_id,
                        supporting_image_ids=list(bundle["supporting_ids"]),
                        vehicle_component=c_item.component,
                        damage_region=c_item.region,
                        damage_type=c_item.damage_type,
                        damage_direction=c_item.damage_direction,
                        estimated_severity=_norm_severity(c_item.severity),
                        confidence_level=c_item.confidence_level,
                        provenance="AI_OBSERVED",
                        uncertainty=c_item.uncertainty_reason
                        or "; ".join(bundle["vis_limits"] + bundle["ev_limits"])
                        or "Visual observation only; internal structural depth is UNKNOWN.",
                        supporting_description=c_item.visible_description or prim.description,
                    )
                )
        else:
            structured_records.append(
                StructuredEvidenceObservation(
                    observation_id=obs_id,
                    case_id=case_id,
                    vehicle_id=vehicle_id,
                    source_image_id=prim.image_id,
                    supporting_image_ids=list(bundle["supporting_ids"]),
                    vehicle_component=", ".join(bundle["components"]) or z,
                    damage_region=z,
                    damage_type=", ".join(bundle["damage_types"]) or "visible_damage",
                    damage_direction=getattr(prim, "damage_direction", "unknown"),
                    estimated_severity=_norm_severity(bundle["best_sev"]),
                    confidence_level=_conf_to_class(
                        bundle["best_conf"], getattr(prim, "image_quality", "CLEAR")
                    ),
                    provenance="AI_OBSERVED",
                    uncertainty="; ".join(bundle["vis_limits"] + bundle["ev_limits"])
                    or "Visual observation only; physical crush depth and impact speed remain UNKNOWN.",
                    supporting_description=prim.description,
                )
            )

        if len(bundle["supporting_ids"]) > 1:
            cross_findings.append(
                CrossImageFinding(
                    finding_id=f"MULTI_PHOTO_CONSOLIDATED_{vehicle_id.upper()}_{z.upper()}",
                    vehicle_id=vehicle_id,
                    severity="INFO",
                    summary=(
                        f"Consolidated {len(bundle['supporting_ids'])} photographs showing '{z}' damage on "
                        f"{vehicle_id} into one non-duplicated observation ({', '.join(bundle['supporting_ids'])})."
                    ),
                    image_ids=list(bundle["supporting_ids"]),
                )
            )

    consolidated_refs.extend(passthrough_refs)
    for ref in passthrough_refs:
        structured_records.append(
            StructuredEvidenceObservation(
                observation_id=ref.observation_id or f"OBS_{case_id}_{vehicle_id}_{ref.image_id}",
                case_id=case_id,
                vehicle_id=vehicle_id,
                source_image_id=ref.image_id,
                supporting_image_ids=[ref.image_id],
                vehicle_component="exterior",
                damage_region=ref.damage_zone,
                damage_type="none_visible" if ref.damage_zone == "none_visible" else "unclear",
                damage_direction="unknown",
                estimated_severity=_norm_severity(ref.severity),
                confidence_level=_conf_to_class(ref.confidence, ref.image_quality),
                provenance="AI_OBSERVED",
                uncertainty="; ".join(ref.visibility_limitations + ref.evidence_limitations)
                or "No conclusive damage visible in this view.",
                supporting_description=ref.description,
            )
        )

    return consolidated_refs, structured_records, cross_findings


def _vehicle_aliases(model_key: str, slot_label: str) -> tuple[str, ...]:
    if model_key == "mercedes_gls_580":
        return ("mercedes", "gls", "benz", slot_label)
    return ("fortuner", "toyota", "legender", slot_label)


def parse_accident_description(case_input: dict[str, Any]) -> AccidentDescriptionAnalysis:
    """Extract deterministic scenario, striker/stationary role, side, and road cues from description & case metadata."""
    desc = str(case_input.get("accident_description") or "").strip()
    acc_type = str(case_input.get("accident_type") or "").strip().lower()
    loc_text = str(case_input.get("location_text") or "").strip()
    desc_low = desc.lower()
    # Ignore synthetic harness boilerplate so road/test names do not override photo evidence
    prose_desc = re.sub(r"\bautomated\s+test\s+for\s+[a-z0-9_]+", " ", desc_low)
    combined = f"{acc_type} {prose_desc}".lower()

    inferred: list[str] = []
    # Front-to-side phrases like "frontal impact involving the side-door" or "front-to-side"
    # must NOT be misclassified as opposing front-to-front ("head_on").
    has_front_to_side_phrase = any(
        p in combined
        for p in (
            "front-to-side",
            "front to side",
            "frontal impact involving the side",
            "frontal impact with the side",
            "side-door region",
            "side door region",
        )
    )
    patterns: list[tuple[str, tuple[str, ...]]] = [
        ("rear_end", ("rear-end", "rear end", "rear_end", "from behind", "hit behind", "struck rear", "rear bumper", "tailgat")),
        ("head_on", ("head-on", "head on", "head_on", "wrong way", "wrong side", "opposite direction", "opposing frontal", "front-to-front", "front to front")),
        ("intersection_collision", ("intersection", "4-way", "four-way", "crossroad", "crossing road", "crossing direction", "intersecting road", "junction", "red light", "traffic signal")),
        ("t_bone", ("t-bone", "t bone", "t_bone", "perpendicular", "broadside")),
        ("sideswipe", ("sideswipe", "side-swipe", "side swipe", "scraped along", "brushed", "grazed")),
        ("lane_change", ("lane change", "changing lane", "cut in", "cut off", "merging", "swerved into", "overtak")),
        ("side_impact", ("side-impact", "side impact", "side_impact", "front-to-side", "front to side", "struck the side", "hit the side", "door impact", "side-door", "side door")),
        ("angled_collision", ("angled", "oblique", "diagonal", "corner impact", "veered into")),
        ("stationary_impact", ("parked", "stationary", "stopped at", "standing vehicle", "waiting at")),
        ("roadside_displacement", ("barrier", "divider", "median", "curb", "footpath", "roadside", "off-road", "off road", "pole", "guardrail")),
    ]
    for cat, kws in patterns:
        search_txt = prose_desc if cat == "intersection_collision" and "automated test" in desc_low else combined
        if any(kw in search_txt for kw in kws):
            inferred.append(cat)
    if has_front_to_side_phrase and "side_impact" not in inferred:
        inferred.append("side_impact")

    model_a = str(case_input.get("vehicle_a_model") or "toyota_fortuner")
    model_b = str(case_input.get("vehicle_b_model") or "mercedes_gls_580")
    aliases_a = _vehicle_aliases(model_a, "vehicle a")
    aliases_b = _vehicle_aliases(model_b, "vehicle b")

    striker: Literal["vehicle_a", "vehicle_b", "unknown"] = "unknown"
    stationary: Literal["vehicle_a", "vehicle_b", "none", "unknown"] = "unknown"

    if desc:
        low_desc = desc.lower()
        # Pattern: "<X> ... (struck|hit|rammed|collided with|rear-ended) ... <Y>"
        verbs = r"(?:struck|hit|rammed|collided\s+(?:with|into)|rear[\s-]?ended|crashed\s+into|sideswiped)"
        a_pat = "|".join(re.escape(a) for a in aliases_a)
        b_pat = "|".join(re.escape(b) for b in aliases_b)
        if re.search(rf"\b(?:{a_pat})\b[^.?!]{{0,55}}\b{verbs}\b[^.?!]{{0,55}}\b(?:{b_pat})\b", low_desc):
            striker = "vehicle_a"
        elif re.search(rf"\b(?:{b_pat})\b[^.?!]{{0,55}}\b{verbs}\b[^.?!]{{0,55}}\b(?:{a_pat})\b", low_desc):
            striker = "vehicle_b"

        stat_words = r"(?:parked|stationary|stopped|standing|waiting)"
        if re.search(rf"\b(?:{a_pat})\b[^.?!]{{0,35}}\b{stat_words}\b|\b{stat_words}\b[^.?!]{{0,25}}\b(?:{a_pat})\b", low_desc):
            stationary = "vehicle_a"
        elif re.search(rf"\b(?:{b_pat})\b[^.?!]{{0,35}}\b{stat_words}\b|\b{stat_words}\b[^.?!]{{0,25}}\b(?:{b_pat})\b", low_desc):
            stationary = "vehicle_b"

    def _extract_zone_cues(text_chunk: str) -> list[str]:
        out: list[str] = []
        if any(k in text_chunk for k in ("front bumper", "front end", "hood", "bonnet", "headlight", "grille")):
            out.append("front")
        if any(k in text_chunk for k in ("rear bumper", "rear end", "tailgate", "from behind", "trunk", "boot")):
            out.append("rear")
        if "left" in text_chunk:
            out.append("left_side")
        if "right" in text_chunk:
            out.append("right_side")
        if "passenger side" in text_chunk:
            out.append("passenger_side")
        if "driver side" in text_chunk:
            out.append("driver_side")
        return out

    described_a: list[str] = []
    described_b: list[str] = []
    if desc:
        for sentence in re.split(r"[.;\n]+", desc.lower()):
            has_a = any(a in sentence for a in aliases_a)
            has_b = any(b in sentence for b in aliases_b)
            if has_a and not has_b:
                described_a.extend(_extract_zone_cues(sentence))
            elif has_b and not has_a:
                described_b.extend(_extract_zone_cues(sentence))

    road_cues: list[str] = []
    road_check = f"{desc} {loc_text}".lower()
    for cue in ("highway", "expressway", "intersection", "junction", "roundabout", "curve", "flyover", "underpass", "tunnel", "parking", "hill", "bridge"):
        if cue in road_check:
            road_cues.append(cue)

    return AccidentDescriptionAnalysis(
        raw_description=desc or None,
        inferred_scenarios=inferred,
        striker_vehicle=striker,
        stationary_vehicle=stationary,
        described_zones_a=sorted(set(described_a)),
        described_zones_b=sorted(set(described_b)),
        road_cues=road_cues,
        provenance="USER_PROVIDED" if desc else "UNKNOWN",
    )


def _all_zones_for(obs_list: list[DamageObservationRef]) -> set[str]:
    out: set[str] = set()
    for o in obs_list:
        if o.damage_zone not in {"none_visible", "unclear"}:
            out.add(o.damage_zone)
        for az in o.additional_zones:
            if az not in {"none_visible", "unclear"}:
                out.add(az)
    return out


def detect_evidence_conflicts(
    agent_run: AgentRun,
    obs_a: list[DamageObservationRef],
    obs_b: list[DamageObservationRef],
    desc_analysis: AccidentDescriptionAnalysis,
    cross_findings: list[CrossImageFinding],
) -> list[str]:
    """Identify conflicts across photos, accident description, FIR statements, and vehicle slots."""
    conflicts: list[str] = []

    for cf in cross_findings:
        if cf.severity == "CONFLICT" and cf.summary not in conflicts:
            conflicts.append(cf.summary)

    # Speed claim conflicts from forensic solver
    for f in agent_run.findings:
        if f.is_conflict:
            conflicts.append(f.summary)

    # FIR vs Vision damage mismatches
    for dm in agent_run.damage_matches:
        if dm.status == "COMPLETED" and dm.match == "MISMATCH":
            conflicts.append(
                f"FIR vs Photo MISMATCH on {dm.vehicle_label}: FIR stated '{dm.fir_zone}', photo observed '{dm.vision_zone}'."
            )

    zones_a = _all_zones_for(obs_a)
    zones_b = _all_zones_for(obs_b)
    has_a = bool(zones_a)
    has_b = bool(zones_b)

    # Vehicle identity check (Fortuner vs Mercedes hints)
    model_a = str((agent_run.case_input or {}).get("vehicle_a_model") or "toyota_fortuner")
    model_b = str((agent_run.case_input or {}).get("vehicle_b_model") or "mercedes_gls_580")
    for label, expected_model, obs_list in (("vehicle_a", model_a, obs_a), ("vehicle_b", model_b, obs_b)):
        for o in obs_list:
            mm = (o.observed_make_model or "").lower()
            if not mm:
                continue
            if expected_model == "toyota_fortuner" and ("mercedes" in mm or "gls" in mm):
                conflicts.append(
                    f"Slot identity warning ({label}): expected Toyota Fortuner, but photo {o.image_id} appears to show '{o.observed_make_model}'."
                )
            elif expected_model == "mercedes_gls_580" and ("fortuner" in mm or "toyota" in mm):
                conflicts.append(
                    f"Slot identity warning ({label}): expected Mercedes GLS 580, but photo {o.image_id} appears to show '{o.observed_make_model}'."
                )

    # Description scenario vs photo damage consistency
    if has_a and has_b and desc_analysis.inferred_scenarios:
        if "rear_end" in desc_analysis.inferred_scenarios:
            a_front = bool(zones_a & _FRONT_ZONES)
            a_rear = bool(zones_a & _REAR_ZONES)
            b_front = bool(zones_b & _FRONT_ZONES)
            b_rear = bool(zones_b & _REAR_ZONES)
            if a_front and b_front and not (a_rear or b_rear):
                conflicts.append(
                    "Description vs Photo conflict: description mentions rear-end collision, but uploaded photos show frontal damage on both vehicles."
                )
            elif desc_analysis.striker_vehicle == "vehicle_a" and a_rear and not a_front and b_front and not b_rear:
                conflicts.append(
                    "Role reversal conflict: description states Vehicle A struck Vehicle B, yet photos show rear damage on Vehicle A and front damage on Vehicle B."
                )
            elif desc_analysis.striker_vehicle == "vehicle_b" and b_rear and not b_front and a_front and not a_rear:
                conflicts.append(
                    "Role reversal conflict: description states Vehicle B struck Vehicle A, yet photos show rear damage on Vehicle B and front damage on Vehicle A."
                )
        if "head_on" in desc_analysis.inferred_scenarios:
            if (zones_a <= _REAR_ZONES) or (zones_b <= _REAR_ZONES):
                conflicts.append(
                    "Description vs Photo conflict: description states head-on collision, yet photo damage is strictly on a rear zone."
                )
        if (
            {"side_impact", "t_bone"} & set(desc_analysis.inferred_scenarios)
            or (desc_analysis.raw_description and "side door" in desc_analysis.raw_description.lower())
        ):
            if not ((zones_a & _SIDE_ZONES) or (zones_b & _SIDE_ZONES)) and (
                (zones_a & _REAR_ZONES and zones_b & _FRONT_ZONES)
                or (zones_b & _REAR_ZONES and zones_a & _FRONT_ZONES)
            ):
                conflicts.append(
                    "Description vs Photo conflict: description indicates a side/door impact, yet uploaded photos show strictly rear/front damage."
                )

    # Side mismatch against description
    if has_a and desc_analysis.described_zones_a:
        if "left_side" in desc_analysis.described_zones_a and (zones_a & _RIGHT_ZONES) and not (zones_a & _LEFT_ZONES):
            conflicts.append("Vehicle A side conflict: description mentions left side, but photo shows right-side damage.")
        if "right_side" in desc_analysis.described_zones_a and (zones_a & _LEFT_ZONES) and not (zones_a & _RIGHT_ZONES):
            conflicts.append("Vehicle A side conflict: description mentions right side, but photo shows left-side damage.")
    if has_b and desc_analysis.described_zones_b:
        if "left_side" in desc_analysis.described_zones_b and (zones_b & _RIGHT_ZONES) and not (zones_b & _LEFT_ZONES):
            conflicts.append("Vehicle B side conflict: description mentions left side, but photo shows right-side damage.")
        if "right_side" in desc_analysis.described_zones_b and (zones_b & _LEFT_ZONES) and not (zones_b & _RIGHT_ZONES):
            conflicts.append("Vehicle B side conflict: description mentions right side, but photo shows left-side damage.")

    return conflicts


def build_scenario_blueprints(
    case_input: dict[str, Any],
    obs_a: list[DamageObservationRef],
    obs_b: list[DamageObservationRef],
    desc_analysis: AccidentDescriptionAnalysis,
    conflicts: list[str],
) -> list[dict[str, Any]]:
    """
    Generate 1 to 3 evidence-ranked scenario blueprints without fabricating quotas.
    Every blueprint captures scenario_type, striker/struck roles, contact geometry,
    supporting/conflicting observations, assumptions, and unknown parameters.
    """
    zones_a = _all_zones_for(obs_a)
    zones_b = _all_zones_for(obs_b)
    acc_type = str(case_input.get("accident_type") or "").strip().lower()
    inferred = set(desc_analysis.inferred_scenarios)

    a_front = bool(zones_a & _FRONT_ZONES)
    a_rear = bool(zones_a & _REAR_ZONES)
    a_side = bool(zones_a & _SIDE_ZONES)
    a_left = bool(zones_a & _LEFT_ZONES)
    a_right = bool(zones_a & _RIGHT_ZONES)

    b_front = bool(zones_b & _FRONT_ZONES)
    b_rear = bool(zones_b & _REAR_ZONES)
    b_side = bool(zones_b & _SIDE_ZONES)
    b_left = bool(zones_b & _LEFT_ZONES)
    b_right = bool(zones_b & _RIGHT_ZONES)

    refs_a = [o.image_id for o in obs_a]
    refs_b = [o.image_id for o in obs_b]
    all_refs = refs_a + refs_b

    has_clear_a = bool(zones_a)
    has_clear_b = bool(zones_b)
    candidates: list[dict[str, Any]] = []

    def _add(
        scenario_type: ScenarioCategory,
        title: str,
        summary: str,
        striker: Literal["vehicle_a", "vehicle_b", "both", "unknown"],
        struck_side: Literal["rear", "front", "left", "right", "sideswipe_left", "sideswipe_right", "unknown"],
        support_obs: list[str],
        conflict_obs: list[str],
        assumptions: list[str],
        unknowns: list[str],
        angle_deg: float | None = None,
        stationary: Literal["vehicle_a", "vehicle_b", "none"] = "none",
        roadside_disp: bool = False,
    ) -> None:
        idx = len(candidates)
        sid = f"SCENARIO_{chr(ord('A') + idx)}"
        candidates.append(
            {
                "scenario_id": sid,
                "scenario_type": scenario_type,
                "title": title,
                "summary": summary,
                "support_rank": idx + 1,
                "support_level": (
                    "LIMITED"
                    if scenario_type == "undetermined_illustrative"
                    else "PRIMARY"
                    if idx == 0
                    else "ALTERNATIVE"
                ),
                "striker": striker,
                "struck_side": struck_side,
                "stationary": stationary,
                "roadside_displacement": roadside_disp,
                "impact_angle_deg": angle_deg,
                "supporting_observations": support_obs,
                "conflicting_observations": conflict_obs,
                "assumptions": assumptions,
                "unknown_parameters": unknowns,
                "evidence_references": all_refs,
            }
        )

    roadside_cue = "roadside_displacement" in inferred
    stationary_a = desc_analysis.stationary_vehicle == "vehicle_a" or (
        "stationary_impact" in inferred and a_rear and not a_front
    )
    stationary_b = desc_analysis.stationary_vehicle == "vehicle_b" or (
        "stationary_impact" in inferred and b_rear and not b_front
    )

    # Case 1: Insufficient visual evidence and no clear scenario cues
    if not has_clear_a and not has_clear_b and not inferred and acc_type in {"", "vehicle_collision"}:
        _add(
            "undetermined_illustrative",
            "Limited Evidence — Undetermined Collision Geometry",
            "Uploaded photos and description do not identify clear impact zones on either vehicle. Showing an honest side-by-side static/low-speed placement without inventing impact mechanics.",
            "unknown",
            "unknown",
            ["Insufficient visual damage localization across uploaded evidence."],
            conflicts,
            ["Vehicles placed in separate lanes at illustrative spacing for visual inspection only."],
            ["Exact impact angle", "Pre-impact vehicle trajectories", "Approach speeds", "Damaged contact points"],
            angle_deg=None,
        )
        return candidates

    primary_a = obs_a[0].damage_zone if obs_a else None
    primary_b = obs_b[0].damage_zone if obs_b else None
    a_side_primary = primary_a in _SIDE_ZONES
    b_side_primary = primary_b in _SIDE_ZONES
    a_front_primary = primary_a in _FRONT_ZONES
    b_front_primary = primary_b in _FRONT_ZONES
    a_rear_primary = primary_a in _REAR_ZONES
    b_rear_primary = primary_b in _REAR_ZONES
    both_primary_front = a_front_primary and b_front_primary
    explicit_side_or_inter = bool(
        inferred & {"side_impact", "front_to_side", "t_bone", "intersection_collision", "sideswipe", "lane_change"}
    ) or "side" in acc_type or "intersection" in acc_type
    has_mixed_front_and_side = (a_side and b_front) or (b_side and a_front) or a_side_primary or b_side_primary

    # Case 2: Rear-end / stationary rear impact evidence (do NOT hijack primary side-door or explicit side/intersection cases)
    is_primary_rear_front = (a_rear_primary and b_front_primary) or (a_front_primary and b_rear_primary)
    is_secondary_rear_front = ((a_rear and b_front) or (a_front and b_rear)) and not explicit_side_or_inter and not (a_side_primary or b_side_primary)
    is_desc_rear_end = "rear_end" in inferred and not both_primary_front and not explicit_side_or_inter
    if is_primary_rear_front or is_secondary_rear_front or is_desc_rear_end:
        if (a_rear_primary and b_front_primary) or (a_rear and b_front and not a_front_primary):
            striker_role: Literal["vehicle_a", "vehicle_b"] = "vehicle_b"
            lead_name, trail_name = "Vehicle A", "Vehicle B"
            sup = [
                f"Vehicle A photo(s) show rear damage ({', '.join(sorted(zones_a))}).",
                f"Vehicle B photo(s) show front damage ({', '.join(sorted(zones_b))}).",
            ]
        elif (a_front_primary and b_rear_primary) or (a_front and b_rear and not a_rear_primary):
            striker_role = "vehicle_a"
            lead_name, trail_name = "Vehicle B", "Vehicle A"
            sup = [
                f"Vehicle A photo(s) show front damage ({', '.join(sorted(zones_a))}).",
                f"Vehicle B photo(s) show rear damage ({', '.join(sorted(zones_b))}).",
            ]
        else:
            striker_role = "vehicle_a" if desc_analysis.striker_vehicle == "vehicle_a" else "vehicle_b"
            lead_name = "Vehicle B" if striker_role == "vehicle_a" else "Vehicle A"
            trail_name = "Vehicle A" if striker_role == "vehicle_a" else "Vehicle B"
            sup = ["Accident description indicates a rear-end collision along the same carriageway."]

        if desc_analysis.raw_description and "rear_end" in inferred:
            sup.append("Accident description supports same-lane trailing impact.")

        is_stat = "stationary_impact" in inferred or stationary_a or stationary_b
        stat_target: Literal["vehicle_a", "vehicle_b", "none"] = (
            "vehicle_a" if (striker_role == "vehicle_b" and is_stat)
            else "vehicle_b" if (striker_role == "vehicle_a" and is_stat)
            else "none"
        )
        cat_primary: ScenarioCategory = (
            "roadside_displacement" if roadside_cue
            else "stationary_impact" if stat_target != "none"
            else "rear_end"
        )
        _add(
            cat_primary,
            f"Same-Lane Rear Impact ({trail_name} Front -> {lead_name} Rear)",
            f"{trail_name} approaches from behind in the same carriageway lane and impacts the rear of {lead_name}.",
            striker_role,
            "rear",
            sup,
            conflicts,
            [
                "Both vehicles aligned to the active road lane.",
                "Approach and separation speeds are ASSUMED unless skid marks or telemetry are supplied.",
            ],
            ["Exact impact velocity", "Brake application timing", "Occupant/cargo mass"],
            angle_deg=0.0 if has_clear_a and has_clear_b else None,
            stationary=stat_target,
            roadside_disp=roadside_cue,
        )

        # If lead vehicle speed is unverified and stationary_impact wasn't already primary, offer stationary lead alternative
        if stat_target == "none" and has_clear_a and has_clear_b:
            alt_stat: Literal["vehicle_a", "vehicle_b"] = "vehicle_a" if striker_role == "vehicle_b" else "vehicle_b"
            _add(
                "stationary_impact",
                f"Alternative: Stopped/Stationary {lead_name} Struck From Rear",
                f"{lead_name} is stopped/waiting in lane when {trail_name} collides with its rear.",
                striker_role,
                "rear",
                sup + [f"No speed telemetry proves whether {lead_name} was moving or stationary at impact."],
                conflicts,
                [f"{lead_name} modeled stationary at t=0..impact; {trail_name} approaches from rear."],
                [f"{lead_name} pre-impact velocity"],
                angle_deg=0.0,
                stationary=alt_stat,
            )
        return candidates[:3]

    # Case 3: Head-on / Frontal collision evidence (STRICTLY excluded when side-door / front-to-side / intersection cues exist)
    if (
        (
            "head_on" in inferred
            or "head" in acc_type
            or both_primary_front
            or (a_front and b_front and not a_side and not b_side)
        )
        and not has_mixed_front_and_side
        and not explicit_side_or_inter
    ):
        sup = []
        if a_front:
            sup.append(f"Vehicle A photo(s) show frontal damage ({', '.join(sorted(zones_a))}).")
        if b_front:
            sup.append(f"Vehicle B photo(s) show frontal damage ({', '.join(sorted(zones_b))}).")
        if "head_on" in inferred:
            sup.append("Accident description supports an opposing frontal collision.")
        _add(
            "head_on",
            "Opposing Front-to-Front Collision",
            "Both vehicles travel in opposing directions within the conflict zone and collide front-to-front.",
            "both",
            "front",
            sup or ["Front-to-front scenario selected from case description."],
            conflicts,
            ["Vehicles aligned on opposing approach vectors along the road carriageway."],
            ["Exact pre-impact speeds of both vehicles", "Lateral overlap offset at contact"],
            angle_deg=180.0,
            roadside_disp=roadside_cue,
        )
        # If front corner overlap (left_front / right_front) exists, angled head-on offset is also plausible
        if (zones_a & {"left_front", "right_front"}) or (zones_b & {"left_front", "right_front"}):
            _add(
                "angled_collision",
                "Alternative: Oblique Offset Frontal Impact",
                "Vehicles meet at an oblique corner-to-corner offset angle during swerving or lane encroachment.",
                "both",
                "front",
                sup + ["Corner fender/bumper damage is consistent with partial-overlap oblique impact."],
                conflicts,
                ["Partial lateral offset and 25-degree oblique convergence angle assumed."],
                ["Exact steering evasive angle prior to impact"],
                angle_deg=155.0,
            )
        return candidates[:3]

    # Case 4: Sideswipe / Lane-change (explicit parallel-swipe/merge cue or dual side damage with sideswipe option)
    has_sideswipe_cue = (
        "sideswipe" in inferred
        or "lane_change" in inferred
        or "sideswipe" in acc_type
        or "lane_change" in acc_type
    )
    if (
        (a_side and b_side)
        or "sideswipe" in inferred
        or "lane_change" in inferred
    ):
        striker_side: Literal["vehicle_a", "vehicle_b"] = (
            "vehicle_a" if desc_analysis.striker_vehicle == "vehicle_a"
            else "vehicle_b" if desc_analysis.striker_vehicle == "vehicle_b"
            else "vehicle_b"
        )
        struck_is_a = striker_side == "vehicle_b"
        target_left = a_left if struck_is_a else b_left
        target_right = a_right if struck_is_a else b_right
        side_choice: Literal["sideswipe_left", "sideswipe_right"] = (
            "sideswipe_right" if (target_right and not target_left) else "sideswipe_left"
        )
        sup = []
        if zones_a:
            sup.append(f"Vehicle A shows {', '.join(sorted(zones_a))} damage.")
        if zones_b:
            sup.append(f"Vehicle B shows {', '.join(sorted(zones_b))} damage.")
        if has_sideswipe_cue:
            sup.append("Accident description describes lateral lane-change / sideswipe contact.")

        if has_sideswipe_cue:
            cat: ScenarioCategory = "lane_change" if "lane_change" in inferred else "sideswipe"
            _add(
                cat,
                "Parallel Lane-Change / Sideswipe Collision",
                "Vehicles travel in adjacent lanes with lateral encroachment causing glancing contact along the side panels.",
                striker_side,
                side_choice,
                sup,
                conflicts,
                ["Parallel lane alignment with shallow 12-degree lateral merge vector."],
                ["Exact lane-change steering rate", "Relative longitudinal speed difference"],
                angle_deg=14.0,
                roadside_disp=roadside_cue,
            )
            if not ("sideswipe" in inferred and "lane_change" not in inferred):
                _add(
                    "angled_collision",
                    "Alternative: Shallow Angled Corner-to-Side Impact",
                    "Merging vehicle strikes the adjacent vehicle's side quarter at a moderate ~35-degree angle.",
                    striker_side,
                    "left" if side_choice == "sideswipe_left" else "right",
                    sup,
                    conflicts,
                    ["35-degree angled approach between adjacent carriageway lanes."],
                    ["Exact approach angle"],
                    angle_deg=35.0,
                )
        else:
            # Dual side damage without parallel swipe cue -> side_impact primary + sideswipe alternative
            perp_side: Literal["left", "right"] = "left" if side_choice == "sideswipe_left" else "right"
            _add(
                "side_impact",
                "Lateral Side-Impact Collision (Multi-Side Evidence)",
                "Both vehicles present side-panel damage without explicit sideswipe motion telemetry; lateral side impact modeled with perpendicular/oblique alternative.",
                striker_side,
                perp_side,
                sup,
                conflicts,
                ["Lateral crossing/encroachment trajectory assumed because no skid or dashcam angle is supplied."],
                ["Relative heading angle between vehicles", "Whether contact was perpendicular or glancing"],
                angle_deg=90.0,
                roadside_disp=roadside_cue,
            )
            _add(
                "sideswipe",
                "Alternative: Parallel Adjacent-Lane Sideswipe",
                "Both vehicles travel along parallel lanes with glancing side-to-side contact.",
                striker_side,
                side_choice,
                sup,
                conflicts,
                ["Adjacent-lane parallel travel at ~14 deg merge angle assumed."],
                ["Relative longitudinal speeds", "Steering drift rate"],
                angle_deg=14.0,
            )
        return candidates[:3]

    # Case 5: Side-impact / Front-to-side / Rear-to-side / T-bone / Intersection / Angled collision
    if a_side or b_side or "side_impact" in inferred or "front_to_side" in inferred or "t_bone" in inferred or "intersection_collision" in inferred or "angled_collision" in inferred or "side" in acc_type or "intersection" in acc_type:
        # Determine struck vehicle from primary side-door damage, remaining side evidence, or striker cue
        if a_side and not b_side:
            striker_s: Literal["vehicle_a", "vehicle_b"] = "vehicle_b"
        elif b_side and not a_side:
            striker_s = "vehicle_a"
        elif a_side_primary and not b_side_primary:
            striker_s = "vehicle_b"
        elif b_side_primary and not a_side_primary:
            striker_s = "vehicle_a"
        else:
            striker_s = "vehicle_b" if desc_analysis.striker_vehicle != "vehicle_a" else "vehicle_a"

        struck_obs_zones = zones_a if striker_s == "vehicle_b" else zones_b
        struck_primary = primary_a if striker_s == "vehicle_b" else primary_b
        struck_left_flag = bool(struck_obs_zones & _LEFT_ZONES)
        struck_right_flag = bool(struck_obs_zones & _RIGHT_ZONES)
        if struck_primary == "left_door":
            hit_left = True
        elif struck_primary == "right_door":
            hit_left = False
        elif struck_left_flag and not struck_right_flag:
            hit_left = True
        elif struck_right_flag and not struck_left_flag:
            hit_left = False
        else:
            hit_left = (a_left if striker_s == "vehicle_b" else b_left) or not (
                a_right if striker_s == "vehicle_b" else b_right
            )

        struck_side_lbl: Literal["left", "right"] = "left" if hit_left else "right"
        sup = []
        if zones_a:
            sup.append(f"Vehicle A photo(s) show {', '.join(sorted(zones_a))} damage.")
        if zones_b:
            sup.append(f"Vehicle B photo(s) show {', '.join(sorted(zones_b))} damage.")
        if desc_analysis.inferred_scenarios:
            sup.append(f"Description indicates {', '.join(desc_analysis.inferred_scenarios)}.")

        is_intersection = "intersection_collision" in inferred
        is_explicit_side = "side" in acc_type
        primary_cat: ScenarioCategory = (
            "t_bone" if "t_bone" in inferred
            else "angled_collision" if ("angled_collision" in inferred and not is_explicit_side)
            else "intersection_collision" if (is_intersection and not is_explicit_side)
            else "side_impact"
        )
        primary_angle = 45.0 if primary_cat == "angled_collision" else 90.0
        striker_name = "Vehicle B" if striker_s == "vehicle_b" else "Vehicle A"
        struck_name = "Vehicle A" if striker_s == "vehicle_b" else "Vehicle B"
        striker_zones = zones_b if striker_s == "vehicle_b" else zones_a
        is_rear_to_side = bool(striker_zones & _REAR_ZONES) and not bool(striker_zones & _FRONT_ZONES)
        impact_mode_txt = "rear-to-side" if is_rear_to_side else "front-to-side"

        _add(
            primary_cat,
            f"{'Four-Way Intersection ' if is_intersection else ''}{'Rear-to-Side' if is_rear_to_side else 'Front-to-Side'} Collision ({struck_side_lbl.title()} Side)",
            f"{striker_name} approaches from a crossing direction and makes {impact_mode_txt} contact with the {struck_side_lbl} side of {struck_name} at ~{int(primary_angle)} deg.",
            striker_s,
            struck_side_lbl,
            sup,
            conflicts,
            [
                f"Crossing approach trajectory aligned at {int(primary_angle)} deg relative to {struck_name}.",
                "Specific crossing arm, signal state, and entry speeds remain ASSUMED unless survey/telemetry are supplied.",
            ],
            ["Exact intersection entry speed", "Traffic signal state", "Exact collision angle"],
            angle_deg=primary_angle,
            roadside_disp=roadside_cue,
        )

        alt_cat: ScenarioCategory = "angled_collision" if primary_cat != "angled_collision" else "front_to_side"
        alt_angle = 45.0 if alt_cat == "angled_collision" else 75.0
        _add(
            alt_cat,
            f"Alternative: {int(alt_angle)}-Degree Oblique Front-to-Side Impact",
            "Alternative crossing-entry angle consistent with visible side-door and front-end damage without scene survey coordinates.",
            striker_s,
            struck_side_lbl,
            sup,
            conflicts,
            [f"Alternative {int(alt_angle)}-degree contact orientation assumed."],
            ["Exact pre-impact yaw angle"],
            angle_deg=alt_angle,
        )
        return candidates[:3]

    # Case 6: Single-vehicle photo or partial cues -> honest single primary + limited notice
    sup_single = []
    if zones_a:
        sup_single.append(f"Vehicle A photo(s) show {', '.join(sorted(zones_a))} damage.")
    if zones_b:
        sup_single.append(f"Vehicle B photo(s) show {', '.join(sorted(zones_b))} damage.")
    if desc_analysis.raw_description:
        sup_single.append(f"Case description: {desc_analysis.raw_description}")

    if a_rear or b_rear:
        striker_guess: Literal["vehicle_a", "vehicle_b"] = "vehicle_b" if a_rear else "vehicle_a"
        _add(
            "rear_end",
            "Illustrative Rear-End Arrangement (Partial Photo Coverage)",
            "Inferred from single-vehicle rear damage; opposing vehicle damage photos were not provided.",
            striker_guess,
            "rear",
            sup_single,
            conflicts,
            ["Opposing vehicle placement is illustrative because its damage photos are missing."],
            ["Damaged region of the unphotographed vehicle", "Exact speeds"],
            angle_deg=0.0,
        )
    elif a_front or b_front:
        _add(
            "angled_collision",
            "Illustrative Angled Frontal Arrangement (Partial Photo Coverage)",
            "Inferred from observed frontal damage on one vehicle without complete opposing-vehicle photo evidence.",
            "vehicle_a" if a_front else "vehicle_b",
            "front",
            sup_single,
            conflicts,
            ["Opposing vehicle trajectory is illustrative due to incomplete photo coverage."],
            ["Opposing vehicle orientation and damage zone", "Exact speeds"],
            angle_deg=150.0,
        )
    else:
        _add(
            "undetermined_illustrative",
            "Limited Evidence — Illustrative Placement Only",
            "Available evidence cannot confirm a specific collision trajectory.",
            "unknown",
            "unknown",
            sup_single or ["No directional impact cues available."],
            conflicts,
            ["Illustrative parallel placement only."],
            ["Impact type", "Vehicle directions", "Pre-impact speeds"],
            angle_deg=None,
        )
    return candidates[:3]


def evaluate_reconstruction_quality(
    agent_run: AgentRun,
    obs_a: list[DamageObservationRef],
    obs_b: list[DamageObservationRef],
    desc_analysis: AccidentDescriptionAnalysis,
    cross_findings: list[CrossImageFinding],
    conflicts: list[str],
    has_physics: bool,
) -> ReconstructionQualitySpec:
    """Assess evidence support honestly using documented, non-fabricated criteria."""
    all_obs = obs_a + obs_b
    zones_a = _all_zones_for(obs_a)
    zones_b = _all_zones_for(obs_b)

    blurry_or_poor = [
        o.image_id
        for o in all_obs
        if o.image_quality in {"BLURRY", "DARK_OR_LOW_LIGHT", "PARTIALLY_OBSTRUCTED", "TOO_CLOSE_CROP", "UNUSABLE"}
    ]
    if not all_obs:
        img_summary = "No vehicle photographs analyzed."
    elif blurry_or_poor:
        img_summary = f"{len(all_obs)} photo(s) analyzed; quality limitations noted on {', '.join(blurry_or_poor)}."
    else:
        img_summary = f"{len(all_obs)} clear photo(s) analyzed."

    id_warnings = [c for c in conflicts if "Slot identity warning" in c]
    if not all_obs:
        veh_id_status = "UNVERIFIED (no photos)"
    elif id_warnings:
        veh_id_status = "CONFLICT_DETECTED (photo vehicle may not match slot)"
    else:
        veh_id_status = "CONSISTENT_WITH_CASE_SLOTS"

    cross_summary = (
        f"{len(cross_findings)} cross-image note(s) recorded."
        if cross_findings
        else "No cross-image contradictions detected."
    )
    desc_conflicts = [c for c in conflicts if "Description vs Photo" in c or "Role reversal" in c or "side conflict" in c]
    if not desc_analysis.raw_description:
        desc_summary = "No narrative description provided."
    elif desc_conflicts:
        desc_summary = f"CONFLICT ({len(desc_conflicts)} discrepancy between description and photos)."
    else:
        desc_summary = "Consistent with observed photo damage zones."

    meas_summary = (
        "Skid mark length and owner verified for pre-braking speed bounds."
        if has_physics
        else "No field skid/telemetry measurements; speeds remain UNKNOWN (illustrative motion only)."
    )

    supported_findings: list[str] = []
    uncertain_findings: list[str] = []
    missing_info: list[str] = []
    limitations: list[str] = [
        "Photographs alone cannot prove exact impact speeds, delta-V, or structural crush energy.",
    ]

    if zones_a:
        supported_findings.append(f"Vehicle A visible damage localized to: {', '.join(sorted(zones_a))}.")
    else:
        missing_info.append("Clear damage photograph(s) for Vehicle A.")
    if zones_b:
        supported_findings.append(f"Vehicle B visible damage localized to: {', '.join(sorted(zones_b))}.")
    else:
        missing_info.append("Clear damage photograph(s) for Vehicle B.")
    if has_physics and agent_run.physics and agent_run.physics.speed_range_kmh:
        sr = agent_run.physics.speed_range_kmh
        supported_findings.append(
            f"Calculated skid-start speed range ({agent_run.physics.vehicle_attributed}): {sr.low}-{sr.high} km/h."
        )
    else:
        missing_info.append("Measured skid mark length and attributed vehicle.")

    for o in all_obs:
        if o.damage_zone == "unclear":
            uncertain_findings.append(f"Image {o.image_id} ({o.damage_zone}): damage zone unclear.")
        for lim in o.visibility_limitations + o.evidence_limitations:
            if lim not in uncertain_findings:
                uncertain_findings.append(f"{o.image_id}: {lim}")

    if not agent_run.facts or not agent_run.facts.statements:
        missing_info.append("Signed FIR / party statements.")

    if not zones_a and not zones_b and not desc_analysis.inferred_scenarios:
        support_level: EvidenceSupportLevel = "INSUFFICIENT EVIDENCE"
    elif zones_a and zones_b and not conflicts and not blurry_or_poor and (has_physics or bool(agent_run.facts and agent_run.facts.statements)):
        support_level = "HIGH EVIDENCE SUPPORT"
    elif (zones_a or zones_b) and (conflicts or blurry_or_poor or not (zones_a and zones_b)):
        support_level = "LIMITED EVIDENCE SUPPORT"
    elif zones_a and zones_b:
        support_level = "MODERATE EVIDENCE SUPPORT"
    else:
        support_level = "LIMITED EVIDENCE SUPPORT"

    return ReconstructionQualitySpec(
        support_level=support_level,
        image_quality_summary=img_summary,
        vehicle_identification_status=veh_id_status,
        cross_image_consistency=cross_summary,
        description_consistency=desc_summary,
        measurement_availability=meas_summary,
        evidence_supported_findings=supported_findings,
        uncertain_findings=uncertain_findings,
        missing_information=missing_info,
        conflicts=conflicts,
        limitations=limitations,
    )
