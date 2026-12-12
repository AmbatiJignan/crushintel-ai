from __future__ import annotations

import hashlib
from datetime import datetime, timezone
from typing import Any

from app.schemas.documents import DocumentResult, PersonStatement
from app.schemas.provenance import (
    AttributionRole,
    EvidenceRecord,
    EvidenceSourceLocation,
    normalize_attribution_group,
)
from app.schemas.vision import VisionObservation
from app.services import document_service
from app.services.forensic_solver import SkidToSpeedResult
from app.services.risk_engine import RiskScoreResult

VEHICLE_TO_PARTY: dict[str, str] = {
    "vehicle_a": "DRIVER_A",
    "vehicle_b": "DRIVER_B",
}


def utc_now_iso() -> str:
    """Return current UTC timestamp in ISO-8601 format."""
    return datetime.now(timezone.utc).isoformat()


def _sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _party_role(party: str) -> AttributionRole:
    if party in {"DRIVER_A", "DRIVER_B", "WITNESS"}:
        return "PARTY"
    if party in {"vehicle_a", "vehicle_b"}:
        return "VEHICLE"
    if party == "scene":
        return "SCENE"
    return "UNATTRIBUTED"


def merge_evidence_records(
    existing: list[EvidenceRecord],
    updates: list[EvidenceRecord],
) -> list[EvidenceRecord]:
    """Merge provenance records deterministically by evidence_id, preserving insertion order."""
    by_id: dict[str, EvidenceRecord] = {}
    order: list[str] = []
    for record in existing:
        if record.evidence_id not in by_id:
            order.append(record.evidence_id)
        by_id[record.evidence_id] = record
    for record in updates:
        if record.evidence_id not in by_id:
            order.append(record.evidence_id)
        by_id[record.evidence_id] = record
    return [by_id[eid] for eid in order]


def build_fir_provenance(
    case_input: dict[str, Any],
    result: DocumentResult,
    *,
    raw_text: str | None = None,
    timestamp: str | None = None,
) -> tuple[DocumentResult, list[EvidenceRecord]]:
    """Attach unique IDs and non-fabricated source locations to extracted FIR statements."""
    evidence = case_input.get("evidence") or {}
    source_file = str(evidence.get("fir_text_file") or "inline_fir_text")
    source_sha = evidence.get("fir_sha256")
    if not source_sha and raw_text:
        source_sha = _sha256_text(raw_text)

    explicit_pages = evidence.get("fir_page_numbers")
    default_page = evidence.get("fir_page_number")
    ts = timestamp or evidence.get("fir_timestamp") or utc_now_iso()

    updated_statements: list[PersonStatement] = []
    records: list[EvidenceRecord] = []
    party_counts: dict[str, int] = {}

    for stmt in result.statements:
        count = party_counts.get(stmt.party, 0) + 1
        party_counts[stmt.party] = count
        ev_id = stmt.evidence_id or f"ev_fir_{stmt.party}_{count}"

        page_number = stmt.page_number
        if page_number is None and isinstance(explicit_pages, dict):
            raw_page = explicit_pages.get(stmt.party)
            if isinstance(raw_page, int) and raw_page > 0:
                page_number = raw_page
        if page_number is None and isinstance(default_page, int) and default_page > 0:
            page_number = default_page

        updated_stmt = stmt.model_copy(
            update={
                "evidence_id": ev_id,
                "source_file": stmt.source_file or source_file,
                "page_number": page_number,
                "fact_nature": "DRIVER_ALLEGATION",
                "evidence_status": "EXTRACTED",
            }
        )
        updated_statements.append(updated_stmt)

        records.append(
            EvidenceRecord(
                evidence_id=ev_id,
                source_file=updated_stmt.source_file or source_file,
                evidence_type="FIR_STATEMENT",
                attribution=stmt.party,
                attribution_role=_party_role(stmt.party),
                fact_nature="DRIVER_ALLEGATION",
                source_location=EvidenceSourceLocation(
                    page_number=page_number,
                    quotation=stmt.source_quote,
                    input_source="document_service.extract_facts",
                ),
                evidence_status="EXTRACTED",
                verification_status=(
                    "VERIFIED_QUOTE" if stmt.quote_verified else "UNVERIFIED_QUOTE"
                ),
                timestamp=ts,
                record_version=f"prompt:{document_service.PROMPT_VERSION}",
                source_sha256=source_sha,
                summary=(
                    f"{stmt.party} FIR allegation"
                    + (
                        f" (claimed {stmt.claimed_speed_kmh} km/h)"
                        if stmt.claimed_speed_kmh is not None
                        else ""
                    )
                ),
            )
        )

    return result.model_copy(update={"statements": updated_statements}), records


def build_vision_provenance(
    case_input: dict[str, Any],
    observations: list[VisionObservation],
    *,
    timestamp: str | None = None,
) -> tuple[list[VisionObservation], list[EvidenceRecord]]:
    """Attach provenance to AI vision observations while keeping UNVERIFIED status."""
    photos = (case_input.get("evidence") or {}).get("photos") or []
    photo_by_label_and_id: dict[str, dict[str, Any]] = {}
    for idx, entry in enumerate(photos, start=1):
        if not isinstance(entry, dict):
            continue
        eid = str(entry.get("image_id") or "")
        if eid:
            photo_by_label_and_id[eid] = entry
        photo_by_label_and_id[f"__idx_{idx}"] = entry

    ts = timestamp or utc_now_iso()
    updated_obs: list[VisionObservation] = []
    records: list[EvidenceRecord] = []

    for idx, obs in enumerate(observations, start=1):
        meta = photo_by_label_and_id.get(obs.image_id) or photo_by_label_and_id.get(
            f"__idx_{idx}", {}
        )
        source_file = obs.source_file or str(meta.get("file") or obs.image_id)
        source_sha = meta.get("sha256")
        ev_id = obs.evidence_id or f"ev_photo_{obs.vehicle_label}_{obs.image_id}"
        obs_ts = obs.timestamp or ts

        cleaned = obs.model_copy(
            update={
                "evidence_id": ev_id,
                "source_file": source_file,
                "evidence_status": "OBSERVED",
                "status_label": "OBSERVED",
                "verification_status": "UNVERIFIED",
                "timestamp": obs_ts,
            }
        )
        updated_obs.append(cleaned)

        obs_summary = f"zone={obs.damage_zone}, severity={obs.severity}: {obs.description}"
        records.append(
            EvidenceRecord(
                evidence_id=ev_id,
                source_file=source_file,
                evidence_type="VEHICLE_PHOTO",
                attribution=obs.vehicle_label,
                attribution_role=_party_role(obs.vehicle_label),
                fact_nature="AI_OBSERVATION_UNVERIFIED",
                source_location=EvidenceSourceLocation(
                    image_id=obs.image_id,
                    observation_summary=obs_summary,
                    input_source="vision_service.analyze_image",
                ),
                evidence_status="OBSERVED",
                verification_status="UNVERIFIED",
                timestamp=obs_ts,
                record_version="vision-v1",
                source_sha256=source_sha,
                summary=f"{obs.vehicle_label} photo observation ({obs.damage_zone}, {obs.severity})",
            )
        )

    return updated_obs, records


def build_physics_provenance(
    case_input: dict[str, Any],
    physics: SkidToSpeedResult,
    *,
    timestamp: str | None = None,
) -> tuple[SkidToSpeedResult, list[EvidenceRecord]]:
    """Build MEASURED/UNAVAILABLE measurement record and CALCULATED physics record."""
    measurements = case_input.get("measurements") or {}
    meta = physics.measurement_metadata
    meas_id = str((meta.measurement_id if meta else None) or measurements.get("measurement_id") or "skid_mark_1")
    meas_source = str((meta.measurement_source if meta else None) or measurements.get("measurement_source") or measurements.get("input_source") or "case_input.measurements")
    meas_verif = str((meta.verification_status if meta else None) or measurements.get("verification_status") or "UNVERIFIED")
    ts = timestamp or measurements.get("timestamp") or utc_now_iso()

    raw_owner = measurements.get("skid_owner") or physics.vehicle_attributed
    attribution = str(raw_owner).strip() if raw_owner else "UNATTRIBUTED"
    norm_group = normalize_attribution_group(attribution)
    if norm_group in {"A", "B"} and str(attribution).upper().startswith("VEHICLE_"):
        attr_role: AttributionRole = "VEHICLE"
    elif norm_group in {"A", "B"} and str(attribution).upper().startswith("DRIVER_"):
        attr_role = "PARTY"
    else:
        attr_role = _party_role(attribution)

    records: list[EvidenceRecord] = []
    evidence_ids: list[str] = ["ev_meas_skid_1"]

    if physics.status == "COMPLETED" and physics.speed_range_kmh is not None:
        records.append(
            EvidenceRecord(
                evidence_id="ev_meas_skid_1",
                source_file=meas_source,
                evidence_type="SCENE_MEASUREMENT",
                attribution=attribution,
                attribution_role=attr_role,
                fact_nature="PHYSICAL_MEASUREMENT",
                source_location=EvidenceSourceLocation(
                    measurement_id=meas_id,
                    input_source=meas_source,
                ),
                evidence_status="MEASURED",
                verification_status=meas_verif,
                timestamp=ts,
                record_version="measurement-v1",
                summary=(
                    f"Measured skid mark {physics.skid_distance_m} m "
                    f"(owner={attribution}, method={(meta.measurement_method if meta else 'unspecified')})"
                ),
            )
        )
        sr = physics.speed_range_kmh
        records.append(
            EvidenceRecord(
                evidence_id="ev_phys_skid_1",
                source_file="forensic_solver.skid_to_speed",
                evidence_type="PHYSICS_CALCULATION",
                attribution=attribution,
                attribution_role=attr_role,
                fact_nature="DETERMINISTIC_CALCULATION",
                source_location=EvidenceSourceLocation(
                    measurement_id=meas_id,
                    input_source="forensic_solver.skid_to_speed",
                ),
                evidence_status="CALCULATED",
                verification_status="DETERMINISTIC",
                timestamp=ts,
                record_version="physics-v1",
                summary=(
                    f"Calculated skid-start speed {sr.low}-{sr.high} km/h "
                    f"(nominal {sr.nominal} km/h)"
                ),
            )
        )
        evidence_ids.append("ev_phys_skid_1")
    else:
        reason = physics.reason or "MISSING_MEASUREMENT"
        records.append(
            EvidenceRecord(
                evidence_id="ev_meas_skid_1",
                source_file=meas_source,
                evidence_type="SCENE_MEASUREMENT",
                attribution=attribution,
                attribution_role=attr_role,
                fact_nature="UNAVAILABLE",
                source_location=EvidenceSourceLocation(
                    measurement_id=meas_id,
                    input_source=meas_source,
                ),
                evidence_status="UNAVAILABLE",
                verification_status="UNAVAILABLE",
                timestamp=ts,
                record_version="measurement-v1",
                summary=f"Skid measurement unavailable ({reason})",
            )
        )

    updated_physics = physics.model_copy(update={"evidence_ids": evidence_ids})
    return updated_physics, records


def build_risk_provenance(
    case_input: dict[str, Any],
    risk_by_party: dict[str, RiskScoreResult],
    *,
    timestamp: str | None = None,
) -> tuple[dict[str, RiskScoreResult], list[EvidenceRecord]]:
    """Build provenance records for insurer records & dashcam events linked to risk indicators."""
    insurer_records = case_input.get("insurer_records") or {}
    dashcam_events = case_input.get("dashcam_events") or []
    ts = timestamp or utc_now_iso()

    records: list[EvidenceRecord] = []
    record_ids_by_party_source: dict[tuple[str, str], list[str]] = {}

    for party, rec in insurer_records.items():
        if not isinstance(rec, dict) or not rec:
            continue
        ev_id = f"ev_insurer_{party}"
        source_file = str(rec.get("source_file") or "case_input.insurer_records")
        rec_ts = rec.get("timestamp") or ts
        records.append(
            EvidenceRecord(
                evidence_id=ev_id,
                source_file=source_file,
                evidence_type="INSURER_RECORD",
                attribution=party,
                attribution_role=_party_role(party),
                fact_nature="EXTERNAL_RECORD",
                source_location=EvidenceSourceLocation(
                    record_id=ev_id,
                    input_source=source_file,
                ),
                evidence_status="EXTRACTED",
                verification_status="RECORD_SUPPLIED",
                timestamp=rec_ts,
                record_version=str(rec.get("record_version") or "insurer-v1"),
                summary=f"Insurer policy and claims history for {party}",
            )
        )
        record_ids_by_party_source.setdefault((party, "insurer_records"), []).append(ev_id)

    for idx, evt in enumerate(dashcam_events, start=1):
        if not isinstance(evt, dict):
            continue
        party = str(evt.get("party") or "UNKNOWN")
        confirmed_by = str(evt.get("confirmed_by") or "").strip()
        ev_id = f"ev_dashcam_{party}_{idx}"
        source_file = str(evt.get("source_file") or "case_input.dashcam_events")
        ev_ts = evt.get("timestamp") or ts
        records.append(
            EvidenceRecord(
                evidence_id=ev_id,
                source_file=source_file,
                evidence_type="DASHCAM_EVENT",
                attribution=party,
                attribution_role=_party_role(party),
                fact_nature=(
                    "HUMAN_VERIFIED_FACT" if confirmed_by else "EXTERNAL_RECORD"
                ),
                source_location=EvidenceSourceLocation(
                    record_id=f"{party}:{evt.get('event') or idx}",
                    input_source=(
                        f"{source_file} (confirmed_by={confirmed_by})"
                        if confirmed_by
                        else source_file
                    ),
                ),
                evidence_status="HUMAN_VERIFIED" if confirmed_by else "EXTRACTED",
                verification_status="CONFIRMED" if confirmed_by else "UNCONFIRMED",
                timestamp=ev_ts,
                record_version=str(evt.get("record_version") or "dashcam-v1"),
                summary=(
                    f"Dashcam event '{evt.get('event')}' for {party} "
                    + (f"(confirmed by {confirmed_by})" if confirmed_by else "(unconfirmed)")
                ),
            )
        )
        record_ids_by_party_source.setdefault((party, "dashcam_events"), []).append(ev_id)

    updated_risk: dict[str, RiskScoreResult] = {}
    for party, result in risk_by_party.items():
        new_included = [
            ind.model_copy(
                update={
                    "evidence_ids": list(
                        ind.evidence_ids
                        or record_ids_by_party_source.get((party, ind.source), [])
                    )
                }
            )
            for ind in result.included
        ]
        new_excluded = [
            ind.model_copy(
                update={
                    "evidence_ids": list(
                        ind.evidence_ids
                        or record_ids_by_party_source.get((party, ind.source), [])
                    )
                }
            )
            for ind in result.excluded
        ]
        updated_risk[party] = result.model_copy(
            update={"included": new_included, "excluded": new_excluded}
        )

    return updated_risk, records


def build_gap_provenance(
    gaps: list[Any],
    existing_records: list[EvidenceRecord],
    *,
    timestamp: str | None = None,
) -> tuple[list[Any], list[EvidenceRecord]]:
    """Ensure every EvidenceGap references an UNAVAILABLE provenance record."""
    ts = timestamp or utc_now_iso()
    by_id = {r.evidence_id: r for r in existing_records}
    updated_gaps: list[Any] = []
    new_records: list[EvidenceRecord] = []

    for gap in gaps:
        ev_id = f"ev_unavail_{gap.gap_id.lower()}"
        if gap.evidence_ids:
            updated_gaps.append(gap)
            continue

        if gap.category == "photos" and gap.party_or_vehicle:
            ev_type = "VEHICLE_PHOTO"
        elif gap.category in {"skid_length", "skid_owner"}:
            ev_type = "SCENE_MEASUREMENT"
        elif gap.category == "insurer_records":
            ev_type = "INSURER_RECORD"
        elif gap.category == "fir":
            ev_type = "FIR_STATEMENT"
        elif gap.category == "physics":
            ev_type = "PHYSICS_CALCULATION"
        else:
            ev_type = "SCENE_MEASUREMENT"

        attribution = str(gap.party_or_vehicle or "scene")
        if ev_id not in by_id:
            rec = EvidenceRecord(
                evidence_id=ev_id,
                source_file="UNAVAILABLE",
                evidence_type=ev_type,  # type: ignore[arg-type]
                attribution=attribution,
                attribution_role=_party_role(attribution),
                fact_nature="UNAVAILABLE",
                source_location=EvidenceSourceLocation(
                    record_id=gap.gap_id,
                    input_source="detect_gaps",
                ),
                evidence_status="UNAVAILABLE",
                verification_status="UNAVAILABLE",
                timestamp=ts,
                record_version="v1",
                summary=gap.description,
            )
            new_records.append(rec)
            by_id[ev_id] = rec
        updated_gaps.append(gap.model_copy(update={"evidence_ids": [ev_id]}))

    return updated_gaps, new_records
