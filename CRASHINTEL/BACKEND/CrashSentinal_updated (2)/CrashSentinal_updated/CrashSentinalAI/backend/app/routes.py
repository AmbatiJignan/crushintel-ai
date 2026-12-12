from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.agents import run_store
from app.agents.run_store import StartRunResponse
from app.config import settings
from app.database import get_db
from app.errors import AppError
from app.models import Case, EvidenceFile
from app.schemas import (
    CaseCreateRequest,
    CaseDetailResponse,
    CaseResponse,
    CaseUpdateRequest,
    ErrorResponse,
    EvidenceLabel,
    EvidenceLabelUpdateRequest,
    EvidenceResponse,
)
from app.storage import save_evidence_file

router = APIRouter(prefix="/api/cases", tags=["cases"])


def _resolve_db_case(db: Session, case_ref: str, *, with_evidence: bool = True) -> Case:
    """Resolve an uploaded case by numeric DB id or persistent case_number (e.g. CI-2026-0001)."""
    stmt = select(Case)
    if with_evidence:
        stmt = stmt.options(selectinload(Case.evidence_files))
    if case_ref.isdigit():
        stmt = stmt.where(Case.id == int(case_ref))
    else:
        stmt = stmt.where(Case.case_number == case_ref.strip())
    case = db.scalars(stmt).first()
    if case is None:
        raise AppError(
            status_code=404,
            error_code="CASE_NOT_FOUND",
            message=f"Case {case_ref} was not found.",
        )
    return case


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


@router.get(
    "",
    response_model=list[CaseDetailResponse],
)
def list_cases(db: Session = Depends(get_db)) -> list[Case]:
    """List uploaded accident investigation cases newest-first."""
    stmt = (
        select(Case)
        .options(selectinload(Case.evidence_files))
        .order_by(Case.id.desc())
    )
    return list(db.scalars(stmt).all())


@router.post(
    "",
    response_model=CaseResponse,
    status_code=status.HTTP_201_CREATED,
    responses={422: {"model": ErrorResponse}},
)
def create_case(payload: CaseCreateRequest, db: Session = Depends(get_db)) -> Case:
    """Validate input, create an investigation case, and assign a zero-padded case_number."""
    case = Case(
        case_number=_generate_case_number(db),
        accident_type=payload.accident_type,
        location_text=payload.location_text,
        road_condition=payload.road_condition,
        status=payload.status,
        data_origin=payload.data_origin,
        accident_description=payload.accident_description,
        occurred_at=payload.occurred_at,
        road_type=payload.road_type,
        weather=payload.weather,
        vehicle_a_model=payload.vehicle_a_model,
        vehicle_b_model=payload.vehicle_b_model,
        skid_length_m=payload.skid_length_m,
        skid_owner=payload.skid_owner,
        pipeline_stage="CREATED",
    )
    db.add(case)
    db.commit()
    db.refresh(case)
    return case


@router.post(
    "/{case_ref}/evidence",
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
    case_ref: str,
    file: UploadFile = File(...),
    label: EvidenceLabel = Form(...),
    db: Session = Depends(get_db),
) -> EvidenceFile:
    """Validate and store an evidence file for an existing case."""
    case = _resolve_db_case(db, case_ref, with_evidence=False)

    stored = await save_evidence_file(
        upload=file,
        case_id=case.id,
        originals_dir=settings.originals_dir,
        max_bytes=settings.max_upload_bytes,
    )

    evidence = EvidenceFile(
        case_id=case.id,
        kind=stored.kind,
        label=label,
        storage_key=stored.storage_key,
        sha256=stored.sha256,
        mime_type=stored.mime_type,
        size_bytes=stored.size_bytes,
    )
    try:
        db.add(evidence)
        case.pipeline_stage = "EVIDENCE_READY"
        db.commit()
        db.refresh(evidence)
    except Exception:
        db.rollback()
        stored.absolute_path.unlink(missing_ok=True)
        from app import blob_storage

        blob_storage.delete_blob(f"originals/{stored.storage_key}")
        raise

    return evidence


@router.get(
    "/{case_ref}/evidence",
    response_model=list[EvidenceResponse],
    responses={404: {"model": ErrorResponse}},
)
def list_case_evidence(case_ref: str, db: Session = Depends(get_db)) -> list[EvidenceFile]:
    """List uploaded evidence files belonging to a case."""
    case = _resolve_db_case(db, case_ref, with_evidence=True)
    return list(case.evidence_files)


@router.patch(
    "/{case_ref}/evidence/{evidence_id}",
    response_model=EvidenceResponse,
    responses={404: {"model": ErrorResponse}},
)
def update_evidence_label(
    case_ref: str,
    evidence_id: int,
    payload: EvidenceLabelUpdateRequest,
    db: Session = Depends(get_db),
) -> EvidenceFile:
    """Allow investigator review/correction of an uploaded evidence item's vehicle/document label."""
    case = _resolve_db_case(db, case_ref, with_evidence=False)
    evidence = db.scalars(
        select(EvidenceFile).where(
            EvidenceFile.id == evidence_id,
            EvidenceFile.case_id == case.id,
        )
    ).first()
    if evidence is None:
        raise AppError(
            status_code=404,
            error_code="FILE_NOT_FOUND",
            message=f"Evidence {evidence_id} for case {case_ref} was not found.",
        )
    evidence.label = payload.label
    db.commit()
    db.refresh(evidence)
    return evidence


@router.get(
    "/{case_ref}/evidence/{evidence_id}/file",
    responses={404: {"model": ErrorResponse}},
)
def get_uploaded_evidence_file(
    case_ref: str,
    evidence_id: int,
    db: Session = Depends(get_db),
) -> FileResponse:
    """Serve an uploaded evidence file belonging to the specified case safely."""
    case = _resolve_db_case(db, case_ref, with_evidence=False)
    evidence = db.scalars(
        select(EvidenceFile).where(
            EvidenceFile.id == evidence_id,
            EvidenceFile.case_id == case.id,
        )
    ).first()
    if evidence is None:
        raise AppError(
            status_code=404,
            error_code="FILE_NOT_FOUND",
            message=f"Evidence {evidence_id} for case {case_ref} was not found.",
        )
    originals_root = settings.originals_dir.resolve()
    file_path = (originals_root / evidence.storage_key).resolve()
    if not file_path.is_relative_to(originals_root):
        raise AppError(
            status_code=404,
            error_code="FILE_NOT_FOUND",
            message="Evidence file is unavailable on disk.",
        )
    if not file_path.is_file():
        from app import blob_storage

        blob_storage.ensure_local_file(file_path, f"originals/{evidence.storage_key}")
    if not file_path.is_file():
        raise AppError(
            status_code=404,
            error_code="FILE_NOT_FOUND",
            message="Evidence file is unavailable on disk.",
        )
    return FileResponse(
        path=str(file_path),
        media_type=evidence.mime_type,
        filename=Path(evidence.storage_key).name,
    )


@router.post(
    "/{case_ref}/start",
    response_model=StartRunResponse,
    responses={404: {"model": ErrorResponse}},
)
def start_uploaded_case_investigation(
    case_ref: str,
    planner_mode: str | None = None,
    db: Session = Depends(get_db),
) -> StartRunResponse:
    """Trigger the LangGraph investigator workflow for an uploaded DB-backed case."""
    case = _resolve_db_case(db, case_ref, with_evidence=False)
    return run_store.default_run_store.start_run(str(case.id), planner_mode=planner_mode, db=db)


@router.get(
    "/{case_ref}",
    response_model=CaseDetailResponse,
    responses={404: {"model": ErrorResponse}},
)
def get_case(case_ref: str, db: Session = Depends(get_db)) -> Case:
    """Retrieve case details along with its uploaded evidence files."""
    return _resolve_db_case(db, case_ref, with_evidence=True)


@router.patch(
    "/{case_ref}",
    response_model=CaseDetailResponse,
    responses={404: {"model": ErrorResponse}, 422: {"model": ErrorResponse}},
)
def update_case(
    case_ref: str,
    payload: CaseUpdateRequest,
    db: Session = Depends(get_db),
) -> Case:
    """Update editable accident case metadata in the authoritative SQLite database."""
    case = _resolve_db_case(db, case_ref, with_evidence=True)
    updates = payload.model_dump(exclude_unset=True)
    for field, val in updates.items():
        if isinstance(val, str):
            val = val.strip()
            if field in {"accident_type", "location_text", "road_condition", "status"} and not val:
                raise AppError(
                    status_code=422,
                    error_code="VALIDATION_ERROR",
                    message=f"{field} must not be empty.",
                )
        setattr(case, field, val)
    db.commit()
    db.refresh(case)
    return case


@router.delete(
    "/{case_ref}",
    responses={404: {"model": ErrorResponse}},
)
def delete_case(case_ref: str, db: Session = Depends(get_db)) -> dict[str, object]:
    """Delete an uploaded case and its evidence files/blobs while intentionally retaining historical PDF reports."""
    case = _resolve_db_case(db, case_ref, with_evidence=True)
    case_num = case.case_number
    case_id_int = case.id
    originals_root = settings.originals_dir.resolve()
    paths_to_remove: list[Path] = []
    blob_keys_to_remove: list[str] = []
    for ev in case.evidence_files:
        blob_keys_to_remove.append(f"originals/{ev.storage_key}")
        p = (originals_root / ev.storage_key).resolve()
        if p.is_relative_to(originals_root) and p.is_file():
            paths_to_remove.append(p)

    db.delete(case)
    db.commit()
    for p in paths_to_remove:
        p.unlink(missing_ok=True)
    from app import blob_storage

    for bkey in blob_keys_to_remove:
        blob_storage.delete_blob(bkey)
    run_store.default_run_store.purge_case_runs(case_num)
    return {"deleted": True, "id": case_id_int, "case_number": case_num}
