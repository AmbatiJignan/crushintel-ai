import hashlib
import json
import math
import re
import shutil
import threading
import uuid
from pathlib import Path
from typing import Any, Literal

from fastapi import UploadFile
from pydantic import BaseModel, ConfigDict, ValidationError, field_validator

from app.errors import AppError

MAX_TITLE_LEN = 80
MIN_TITLE_LEN = 3
MAX_FIR_TEXT_CHARS = 20_000
MAX_FIR_FILE_BYTES = 100 * 1024
MAX_PHOTO_BYTES = 10 * 1024 * 1024
MAX_SKID_LENGTH_M = 200.0
CHUNK_SIZE = 64 * 1024

_CASE_U_RE = re.compile(r"^CASE_U(\d+)$", re.IGNORECASE)
_CASE_BUILD_LOCK = threading.Lock()


class _InsurerRecordInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    policy_days_before_incident: int
    prior_rear_end_claims_24m: int

    @field_validator("policy_days_before_incident", "prior_rear_end_claims_24m", mode="before")
    @classmethod
    def _reject_bool_and_non_int(cls, value: Any) -> int:
        if isinstance(value, bool) or not isinstance(value, int):
            raise ValueError("must be a non-negative integer")
        if value < 0:
            raise ValueError("must be >= 0")
        return value


class _DashcamEventInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    party: Literal["DRIVER_A", "DRIVER_B"]
    event: Literal["abrupt_stop_no_hazard"]
    confirmed_by: str

    @field_validator("confirmed_by")
    @classmethod
    def _validate_confirmed_by(cls, value: str) -> str:
        cleaned = value.strip()
        if not (2 <= len(cleaned) <= 40):
            raise ValueError("confirmed_by must be between 2 and 40 characters")
        return cleaned


class UploadedFileMeta(BaseModel):
    field: str
    file: str
    sha256: str
    mime_type: str
    size_bytes: int


class CreatedDemoCaseResponse(BaseModel):
    case_id: str
    title: str
    data_origin: Literal["USER_SUPPLIED"] = "USER_SUPPLIED"
    road_condition: Literal["dry", "wet", "unknown"]
    has_run: bool = False
    uploaded_files: list[UploadedFileMeta] = []


def _validation_error(error_code: str, message: str) -> AppError:
    return AppError(status_code=422, error_code=error_code, message=message)


async def _read_upload_bounded(
    upload: UploadFile,
    max_bytes: int,
    *,
    label: str,
    limit_label: str,
) -> bytes:
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await upload.read(CHUNK_SIZE)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            raise _validation_error(
                "FILE_TOO_LARGE",
                f"{label} exceeds the {limit_label} size limit.",
            )
        chunks.append(chunk)
    return b"".join(chunks)


async def _is_upload_supplied(upload: UploadFile | None) -> tuple[bool, bytes | None]:
    """Return (supplied, pre_read_bytes) handling empty HTML multipart file placeholders."""
    if upload is None:
        return False, None
    filename = (upload.filename or "").strip()
    if filename:
        return True, None
    first = await upload.read(1)
    if not first:
        return False, None
    rest = await upload.read()
    return True, first + rest


def _detect_image_content(content: bytes) -> tuple[str, str]:
    """Detect JPEG or PNG strictly from magic bytes, ignoring file extension."""
    if content.startswith(b"\xff\xd8\xff"):
        return "image/jpeg", "jpg"
    if content.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png", "png"
    raise _validation_error(
        "INVALID_IMAGE_TYPE",
        "Uploaded photo must have valid JPEG or PNG file content.",
    )


def _validate_title(case_title: str | None) -> str:
    if case_title is None:
        raise _validation_error("VALIDATION_ERROR", "case_title is required.")
    cleaned = case_title.strip()
    if not (MIN_TITLE_LEN <= len(cleaned) <= MAX_TITLE_LEN):
        raise _validation_error(
            "VALIDATION_ERROR",
            f"case_title must be between {MIN_TITLE_LEN} and {MAX_TITLE_LEN} characters.",
        )
    return cleaned


def _validate_road_condition(road_condition: str | None) -> Literal["dry", "wet", "unknown"]:
    if road_condition is None or not road_condition.strip():
        raise _validation_error(
            "VALIDATION_ERROR",
            "road_condition is required and must be 'dry', 'wet', or 'unknown'.",
        )
    cleaned = road_condition.strip().lower()
    if cleaned not in {"dry", "wet", "unknown"}:
        raise _validation_error(
            "VALIDATION_ERROR",
            "road_condition must be 'dry', 'wet', or 'unknown'.",
        )
    return cleaned  # type: ignore[return-value]


def _validate_skid_inputs(
    raw_skid_length: str | float | None,
    raw_skid_owner: str | None,
) -> dict[str, Any]:
    length_str = (
        raw_skid_length.strip()
        if isinstance(raw_skid_length, str)
        else ("" if raw_skid_length is None else str(raw_skid_length))
    )
    owner_clean = raw_skid_owner.strip() if raw_skid_owner is not None else ""

    if owner_clean and owner_clean not in {"VEHICLE_A", "VEHICLE_B"}:
        raise _validation_error(
            "VALIDATION_ERROR",
            "skid_owner must be 'VEHICLE_A' or 'VEHICLE_B'.",
        )

    if not length_str:
        return {"skid_owner": owner_clean} if owner_clean else {}

    if length_str.lower() in {"true", "false"}:
        raise _validation_error("VALIDATION_ERROR", "skid_length_m must be a number.")
    try:
        skid_length = float(length_str)
    except ValueError as exc:
        raise _validation_error(
            "VALIDATION_ERROR",
            "skid_length_m must be a finite positive number <= 200.",
        ) from exc

    if not math.isfinite(skid_length) or skid_length <= 0 or skid_length > MAX_SKID_LENGTH_M:
        raise _validation_error(
            "VALIDATION_ERROR",
            f"skid_length_m must be > 0 and <= {int(MAX_SKID_LENGTH_M)}.",
        )

    if not owner_clean:
        raise _validation_error(
            "VALIDATION_ERROR",
            "skid_owner ('VEHICLE_A' or 'VEHICLE_B') is required when skid_length_m is provided.",
        )

    return {"skid_length_m": skid_length, "skid_owner": owner_clean}


def _validate_insurer_records(raw_json: str | None) -> dict[str, dict[str, int]]:
    if raw_json is None or not raw_json.strip():
        return {}
    try:
        parsed = json.loads(raw_json)
    except json.JSONDecodeError as exc:
        raise _validation_error(
            "VALIDATION_ERROR",
            "insurer_records must be valid JSON.",
        ) from exc

    if not isinstance(parsed, dict):
        raise _validation_error(
            "VALIDATION_ERROR",
            "insurer_records must be a JSON object keyed by DRIVER_A / DRIVER_B.",
        )

    cleaned: dict[str, dict[str, int]] = {}
    for party, entry in parsed.items():
        if party not in {"DRIVER_A", "DRIVER_B"}:
            raise _validation_error(
                "VALIDATION_ERROR",
                f"Invalid party '{party}' in insurer_records; allowed: DRIVER_A, DRIVER_B.",
            )
        try:
            validated = _InsurerRecordInput.model_validate(entry)
        except ValidationError as exc:
            raise _validation_error(
                "VALIDATION_ERROR",
                f"Invalid insurer_records entry for {party}: {exc.errors()[0].get('msg', 'invalid')}",
            ) from exc
        cleaned[party] = validated.model_dump()
    return cleaned


def _validate_dashcam_events(raw_json: str | None) -> list[dict[str, str]]:
    if raw_json is None or not raw_json.strip():
        return []
    try:
        parsed = json.loads(raw_json)
    except json.JSONDecodeError as exc:
        raise _validation_error(
            "VALIDATION_ERROR",
            "dashcam_events must be valid JSON.",
        ) from exc

    if not isinstance(parsed, list):
        raise _validation_error(
            "VALIDATION_ERROR",
            "dashcam_events must be a JSON array.",
        )

    cleaned: list[dict[str, str]] = []
    for idx, item in enumerate(parsed):
        try:
            validated = _DashcamEventInput.model_validate(item)
        except ValidationError as exc:
            raise _validation_error(
                "VALIDATION_ERROR",
                f"Invalid dashcam_events[{idx}]: {exc.errors()[0].get('msg', 'invalid')}",
            ) from exc
        cleaned.append(validated.model_dump())
    return cleaned


def _next_user_case_index(cases_dir: Path, uploads_dir: Path) -> int:
    max_n = 0
    if cases_dir.is_dir():
        for path in cases_dir.glob("*.json"):
            m = _CASE_U_RE.match(path.stem)
            if m:
                max_n = max(max_n, int(m.group(1)))
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(data, dict):
                    cid = str(data.get("case_id") or "").strip()
                    m_cid = _CASE_U_RE.match(cid)
                    if m_cid:
                        max_n = max(max_n, int(m_cid.group(1)))
            except (OSError, json.JSONDecodeError):
                continue

    if uploads_dir.is_dir():
        for entry in uploads_dir.iterdir():
            if entry.is_dir():
                m = _CASE_U_RE.match(entry.name)
                if m:
                    max_n = max(max_n, int(m.group(1)))

    return max_n + 1


def _write_exclusive_bytes(dest_dir: Path, extension: str, content: bytes) -> Path:
    dest_dir.mkdir(parents=True, exist_ok=True)
    while True:
        filename = f"{uuid.uuid4().hex}.{extension}"
        dest = dest_dir / filename
        try:
            with dest.open("xb") as handle:
                handle.write(content)
            return dest
        except FileExistsError:
            continue


async def create_user_supplied_case(
    *,
    cases_dir: Path,
    uploads_dir: Path,
    case_title: str | None,
    road_condition: str | None,
    fir_text: str | None,
    fir_file: UploadFile | None,
    photo_vehicle_a: UploadFile | None,
    photo_vehicle_b: UploadFile | None,
    skid_length_m: str | None,
    skid_owner: str | None,
    insurer_records: str | None,
    dashcam_events: str | None,
) -> CreatedDemoCaseResponse:
    """Validate multipart user inputs, store files safely, and write a USER_SUPPLIED case JSON."""
    clean_title = _validate_title(case_title)
    clean_road = _validate_road_condition(road_condition)
    measurements = _validate_skid_inputs(skid_length_m, skid_owner)
    parsed_insurer = _validate_insurer_records(insurer_records)
    parsed_dashcam = _validate_dashcam_events(dashcam_events)

    has_fir_text = bool(fir_text and fir_text.strip())
    fir_file_supplied, fir_pre_bytes = await _is_upload_supplied(fir_file)

    if has_fir_text and fir_file_supplied:
        raise _validation_error(
            "INVALID_FIR_INPUT",
            "Provide either fir_text or fir_file, not both.",
        )
    if not has_fir_text and not fir_file_supplied:
        raise _validation_error(
            "MISSING_FIR",
            "Provide either fir_text or fir_file.",
        )

    clean_fir_text: str | None = None
    fir_bytes: bytes | None = None
    if has_fir_text:
        assert fir_text is not None
        if len(fir_text) > MAX_FIR_TEXT_CHARS:
            raise _validation_error(
                "VALIDATION_ERROR",
                f"fir_text must be at most {MAX_FIR_TEXT_CHARS} characters.",
            )
        clean_fir_text = fir_text.strip()
    else:
        assert fir_file is not None
        fname = (fir_file.filename or "").strip()
        if Path(fname).suffix.lower() != ".txt":
            raise _validation_error(
                "INVALID_FIR_FILE",
                "fir_file must have a .txt extension.",
            )
        if fir_pre_bytes is not None:
            if len(fir_pre_bytes) > MAX_FIR_FILE_BYTES:
                raise _validation_error(
                    "FILE_TOO_LARGE",
                    "fir_file exceeds the 100 KB size limit.",
                )
            fir_bytes = fir_pre_bytes
        else:
            fir_bytes = await _read_upload_bounded(
                fir_file,
                MAX_FIR_FILE_BYTES,
                label="fir_file",
                limit_label="100 KB",
            )
        try:
            decoded_fir = fir_bytes.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise _validation_error(
                "INVALID_FIR_ENCODING",
                "fir_file must be valid UTF-8 text.",
            ) from exc
        if not decoded_fir.strip():
            raise _validation_error(
                "EMPTY_FIR_FILE",
                "fir_file must not be empty.",
            )

    validated_photos: list[tuple[str, str, str, bytes, str]] = []
    for field_name, vehicle_label, upload in (
        ("photo_vehicle_a", "vehicle_a", photo_vehicle_a),
        ("photo_vehicle_b", "vehicle_b", photo_vehicle_b),
    ):
        supplied, pre_bytes = await _is_upload_supplied(upload)
        if not supplied:
            continue
        assert upload is not None
        if pre_bytes is not None:
            if len(pre_bytes) > MAX_PHOTO_BYTES:
                raise _validation_error(
                    "FILE_TOO_LARGE",
                    f"{field_name} exceeds the 10 MB size limit.",
                )
            raw_photo = pre_bytes
        else:
            raw_photo = await _read_upload_bounded(
                upload,
                MAX_PHOTO_BYTES,
                label=field_name,
                limit_label="10 MB",
            )
        mime_type, ext = _detect_image_content(raw_photo)
        digest = hashlib.sha256(raw_photo).hexdigest()
        validated_photos.append((field_name, vehicle_label, mime_type, raw_photo, f"{ext}:{digest}"))

    with _CASE_BUILD_LOCK:
        cases_dir.mkdir(parents=True, exist_ok=True)
        uploads_dir.mkdir(parents=True, exist_ok=True)
        next_n = _next_user_case_index(cases_dir, uploads_dir)

        while True:
            case_id = f"CASE_U{next_n}"
            case_file = cases_dir / f"{case_id}.json"
            case_upload_dir = uploads_dir / case_id
            if case_file.exists() or case_upload_dir.exists():
                next_n += 1
                continue
            break

        try:
            uploaded_meta: list[UploadedFileMeta] = []
            evidence: dict[str, Any] = {"photos": []}

            if fir_bytes is not None:
                fir_dest = _write_exclusive_bytes(case_upload_dir, "txt", fir_bytes)
                fir_rel = f"data/uploads/{case_id}/{fir_dest.name}"
                fir_sha = hashlib.sha256(fir_bytes).hexdigest()
                evidence["fir_text_file"] = fir_rel
                evidence["fir_sha256"] = fir_sha
                uploaded_meta.append(
                    UploadedFileMeta(
                        field="fir_file",
                        file=fir_rel,
                        sha256=fir_sha,
                        mime_type="text/plain",
                        size_bytes=len(fir_bytes),
                    )
                )
            elif clean_fir_text is not None:
                evidence["fir_text"] = clean_fir_text

            for field_name, vehicle_label, mime_type, raw_photo, ext_digest in validated_photos:
                ext, digest = ext_digest.split(":", 1)
                photo_dest = _write_exclusive_bytes(case_upload_dir, ext, raw_photo)
                photo_rel = f"data/uploads/{case_id}/{photo_dest.name}"
                evidence["photos"].append(
                    {
                        "file": photo_rel,
                        "vehicle_label": vehicle_label,
                        "sha256": digest,
                    }
                )
                uploaded_meta.append(
                    UploadedFileMeta(
                        field=field_name,
                        file=photo_rel,
                        sha256=digest,
                        mime_type=mime_type,
                        size_bytes=len(raw_photo),
                    )
                )

            case_payload: dict[str, Any] = {
                "case_id": case_id,
                "title": clean_title,
                "data_origin": "USER_SUPPLIED",
                "road_condition": clean_road,
                "measurements": measurements,
                "evidence": evidence,
                "insurer_records": parsed_insurer,
                "dashcam_events": parsed_dashcam,
                "uploaded_files": [m.model_dump() for m in uploaded_meta],
            }

            with case_file.open("x", encoding="utf-8") as handle:
                handle.write(json.dumps(case_payload, indent=2))
        except Exception:
            shutil.rmtree(case_upload_dir, ignore_errors=True)
            raise

    return CreatedDemoCaseResponse(
        case_id=case_id,
        title=clean_title,
        data_origin="USER_SUPPLIED",
        road_condition=clean_road,
        has_run=False,
        uploaded_files=uploaded_meta,
    )
