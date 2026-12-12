from datetime import datetime, timezone

from sqlalchemy import DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


class Case(Base):
    """Uploaded or synthetic accident investigation case."""

    __tablename__ = "cases"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    case_number: Mapped[str] = mapped_column(String(32), unique=True, nullable=False, index=True)
    accident_type: Mapped[str] = mapped_column(String(100), nullable=False)
    location_text: Mapped[str] = mapped_column(String(500), nullable=False)
    road_condition: Mapped[str] = mapped_column(String(100), nullable=False)
    status: Mapped[str] = mapped_column(String(50), nullable=False, default="OPEN")
    data_origin: Mapped[str] = mapped_column(String(32), nullable=False, default="SYNTHETIC")
    accident_description: Mapped[str | None] = mapped_column(String(2000), nullable=True)
    occurred_at: Mapped[str | None] = mapped_column(String(64), nullable=True)
    road_type: Mapped[str | None] = mapped_column(String(64), nullable=True)
    weather: Mapped[str | None] = mapped_column(String(64), nullable=True)
    vehicle_a_model: Mapped[str] = mapped_column(String(64), nullable=False, default="toyota_fortuner")
    vehicle_b_model: Mapped[str] = mapped_column(String(64), nullable=False, default="mercedes_gls_580")
    skid_length_m: Mapped[float | None] = mapped_column(Float, nullable=True)
    skid_owner: Mapped[str | None] = mapped_column(String(32), nullable=True)
    pipeline_stage: Mapped[str] = mapped_column(String(64), nullable=False, default="CREATED")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utc_now)

    evidence_files: Mapped[list["EvidenceFile"]] = relationship(
        back_populates="case",
        cascade="all, delete-orphan",
        order_by="EvidenceFile.id",
    )


class EvidenceFile(Base):
    """Uploaded evidence artifact belonging to a case."""

    __tablename__ = "evidence_files"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    case_id: Mapped[int] = mapped_column(
        Integer,
        ForeignKey("cases.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    kind: Mapped[str] = mapped_column(String(32), nullable=False)
    label: Mapped[str] = mapped_column(String(32), nullable=False)
    storage_key: Mapped[str] = mapped_column(String(512), nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    mime_type: Mapped[str] = mapped_column(String(100), nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    uploaded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utc_now)

    case: Mapped[Case] = relationship(back_populates="evidence_files")


class AgentRunRecord(Base):
    """Persistent investigation run state and audit trail for database-backed deployments."""

    __tablename__ = "agent_runs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    case_number: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    run_id: Mapped[str] = mapped_column(String(64), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False)
    pipeline_stage: Mapped[str] = mapped_column(String(64), nullable=False, default="CREATED")
    run_json: Mapped[str] = mapped_column(Text, nullable=False)
    audit_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    versions_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utc_now, onupdate=_utc_now
    )


class ReportRecord(Base):
    """Persistent metadata and Blob reference for generated PDF reports."""

    __tablename__ = "report_records"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    report_id: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    case_number: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    blob_url: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utc_now)
