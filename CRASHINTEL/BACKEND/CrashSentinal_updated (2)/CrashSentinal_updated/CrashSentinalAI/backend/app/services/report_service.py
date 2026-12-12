import base64
import hashlib
import io
import json
import math
import re
from collections.abc import Mapping, Sequence
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fpdf import FPDF
from pypdf import PdfReader

from app.agents.state import AgentRun
from app.agents.tools import resolve_case_file_path
from app.services.risk_engine import INDICATOR_WEIGHTS

REPORT_TITLE = "Adjuster-Ready Preliminary Reconstruction Report"
ORIGINAL_LANGUAGE_NOTE = "Original-language quote omitted from this PDF; see the source document."
ROUTE_RECOMMENDATION_SENTENCE = (
    "This is a recommendation for a human reviewer. No claim decision has been made."
)
PHYSICS_FORMULA_TEXT = "v = sqrt(2 * mu * g * d) * 3.6  (g = 9.8 m/s^2, d in m, v in km/h)"


class ReportIntegrityError(Exception):
    """Raised when pypdf verification finds missing or mismatched values in a generated PDF."""


def sanitize_latin1(value: Any) -> tuple[str, bool]:
    """Replace non-Latin-1 and unsupported control characters with '?' for fpdf2 core fonts."""
    if value is None:
        return "", False
    text = str(value).replace("\r\n", "\n").replace("\r", "\n")
    out: list[str] = []
    had_non_latin = False
    for ch in text:
        if ch in ("\n", "\t"):
            out.append(ch)
            continue
        code = ord(ch)
        if code < 32 or (127 <= code <= 159) or code > 255:
            out.append("?")
            had_non_latin = True
            continue
        out.append(ch)
    return "".join(out), had_non_latin


def _fmt_num(value: float | int | None) -> str:
    if value is None:
        return "N/A"
    if isinstance(value, bool):
        return str(value)
    if isinstance(value, int):
        return str(value)
    return str(float(value))


def _coerce_run_and_extras(
    run: AgentRun | Mapping[str, Any],
    audit_entries: Sequence[Any] | None,
    review_history: Sequence[Any] | None,
) -> tuple[AgentRun, list[Any], list[Any]]:
    resolved_audit = list(audit_entries) if audit_entries is not None else []
    resolved_history = list(review_history) if review_history is not None else []

    if isinstance(run, AgentRun):
        if not resolved_audit:
            extra_audit = (run.case_input or {}).get("audit_entries")
            if isinstance(extra_audit, list):
                resolved_audit = list(extra_audit)
        if not resolved_history:
            extra_history = (run.case_input or {}).get("review_history")
            if isinstance(extra_history, list):
                resolved_history = list(extra_history)
        return run, resolved_audit, resolved_history

    if isinstance(run, Mapping):
        if not resolved_audit:
            raw_audit = run.get("audit_entries")
            if isinstance(raw_audit, list):
                resolved_audit = list(raw_audit)
            else:
                ci = run.get("case_input")
                if isinstance(ci, Mapping) and isinstance(ci.get("audit_entries"), list):
                    resolved_audit = list(ci["audit_entries"])
        if not resolved_history:
            raw_hist = run.get("review_history")
            if isinstance(raw_hist, list):
                resolved_history = list(raw_hist)
            else:
                ci = run.get("case_input")
                if isinstance(ci, Mapping) and isinstance(ci.get("review_history"), list):
                    resolved_history = list(ci["review_history"])
        return AgentRun.model_validate(dict(run)), resolved_audit, resolved_history

    raise TypeError("run must be an AgentRun or mapping")


def _compute_file_sha256(raw_path: str) -> str:
    resolved = resolve_case_file_path(raw_path)
    if not resolved.is_file():
        return "UNAVAILABLE (file not found)"
    digest = hashlib.sha256()
    with resolved.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _collect_evidence_inventory(case_input: Mapping[str, Any]) -> list[dict[str, str]]:
    evidence = case_input.get("evidence")
    if not isinstance(evidence, Mapping):
        return []

    items: list[dict[str, str]] = []
    fir_file = evidence.get("fir_text_file")
    fir_text = evidence.get("fir_text")
    if fir_file:
        raw_str = str(fir_file).strip()
        items.append(
            {
                "name": Path(raw_str).name or raw_str,
                "kind": "document (FIR text)",
                "sha256": _compute_file_sha256(raw_str),
            }
        )
    elif fir_text:
        items.append(
            {
                "name": "inline_fir_text.txt",
                "kind": "document (FIR text)",
                "sha256": hashlib.sha256(str(fir_text).encode("utf-8")).hexdigest(),
            }
        )

    photos = evidence.get("photos")
    if isinstance(photos, list):
        for entry in photos:
            if not isinstance(entry, Mapping):
                continue
            photo_file = str(entry.get("file") or "").strip()
            if not photo_file:
                continue
            vehicle_label = str(entry.get("vehicle_label") or "scene").strip()
            items.append(
                {
                    "name": Path(photo_file).name or photo_file,
                    "kind": f"image ({vehicle_label})",
                    "sha256": _compute_file_sha256(photo_file),
                }
            )
    return items


class _ReconstructionReportPDF(FPDF):
    """Fixed-template Latin-1 safe PDF builder with per-page footer."""

    def __init__(self, case_id: str) -> None:
        super().__init__(orientation="P", unit="mm", format="A4")
        self.case_id_label, _ = sanitize_latin1(case_id)
        self.alias_nb_pages()
        self.set_margins(15, 15, 15)
        self.set_auto_page_break(auto=True, margin=20)
        self.add_page()

    def header(self) -> None:
        if self.page_no() > 1:
            self.set_font("Helvetica", "I", 8)
            self.set_text_color(100, 100, 100)
            line, _ = sanitize_latin1(f"{REPORT_TITLE} | Case: {self.case_id_label}")
            self.cell(0, 6, line, new_x="LMARGIN", new_y="NEXT")
            self.set_text_color(0, 0, 0)
            self.ln(1)

    def footer(self) -> None:
        self.set_y(-15)
        self.set_font("Helvetica", "I", 8)
        self.set_text_color(90, 90, 90)
        footer_text, _ = sanitize_latin1(
            f"Case: {self.case_id_label} | Preliminary - not a legal finding | Page {self.page_no()} of {{nb}}"
        )
        self.cell(0, 8, footer_text, align="C")
        self.set_text_color(0, 0, 0)

    def write_line(
        self,
        text: str,
        *,
        style: str = "",
        size: int = 9,
        line_height: float = 5.0,
        indent_mm: float = 0.0,
    ) -> bool:
        """Sanitize text to Latin-1 and write a wrapped line without overflowing margins."""
        clean, had_non_latin = sanitize_latin1(text)
        self.set_x(self.l_margin + indent_mm)
        self.set_font("Helvetica", style, size)
        width = max(self.epw - indent_mm, 20.0)
        self.multi_cell(width, line_height, clean, wrapmode="WORD")
        return had_non_latin

    def write_section_heading(self, title: str) -> None:
        if self.get_y() > 260:
            self.add_page()
        self.ln(2.5)
        self.set_x(self.l_margin)
        self.set_font("Helvetica", "B", 11)
        self.set_text_color(20, 45, 90)
        clean, _ = sanitize_latin1(title)
        self.multi_cell(self.epw, 6, clean, wrapmode="WORD")
        y = self.get_y()
        self.set_draw_color(180, 190, 210)
        self.line(self.l_margin, y, self.w - self.r_margin, y)
        self.set_text_color(0, 0, 0)
        self.ln(2)


def _format_audit_entry(entry: Any) -> str:
    if isinstance(entry, Mapping):
        data = dict(entry)
    elif hasattr(entry, "model_dump"):
        data = entry.model_dump(mode="json")
    else:
        return str(entry)

    timestamp = data.get("timestamp") or "N/A"
    actor = data.get("actor") or data.get("reviewer") or "unknown"
    action = data.get("action") or data.get("event") or "ENTRY"
    parts = [f"[{timestamp}] actor={actor} action={action}"]
    if "before" in data:
        parts.append(f"before={json.dumps(data['before'], ensure_ascii=True, sort_keys=True)}")
    if "after" in data:
        parts.append(f"after={json.dumps(data['after'], ensure_ascii=True, sort_keys=True)}")
    if data.get("notes") or data.get("comment") or data.get("reason"):
        note = data.get("notes") or data.get("comment") or data.get("reason")
        parts.append(f"note={note}")
    return " | ".join(parts)


def _excluded_status_from_reason(reason: str) -> str:
    if reason == "STATUS_UNCONFIRMED":
        return "UNCONFIRMED"
    if reason == "STATUS_REJECTED":
        return "REJECTED"
    return "EXCLUDED"


def _decode_screenshot_bytes(data_url: str) -> bytes | None:
    """Decode a base64 PNG/JPEG data URL and verify image magic bytes."""
    if not data_url or not isinstance(data_url, str):
        return None
    raw = data_url.strip()
    if "," in raw and raw.lower().startswith("data:image/"):
        _, b64_part = raw.split(",", 1)
    else:
        b64_part = raw
    try:
        decoded = base64.b64decode(b64_part, validate=True)
    except Exception:
        return None
    if len(decoded) > 5 * 1024 * 1024:
        return None
    if decoded.startswith(b"\x89PNG\r\n\x1a\n") or decoded.startswith(b"\xff\xd8\xff"):
        return decoded
    return None


def _render_pdf_bytes(
    run: AgentRun,
    *,
    audit_entries: Sequence[Any] | None = None,
    review_history: Sequence[Any] | None = None,
    generated_at: datetime | str | None = None,
    reconstruction: Any = None,
    screenshots: Sequence[Mapping[str, Any]] | None = None,
) -> bytes:
    parsed_run, resolved_audit, resolved_history = _coerce_run_and_extras(
        run, audit_entries, review_history
    )
    case_input = parsed_run.case_input or {}
    run_id = parsed_run.run_id or f"{parsed_run.case_id}_saved"
    data_origin = str(case_input.get("data_origin") or "SYNTHETIC").strip() or "SYNTHETIC"

    if isinstance(generated_at, datetime):
        gen_ts = generated_at.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
    elif isinstance(generated_at, str) and generated_at.strip():
        gen_ts = generated_at.strip()
    else:
        gen_ts = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")

    pdf = _ReconstructionReportPDF(parsed_run.case_id)

    # Title & Section a: Header
    pdf.set_font("Helvetica", "B", 15)
    pdf.set_text_color(15, 35, 75)
    pdf.set_x(pdf.l_margin)
    pdf.multi_cell(pdf.epw, 8, sanitize_latin1(REPORT_TITLE)[0], wrapmode="WORD")
    pdf.set_text_color(0, 0, 0)
    pdf.ln(1)

    pdf.set_fill_color(240, 244, 250)
    pdf.set_x(pdf.l_margin)
    pdf.set_font("Helvetica", "B", 9)
    if data_origin.upper() == "USER_UPLOADED":
        origin_banner = "DATA ORIGIN: USER-UPLOADED CASE EVIDENCE | STATUS: PRELIMINARY - HUMAN REVIEW REQUIRED"
    else:
        origin_banner = f"DATA ORIGIN: {data_origin} / PUBLIC-SAMPLE DEMO DATA | STATUS: PRELIMINARY - HUMAN REVIEW REQUIRED"
    badge_line, _ = sanitize_latin1(origin_banner)
    pdf.multi_cell(pdf.epw, 6, badge_line, fill=True, wrapmode="WORD")
    pdf.ln(1)

    pdf.write_line(f"Case ID: {parsed_run.case_id}")
    pdf.write_line(f"Run ID: {run_id}")
    pdf.write_line(f"Generated: {gen_ts}")
    pdf.write_line(f"Agent Run Status: {parsed_run.status}")
    if parsed_run.error:
        pdf.write_line(f"Run Error: {parsed_run.error}")

    # Section b: Evidence inventory
    pdf.write_section_heading("Evidence Inventory")
    evidence_items = _collect_evidence_inventory(case_input)
    if not evidence_items:
        pdf.write_line("No evidence files listed in case input.")
    else:
        for item in evidence_items:
            pdf.write_line(
                f"- {item['name']} | kind={item['kind']} | sha256={item['sha256']}",
                indent_mm=2,
            )

    # Synthetic Inputs (no source file)
    pdf.write_section_heading("Synthetic Inputs (no source file)")
    pdf.write_line(
        "Note: The inputs below are synthetic demonstration inputs entered directly in the case file "
        "without attached insurer records, dashcam video files, or field survey documents.",
        style="I",
    )
    insurer_records = case_input.get("insurer_records")
    if isinstance(insurer_records, Mapping) and insurer_records:
        pdf.write_line("Insurer Records (demonstration inputs):", style="B")
        for party, rec in insurer_records.items():
            if isinstance(rec, Mapping) and rec:
                kv_str = ", ".join(f"{k}={v}" for k, v in rec.items())
            else:
                kv_str = "not stated"
            pdf.write_line(f"- {party}: {kv_str}", indent_mm=2)
    else:
        pdf.write_line("Insurer Records (demonstration inputs): None supplied.")

    dashcam_events = case_input.get("dashcam_events")
    if isinstance(dashcam_events, list) and dashcam_events:
        pdf.write_line("Dashcam Events (demonstration inputs):", style="B")
        for evt in dashcam_events:
            if not isinstance(evt, Mapping):
                continue
            evt_party = evt.get("party") or "unknown"
            evt_name = evt.get("event") or "unknown"
            confirmed_by = str(evt.get("confirmed_by") or "").strip()
            if confirmed_by:
                note = f"entered by {confirmed_by}; no video file attached"
            else:
                note = "unconfirmed; no video file attached"
            pdf.write_line(f"- {evt_party}: {evt_name} ({note})", indent_mm=2)
    else:
        pdf.write_line("Dashcam Events (demonstration inputs): None supplied.")

    measurements = case_input.get("measurements") or {}
    skid_len = measurements.get("skid_length_m")
    skid_owner = measurements.get("skid_owner")
    skid_len_str = f"{_fmt_num(skid_len)} m" if skid_len is not None else "not stated"
    skid_owner_str = str(skid_owner).strip() if skid_owner else "not stated"
    pdf.write_line(
        f"Scene Measurement (demonstration input): skid_length_m={skid_len_str}, "
        f"skid_owner={skid_owner_str} (entered in case file)"
    )

    # Section c: Extracted facts and observations
    pdf.write_section_heading("Extracted Facts and Observations")
    if parsed_run.facts is None or not parsed_run.facts.statements:
        pdf.write_line("[EXTRACTED] No FIR statements extracted.")
    else:
        for stmt in parsed_run.facts.statements:
            pdf.write_line(
                f"[EXTRACTED] Party: {stmt.party} | Language: {stmt.source_language} | Quote Verified: {stmt.quote_verified}",
                style="B",
            )
            if stmt.claimed_speed_kmh is not None:
                pdf.write_line(
                    f"Claimed Speed ({stmt.party}): {_fmt_num(stmt.claimed_speed_kmh)} km/h "
                    f"(unit_stated={stmt.speed_unit_stated}, reference={stmt.speed_reference})",
                    indent_mm=4,
                )
            else:
                pdf.write_line(
                    f"Claimed Speed ({stmt.party}): Not stated (unit_stated={stmt.speed_unit_stated}, reference={stmt.speed_reference})",
                    indent_mm=4,
                )
            if stmt.brake_point_m is not None:
                pdf.write_line(
                    f"Brake Point: {_fmt_num(stmt.brake_point_m)} m (unit_stated={stmt.brake_unit_stated})",
                    indent_mm=4,
                )
            if stmt.signal_claim is not None:
                pdf.write_line(f"Signal Claim: {stmt.signal_claim}", indent_mm=4)
            pdf.write_line(
                f"Stated Zones: own_vehicle_zone={stmt.own_vehicle_zone or 'not stated'}, "
                f"other_vehicle_zone={stmt.other_vehicle_zone or 'not stated'}",
                indent_mm=4,
            )
            _, zone_non_latin_own = sanitize_latin1(stmt.own_vehicle_zone_text)
            _, zone_non_latin_other = sanitize_latin1(stmt.other_vehicle_zone_text)
            had_non_latin_quote = pdf.write_line(
                f'Source Quote: "{stmt.source_quote}"',
                indent_mm=4,
            )
            if had_non_latin_quote or zone_non_latin_own or zone_non_latin_other:
                pdf.write_line(ORIGINAL_LANGUAGE_NOTE, style="I", indent_mm=4)

        if parsed_run.facts.ambiguity_notes:
            for note in parsed_run.facts.ambiguity_notes:
                pdf.write_line(f"[EXTRACTED] Ambiguity Note: {note}", indent_mm=2)

    if not parsed_run.observations:
        pdf.write_line("[OBSERVED | UNVERIFIED] No vision observations recorded.")
    else:
        for obs in parsed_run.observations:
            extra_zones = ", ".join(obs.additional_zones)
            extra_part = f" | Additional: {extra_zones}" if extra_zones else ""
            conf_str = (
                f"{obs.model_confidence:.2f} (model self-reported, uncalibrated)"
                if obs.model_confidence is not None
                else "not stated (model self-reported, uncalibrated)"
            )
            pdf.write_line(
                f"[{obs.status_label} | {obs.verification_status}] Image ID: {obs.image_id} "
                f"| Vehicle: {obs.vehicle_label} | Zone: {obs.damage_zone}"
                f"{extra_part} | Severity: {obs.severity} | Confidence: {conf_str}",
                style="B",
            )
            pdf.write_line(f"Description: {obs.description}", indent_mm=4)

    measurements = case_input.get("measurements") or {}
    road_condition = case_input.get("road_condition")
    skid_len = measurements.get("skid_length_m")
    skid_owner = measurements.get("skid_owner")
    pdf.write_line(
        f"[MEASURED] Skid Length: {_fmt_num(skid_len) + ' m' if skid_len is not None else 'Not provided'} "
        f"| Skid Owner: {skid_owner or 'Unconfirmed'} | Road Condition: {road_condition or 'Not provided'}"
    )
    if parsed_run.physics is not None:
        pdf.write_line(
            f"[{parsed_run.physics.status_label}] Physics Check Status: {parsed_run.physics.status}"
        )
        for assumption in parsed_run.physics.assumptions:
            pdf.write_line(f"[ASSUMED] {assumption}", indent_mm=2)

    # Section d: Calculation
    pdf.write_section_heading("Physics Calculation")
    pdf.write_line(f"Formula: {PHYSICS_FORMULA_TEXT}")
    pdf.write_line(
        "Speed Reference: Estimated speed at the START of the measured skid, not the impact speed.",
        style="B",
    )
    if parsed_run.physics is None:
        pdf.write_line("Status: NOT_RUN (Reason: PHYSICS_NOT_EXECUTED)")
    else:
        phys = parsed_run.physics
        pdf.write_line(
            f"Inputs: skid_distance_m={_fmt_num(phys.skid_distance_m)} m | "
            f"vehicle_attributed={phys.vehicle_attributed or 'Unconfirmed'}"
        )
        fr = phys.friction_range
        pdf.write_line(
            f"Friction Range (mu): low={_fmt_num(fr.low)}, nominal={_fmt_num(fr.nominal)}, high={_fmt_num(fr.high)}"
        )
        if phys.status == "NOT_RUN":
            pdf.write_line(f"Status: NOT_RUN | Reason: {phys.reason or 'UNSPECIFIED'}", style="B")
        elif phys.speed_range_kmh is not None:
            sr = phys.speed_range_kmh
            pdf.write_line(
                f"Calculated Speed Range (start of measured skid): "
                f"Low {_fmt_num(sr.low)} km/h | Nominal {_fmt_num(sr.nominal)} km/h | High {_fmt_num(sr.high)} km/h",
                style="B",
            )
            pdf.write_line(
                "Note: This speed range is at the START of the measured skid, not the impact speed.",
                indent_mm=2,
            )
        else:
            pdf.write_line(f"Status: {phys.status} (no speed range computed)")

        pdf.write_line(
            "Assumptions: " + (", ".join(phys.assumptions) if phys.assumptions else "None")
        )
        pdf.write_line(
            "Limitations: " + (", ".join(phys.limitations) if phys.limitations else "None")
        )

    # Section e: Findings and review flags
    pdf.write_section_heading("Findings and Review Flags")
    if not parsed_run.findings:
        pdf.write_line("No speed comparison findings recorded.")
    else:
        for finding in parsed_run.findings:
            pdf.write_line(
                f"Finding {finding.finding_id} ({finding.party}): kind={finding.kind} | "
                f"verdict={finding.verdict} | conflict={finding.is_conflict}",
                style="B",
            )
            if finding.claimed_speed_kmh is not None:
                pdf.write_line(
                    f"Finding {finding.finding_id} Claimed Speed: {_fmt_num(finding.claimed_speed_kmh)} km/h",
                    indent_mm=4,
                )
            if finding.calculated_range_kmh:
                cr = finding.calculated_range_kmh
                pdf.write_line(
                    f"Calculated Range: {_fmt_num(cr.get('low'))}-{_fmt_num(cr.get('high'))} km/h "
                    f"(nominal {_fmt_num(cr.get('nominal'))} km/h)",
                    indent_mm=4,
                )
            if finding.reason:
                pdf.write_line(f"Reason: {finding.reason}", indent_mm=4)
            if finding.summary:
                pdf.write_line(f"Summary: {finding.summary}", indent_mm=4)
            for idx, ref in enumerate(finding.source_references, start=1):
                ref_non_latin = pdf.write_line(f"Source Reference {idx}: {ref}", indent_mm=4)
                if ref_non_latin:
                    pdf.write_line(ORIGINAL_LANGUAGE_NOTE, style="I", indent_mm=4)
            pdf.write_line(
                "Requires human verification. Inconsistent with the stated assumptions; "
                "not a conclusion about the driver.",
                style="I",
                indent_mm=4,
            )

    if parsed_run.damage_matches:
        obs_by_vehicle = {obs.vehicle_label: obs.image_id for obs in parsed_run.observations}
        for dm in parsed_run.damage_matches:
            pdf.write_line(
                f"Damage Match ({dm.vehicle_label} / {dm.party}): match={dm.match} | status={dm.status}",
                style="B",
            )
            img_ref = obs_by_vehicle.get(dm.vehicle_label) or "no photo observation"
            pdf.write_line(
                f"Source Reference 1 (FIR): own_vehicle_zone={dm.fir_zone or 'not stated'}",
                indent_mm=4,
            )
            pdf.write_line(
                f"Source Reference 2 (Vision UNVERIFIED): image_id={img_ref}, damage_zone={dm.vision_zone or 'not stated'}",
                indent_mm=4,
            )
            if dm.reason:
                pdf.write_line(f"Reason: {dm.reason}", indent_mm=4)
            if dm.review_flag:
                pdf.write_line(f"Review Flag: {dm.review_flag}", indent_mm=4)

    if not parsed_run.review_flags:
        pdf.write_line("Review Flags: None.")
    else:
        pdf.write_line("Review Flags:", style="B")
        for flag in parsed_run.review_flags:
            summary_line = " ".join(flag.split())
            ref_note = _resolve_flag_reference(flag, parsed_run)
            pdf.write_line(f"- {summary_line} ({ref_note})", indent_mm=2)

    # Section f: Risk indicator breakdown per party
    pdf.write_section_heading("Risk Indicator Breakdown Per Party")
    if not parsed_run.risk:
        pdf.write_line("No risk indicator scores recorded.")
    else:
        for party, risk_res in parsed_run.risk.items():
            pdf.write_line(
                f"Risk Score for {party}: {risk_res.score} "
                f"(risk indicator score, not a probability; rule_version={risk_res.rule_version})",
                style="B",
            )
            if not risk_res.included:
                pdf.write_line("Included Indicators: None", indent_mm=4)
            else:
                pdf.write_line("Included Indicators:", indent_mm=4)
                for ind in risk_res.included:
                    pdf.write_line(
                        f"- {ind.id} | weight={ind.weight} | source={ind.source} | "
                        f"status=CONFIRMED | reason={ind.reason}",
                        indent_mm=6,
                    )
            if not risk_res.excluded:
                pdf.write_line("Excluded Indicators: None", indent_mm=4)
            else:
                pdf.write_line("Excluded Indicators:", indent_mm=4)
                for ind in risk_res.excluded:
                    excl_status = _excluded_status_from_reason(ind.reason)
                    pdf.write_line(
                        f"- {ind.id} | weight={ind.weight} | source={ind.source} | "
                        f"status={excl_status} | reason={ind.reason}",
                        indent_mm=6,
                    )
            triggered_ids = {ind.id for ind in risk_res.included} | {
                ind.id for ind in risk_res.excluded
            }
            not_triggered = [
                ind_id for ind_id in INDICATOR_WEIGHTS if ind_id not in triggered_ids
            ]
            pdf.write_line(
                "Not triggered: " + (", ".join(not_triggered) if not_triggered else "None"),
                indent_mm=4,
            )

    # Section g: Recommended route
    pdf.write_section_heading("Recommended Route")
    if parsed_run.route is None:
        pdf.write_line("Recommended Route: NOT_ROUTED")
        pdf.write_line("Reason Codes: None")
    else:
        pdf.write_line(f"Recommended Route: {parsed_run.route.route}", style="B")
        reason_codes = ", ".join(parsed_run.route.reason_codes) if parsed_run.route.reason_codes else "None"
        pdf.write_line(f"Reason Codes: {reason_codes}")
        pdf.write_line(
            f"Human Review Required: {parsed_run.route.human_review_required} | "
            f"Final Claim Decision: {parsed_run.route.final_claim_decision}"
        )
    pdf.write_line(ROUTE_RECOMMENDATION_SENTENCE, style="B")

    # Section h: Missing evidence and drafted requests
    pdf.write_section_heading("Missing Evidence and Drafted Requests")
    if not parsed_run.gaps:
        pdf.write_line("Missing Evidence Gaps: None detected.")
    else:
        pdf.write_line("Missing Evidence Gaps:", style="B")
        for gap in parsed_run.gaps:
            target = gap.party_or_vehicle or "general"
            pdf.write_line(
                f"- {gap.gap_id} [{gap.category}] ({target}): {gap.description}",
                indent_mm=2,
            )

    if not parsed_run.drafted_requests:
        pdf.write_line("Drafted Evidence Requests: None.")
    else:
        pdf.write_line("Drafted Evidence Requests:", style="B")
        for req in parsed_run.drafted_requests:
            pdf.write_line(
                f"- [{req.gap_id}] To: {req.recipient} -- {req.text}",
                indent_mm=2,
            )

    # Section i: Review history and audit entries, if present
    combined_history = list(resolved_history) + list(resolved_audit)
    if combined_history:
        pdf.write_section_heading("Review History and Audit Entries")
        for entry in combined_history:
            pdf.write_line(f"- {_format_audit_entry(entry)}", indent_mm=2)

    # Section i2: 3D Reconstruction Summary & Provenance
    if reconstruction is not None:
        recon_data = (
            reconstruction.model_dump()
            if hasattr(reconstruction, "model_dump")
            else dict(reconstruction)
        )
        pdf.write_section_heading("3D Reconstruction Summary and Provenance")
        pdf.write_line(
            f"Reconstruction Status: {recon_data.get('reconstruction_status', 'UNKNOWN')} | "
            f"Illustrative Only: {recon_data.get('is_illustrative_only', True)}",
            style="B",
        )
        road_scene = recon_data.get("road_scene") or {}
        road_id_env = road_scene.get("road_id") or {}
        road_type_env = road_scene.get("road_type") or {}
        surf_env = road_scene.get("surface_condition") or {}
        weather_env = road_scene.get("weather") or {}
        pdf.write_line(
            f"Road Anchor: {road_id_env.get('value') or 'UNKNOWN'} "
            f"[{road_id_env.get('provenance', 'UNKNOWN')}] | "
            f"Type: {road_type_env.get('value') or 'UNKNOWN'} "
            f"[{road_type_env.get('provenance', 'UNKNOWN')}] | "
            f"Surface: {surf_env.get('value') or 'UNKNOWN'} "
            f"[{surf_env.get('provenance', 'UNKNOWN')}] | "
            f"Weather: {weather_env.get('value') or 'UNKNOWN'} "
            f"[{weather_env.get('provenance', 'UNKNOWN')}]"
        )
        collision = recon_data.get("collision") or {}
        imp_type = collision.get("impact_type") or {}
        imp_angle = collision.get("impact_angle_deg") or {}
        pdf.write_line(
            f"Collision Classification: {imp_type.get('value') or 'UNKNOWN'} "
            f"[{imp_type.get('provenance', 'UNKNOWN')}] | "
            f"Impact Angle (deg): "
            f"{imp_angle.get('value') if imp_angle.get('value') is not None else 'UNKNOWN'} "
            f"[{imp_angle.get('provenance', 'UNKNOWN')}]"
        )
        for veh in recon_data.get("vehicles") or []:
            dims = veh.get("dimensions_m") or {}
            l_val = (dims.get("length") or {}).get("value")
            w_val = (dims.get("width") or {}).get("value")
            mass_env = veh.get("mass_kg") or {}
            dir_env = veh.get("travel_direction") or {}
            pdf.write_line(
                f"- {veh.get('display_name', veh.get('vehicle_id'))} ({veh.get('party')}): "
                f"Size {l_val}m x {w_val}m | Mass {mass_env.get('value')} kg "
                f"[{mass_env.get('provenance')}] | Direction: "
                f"{dir_env.get('value') or 'UNKNOWN'} [{dir_env.get('provenance')}]",
                indent_mm=2,
            )
        timeline_stages = recon_data.get("timeline") or []
        if timeline_stages:
            pdf.write_line("Six-Stage Reconstruction Timeline:", style="B")
            for st in timeline_stages:
                pdf.write_line(
                    f"- Stage {st.get('stage_number')}: {st.get('label')} "
                    f"({st.get('t_start_s')}s - {st.get('t_end_s')}s) "
                    f"[{st.get('provenance')}]: {st.get('description')}",
                    indent_mm=2,
                )
        assumptions = recon_data.get("assumptions") or []
        if assumptions:
            pdf.write_line("Reconstruction Assumptions:", style="B")
            for item in assumptions[:8]:
                pdf.write_line(f"- {item}", indent_mm=2)
        limitations = recon_data.get("limitations") or []
        if limitations:
            pdf.write_line("Reconstruction Limitations & Unknowns:", style="B")
            for item in limitations[:8]:
                pdf.write_line(f"- {item}", indent_mm=2)

    # Section i3: 3D Reconstruction Visual Views
    if screenshots is not None or reconstruction is not None:
        pdf.write_section_heading("3D Reconstruction Visual Views")
        valid_shots: list[tuple[str, str, bytes]] = []
        for shot in screenshots or []:
            raw_img = _decode_screenshot_bytes(str(shot.get("data_url") or ""))
            if raw_img is None:
                continue
            view_name = str(shot.get("view_name") or "3D View")
            caption = str(shot.get("caption") or f"Captured WebGL camera view: {view_name}")
            valid_shots.append((view_name, caption, raw_img))

        if not valid_shots:
            pdf.write_line(
                "3D scene screenshots were unavailable or not supplied during report export. "
                "No placeholder or substitute images were inserted."
            )
        else:
            # Render 2-up gallery cards cleanly across pages
            for idx in range(0, len(valid_shots), 2):
                pair = valid_shots[idx : idx + 2]
                if pdf.get_y() > 190:
                    pdf.add_page()
                if len(pair) == 1:
                    view_name, caption, img_bytes = pair[0]
                    pdf.write_line(f"Camera View: {view_name}", style="B")
                    pdf.image(io.BytesIO(img_bytes), w=155)
                    pdf.ln(2)
                    pdf.write_line(caption, indent_mm=2)
                    pdf.ln(2)
                else:
                    y_start = pdf.get_y()
                    left_x = pdf.l_margin
                    right_x = pdf.l_margin + 90
                    card_w = 84
                    max_bottom = y_start
                    for col_idx, (view_name, caption, img_bytes) in enumerate(pair):
                        cx = left_x if col_idx == 0 else right_x
                        pdf.set_xy(cx, y_start)
                        pdf.set_font("Helvetica", "B", 9.5)
                        clean_name, _ = sanitize_latin1(f"Camera View: {view_name}")
                        pdf.cell(card_w, 5, clean_name)
                        img_y = y_start + 6
                        pdf.image(
                            io.BytesIO(img_bytes),
                            x=cx,
                            y=img_y,
                            w=card_w,
                            h=46,
                            keep_aspect_ratio=True,
                        )
                        cap_y = img_y + 49
                        pdf.set_xy(cx, cap_y)
                        pdf.set_font("Helvetica", "", 8.5)
                        clean_cap, _ = sanitize_latin1(caption)
                        pdf.multi_cell(card_w, 4, clean_cap)
                        max_bottom = max(max_bottom, pdf.get_y())
                    pdf.set_xy(pdf.l_margin, max_bottom + 4)

    # Section j: Limitations and disclaimer
    pdf.write_section_heading("Limitations and Disclaimer")
    pdf.write_line(
        "This report provides preliminary AI-assisted investigative support only. "
        "It is not a legal finding, claim determination, or expert forensic opinion. "
        "All extracted statements, unverified vision observations, physics calculations, "
        "and risk indicator scores require independent verification by a qualified human reviewer. "
        "Vision labels can confuse left and right and tend to overestimate severity by one level "
        "(see evaluation notes). "
        "Any 3D replay or visual reconstruction referenced alongside this case is illustrative only "
        "and does not constitute an exact physical simulation."
    )

    raw_output = pdf.output()
    return bytes(raw_output)


def _resolve_flag_reference(flag: str, run: AgentRun) -> str:
    """Resolve a concise 'see finding <id>' cross-reference for a review flag."""
    if flag.startswith("SPEED_CONFLICT"):
        for finding in run.findings:
            if finding.is_conflict and finding.party in flag:
                return f"see finding {finding.finding_id}"
        for finding in run.findings:
            if finding.is_conflict:
                return f"see finding {finding.finding_id}"
    if flag.startswith("DAMAGE_MATCH_"):
        for dm in run.damage_matches:
            if dm.review_flag == flag:
                return f"see finding damage_match_{dm.vehicle_label}"
    if flag.startswith("GAP ("):
        for gap in run.gaps:
            if gap.gap_id in flag:
                return f"see finding gap_{gap.gap_id}"
    if flag.startswith("UNCONFIRMED_INDICATOR"):
        for party, risk_res in run.risk.items():
            for ind in risk_res.excluded:
                if party in flag and ind.id in flag:
                    return f"see finding risk_{party}_{ind.id}"
    return "see finding above"


def verify_report_integrity(pdf_bytes: bytes, run: AgentRun) -> None:
    """Extract PDF text with pypdf and verify all key run numbers and identifiers match."""
    try:
        reader = PdfReader(io.BytesIO(pdf_bytes))
        raw_text = "\n".join((page.extract_text() or "") for page in reader.pages)
    except Exception as exc:
        raise ReportIntegrityError(f"Failed to parse generated PDF with pypdf: {exc}") from exc

    normalized = re.sub(r"\s+", " ", raw_text).strip()

    expected_run_id, _ = sanitize_latin1(run.run_id or f"{run.case_id}_saved")
    if f"Run ID: {expected_run_id}" not in normalized:
        raise ReportIntegrityError(
            f"Numeric integrity check failed: Run ID '{expected_run_id}' missing or mismatched."
        )

    for party, risk_res in run.risk.items():
        party_clean, _ = sanitize_latin1(party)
        match = re.search(rf"Risk Score for {re.escape(party_clean)}:\s*(-?\d+)\b", normalized)
        if match is None:
            raise ReportIntegrityError(
                f"Numeric integrity check failed: score for '{party_clean}' missing."
            )
        found_score = int(match.group(1))
        if found_score != risk_res.score:
            raise ReportIntegrityError(
                f"Numeric integrity check failed for '{party_clean}' score: "
                f"expected {risk_res.score}, found {found_score}."
            )

    if run.physics is not None and run.physics.speed_range_kmh is not None:
        sr = run.physics.speed_range_kmh
        speed_match = re.search(
            r"Calculated Speed Range \(start of measured skid\):\s*"
            r"Low\s+(-?\d+(?:\.\d+)?)\s*km/h\s*\|\s*"
            r"Nominal\s+(-?\d+(?:\.\d+)?)\s*km/h\s*\|\s*"
            r"High\s+(-?\d+(?:\.\d+)?)\s*km/h",
            normalized,
        )
        if speed_match is None:
            raise ReportIntegrityError(
                "Numeric integrity check failed: calculated speed range missing."
            )
        found_low = float(speed_match.group(1))
        found_nom = float(speed_match.group(2))
        found_high = float(speed_match.group(3))
        if (
            not math.isclose(found_low, sr.low, rel_tol=0.0, abs_tol=1e-6)
            or not math.isclose(found_nom, sr.nominal, rel_tol=0.0, abs_tol=1e-6)
            or not math.isclose(found_high, sr.high, rel_tol=0.0, abs_tol=1e-6)
        ):
            raise ReportIntegrityError(
                f"Numeric integrity check failed for speed range: "
                f"expected ({sr.low}, {sr.nominal}, {sr.high}), "
                f"found ({found_low}, {found_nom}, {found_high})."
            )

    if run.facts is not None:
        for stmt in run.facts.statements:
            if stmt.claimed_speed_kmh is None:
                continue
            party_clean, _ = sanitize_latin1(stmt.party)
            claim_matches = re.findall(
                rf"Claimed Speed \({re.escape(party_clean)}\):\s*(-?\d+(?:\.\d+)?)\s*km/h",
                normalized,
            )
            if not claim_matches:
                raise ReportIntegrityError(
                    f"Numeric integrity check failed: claimed speed for '{party_clean}' missing."
                )
            if not any(
                math.isclose(float(val), stmt.claimed_speed_kmh, rel_tol=0.0, abs_tol=1e-6)
                for val in claim_matches
            ):
                raise ReportIntegrityError(
                    f"Numeric integrity check failed for claimed speed ({party_clean}): "
                    f"expected {stmt.claimed_speed_kmh}, found {claim_matches}."
                )

    for finding in run.findings:
        if finding.claimed_speed_kmh is None:
            continue
        fid_clean, _ = sanitize_latin1(finding.finding_id)
        f_match = re.search(
            rf"Finding {re.escape(fid_clean)}[^:]*:.*?Claimed Speed:\s*(-?\d+(?:\.\d+)?)\s*km/h",
            normalized,
        )
        if f_match is None:
            raise ReportIntegrityError(
                f"Numeric integrity check failed: finding '{fid_clean}' claimed speed missing."
            )
        if not math.isclose(
            float(f_match.group(1)), finding.claimed_speed_kmh, rel_tol=0.0, abs_tol=1e-6
        ):
            raise ReportIntegrityError(
                f"Numeric integrity check failed for finding '{fid_clean}' claimed speed: "
                f"expected {finding.claimed_speed_kmh}, found {f_match.group(1)}."
            )

    if run.route is not None:
        route_clean, _ = sanitize_latin1(run.route.route)
        route_match = re.search(r"Recommended Route:\s*([A-Za-z0-9_]+)", normalized)
        if route_match is None or route_match.group(1) != route_clean:
            found_route = route_match.group(1) if route_match else "<missing>"
            raise ReportIntegrityError(
                f"Numeric integrity check failed for route: expected '{route_clean}', found '{found_route}'."
            )


def build_report(
    run: AgentRun | Mapping[str, Any],
    *,
    audit_entries: Sequence[Any] | None = None,
    review_history: Sequence[Any] | None = None,
    generated_at: datetime | str | None = None,
    reconstruction: Any = None,
    screenshots: Sequence[Mapping[str, Any]] | None = None,
) -> bytes:
    """Build a preliminary reconstruction PDF strictly from a saved run and verify its numbers."""
    parsed_run, resolved_audit, resolved_history = _coerce_run_and_extras(
        run, audit_entries, review_history
    )
    pdf_bytes = _render_pdf_bytes(
        parsed_run,
        audit_entries=resolved_audit,
        review_history=resolved_history,
        generated_at=generated_at,
        reconstruction=reconstruction,
        screenshots=screenshots,
    )
    verify_report_integrity(pdf_bytes, parsed_run)
    return pdf_bytes
