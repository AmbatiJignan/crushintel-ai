from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import apply_demo_mode_env, get_cors_origins
from app.database import Base, engine
from app.errors import register_exception_handlers
from app.routes import router as cases_router
from app.routes_agent import router as agent_router
from app.routes_cases_upload import router as cases_upload_router
from app.routes_evaluation import router as evaluation_router
from app.routes_reports import router as reports_router


def create_app(init_db: bool = True) -> FastAPI:
    """Create and configure the FastAPI application."""
    apply_demo_mode_env()

    @asynccontextmanager
    async def app_lifespan(_app: FastAPI):
        if init_db:
            Base.metadata.create_all(bind=engine)
        yield

    application = FastAPI(
        title="CRASHINTEL AI Backend",
        version="0.1.0",
        debug=False,
        lifespan=app_lifespan,
    )
    application.add_middleware(
        CORSMiddleware,
        allow_origins=get_cors_origins(),
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    register_exception_handlers(application)
    application.include_router(cases_router)
    application.include_router(agent_router)
    application.include_router(cases_upload_router)
    application.include_router(evaluation_router)
    application.include_router(reports_router)
    return application


app = create_app()
