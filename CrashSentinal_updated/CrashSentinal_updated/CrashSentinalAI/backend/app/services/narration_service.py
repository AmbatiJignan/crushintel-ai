from __future__ import annotations

import asyncio
import concurrent.futures
import hashlib
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import edge_tts

from app.agents.run_store import atomic_write_bytes
from app.agents.state import AgentRun
from app.config import settings
from app.errors import AppError
from app.schemas.narration import NarrationRecord

_SAFE_CASE_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]*$")

_SPOKEN_PARTIES: dict[str, str] = {
    "DRIVER_A": "Driver A",
    "DRIVER_B": "Driver B",
    "VEHICLE_A": "Vehicle A",
    "VEHICLE_B": "Vehicle B",
    "vehicle_a": "Vehicle A",
    "vehicle_b": "Vehicle B",
    "WITNESS": "an independent witness",
    "UNKNOWN": "an unidentified party",
    "scene": "the accident scene",
}

_SPOKEN_ZONES: dict[str, str] = {
    "front_bumper": "front bumper",
    "rear_bumper": "rear bumper",
    "left_front": "left front quarter",
    "right_front": "right front quarter",
    "left_door": "left side door",
    "right_door": "right side door",
    "left_rear": "left rear quarter",
    "right_rear": "right rear quarter",
    "roof": "roof structure",
    "unclear": "an unclear exterior area",
    "none_visible": "no visible exterior damage",
}

_SPOKEN_ROUTES: dict[str, str] = {
    "ROUTE_TO_SIU_ADJUSTER": "escalation to a Special Investigations Unit adjuster for detailed review",
    "STANDARD_ADJUSTER_REVIEW": "assignment to a standard claims adjuster for manual verification",
    "RECOMMEND_FAST_TRACK_SETTLEMENT_REVIEW": "fast-track settlement review, subject to human adjuster sign-off",
}

_SPOKEN_INDICATORS: dict[str, str] = {
    "POLICY_NEW": "a newly bound policy shortly before the incident",
    "PRIOR_REAR_END_CLAIMS": "multiple prior rear-end claims within twenty-four months",
    "ABRUPT_STOP_NO_HAZARD": "an abrupt stop without hazard lights",
    "PRE_EXISTING_DAMAGE": "potential pre-existing exterior damage",
}


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _spoken_case_id(case_id: str) -> str:
    return case_id.replace("_", " ").replace("-", " ")


def _spoken_party(party: str | None) -> str:
    if not party:
        return "an unconfirmed party"
    return _SPOKEN_PARTIES.get(party, party.replace("_", " "))


def _spoken_zone(zone: str | None) -> str:
    if not zone:
        return "an unspecified area"
    return _SPOKEN_ZONES.get(zone, zone.replace("_", " "))


def validate_safe_case_id(case_id: str) -> str:
    """Validate case_id strictly against path traversal before building audio file paths."""
    cleaned = case_id.strip() if case_id else ""
    if (
        not cleaned
        or ".." in cleaned
        or "/" in cleaned
        or "\\" in cleaned
        or "\x00" in cleaned
        or not _SAFE_CASE_ID_RE.fullmatch(cleaned)
    ):
        raise AppError(
            status_code=400,
            error_code="INVALID_CASE_ID",
            message="Invalid case identifier for audio narration.",
        )
    return cleaned


def case_audio_path(case_id: str, *, audio_dir: Path | None = None) -> Path:
    """Return the dedicated MP3 path belonging exclusively to case_id."""
    safe_id = validate_safe_case_id(case_id)
    target_dir = (audio_dir if audio_dir is not None else settings.audio_dir).resolve()
    candidate = (target_dir / f"{safe_id}.mp3").resolve()
    if not candidate.is_relative_to(target_dir):
        raise AppError(
            status_code=400,
            error_code="INVALID_CASE_ID",
            message="Invalid audio path for case.",
        )
    return candidate


def _extract_case_context(case_input: dict[str, Any]) -> dict[str, str | None]:
    """Pull optional case location, type, date, and weather cleanly if present."""
    location = case_input.get("location") or case_input.get("accident_location")
    accident_type = case_input.get("accident_type") or case_input.get("title")
    incident_date = (
        case_input.get("incident_date")
        or case_input.get("accident_date")
        or case_input.get("timestamp")
    )
    weather = case_input.get("weather") or case_input.get("weather_condition")
    return {
        "location": str(location).strip() if location else None,
        "accident_type": str(accident_type).strip() if accident_type else None,
        "incident_date": str(incident_date).strip() if incident_date else None,
        "weather": str(weather).strip() if weather else None,
    }


def generate_narration_script(run: AgentRun) -> str:
    """Build a natural, spoken forensic investigator briefing strictly from actual run data."""
    case_input = run.case_input or {}
    ctx = _extract_case_context(case_input)
    spoken_id = _spoken_case_id(run.case_id)
    origin_raw = str(case_input.get("data_origin") or "SYNTHETIC").upper()
    origin_spoken = (
        "user-supplied demonstration case"
        if origin_raw == "USER_SUPPLIED"
        else "synthetic demonstration case"
    )
    road_cond = str(
        (run.physics.road_condition if run.physics else None)
        or case_input.get("road_condition")
        or ""
    ).strip()

    # A. Case Introduction
    intro_parts = [
        f"Forensic investigation briefing for Case {spoken_id}, classified as a {origin_spoken}.",
    ]
    if ctx["accident_type"]:
        intro_parts.append(f"Case title or incident type is listed as {ctx['accident_type']}.")
    else:
        intro_parts.append("No specific accident category label was supplied in the case header.")
    if ctx["location"]:
        intro_parts.append(f"The documented location is {ctx['location']}.")
    else:
        intro_parts.append("No geographic accident location was provided in the structured case metadata.")
    if ctx["incident_date"]:
        intro_parts.append(f"The recorded date and time is {ctx['incident_date']}.")
    else:
        intro_parts.append("Incident date and time are not available in the case header.")

    # B. Accident Description
    desc_parts = ["Accident description."]
    statements = run.facts.statements if (run.facts and run.facts.statements) else []
    involved_parties = [_spoken_party(s.party) for s in statements]
    if involved_parties:
        desc_parts.append(
            "Statements on record involve " + " and ".join(involved_parties) + "."
        )
    else:
        desc_parts.append(
            "No verified driver or witness statements were extracted from the First Information Report."
        )

    if road_cond:
        desc_parts.append(f"The reported road surface condition is {road_cond.lower()}.")
    else:
        desc_parts.append("Road surface condition is unavailable or unstated.")

    if ctx["weather"]:
        desc_parts.append(f"Recorded weather condition is {ctx['weather']}.")
    else:
        desc_parts.append("Weather condition data was not supplied.")

    for stmt in statements:
        party_name = _spoken_party(stmt.party)
        clauses: list[str] = []
        if stmt.signal_claim:
            clauses.append(f"stated traffic signal status of {stmt.signal_claim.lower()}")
        if stmt.claimed_speed_kmh is not None:
            ref_txt = (
                "before braking"
                if stmt.speed_reference == "BEFORE_BRAKING"
                else ("at impact" if stmt.speed_reference == "AT_IMPACT" else "with an unspecified timing reference")
            )
            clauses.append(f"claimed a speed of {stmt.claimed_speed_kmh:g} kilometres per hour {ref_txt}")
        if stmt.brake_point_m is not None:
            clauses.append(f"reported braking {stmt.brake_point_m:g} metres prior to impact")
        if stmt.own_vehicle_zone:
            clauses.append(f"described impact to their own {_spoken_zone(stmt.own_vehicle_zone)}")
        if stmt.other_vehicle_zone:
            clauses.append(f"and contact with the other vehicle's {_spoken_zone(stmt.other_vehicle_zone)}")
        if clauses:
            desc_parts.append(f"{party_name} " + ", ".join(clauses) + ".")

    # C. Evidence Analysis
    ev_parts = ["Evidence analysis."]
    photos = (case_input.get("evidence") or {}).get("photos") or []
    if not photos and not run.observations:
        ev_parts.append("No vehicle or scene photographs were uploaded for visual damage analysis.")
    elif run.observations:
        obs_sentences: list[str] = []
        for obs in run.observations:
            v_name = _spoken_party(obs.vehicle_label)
            obs_sentences.append(
                f"For {v_name}, automated vision inspection noted preliminary unverified {obs.severity} damage "
                f"centered on the {_spoken_zone(obs.damage_zone)}"
            )
        ev_parts.append(". ".join(obs_sentences) + ". All automated visual labels remain unverified until reviewed.")
    else:
        ev_parts.append("Photographs were listed in the case, but automated visual inspection did not produce completed observations.")

    if statements:
        verified_count = sum(1 for s in statements if s.quote_verified)
        ev_parts.append(
            f"Document extraction captured {len(statements)} statement entries, "
            f"with {verified_count} matched verbatim against the source text."
        )

    if run.damage_matches:
        for dm in run.damage_matches:
            v_name = _spoken_party(dm.vehicle_label)
            if dm.status != "COMPLETED":
                ev_parts.append(
                    f"Damage comparison for {v_name} could not be completed because photography was unavailable or failed inspection."
                )
            elif dm.match == "FULL":
                ev_parts.append(
                    f"Damage comparison for {v_name} aligns fully between the written report and visual inspection on the {_spoken_zone(dm.vision_zone)}."
                )
            elif dm.match == "PARTIAL":
                ev_parts.append(
                    f"Damage comparison for {v_name} shows a partial zone discrepancy between the reported {_spoken_zone(dm.fir_zone)} and the observed {_spoken_zone(dm.vision_zone)}."
                )
            else:
                ev_parts.append(
                    f"Damage comparison for {v_name} shows a direct mismatch between the reported {_spoken_zone(dm.fir_zone)} and observed {_spoken_zone(dm.vision_zone)}."
                )

    # D. Forensic Investigation
    forensic_parts = ["Forensic physics and validation findings."]
    phys = run.physics
    if phys is None:
        forensic_parts.append("Skid-to-speed physics analysis was not executed.")
    elif phys.status == "NOT_RUN":
        forensic_parts.append(
            f"Skid-to-speed physics calculation was intentionally skipped because critical inputs were missing, "
            f"specifically {str(phys.reason or 'unspecified measurement details').lower().replace('_', ' ')}."
        )
    elif phys.speed_range_kmh is not None:
        sr = phys.speed_range_kmh
        v_name = _spoken_party(phys.vehicle_attributed)
        fric_txt = (
            "measured road friction coefficients"
            if phys.friction_source == "MEASURED"
            else f"assumed {phys.road_condition or 'standard'} road friction bounds"
        )
        forensic_parts.append(
            f"Using {v_name}'s measured skid distance of {phys.skid_distance_m:g} metres with {fric_txt}, "
            f"the deterministic solver estimated speed at the start of the measured skid between "
            f"{sr.low:g} and {sr.high:g} kilometres per hour, with a nominal value of {sr.nominal:g} kilometres per hour."
        )
        forensic_parts.append(
            "Note that anti-lock braking systems may shorten visible marks, and this estimate reflects speed at skid onset rather than impact speed."
        )

    if run.findings:
        for finding in run.findings:
            p_name = _spoken_party(finding.party)
            if finding.kind == "SPEED_CONFLICT":
                forensic_parts.append(
                    f"Comparison flagged a speed inconsistency for {p_name}: the claimed speed of "
                    f"{finding.claimed_speed_kmh:g} kilometres per hour falls outside the calculated skid-start range."
                )
            elif finding.kind == "SPEED_CONSISTENT":
                forensic_parts.append(
                    f"Comparison found {p_name}'s claimed speed consistent with the calculated skid-start range."
                )
            else:
                forensic_parts.append(
                    f"Speed claim comparison for {p_name} remained undetermined because the claim reference, quote verification, attribution, or skid measurement was incompatible or missing."
                )
    else:
        forensic_parts.append("No quantitative speed comparisons were completed for this case.")

    if run.critic_issues:
        forensic_parts.append(
            f"Internal critic validation noted {len(run.critic_issues)} unresolved check item requiring human attention."
        )
    else:
        forensic_parts.append("Internal consistency critic validation passed across completed modules.")

    # E. Fraud and Anomaly Assessment
    anomaly_parts = ["Risk indicator and anomaly review."]
    risks = run.risk or {}
    elevated_descriptions: list[str] = []
    unconfirmed_cues: list[str] = []
    for party, r_res in risks.items():
        p_name = _spoken_party(party)
        for ind in r_res.included:
            desc = _SPOKEN_INDICATORS.get(ind.id, ind.id.lower().replace("_", " "))
            elevated_descriptions.append(f"{p_name} carries a confirmed indicator for {desc}")
        for ind in r_res.excluded:
            if ind.reason == "STATUS_UNCONFIRMED":
                desc = _SPOKEN_INDICATORS.get(ind.id, ind.id.lower().replace("_", " "))
                unconfirmed_cues.append(f"{p_name} has an unconfirmed cue for {desc} pending human review")
        anomaly_parts.append(f"{p_name} has a deterministic indicator score of {r_res.score} out of 90.")

    if elevated_descriptions:
        anomaly_parts.append(". ".join(elevated_descriptions) + ".")
    if unconfirmed_cues:
        anomaly_parts.append(". ".join(unconfirmed_cues) + ".")
    anomaly_parts.append(
        "Risk indicator scores reflect documentary cues rather than statistical fraud probability or proven liability."
    )

    if run.gaps:
        gap_descs = [g.description.rstrip(".") for g in run.gaps[:5]]
        anomaly_parts.append(
            f"Missing evidence items identified: {'; '.join(gap_descs)}."
        )
    else:
        anomaly_parts.append("No missing critical evidence gaps were flagged.")

    # F. Final Investigation Verdict
    verdict_parts = ["Final investigation outcome and recommendations."]
    status_spoken = (
        "completed all required modules"
        if run.status == "COMPLETED"
        else ("completed partially with preserved findings" if run.status == "PARTIAL" else "encountered a critical module failure")
    )
    verdict_parts.append(f"The investigation run {status_spoken}.")
    if run.route is not None:
        route_spoken = _SPOKEN_ROUTES.get(run.route.route, run.route.route.lower().replace("_", " "))
        verdict_parts.append(f"Recommended claim routing is {route_spoken}.")
    else:
        verdict_parts.append("No automated routing recommendation could be issued.")

    verdict_parts.append(
        "No automated fault percentage is assigned by CrashSentinelAI; fault determination must be made by a qualified human investigator."
    )
    verdict_parts.append(
        "Human review is mandatory before any claim decision or settlement action."
    )
    if run.drafted_requests:
        verdict_parts.append(
            f"The investigator has prepared {len(run.drafted_requests)} follow-up evidence request drafts for the handling officer."
        )

    sections = [
        " ".join(intro_parts),
        " ".join(desc_parts),
        " ".join(ev_parts),
        " ".join(forensic_parts),
        " ".join(anomaly_parts),
        " ".join(verdict_parts),
    ]
    return "\n\n".join(sections)


async def _edge_tts_stream(
    text: str,
    voice: str,
    rate: str,
) -> tuple[bytes, float | None]:
    communicate = edge_tts.Communicate(text=text, voice=voice, rate=rate)
    audio_buf = bytearray()
    max_end_100ns = 0
    async for chunk in communicate.stream():
        chunk_type = chunk.get("type")
        if chunk_type == "audio":
            data = chunk.get("data")
            if isinstance(data, (bytes, bytearray)):
                audio_buf.extend(data)
        elif chunk_type in {"WordBoundary", "SentenceBoundary"}:
            offset = int(chunk.get("offset") or 0)
            dur = int(chunk.get("duration") or 0)
            end = offset + dur
            if end > max_end_100ns:
                max_end_100ns = end

    if not audio_buf:
        raise RuntimeError("TTS service returned zero audio bytes.")

    duration_s = round(max_end_100ns / 10_000_000.0, 2) if max_end_100ns > 0 else None
    return bytes(audio_buf), duration_s


def synthesize_speech(
    text: str,
    output_path: Path,
    *,
    voice: str | None = None,
    rate: str | None = None,
) -> tuple[int, float | None]:
    """Synthesize spoken MP3 audio using edge-tts and write atomically to output_path."""
    if not text or not text.strip():
        raise ValueError("Narration script must not be empty.")
    active_voice = (voice or settings.tts_voice).strip()
    active_rate = (rate or settings.tts_rate).strip()

    def _run_coro() -> tuple[bytes, float | None]:
        return asyncio.run(_edge_tts_stream(text, active_voice, active_rate))

    try:
        asyncio.get_running_loop()
        # Running inside an active event loop (e.g. FastAPI async/worker context): run in helper thread
        with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
            audio_bytes, duration_s = pool.submit(_run_coro).result(timeout=60)
    except RuntimeError:
        audio_bytes, duration_s = _run_coro()

    atomic_write_bytes(output_path, audio_bytes, raise_on_error=True)
    return len(audio_bytes), duration_s


def generate_case_narration(
    run: AgentRun,
    *,
    audio_dir: Path | None = None,
    force: bool = False,
    voice: str | None = None,
    rate: str | None = None,
) -> NarrationRecord:
    """Generate and persist case-specific voice narration without breaking investigation results."""
    safe_id = validate_safe_case_id(run.case_id)
    active_voice = (voice or settings.tts_voice).strip()
    active_rate = (rate or settings.tts_rate).strip()
    script = generate_narration_script(run)
    script_hash = hashlib.sha256(script.encode("utf-8")).hexdigest()
    target_path = case_audio_path(safe_id, audio_dir=audio_dir)

    if not settings.enable_voice_narration and not force:
        return NarrationRecord(
            case_id=safe_id,
            run_id=run.run_id,
            status="SKIPPED",
            voice=active_voice,
            rate=active_rate,
            script=script,
            script_sha256=script_hash,
            error="Voice narration disabled by configuration.",
            attempts=run.narration.attempts if run.narration else 0,
        )

    existing = run.narration
    if (
        not force
        and existing is not None
        and existing.status == "COMPLETED"
        and existing.script_sha256 == script_hash
        and target_path.is_file()
    ):
        return existing

    prev_attempts = existing.attempts if existing is not None else 0
    try:
        size_bytes, duration_s = synthesize_speech(
            script,
            target_path,
            voice=active_voice,
            rate=active_rate,
        )
    except Exception as exc:
        return NarrationRecord(
            case_id=safe_id,
            run_id=run.run_id,
            status="FAILED",
            voice=active_voice,
            rate=active_rate,
            script=script,
            script_sha256=script_hash,
            audio_file=None,
            audio_url=None,
            duration_seconds=None,
            size_bytes=None,
            generated_at=_utc_now_iso(),
            error=f"Audio generation failed ({type(exc).__name__}): {exc}",
            attempts=prev_attempts + 1,
        )

    return NarrationRecord(
        case_id=safe_id,
        run_id=run.run_id,
        status="COMPLETED",
        voice=active_voice,
        rate=active_rate,
        script=script,
        script_sha256=script_hash,
        audio_file=f"{safe_id}.mp3",
        audio_url=f"/api/runs/{safe_id}/audio",
        mime_type="audio/mpeg",
        duration_seconds=duration_s,
        size_bytes=size_bytes,
        generated_at=_utc_now_iso(),
        error=None,
        attempts=prev_attempts + 1,
    )
