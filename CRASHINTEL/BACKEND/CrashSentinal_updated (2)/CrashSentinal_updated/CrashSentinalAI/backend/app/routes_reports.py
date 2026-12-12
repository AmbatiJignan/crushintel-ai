import hashlib
import inspect
import re
from pathlib import Path
from typing import Any, Literal

from datetime import datetime, timezone
from fastapi import APIRouter, Body, Depends
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import blob_storage
from app.agents import run_store
from app.agents.run_store import atomic_write_bytes
from app.config import settings
from app.database import get_db
from app.errors import AppError
from app.models import ReportRecord
from app.schemas import ErrorResponse
from app.services import report_service
from app.services.reconstruction_service import build_reconstruction_payload
from app.services.report_service import ReportIntegrityError, _decode_screenshot_bytes

router = APIRouter(prefix="/api", tags=["reports"])

_SAFE_REPORT_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*$")


class ScreenshotInput(BaseModel):
    """Single 3D WebGL screenshot payload captured by the CRUSHINTEL viewer."""

    view_name: str = Field(..., min_length=1, max_length=64)
    caption: str | None = Field(default=None, max_length=240)
    data_url: str = Field(..., min_length=32)


class ExportReportRequest(BaseModel):
    """Optional JSON body carrying captured 3D WebGL views for PDF inclusion."""

    screenshots: list[ScreenshotInput] = Field(default_factory=list, max_length=10)


class ExportReportResponse(BaseModel):
    """Response returned after exporting and verifying a preliminary report PDF."""

    report_id: str
    download_url: str
    sha256: str
    numbers_verified: Literal[True] = True
    screenshots_included: int = 0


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
def export_case_report_pdf(
    case_id: str,
    payload: ExportReportRequest | None = Body(default=None),
    db: Session = Depends(get_db),
) -> ExportReportResponse:
    """Build, verify, and persist a preliminary reconstruction PDF for a completed/saved run."""
    getter = run_store.default_run_store.get_run_for_export
    sig = inspect.signature(getter)
    if "db" in sig.parameters:
        agent_run, audit_entries = getter(case_id, db=db)
    else:
        agent_run, audit_entries = getter(case_id)

    run_id = agent_run.run_id or f"{agent_run.case_id}_saved"
    report_id = _validate_report_id(f"{case_id}-{run_id}")

    validated_shots: list[dict[str, Any]] = []
    if payload is not None:
        for shot in payload.screenshots:
            if _decode_screenshot_bytes(shot.data_url) is None:
                raise AppError(
                    status_code=422,
                    error_code="INVALID_SCREENSHOT",
                    message=f"Screenshot '{shot.view_name}' must be a valid PNG or JPEG base64 image under 5 MB.",
                )
            validated_shots.append(
                {
                    "view_name": shot.view_name,
                    "caption": shot.caption or f"3D WebGL View: {shot.view_name}",
                    "data_url": shot.data_url,
                }
            )

    reconstruction = build_reconstruction_payload(agent_run)

    try:
        pdf_bytes = report_service.build_report(
            agent_run,
            audit_entries=audit_entries,
            reconstruction=reconstruction,
            screenshots=validated_shots if payload is not None else None,
        )
    except ReportIntegrityError as exc:
        raise AppError(
            status_code=500,
            error_code="REPORT_INTEGRITY_ERROR",
            message=str(exc),
        ) from exc

    target_path = settings.reports_dir / f"{report_id}.pdf"
    blob_url: str | None = None
    try:
        atomic_write_bytes(target_path, pdf_bytes, raise_on_error=True)
    except OSError as exc:
        if not blob_storage.is_blob_enabled():
            raise AppError(
                status_code=500,
                error_code="REPORT_WRITE_FAILED",
                message="Failed to save the generated PDF report to disk.",
            ) from exc

    try:
        blob_url = blob_storage.upload_bytes(
            f"reports/{report_id}.pdf",
            pdf_bytes,
            content_type="application/pdf",
        )
    except Exception as exc:
        raise AppError(
            status_code=500,
            error_code="REPORT_WRITE_FAILED",
            message="Failed to persist the generated PDF report to cloud storage.",
        ) from exc

    digest = hashlib.sha256(pdf_bytes).hexdigest()
    try:
        existing_rec = db.scalars(
            select(ReportRecord).where(ReportRecord.report_id == report_id)
        ).first()
        if existing_rec is None:
            existing_rec = ReportRecord(
                report_id=report_id,
                case_number=str(agent_run.case_id),
                sha256=digest,
                size_bytes=len(pdf_bytes),
                blob_url=blob_url or f"reports/{report_id}.pdf",
            )
            db.add(existing_rec)
        else:
            existing_rec.case_number = str(agent_run.case_id)
            existing_rec.sha256 = digest
            existing_rec.size_bytes = len(pdf_bytes)
            existing_rec.blob_url = blob_url or existing_rec.blob_url
        db.commit()
    except Exception:
        db.rollback()

    return ExportReportResponse(
        report_id=report_id,
        download_url=f"/api/reports/{report_id}/download",
        sha256=digest,
        numbers_verified=True,
        screenshots_included=len(validated_shots),
    )


class ReportSummaryItem(BaseModel):
    report_id: str
    case_id: str
    download_url: str
    size_bytes: int
    created_at_iso: str


@router.get(
    "/reports",
    response_model=list[ReportSummaryItem],
)
def list_generated_reports(
    case_id: str | None = None,
    db: Session = Depends(get_db),
) -> list[ReportSummaryItem]:
    """List persisted PDF reports sorted newest-first, optionally filtered by case ID or case_number."""
    aliases: set[str] = set()
    if case_id and case_id.strip():
        clean = case_id.strip()
        aliases.add(clean)
        try:
            _path, cdata = run_store.default_run_store.resolve_case(clean, db=db)
            if cdata.get("case_number"):
                aliases.add(str(cdata["case_number"]))
            if cdata.get("case_id"):
                aliases.add(str(cdata["case_id"]))
            if cdata.get("db_case_id") is not None:
                aliases.add(str(cdata["db_case_id"]))
        except Exception:
            pass

    items_by_id: dict[str, tuple[float, ReportSummaryItem]] = {}

    try:
        db_records = db.scalars(
            select(ReportRecord).order_by(ReportRecord.created_at.desc(), ReportRecord.id.desc())
        ).all()
        for rec in db_records:
            if aliases and rec.case_number not in aliases:
                continue
            ts = rec.created_at.timestamp() if rec.created_at else 0.0
            iso = (rec.created_at or datetime.now(timezone.utc)).isoformat()
            items_by_id[rec.report_id] = (
                ts,
                ReportSummaryItem(
                    report_id=rec.report_id,
                    case_id=rec.case_number,
                    download_url=f"/api/reports/{rec.report_id}/download",
                    size_bytes=rec.size_bytes,
                    created_at_iso=iso,
                ),
            )
    except Exception:
        pass

    reports_root = settings.reports_dir.resolve()
    if reports_root.is_dir():
        for pdf in reports_root.glob("*.pdf"):
            stem = pdf.stem
            if stem in items_by_id:
                continue
            prefix = stem.rsplit("-", 1)[0] if "-" in stem else stem
            if aliases and prefix not in aliases:
                continue
            stat = pdf.stat()
            iso = datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).isoformat()
            items_by_id[stem] = (
                stat.st_mtime,
                ReportSummaryItem(
                    report_id=stem,
                    case_id=prefix,
                    download_url=f"/api/reports/{stem}/download",
                    size_bytes=stat.st_size,
                    created_at_iso=iso,
                ),
            )

    sorted_items = sorted(items_by_id.values(), key=lambda x: x[0], reverse=True)
    return [it for _, it in sorted_items]


@router.get(
    "/reports/{report_id:path}/download",
    responses={
        400: {"model": ErrorResponse},
        404: {"model": ErrorResponse},
    },
)
def download_report_pdf(
    report_id: str,
    db: Session = Depends(get_db),
) -> FileResponse:
    """Serve a generated preliminary reconstruction PDF by safe report_id."""
    safe_id = _validate_report_id(report_id)
    reports_root = settings.reports_dir.resolve()
    pdf_path = (reports_root / f"{safe_id}.pdf").resolve()
    if not pdf_path.is_relative_to(reports_root):
        raise AppError(
            status_code=400,
            error_code="INVALID_REPORT_ID",
            message="Invalid report identifier.",
        )
    if not pdf_path.is_file():
        blob_target = f"reports/{safe_id}.pdf"
        try:
            rec = db.scalars(select(ReportRecord).where(ReportRecord.report_id == safe_id)).first()
            if rec is not None and rec.blob_url:
                blob_target = rec.blob_url
        except Exception:
            pass
        blob_storage.ensure_local_file(pdf_path, blob_target)

    if not pdf_path.is_file():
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
