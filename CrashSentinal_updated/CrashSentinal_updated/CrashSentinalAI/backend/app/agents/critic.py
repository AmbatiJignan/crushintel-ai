import re
from typing import Any

from pydantic import BaseModel, Field

from app.agents.state import (
    ACTION_PREREQUISITES,
    CORE_REQUIRED_ACTIONS,
    AgentState,
    has_case_photos,
    has_skid_measurements,
    has_valid_facts,
    has_valid_friction_inputs,
)
from app.agents.tools import compute_routing_inputs, evaluate_gaps
from app.schemas.provenance import EvidenceRecord, attributions_compatible, normalize_attribution_group
from app.services import routing_engine
from app.services.risk_engine import MAX_RISK_SCORE

FORBIDDEN_WORDS_PATTERN = re.compile(r"\b(fraud|fraudster|guilty|liable)\b", re.IGNORECASE)
NUMBER_PATTERN = re.compile(r"\d+(?:\.\d+)?")


class CriticResult(BaseModel):
    """Deterministic verification outcome before finishing an investigation."""

    passed: bool
    issues: list[str] = Field(default_factory=list)
    retry_actions: list[str] = Field(default_factory=list)


def _validate_record_source_location(rec: EvidenceRecord) -> str | None:
    """Return an error string if a non-UNAVAILABLE evidence record lacks required source location."""
    if rec.evidence_status == "UNAVAILABLE":
        return None
    loc = rec.source_location
    if rec.evidence_type == "FIR_STATEMENT":
        if not (loc.quotation and loc.quotation.strip()):
            return f"Evidence '{rec.evidence_id}' (FIR_STATEMENT) is missing source quotation."
        if loc.page_number is not None and loc.page_number <= 0:
            return f"Evidence '{rec.evidence_id}' has invalid page_number {loc.page_number}."
    elif rec.evidence_type == "VEHICLE_PHOTO":
        if not (loc.image_id and loc.image_id.strip()):
            return f"Evidence '{rec.evidence_id}' (VEHICLE_PHOTO) is missing image_id."
        if not (loc.observation_summary and loc.observation_summary.strip()):
            return f"Evidence '{rec.evidence_id}' (VEHICLE_PHOTO) is missing observation_summary."
    elif rec.evidence_type in {"SCENE_MEASUREMENT", "PHYSICS_CALCULATION"}:
        if not (loc.measurement_id and loc.measurement_id.strip()):
            return f"Evidence '{rec.evidence_id}' ({rec.evidence_type}) is missing measurement_id."
        if not (loc.input_source and loc.input_source.strip()):
            return f"Evidence '{rec.evidence_id}' ({rec.evidence_type}) is missing input_source."
    elif rec.evidence_type in {"INSURER_RECORD", "DASHCAM_EVENT", "HUMAN_REVIEW_DECISION"}:
        if not (loc.record_id and loc.record_id.strip()):
            return f"Evidence '{rec.evidence_id}' ({rec.evidence_type}) is missing record_id."
        if not (loc.input_source and loc.input_source.strip()):
            return f"Evidence '{rec.evidence_id}' ({rec.evidence_type}) is missing input_source."
    return None


def validate_provenance_integrity(state: AgentState) -> list[str]:
    """Validate provenance IDs, source locations, verification status, and party attribution."""
    issues: list[str] = []
    evidence_by_id: dict[str, EvidenceRecord] = {}

    for rec in state.evidence_records:
        if rec.evidence_id in evidence_by_id:
            issues.append(f"Duplicate evidence_id '{rec.evidence_id}' in evidence_records.")
        evidence_by_id[rec.evidence_id] = rec

        if rec.evidence_status != "UNAVAILABLE" and rec.source_file.strip().upper() == "UNAVAILABLE":
            issues.append(
                f"Evidence '{rec.evidence_id}' has status '{rec.evidence_status}' but source_file='UNAVAILABLE'."
            )

        if rec.evidence_type in {"FIR_STATEMENT", "VEHICLE_PHOTO"}:
            if rec.evidence_status == "HUMAN_VERIFIED" or rec.fact_nature == "HUMAN_VERIFIED_FACT":
                issues.append(
                    f"AI evidence '{rec.evidence_id}' ({rec.evidence_type}) must not be marked HUMAN_VERIFIED."
                )

        if rec.evidence_type == "VEHICLE_PHOTO" and rec.evidence_status != "UNAVAILABLE":
            if rec.verification_status != "UNVERIFIED":
                issues.append(
                    f"AI photo observation '{rec.evidence_id}' must keep verification_status='UNVERIFIED' (got '{rec.verification_status}')."
                )

        if rec.evidence_type == "FIR_STATEMENT" and rec.evidence_status != "UNAVAILABLE":
            if rec.fact_nature != "DRIVER_ALLEGATION":
                issues.append(
                    f"FIR statement '{rec.evidence_id}' must distinguish DRIVER_ALLEGATION fact_nature (got '{rec.fact_nature}')."
                )

        loc_err = _validate_record_source_location(rec)
        if loc_err:
            issues.append(loc_err)

    has_registry = bool(evidence_by_id)

    for finding in state.findings:
        if has_registry and not finding.evidence_ids:
            issues.append(
                f"Finding '{finding.finding_id}' lacks supporting evidence_ids."
            )
        for eid in finding.evidence_ids:
            rec = evidence_by_id.get(eid)
            if rec is None:
                issues.append(
                    f"Finding '{finding.finding_id}' references unknown evidence_id '{eid}'."
                )
                continue
            if rec.evidence_type == "FIR_STATEMENT" and not attributions_compatible(
                finding.party, rec.attribution
            ):
                issues.append(
                    f"Finding '{finding.finding_id}' for '{finding.party}' links FIR evidence '{eid}' attributed to '{rec.attribution}'."
                )
            if (
                rec.evidence_type in {"SCENE_MEASUREMENT", "PHYSICS_CALCULATION"}
                and rec.evidence_status != "UNAVAILABLE"
                and finding.kind in {"SPEED_CONFLICT", "SPEED_CONSISTENT"}
                and normalize_attribution_group(rec.attribution) in {"A", "B"}
                and not attributions_compatible(finding.party, rec.attribution)
            ):
                issues.append(
                    f"Finding '{finding.finding_id}' for '{finding.party}' links {rec.evidence_type} '{eid}' attributed to '{rec.attribution}'."
                )

    for dm in state.damage_matches:
        for eid in dm.evidence_ids:
            rec = evidence_by_id.get(eid)
            if rec is None:
                issues.append(
                    f"DamageMatch '{dm.vehicle_label}' references unknown evidence_id '{eid}'."
                )
                continue
            if rec.evidence_type == "FIR_STATEMENT" and not attributions_compatible(
                dm.party, rec.attribution
            ):
                issues.append(
                    f"DamageMatch '{dm.vehicle_label}' ({dm.party}) links FIR evidence '{eid}' attributed to '{rec.attribution}'."
                )
            if rec.evidence_type == "VEHICLE_PHOTO" and not attributions_compatible(
                dm.vehicle_label, rec.attribution
            ):
                issues.append(
                    f"DamageMatch '{dm.vehicle_label}' links photo evidence '{eid}' attributed to '{rec.attribution}'."
                )

    for party, risk_res in state.risk.items():
        for ind in [*risk_res.included, *risk_res.excluded]:
            for eid in ind.evidence_ids:
                rec = evidence_by_id.get(eid)
                if rec is None:
                    issues.append(
                        f"Risk indicator '{ind.id}' for '{party}' references unknown evidence_id '{eid}'."
                    )
                    continue
                if not attributions_compatible(party, rec.attribution):
                    issues.append(
                        f"Risk indicator '{ind.id}' for '{party}' links evidence '{eid}' attributed to '{rec.attribution}'."
                    )

    for gap in state.gaps:
        for eid in gap.evidence_ids:
            if eid not in evidence_by_id:
                issues.append(
                    f"Evidence gap '{gap.gap_id}' references unknown evidence_id '{eid}'."
                )

    return issues


def _collect_state_numbers(value: Any, str_tokens: set[str], float_values: set[float]) -> None:
    if value is None or isinstance(value, bool):
        return
    if isinstance(value, (int, float)):
        float_values.add(float(value))
        str_tokens.add(str(value))
        if isinstance(value, float) and value.is_integer():
            str_tokens.add(str(int(value)))
        return
    if isinstance(value, str):
        for match in NUMBER_PATTERN.findall(value):
            str_tokens.add(match)
            try:
                float_values.add(float(match))
            except ValueError:
                pass
        return
    if isinstance(value, BaseModel):
        _collect_state_numbers(value.model_dump(), str_tokens, float_values)
        return
    if isinstance(value, dict):
        for v in value.values():
            _collect_state_numbers(v, str_tokens, float_values)
        return
    if isinstance(value, (list, tuple, set)):
        for item in value:
            _collect_state_numbers(item, str_tokens, float_values)


def _extract_state_numbers(state: AgentState) -> tuple[set[str], set[float]]:
    str_tokens: set[str] = set()
    float_values: set[float] = set()
    sources = (
        state.case_id,
        state.case_input,
        state.facts,
        state.observations,
        state.physics,
        state.findings,
        state.damage_matches,
        state.risk,
        state.route,
        state.gaps,
    )
    for item in sources:
        _collect_state_numbers(item, str_tokens, float_values)
    return str_tokens, float_values


def _add_retry(retry_actions: list[str], action: str, state: AgentState) -> None:
    """Queue a retry action only if it has not permanently failed."""
    if (
        action not in retry_actions
        and action not in state.failed_actions
        and state.action_outcomes.get(action) != "FAILED"
    ):
        retry_actions.append(action)


def evaluate_state(state: AgentState) -> CriticResult:
    """Run all pure-code verification checks on AgentState prior to finish."""
    issues: list[str] = []
    retry_actions: list[str] = []

    has_orchestration_meta = bool(
        state.action_outcomes
        or state.completed_actions
        or state.skipped_actions
        or state.failed_actions
        or state.trace
    )

    # 1. Failed or unresolved retrying actions must never be silently ignored.
    for act in state.failed_actions:
        issues.append(f"Required or expected action '{act}' failed permanently.")
    for act, outcome in sorted(state.action_outcomes.items()):
        if outcome == "FAILED" and act not in state.failed_actions:
            issues.append(f"Action '{act}' recorded FAILED outcome.")
        elif outcome == "RETRYING":
            issues.append(f"Action '{act}' stopped while RETRYING.")
            _add_retry(retry_actions, act, state)

    # Check blocked dependent tool actions whose prerequisites failed.
    for act, prereqs in ACTION_PREREQUISITES.items():
        if act == "finish":
            continue
        failed_prereqs = [
            p
            for p in prereqs
            if p in state.failed_actions or state.action_outcomes.get(p) == "FAILED"
        ]
        if failed_prereqs:
            issues.append(
                f"Dependent action '{act}' could not satisfy prerequisites because "
                f"{', '.join(failed_prereqs)} failed."
            )

    # 2. Required modules must have valid domain outcomes.
    if not has_valid_facts(state):
        issues.append("Required module 'run_extraction' did not produce valid extracted FIR facts.")
        _add_retry(retry_actions, "run_extraction", state)

    if has_case_photos(state) and not state.observations:
        issues.append("Case photos were provided, but 'run_vision' produced no observations.")
        _add_retry(retry_actions, "run_vision", state)

    if state.physics is None:
        issues.append("Physics module 'run_physics' did not record a result.")
        _add_retry(retry_actions, "run_physics", state)
    elif (
        has_skid_measurements(state)
        and has_valid_friction_inputs(state)
        and state.physics.status != "COMPLETED"
    ):
        issues.append(
            "Valid skid measurements exist, so 'run_physics' must complete rather than skip."
        )
        _add_retry(retry_actions, "run_physics", state)
    elif state.physics.status == "NOT_RUN" and state.physics.reason not in {
        "MISSING_MEASUREMENT",
        "SKID_OWNER_UNCONFIRMED",
        "MISSING_ROAD_CONDITION",
        "UNSUPPORTED_ROAD_CONDITION",
        "INVALID_MEASUREMENT",
    }:
        issues.append(
            f"Physics check was NOT_RUN without an explicit valid reason (got {state.physics.reason!r})."
        )

    if not state.risk:
        issues.append("Required module 'score_risk' produced no party risk scores.")
        _add_retry(retry_actions, "score_risk", state)

    if has_orchestration_meta:
        for req_action in CORE_REQUIRED_ACTIONS:
            outcome = state.action_outcomes.get(req_action)
            if req_action not in state.completed_actions and outcome != "COMPLETED":
                if req_action not in state.failed_actions and outcome != "FAILED":
                    issues.append(
                        f"Required action '{req_action}' did not complete (outcome={outcome or 'UNRUN'})."
                    )
                    _add_retry(retry_actions, req_action, state)

    # 3. Claim comparisons are only valid when prerequisites are satisfied, with 2 valid source refs.
    stmt_by_party = (
        {stmt.party: stmt for stmt in state.facts.statements}
        if has_valid_facts(state) and state.facts is not None
        else {}
    )
    if state.findings and not has_valid_facts(state):
        issues.append("Claim comparison findings were produced without valid extracted FIR facts.")

    for finding in state.findings:
        refs = [ref.strip() for ref in finding.source_references if ref and ref.strip()]
        if len(refs) != 2 or len(set(refs)) != 2:
            issues.append(
                f"Finding '{finding.finding_id}' must have exactly 2 source references (distinct, non-empty; got {len(refs)})."
            )
            _add_retry(retry_actions, "compare_claim", state)
        elif has_valid_facts(state) and finding.party in stmt_by_party:
            stmt_quote = stmt_by_party[finding.party].source_quote.strip()
            if stmt_quote and stmt_quote not in refs[0]:
                issues.append(
                    f"Finding '{finding.finding_id}' first source reference does not match extracted FIR quote."
                )
                _add_retry(retry_actions, "compare_claim", state)

        if finding.kind in {"SPEED_CONFLICT", "SPEED_CONSISTENT"}:
            if (
                state.physics is None
                or state.physics.status != "COMPLETED"
                or state.physics.speed_range_kmh is None
                or state.physics.friction_range is None
                or "run_physics" in state.failed_actions
            ):
                issues.append(
                    f"Finding '{finding.finding_id}' reports {finding.kind} without completed physics calculation."
                )
            elif not attributions_compatible(
                finding.party, state.physics.vehicle_attributed
            ):
                issues.append(
                    f"Finding '{finding.finding_id}' reports {finding.kind} for '{finding.party}' "
                    f"even though skid physics is attributed to '{state.physics.vehicle_attributed}'."
                )
            stmt = stmt_by_party.get(finding.party)
            if (
                stmt is None
                or stmt.claimed_speed_kmh is None
                or not stmt.quote_verified
                or stmt.speed_reference != "BEFORE_BRAKING"
            ):
                issues.append(
                    f"Finding '{finding.finding_id}' reports {finding.kind} without a verified BEFORE_BRAKING speed claim."
                )

    has_speed_claim = any(
        stmt.claimed_speed_kmh is not None for stmt in stmt_by_party.values()
    )
    if (
        has_valid_facts(state)
        and has_speed_claim
        and "run_physics" not in state.failed_actions
        and state.physics is not None
        and not state.findings
    ):
        issues.append(
            "FIR contains a speed claim, but 'compare_claim' produced no comparison findings."
        )
        _add_retry(retry_actions, "compare_claim", state)

    # 4. Drafted text must contain no forbidden words and no ungrounded numbers.
    state_tokens, state_floats = _extract_state_numbers(state)
    for req in state.drafted_requests:
        text = req.text or ""
        forbidden = FORBIDDEN_WORDS_PATTERN.findall(text)
        if forbidden:
            issues.append(
                f"Drafted request '{req.gap_id}' contains forbidden word(s): {', '.join(sorted(set(forbidden)))}."
            )
            _add_retry(retry_actions, "draft_evidence_request", state)

        for num_token in NUMBER_PATTERN.findall(text):
            matches_token = num_token in state_tokens
            matches_float = False
            try:
                matches_float = float(num_token) in state_floats
            except ValueError:
                pass
            if not (matches_token or matches_float):
                issues.append(
                    f"Drafted request '{req.gap_id}' contains number '{num_token}' not present in state."
                )
                _add_retry(retry_actions, "draft_evidence_request", state)

    # 5. Missing evidence must be represented explicitly in gaps and drafted requests.
    expected_gaps = evaluate_gaps(state)
    expected_gap_ids = {gap.gap_id for gap in expected_gaps}
    recorded_gap_ids = {gap.gap_id for gap in state.gaps}
    missing_gap_ids = sorted(expected_gap_ids - recorded_gap_ids)
    if missing_gap_ids:
        issues.append(
            f"Missing evidence gap(s) not represented explicitly: {', '.join(missing_gap_ids)}."
        )
        _add_retry(retry_actions, "detect_gaps", state)

    if state.gaps and "draft_evidence_request" not in state.failed_actions:
        drafted_gap_ids = {req.gap_id for req in state.drafted_requests}
        undrafted_gap_ids = sorted({gap.gap_id for gap in state.gaps} - drafted_gap_ids)
        if undrafted_gap_ids:
            issues.append(
                f"Evidence gap(s) lack drafted requests: {', '.join(undrafted_gap_ids)}."
            )
            _add_retry(retry_actions, "draft_evidence_request", state)

    if has_valid_facts(state) and not has_case_photos(state) and state.damage_matches:
        for dm in state.damage_matches:
            if dm.status != "UNKNOWN" or dm.reason != "MISSING_PHOTOS":
                issues.append(
                    f"Damage match for '{dm.vehicle_label}' should be UNKNOWN (MISSING_PHOTOS) when no photos exist."
                )

    # 6. Risk and routing outputs must be internally consistent.
    for party, risk_res in state.risk.items():
        expected_score = min(sum(ind.weight for ind in risk_res.included), MAX_RISK_SCORE)
        if risk_res.score != expected_score:
            issues.append(
                f"Risk score inconsistency for '{party}': score={risk_res.score}, "
                f"sum of included indicators={expected_score}."
            )
            _add_retry(retry_actions, "score_risk", state)
        if risk_res.score_type != "RISK_INDICATOR_NOT_PROBABILITY":
            issues.append(
                f"Risk score_type inconsistency for '{party}': got '{risk_res.score_type}'."
            )

    expected_route = routing_engine.route_case(**compute_routing_inputs(state))
    if state.route is None:
        issues.append("Route has not been computed by routing_engine.")
        _add_retry(retry_actions, "route_case", state)
    else:
        if (
            state.route.route != expected_route.route
            or state.route.reason_codes != expected_route.reason_codes
            or state.route.human_review_required is not True
            or state.route.final_claim_decision is not None
        ):
            issues.append(
                f"Route mismatch: state has '{state.route.route}' ({state.route.reason_codes}) "
                f"but routing_engine returned '{expected_route.route}' ({expected_route.reason_codes})."
            )
            _add_retry(retry_actions, "route_case", state)

        has_conflict = any(f.is_conflict for f in state.findings)
        if (state.gaps or has_conflict or state.failed_actions) and (
            state.route.route == "RECOMMEND_FAST_TRACK_SETTLEMENT_REVIEW"
        ):
            issues.append(
                "Route cannot be RECOMMEND_FAST_TRACK_SETTLEMENT_REVIEW when gaps, conflicts, or failures exist."
            )
            _add_retry(retry_actions, "route_case", state)

    # 7. Validate structured evidence provenance, source locations, and attributions.
    issues.extend(validate_provenance_integrity(state))

    return CriticResult(
        passed=len(issues) == 0,
        issues=issues,
        retry_actions=retry_actions,
    )
