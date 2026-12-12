import hashlib
import io
import json
import shutil
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pypdf import PdfReader

from app.agents import run_store
from app.agents.run_store import RunStore
from app.agents.state import AgentRun
from app.config import BACKEND_DIR, settings
from app.main import create_app
from app.services import report_service
from app.services.report_service import ReportIntegrityError
from app.services.risk_engine import EvaluatedIndicator, RiskScoreResult

SOURCE_CASES_DIR = BACKEND_DIR / "data" / "cases"
CASE_02_RUN_PATH = BACKEND_DIR / "data" / "runs" / "CASE_02.json"
CASE_03_RUN_PATH = BACKEND_DIR / "data" / "runs" / "CASE_03.json"
CASE_02_AUDIT_PATH = BACKEND_DIR / "data" / "runs" / "CASE_02.audit.json"


def _load_run(path: Path) -> AgentRun:
    return AgentRun.model_validate_json(path.read_text(encoding="utf-8"))


def _extract_pdf_text(pdf_bytes: bytes) -> str:
    reader = PdfReader(io.BytesIO(pdf_bytes))
    return "\n".join((page.extract_text() or "") for page in reader.pages)


@pytest.fixture()
def report_client(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> tuple[TestClient, RunStore, Path]:
    cases_dir = tmp_path / "cases"
    runs_dir = tmp_path / "runs"
    reports_dir = tmp_path / "reports"
    cases_dir.mkdir(parents=True, exist_ok=True)
    runs_dir.mkdir(parents=True, exist_ok=True)
    reports_dir.mkdir(parents=True, exist_ok=True)

    for src in SOURCE_CASES_DIR.glob("*.json"):
        shutil.copy2(src, cases_dir / src.name)

    store = RunStore(cases_dir=cases_dir, runs_dir=runs_dir)
    monkeypatch.setattr(run_store, "default_run_store", store)
    monkeypatch.setattr(settings, "reports_dir", reports_dir)

    app = create_app(init_db=False)
    with TestClient(app, raise_server_exceptions=False) as client:
        yield client, store, reports_dir


def test_build_report_case_02_pdf_contents_and_no_forbidden_phrases() -> None:
    run = _load_run(CASE_02_RUN_PATH)
    pdf_bytes = report_service.build_report(run)

    assert pdf_bytes.startswith(b"%PDF")
    text = _extract_pdf_text(pdf_bytes)
    normalized = " ".join(text.split())

    assert "Adjuster-Ready Preliminary Reconstruction Report" in normalized
    assert "DATA ORIGIN: SYNTHETIC / PUBLIC-SAMPLE DEMO DATA" in normalized
    assert "PRELIMINARY - HUMAN REVIEW REQUIRED" in normalized
    assert "Synthetic Inputs (no source file)" in normalized
    assert "demonstration inputs" in normalized
    assert "policy_days_before_incident=400" in normalized
    assert "policy_days_before_incident=9, prior_rear_end_claims_24m=2" in normalized
    assert "entered by reviewer_demo; no video file attached" in normalized
    assert "skid_length_m=18.0 m, skid_owner=VEHICLE_A (entered in case file)" in normalized
    assert "model self-reported, uncalibrated" in normalized
    assert "other_vehicle_zone=not stated" in normalized
    assert (
        "Requires human verification. Inconsistent with the stated assumptions; "
        "not a conclusion about the driver."
    ) in normalized
    assert "see finding speed_comparison_DRIVER_A" in normalized
    # Source quote should appear in Extracted Facts and Findings, not repeated under Review Flags.
    assert normalized.count("I was approaching the signal on a green light at 25 km/h") == 2
    assert "DRIVER_B: 75" in normalized
    assert "Not triggered: PRE_EXISTING_DAMAGE" in normalized
    assert "risk indicator score, not a probability" in normalized
    assert "ROUTE_TO_SIU_ADJUSTER" in normalized
    assert "47.8" in normalized
    assert "56.6" in normalized
    assert "60.5" in normalized
    assert "25.0" in normalized
    assert "START of the measured skid, not the impact speed" in normalized
    assert "This is a recommendation for a human reviewer. No claim decision has been made." in normalized
    assert "OBSERVED | UNVERIFIED" in normalized
    assert "EXTRACTED" in normalized
    assert "MEASURED" in normalized
    assert "CALCULATED" in normalized
    assert "ASSUMED" in normalized
    assert "Preliminary - not a legal finding" in normalized
    assert "Page 1 of " in normalized
    assert (
        "Vision labels can confuse left and right and tend to overestimate severity by one level "
        "(see evaluation notes)."
    ) in normalized
    assert "illustrative" in normalized

    lowered = normalized.lower()
    for forbidden in ("court-ready", "fraud", "liable"):
        assert forbidden not in lowered


def test_integrity_guard_raises_when_score_mutated_after_pdf_generation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    run = _load_run(CASE_02_RUN_PATH)
    original_render = report_service._render_pdf_bytes

    def _render_then_mutate_score(target_run: AgentRun, **kwargs: object) -> bytes:
        pdf_bytes = original_render(target_run, **kwargs)
        # Mutate DRIVER_B score after PDF text has already been rendered.
        target_run.risk["DRIVER_B"].score = 0
        return pdf_bytes

    monkeypatch.setattr(report_service, "_render_pdf_bytes", _render_then_mutate_score)

    with pytest.raises(ReportIntegrityError):
        report_service.build_report(run)


def test_case_03_report_lists_gaps_and_not_run_physics_reason() -> None:
    run = _load_run(CASE_03_RUN_PATH)
    pdf_bytes = report_service.build_report(run)

    assert pdf_bytes.startswith(b"%PDF")
    text = " ".join(_extract_pdf_text(pdf_bytes).split())

    assert "NOT_RUN" in text
    assert "MISSING_MEASUREMENT" in text
    assert "MISSING_PHOTO_VEHICLE_A" in text
    assert "MISSING_PHOTO_VEHICLE_B" in text
    assert "MISSING_SKID_LENGTH" in text
    assert "MISSING_INSURER_RECORD_DRIVER_A" in text
    assert "MISSING_INSURER_RECORD_DRIVER_B" in text
    assert "Crash Scene Reconstruction Unit" in text
    assert "STANDARD_ADJUSTER_REVIEW" in text
    assert "damage_zone=not stated" in text
    assert "other_vehicle_zone=not stated" in text


def test_integrity_guard_raises_when_speed_altered_after_pdf_generation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    run = _load_run(CASE_02_RUN_PATH)
    original_render = report_service._render_pdf_bytes

    def _render_then_mutate_speed(target_run: AgentRun, **kwargs: object) -> bytes:
        pdf_bytes = original_render(target_run, **kwargs)
        assert target_run.physics is not None and target_run.physics.speed_range_kmh is not None
        target_run.physics.speed_range_kmh.low = 51.2
        return pdf_bytes

    monkeypatch.setattr(report_service, "_render_pdf_bytes", _render_then_mutate_speed)

    with pytest.raises(ReportIntegrityError):
        report_service.build_report(run)


def test_resume_no_change_returns_409_and_writes_no_audit_or_version(
    report_client: tuple[TestClient, RunStore, Path],
) -> None:
    client, store, _reports_dir = report_client
    completed_run = _load_run(CASE_02_RUN_PATH)
    store.write_run_atomic(completed_run)

    # Identical measurement with explicit owner -> 409 NO_CHANGE
    res = client.post(
        "/api/runs/CASE_02/resume",
        json={"skid_length_m": 18.0, "skid_owner": "VEHICLE_A"},
    )
    assert res.status_code == 409
    body = res.json()
    assert body["error_code"] == "NO_CHANGE"
    assert body["message"]

    # Identical measurement omitting optional skid_owner -> still 409 NO_CHANGE
    res_omitted_owner = client.post(
        "/api/runs/CASE_02/resume",
        json={"skid_length_m": 18.0},
    )
    assert res_omitted_owner.status_code == 409
    assert res_omitted_owner.json()["error_code"] == "NO_CHANGE"

    assert not (store.runs_dir / "CASE_02.audit.json").exists()
    assert list(store.runs_dir.glob("CASE_02.v*.json")) == []


def test_non_latin_quote_does_not_crash_and_emits_omitted_note() -> None:
    run = _load_run(CASE_02_RUN_PATH)
    assert run.facts is not None
    run.facts.statements[0].source_language = "hi"
    run.facts.statements[0].source_quote = (
        "\u092e\u0948\u0902 25 km/h \u0915\u0940 \u0917\u0924\u093f \u0938\u0947 \u091a\u0932 \u0930\u0939\u093e \u0925\u093e\u0964"
    )
    run.findings[0].source_references[0] = (
        f'FIR (DRIVER_A): "{run.facts.statements[0].source_quote}"'
    )

    pdf_bytes = report_service.build_report(run)
    assert pdf_bytes.startswith(b"%PDF")
    text = " ".join(_extract_pdf_text(pdf_bytes).split())

    assert "Original-language quote omitted from this PDF; see the source document." in text
    assert "?" in text


def test_report_includes_review_history_and_excluded_indicators_when_present() -> None:
    run = _load_run(CASE_02_RUN_PATH)
    run.risk["DRIVER_A"] = RiskScoreResult(
        party="DRIVER_A",
        score=0,
        included=[],
        excluded=[
            EvaluatedIndicator(
                id="PRE_EXISTING_DAMAGE",
                weight=0,
                source="insurer_records",
                reason="STATUS_UNCONFIRMED",
            )
        ],
    )
    audit_entries = json.loads(CASE_02_AUDIT_PATH.read_text(encoding="utf-8"))

    pdf_bytes = report_service.build_report(run, audit_entries=audit_entries)
    text = " ".join(_extract_pdf_text(pdf_bytes).split())

    assert "Review History and Audit Entries" in text
    assert "demo_user" in text
    assert "ADD_MEASUREMENT" in text
    assert "PRE_EXISTING_DAMAGE" in text
    assert "status=UNCONFIRMED" in text
    assert "STATUS_UNCONFIRMED" in text


def test_export_pdf_and_download_endpoints_and_error_cases(
    report_client: tuple[TestClient, RunStore, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client, store, reports_dir = report_client

    # Unknown case -> 404 CASE_NOT_FOUND
    unknown_res = client.post("/api/runs/CASE_UNKNOWN/export-pdf")
    assert unknown_res.status_code == 404
    assert unknown_res.json()["error_code"] == "CASE_NOT_FOUND"

    # Missing run -> 409
    missing_res = client.post("/api/runs/CASE_02/export-pdf")
    assert missing_res.status_code == 409

    # RUNNING run -> 409
    store.write_run_atomic(
        AgentRun(run_id="run-active", status="RUNNING", case_id="CASE_02")
    )
    running_res = client.post("/api/runs/CASE_02/export-pdf")
    assert running_res.status_code == 409
    assert running_res.json()["error_code"] == "RUN_IN_PROGRESS"

    # Completed run with audit history -> 200 and downloadable PDF
    completed_run = _load_run(CASE_02_RUN_PATH)
    store.write_run_atomic(completed_run)
    shutil.copy2(CASE_02_AUDIT_PATH, store.runs_dir / "CASE_02.audit.json")

    export_res = client.post("/api/runs/CASE_02/export-pdf")
    assert export_res.status_code == 200
    body = export_res.json()
    expected_report_id = f"CASE_02-{completed_run.run_id}"
    assert body["report_id"] == expected_report_id
    assert body["download_url"] == f"/api/reports/{expected_report_id}/download"
    assert body["numbers_verified"] is True

    saved_pdf = reports_dir / f"{expected_report_id}.pdf"
    assert saved_pdf.is_file()
    assert body["sha256"] == hashlib.sha256(saved_pdf.read_bytes()).hexdigest()

    dl_res = client.get(body["download_url"])
    assert dl_res.status_code == 200
    assert dl_res.headers["content-type"].startswith("application/pdf")
    assert f"{expected_report_id}.pdf" in dl_res.headers.get("content-disposition", "")
    assert dl_res.content.startswith(b"%PDF")
    assert "ADD_MEASUREMENT" in " ".join(_extract_pdf_text(dl_res.content).split())

    # Reject path traversal in download
    for bad_url in (
        "/api/reports/..%2Fx/download",
        "/api/reports/..%5Cx/download",
        "/api/reports/../x/download",
    ):
        bad_dl = client.get(bad_url)
        assert bad_dl.status_code in {400, 404}
        assert not bad_dl.headers.get("content-type", "").startswith("application/pdf")

    # Failed disk write -> clean 500 JSON error, API does not crash
    def _fail_write(*_args: object, **_kwargs: object) -> Path:
        raise OSError("disk full")

    monkeypatch.setattr("app.routes_reports.atomic_write_bytes", _fail_write)
    fail_write_res = client.post("/api/runs/CASE_02/export-pdf")
    assert fail_write_res.status_code == 500
    assert fail_write_res.json()["error_code"] == "REPORT_WRITE_FAILED"
    assert "Traceback" not in fail_write_res.json()["message"]

    # Guard failure -> clean 500 JSON error and file is NOT saved
    saved_pdf.unlink()

    def _fail_guard(*_args: object, **_kwargs: object) -> bytes:
        raise ReportIntegrityError("Numeric integrity check failed for test.")

    monkeypatch.setattr(report_service, "build_report", _fail_guard)
    guard_res = client.post("/api/runs/CASE_02/export-pdf")
    assert guard_res.status_code == 500
    assert guard_res.json()["error_code"] == "REPORT_INTEGRITY_ERROR"
    assert not saved_pdf.exists()
