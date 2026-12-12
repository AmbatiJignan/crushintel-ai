from datetime import datetime, timezone

from fastapi import APIRouter, Depends, File, Form, UploadFile, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.config import settings
from app.database import get_db
from app.errors import AppError
from app.models import Case, EvidenceFile
from app.schemas import (
    CaseCreateRequest,
    CaseDetailResponse,
    CaseResponse,
    ErrorResponse,
    EvidenceLabel,
    EvidenceResponse,
)
from app.storage import save_evidence_file

router = APIRouter(prefix="/api/cases", tags=["cases"])


def _generate_case_number(db: Session) -> str:
    year = datetime.now(timezone.utc).year
    prefix = f"CI-{year}-"
    existing_numbers = db.scalars(
        select(Case.case_number).where(Case.case_number.like(f"{prefix}%"))
    ).all()

    max_seq = 0
    for number in existing_numbers:
        suffix = number.removeprefix(prefix)
        if suffix.isdigit():
            max_seq = max(max_seq, int(suffix))

    return f"{prefix}{max_seq + 1:04d}"


@router.post(
    "",
    response_model=CaseResponse,
    status_code=status.HTTP_201_CREATED,
    responses={422: {"model": ErrorResponse}},
)
def create_case(payload: CaseCreateRequest, db: Session = Depends(get_db)) -> Case:
    """Validate input, create a synthetic case, and assign a zero-padded case_number."""
    case = Case(
        case_number=_generate_case_number(db),
        accident_type=payload.accident_type,
        location_text=payload.location_text,
        road_condition=payload.road_condition,
        status=payload.status,
        data_origin="SYNTHETIC",
    )
    db.add(case)
    db.commit()
    db.refresh(case)
    return case


@router.post(
    "/{case_id}/evidence",
    response_model=EvidenceResponse,
    status_code=status.HTTP_201_CREATED,
    responses={
        400: {"model": ErrorResponse},
        404: {"model": ErrorResponse},
        413: {"model": ErrorResponse},
        422: {"model": ErrorResponse},
    },
)
async def upload_evidence(
    case_id: int,
    file: UploadFile = File(...),
    label: EvidenceLabel = Form(...),
    db: Session = Depends(get_db),
) -> EvidenceFile:
    """Validate and store an evidence file for an existing case."""
    case = db.get(Case, case_id)
    if case is None:
        raise AppError(
            status_code=404,
            error_code="CASE_NOT_FOUND",
            message=f"Case {case_id} was not found.",
        )

    stored = await save_evidence_file(
        upload=file,
        case_id=case_id,
        originals_dir=settings.originals_dir,
        max_bytes=settings.max_upload_bytes,
    )

    evidence = EvidenceFile(
        case_id=case_id,
        kind=stored.kind,
        label=label,
        storage_key=stored.storage_key,
        sha256=stored.sha256,
        mime_type=stored.mime_type,
        size_bytes=stored.size_bytes,
    )
    try:
        db.add(evidence)
        db.commit()
        db.refresh(evidence)
    except Exception:
        db.rollback()
        stored.absolute_path.unlink(missing_ok=True)
        raise

    return evidence


@router.get(
    "/{case_id}",
    response_model=CaseDetailResponse,
    responses={404: {"model": ErrorResponse}},
)
def get_case(case_id: int, db: Session = Depends(get_db)) -> Case:
    """Retrieve case details along with its uploaded evidence files."""
    stmt = select(Case).where(Case.id == case_id).options(selectinload(Case.evidence_files))
    case = db.scalars(stmt).first()
    if case is None:
        raise AppError(
            status_code=404,
            error_code="CASE_NOT_FOUND",
            message=f"Case {case_id} was not found.",
        )
    return case
