from fastapi import APIRouter, File, Form, UploadFile, status

from app.agents import run_store
from app.agents.case_builder import CreatedDemoCaseResponse, create_user_supplied_case
from app.schemas import ErrorResponse

router = APIRouter(prefix="/api", tags=["agent"])


@router.post(
    "/demo-cases",
    response_model=CreatedDemoCaseResponse,
    status_code=status.HTTP_201_CREATED,
    responses={422: {"model": ErrorResponse}},
)
async def create_demo_case(
    case_title: str | None = Form(None),
    road_condition: str | None = Form(None),
    fir_text: str | None = Form(None),
    fir_file: UploadFile | None = File(None),
    photo_vehicle_a: UploadFile | None = File(None),
    photo_vehicle_b: UploadFile | None = File(None),
    skid_length_m: str | None = Form(None),
    skid_owner: str | None = Form(None),
    insurer_records: str | None = Form(None),
    dashcam_events: str | None = Form(None),
) -> CreatedDemoCaseResponse:
    """Create a validated USER_SUPPLIED demo case without automatically starting a run."""
    store = run_store.default_run_store
    created = await create_user_supplied_case(
        cases_dir=store.cases_dir,
        uploads_dir=store.uploads_dir,
        case_title=case_title,
        road_condition=road_condition,
        fir_text=fir_text,
        fir_file=fir_file,
        photo_vehicle_a=photo_vehicle_a,
        photo_vehicle_b=photo_vehicle_b,
        skid_length_m=skid_length_m,
        skid_owner=skid_owner,
        insurer_records=insurer_records,
        dashcam_events=dashcam_events,
    )
    store.invalidate_cases_cache()
    return created
