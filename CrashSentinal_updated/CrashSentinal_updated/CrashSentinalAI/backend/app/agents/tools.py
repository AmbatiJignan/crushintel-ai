from pathlib import Path
from typing import Any

from app.agents import provenance
from app.agents.state import (
    AgentState,
    DamageMatchRecord,
    DraftedRequest,
    EvidenceGap,
    Finding,
    ToolResult,
    has_case_photos,
    has_valid_facts,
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
    """Resolve a relative case/evidence path against cwd, BACKEND_DIR, or configured uploads_dir."""
    candidate = Path(raw_path)
    if candidate.is_absolute() or candidate.exists():
        return candidate
    backend_candidate = BACKEND_DIR / candidate
    if backend_candidate.exists():
        return backend_candidate
    if len(candidate.parts) >= 3 and candidate.parts[0] == "data" and candidate.parts[1] == "uploads":
        from app.agents import run_store

        uploads_candidate = run_store.default_run_store.uploads_dir / Path(*candidate.parts[2:])
        if uploads_candidate.exists():
            return uploads_candidate
    return backend_candidate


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


_NON_RECOVERABLE_NOTE_MARKERS: tuple[str, ...] = (
    "CACHE_ONLY=true",
    "GEMINI_API_KEY is not configured",
    "authentication/permission error",
    "invalid API key",
    "Unsupported image format",
    "Input text is empty",
    "Image file not found",
    "Image file is empty",
    "Failed to read image file",
    "could not be decoded",
    "below minimum",
    "blank or uniform",
    "Invalid vehicle_label",
    "missing a file path",
)


def _cache_only_override(state: AgentState) -> bool | None:
    if state.execution_mode == "live":
        return False
    if state.execution_mode == "cache_only":
        return True
    return None


def _is_recoverable_notes(notes: list[str]) -> bool:
    joined = " ".join(notes)
    return not any(marker in joined for marker in _NON_RECOVERABLE_NOTE_MARKERS)


def run_extraction(state: AgentState) -> ToolResult:
    """Run document_service.extract_facts on the case FIR text."""
    evidence = state.case_input.get("evidence") or {}
    fir_text = evidence.get("fir_text")
    fir_file = evidence.get("fir_text_file")

    if not fir_text and fir_file:
        resolved = resolve_case_file_path(fir_file)
        if not resolved.is_file():
            return ToolResult(
                ok=False,
                data={},
                status_label="FAILED",
                outcome="FAILED",
                recoverable=False,
                error=f"FIR file not found: {fir_file}",
            )
        fir_text = resolved.read_text(encoding="utf-8")

    if not fir_text or not str(fir_text).strip():
        return ToolResult(
            ok=False,
            data={},
            status_label="FAILED",
            outcome="FAILED",
            recoverable=False,
            error="FIR text is missing or empty.",
        )

    result = document_service.extract_facts(
        str(fir_text),
        state.case_id,
        cache_only=_cache_only_override(state),
    )
    if result.extraction_status != "COMPLETED" or not result.statements:
        notes = list(result.ambiguity_notes or [])
        return ToolResult(
            ok=False,
            data={},
            status_label="FAILED",
            outcome="FAILED",
            recoverable=_is_recoverable_notes(notes),
            error="; ".join(notes) or "FIR extraction failed.",
        )

    enriched_facts, ev_records = provenance.build_fir_provenance(
        state.case_input,
        result,
        raw_text=str(fir_text),
    )
    return ToolResult(
        ok=True,
        data={
            "facts": enriched_facts.model_dump(),
            "evidence_records": [r.model_dump() for r in ev_records],
        },
        status_label="COMPLETED",
        outcome="COMPLETED",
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
            outcome="SKIPPED",
        )

    observations: list[Any] = []
    errors: list[str] = []
    recoverable = False

    for idx, entry in enumerate(photos, start=1):
        photo_file = entry.get("file")
        vehicle_label = entry.get("vehicle_label", "scene")
        if not photo_file:
            errors.append(f"Photo entry {idx} is missing a file path.")
            continue

        photo_path = resolve_case_file_path(photo_file)
        image_id = str(entry.get("image_id") or f"{state.case_id}_{idx}_{photo_path.stem}")
        try:
            res = vision_service.analyze_image(
                photo_path,
                vehicle_label=vehicle_label,
                image_id=image_id,
                cache_only=_cache_only_override(state),
            )
        except Exception as exc:
            if not isinstance(exc, (FileNotFoundError, ValueError, TypeError)):
                recoverable = True
            errors.append(f"{photo_file}: {type(exc).__name__}: {exc}")
            continue
        if res.extraction_status == "COMPLETED" and res.observations:
            for obs in res.observations:
                observations.append(obs)
        else:
            notes = list(res.notes or [])
            if _is_recoverable_notes(notes):
                recoverable = True
            note = "; ".join(notes) if notes else "Vision analysis failed."
            errors.append(f"{photo_file}: {note}")

    enriched_obs, ev_records = provenance.build_vision_provenance(
        state.case_input,
        observations,
    )
    serialized_obs = [obs.model_dump() for obs in enriched_obs]
    serialized_records = [rec.model_dump() for rec in ev_records]

    if errors:
        return ToolResult(
            ok=False,
            data={
                "observations": serialized_obs,
                "evidence_records": serialized_records,
            },
            status_label="FAILED",
            outcome="FAILED",
            recoverable=recoverable,
            error="; ".join(errors),
        )

    return ToolResult(
        ok=True,
        data={
            "observations": serialized_obs,
            "evidence_records": serialized_records,
        },
        status_label="COMPLETED",
        outcome="COMPLETED",
    )


_ROAD_FRICTION_BY_CONDITION: dict[str, tuple[float, float, float]] = dict(
    forensic_solver.ROAD_FRICTION_BY_CONDITION
)


def run_physics(state: AgentState) -> ToolResult:
    """Run deterministic skid-to-speed calculation from case measurements and road condition."""
    measurements = state.case_input.get("measurements") or {}
    if measurements.get("skid_length_m") is not None:
        raw_distance = measurements.get("skid_length_m")
        unit = str(measurements.get("unit") or "m")
    elif measurements.get("skid_distance") is not None:
        raw_distance = measurements.get("skid_distance")
        unit = str(measurements.get("unit") or "m")
    else:
        raw_distance = None
        unit = str(measurements.get("unit") or "m")

    skid_owner = measurements.get("skid_owner")
    raw_road = state.case_input.get("road_condition")
    measured_friction = (
        measurements.get("measured_friction_range")
        if measurements.get("measured_friction_range") is not None
        else measurements.get("measured_mu")
    )
    meta = forensic_solver.MeasurementMetadata(
        measurement_id=str(measurements.get("measurement_id") or "skid_mark_1"),
        skid_distance=raw_distance if isinstance(raw_distance, (int, float)) and not isinstance(raw_distance, bool) else None,
        unit=unit,
        vehicle_attribution=str(skid_owner).strip() if skid_owner else None,
        measurement_source=str(
            measurements.get("measurement_source")
            or measurements.get("input_source")
            or "case_input.measurements"
        ),
        measurement_method=str(
            measurements.get("measurement_method")
            or (
                "user_form_entry"
                if str(state.case_input.get("data_origin") or "").upper() == "USER_SUPPLIED"
                else "case_file_entry"
            )
        ),
        verification_status=str(
            measurements.get("verification_status")
            or ("UNVERIFIED" if raw_distance is not None else "UNAVAILABLE")
        ),
    )

    try:
        result = forensic_solver.skid_to_speed(
            distance_m=raw_distance,
            owner=skid_owner,
            unit=unit,
            road_condition=str(raw_road) if raw_road is not None else None,
            measured_friction=measured_friction,
            enforce_road_condition=True,
            measurement_metadata=meta,
        )
    except ValueError as exc:
        return ToolResult(
            ok=False,
            data={},
            status_label="FAILED",
            outcome="FAILED",
            recoverable=False,
            error=f"Invalid physics measurement input: {exc}",
        )

    enriched_phys, phys_records = provenance.build_physics_provenance(state.case_input, result)
    serialized_records = [rec.model_dump() for rec in phys_records]
    if enriched_phys.status == "NOT_RUN":
        return ToolResult(
            ok=True,
            data={
                "physics": enriched_phys.model_dump(),
                "evidence_records": serialized_records,
                "skip_reason": f"Physics calculation skipped ({enriched_phys.reason or 'MISSING_MEASUREMENT'}).",
            },
            status_label="SKIPPED",
            outcome="SKIPPED",
        )
    return ToolResult(
        ok=True,
        data={
            "physics": enriched_phys.model_dump(),
            "evidence_records": serialized_records,
        },
        status_label=enriched_phys.status_label,
        outcome="COMPLETED",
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
    if not has_valid_facts(state):
        return ToolResult(
            ok=False,
            data={},
            status_label="MISSING_PREREQUISITE",
            outcome="FAILED",
            recoverable=False,
            error="Cannot compare claims without valid extracted FIR facts.",
        )
    if (
        "run_physics" in state.failed_actions
        or state.action_outcomes.get("run_physics") == "FAILED"
    ):
        return ToolResult(
            ok=False,
            data={},
            status_label="MISSING_PREREQUISITE",
            outcome="FAILED",
            recoverable=False,
            error="Cannot compare claims because prerequisite 'run_physics' failed.",
        )
    if state.physics is None and state.action_outcomes.get("run_physics") not in {"COMPLETED", "SKIPPED"}:
        return ToolResult(
            ok=False,
            data={},
            status_label="MISSING_PREREQUISITE",
            outcome="FAILED",
            recoverable=False,
            error="Cannot compare claims before physics check completes or skips.",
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
        physics_ready = (
            state.physics is not None
            and state.physics.status == "COMPLETED"
            and state.physics.speed_range_kmh is not None
            and state.physics.friction_range is not None
        )
        comparable = (
            stmt.quote_verified
            and stmt.speed_reference == "BEFORE_BRAKING"
            and physics_ready
            and skid_owner_party == stmt.party
        )

        if not comparable:
            if not physics_ready:
                if state.physics is None:
                    missing_item = "skid_measurement"
                elif state.physics.reason == "MISSING_MEASUREMENT":
                    missing_item = "skid_length_m"
                elif state.physics.reason == "SKID_OWNER_UNCONFIRMED":
                    missing_item = "skid_owner"
                elif state.physics.reason in {"MISSING_ROAD_CONDITION", "UNSUPPORTED_ROAD_CONDITION"}:
                    missing_item = "road_condition_or_measured_friction"
                else:
                    missing_item = state.physics.reason or "skid_measurement"
                reason = f"INSUFFICIENT_DATA: missing {missing_item}"
                summary = (
                    f"{stmt.party} speed claim ({stmt.claimed_speed_kmh} km/h, "
                    f"ref={stmt.speed_reference}) cannot be checked due to "
                    f"INSUFFICIENT_DATA (missing {missing_item})."
                )
            elif not stmt.quote_verified:
                reason = "NOT_COMPARABLE"
                summary = (
                    f"{stmt.party} speed claim ({stmt.claimed_speed_kmh} km/h, "
                    f"ref={stmt.speed_reference}) is NOT_COMPARABLE (UNVERIFIED_QUOTE: quote_verified is False)."
                )
            elif stmt.speed_reference == "AT_IMPACT":
                reason = "NOT_COMPARABLE"
                summary = (
                    f"{stmt.party} speed claim ({stmt.claimed_speed_kmh} km/h, ref=AT_IMPACT) "
                    f"is NOT_COMPARABLE (INCOMPATIBLE_SPEED_REFERENCE: AT_IMPACT cannot be compared directly to START_OF_MEASURED_SKID)."
                )
            elif stmt.speed_reference != "BEFORE_BRAKING":
                reason = "NOT_COMPARABLE"
                summary = (
                    f"{stmt.party} speed claim ({stmt.claimed_speed_kmh} km/h, "
                    f"ref={stmt.speed_reference}) is NOT_COMPARABLE (INCOMPATIBLE_SPEED_REFERENCE: {stmt.speed_reference} != BEFORE_BRAKING)."
                )
            else:
                reason = "NOT_COMPARABLE"
                summary = (
                    f"{stmt.party} speed claim ({stmt.claimed_speed_kmh} km/h, "
                    f"ref={stmt.speed_reference}) is NOT_COMPARABLE (VEHICLE_ATTRIBUTION_MISMATCH: skid attributed to "
                    f"'{state.physics.vehicle_attributed if state.physics else 'unknown'}')."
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
                evidence_ids=[
                    eid
                    for eid in [
                        stmt.evidence_id,
                        *(state.physics.evidence_ids if state.physics else []),
                    ]
                    if eid
                ],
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
            evidence_ids=[
                eid
                for eid in [
                    stmt.evidence_id,
                    *(state.physics.evidence_ids if state.physics else []),
                ]
                if eid
            ],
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
        outcome="COMPLETED",
    )


def _match_rank(match: DamageMatch) -> int:
    return {"FULL": 3, "PARTIAL": 2, "MISMATCH": 1}[match]


def check_damage_match(state: AgentState) -> ToolResult:
    """Compare FIR own_vehicle_zone against observed vision damage_zone per vehicle."""
    if not has_valid_facts(state):
        return ToolResult(
            ok=False,
            data={},
            status_label="MISSING_PREREQUISITE",
            outcome="FAILED",
            recoverable=False,
            error="Cannot check damage match without valid extracted FIR facts.",
        )

    vision_failed = (
        "run_vision" in state.failed_actions
        or state.action_outcomes.get("run_vision") == "FAILED"
    )
    if has_case_photos(state) and not vision_failed and state.action_outcomes.get("run_vision") not in {"COMPLETED", "SKIPPED"} and not state.observations:
        return ToolResult(
            ok=False,
            data={},
            status_label="MISSING_PREREQUISITE",
            outcome="FAILED",
            recoverable=False,
            error="Cannot check damage match before vision analysis completes.",
        )

    photos = (state.case_input.get("evidence") or {}).get("photos") or []
    photo_labels = {str(p.get("vehicle_label") or "") for p in photos}

    fir_zones_by_party: dict[str, str | None] = {}
    fir_ev_ids_by_party: dict[str, str | None] = {}
    if state.facts is not None:
        for stmt in state.facts.statements:
            if stmt.party in {"DRIVER_A", "DRIVER_B"} and stmt.own_vehicle_zone is not None:
                fir_zones_by_party[stmt.party] = stmt.own_vehicle_zone
                fir_ev_ids_by_party[stmt.party] = stmt.evidence_id

    obs_by_vehicle: dict[VehicleLabel, list[Any]] = {}
    for obs in state.observations:
        if obs.vehicle_label in VEHICLE_TO_PARTY:
            obs_by_vehicle.setdefault(obs.vehicle_label, []).append(obs)

    records: list[dict[str, Any]] = []
    review_flags: list[str] = []
    unavail_records: list[Any] = []

    for vehicle_label, party in VEHICLE_TO_PARTY.items():
        fir_zone = fir_zones_by_party.get(party)
        fir_ev_id = fir_ev_ids_by_party.get(party)
        vehicle_obs = obs_by_vehicle.get(vehicle_label, [])  # type: ignore[arg-type]
        if not vehicle_obs:
            missing_reason = (
                "VISION_FAILED"
                if (vision_failed and vehicle_label in photo_labels)
                else "MISSING_PHOTOS"
            )
            missing_gap_id = (
                f"VISION_UNVERIFIED_{vehicle_label.upper()}"
                if missing_reason == "VISION_FAILED"
                else f"MISSING_PHOTO_{vehicle_label.upper()}"
            )
            missing_ev_id = f"ev_unavail_{missing_gap_id.lower()}"
            unavail_records.append(
                provenance.EvidenceRecord(
                    evidence_id=missing_ev_id,
                    source_file="UNAVAILABLE",
                    evidence_type="VEHICLE_PHOTO",
                    attribution=vehicle_label,
                    attribution_role="VEHICLE",
                    fact_nature="UNAVAILABLE",
                    source_location=provenance.EvidenceSourceLocation(
                        record_id=missing_gap_id,
                        input_source="check_damage_match",
                    ),
                    evidence_status="UNAVAILABLE",
                    verification_status="UNAVAILABLE",
                    timestamp=provenance.utc_now_iso(),
                    record_version="v1",
                    summary=f"No verified photo observation for {vehicle_label} ({missing_reason}).",
                )
            )
            rec = DamageMatchRecord(
                vehicle_label=vehicle_label,  # type: ignore[arg-type]
                party=party,
                fir_zone=fir_zone,
                vision_zone=None,
                match="UNKNOWN",
                status="UNKNOWN",
                reason=missing_reason,
                review_flag=None,
                evidence_ids=[eid for eid in [fir_ev_id, missing_ev_id] if eid],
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
            evidence_ids=[eid for eid in [fir_ev_id, best_obs.evidence_id] if eid],
        )
        records.append(rec.model_dump())

    serialized_unavail = [r.model_dump() for r in unavail_records]
    if vision_failed and has_case_photos(state):
        return ToolResult(
            ok=False,
            data={
                "damage_matches": records,
                "review_flags": review_flags,
                "evidence_records": serialized_unavail,
            },
            status_label="FAILED",
            outcome="FAILED",
            recoverable=False,
            error="Damage match incomplete because prerequisite 'run_vision' failed.",
        )

    any_completed = any(r["status"] == "COMPLETED" for r in records)
    if not any_completed:
        return ToolResult(
            ok=True,
            data={
                "damage_matches": records,
                "review_flags": review_flags,
                "evidence_records": serialized_unavail,
                "status": "UNKNOWN",
                "reason": "MISSING_PHOTOS",
                "trace_reason": "No photos available for vehicle damage comparison (MISSING_PHOTOS).",
            },
            status_label="UNKNOWN",
            outcome="SKIPPED",
        )

    return ToolResult(
        ok=True,
        data={
            "damage_matches": records,
            "review_flags": review_flags,
            "evidence_records": serialized_unavail,
            "status": "COMPLETED",
            "reason": None,
        },
        status_label="COMPLETED",
        outcome="COMPLETED",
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

    risk_models: dict[str, risk_engine.RiskScoreResult] = {}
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
        risk_models[party] = scored

    enriched_risk, risk_records = provenance.build_risk_provenance(
        state.case_input,
        risk_models,
    )
    risk_by_party = {party: model.model_dump() for party, model in enriched_risk.items()}

    return ToolResult(
        ok=True,
        data={
            "risk": risk_by_party,
            "evidence_records": [r.model_dump() for r in risk_records],
        },
        status_label="COMPLETED",
        outcome="COMPLETED",
    )


def evaluate_gaps(state: AgentState) -> list[EvidenceGap]:
    """Identify missing critical evidence inputs from current case input and state."""
    gaps: list[EvidenceGap] = []
    evidence = state.case_input.get("evidence") or {}
    measurements = state.case_input.get("measurements") or {}
    insurer_records = state.case_input.get("insurer_records") or {}

    if not has_valid_facts(state):
        gaps.append(
            EvidenceGap(
                gap_id="MISSING_FIR",
                category="fir",
                description="Missing or unextracted FIR statement text.",
            )
        )

    road_condition = str(state.case_input.get("road_condition") or "").strip().lower()
    has_measured_friction = bool(
        measurements.get("measured_mu") is not None
        or measurements.get("measured_friction_range") is not None
    )
    if not has_measured_friction:
        if not road_condition or road_condition == "unknown":
            gaps.append(
                EvidenceGap(
                    gap_id="MISSING_ROAD_CONDITION",
                    category="road_condition",
                    description="Missing or unknown road condition for surface friction range.",
                )
            )
        elif road_condition not in _ROAD_FRICTION_BY_CONDITION:
            gaps.append(
                EvidenceGap(
                    gap_id="UNSUPPORTED_ROAD_CONDITION",
                    category="road_condition",
                    description=(
                        f"Unsupported road condition '{road_condition}' without measured friction coefficients."
                    ),
                )
            )

    photos = evidence.get("photos") or []
    photo_labels = {str(p.get("vehicle_label") or "") for p in photos}
    obs_labels = {obs.vehicle_label for obs in state.observations}
    vision_ran = (
        "run_vision" in state.completed_actions
        or "run_vision" in state.failed_actions
        or state.action_outcomes.get("run_vision") in {"COMPLETED", "FAILED"}
    )
    for vehicle_label, party in VEHICLE_TO_PARTY.items():
        if vehicle_label not in photo_labels and vehicle_label not in obs_labels:
            gaps.append(
                EvidenceGap(
                    gap_id=f"MISSING_PHOTO_{vehicle_label.upper()}",
                    category="photos",
                    description=f"Missing damage photos for {vehicle_label} ({party}).",
                    party_or_vehicle=vehicle_label,
                )
            )
        elif photos and vehicle_label in photo_labels and vision_ran and vehicle_label not in obs_labels:
            gaps.append(
                EvidenceGap(
                    gap_id=f"VISION_UNVERIFIED_{vehicle_label.upper()}",
                    category="vision",
                    description=(
                        f"Vision damage inspection failed or produced no observation for "
                        f"{vehicle_label} ({party}); manual review required."
                    ),
                    party_or_vehicle=vehicle_label,
                )
            )

    has_speed_claim = bool(
        has_valid_facts(state)
        and state.facts is not None
        and any(stmt.claimed_speed_kmh is not None for stmt in state.facts.statements)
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

    if (
        measurements.get("skid_length_m") is not None
        and str(measurements.get("skid_owner") or "").strip()
        and (
            "run_physics" in state.failed_actions
            or state.action_outcomes.get("run_physics") == "FAILED"
        )
    ):
        gaps.append(
            EvidenceGap(
                gap_id="PHYSICS_CHECK_FAILED",
                category="physics",
                description="Skid-to-speed physics calculation failed; manual speed verification required.",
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
    non_unavail_records = [
        rec
        for rec in state.evidence_records
        if not rec.evidence_id.startswith("ev_unavail_")
    ]
    enriched_gaps, gap_records = provenance.build_gap_provenance(
        gaps,
        non_unavail_records,
    )
    return ToolResult(
        ok=True,
        data={
            "gaps": [g.model_dump() for g in enriched_gaps],
            "evidence_records": [r.model_dump() for r in gap_records],
        },
        status_label="COMPLETED",
        outcome="COMPLETED",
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
    "vision": (
        "Claims Intake / Field Adjuster",
        "Case {case_id}: Automated damage inspection failed for {target}; please review the uploaded photograph manually.",
    ),
    "physics": (
        "Crash Scene Reconstruction Unit",
        "Case {case_id}: Automated skid-to-speed physics verification failed; please review scene measurements manually.",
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
    if "detect_gaps" not in state.completed_actions and state.action_outcomes.get("detect_gaps") != "COMPLETED":
        return ToolResult(
            ok=False,
            data={},
            status_label="MISSING_PREREQUISITE",
            outcome="FAILED",
            recoverable=False,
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
            outcome="SKIPPED",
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
        outcome="COMPLETED",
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
    if (
        "score_risk" in state.failed_actions
        or state.action_outcomes.get("score_risk") == "FAILED"
        or (
            "score_risk" not in state.completed_actions
            and state.action_outcomes.get("score_risk") != "COMPLETED"
            and not state.risk
        )
    ):
        return ToolResult(
            ok=False,
            data={},
            status_label="MISSING_PREREQUISITE",
            outcome="FAILED",
            recoverable=False,
            error="Cannot route case without deterministic risk scoring.",
        )
    if (
        "detect_gaps" in state.failed_actions
        or state.action_outcomes.get("detect_gaps") == "FAILED"
        or (
            "detect_gaps" not in state.completed_actions
            and state.action_outcomes.get("detect_gaps") != "COMPLETED"
        )
    ):
        return ToolResult(
            ok=False,
            data={},
            status_label="MISSING_PREREQUISITE",
            outcome="FAILED",
            recoverable=False,
            error="Cannot route case before gap detection completes.",
        )

    kwargs = compute_routing_inputs(state)
    routed = routing_engine.route_case(**kwargs)
    return ToolResult(
        ok=True,
        data={"route": routed.model_dump()},
        status_label="COMPLETED",
        outcome="COMPLETED",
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
            outcome="FAILED",
            recoverable=False,
            error=f"Unknown action: {action}",
        )
    try:
        return tool_fn(state)
    except Exception as exc:
        non_recoverable = isinstance(exc, (FileNotFoundError, ValueError, TypeError))
        return ToolResult(
            ok=False,
            data={},
            status_label="FAILED",
            outcome="FAILED",
            recoverable=not non_recoverable,
            error=f"{type(exc).__name__}: {exc}",
        )
