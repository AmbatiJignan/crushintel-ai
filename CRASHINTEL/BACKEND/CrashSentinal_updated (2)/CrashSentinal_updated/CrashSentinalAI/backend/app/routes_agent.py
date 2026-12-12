import mimetypes
from typing import Any

from fastapi import APIRouter, Depends
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.agents import run_store
from app.agents.review import ReviewRequest
from app.agents.run_store import (
    DemoCaseInfo,
    ResumeMeasurementRequest,
    StartRunResponse,
)
from app.database import get_db
from app.schemas import ErrorResponse

router = APIRouter(prefix="/api", tags=["agent"])


@router.get(
    "/demo-cases",
    response_model=list[DemoCaseInfo],
)
def list_demo_cases() -> list[DemoCaseInfo]:
    """List available synthetic demo cases and whether each has an existing run."""
    return run_store.default_run_store.list_demo_cases()


@router.get(
    "/demo-cases/{case_id}/files/{name:path}",
    responses={
        400: {"model": ErrorResponse},
        404: {"model": ErrorResponse},
    },
)
def get_demo_case_file(case_id: str, name: str) -> FileResponse:
    """Serve a whitelisted evidence photo belonging to the specified demo case."""
    photo_path = run_store.default_run_store.resolve_case_photo(case_id, name)
    media_type, _ = mimetypes.guess_type(photo_path.name)
    return FileResponse(
        path=str(photo_path),
        media_type=media_type or "application/octet-stream",
        filename=photo_path.name,
    )


@router.post(
    "/runs/{case_id}/start",
    response_model=StartRunResponse,
    responses={404: {"model": ErrorResponse}},
)
def start_case_run(
    case_id: str,
    planner_mode: str | None = None,
    db: Session = Depends(get_db),
) -> StartRunResponse:
    """Start the investigator agent asynchronously on a DB case or demo case."""
    return run_store.default_run_store.start_run(case_id, planner_mode=planner_mode, db=db)


@router.get(
    "/runs/{case_id}",
    responses={404: {"model": ErrorResponse}},
)
def get_case_run(case_id: str, db: Session = Depends(get_db)) -> dict[str, Any]:
    """Retrieve the current persisted investigation run JSON for a DB or demo case."""
    return run_store.default_run_store.get_run(case_id, db=db)


@router.post(
    "/runs/{case_id}/resume",
    responses={
        404: {"model": ErrorResponse},
        409: {"model": ErrorResponse},
        422: {"model": ErrorResponse},
    },
)
def resume_case_run(
    case_id: str,
    payload: ResumeMeasurementRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Apply validated skid measurements in-memory, archive prior run, resume, and audit."""
    return run_store.default_run_store.resume_run(case_id, payload, db=db)


@router.post(
    "/runs/{case_id}/review",
    responses={
        404: {"model": ErrorResponse},
        409: {"model": ErrorResponse},
        422: {"model": ErrorResponse},
    },
)
def review_case_indicator(
    case_id: str,
    payload: ReviewRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Apply a human reviewer decision to a risk indicator and recompute risk & routing."""
    return run_store.default_run_store.review_indicator(case_id, payload, db=db)
