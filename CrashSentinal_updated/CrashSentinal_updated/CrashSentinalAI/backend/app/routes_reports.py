import hashlib
import re
from pathlib import Path
from typing import Literal

from fastapi import APIRouter
from fastapi.responses import FileResponse
from pydantic import BaseModel

from app.agents import run_store
from app.agents.run_store import atomic_write_bytes
from app.config import settings
from app.errors import AppError
from app.schemas import ErrorResponse
from app.services import report_service
from app.services.report_service import ReportIntegrityError

router = APIRouter(prefix="/api", tags=["reports"])

_SAFE_REPORT_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*$")


class ExportReportResponse(BaseModel):
    """Response returned after exporting and verifying a preliminary report PDF."""

    report_id: str
    download_url: str
    sha256: str
    numbers_verified: Literal[True] = True


def _validate_report_id(report_id: str) -> str:
    if (
        not report_id
        or ".." in report_id
        or "/" in report_id
        or "\\" in report_id
        or "\x00" in report_id
        or Path(report_id).name != report_id
        or not _SAFE_REPORT_ID_RE.fullmatch(report_id)
    ):
        raise AppError(
            status_code=400,
            error_code="INVALID_REPORT_ID",
            message="Invalid report identifier.",
        )
    return report_id


@router.post(
    "/runs/{case_id}/export-pdf",
    response_model=ExportReportResponse,
    responses={
        404: {"model": ErrorResponse},
        409: {"model": ErrorResponse},
        500: {"model": ErrorResponse},
    },
)
def export_case_report_pdf(case_id: str) -> ExportReportResponse:
    """Build, verify, and persist a preliminary reconstruction PDF for a completed/saved run."""
    agent_run, audit_entries = run_store.default_run_store.get_run_for_export(case_id)
    run_id = agent_run.run_id or f"{agent_run.case_id}_saved"
    report_id = _validate_report_id(f"{case_id}-{run_id}")

    try:
        pdf_bytes = report_service.build_report(agent_run, audit_entries=audit_entries)
    except ReportIntegrityError as exc:
        raise AppError(
            status_code=500,
            error_code="REPORT_INTEGRITY_ERROR",
            message=str(exc),
        ) from exc

    target_path = settings.reports_dir / f"{report_id}.pdf"
    try:
        atomic_write_bytes(target_path, pdf_bytes, raise_on_error=True)
    except OSError as exc:
        raise AppError(
            status_code=500,
            error_code="REPORT_WRITE_FAILED",
            message="Failed to save the generated PDF report to disk.",
        ) from exc

    digest = hashlib.sha256(pdf_bytes).hexdigest()
    return ExportReportResponse(
        report_id=report_id,
        download_url=f"/api/reports/{report_id}/download",
        sha256=digest,
        numbers_verified=True,
    )


@router.get(
    "/reports/{report_id:path}/download",
    responses={
        400: {"model": ErrorResponse},
        404: {"model": ErrorResponse},
    },
)
def download_report_pdf(report_id: str) -> FileResponse:
    """Serve a generated preliminary reconstruction PDF by safe report_id."""
    safe_id = _validate_report_id(report_id)
    reports_root = settings.reports_dir.resolve()
    pdf_path = (reports_root / f"{safe_id}.pdf").resolve()
    if not pdf_path.is_relative_to(reports_root) or not pdf_path.is_file():
        raise AppError(
            status_code=404,
            error_code="REPORT_NOT_FOUND",
            message=f"Report '{safe_id}' was not found.",
        )
    return FileResponse(
        path=str(pdf_path),
        media_type="application/pdf",
        filename=f"{safe_id}.pdf",
    )
