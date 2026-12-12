import copy
import inspect
import json
import logging
import math
import os
import re
import tempfile
import threading
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app import blob_storage
from app.agents.review import ReviewRequest, apply_indicator_review
from app.agents.state import AgentRun
from app.config import (
    BACKEND_DIR,
    apply_demo_mode_env,
    is_demo_mode,
    is_vercel_runtime,
    settings,
)
from app.database import SessionLocal, ensure_schema_initialized
from app.errors import AppError
from app.models import AgentRunRecord, Case

DEFAULT_CASES_DIR = BACKEND_DIR / "data" / "cases"
DEFAULT_RUNS_DIR = (
    Path("/tmp/crushintel/runs") if is_vercel_runtime() else (BACKEND_DIR / "data" / "runs")
)
_VERSION_FILE_RE = re.compile(r"\.v(\d+)$")
_REPLACE_MAX_RETRIES = 5
_REPLACE_RETRY_DELAY_S = 0.05

logger = logging.getLogger(__name__)


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def atomic_write_bytes(
    target_path: Path,
    content: bytes,
    *,
    raise_on_error: bool = False,
) -> Path:
    """Atomic binary write via same-dir temp file and os.replace with PermissionError retries."""
    tmp_path: Path | None = None
    try:
        target_path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(
            mode="wb",
            dir=target_path.parent,
            prefix=f".{target_path.stem}.",
            suffix=".tmp",
            delete=False,
        ) as tmp_file:
            tmp_path = Path(tmp_file.name)
            tmp_file.write(content)
            tmp_file.flush()
            os.fsync(tmp_file.fileno())

        for attempt in range(_REPLACE_MAX_RETRIES + 1):
            try:
                os.replace(tmp_path, target_path)
                tmp_path = None
                return target_path
            except PermissionError:
                if attempt < _REPLACE_MAX_RETRIES:
                    time.sleep(_REPLACE_RETRY_DELAY_S)
                    continue
                if raise_on_error:
                    raise
                logger.warning(
                    "Best-effort disk write skipped for %s after %d PermissionError retries.",
                    target_path.name,
                    _REPLACE_MAX_RETRIES,
                )
                return target_path
    except OSError as exc:
        if raise_on_error:
            raise
        logger.warning(
            "Best-effort disk write failed for %s (%s).",
            target_path.name,
            type(exc).__name__,
        )
    finally:
        if tmp_path is not None:
            try:
                tmp_path.unlink(missing_ok=True)
            except OSError:
                pass
    return target_path


def atomic_write_text(target_path: Path, content: str) -> Path:
    """Best-effort atomic UTF-8 text write using the shared safe-write helper."""
    return atomic_write_bytes(
        target_path,
        content.encode("utf-8"),
        raise_on_error=False,
    )


class DemoCaseInfo(BaseModel):
    """Summary metadata for a synthetic demo case."""

    case_id: str
    title: str
    has_run: bool


class StartRunResponse(BaseModel):
    """Immediate response returned when starting or reusing an active agent run."""

    run_id: str
    status: Literal["RUNNING", "COMPLETED", "FAILED"]


class ResumeMeasurementRequest(BaseModel):
    """Validated measurement update submitted to resume a case investigation."""

    skid_length_m: float
    skid_owner: Literal["VEHICLE_A", "VEHICLE_B"] | None = None

    @field_validator("skid_length_m", mode="before")
    @classmethod
    def _reject_bool_skid_length(cls, value: Any) -> Any:
        if isinstance(value, bool):
            raise ValueError("skid_length_m must be a positive number")
        return value

    @field_validator("skid_length_m")
    @classmethod
    def _validate_positive_skid_length(cls, value: float) -> float:
        if not math.isfinite(value) or value <= 0:
            raise ValueError("skid_length_m must be a finite positive number")
        return value


class AuditEntry(BaseModel):
    """Audit record written when a demo user adds missing measurements."""

    actor: Literal["demo_user"] = "demo_user"
    action: Literal["ADD_MEASUREMENT"] = "ADD_MEASUREMENT"
    before: dict[str, Any] = Field(default_factory=dict)
    after: dict[str, Any] = Field(default_factory=dict)
    timestamp: str


@dataclass
class _ActiveRun:
    run_id: str
    thread: threading.Thread


def _derive_case_title(case_id: str, case_data: dict[str, Any]) -> str:
    explicit = str(case_data.get("title") or "").strip()
    if explicit:
        return explicit
    pretty_id = case_id.replace("_", " ").title()
    road = str(case_data.get("road_condition") or "").strip()
    if road:
        return f"{pretty_id} — {road.title()} Road"
    return pretty_id


def _measurements_equal(before: dict[str, Any], after: dict[str, Any]) -> bool:
    """Return True when two measurement dicts represent the same skid length and owner."""
    if set(before.keys()) != set(after.keys()):
        return False
    for key in before:
        b_val = before[key]
        a_val = after[key]
        if isinstance(b_val, (int, float)) and not isinstance(b_val, bool) and isinstance(a_val, (int, float)) and not isinstance(a_val, bool):
            if not math.isclose(float(b_val), float(a_val), rel_tol=0.0, abs_tol=1e-9):
                return False
        elif b_val != a_val:
            return False
    return True


def _call_with_supported_kwargs(fn: Any, *args: Any, **kwargs: Any) -> Any:
    """Invoke fn passing only kwargs accepted by its signature (or all if **kwargs exists)."""
    sig = inspect.signature(fn)
    accepts_var_kw = any(
        p.kind == inspect.Parameter.VAR_KEYWORD for p in sig.parameters.values()
    )
    if accepts_var_kw:
        return fn(*args, **kwargs)
    filtered = {k: v for k, v in kwargs.items() if k in sig.parameters}
    return fn(*args, **filtered)


def serialize_run(
    agent_run: AgentRun,
    *,
    review_history: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Serialize an AgentRun to the HTTP JSON shape, including `scores`, `pipeline_stage`, and `review_history`."""
    payload = agent_run.model_dump(mode="json")
    payload["run_id"] = agent_run.run_id or f"{agent_run.case_id}_saved"
    payload["status"] = agent_run.status
    payload["pipeline_stage"] = agent_run.pipeline_stage
    payload["scores"] = payload.get("risk", {})
    payload["review_history"] = list(review_history) if review_history is not None else []
    return payload


def _build_case_input_from_db_case(case: Case) -> dict[str, Any]:
    """Build a complete investigator `case_input` dictionary from a SQLite Case + EvidenceFiles."""
    photos: list[dict[str, Any]] = []
    document_files: list[dict[str, Any]] = []
    originals_root = settings.originals_dir

    for ev in case.evidence_files:
        abs_path = (originals_root / ev.storage_key).resolve()
        if not abs_path.is_file():
            blob_storage.ensure_local_file(abs_path, f"originals/{ev.storage_key}")
        if ev.kind == "image":
            photos.append(
                {
                    "file": str(abs_path),
                    "vehicle_label": ev.label if ev.label in {"vehicle_a", "vehicle_b", "scene"} else "scene",
                    "image_id": f"{case.case_number}_ev_{ev.id}",
                    "evidence_id": ev.id,
                    "sha256": ev.sha256,
                }
            )
        elif ev.kind == "document":
            document_files.append(
                {
                    "file": str(abs_path),
                    "evidence_id": ev.id,
                    "mime_type": ev.mime_type,
                    "sha256": ev.sha256,
                }
            )

    measurements: dict[str, Any] = {}
    if case.skid_length_m is not None:
        measurements["skid_length_m"] = case.skid_length_m
    if case.skid_owner:
        measurements["skid_owner"] = case.skid_owner

    return {
        "case_id": case.case_number,
        "db_case_id": case.id,
        "case_number": case.case_number,
        "data_origin": "USER_UPLOADED" if case.evidence_files else (case.data_origin or "USER_UPLOADED"),
        "accident_type": case.accident_type,
        "location_text": case.location_text,
        "road_condition": case.road_condition,
        "accident_description": case.accident_description,
        "occurred_at": case.occurred_at,
        "road_type": case.road_type,
        "weather": case.weather,
        "vehicle_a_model": case.vehicle_a_model,
        "vehicle_b_model": case.vehicle_b_model,
        "measurements": measurements,
        "evidence": {
            "photos": photos,
            "document_files": document_files,
        },
        "insurer_records": {},
        "dashcam_events": [],
    }


class RunStore:
    """Thread-safe atomic file store and background runner for demo case investigations."""

    def __init__(
        self,
        *,
        cases_dir: Path | None = None,
        runs_dir: Path | None = None,
    ) -> None:
        self.cases_dir: Path = cases_dir or DEFAULT_CASES_DIR
        self.runs_dir: Path = runs_dir or DEFAULT_RUNS_DIR
        self._db_persist: bool = runs_dir is None
        self._lock = threading.Lock()
        self._runs_lock = threading.Lock()
        self._cases_lock = threading.Lock()
        self._case_locks: dict[str, threading.Lock] = {}
        self._active_runs: dict[str, _ActiveRun] = {}
        self._runs: dict[str, AgentRun] = {}
        self._cases_cache: dict[str, tuple[Path, dict[str, Any]]] | None = None
        self._cases_dir_mtime_ns: int | None = None
        self._cached_cases_dir: Path | None = None

    def _get_case_lock(self, case_id: str) -> threading.Lock:
        with self._lock:
            lock = self._case_locks.get(case_id)
            if lock is None:
                lock = threading.Lock()
                self._case_locks[case_id] = lock
            return lock

    def _run_path(self, case_id: str) -> Path:
        return self.runs_dir / f"{case_id}.json"

    def _audit_path(self, case_id: str) -> Path:
        return self.runs_dir / f"{case_id}.audit.json"

    def _load_cases_index(self) -> dict[str, tuple[Path, dict[str, Any]]]:
        with self._cases_lock:
            if not self.cases_dir.is_dir():
                self._cases_cache = {}
                self._cases_dir_mtime_ns = None
                self._cached_cases_dir = self.cases_dir
                return self._cases_cache

            try:
                current_mtime_ns = self.cases_dir.stat().st_mtime_ns
            except OSError:
                current_mtime_ns = None

            if (
                self._cases_cache is not None
                and self._cached_cases_dir == self.cases_dir
                and current_mtime_ns is not None
                and self._cases_dir_mtime_ns == current_mtime_ns
            ):
                return self._cases_cache

            index: dict[str, tuple[Path, dict[str, Any]]] = {}
            for path in sorted(self.cases_dir.glob("*.json")):
                try:
                    data = json.loads(path.read_text(encoding="utf-8"))
                except (OSError, json.JSONDecodeError):
                    continue
                if not isinstance(data, dict):
                    continue
                cid = str(data.get("case_id") or path.stem.upper()).strip()
                if cid:
                    index[cid] = (path, data)

            self._cases_cache = index
            self._cases_dir_mtime_ns = current_mtime_ns
            self._cached_cases_dir = self.cases_dir
            return self._cases_cache

    def list_demo_cases(self) -> list[DemoCaseInfo]:
        """List all synthetic demo cases found in cases_dir."""
        items: list[DemoCaseInfo] = []
        index = self._load_cases_index()
        with self._runs_lock:
            in_memory_ids = set(self._runs.keys())
        for case_id, (_path, data) in sorted(index.items()):
            items.append(
                DemoCaseInfo(
                    case_id=case_id,
                    title=_derive_case_title(case_id, data),
                    has_run=(case_id in in_memory_ids) or self._run_path(case_id).is_file(),
                )
            )
        return items

    def _resolve_db_case(
        self,
        case_id: str,
        db: Session | None = None,
    ) -> tuple[str, dict[str, Any]] | None:
        """Look up a DB-backed case by numeric id or case_number; return None if absent."""
        owns_session = db is None
        session = db if db is not None else SessionLocal()
        try:
            stmt = select(Case).options(selectinload(Case.evidence_files))
            if case_id.isdigit():
                stmt = stmt.where(Case.id == int(case_id))
            else:
                stmt = stmt.where(Case.case_number == case_id)
            case_obj = session.scalars(stmt).first()
            if case_obj is None:
                return None
            return case_obj.case_number, _build_case_input_from_db_case(case_obj)
        except Exception:
            return None
        finally:
            if owns_session:
                session.close()

    def _update_db_pipeline_stage(self, case_id: str, stage: str) -> None:
        session = SessionLocal()
        try:
            case_obj = session.scalars(
                select(Case).where(Case.case_number == case_id)
            ).first()
            if case_obj is not None:
                case_obj.pipeline_stage = stage
                session.commit()
        except Exception:
            session.rollback()
        finally:
            session.close()

    def resolve_case(
        self,
        case_id: str,
        *,
        db: Session | None = None,
    ) -> tuple[Path | None, dict[str, Any]]:
        """Resolve a demo JSON case or SQLite DB case to `(case_path_or_None, case_input)`."""
        if not case_id or ".." in case_id or "/" in case_id or "\\" in case_id:
            raise AppError(
                status_code=404,
                error_code="CASE_NOT_FOUND",
                message="Case was not found.",
            )
        index = self._load_cases_index()
        match = index.get(case_id)
        if match is not None:
            path, data = match
            return path, copy.deepcopy(data)

        db_match = self._resolve_db_case(case_id, db=db)
        if db_match is not None:
            _canonical_id, case_data = db_match
            return None, case_data

        raise AppError(
            status_code=404,
            error_code="CASE_NOT_FOUND",
            message=f"Case '{case_id}' was not found.",
        )

    def _canonical_id(self, case_id: str, case_data: dict[str, Any]) -> str:
        return str(case_data.get("case_id") or case_id)

    def resolve_case_photo(self, case_id: str, name: str) -> Path:
        """Resolve a whitelisted evidence photo filename for case_id, rejecting traversal."""
        _case_path, case_data = self.resolve_case(case_id)
        if (
            not name
            or ".." in name
            or "/" in name
            or "\\" in name
            or Path(name).name != name
        ):
            raise AppError(
                status_code=400,
                error_code="INVALID_FILE_PATH",
                message="Invalid evidence file name.",
            )

        evidence = case_data.get("evidence") or {}
        photos = evidence.get("photos") or []
        backend_root = BACKEND_DIR.resolve()

        for entry in photos:
            if not isinstance(entry, dict):
                continue
            raw_file = str(entry.get("file") or "").strip()
            if not raw_file:
                continue
            rel = Path(raw_file)
            if rel.name != name:
                continue
            candidate = rel if rel.is_absolute() else (BACKEND_DIR / rel)
            resolved = candidate.resolve()
            if not resolved.is_relative_to(backend_root) or not resolved.is_file():
                raise AppError(
                    status_code=404,
                    error_code="FILE_NOT_FOUND",
                    message=f"Evidence photo '{name}' is unavailable.",
                )
            return resolved

        raise AppError(
            status_code=404,
            error_code="FILE_NOT_FOUND",
            message=f"Evidence photo '{name}' was not found for case '{case_id}'.",
        )

    def _db_save_run(self, agent_run: AgentRun) -> None:
        if not self._db_persist:
            return
        try:
            ensure_schema_initialized()
            payload_str = agent_run.model_dump_json(indent=2)
            with SessionLocal() as session:
                rec = session.scalars(
                    select(AgentRunRecord).where(AgentRunRecord.case_number == agent_run.case_id)
                ).first()
                if rec is None:
                    rec = AgentRunRecord(
                        case_number=agent_run.case_id,
                        run_id=agent_run.run_id or f"{agent_run.case_id}_saved",
                        status=agent_run.status,
                        pipeline_stage=agent_run.pipeline_stage,
                        run_json=payload_str,
                        audit_json="[]",
                        versions_json="[]",
                    )
                    session.add(rec)
                else:
                    rec.run_id = agent_run.run_id or rec.run_id
                    rec.status = agent_run.status
                    rec.pipeline_stage = agent_run.pipeline_stage
                    rec.run_json = payload_str
                session.commit()
        except Exception as exc:
            logger.warning("Best-effort DB run save failed for %s (%s)", agent_run.case_id, type(exc).__name__)

    def _db_load_run(self, case_id: str) -> AgentRun | None:
        if not self._db_persist:
            return None
        try:
            ensure_schema_initialized()
            with SessionLocal() as session:
                rec = session.scalars(
                    select(AgentRunRecord).where(AgentRunRecord.case_number == case_id)
                ).first()
                if rec is None or not rec.run_json:
                    return None
                return AgentRun.model_validate_json(rec.run_json)
        except Exception:
            return None

    def _db_load_audits(self, case_id: str) -> list[dict[str, Any]]:
        if not self._db_persist:
            return []
        try:
            ensure_schema_initialized()
            with SessionLocal() as session:
                rec = session.scalars(
                    select(AgentRunRecord).where(AgentRunRecord.case_number == case_id)
                ).first()
                if rec is None or not rec.audit_json:
                    return []
                loaded = json.loads(rec.audit_json)
                return loaded if isinstance(loaded, list) else []
        except Exception:
            return []

    def _db_append_audit(self, case_id: str, entries: list[dict[str, Any]]) -> None:
        if not self._db_persist:
            return
        try:
            ensure_schema_initialized()
            with SessionLocal() as session:
                rec = session.scalars(
                    select(AgentRunRecord).where(AgentRunRecord.case_number == case_id)
                ).first()
                if rec is not None:
                    rec.audit_json = json.dumps(entries, indent=2)
                    session.commit()
        except Exception as exc:
            logger.warning("Best-effort DB audit save failed for %s (%s)", case_id, type(exc).__name__)

    def _db_archive_version(self, case_id: str, raw_json: str) -> None:
        if not self._db_persist:
            return
        try:
            ensure_schema_initialized()
            with SessionLocal() as session:
                rec = session.scalars(
                    select(AgentRunRecord).where(AgentRunRecord.case_number == case_id)
                ).first()
                if rec is not None:
                    versions = json.loads(rec.versions_json or "[]")
                    if not isinstance(versions, list):
                        versions = []
                    versions.append(raw_json)
                    rec.versions_json = json.dumps(versions)
                    session.commit()
        except Exception:
            pass

    def _db_delete_run(self, case_id: str) -> None:
        if not self._db_persist:
            return
        try:
            ensure_schema_initialized()
            with SessionLocal() as session:
                rec = session.scalars(
                    select(AgentRunRecord).where(AgentRunRecord.case_number == case_id)
                ).first()
                if rec is not None:
                    session.delete(rec)
                    session.commit()
        except Exception:
            pass

    def _read_run_if_exists(self, case_id: str) -> AgentRun | None:
        with self._runs_lock:
            cached = self._runs.get(case_id)
            if cached is not None:
                return cached.model_copy(deep=True)

        loaded: AgentRun | None = None
        run_path = self._run_path(case_id)
        if run_path.is_file():
            loaded = AgentRun.model_validate_json(run_path.read_text(encoding="utf-8"))
        else:
            loaded = self._db_load_run(case_id)
        if loaded is None:
            return None
        with self._runs_lock:
            self._runs.setdefault(case_id, loaded.model_copy(deep=True))
            return self._runs[case_id].model_copy(deep=True)

    def write_run_atomic(self, agent_run: AgentRun) -> Path:
        """Update in-memory run state under lock, then persist to DB and disk."""
        snapshot = agent_run.model_copy(deep=True)
        with self._runs_lock:
            self._runs[agent_run.case_id] = snapshot
        self._db_save_run(snapshot)
        return atomic_write_text(
            self._run_path(agent_run.case_id),
            snapshot.model_dump_json(indent=2),
        )

    def get_run(self, case_id: str, *, db: Session | None = None) -> dict[str, Any]:
        """Return the current serialized run JSON for case_id (memory first, disk fallback)."""
        _path, case_data = self.resolve_case(case_id, db=db)
        cid = self._canonical_id(case_id, case_data)
        agent_run = self._read_run_if_exists(cid)
        if agent_run is None:
            raise AppError(
                status_code=404,
                error_code="RUN_NOT_FOUND",
                message=f"No run found for case '{cid}'.",
            )
        return serialize_run(agent_run, review_history=self.get_audit_entries(cid))

    def get_audit_entries(self, case_id: str) -> list[dict[str, Any]]:
        """Read persisted audit entries for case_id if present."""
        audit_path = self._audit_path(case_id)
        if audit_path.is_file():
            try:
                loaded = json.loads(audit_path.read_text(encoding="utf-8"))
                if isinstance(loaded, list):
                    return [item for item in loaded if isinstance(item, dict)]
            except (OSError, json.JSONDecodeError):
                pass
        return [item for item in self._db_load_audits(case_id) if isinstance(item, dict)]

    def get_run_for_export(
        self,
        case_id: str,
        *,
        db: Session | None = None,
    ) -> tuple[AgentRun, list[dict[str, Any]]]:
        """Return a non-RUNNING saved AgentRun and its audit entries, or raise 404/409."""
        _path, case_data = self.resolve_case(case_id, db=db)
        cid = self._canonical_id(case_id, case_data)
        agent_run = self._read_run_if_exists(cid)
        active = self._active_runs.get(cid)
        if active is not None and active.thread.is_alive():
            if agent_run is not None and agent_run.status != "RUNNING":
                active.thread.join(timeout=1.0)
            if active.thread.is_alive():
                raise AppError(
                    status_code=409,
                    error_code="RUN_IN_PROGRESS",
                    message=f"Cannot export PDF while run '{active.run_id}' for case '{cid}' is RUNNING.",
                )
        agent_run = self._read_run_if_exists(cid)
        if agent_run is None:
            raise AppError(
                status_code=409,
                error_code="RUN_NOT_READY",
                message=f"No saved run exists for case '{cid}'. Run the investigation before exporting a report.",
            )
        if agent_run.status == "RUNNING":
            raise AppError(
                status_code=409,
                error_code="RUN_IN_PROGRESS",
                message=f"Cannot export PDF while run '{agent_run.run_id or cid}' for case '{cid}' is RUNNING.",
            )
        return agent_run, self.get_audit_entries(cid)

    def purge_case_runs(self, case_id: str) -> None:
        """Remove cached, DB, and on-disk run/audit artifacts for a deleted case."""
        case_lock = self._get_case_lock(case_id)
        with case_lock:
            self._runs.pop(case_id, None)
            self._run_path(case_id).unlink(missing_ok=True)
            self._audit_path(case_id).unlink(missing_ok=True)
            self._db_delete_run(case_id)

    def start_run(
        self,
        case_id: str,
        *,
        planner_mode: str | None = None,
        db: Session | None = None,
    ) -> StartRunResponse:
        """Start an investigation in a background thread, or return the active RUNNING one."""
        case_path, case_data = self.resolve_case(case_id, db=db)
        cid = self._canonical_id(case_id, case_data)
        if case_path is not None:
            apply_demo_mode_env()
        else:
            # Uploaded DB cases must run live extraction/vision unless explicitly forced
            if os.environ.get("CACHE_ONLY") == "true" and not settings.cache_only:
                os.environ.pop("CACHE_ONLY", None)
        case_lock = self._get_case_lock(cid)

        with case_lock:
            active = self._active_runs.get(cid)
            if active is not None and active.thread.is_alive():
                return StartRunResponse(run_id=active.run_id, status="RUNNING")

            run_id = uuid.uuid4().hex
            initial_run = AgentRun(
                run_id=run_id,
                status="RUNNING",
                pipeline_stage="ANALYZING",
                case_id=cid,
                case_input=case_data,
                trace=[],
            )
            self.write_run_atomic(initial_run)
            if case_path is None:
                self._update_db_pipeline_stage(cid, "ANALYZING")

            if is_vercel_runtime() and os.environ.get("CRUSHINTEL_ASYNC_THREAD") != "1":
                self._run_worker(cid, case_path, case_data, run_id, planner_mode)
                finished = self._read_run_if_exists(cid)
                final_status = finished.status if finished is not None else "FAILED"
                return StartRunResponse(run_id=run_id, status=final_status)

            worker = threading.Thread(
                target=self._run_worker,
                args=(cid, case_path, case_data, run_id, planner_mode),
                daemon=True,
                name=f"agent-run-{cid}-{run_id[:8]}",
            )
            self._active_runs[cid] = _ActiveRun(run_id=run_id, thread=worker)
            worker.start()
            return StartRunResponse(run_id=run_id, status="RUNNING")

    def _run_worker(
        self,
        case_id: str,
        case_path: Path | None,
        case_data: dict[str, Any],
        run_id: str,
        requested_planner_mode: str | None = None,
    ) -> None:
        from app.agents import investigator

        if case_path is not None:
            apply_demo_mode_env()
            planner_mode = requested_planner_mode or ("deterministic" if is_demo_mode() else None)
        else:
            planner_mode = requested_planner_mode or (
                "deterministic" if (is_demo_mode() or not settings.gemini_api_key) else None
            )
        try:
            if case_path is not None:
                result = _call_with_supported_kwargs(
                    investigator.run,
                    case_path,
                    runs_dir=self.runs_dir,
                    planner_mode=planner_mode,
                    run_id=run_id,
                )
            else:
                result = _call_with_supported_kwargs(
                    investigator.run_from_input,
                    case_id,
                    case_data,
                    runs_dir=self.runs_dir,
                    planner_mode=planner_mode,
                    run_id=run_id,
                )
            if isinstance(result, AgentRun):
                final_status = "FAILED" if result.status == "FAILED" else "COMPLETED"
                final_run = result.model_copy(
                    update={"run_id": run_id, "status": final_status}
                )
                if case_path is None:
                    self._update_db_pipeline_stage(case_id, final_run.pipeline_stage)
                with self._get_case_lock(case_id):
                    active = self._active_runs.get(case_id)
                    if active is not None and active.run_id == run_id:
                        self._active_runs.pop(case_id, None)
                self.write_run_atomic(final_run)
        except Exception as exc:
            existing_trace = []
            try:
                prior = self._read_run_if_exists(case_id)
                if prior is not None and prior.run_id == run_id:
                    existing_trace = prior.trace
            except Exception:
                existing_trace = []
            failed_run = AgentRun(
                run_id=run_id,
                status="FAILED",
                pipeline_stage="FAILED",
                error=f"Investigation failed ({type(exc).__name__}).",
                case_id=case_id,
                case_input=case_data,
                trace=existing_trace,
            )
            if case_path is None:
                self._update_db_pipeline_stage(case_id, "FAILED")
            with self._get_case_lock(case_id):
                active = self._active_runs.get(case_id)
                if active is not None and active.run_id == run_id:
                    self._active_runs.pop(case_id, None)
            self.write_run_atomic(failed_run)
        finally:
            case_lock = self._get_case_lock(case_id)
            with case_lock:
                active = self._active_runs.get(case_id)
                if active is not None and active.run_id == run_id:
                    self._active_runs.pop(case_id, None)

    def _next_version_number(self, case_id: str) -> int:
        if not self.runs_dir.is_dir():
            return 1
        max_ver = 0
        for path in self.runs_dir.glob(f"{case_id}.v*.json"):
            match = _VERSION_FILE_RE.search(path.stem)
            if match:
                max_ver = max(max_ver, int(match.group(1)))
        return max_ver + 1

    def _append_audit_entry(self, case_id: str, entry: BaseModel) -> None:
        audit_path = self._audit_path(case_id)
        entries: list[dict[str, Any]] = self.get_audit_entries(case_id)
        entries.append(entry.model_dump(mode="json"))
        atomic_write_text(audit_path, json.dumps(entries, indent=2))
        self._db_append_audit(case_id, entries)

    def review_indicator(
        self,
        case_id: str,
        payload: ReviewRequest,
        *,
        db: Session | None = None,
    ) -> dict[str, Any]:
        """Apply a human reviewer indicator decision under lock, archive, persist, and audit."""
        _path, case_data = self.resolve_case(case_id, db=db)
        cid = self._canonical_id(case_id, case_data)
        case_lock = self._get_case_lock(cid)

        with case_lock:
            active = self._active_runs.get(cid)
            if active is not None and active.thread.is_alive():
                raise AppError(
                    status_code=409,
                    error_code="RUN_IN_PROGRESS",
                    message=f"Cannot review while run '{active.run_id}' for case '{cid}' is RUNNING.",
                )

            prior_run = self._read_run_if_exists(cid)
            if prior_run is None:
                raise AppError(
                    status_code=409,
                    error_code="RUN_NOT_READY",
                    message=f"No saved run exists for case '{cid}'. Run the investigation before reviewing.",
                )
            if prior_run.status == "RUNNING":
                raise AppError(
                    status_code=409,
                    error_code="RUN_IN_PROGRESS",
                    message=f"Cannot review while run '{prior_run.run_id or cid}' for case '{cid}' is RUNNING.",
                )

            audit_entries = self.get_audit_entries(cid)
            updated_run, audit_entry = apply_indicator_review(
                prior_run,
                payload,
                audit_entries=audit_entries,
            )

            snapshot = updated_run.model_copy(deep=True)
            with self._runs_lock:
                self._runs[cid] = snapshot

            version_num = self._next_version_number(cid)
            version_path = self.runs_dir / f"{cid}.v{version_num}.json"
            prior_raw = prior_run.model_dump_json(indent=2)
            atomic_write_text(version_path, prior_raw)
            self._db_archive_version(cid, prior_raw)
            self.write_run_atomic(snapshot)
            self._append_audit_entry(cid, audit_entry)

            updated_history = audit_entries + [audit_entry.model_dump(mode="json")]
            return serialize_run(snapshot, review_history=updated_history)

    def resume_run(
        self,
        case_id: str,
        payload: ResumeMeasurementRequest,
        *,
        db: Session | None = None,
    ) -> dict[str, Any]:
        """Archive prior run, apply new measurement in-memory, resume agent, and record audit."""
        from app.agents import investigator

        case_path, case_data = self.resolve_case(case_id, db=db)
        cid = self._canonical_id(case_id, case_data)
        if case_path is not None:
            apply_demo_mode_env()
            planner_mode = "deterministic" if is_demo_mode() else None
        else:
            if os.environ.get("CACHE_ONLY") == "true" and not settings.cache_only:
                os.environ.pop("CACHE_ONLY", None)
            planner_mode = "deterministic" if (is_demo_mode() or not settings.gemini_api_key) else None
        case_lock = self._get_case_lock(cid)

        with case_lock:
            active = self._active_runs.get(cid)
            if active is not None and active.thread.is_alive():
                raise AppError(
                    status_code=409,
                    error_code="RUN_ALREADY_RUNNING",
                    message=f"Cannot resume while run '{active.run_id}' is still running.",
                )

            run_path = self._run_path(cid)
            prior_run = self._read_run_if_exists(cid)
            base_input = copy.deepcopy(
                prior_run.case_input if (prior_run and prior_run.case_input) else case_data
            )
            before_measurements = copy.deepcopy(base_input.get("measurements") or {})

            patch: dict[str, Any] = {"skid_length_m": payload.skid_length_m}
            if payload.skid_owner is not None:
                patch["skid_owner"] = payload.skid_owner
            after_measurements = copy.deepcopy(before_measurements)
            after_measurements.update(patch)
            if _measurements_equal(before_measurements, after_measurements):
                raise AppError(
                    status_code=409,
                    error_code="NO_CHANGE",
                    message="Submitted measurement matches the current measurement; no changes applied.",
                )
            new_evidence = {"measurements": patch}

            if prior_run is not None:
                version_num = self._next_version_number(cid)
                version_path = self.runs_dir / f"{cid}.v{version_num}.json"
                prior_raw = prior_run.model_dump_json(indent=2)
                atomic_write_text(version_path, prior_raw)
                self._db_archive_version(cid, prior_raw)
            elif run_path.is_file():
                prev_raw = run_path.read_text(encoding="utf-8")
                version_num = self._next_version_number(cid)
                version_path = self.runs_dir / f"{cid}.v{version_num}.json"
                atomic_write_text(version_path, prev_raw)
                self._db_archive_version(cid, prev_raw)

            new_run_id = uuid.uuid4().hex
            if case_path is not None:
                resumed = _call_with_supported_kwargs(
                    investigator.resume,
                    case_path,
                    new_evidence,
                    runs_dir=self.runs_dir,
                    planner_mode=planner_mode,
                    run_id=new_run_id,
                )
            else:
                resumed = _call_with_supported_kwargs(
                    investigator.resume_from_input,
                    cid,
                    base_input,
                    new_evidence,
                    runs_dir=self.runs_dir,
                    planner_mode=planner_mode,
                    run_id=new_run_id,
                )
            if not isinstance(resumed, AgentRun):
                raise AppError(
                    status_code=500,
                    error_code="INTERNAL_ERROR",
                    message="Agent resume did not return a valid run result.",
                )

            final_status = "FAILED" if resumed.status == "FAILED" else "COMPLETED"
            final_run = resumed.model_copy(
                update={
                    "run_id": new_run_id,
                    "status": final_status,
                }
            )
            self.write_run_atomic(final_run)
            if case_path is None:
                self._update_db_pipeline_stage(cid, final_run.pipeline_stage)

            self._append_audit_entry(
                cid,
                AuditEntry(
                    actor="demo_user",
                    action="ADD_MEASUREMENT",
                    before=before_measurements,
                    after=after_measurements,
                    timestamp=_utc_now_iso(),
                ),
            )
            return serialize_run(final_run, review_history=self.get_audit_entries(cid))


default_run_store = RunStore()
