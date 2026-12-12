import type {
  ActionOutcome,
  AgentRun,
  KnownIndicatorId,
  KnownParty,
  ReviewDecision,
  SkidOwner,
  TraceEntry,
} from "./types";

export const REPLAY_CASES = ["CASE_02", "CASE_03"] as const;
export type ReplayCaseId = (typeof REPLAY_CASES)[number];

export function isReplayCaseId(caseId: string): caseId is ReplayCaseId {
  return (REPLAY_CASES as readonly string[]).includes(caseId);
}

export function replayFileUrl(caseId: string): string {
  const safeId = isReplayCaseId(caseId) ? caseId : "CASE_02";
  return `/demo/${safeId}.run.json`;
}

export function sortTraceEntries(trace: TraceEntry[]): TraceEntry[] {
  return [...trace].sort((a, b) => a.step - b.step);
}

function resolveEntryOutcome(entry: TraceEntry): ActionOutcome {
  if (entry.outcome) return entry.outcome;
  const upper = entry.status.toUpperCase();
  if (upper === "FAILED") return "FAILED";
  if (upper === "RETRYING") return "RETRYING";
  if (upper === "SKIPPED" || upper === "NOT_RUN" || upper === "UNKNOWN") return "SKIPPED";
  return "COMPLETED";
}

/**
 * Build a progressive snapshot of a recorded AgentRun at stepCount visible trace items.
 * Reveals domain outputs progressively as the corresponding action steps appear in the trace.
 */
export function buildReplaySnapshot(fullRun: AgentRun, visibleStepCount: number): AgentRun {
  const orderedTrace = sortTraceEntries(fullRun.trace);
  const clampedCount = Math.max(0, Math.min(visibleStepCount, orderedTrace.length));
  const visibleTrace = orderedTrace.slice(0, clampedCount);
  const actionOutcomes: Record<string, ActionOutcome> = {};
  for (const entry of visibleTrace) {
    if (entry.action) {
      actionOutcomes[entry.action] = resolveEntryOutcome(entry);
    }
  }
  const completedActions = Object.entries(actionOutcomes)
    .filter(([, outcome]) => outcome === "COMPLETED")
    .map(([action]) => action);
  const skippedActions = Object.entries(actionOutcomes)
    .filter(([, outcome]) => outcome === "SKIPPED")
    .map(([action]) => action);
  const failedActions = Object.entries(actionOutcomes)
    .filter(([, outcome]) => outcome === "FAILED")
    .map(([action]) => action);
  const hasNonFailed = (action: string) =>
    actionOutcomes[action] === "COMPLETED" || actionOutcomes[action] === "SKIPPED";
  const isFinished = clampedCount >= orderedTrace.length;

  return {
    ...fullRun,
    status: isFinished ? fullRun.status : "RUNNING",
    trace: visibleTrace,
    completed_actions: completedActions,
    skipped_actions: skippedActions,
    failed_actions: failedActions,
    action_outcomes: actionOutcomes,
    critic_issues: isFinished ? (fullRun.critic_issues ?? []) : [],
    facts: actionOutcomes["run_extraction"] === "COMPLETED" ? fullRun.facts : null,
    observations: hasNonFailed("run_vision") ? fullRun.observations : [],
    physics: hasNonFailed("run_physics") ? fullRun.physics : null,
    findings: actionOutcomes["compare_claim"] === "COMPLETED" ? fullRun.findings : [],
    damage_matches: hasNonFailed("check_damage_match") ? fullRun.damage_matches : [],
    risk: actionOutcomes["score_risk"] === "COMPLETED" ? fullRun.risk : {},
    scores: actionOutcomes["score_risk"] === "COMPLETED" ? fullRun.scores : {},
    gaps: actionOutcomes["detect_gaps"] === "COMPLETED" ? fullRun.gaps : [],
    drafted_requests: hasNonFailed("draft_evidence_request")
      ? fullRun.drafted_requests
      : [],
    evidence_records: fullRun.evidence_records ?? [],
    narration: isFinished ? (fullRun.narration ?? null) : null,
    route: actionOutcomes["route_case"] === "COMPLETED" ? fullRun.route : null,
    review_flags: isFinished ? fullRun.review_flags : [],
  };
}

export interface ValidationResult {
  valid: boolean;
  error: string | null;
}

export function validateResumeMeasurement(
  rawSkidLength: string,
  skidOwner: SkidOwner,
): ValidationResult {
  const trimmed = rawSkidLength.trim();
  if (!trimmed) {
    return { valid: false, error: "Enter a skid measurement in metres (> 0)." };
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num <= 0) {
    return { valid: false, error: "Skid length must be a finite number greater than 0." };
  }
  if (skidOwner !== "VEHICLE_A" && skidOwner !== "VEHICLE_B") {
    return { valid: false, error: "Skid owner must be VEHICLE_A or VEHICLE_B." };
  }
  return { valid: true, error: null };
}

export function validateReviewInput(options: {
  party: KnownParty;
  indicatorId: KnownIndicatorId;
  decision: ReviewDecision;
  reason: string;
}): ValidationResult {
  const cleaned = options.reason.trim();
  if (cleaned.length < 5) {
    return {
      valid: false,
      error: "Reason must be at least 5 characters.",
    };
  }
  return { valid: true, error: null };
}
