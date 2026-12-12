from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.agents import run_store
from app.database import get_db
from app.errors import AppError
from app.schemas import ErrorResponse
from app.schemas.reconstruction import ReconstructionPayload
from app.services.reconstruction_service import build_reconstruction_payload

router = APIRouter(prefix="/api", tags=["reconstruction"])


@router.get(
    "/runs/{case_id}/reconstruction",
    response_model=ReconstructionPayload,
    responses={
        404: {"model": ErrorResponse},
        409: {"model": ErrorResponse},
    },
)
def get_case_reconstruction(
    case_id: str,
    duration_s: int = 10,
    db: Session = Depends(get_db),
) -> ReconstructionPayload:
    """Return a validated, provenance-tagged 3D reconstruction JSON payload for a case run."""
    agent_run, _audit = run_store.default_run_store.get_run_for_export(case_id, db=db)
    if agent_run.status == "FAILED":
        raise AppError(
            status_code=409,
            error_code="RUN_FAILED",
            message=agent_run.error or f"Investigation run for '{case_id}' failed.",
        )
    return build_reconstruction_payload(agent_run, duration_s=duration_s)
