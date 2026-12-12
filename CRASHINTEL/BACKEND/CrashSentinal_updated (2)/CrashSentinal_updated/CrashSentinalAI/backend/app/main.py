from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from sqlalchemy.orm import Session

from app import blob_storage
from app.config import apply_demo_mode_env, get_cors_origins, settings
from app.database import Base, engine, ensure_schema_initialized, get_db
from app.errors import register_exception_handlers
from app.routes import router as cases_router
from app.routes_agent import router as agent_router
from app.routes_reconstruction import router as reconstruction_router
from app.routes_reports import router as reports_router


def create_app(init_db: bool = True) -> FastAPI:
    """Create and configure the FastAPI application."""
    apply_demo_mode_env()

    @asynccontextmanager
    async def app_lifespan(_app: FastAPI):
        if init_db:
            ensure_schema_initialized()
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

    @application.get("/", tags=["health"])
    def root_status() -> dict[str, str]:
        """Basic service status check."""
        return {"service": "CRUSHINTEL AI Backend", "status": "ok"}

    @application.get("/api/health", tags=["health"])
    def health_check(db: Session = Depends(get_db)) -> dict[str, object]:
        """Verify API liveness, database connectivity, and storage/AI availability without exposing secrets."""
        db_ok = True
        try:
            db.execute(text("SELECT 1"))
        except Exception:
            db_ok = False
        return {
            "status": "ok" if db_ok else "degraded",
            "database": "connected" if db_ok else "error",
            "database_dialect": str(engine.url.get_backend_name()),
            "blob_storage_enabled": blob_storage.is_blob_enabled(),
            "gemini_configured": bool(settings.gemini_api_key and settings.gemini_api_key.strip()),
        }

    application.include_router(cases_router)
    application.include_router(agent_router)
    application.include_router(reconstruction_router)
    application.include_router(reports_router)
    return application


app = create_app()
