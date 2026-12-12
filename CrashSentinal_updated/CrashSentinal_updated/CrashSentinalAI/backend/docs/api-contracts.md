# CRASHINTEL AI Backend — API Contracts

Base URL (local development): `http://localhost:8000`

All errors return a uniform JSON shape without stack traces or filesystem paths:

```json
{
  "error_code": "CASE_NOT_FOUND",
  "message": "Case 'CASE_99' was not found."
}
```

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `DEMO_MODE` | `false` | When `true`, forces `CACHE_ONLY=true` and `PLANNER_MODE=deterministic`. |
| `CACHE_ONLY` | `false` | Replay cached LLM/vision/planner responses without calling external APIs. |
| `PLANNER_MODE` | `llm` | `llm` or `deterministic`. Forced to `deterministic` when `DEMO_MODE=true`. |
| `CORS_ORIGINS` | `http://localhost:3000` | Comma-separated list of allowed CORS origins. |

---

## 1. Demo Cases

### `GET /api/demo-cases`

List available synthetic demo cases in `data/cases/` and whether a persisted run exists in `data/runs/`.

#### Sample Request

```http
GET /api/demo-cases HTTP/1.1
Origin: http://localhost:3000
```

#### Sample Response (`200 OK`)

```json
[
  {
    "case_id": "CASE_02",
    "title": "Case 02 — Dry Road",
    "has_run": true,
    "data_origin": "SYNTHETIC"
  },
  {
    "case_id": "CASE_03",
    "title": "Case 03 — Dry Road",
    "has_run": false,
    "data_origin": "SYNTHETIC"
  }
]
```

---

### `POST /api/demo-cases`

Create a new `USER_SUPPLIED` demo case via `multipart/form-data` without automatically starting an investigation run.

#### Form Fields

- `case_title` (string, required, 3–80 chars)
- `road_condition` (`"dry"` or `"wet"`, required)
- `fir_text` (string, max 20,000 chars) **OR** `fir_file` (`.txt`, UTF-8, max 100 KB) — provide exactly one
- `photo_vehicle_a` (optional JPEG/PNG file checked by content bytes, max 10 MB; `.jfif` with JPEG content is allowed)
- `photo_vehicle_b` (optional JPEG/PNG file checked by content bytes, max 10 MB; `.jfif` with JPEG content is allowed)
- `skid_length_m` (optional number `> 0` and `<= 200`)
- `skid_owner` (`"VEHICLE_A"` or `"VEHICLE_B"`, required when `skid_length_m` is provided)
- `insurer_records` (optional JSON string: `{DRIVER_A|DRIVER_B: {policy_days_before_incident: int>=0, prior_rear_end_claims_24m: int>=0}}`)
- `dashcam_events` (optional JSON string: list of `{party, event: "abrupt_stop_no_hazard", confirmed_by: string 2–40 chars}`)

#### Sample Response (`201 Created`)

```json
{
  "case_id": "CASE_U1",
  "title": "Junction Rain Collision",
  "data_origin": "USER_SUPPLIED",
  "road_condition": "wet",
  "has_run": false,
  "uploaded_files": [
    {
      "field": "photo_vehicle_a",
      "file": "data/uploads/CASE_U1/a1b2c3d4e5f6.jpg",
      "sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      "mime_type": "image/jpeg",
      "size_bytes": 12480
    }
  ]
}
```

#### Validation Error (`422 Unprocessable Entity`)

Returns `{"error_code": "...", "message": "..."}` when any field fails validation.

---

### `GET /api/demo-cases/{case_id}/files/{name}`

Serve a whitelisted evidence photo listed under `evidence.photos` in the case JSON file. Path traversal (`..`, `/`, `\`) and unlisted files (including FIR text files) are rejected.

#### Sample Request (`CASE_02`)

```http
GET /api/demo-cases/CASE_02/files/c2_teal_sedan.jpg HTTP/1.1
```

#### Sample Response (`200 OK`)

Binary image stream (`Content-Type: image/jpeg`).

#### Sample Request (`CASE_03` — no photos listed)

```http
GET /api/demo-cases/CASE_03/files/c2_teal_sedan.jpg HTTP/1.1
```

#### Sample Error Response (`404 Not Found`)

```json
{
  "error_code": "FILE_NOT_FOUND",
  "message": "Evidence photo 'c2_teal_sedan.jpg' was not found for case 'CASE_03'."
}
```

#### Path Traversal Error (`400 Bad Request`)

```json
{
  "error_code": "INVALID_FILE_PATH",
  "message": "Invalid evidence file name."
}
```

---

## 2. Investigator Runs

### `POST /api/runs/{case_id}/start`

Start the autonomous investigator agent in a background thread and return immediately. If a run is already `RUNNING` for `{case_id}`, returns the existing `run_id` without launching a second run.

#### Sample Request (`CASE_02`)

```http
POST /api/runs/CASE_02/start HTTP/1.1
Origin: http://localhost:3000
```

#### Sample Response (`200 OK`)

```json
{
  "run_id": "9f2a4f5e9c6b4d2b8a3f1c7e4a2b9d01",
  "status": "RUNNING"
}
```

#### Sample Request (`CASE_03`)

```http
POST /api/runs/CASE_03/start HTTP/1.1
Origin: http://localhost:3000
```

#### Sample Response (`200 OK`)

```json
{
  "run_id": "3c71e2d4a5b64f8a9102bc34de56f789",
  "status": "RUNNING"
}
```

#### Unknown Case Error (`404 Not Found`)

```json
{
  "error_code": "CASE_NOT_FOUND",
  "message": "Case 'UNKNOWN_CASE' was not found."
}
```

---

### `GET /api/runs/{case_id}`

Poll the current persisted run JSON (`status`, `trace` so far, `review_history` from `data/runs/{case_id}.audit.json`, and domain results). The backend writes atomically after every step so polling never observes partial JSON.

#### Sample Request (`CASE_02` while `RUNNING`)

```http
GET /api/runs/CASE_02 HTTP/1.1
```

#### Sample Response (`200 OK`, in-progress)

```json
{
  "run_id": "9f2a4f5e9c6b4d2b8a3f1c7e4a2b9d01",
  "status": "RUNNING",
  "error": null,
  "case_id": "CASE_02",
  "route": null,
  "scores": {},
  "risk": {},
  "findings": [],
  "damage_matches": [],
  "review_flags": [],
  "gaps": [],
  "drafted_requests": [],
  "completed_actions": ["run_extraction"],
  "failed_actions": [],
  "trace": [
    {
      "step": 1,
      "node": "observe",
      "action": "run_extraction",
      "reason": "Extract explicitly stated facts and quotes from the FIR text.",
      "planner_note": "Deterministic order: next pending action 'run_extraction'.",
      "status": "COMPLETED",
      "timestamp": "2026-12-10T00:38:52.378923+00:00"
    }
  ],
  "needs_human_attention": false,
  "human_review_required": true,
  "final_claim_decision": null
}
```

#### Sample Response (`200 OK`, `CASE_02` `COMPLETED`)

```json
{
  "run_id": "9f2a4f5e9c6b4d2b8a3f1c7e4a2b9d01",
  "status": "COMPLETED",
  "error": null,
  "case_id": "CASE_02",
  "route": {
    "route": "ROUTE_TO_SIU_ADJUSTER",
    "reason_codes": ["HIGH_RISK_SCORE"],
    "human_review_required": true,
    "final_claim_decision": null
  },
  "scores": {
    "DRIVER_A": {
      "party": "DRIVER_A",
      "score": 0,
      "score_type": "RISK_INDICATOR_NOT_PROBABILITY",
      "included": [],
      "excluded": [],
      "rule_version": "demo-1"
    },
    "DRIVER_B": {
      "party": "DRIVER_B",
      "score": 75,
      "score_type": "RISK_INDICATOR_NOT_PROBABILITY",
      "included": [
        {
          "id": "POLICY_NEW",
          "weight": 25,
          "source": "insurer_records",
          "reason": "Policy bound 9 days before incident (< 15)."
        },
        {
          "id": "PRIOR_REAR_END_CLAIMS",
          "weight": 25,
          "source": "insurer_records",
          "reason": "2 prior rear-end claims in 24 months (>= 2)."
        },
        {
          "id": "ABRUPT_STOP_NO_HAZARD",
          "weight": 25,
          "source": "dashcam_events",
          "reason": "Confirmed by reviewer_demo."
        }
      ],
      "excluded": [],
      "rule_version": "demo-1"
    }
  },
  "findings": [
    {
      "finding_id": "speed_comparison_DRIVER_A",
      "party": "DRIVER_A",
      "kind": "SPEED_CONFLICT",
      "verdict": "BELOW_RANGE",
      "is_conflict": true,
      "reason": null,
      "claimed_speed_kmh": 25.0,
      "calculated_range_kmh": {
        "low": 47.8,
        "nominal": 56.6,
        "high": 60.5
      },
      "source_references": [
        "FIR (DRIVER_A): \"I was approaching the signal on a green light at 25 km/h, braked 15 m before impact when Vehicle B stopped abruptly ahead of me without hazard lights. My front bumper hit the rear bumper of Vehicle B.\"",
        "Measurement: skid_length_m=18.0 m, skid_owner=VEHICLE_A, skid_start_range=47.8-60.5 km/h (nominal 56.6 km/h)"
      ],
      "summary": "DRIVER_A claimed 25.0 km/h (BEFORE_BRAKING); calculated skid-start range is 47.8-60.5 km/h (BELOW_RANGE)."
    }
  ],
  "damage_matches": [
    {
      "vehicle_label": "vehicle_a",
      "party": "DRIVER_A",
      "fir_zone": "front_bumper",
      "vision_zone": "left_front",
      "match": "PARTIAL",
      "status": "COMPLETED",
      "reason": null,
      "review_flag": "DAMAGE_MATCH_PARTIAL_VEHICLE_A: FIR=front_bumper vs vision=left_front"
    },
    {
      "vehicle_label": "vehicle_b",
      "party": "DRIVER_B",
      "fir_zone": "rear_bumper",
      "vision_zone": "rear_bumper",
      "match": "FULL",
      "status": "COMPLETED",
      "reason": null,
      "review_flag": null
    }
  ],
  "review_flags": [
    "SPEED_CONFLICT (DRIVER_A): DRIVER_A claimed 25.0 km/h (BEFORE_BRAKING); calculated skid-start range is 47.8-60.5 km/h (BELOW_RANGE).",
    "DAMAGE_MATCH_PARTIAL_VEHICLE_A: FIR=front_bumper vs vision=left_front"
  ],
  "gaps": [],
  "drafted_requests": [],
  "completed_actions": [
    "run_extraction",
    "run_vision",
    "run_physics",
    "compare_claim",
    "check_damage_match",
    "score_risk",
    "detect_gaps",
    "draft_evidence_request",
    "route_case"
  ],
  "failed_actions": [],
  "trace": [
    {
      "step": 1,
      "node": "observe",
      "action": "run_extraction",
      "reason": "Extract explicitly stated facts and quotes from the FIR text.",
      "planner_note": "Deterministic order: next pending action 'run_extraction'.",
      "status": "COMPLETED",
      "timestamp": "2026-12-10T00:38:52.378923+00:00"
    }
  ],
  "needs_human_attention": false,
  "human_review_required": true,
  "final_claim_decision": null
}
```

#### Sample Response (`200 OK`, `CASE_03` `COMPLETED` before resume)

```json
{
  "run_id": "3c71e2d4a5b64f8a9102bc34de56f789",
  "status": "COMPLETED",
  "error": null,
  "case_id": "CASE_03",
  "route": {
    "route": "STANDARD_ADJUSTER_REVIEW",
    "reason_codes": ["CRITICAL_INPUTS_MISSING"],
    "human_review_required": true,
    "final_claim_decision": null
  },
  "scores": {
    "DRIVER_A": {
      "party": "DRIVER_A",
      "score": 0,
      "score_type": "RISK_INDICATOR_NOT_PROBABILITY",
      "included": [],
      "excluded": [],
      "rule_version": "demo-1"
    },
    "DRIVER_B": {
      "party": "DRIVER_B",
      "score": 0,
      "score_type": "RISK_INDICATOR_NOT_PROBABILITY",
      "included": [],
      "excluded": [],
      "rule_version": "demo-1"
    }
  },
  "findings": [
    {
      "finding_id": "speed_comparison_DRIVER_A",
      "party": "DRIVER_A",
      "kind": "UNKNOWN",
      "verdict": "UNKNOWN",
      "is_conflict": false,
      "reason": "INSUFFICIENT_DATA: missing skid_length_m",
      "claimed_speed_kmh": 25.0,
      "calculated_range_kmh": null,
      "source_references": [
        "FIR (DRIVER_A): \"I was approaching the signal on a green light at 25 km/h, braked 15 m before impact when Vehicle B stopped abruptly ahead of me without hazard lights. My front bumper hit the rear bumper of Vehicle B.\"",
        "Measurement: skid_length_m=None, skid_owner=VEHICLE_A, status=NOT_RUN (MISSING_MEASUREMENT)"
      ],
      "summary": "DRIVER_A speed claim (25.0 km/h, ref=BEFORE_BRAKING) cannot be checked due to INSUFFICIENT_DATA (missing skid_length_m)."
    }
  ],
  "damage_matches": [
    {
      "vehicle_label": "vehicle_a",
      "party": "DRIVER_A",
      "fir_zone": "front_bumper",
      "vision_zone": null,
      "match": "UNKNOWN",
      "status": "UNKNOWN",
      "reason": "MISSING_PHOTOS",
      "review_flag": null
    },
    {
      "vehicle_label": "vehicle_b",
      "party": "DRIVER_B",
      "fir_zone": "rear_bumper",
      "vision_zone": null,
      "match": "UNKNOWN",
      "status": "UNKNOWN",
      "reason": "MISSING_PHOTOS",
      "review_flag": null
    }
  ],
  "review_flags": [
    "GAP (MISSING_PHOTO_VEHICLE_A): Missing damage photos for vehicle_a (DRIVER_A).",
    "GAP (MISSING_PHOTO_VEHICLE_B): Missing damage photos for vehicle_b (DRIVER_B).",
    "GAP (MISSING_SKID_LENGTH): Missing measured skid length (m) required to verify speed claim.",
    "GAP (MISSING_INSURER_RECORD_DRIVER_A): Missing insurer policy and prior claims record for DRIVER_A.",
    "GAP (MISSING_INSURER_RECORD_DRIVER_B): Missing insurer policy and prior claims record for DRIVER_B."
  ],
  "gaps": [
    {
      "gap_id": "MISSING_PHOTO_VEHICLE_A",
      "category": "photos",
      "description": "Missing damage photos for vehicle_a (DRIVER_A).",
      "party_or_vehicle": "vehicle_a"
    },
    {
      "gap_id": "MISSING_PHOTO_VEHICLE_B",
      "category": "photos",
      "description": "Missing damage photos for vehicle_b (DRIVER_B).",
      "party_or_vehicle": "vehicle_b"
    },
    {
      "gap_id": "MISSING_SKID_LENGTH",
      "category": "skid_length",
      "description": "Missing measured skid length (m) required to verify speed claim.",
      "party_or_vehicle": null
    },
    {
      "gap_id": "MISSING_INSURER_RECORD_DRIVER_A",
      "category": "insurer_records",
      "description": "Missing insurer policy and prior claims record for DRIVER_A.",
      "party_or_vehicle": "DRIVER_A"
    },
    {
      "gap_id": "MISSING_INSURER_RECORD_DRIVER_B",
      "category": "insurer_records",
      "description": "Missing insurer policy and prior claims record for DRIVER_B.",
      "party_or_vehicle": "DRIVER_B"
    }
  ],
  "drafted_requests": [
    {
      "gap_id": "MISSING_SKID_LENGTH",
      "recipient": "Crash Scene Reconstruction Unit",
      "text": "Case CASE_03: Please provide the measured skid mark length in metres from the scene inspection."
    }
  ],
  "completed_actions": [
    "run_extraction",
    "run_vision",
    "run_physics",
    "compare_claim",
    "check_damage_match",
    "score_risk",
    "detect_gaps",
    "draft_evidence_request",
    "route_case"
  ],
  "failed_actions": [],
  "trace": [
    {
      "step": 5,
      "node": "observe",
      "action": "check_damage_match",
      "reason": "No photos available for vehicle damage comparison (MISSING_PHOTOS).",
      "planner_note": "Deterministic order: next pending action 'check_damage_match'.",
      "status": "UNKNOWN",
      "timestamp": "2026-12-10T00:38:10.792051+00:00"
    }
  ],
  "needs_human_attention": false,
  "human_review_required": true,
  "final_claim_decision": null
}
```

---

### `POST /api/runs/{case_id}/resume`

Validate measurement input (`skid_length_m > 0`, optional `skid_owner` in `["VEHICLE_A", "VEHICLE_B"]`), apply to an in-memory copy of the case input without modifying `data/cases/{name}.json`, archive the prior run as `data/runs/{case_id}.v{n}.json`, re-run affected steps via `resume()`, and append an audit entry to `data/runs/{case_id}.audit.json`.

#### Request Body Schema

```json
{
  "skid_length_m": 18.0,
  "skid_owner": "VEHICLE_A"
}
```

#### Sample Request (`CASE_03`)

```http
POST /api/runs/CASE_03/resume HTTP/1.1
Content-Type: application/json

{
  "skid_length_m": 18.0,
  "skid_owner": "VEHICLE_A"
}
```

#### Sample Response (`200 OK`, `CASE_03` after resume)

`MISSING_SKID_LENGTH` is resolved, `run_physics` and `compare_claim` produce `SPEED_CONFLICT` (`BELOW_RANGE`), and `route.reason_codes` now includes `CONFLICT_DETECTED` and `CRITICAL_INPUTS_MISSING`:

```json
{
  "run_id": "a1b2c3d4e5f64789a0b1c2d3e4f56789",
  "status": "COMPLETED",
  "error": null,
  "case_id": "CASE_03",
  "route": {
    "route": "STANDARD_ADJUSTER_REVIEW",
    "reason_codes": ["CONFLICT_DETECTED", "CRITICAL_INPUTS_MISSING"],
    "human_review_required": true,
    "final_claim_decision": null
  },
  "scores": {
    "DRIVER_A": {
      "party": "DRIVER_A",
      "score": 0,
      "score_type": "RISK_INDICATOR_NOT_PROBABILITY",
      "included": [],
      "excluded": [],
      "rule_version": "demo-1"
    },
    "DRIVER_B": {
      "party": "DRIVER_B",
      "score": 0,
      "score_type": "RISK_INDICATOR_NOT_PROBABILITY",
      "included": [],
      "excluded": [],
      "rule_version": "demo-1"
    }
  },
  "findings": [
    {
      "finding_id": "speed_comparison_DRIVER_A",
      "party": "DRIVER_A",
      "kind": "SPEED_CONFLICT",
      "verdict": "BELOW_RANGE",
      "is_conflict": true,
      "reason": null,
      "claimed_speed_kmh": 25.0,
      "calculated_range_kmh": {
        "low": 47.8,
        "nominal": 56.6,
        "high": 60.5
      },
      "source_references": [
        "FIR (DRIVER_A): \"I was approaching the signal on a green light at 25 km/h, braked 15 m before impact when Vehicle B stopped abruptly ahead of me without hazard lights. My front bumper hit the rear bumper of Vehicle B.\"",
        "Measurement: skid_length_m=18.0 m, skid_owner=VEHICLE_A, skid_start_range=47.8-60.5 km/h (nominal 56.6 km/h)"
      ],
      "summary": "DRIVER_A claimed 25.0 km/h (BEFORE_BRAKING); calculated skid-start range is 47.8-60.5 km/h (BELOW_RANGE)."
    }
  ],
  "review_flags": [
    "SPEED_CONFLICT (DRIVER_A): DRIVER_A claimed 25.0 km/h (BEFORE_BRAKING); calculated skid-start range is 47.8-60.5 km/h (BELOW_RANGE).",
    "GAP (MISSING_PHOTO_VEHICLE_A): Missing damage photos for vehicle_a (DRIVER_A).",
    "GAP (MISSING_PHOTO_VEHICLE_B): Missing damage photos for vehicle_b (DRIVER_B).",
    "GAP (MISSING_INSURER_RECORD_DRIVER_A): Missing insurer policy and prior claims record for DRIVER_A.",
    "GAP (MISSING_INSURER_RECORD_DRIVER_B): Missing insurer policy and prior claims record for DRIVER_B."
  ],
  "gaps": [
    {
      "gap_id": "MISSING_PHOTO_VEHICLE_A",
      "category": "photos",
      "description": "Missing damage photos for vehicle_a (DRIVER_A).",
      "party_or_vehicle": "vehicle_a"
    },
    {
      "gap_id": "MISSING_PHOTO_VEHICLE_B",
      "category": "photos",
      "description": "Missing damage photos for vehicle_b (DRIVER_B).",
      "party_or_vehicle": "vehicle_b"
    },
    {
      "gap_id": "MISSING_INSURER_RECORD_DRIVER_A",
      "category": "insurer_records",
      "description": "Missing insurer policy and prior claims record for DRIVER_A.",
      "party_or_vehicle": "DRIVER_A"
    },
    {
      "gap_id": "MISSING_INSURER_RECORD_DRIVER_B",
      "category": "insurer_records",
      "description": "Missing insurer policy and prior claims record for DRIVER_B.",
      "party_or_vehicle": "DRIVER_B"
    }
  ],
  "drafted_requests": [
    {
      "gap_id": "MISSING_PHOTO_VEHICLE_A",
      "recipient": "Claims Intake / Field Adjuster",
      "text": "Case CASE_03: Please upload clear exterior vehicle damage photographs for vehicle_a."
    }
  ],
  "needs_human_attention": false,
  "human_review_required": true,
  "final_claim_decision": null
}
```

#### Sample Request (`CASE_02` — updating skid measurement)

```http
POST /api/runs/CASE_02/resume HTTP/1.1
Content-Type: application/json

{
  "skid_length_m": 22.0,
  "skid_owner": "VEHICLE_A"
}
```

#### Sample Response (`200 OK`, `CASE_02` after resume)

`run_physics` and `compare_claim` recompute for `22.0 m`, while `route` stays `ROUTE_TO_SIU_ADJUSTER` (`HIGH_RISK_SCORE`) and the prior run is preserved as `data/runs/CASE_02.v1.json`.

#### Validation Error (`422 Unprocessable Entity`)

```json
{
  "error_code": "VALIDATION_ERROR",
  "message": "skid_length_m: Value error, skid_length_m must be a finite positive number"
}
```

#### Audit File Shape (`data/runs/{case_id}.audit.json`)

```json
[
  {
    "actor": "demo_user",
    "action": "ADD_MEASUREMENT",
    "before": {
      "skid_owner": "VEHICLE_A"
    },
    "after": {
      "skid_owner": "VEHICLE_A",
      "skid_length_m": 18.0
    },
    "timestamp": "2026-12-10T01:00:00+00:00"
  }
]
```

---

### `POST /api/runs/{case_id}/review`

Apply a human reviewer decision (`CONFIRMED`, `REJECTED`, or `UNRESOLVED`) to a single risk indicator on a copy of the current non-`RUNNING` run, re-run `risk_engine` and `routing_engine`, update the run in memory first under the case lock, archive the prior run as `data/runs/{case_id}.v{n}.json`, persist the updated run best-effort, and append a `REVIEW_INDICATOR` entry to `data/runs/{case_id}.audit.json`.

- Record-derived indicators (`POLICY_NEW`, `PRIOR_REAR_END_CLAIMS`) may be `REJECTED` or `UNRESOLVED`, and may only be `CONFIRMED` if already raised by the agent.
- Reviewer-assertable indicators (`ABRUPT_STOP_NO_HAZARD`, `PRE_EXISTING_DAMAGE`) may be `CONFIRMED` even if not raised by the agent (added with `source="reviewer_entered"`).
- `human_review_required` always remains `true` and `final_claim_decision` always remains `null`.

#### Request Body Schema

```json
{
  "party": "DRIVER_B",
  "indicator_id": "PRE_EXISTING_DAMAGE",
  "decision": "CONFIRMED",
  "reason": "Visible paint oxidation around rear bumper mount",
  "reviewer": "demo_user"
}
```

#### Sample Request (`CASE_02`)

```http
POST /api/runs/CASE_02/review HTTP/1.1
Content-Type: application/json

{
  "party": "DRIVER_B",
  "indicator_id": "PRE_EXISTING_DAMAGE",
  "decision": "CONFIRMED",
  "reason": "Visible paint oxidation around rear bumper mount"
}
```

#### Sample Response (`200 OK`)

Returns the updated serialized run JSON (including `scores`, `risk`, `route`, `review_flags`, `review_history`, `human_review_required: true`, `final_claim_decision: null`), with `DRIVER_B` score updated from `75` to `90` and `PRE_EXISTING_DAMAGE` included with `source: "reviewer_entered"`.

#### Audit Entry Shape (`REVIEW_INDICATOR` in `data/runs/{case_id}.audit.json`)

```json
{
  "actor": "demo_user",
  "role": "reviewer",
  "action": "REVIEW_INDICATOR",
  "party": "DRIVER_B",
  "indicator_id": "PRE_EXISTING_DAMAGE",
  "before": {
    "status": "NOT_RAISED",
    "score": 75,
    "route": "ROUTE_TO_SIU_ADJUSTER"
  },
  "after": {
    "status": "CONFIRMED",
    "score": 90,
    "route": "ROUTE_TO_SIU_ADJUSTER"
  },
  "reason": "Visible paint oxidation around rear bumper mount",
  "rule_version": "demo-1",
  "timestamp": "2026-12-10T10:00:00+00:00"
}
```

#### Error Responses

- `404 CASE_NOT_FOUND` — unknown `{case_id}`.
- `409 RUN_IN_PROGRESS` / `409 RUN_NOT_READY` — run is `RUNNING` or no saved run exists.
- `409 NO_CHANGE` — submitted `decision` matches the indicator's current status (writes nothing).
- `422 INDICATOR_NOT_CONFIRMABLE` — attempted to `CONFIRMED` a record-derived indicator not raised by the agent.
- `422 VALIDATION_ERROR` — invalid `party`, `indicator_id`, `decision`, empty `reviewer`, or `reason` shorter than 5 characters.

---

## 3. Uploaded Case Management Endpoints

### `POST /api/cases`

Create a synthetic database-backed case record.

#### Sample Request

```http
POST /api/cases HTTP/1.1
Content-Type: application/json

{
  "accident_type": "rear_end",
  "location_text": "Intersection of 5th Ave and Pine St",
  "road_condition": "dry"
}
```

#### Sample Response (`201 Created`)

```json
{
  "id": 1,
  "case_number": "CI-2026-0001",
  "accident_type": "rear_end",
  "location_text": "Intersection of 5th Ave and Pine St",
  "road_condition": "dry",
  "status": "OPEN",
  "data_origin": "SYNTHETIC",
  "created_at": "2026-12-10T01:00:00Z"
}
```

### `POST /api/cases/{case_id}/evidence`

Upload multipart evidence (`file`, `label` in `vehicle_a | vehicle_b | scene | document`). Returns `201 Created` with SHA-256 and storage metadata, or `400 INVALID_FILE_TYPE` / `413 FILE_TOO_LARGE` / `404 CASE_NOT_FOUND`.

### `GET /api/cases/{case_id}`

Retrieve a created case and its uploaded `evidence_files` (`200 OK`), or `404 CASE_NOT_FOUND`.

---

## 4. Preliminary Report PDF Endpoints

### `POST /api/runs/{case_id}/export-pdf`

Build and persist a deterministic, template-driven preliminary reconstruction report PDF (`data/reports/{case_id}-{run_id}.pdf`) from the current non-`RUNNING` saved run, verify all key numbers via `pypdf`, and return download metadata.

#### Sample Request (`CASE_02`)

```http
POST /api/runs/CASE_02/export-pdf HTTP/1.1
```

#### Sample Response (`200 OK`)

```json
{
  "report_id": "CASE_02-81ada57789db45eea55a1d673e5638b1",
  "download_url": "/api/reports/CASE_02-81ada57789db45eea55a1d673e5638b1/download",
  "sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  "numbers_verified": true
}
```

#### Error Responses

- `404 CASE_NOT_FOUND` — unknown `{case_id}`.
- `409 RUN_IN_PROGRESS` — an investigation run for `{case_id}` is currently `RUNNING`.
- `409 RUN_NOT_READY` — no saved run exists for `{case_id}`.
- `500 REPORT_INTEGRITY_ERROR` — `pypdf` numeric integrity verification failed (file is not saved).
- `500 REPORT_WRITE_FAILED` — failed to write the PDF file safely to disk.

---

### `GET /api/reports/{report_id}/download`

Download a previously exported preliminary reconstruction report PDF (`Content-Type: application/pdf`) with a safe attachment filename (`{report_id}.pdf`). Rejects any `report_id` containing path traversal or separator characters (`..`, `/`, `\`).

#### Sample Request

```http
GET /api/reports/CASE_02-81ada57789db45eea55a1d673e5638b1/download HTTP/1.1
```

#### Sample Response (`200 OK`)

Binary PDF stream (`Content-Type: application/pdf`, `Content-Disposition: attachment; filename="CASE_02-81ada57789db45eea55a1d673e5638b1.pdf"`).

#### Error Responses

- `400 INVALID_REPORT_ID` — `report_id` contains path characters (`..`, `/`, `\`) or invalid characters.
- `404 REPORT_NOT_FOUND` — no PDF exists for `{report_id}`.
