from pathlib import Path
from typing import Any

from app.agents.state import (
    AgentState,
    DamageMatchRecord,
    DraftedRequest,
    EvidenceGap,
    Finding,
    ToolResult,
)
from app.config import BACKEND_DIR
from app.schemas.vision import DamageMatch, VehicleLabel
from app.services import (
    document_service,
    forensic_solver,
    risk_engine,
    routing_engine,
    vision_service,
)
from app.services.risk_engine import IndicatorInput

VEHICLE_TO_PARTY: dict[str, str] = {
    "vehicle_a": "DRIVER_A",
    "vehicle_b": "DRIVER_B",
}

DEFAULT_SCORED_PARTIES: tuple[str, ...] = ("DRIVER_A", "DRIVER_B")


def resolve_case_file_path(raw_path: str | Path) -> Path:
    """Resolve a relative or cross-drive case/evidence path against cwd or BACKEND_DIR."""
    candidate = Path(raw_path)
    if candidate.exists():
        return candidate
    if candidate.is_absolute():
        parts_lower = [part.lower() for part in candidate.parts]
        for anchor in ("originals", "data", "derived"):
            if anchor in parts_lower:
                idx = parts_lower.index(anchor)
                rel_from_anchor = Path(*candidate.parts[idx:])
                remapped = BACKEND_DIR / rel_from_anchor
                if remapped.exists():
                    return remapped
        return candidate
    return BACKEND_DIR / candidate


def normalize_owner_to_party(owner: str | None) -> str | None:
    """Map vehicle/party identifiers (e.g. VEHICLE_A / vehicle_a) to DRIVER_A or DRIVER_B."""
    if not owner:
        return None
    cleaned = owner.strip().upper()
    if cleaned in {"VEHICLE_A", "DRIVER_A"}:
        return "DRIVER_A"
    if cleaned in {"VEHICLE_B", "DRIVER_B"}:
        return "DRIVER_B"
    return cleaned


def _read_document_file(raw_path: str) -> tuple[str, list[str]]:
    resolved = resolve_case_file_path(raw_path)
    if not resolved.is_file():
        return "", [f"Document file not found: {raw_path}"]
    if resolved.suffix.lower() == ".pdf":
        return document_service.extract_text_from_pdf(resolved)
    try:
        return resolved.read_text(encoding="utf-8"), []
    except UnicodeDecodeError:
        return "", [f"Document '{resolved.name}' could not be decoded as UTF-8 text."]


def run_extraction(state: AgentState) -> ToolResult:
    """Run document_service.extract_facts on FIR text, uploaded PDF/TXT documents, or case description."""
    evidence = state.case_input.get("evidence") or {}
    fir_text = evidence.get("fir_text")
    fir_file = evidence.get("fir_text_file")
    doc_files = evidence.get("document_files") or []
    notes: list[str] = []

    text_blocks: list[str] = []
    if fir_text and str(fir_text).strip():
        text_blocks.append(str(fir_text).strip())

    if fir_file:
        txt, doc_notes = _read_document_file(str(fir_file))
        notes.extend(doc_notes)
        if txt.strip():
            text_blocks.append(txt.strip())

    for doc_entry in doc_files:
        doc_path = doc_entry.get("file") if isinstance(doc_entry, dict) else doc_entry
        if not doc_path:
            continue
        txt, doc_notes = _read_document_file(str(doc_path))
        notes.extend(doc_notes)
        if txt.strip():
            text_blocks.append(txt.strip())

    # If no FIR document text was extracted, fall back to user-supplied accident description
    combined_text = "\n\n".join(text_blocks).strip()
    if not combined_text:
        accident_desc = str(state.case_input.get("accident_description") or "").strip()
        if accident_desc:
            combined_text = f"User-Provided Accident Description:\n{accident_desc}"

    if not combined_text:
        return ToolResult(
            ok=False,
            data={},
            status_label="FAILED",
            error="; ".join(notes) or "FIR text is missing or empty.",
        )

    result = document_service.extract_facts(combined_text, state.case_id)
    if notes:
        result = result.model_copy(
            update={"ambiguity_notes": list(result.ambiguity_notes) + notes}
        )
    if result.extraction_status != "COMPLETED":
        return ToolResult(
            ok=False,
            data={"facts": result.model_dump()},
            status_label="FAILED",
            error="; ".join(result.ambiguity_notes) or "FIR extraction failed.",
        )

    return ToolResult(
        ok=True,
        data={"facts": result.model_dump()},
        status_label="COMPLETED",
    )


def run_vision(state: AgentState) -> ToolResult:
    """Run vision_service.analyze_image on each uploaded case photo."""
    evidence = state.case_input.get("evidence") or {}
    photos = evidence.get("photos") or []
    if not photos:
        return ToolResult(
            ok=True,
            data={
                "observations": [],
                "skip_reason": "No vehicle photos provided; vision analysis skipped.",
            },
            status_label="SKIPPED",
        )

    observations: list[dict[str, Any]] = []
    errors: list[str] = []
    seen_hashes: dict[str, tuple[str, str]] = {}

    for idx, entry in enumerate(photos, start=1):
        photo_file = entry.get("file")
        vehicle_label = entry.get("vehicle_label", "scene")
        if not photo_file:
            errors.append(f"Photo entry {idx} is missing a file path.")
            continue

        photo_path = resolve_case_file_path(photo_file)
        image_id = str(entry.get("image_id") or f"{state.case_id}_{idx}_{photo_path.stem}")
        res = vision_service.analyze_image(
            photo_path,
            vehicle_label=vehicle_label,
            image_id=image_id,
        )
        if res.extraction_status == "COMPLETED" and res.observations:
            for obs in res.observations:
                obs_dict = obs.model_dump()
                sha = obs.image_sha256 or entry.get("sha256")
                if sha:
                    if sha in seen_hashes:
                        prev_label, prev_id = seen_hashes[sha]
                        dup_note = (
                            f"Duplicate image content (SHA-256 match with {prev_id} under '{prev_label}')."
                        )
                        limits = list(obs_dict.get("evidence_limitations") or [])
                        if dup_note not in limits:
                            limits.append(dup_note)
                        obs_dict["evidence_limitations"] = limits
                    else:
                        seen_hashes[sha] = (vehicle_label, image_id)
                observations.append(obs_dict)
        else:
            note = "; ".join(res.notes) if res.notes else "Vision analysis failed."
            errors.append(f"{photo_file}: {note}")

    if errors and not observations:
        return ToolResult(
            ok=False,
            data={"observations": observations},
            status_label="FAILED",
            error="; ".join(errors),
        )

    return ToolResult(
        ok=True,
        data={
            "observations": observations,
            **({"partial_errors": errors} if errors else {}),
        },
        status_label="COMPLETED",
    )


_ROAD_FRICTION_BOUNDS: dict[str, tuple[float, float, float]] = {
    "dry": (0.50, 0.70, 0.80),
    "dry_asphalt": (0.50, 0.70, 0.80),
    "wet": (0.35, 0.50, 0.60),
    "wet_asphalt": (0.35, 0.50, 0.60),
    "light_rain": (0.35, 0.50, 0.60),
    "heavy_rain": (0.28, 0.40, 0.50),
    "gravel": (0.35, 0.45, 0.55),
}


def run_physics(state: AgentState) -> ToolResult:
    """Run deterministic skid-to-speed calculation from case measurements and road condition."""
    measurements = state.case_input.get("measurements") or {}
    skid_length_m = measurements.get("skid_length_m")
    skid_owner = measurements.get("skid_owner")
    road_cond = str(state.case_input.get("road_condition") or "dry").strip().lower()
    mu_low, mu_nom, mu_high = _ROAD_FRICTION_BOUNDS.get(road_cond, (0.50, 0.70, 0.80))

    result = forensic_solver.skid_to_speed(
        distance_m=skid_length_m,
        owner=skid_owner,
        mu_low=mu_low,
        mu_nominal=mu_nom,
        mu_high=mu_high,
    )
    if road_cond not in {"dry", "dry_asphalt", ""}:
        result = result.model_copy(
            update={
                "assumptions": [
                    f"road_condition={road_cond}",
                    "level road",
                    "friction range mapped from road condition",
                ]
            }
        )
    return ToolResult(
        ok=True,
        data={"physics": result.model_dump()},
        status_label=result.status_label,
    )


def _format_measurement_ref(state: AgentState) -> str:
    measurements = state.case_input.get("measurements") or {}
    if state.physics is not None and state.physics.status == "COMPLETED" and state.physics.speed_range_kmh is not None:
        sr = state.physics.speed_range_kmh
        return (
            f"Measurement: skid_length_m={state.physics.skid_distance_m} m, "
            f"skid_owner={state.physics.vehicle_attributed}, "
            f"skid_start_range={sr.low}-{sr.high} km/h (nominal {sr.nominal} km/h)"
        )
    reason = state.physics.reason if state.physics is not None else "NOT_RUN"
    return (
        f"Measurement: skid_length_m={measurements.get('skid_length_m')}, "
        f"skid_owner={measurements.get('skid_owner')}, status=NOT_RUN ({reason})"
    )


def compare_claim(state: AgentState) -> ToolResult:
    """Compare claimed speed against skid-start speed range when BEFORE_BRAKING and owner match."""
    if state.facts is None:
        return ToolResult(
            ok=False,
            data={},
            status_label="MISSING_PREREQUISITE",
            error="Cannot compare claims before FIR extraction completes.",
        )

    measurement_ref = _format_measurement_ref(state)
    skid_owner_party = (
        normalize_owner_to_party(state.physics.vehicle_attributed)
        if state.physics is not None
        else None
    )

    findings: list[dict[str, Any]] = []
    for stmt in state.facts.statements:
        if stmt.claimed_speed_kmh is None:
            continue

        fir_ref = f'FIR ({stmt.party}): "{stmt.source_quote}"'
        comparable = (
            stmt.quote_verified
            and stmt.speed_reference == "BEFORE_BRAKING"
            and state.physics is not None
            and state.physics.status == "COMPLETED"
            and state.physics.speed_range_kmh is not None
            and skid_owner_party == stmt.party
        )

        if not comparable:
            missing_physics = (
                state.physics is None
                or state.physics.status != "COMPLETED"
                or state.physics.speed_range_kmh is None
            )
            if missing_physics:
                if state.physics is None:
                    missing_item = "skid_measurement"
                elif state.physics.reason == "MISSING_MEASUREMENT":
                    missing_item = "skid_length_m"
                elif state.physics.reason == "SKID_OWNER_UNCONFIRMED":
                    missing_item = "skid_owner"
                else:
                    missing_item = state.physics.reason or "skid_measurement"
                reason = f"INSUFFICIENT_DATA: missing {missing_item}"
                summary = (
                    f"{stmt.party} speed claim ({stmt.claimed_speed_kmh} km/h, "
                    f"ref={stmt.speed_reference}) cannot be checked due to "
                    f"INSUFFICIENT_DATA (missing {missing_item})."
                )
            else:
                reason = "NOT_COMPARABLE"
                summary = (
                    f"{stmt.party} speed claim ({stmt.claimed_speed_kmh} km/h, "
                    f"ref={stmt.speed_reference}) is NOT_COMPARABLE with skid physics."
                )

            finding = Finding(
                finding_id=f"speed_comparison_{stmt.party}",
                party=stmt.party,
                kind="UNKNOWN",
                verdict="UNKNOWN",
                is_conflict=False,
                reason=reason,
                claimed_speed_kmh=stmt.claimed_speed_kmh,
                calculated_range_kmh=(
                    state.physics.speed_range_kmh.model_dump()
                    if state.physics and state.physics.speed_range_kmh
                    else None
                ),
                source_references=[fir_ref, measurement_ref],
                summary=summary,
            )
            findings.append(finding.model_dump())
            continue

        assert state.physics is not None and state.physics.speed_range_kmh is not None
        sr = state.physics.speed_range_kmh
        verdict = forensic_solver.compare_claim(stmt.claimed_speed_kmh, sr)
        is_conflict = verdict in {"BELOW_RANGE", "ABOVE_RANGE"}
        finding = Finding(
            finding_id=f"speed_comparison_{stmt.party}",
            party=stmt.party,
            kind="SPEED_CONFLICT" if is_conflict else "SPEED_CONSISTENT",
            verdict=verdict,
            is_conflict=is_conflict,
            reason=None,
            claimed_speed_kmh=stmt.claimed_speed_kmh,
            calculated_range_kmh=sr.model_dump(),
            source_references=[fir_ref, measurement_ref],
            summary=(
                f"{stmt.party} claimed {stmt.claimed_speed_kmh} km/h ({stmt.speed_reference}); "
                f"calculated skid-start range is {sr.low}-{sr.high} km/h ({verdict})."
            ),
        )
        findings.append(finding.model_dump())

    return ToolResult(
        ok=True,
        data={"findings": findings},
        status_label="COMPLETED",
    )


def _match_rank(match: DamageMatch) -> int:
    return {"FULL": 3, "PARTIAL": 2, "MISMATCH": 1}[match]


def check_damage_match(state: AgentState) -> ToolResult:
    """Compare FIR own_vehicle_zone against observed vision damage_zone per vehicle."""
    fir_zones_by_party: dict[str, str | None] = {}
    if state.facts is not None:
        for stmt in state.facts.statements:
            if stmt.party in {"DRIVER_A", "DRIVER_B"} and stmt.own_vehicle_zone is not None:
                fir_zones_by_party[stmt.party] = stmt.own_vehicle_zone

    obs_by_vehicle: dict[VehicleLabel, list[Any]] = {}
    for obs in state.observations:
        if obs.vehicle_label in VEHICLE_TO_PARTY:
            obs_by_vehicle.setdefault(obs.vehicle_label, []).append(obs)

    records: list[dict[str, Any]] = []
    review_flags: list[str] = []

    for vehicle_label, party in VEHICLE_TO_PARTY.items():
        fir_zone = fir_zones_by_party.get(party)
        vehicle_obs = obs_by_vehicle.get(vehicle_label, [])  # type: ignore[arg-type]
        if not vehicle_obs:
            rec = DamageMatchRecord(
                vehicle_label=vehicle_label,  # type: ignore[arg-type]
                party=party,
                fir_zone=fir_zone,
                vision_zone=None,
                match="UNKNOWN",
                status="UNKNOWN",
                reason="MISSING_PHOTOS",
                review_flag=None,
            )
            records.append(rec.model_dump())
            continue

        best_obs = vehicle_obs[0]
        best_match = vision_service.damage_match(fir_zone, best_obs.damage_zone)  # type: ignore[arg-type]
        for candidate in vehicle_obs[1:]:
            candidate_match = vision_service.damage_match(fir_zone, candidate.damage_zone)  # type: ignore[arg-type]
            if _match_rank(candidate_match) > _match_rank(best_match):
                best_match = candidate_match
                best_obs = candidate

        flag = None
        if best_match in {"PARTIAL", "MISMATCH"}:
            flag = (
                f"DAMAGE_MATCH_{best_match}_{vehicle_label.upper()}: "
                f"FIR={fir_zone or 'none'} vs vision={best_obs.damage_zone}"
            )
            review_flags.append(flag)

        rec = DamageMatchRecord(
            vehicle_label=vehicle_label,  # type: ignore[arg-type]
            party=party,
            fir_zone=fir_zone,
            vision_zone=best_obs.damage_zone,
            match=best_match,
            status="COMPLETED",
            reason=None,
            review_flag=flag,
        )
        records.append(rec.model_dump())

    any_completed = any(r["status"] == "COMPLETED" for r in records)
    if not any_completed:
        return ToolResult(
            ok=True,
            data={
                "damage_matches": records,
                "review_flags": review_flags,
                "status": "UNKNOWN",
                "reason": "MISSING_PHOTOS",
                "trace_reason": "No photos available for vehicle damage comparison (MISSING_PHOTOS).",
            },
            status_label="UNKNOWN",
        )

    return ToolResult(
        ok=True,
        data={
            "damage_matches": records,
            "review_flags": review_flags,
            "status": "COMPLETED",
            "reason": None,
        },
        status_label="COMPLETED",
    )


def score_risk(state: AgentState) -> ToolResult:
    """Compute deterministic risk scores per party from insurer_records and dashcam_events."""
    insurer_records = state.case_input.get("insurer_records") or {}
    dashcam_events = state.case_input.get("dashcam_events") or []

    parties: list[str] = list(DEFAULT_SCORED_PARTIES)
    for key in insurer_records:
        if key not in parties:
            parties.append(key)
    for evt in dashcam_events:
        evt_party = evt.get("party")
        if evt_party and evt_party not in parties:
            parties.append(evt_party)

    risk_by_party: dict[str, dict[str, Any]] = {}
    for party in parties:
        indicators: list[IndicatorInput] = []
        record = insurer_records.get(party)
        if isinstance(record, dict):
            days = record.get("policy_days_before_incident")
            if days is not None and days < 15:
                indicators.append(
                    IndicatorInput(
                        id="POLICY_NEW",
                        source="insurer_records",
                        status="CONFIRMED",
                        explanation=f"Policy bound {days} days before incident (< 15).",
                    )
                )

            prior_claims = record.get("prior_rear_end_claims_24m")
            if prior_claims is not None and prior_claims >= 2:
                indicators.append(
                    IndicatorInput(
                        id="PRIOR_REAR_END_CLAIMS",
                        source="insurer_records",
                        status="CONFIRMED",
                        explanation=f"{prior_claims} prior rear-end claims in 24 months (>= 2).",
                    )
                )

            if record.get("pre_existing_damage"):
                indicators.append(
                    IndicatorInput(
                        id="PRE_EXISTING_DAMAGE",
                        source="insurer_records",
                        status="UNCONFIRMED",
                        explanation="Pre-existing damage cue stays UNCONFIRMED pending human inspection.",
                    )
                )

        for evt in dashcam_events:
            if evt.get("party") != party:
                continue
            event_name = str(evt.get("event") or "").strip().lower()
            confirmed_by = str(evt.get("confirmed_by") or "").strip()
            if event_name == "abrupt_stop_no_hazard":
                indicators.append(
                    IndicatorInput(
                        id="ABRUPT_STOP_NO_HAZARD",
                        source="dashcam_events",
                        status="CONFIRMED" if confirmed_by else "UNCONFIRMED",
                        explanation=(
                            f"Confirmed by {confirmed_by}."
                            if confirmed_by
                            else "Dashcam event lacks reviewer confirmation."
                        ),
                    )
                )
            elif event_name == "pre_existing_damage":
                indicators.append(
                    IndicatorInput(
                        id="PRE_EXISTING_DAMAGE",
                        source="dashcam_events",
                        status="UNCONFIRMED",
                        explanation="Pre-existing damage cue stays UNCONFIRMED pending human inspection.",
                    )
                )

        scored = risk_engine.score_risk(party=party, indicators=indicators)
        risk_by_party[party] = scored.model_dump()

    return ToolResult(
        ok=True,
        data={"risk": risk_by_party},
        status_label="COMPLETED",
    )


def evaluate_gaps(state: AgentState) -> list[EvidenceGap]:
    """Identify missing critical evidence inputs from current case input and state."""
    gaps: list[EvidenceGap] = []
    evidence = state.case_input.get("evidence") or {}
    measurements = state.case_input.get("measurements") or {}
    insurer_records = state.case_input.get("insurer_records") or {}

    if state.facts is None or state.facts.extraction_status != "COMPLETED" or not state.facts.statements:
        gaps.append(
            EvidenceGap(
                gap_id="MISSING_FIR",
                category="fir",
                description="Missing or unextracted FIR statement text.",
            )
        )

    road_condition = str(state.case_input.get("road_condition") or "").strip()
    if not road_condition:
        gaps.append(
            EvidenceGap(
                gap_id="MISSING_ROAD_CONDITION",
                category="road_condition",
                description="Missing road condition for surface friction range.",
            )
        )

    photos = evidence.get("photos") or []
    photo_labels = {str(p.get("vehicle_label") or "") for p in photos}
    obs_labels = {obs.vehicle_label for obs in state.observations}
    for vehicle_label, party in VEHICLE_TO_PARTY.items():
        has_photo = vehicle_label in photo_labels or vehicle_label in obs_labels
        if photos and vehicle_label in photo_labels and "run_vision" in state.completed_actions and vehicle_label not in obs_labels:
            has_photo = False
        if not has_photo:
            gaps.append(
                EvidenceGap(
                    gap_id=f"MISSING_PHOTO_{vehicle_label.upper()}",
                    category="photos",
                    description=f"Missing damage photos for {vehicle_label} ({party}).",
                    party_or_vehicle=vehicle_label,
                )
            )

    has_speed_claim = bool(
        state.facts and any(stmt.claimed_speed_kmh is not None for stmt in state.facts.statements)
    )
    if has_speed_claim:
        if measurements.get("skid_length_m") is None:
            gaps.append(
                EvidenceGap(
                    gap_id="MISSING_SKID_LENGTH",
                    category="skid_length",
                    description="Missing measured skid length (m) required to verify speed claim.",
                )
            )
        if not str(measurements.get("skid_owner") or "").strip():
            gaps.append(
                EvidenceGap(
                    gap_id="MISSING_SKID_OWNER",
                    category="skid_owner",
                    description="Missing confirmed skid owner attribution.",
                )
            )

    scored_parties = list(state.risk.keys()) if state.risk else list(DEFAULT_SCORED_PARTIES)
    for party in scored_parties:
        rec = insurer_records.get(party)
        if not isinstance(rec, dict) or not rec:
            gaps.append(
                EvidenceGap(
                    gap_id=f"MISSING_INSURER_RECORD_{party}",
                    category="insurer_records",
                    description=f"Missing insurer policy and prior claims record for {party}.",
                    party_or_vehicle=party,
                )
            )

    return gaps


def detect_gaps(state: AgentState) -> ToolResult:
    """Detect missing critical inputs and record them as structured gaps."""
    gaps = evaluate_gaps(state)
    return ToolResult(
        ok=True,
        data={"gaps": [g.model_dump() for g in gaps]},
        status_label="COMPLETED",
    )


_GAP_TEMPLATES: dict[str, tuple[str, str]] = {
    "fir": (
        "Investigating Officer / Records Desk",
        "Case {case_id}: Please provide the complete First Information Report (FIR) and party statements for review.",
    ),
    "road_condition": (
        "Scene Investigator",
        "Case {case_id}: Please confirm the documented road surface condition at the incident location.",
    ),
    "photos": (
        "Claims Intake / Field Adjuster",
        "Case {case_id}: Please upload clear exterior vehicle damage photographs for {target}.",
    ),
    "skid_length": (
        "Crash Scene Reconstruction Unit",
        "Case {case_id}: Please provide the measured skid mark length in metres from the scene inspection.",
    ),
    "skid_owner": (
        "Crash Scene Reconstruction Unit",
        "Case {case_id}: Please confirm which vehicle produced the measured skid marks at the scene.",
    ),
    "insurer_records": (
        "Underwriting / Claims History Desk",
        "Case {case_id}: Please provide policy tenure and prior claims history records for {target}.",
    ),
}


def draft_evidence_request(state: AgentState) -> ToolResult:
    """Draft one templated evidence request per detected gap without using an LLM."""
    if "detect_gaps" not in state.completed_actions:
        return ToolResult(
            ok=False,
            data={},
            status_label="MISSING_PREREQUISITE",
            error="Run detect_gaps before draft_evidence_request.",
        )

    if not state.gaps:
        return ToolResult(
            ok=True,
            data={
                "drafted_requests": [],
                "skip_reason": "No evidence gaps detected; skipped drafting evidence requests.",
            },
            status_label="SKIPPED",
        )

    requests: list[dict[str, Any]] = []
    for gap in state.gaps:
        recipient, template = _GAP_TEMPLATES.get(
            gap.category,
            (
                "Claims Operations",
                "Case {case_id}: Please provide missing evidence item: {desc}",
            ),
        )
        target = gap.party_or_vehicle or "the involved party"
        text = template.format(
            case_id=state.case_id,
            target=target,
            desc=gap.description,
        )
        requests.append(
            DraftedRequest(
                gap_id=gap.gap_id,
                recipient=recipient,
                text=text,
            ).model_dump()
        )

    return ToolResult(
        ok=True,
        data={"drafted_requests": requests},
        status_label="COMPLETED",
    )


def compute_overall_damage_match(state: AgentState) -> routing_engine.DamageMatch:
    """Aggregate evaluated photo damage matches; missing photos do not trigger DAMAGE_MATCH_NOT_FULL."""
    evaluated = [
        rec.match
        for rec in state.damage_matches
        if rec.status == "COMPLETED" and rec.match in {"FULL", "PARTIAL", "MISMATCH"}
    ]
    if not evaluated:
        return "FULL"
    if "MISMATCH" in evaluated:
        return "MISMATCH"
    if "PARTIAL" in evaluated:
        return "PARTIAL"
    return "FULL"


def compute_routing_inputs(state: AgentState) -> dict[str, Any]:
    """Compute exact arguments passed to routing_engine.route_case from AgentState."""
    scores = {party: res.score for party, res in state.risk.items()}
    has_conflict = any(finding.is_conflict for finding in state.findings)
    missing = [gap.gap_id for gap in evaluate_gaps(state)]
    overall_match = compute_overall_damage_match(state)
    return {
        "scores": scores,
        "has_conflict": has_conflict,
        "critical_inputs_missing": missing,
        "damage_match": overall_match,
    }


def build_review_flags(state: AgentState) -> list[str]:
    """Assemble deterministic human-review flags without altering numbers or routing."""
    flags: list[str] = []

    def _add(flag: str) -> None:
        if flag not in flags:
            flags.append(flag)

    for finding in state.findings:
        if finding.is_conflict:
            _add(f"SPEED_CONFLICT ({finding.party}): {finding.summary}")

    for rec in state.damage_matches:
        if rec.status == "COMPLETED" and rec.match in {"PARTIAL", "MISMATCH"}:
            _add(
                rec.review_flag
                or (
                    f"DAMAGE_MATCH_{rec.match}_{rec.vehicle_label.upper()}: "
                    f"FIR={rec.fir_zone or 'none'} vs vision={rec.vision_zone or 'none'}"
                )
            )

    for party, risk_res in state.risk.items():
        for excl in risk_res.excluded:
            if excl.reason == "STATUS_UNCONFIRMED":
                _add(f"UNCONFIRMED_INDICATOR ({party}): {excl.id} ({excl.source})")

    for gap in state.gaps:
        _add(f"GAP ({gap.gap_id}): {gap.description}")

    return flags


def route_case(state: AgentState) -> ToolResult:
    """Invoke deterministic routing_engine.route_case from current state."""
    kwargs = compute_routing_inputs(state)
    routed = routing_engine.route_case(**kwargs)
    return ToolResult(
        ok=True,
        data={"route": routed.model_dump()},
        status_label="COMPLETED",
    )


TOOL_REGISTRY = {
    "run_extraction": run_extraction,
    "run_vision": run_vision,
    "run_physics": run_physics,
    "compare_claim": compare_claim,
    "check_damage_match": check_damage_match,
    "score_risk": score_risk,
    "detect_gaps": detect_gaps,
    "draft_evidence_request": draft_evidence_request,
    "route_case": route_case,
}


def execute_action(state: AgentState, action: str) -> ToolResult:
    """Execute a registered tool safely, converting exceptions into FAILED ToolResults."""
    tool_fn = TOOL_REGISTRY.get(action)
    if tool_fn is None:
        return ToolResult(
            ok=False,
            data={},
            status_label="INVALID_ACTION",
            error=f"Unknown action: {action}",
        )
    try:
        return tool_fn(state)
    except Exception as exc:
        return ToolResult(
            ok=False,
            data={},
            status_label="FAILED",
            error=f"{type(exc).__name__}: {exc}",
        )
