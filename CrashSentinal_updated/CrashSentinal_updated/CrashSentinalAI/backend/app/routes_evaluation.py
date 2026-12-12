from fastapi import APIRouter, Query

from app.services.evaluation_service import EvaluationReport, run_evaluation

router = APIRouter(prefix="/api", tags=["evaluation"])


@router.get("/evaluation", response_model=EvaluationReport)
def get_evaluation(
    cache_only: bool = Query(
        default=True,
        description="Replay cached model outputs deterministically without calling live Gemini APIs.",
    ),
) -> EvaluationReport:
    """Run the 7-category CrashSentinelAI evaluation suite and return structured results."""
    return run_evaluation(cache_only=cache_only)
