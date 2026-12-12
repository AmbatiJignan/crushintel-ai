from __future__ import annotations

import io
from pathlib import Path

import pytest
from pypdf import PdfReader

from app.agents import critic, investigator, review, tools
from app.agents.state import (
    AgentRun,
    AgentState,
    DamageMatchRecord,
    EvidenceGap,
    Finding,
)
from app.config import BACKEND_DIR
from app.schemas.documents import DocumentResult, PersonStatement
from app.schemas.provenance import EvidenceRecord, EvidenceSourceLocation
from app.schemas.vision import VisionExtractionPayload, VisionObservation
from app.services import document_service, report_service, risk_engine, vision_service

CASE_02_PATH = BACKEND_DIR / "data" / "cases" / "case_02.json"
CASE_03_PATH = BACKEND_DIR / "data" / "cases" / "case_03.json"
SAVED_CASE_02_RUN = BACKEND_DIR / "data" / "runs" / "CASE_02.json"
SAVED_CASE_03_RUN = BACKEND_DIR / "data" / "runs" / "CASE_03.json"


def _sample_fir_result() -> DocumentResult:
    return DocumentResult(
        statements=[
            PersonStatement(
                party="DRIVER_A",
                claimed_speed_kmh=25.0,
                speed_unit_stated="kmh",
                speed_reference="BEFORE_BRAKING",
                brake_point_m=None,
                brake_unit_stated="unstated",
                signal_claim="GREEN",
                own_vehicle_zone="front_bumper",
                other_vehicle_zone="rear_bumper",
                own_vehicle_zone_text="front bumper",
                other_vehicle_zone_text="rear bumper",
                source_quote="I was approaching the signal on a green light at 25 km/h",
                source_language="en",
                quote_verified=True,
            ),
            PersonStatement(
                party="DRIVER_B",
                claimed_speed_kmh=None,
                speed_unit_stated="unstated",
                speed_reference="UNSPECIFIED",
                brake_point_m=None,
                brake_unit_stated="unstated",
                signal_claim="STOPPED",
                own_vehicle_zone="rear_bumper",
                other_vehicle_zone="front_bumper",
                own_vehicle_zone_text="rear bumper",
                other_vehicle_zone_text="front bumper",
                source_quote="I stopped safely at the intersection before being hit from behind",
                source_language="en",
                quote_verified=True,
            ),
        ],
        extraction_status="COMPLETED",
        ambiguity_notes=[],
        cached=True,
    )


def _mock_vision_ok(path, *, vehicle_label="scene", image_id=None, **_kwargs):
    obs = VisionObservation(
        damage_zone="front_bumper" if vehicle_label == "vehicle_a" else "rear_bumper",
        additional_zones=[],
        severity="moderate",
        description=f"Observed visible impact damage on {vehicle_label}.",
        image_id=image_id or f"img_{vehicle_label}",
        vehicle_label=vehicle_label,
    )
    return vision_service.VisionResult(
        observations=[obs],
        extraction_status="COMPLETED",
        payload=VisionExtractionPayload(
            damage_zone=obs.damage_zone,
            severity=obs.severity,
            description=obs.description,
            model_confidence=0.82,
        ),
        cached=True,
    )


def test_investigation_populates_full_evidence_provenance_and_links_findings(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result())
    monkeypatch.setattr(vision_service, "analyze_image", _mock_vision_ok)

    result = investigator.run(
        CASE_02_PATH,
        planner_mode="deterministic",
        runs_dir=tmp_path / "runs",
    )

    assert result.status == "COMPLETED"
    assert result.critic_issues == []
    by_id = {rec.evidence_id: rec for rec in result.evidence_records}

    # FIR statements: EXTRACTED, DRIVER_ALLEGATION, non-fabricated page_number=None, verbatim quote
    fir_a = by_id["ev_fir_DRIVER_A_1"]
    assert fir_a.evidence_type == "FIR_STATEMENT"
    assert fir_a.evidence_status == "EXTRACTED"
    assert fir_a.fact_nature == "DRIVER_ALLEGATION"
    assert fir_a.attribution == "DRIVER_A"
    assert fir_a.verification_status == "VERIFIED_QUOTE"
    assert fir_a.source_file
    assert fir_a.source_location.page_number is None
    assert fir_a.source_location.quotation == "I was approaching the signal on a green light at 25 km/h"
    assert fir_a.source_sha256

    # Vision observations: OBSERVED, UNVERIFIED, AI_OBSERVATION_UNVERIFIED (never HUMAN_VERIFIED)
    photo_records = [r for r in result.evidence_records if r.evidence_type == "VEHICLE_PHOTO"]
    assert len(photo_records) == 2
    for photo_rec in photo_records:
        assert photo_rec.evidence_status == "OBSERVED"
        assert photo_rec.verification_status == "UNVERIFIED"
        assert photo_rec.fact_nature == "AI_OBSERVATION_UNVERIFIED"
        assert photo_rec.source_location.image_id
        assert photo_rec.source_location.observation_summary

    # Measurement & physics: MEASURED + CALCULATED distinguished from DRIVER_ALLEGATION
    meas = by_id["ev_meas_skid_1"]
    phys = by_id["ev_phys_skid_1"]
    assert meas.evidence_status == "MEASURED"
    assert meas.fact_nature == "PHYSICAL_MEASUREMENT"
    assert meas.source_location.measurement_id == "skid_mark_1"
    assert meas.source_location.input_source
    assert phys.evidence_status == "CALCULATED"
    assert phys.fact_nature == "DETERMINISTIC_CALCULATION"

    # Findings link directly to supporting evidence_ids
    assert len(result.findings) == 1
    finding = result.findings[0]
    assert finding.evidence_ids == ["ev_fir_DRIVER_A_1", "ev_meas_skid_1", "ev_phys_skid_1"]

    # Damage matches link to party FIR + photo evidence IDs
    for dm in result.damage_matches:
        assert len(dm.evidence_ids) == 2
        for eid in dm.evidence_ids:
            assert eid in by_id


def test_human_review_adds_human_verified_provenance_without_mutating_ai_vision(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result())
    monkeypatch.setattr(vision_service, "analyze_image", _mock_vision_ok)

    initial_run = investigator.run(
        CASE_02_PATH,
        planner_mode="deterministic",
        runs_dir=tmp_path / "runs",
    )

    updated_run, audit_entry = review.apply_indicator_review(
        initial_run,
        review.ReviewRequest(
            reviewer="adjuster_jane",
            party="DRIVER_B",
            indicator_id="PRE_EXISTING_DAMAGE",
            decision="CONFIRMED",
            reason="Verified prior bumper scrape in claim file photos.",
        ),
    )

    by_id = {rec.evidence_id: rec for rec in updated_run.evidence_records}
    review_rec = by_id["ev_review_DRIVER_B_pre_existing_damage"]
    assert review_rec.evidence_type == "HUMAN_REVIEW_DECISION"
    assert review_rec.evidence_status == "HUMAN_VERIFIED"
    assert review_rec.fact_nature == "HUMAN_VERIFIED_FACT"
    assert review_rec.verification_status == "CONFIRMED"
    assert review_rec.timestamp == audit_entry.timestamp

    # AI photo observations stay strictly OBSERVED / UNVERIFIED
    for rec in updated_run.evidence_records:
        if rec.evidence_type == "VEHICLE_PHOTO":
            assert rec.evidence_status == "OBSERVED"
            assert rec.verification_status == "UNVERIFIED"
            assert rec.fact_nature == "AI_OBSERVATION_UNVERIFIED"

    confirmed_ind = next(
        ind for ind in updated_run.risk["DRIVER_B"].included if ind.id == "PRE_EXISTING_DAMAGE"
    )
    assert "ev_review_DRIVER_B_pre_existing_damage" in confirmed_ind.evidence_ids


def test_critic_rejects_invalid_evidence_references(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result())
    monkeypatch.setattr(vision_service, "analyze_image", _mock_vision_ok)

    run = investigator.run(
        CASE_02_PATH,
        planner_mode="deterministic",
        runs_dir=tmp_path / "runs",
    )
    bad_finding = run.findings[0].model_copy(
        update={"evidence_ids": ["ev_fir_DRIVER_A_1", "ev_does_not_exist"]}
    )
    bad_state = AgentState(
        case_id=run.case_id,
        case_input=run.case_input,
        facts=run.facts,
        observations=run.observations,
        physics=run.physics,
        findings=[bad_finding],
        damage_matches=run.damage_matches,
        risk=run.risk,
        route=run.route,
        gaps=run.gaps,
        drafted_requests=run.drafted_requests,
        evidence_records=run.evidence_records,
        completed_actions=run.completed_actions,
        action_outcomes=run.action_outcomes,
    )

    res = critic.evaluate_state(bad_state)
    assert res.passed is False
    assert any("unknown evidence_id 'ev_does_not_exist'" in issue for issue in res.issues)


@pytest.mark.parametrize(
    "bad_record, expected_msg",
    [
        (
            EvidenceRecord(
                evidence_id="ev_fir_DRIVER_A_1",
                source_file="fir.txt",
                evidence_type="FIR_STATEMENT",
                attribution="DRIVER_A",
                attribution_role="PARTY",
                fact_nature="DRIVER_ALLEGATION",
                source_location=EvidenceSourceLocation(page_number=None, quotation=""),
                evidence_status="EXTRACTED",
                verification_status="VERIFIED_QUOTE",
            ),
            "missing source quotation",
        ),
        (
            EvidenceRecord(
                evidence_id="ev_photo_a",
                source_file="car_a.jpg",
                evidence_type="VEHICLE_PHOTO",
                attribution="vehicle_a",
                attribution_role="VEHICLE",
                fact_nature="AI_OBSERVATION_UNVERIFIED",
                source_location=EvidenceSourceLocation(image_id=None, observation_summary="dent"),
                evidence_status="OBSERVED",
                verification_status="UNVERIFIED",
            ),
            "missing image_id",
        ),
        (
            EvidenceRecord(
                evidence_id="ev_meas_skid_1",
                source_file="case_input.measurements",
                evidence_type="SCENE_MEASUREMENT",
                attribution="VEHICLE_A",
                attribution_role="VEHICLE",
                fact_nature="PHYSICAL_MEASUREMENT",
                source_location=EvidenceSourceLocation(measurement_id="", input_source="case_input"),
                evidence_status="MEASURED",
                verification_status="MEASURED_SUPPLIED",
            ),
            "missing measurement_id",
        ),
        (
            EvidenceRecord(
                evidence_id="ev_photo_fake_human",
                source_file="car_a.jpg",
                evidence_type="VEHICLE_PHOTO",
                attribution="vehicle_a",
                attribution_role="VEHICLE",
                fact_nature="HUMAN_VERIFIED_FACT",
                source_location=EvidenceSourceLocation(image_id="img1", observation_summary="front"),
                evidence_status="HUMAN_VERIFIED",
                verification_status="VERIFIED",
            ),
            "must not be marked HUMAN_VERIFIED",
        ),
    ],
)
def test_critic_rejects_missing_source_locations_and_illegal_ai_human_verified(
    bad_record: EvidenceRecord,
    expected_msg: str,
) -> None:
    state = AgentState(
        case_id="PROVENANCE_NEG",
        evidence_records=[bad_record],
    )
    issues = critic.validate_provenance_integrity(state)
    assert any(expected_msg in issue for issue in issues)


def test_critic_rejects_incorrect_party_and_vehicle_attribution(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result())
    monkeypatch.setattr(vision_service, "analyze_image", _mock_vision_ok)

    run = investigator.run(
        CASE_02_PATH,
        planner_mode="deterministic",
        runs_dir=tmp_path / "runs",
    )
    # Wrong party FIR reference + wrong vehicle photo reference
    mismatched_finding = run.findings[0].model_copy(
        update={"evidence_ids": ["ev_fir_DRIVER_B_1", "ev_meas_skid_1"]}
    )
    photo_b = next(r for r in run.evidence_records if r.evidence_type == "VEHICLE_PHOTO" and r.attribution == "vehicle_b")
    mismatched_dm = run.damage_matches[0].model_copy(
        update={
            "vehicle_label": "vehicle_a",
            "party": "DRIVER_A",
            "evidence_ids": ["ev_fir_DRIVER_B_1", photo_b.evidence_id],
        }
    )
    state = AgentState(
        case_id=run.case_id,
        evidence_records=run.evidence_records,
        findings=[mismatched_finding],
        damage_matches=[mismatched_dm],
    )

    issues = critic.validate_provenance_integrity(state)
    assert any("Finding" in i and "attributed to 'DRIVER_B'" in i for i in issues)
    assert any("DamageMatch 'vehicle_a'" in i and "attributed to 'DRIVER_B'" in i for i in issues)
    assert any("DamageMatch 'vehicle_a'" in i and "attributed to 'vehicle_b'" in i for i in issues)


def test_pdf_report_includes_evidence_provenance_and_passes_integrity(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(document_service, "extract_facts", lambda *_a, **_kw: _sample_fir_result())
    monkeypatch.setattr(vision_service, "analyze_image", _mock_vision_ok)

    run = investigator.run(
        CASE_02_PATH,
        planner_mode="deterministic",
        runs_dir=tmp_path / "runs",
    )
    pdf_bytes = report_service._render_pdf_bytes(run)
    report_service.verify_report_integrity(pdf_bytes, run)

    reader = PdfReader(io.BytesIO(pdf_bytes))
    text = "\n".join((page.extract_text() or "") for page in reader.pages)
    normalized = " ".join(text.split())
    assert "Evidence Provenance Registry" in normalized
    assert "DRIVER ALLEGATION" in normalized
    assert "ev_fir_DRIVER_A_1" in normalized
    assert "ev_meas_skid_1" in normalized
    assert "ev_phys_skid_1" in normalized
    assert "page=not paged" in normalized


def test_backward_compatibility_with_saved_legacy_runs() -> None:
    for path in (SAVED_CASE_02_RUN, SAVED_CASE_03_RUN):
        if not path.is_file():
            continue
        legacy_run = AgentRun.model_validate_json(path.read_text(encoding="utf-8"))
        pdf_bytes = report_service._render_pdf_bytes(legacy_run)
        report_service.verify_report_integrity(pdf_bytes, legacy_run)
