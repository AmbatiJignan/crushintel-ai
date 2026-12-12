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

from app.agents.review import ReviewRequest, apply_indicator_review
from app.agents.state import AgentRun, PlannerMode, RunStatus, format_mode_label
from app.config import (
    BACKEND_DIR,
    ExecutionMode,
    apply_demo_mode_env,
    is_demo_mode,
    resolve_execution_mode,
    settings,
)
from app.errors import AppError

DEFAULT_CASES_DIR = BACKEND_DIR / "data" / "cases"
DEFAULT_RUNS_DIR = BACKEND_DIR / "data" / "runs"
DEFAULT_UPLOADS_DIR = BACKEND_DIR / "data" / "uploads"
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
    """Summary metadata for a synthetic or user-supplied demo case."""

    case_id: str
    title: str
    has_run: bool
    data_origin: str = "SYNTHETIC"


class StartRunResponse(BaseModel):
    """Immediate response returned when starting or reusing an active agent run."""

    run_id: str
    status: RunStatus
    planner_mode: PlannerMode = "deterministic"
    mode_label: str = "DEMO / DETERMINISTIC MODE"
    execution_mode: ExecutionMode = "cache_only"


class ResumeMeasurementRequest(BaseModel):
    """Validated measurement update submitted to resume a case investigation."""

    skid_length_m: float
    skid_owner: Literal["VEHICLE_A", "VEHICLE_B"] | None = None
    planner_mode: PlannerMode | None = None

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
    planner_mode: PlannerMode = "deterministic"
    mode_label: str = "DEMO / DETERMINISTIC MODE"
    execution_mode: ExecutionMode = "cache_only"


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
    """Serialize an AgentRun to the HTTP JSON shape, including `scores` and `review_history`."""
    payload = agent_run.model_dump(mode="json")
    payload["run_id"] = agent_run.run_id or f"{agent_run.case_id}_saved"
    payload["status"] = agent_run.status
    payload["scores"] = payload.get("risk", {})
    payload["review_history"] = list(review_history) if review_history is not None else []
    return payload


class RunStore:
    """Thread-safe atomic file store and background runner for demo case investigations."""

    def __init__(
        self,
        *,
        cases_dir: Path | None = None,
        runs_dir: Path | None = None,
        uploads_dir: Path | None = None,
        audio_dir: Path | None = None,
    ) -> None:
        self.cases_dir: Path = cases_dir or DEFAULT_CASES_DIR
        self.runs_dir: Path = runs_dir or DEFAULT_RUNS_DIR
        self.uploads_dir: Path = uploads_dir or DEFAULT_UPLOADS_DIR
        self.audio_dir: Path = (
            audio_dir
            if audio_dir is not None
            else (runs_dir.parent / "audio" if runs_dir is not None else settings.audio_dir)
        )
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

    def invalidate_cases_cache(self) -> None:
        """Clear the cached case index so newly created cases appear immediately."""
        with self._cases_lock:
            self._cases_cache = None
            self._cases_dir_mtime_ns = None

    def list_demo_cases(self) -> list[DemoCaseInfo]:
        """List all demo cases found in cases_dir."""
        items: list[DemoCaseInfo] = []
        index = self._load_cases_index()
        with self._runs_lock:
            in_memory_ids = set(self._runs.keys())
        for case_id, (_path, data) in sorted(index.items()):
            origin = str(data.get("data_origin") or "SYNTHETIC").strip() or "SYNTHETIC"
            items.append(
                DemoCaseInfo(
                    case_id=case_id,
                    title=_derive_case_title(case_id, data),
                    has_run=(case_id in in_memory_ids) or self._run_path(case_id).is_file(),
                    data_origin=origin,
                )
            )
        return items

    def resolve_case(self, case_id: str) -> tuple[Path, dict[str, Any]]:
        """Resolve a safe demo case_id to its JSON file path and parsed payload."""
        if not case_id or ".." in case_id or "/" in case_id or "\\" in case_id:
            raise AppError(
                status_code=404,
                error_code="CASE_NOT_FOUND",
                message="Case was not found.",
            )
        index = self._load_cases_index()
        match = index.get(case_id)
        if match is None:
            raise AppError(
                status_code=404,
                error_code="CASE_NOT_FOUND",
                message=f"Case '{case_id}' was not found.",
            )
        path, data = match
        return path, copy.deepcopy(data)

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
        uploads_root = self.uploads_dir.resolve()

        for entry in photos:
            if not isinstance(entry, dict):
                continue
            raw_file = str(entry.get("file") or "").strip()
            if not raw_file:
                continue
            rel = Path(raw_file)
            if rel.name != name:
                continue

            if not rel.is_absolute() and len(rel.parts) >= 3 and rel.parts[0] == "data" and rel.parts[1] == "uploads":
                sub_rel = Path(*rel.parts[2:])
                candidate = self.uploads_dir / sub_rel
                resolved = candidate.resolve()
                if resolved.is_relative_to(uploads_root) and resolved.is_file():
                    return resolved

            candidate = rel if rel.is_absolute() else (BACKEND_DIR / rel)
            resolved = candidate.resolve()
            allowed_roots = (backend_root, uploads_root)
            if not any(resolved.is_relative_to(root) for root in allowed_roots) or not resolved.is_file():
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

    def _read_run_if_exists(self, case_id: str) -> AgentRun | None:
        with self._runs_lock:
            cached = self._runs.get(case_id)
            if cached is not None:
                return cached.model_copy(deep=True)

        run_path = self._run_path(case_id)
        if not run_path.is_file():
            return None
        loaded = AgentRun.model_validate_json(run_path.read_text(encoding="utf-8"))
        with self._runs_lock:
            self._runs.setdefault(case_id, loaded.model_copy(deep=True))
            return self._runs[case_id].model_copy(deep=True)

    def write_run_atomic(self, agent_run: AgentRun) -> Path:
        """Update in-memory run state under lock, then best-effort write atomically to disk."""
        snapshot = agent_run.model_copy(deep=True)
        with self._runs_lock:
            self._runs[agent_run.case_id] = snapshot
        return atomic_write_text(
            self._run_path(agent_run.case_id),
            snapshot.model_dump_json(indent=2),
        )

    def get_run(self, case_id: str) -> dict[str, Any]:
        """Return the current serialized run JSON for case_id (memory first, disk fallback)."""
        self.resolve_case(case_id)
        agent_run = self._read_run_if_exists(case_id)
        if agent_run is None:
            raise AppError(
                status_code=404,
                error_code="RUN_NOT_FOUND",
                message=f"No run found for case '{case_id}'.",
            )
        return serialize_run(agent_run, review_history=self.get_audit_entries(case_id))

    def get_audit_entries(self, case_id: str) -> list[dict[str, Any]]:
        """Read persisted audit entries for case_id if present."""
        audit_path = self._audit_path(case_id)
        if not audit_path.is_file():
            return []
        try:
            loaded = json.loads(audit_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return []
        if not isinstance(loaded, list):
            return []
        return [item for item in loaded if isinstance(item, dict)]

    def get_run_for_export(self, case_id: str) -> tuple[AgentRun, list[dict[str, Any]]]:
        """Return a non-RUNNING saved AgentRun and its audit entries, or raise 404/409."""
        self.resolve_case(case_id)
        active = self._active_runs.get(case_id)
        if active is not None and active.thread.is_alive():
            raise AppError(
                status_code=409,
                error_code="RUN_IN_PROGRESS",
                message=f"Cannot export PDF while run '{active.run_id}' for case '{case_id}' is RUNNING.",
            )
        agent_run = self._read_run_if_exists(case_id)
        if agent_run is None:
            raise AppError(
                status_code=409,
                error_code="RUN_NOT_READY",
                message=f"No saved run exists for case '{case_id}'. Run the investigation before exporting a report.",
            )
        if agent_run.status == "RUNNING":
            raise AppError(
                status_code=409,
                error_code="RUN_IN_PROGRESS",
                message=f"Cannot export PDF while run '{agent_run.run_id or case_id}' for case '{case_id}' is RUNNING.",
            )
        return agent_run, self.get_audit_entries(case_id)

    def start_run(
        self,
        case_id: str,
        *,
        planner_mode: PlannerMode | None = None,
        execution_mode: ExecutionMode | None = None,
    ) -> StartRunResponse:
        """Start an investigation in a background thread, or return the active RUNNING one."""
        from app.agents import planner

        case_path, case_data = self.resolve_case(case_id)
        apply_demo_mode_env()
        resolved_mode: PlannerMode = (
            "deterministic"
            if is_demo_mode()
            else planner.resolve_planner_mode(planner_mode)
        )
        resolved_label = format_mode_label(resolved_mode)
        resolved_exec_mode = resolve_execution_mode(case_data, execution_mode=execution_mode)
        case_lock = self._get_case_lock(case_id)

        with case_lock:
            active = self._active_runs.get(case_id)
            if active is not None and active.thread.is_alive():
                return StartRunResponse(
                    run_id=active.run_id,
                    status="RUNNING",
                    planner_mode=active.planner_mode,
                    mode_label=active.mode_label,
                    execution_mode=active.execution_mode,
                )

            run_id = uuid.uuid4().hex
            initial_run = AgentRun(
                run_id=run_id,
                status="RUNNING",
                case_id=case_id,
                planner_mode=resolved_mode,
                mode_label=resolved_label,
                execution_mode=resolved_exec_mode,
                case_input=case_data,
                trace=[],
            )
            self.write_run_atomic(initial_run)

            worker = threading.Thread(
                target=self._run_worker,
                args=(case_id, case_path, case_data, run_id, resolved_mode, resolved_exec_mode),
                daemon=True,
                name=f"agent-run-{case_id}-{run_id[:8]}",
            )
            self._active_runs[case_id] = _ActiveRun(
                run_id=run_id,
                thread=worker,
                planner_mode=resolved_mode,
                mode_label=resolved_label,
                execution_mode=resolved_exec_mode,
            )
            worker.start()
            return StartRunResponse(
                run_id=run_id,
                status="RUNNING",
                planner_mode=resolved_mode,
                mode_label=resolved_label,
                execution_mode=resolved_exec_mode,
            )

    def _run_worker(
        self,
        case_id: str,
        case_path: Path,
        case_data: dict[str, Any],
        run_id: str,
        planner_mode: PlannerMode | None = None,
        execution_mode: ExecutionMode | None = None,
    ) -> None:
        from app.agents import investigator

        apply_demo_mode_env()
        effective_mode: PlannerMode = "deterministic" if is_demo_mode() else (planner_mode or "llm")
        effective_label = format_mode_label(effective_mode)
        effective_exec_mode = resolve_execution_mode(case_data, execution_mode=execution_mode)
        try:
            result = _call_with_supported_kwargs(
                investigator.run,
                case_path,
                runs_dir=self.runs_dir,
                planner_mode=effective_mode,
                execution_mode=effective_exec_mode,
                run_id=run_id,
            )
            if isinstance(result, AgentRun):
                final_status: RunStatus = (
                    result.status
                    if result.status in {"COMPLETED", "PARTIAL", "FAILED"}
                    else "COMPLETED"
                )
                final_run = result.model_copy(
                    update={
                        "run_id": run_id,
                        "status": final_status,
                        "planner_mode": result.planner_mode or effective_mode,
                        "mode_label": result.mode_label or effective_label,
                        "execution_mode": result.execution_mode or effective_exec_mode,
                    }
                )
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
                error=f"Investigation failed ({type(exc).__name__}).",
                case_id=case_id,
                planner_mode=effective_mode,
                mode_label=effective_label,
                execution_mode=effective_exec_mode,
                case_input=case_data,
                trace=existing_trace,
            )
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
        entries: list[dict[str, Any]] = []
        if audit_path.is_file():
            try:
                loaded = json.loads(audit_path.read_text(encoding="utf-8"))
                if isinstance(loaded, list):
                    entries = loaded
            except (OSError, json.JSONDecodeError):
                entries = []
        entries.append(entry.model_dump(mode="json"))
        atomic_write_text(audit_path, json.dumps(entries, indent=2))

    def review_indicator(self, case_id: str, payload: ReviewRequest) -> dict[str, Any]:
        """Apply a human reviewer indicator decision under lock, archive, persist, and audit."""
        self.resolve_case(case_id)
        case_lock = self._get_case_lock(case_id)

        with case_lock:
            active = self._active_runs.get(case_id)
            if active is not None and active.thread.is_alive():
                raise AppError(
                    status_code=409,
                    error_code="RUN_IN_PROGRESS",
                    message=f"Cannot review while run '{active.run_id}' for case '{case_id}' is RUNNING.",
                )

            prior_run = self._read_run_if_exists(case_id)
            if prior_run is None:
                raise AppError(
                    status_code=409,
                    error_code="RUN_NOT_READY",
                    message=f"No saved run exists for case '{case_id}'. Run the investigation before reviewing.",
                )
            if prior_run.status == "RUNNING":
                raise AppError(
                    status_code=409,
                    error_code="RUN_IN_PROGRESS",
                    message=f"Cannot review while run '{prior_run.run_id or case_id}' for case '{case_id}' is RUNNING.",
                )

            audit_entries = self.get_audit_entries(case_id)
            updated_run, audit_entry = apply_indicator_review(
                prior_run,
                payload,
                audit_entries=audit_entries,
            )

            # Update in-memory run state first under lock, then archive prior and write best-effort.
            snapshot = updated_run.model_copy(deep=True)
            with self._runs_lock:
                self._runs[case_id] = snapshot

            version_num = self._next_version_number(case_id)
            version_path = self.runs_dir / f"{case_id}.v{version_num}.json"
            atomic_write_text(version_path, prior_run.model_dump_json(indent=2))
            atomic_write_text(self._run_path(case_id), snapshot.model_dump_json(indent=2))
            self._append_audit_entry(case_id, audit_entry)

            updated_history = audit_entries + [audit_entry.model_dump(mode="json")]
            return serialize_run(snapshot, review_history=updated_history)

    def resume_run(self, case_id: str, payload: ResumeMeasurementRequest) -> dict[str, Any]:
        """Archive prior run, apply new measurement in-memory, resume agent, and record audit."""
        from app.agents import investigator, planner

        case_path, case_data = self.resolve_case(case_id)
        apply_demo_mode_env()
        case_lock = self._get_case_lock(case_id)

        with case_lock:
            active = self._active_runs.get(case_id)
            if active is not None and active.thread.is_alive():
                raise AppError(
                    status_code=409,
                    error_code="RUN_ALREADY_RUNNING",
                    message=f"Cannot resume while run '{active.run_id}' is still running.",
                )

            run_path = self._run_path(case_id)
            prior_run = self._read_run_if_exists(case_id)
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
                version_num = self._next_version_number(case_id)
                version_path = self.runs_dir / f"{case_id}.v{version_num}.json"
                atomic_write_text(version_path, prior_run.model_dump_json(indent=2))
            elif run_path.is_file():
                prev_raw = run_path.read_text(encoding="utf-8")
                version_num = self._next_version_number(case_id)
                version_path = self.runs_dir / f"{case_id}.v{version_num}.json"
                atomic_write_text(version_path, prev_raw)

            new_run_id = uuid.uuid4().hex
            if is_demo_mode():
                planner_mode: PlannerMode = "deterministic"
            elif payload.planner_mode is not None:
                planner_mode = payload.planner_mode
            elif prior_run is not None:
                planner_mode = prior_run.planner_mode
            else:
                planner_mode = planner.resolve_planner_mode(None)

            resumed = _call_with_supported_kwargs(
                investigator.resume,
                case_path,
                new_evidence,
                runs_dir=self.runs_dir,
                planner_mode=planner_mode,
                execution_mode=prior_run.execution_mode if prior_run else None,
                run_id=new_run_id,
            )
            if not isinstance(resumed, AgentRun):
                raise AppError(
                    status_code=500,
                    error_code="INTERNAL_ERROR",
                    message="Agent resume did not return a valid run result.",
                )

            final_status: RunStatus = (
                resumed.status
                if resumed.status in {"COMPLETED", "PARTIAL", "FAILED"}
                else "COMPLETED"
            )
            final_run = resumed.model_copy(
                update={
                    "run_id": new_run_id,
                    "status": final_status,
                }
            )
            self.write_run_atomic(final_run)

            self._append_audit_entry(
                case_id,
                AuditEntry(
                    actor="demo_user",
                    action="ADD_MEASUREMENT",
                    before=before_measurements,
                    after=after_measurements,
                    timestamp=_utc_now_iso(),
                ),
            )
            return serialize_run(final_run, review_history=self.get_audit_entries(case_id))

    def get_narration(self, case_id: str) -> dict[str, Any]:
        """Return the current NarrationRecord for case_id (without regenerating audio)."""
        from app.services import narration_service

        self.resolve_case(case_id)
        agent_run = self._read_run_if_exists(case_id)
        if agent_run is None:
            raise AppError(
                status_code=404,
                error_code="RUN_NOT_FOUND",
                message=f"No run found for case '{case_id}'.",
            )
        if agent_run.narration is not None:
            return agent_run.narration.model_dump(mode="json")
        script = narration_service.generate_narration_script(agent_run)
        return {
            "case_id": case_id,
            "run_id": agent_run.run_id,
            "status": "PENDING",
            "voice": settings.tts_voice,
            "rate": settings.tts_rate,
            "script": script,
            "audio_url": None,
            "error": None,
            "attempts": 0,
        }

    def retry_narration(self, case_id: str) -> dict[str, Any]:
        """Generate or retry voice narration audio for an existing non-RUNNING case run."""
        from app.services import narration_service

        self.resolve_case(case_id)
        case_lock = self._get_case_lock(case_id)
        with case_lock:
            active = self._active_runs.get(case_id)
            if active is not None and active.thread.is_alive():
                raise AppError(
                    status_code=409,
                    error_code="RUN_IN_PROGRESS",
                    message=f"Cannot generate narration while run '{active.run_id}' for case '{case_id}' is RUNNING.",
                )
            agent_run = self._read_run_if_exists(case_id)
            if agent_run is None:
                raise AppError(
                    status_code=409,
                    error_code="RUN_NOT_READY",
                    message=f"No saved run exists for case '{case_id}'. Run the investigation first.",
                )
            if agent_run.status == "RUNNING":
                raise AppError(
                    status_code=409,
                    error_code="RUN_IN_PROGRESS",
                    message=f"Cannot generate narration while case '{case_id}' is RUNNING.",
                )

            narration = narration_service.generate_case_narration(
                agent_run,
                audio_dir=self.audio_dir,
                force=True,
            )
            updated_run = agent_run.model_copy(update={"narration": narration})
            self.write_run_atomic(updated_run)
            return serialize_run(updated_run, review_history=self.get_audit_entries(case_id))

    def resolve_audio_file(self, case_id: str) -> Path:
        """Return the case-specific MP3 file path if generated, else raise 404."""
        from app.services import narration_service

        safe_id = narration_service.validate_safe_case_id(case_id)
        self.resolve_case(safe_id)
        path = narration_service.case_audio_path(safe_id, audio_dir=self.audio_dir)
        if not path.is_file():
            raise AppError(
                status_code=404,
                error_code="AUDIO_NOT_FOUND",
                message=f"Audio narration for case '{case_id}' has not been generated yet.",
            )
        return path


default_run_store = RunStore()
