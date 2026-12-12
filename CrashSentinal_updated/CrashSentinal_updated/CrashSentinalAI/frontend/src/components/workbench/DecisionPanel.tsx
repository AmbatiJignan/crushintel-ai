"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileWarning,
  Flag,
  HelpCircle,
  History,
  Info,
  PlusCircle,
  Printer,
  Scale,
  Send,
  ShieldAlert,
  Sparkles,
  UserCheck,
  X,
} from "lucide-react";
import { VoiceNarrationPanel } from "@/components/workbench/VoiceNarrationPanel";
import type { ResumeHighlights } from "@/hooks/useInvestigationRun";
import { validateResumeMeasurement, validateReviewInput } from "@/lib/replay";
import {
  getRunRisks,
  type AgentRun,
  type EvidenceRecord,
  type KnownIndicatorId,
  type KnownParty,
  type ResumeMeasurementRequest,
  type ReviewDecision,
  type ReviewRequest,
  type SkidOwner,
} from "@/lib/types";

interface DecisionPanelProps {
  run: AgentRun | null;
  loading: boolean;
  isReplayMode: boolean;
  resuming: boolean;
  reviewingKey: string | null;
  reviewEndpointUnavailable: boolean;
  reviewError: string | null;
  resumeError: string | null;
  resumeHighlights: ResumeHighlights | null;
  selectedEvidenceId?: string | null;
  onSelectEvidence?: (evidenceId: string) => void;
  onResume: (payload: ResumeMeasurementRequest) => Promise<boolean>;
  onReview: (payload: ReviewRequest) => Promise<boolean>;
  onExportPdf?: () => void;
  exporting?: boolean;
  retryingNarration?: boolean;
  narrationError?: string | null;
  onRetryNarration?: () => void;
}

function getFactNatureStyle(factNature: EvidenceRecord["fact_nature"]): {
  label: string;
  className: string;
} {
  switch (factNature) {
    case "DRIVER_ALLEGATION":
      return {
        label: "Driver Allegation (Unverified)",
        className: "bg-warning-container text-on-warning-container",
      };
    case "AI_OBSERVATION_UNVERIFIED":
      return {
        label: "AI Observation (Unverified)",
        className: "bg-warning-container text-on-warning-container",
      };
    case "PHYSICAL_MEASUREMENT":
      return {
        label: "Independent Measurement",
        className: "bg-light-secondary-container text-light-on-secondary-container",
      };
    case "DETERMINISTIC_CALCULATION":
      return {
        label: "Deterministic Calculation",
        className: "bg-success-container text-on-success-container",
      };
    case "HUMAN_VERIFIED_FACT":
      return {
        label: "Human Verified Fact",
        className: "bg-success-container text-on-success-container",
      };
    case "EXTERNAL_RECORD":
      return {
        label: "External Record",
        className: "bg-light-secondary-container text-light-on-secondary-container",
      };
    default:
      return {
        label: "Unavailable",
        className: "bg-light-error-container text-light-on-error-container",
      };
  }
}

const KNOWN_INDICATORS: Array<{
  id: KnownIndicatorId;
  label: string;
  weight: number;
  recordDerived: boolean;
}> = [
  { id: "POLICY_NEW", label: "POLICY_NEW", weight: 25, recordDerived: true },
  {
    id: "PRIOR_REAR_END_CLAIMS",
    label: "PRIOR_REAR_END_CLAIMS",
    weight: 25,
    recordDerived: true,
  },
  {
    id: "ABRUPT_STOP_NO_HAZARD",
    label: "ABRUPT_STOP_NO_HAZARD",
    weight: 25,
    recordDerived: false,
  },
  {
    id: "PRE_EXISTING_DAMAGE",
    label: "PRE_EXISTING_DAMAGE",
    weight: 15,
    recordDerived: false,
  },
];

function getIndicatorCurrentStatus(
  run: AgentRun,
  party: KnownParty,
  indicatorId: KnownIndicatorId,
): string {
  const risks = getRunRisks(run);
  const partyRisk = risks[party];
  if (!partyRisk) return "NOT_RAISED";
  if (partyRisk.included.some((i) => i.id === indicatorId)) {
    return "CONFIRMED";
  }
  const exc = partyRisk.excluded.find((i) => i.id === indicatorId);
  if (exc) {
    if (exc.reason === "STATUS_REJECTED") return "REJECTED";
    const history = run.review_history ?? [];
    for (let i = history.length - 1; i >= 0; i -= 1) {
      const entry = history[i];
      if (
        entry.action === "REVIEW_INDICATOR" &&
        entry.party === party &&
        entry.indicator_id === indicatorId &&
        entry.after?.status
      ) {
        return entry.after.status;
      }
    }
    return "UNCONFIRMED";
  }
  return "NOT_RAISED";
}

function getRouteBadgeClass(route: string): string {
  if (route === "ROUTE_TO_SIU_ADJUSTER") {
    return "bg-light-error-container text-light-on-error-container border-light-error/30";
  }
  if (route === "STANDARD_ADJUSTER_REVIEW") {
    return "bg-warning-container text-on-warning-container border-warning/30";
  }
  return "bg-success-container text-on-success-container border-success/30";
}

function PartyRiskCard({
  run,
  party,
  defaultExpanded,
  isRunning,
  isReplayMode,
  reviewingKey,
  reviewEndpointUnavailable,
  onReview,
  onSelectEvidence,
}: {
  run: AgentRun;
  party: KnownParty;
  defaultExpanded: boolean;
  isRunning: boolean;
  isReplayMode: boolean;
  reviewingKey: string | null;
  reviewEndpointUnavailable: boolean;
  onReview: (payload: ReviewRequest) => Promise<boolean>;
  onSelectEvidence?: (evidenceId: string) => void;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [validationErrors, setValidationErrors] = useState<Record<string, string | null>>({});

  const risks = getRunRisks(run);
  const partyRisk = risks[party] ?? {
    party,
    score: 0,
    score_type: "RISK_INDICATOR_NOT_PROBABILITY" as const,
    included: [],
    excluded: [],
    rule_version: "demo-1",
  };

  const controlsDisabled = isRunning || isReplayMode || reviewEndpointUnavailable;

  async function handleAction(
    indicatorId: KnownIndicatorId,
    decision: ReviewDecision,
  ) {
    const key = `${party}:${indicatorId}`;
    const rawReason = reasons[key] ?? "";
    const validation = validateReviewInput({
      party,
      indicatorId,
      decision,
      reason: rawReason,
    });
    if (!validation.valid) {
      setValidationErrors((prev) => ({ ...prev, [key]: validation.error }));
      return;
    }
    setValidationErrors((prev) => ({ ...prev, [key]: null }));
    const ok = await onReview({
      party,
      indicator_id: indicatorId,
      decision,
      reason: rawReason.trim(),
      reviewer: "demo_user",
    });
    if (ok) {
      setReasons((prev) => ({ ...prev, [key]: "" }));
    }
  }

  return (
    <div className="rounded border border-light-outline-variant bg-light-surface-container-low p-gutter-sm flex flex-col gap-gutter-sm">
      <div className="flex flex-wrap items-center justify-between gap-gutter-xs">
        <div className="flex flex-col">
          <div className="flex items-center gap-gutter-sm">
            <span className="font-mono text-mono-md font-semibold text-light-on-surface">
              {party}
            </span>
            <span className="font-display text-title-md text-light-primary tabular-nums">
              {partyRisk.score} (max 90)
            </span>
          </div>
          <span className="font-body text-body-sm text-light-on-surface-variant">
            risk indicator score (max 90), not a probability
          </span>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="px-2 py-1 rounded border border-light-outline-variant bg-light-surface-container-lowest font-label text-label-sm text-light-on-surface hover:bg-light-surface-container"
        >
          {expanded ? "Hide indicators" : "Adjudicate indicators"}
        </button>
      </div>

      {/* Included & Excluded summary */}
      {partyRisk.included.length > 0 ? (
        <div className="flex flex-col gap-1">
          <span className="font-label text-label-sm text-light-on-surface-variant">
            Included indicators
          </span>
          {partyRisk.included.map((ind) => (
            <div
              key={`inc-${ind.id}`}
              className="p-1.5 rounded bg-light-surface-container-lowest border border-light-outline-variant flex flex-col gap-0.5"
            >
              <div className="flex items-center justify-between gap-2 font-mono text-mono-sm">
                <span className="text-light-on-surface font-semibold">{ind.id}</span>
                <span className="text-light-error">+{ind.weight}</span>
              </div>
              <span className="font-body text-body-sm text-light-on-surface-variant">
                Source: <code className="font-mono">{ind.source}</code> • {ind.reason}
              </span>
              {ind.evidence_ids && ind.evidence_ids.length > 0 ? (
                <div className="flex flex-wrap gap-1 mt-0.5">
                  {ind.evidence_ids.map((eid) => (
                    <button
                      key={eid}
                      type="button"
                      onClick={() => onSelectEvidence?.(eid)}
                      className="px-1.5 py-0.5 rounded bg-light-secondary-container text-light-on-secondary-container font-mono text-[10px] hover:underline cursor-pointer"
                    >
                      {eid}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      ) : (
        <p className="font-body text-body-sm text-light-on-surface-variant">
          No included risk indicators.
        </p>
      )}

      {partyRisk.excluded.length > 0 ? (
        <div className="flex flex-col gap-1">
          <span className="font-label text-label-sm text-light-on-surface-variant">
            Excluded indicators
          </span>
          {partyRisk.excluded.map((ind) => (
            <div
              key={`exc-${ind.id}`}
              className="p-1.5 rounded bg-light-surface-container-lowest border border-dashed border-light-outline-variant flex items-center justify-between gap-2 font-mono text-mono-sm text-light-on-surface-variant"
            >
              <span>
                {ind.id} ({ind.source})
              </span>
              <span>
                {ind.weight} • {ind.reason}
              </span>
            </div>
          ))}
        </div>
      ) : null}

      {/* Review Actions */}
      {expanded ? (
        <div className="pt-gutter-xs border-t border-light-outline-variant flex flex-col gap-gutter-sm">
          <span className="font-label text-label-sm text-light-on-surface">
            Human indicator adjudication ({party})
          </span>
          {KNOWN_INDICATORS.map((meta) => {
            const key = `${party}:${meta.id}`;
            const currentStatus = getIndicatorCurrentStatus(run, party, meta.id);
            const isRaised =
              partyRisk.included.some((i) => i.id === meta.id) ||
              partyRisk.excluded.some((i) => i.id === meta.id);
            const confirmBlockedByRecordRule = meta.recordDerived && !isRaised;
            const busy = reviewingKey === key;
            const errText = validationErrors[key];

            return (
              <div
                key={key}
                className="p-gutter-xs rounded bg-light-surface-container-lowest border border-light-outline-variant flex flex-col gap-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="font-mono text-mono-sm font-semibold text-light-on-surface">
                    {meta.label} (+{meta.weight})
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-light-surface-container font-mono text-[10px] text-light-on-surface-variant">
                    {currentStatus}
                  </span>
                </div>

                <label htmlFor={`reason-${key}`} className="sr-only">
                  Review reason for {party} {meta.label}
                </label>
                <input
                  id={`reason-${key}`}
                  type="text"
                  value={reasons[key] ?? ""}
                  onChange={(e) => {
                    const val = e.target.value;
                    setReasons((prev) => ({ ...prev, [key]: val }));
                    if (validationErrors[key]) {
                      setValidationErrors((prev) => ({ ...prev, [key]: null }));
                    }
                  }}
                  disabled={controlsDisabled || busy}
                  placeholder="Review reason (min 5 chars)"
                  className="w-full px-2 py-1 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-sm disabled:opacity-50"
                />

                {errText ? (
                  <p role="alert" className="font-body text-body-sm text-light-error">
                    {errText}
                  </p>
                ) : null}

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={controlsDisabled || busy || confirmBlockedByRecordRule}
                    title={
                      confirmBlockedByRecordRule
                        ? "Record-derived indicator can only be confirmed if raised by case records"
                        : undefined
                    }
                    onClick={() => void handleAction(meta.id, "CONFIRMED")}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-success-container text-on-success-container border border-success/30 font-label text-label-sm hover:bg-success hover:text-light-on-primary disabled:opacity-45 disabled:cursor-not-allowed transition-colors duration-state-change"
                  >
                    <Check className="w-3 h-3" aria-hidden="true" />
                    <span>Confirm</span>
                  </button>

                  <button
                    type="button"
                    disabled={controlsDisabled || busy}
                    onClick={() => void handleAction(meta.id, "REJECTED")}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-light-error-container text-light-on-error-container border border-light-error/30 font-label text-label-sm hover:bg-light-error hover:text-light-on-error disabled:opacity-45 disabled:cursor-not-allowed transition-colors duration-state-change"
                  >
                    <X className="w-3 h-3" aria-hidden="true" />
                    <span>Reject</span>
                  </button>

                  <button
                    type="button"
                    disabled={controlsDisabled || busy}
                    onClick={() => void handleAction(meta.id, "UNRESOLVED")}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-warning-container text-on-warning-container border border-warning/30 font-label text-label-sm hover:bg-warning hover:text-light-on-primary disabled:opacity-45 disabled:cursor-not-allowed transition-colors duration-state-change"
                  >
                    <HelpCircle className="w-3 h-3" aria-hidden="true" />
                    <span>Unresolved</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export function DecisionPanel({
  run,
  loading,
  isReplayMode,
  resuming,
  reviewingKey,
  reviewEndpointUnavailable,
  reviewError,
  resumeError,
  resumeHighlights,
  selectedEvidenceId = null,
  onSelectEvidence,
  onResume,
  onReview,
  onExportPdf,
  exporting = false,
  retryingNarration = false,
  narrationError = null,
  onRetryNarration,
}: DecisionPanelProps) {
  const [skidLengthInput, setSkidLengthInput] = useState("");
  const [skidOwner, setSkidOwner] = useState<SkidOwner>("VEHICLE_A");
  const [resumeValidationError, setResumeValidationError] = useState<string | null>(null);

  if (loading && !run) {
    return (
      <section aria-label="Analysis panel loading" className="flex flex-col gap-gutter-md">
        <div className="h-28 bg-light-surface-container rounded animate-pulse" />
        <div className="h-40 bg-light-surface-container rounded animate-pulse" />
        <div className="h-44 bg-light-surface-container rounded animate-pulse" />
      </section>
    );
  }

  if (!run) {
    return (
      <section
        aria-label="Analysis panel empty"
        className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg flex flex-col gap-gutter-sm"
      >
        <h2 className="font-headline text-title-md text-light-on-surface">
          Findings &amp; Routing
        </h2>
        <p className="font-body text-body-sm text-light-on-surface-variant">
          Start or replay an investigation to inspect routing recommendations, physics findings,
          gaps, and human indicator review controls.
        </p>
      </section>
    );
  }

  const isRunning = run.status === "RUNNING";
  const needsSkidMeasurement =
    run.physics?.status === "NOT_RUN" ||
    run.gaps.some((g) => g.category === "skid_length" || g.gap_id === "MISSING_SKID_LENGTH");

  async function handleResumeSubmit(e: React.FormEvent) {
    e.preventDefault();
    const check = validateResumeMeasurement(skidLengthInput, skidOwner);
    if (!check.valid) {
      setResumeValidationError(check.error);
      return;
    }
    setResumeValidationError(null);
    const ok = await onResume({
      skid_length_m: Number(skidLengthInput.trim()),
      skid_owner: skidOwner,
    });
    if (ok) {
      setSkidLengthInput("");
    }
  }

  const reviewHistory = run.review_history ?? [];

  return (
    <section aria-label="Findings, routing, and review" className="flex flex-col gap-gutter-md">
      <VoiceNarrationPanel
        run={run}
        isReplayMode={isReplayMode}
        retryingNarration={retryingNarration}
        narrationError={narrationError}
        onRetryNarration={onRetryNarration}
      />

      {/* Route Card */}
      <article className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md flex flex-col gap-gutter-sm">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <UserCheck className="w-4 h-4 text-light-primary" aria-hidden="true" />
            <h2 className="font-headline text-title-md text-light-on-surface">
              Routing Recommendation
            </h2>
          </div>
          {run.route ? (
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-mono text-mono-sm ${getRouteBadgeClass(
                run.route.route,
              )}`}
            >
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{run.route.route}</span>
            </span>
          ) : (
            <span className="font-mono text-mono-sm text-light-on-surface-variant">
              Pending
            </span>
          )}
        </div>

        {run.route && run.route.reason_codes.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {run.route.reason_codes.map((code) => (
              <span
                key={code}
                className="px-2 py-0.5 rounded bg-light-surface-container border border-light-outline-variant font-mono text-mono-sm text-light-on-surface"
              >
                {code}
              </span>
            ))}
          </div>
        ) : null}

        <div className="p-gutter-xs rounded bg-light-secondary-container/60 text-light-on-secondary-container flex flex-col gap-0.5 font-label text-label-sm">
          <span>Human review required</span>
          <span className="font-body text-body-sm">No claim decision has been made</span>
        </div>
      </article>

      {/* Resume Form when Physics NOT_RUN or skid_length gap */}
      {needsSkidMeasurement ? (
        <article className="rounded-md border border-warning/50 bg-warning-container/30 p-gutter-md flex flex-col gap-gutter-sm">
          <div className="flex items-center gap-1.5">
            <PlusCircle className="w-4 h-4 text-warning" aria-hidden="true" />
            <h2 className="font-headline text-title-md text-light-on-surface">
              Add skid measurement
            </h2>
          </div>
          <p className="font-body text-body-sm text-light-on-surface-variant">
            Supply a measured skid mark length to resume physics calculation and re-evaluate claims.
          </p>

          <form noValidate onSubmit={(e) => void handleResumeSubmit(e)} className="flex flex-col gap-gutter-sm">
            <div className="grid grid-cols-2 gap-gutter-sm">
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="skid-length-input"
                  className="font-label text-label-sm text-light-on-surface"
                >
                  Skid length (m)
                </label>
                <input
                  id="skid-length-input"
                  type="number"
                  step="0.1"
                  min="0.1"
                  value={skidLengthInput}
                  onChange={(e) => {
                    setSkidLengthInput(e.target.value);
                    if (resumeValidationError) setResumeValidationError(null);
                  }}
                  disabled={isRunning || resuming || isReplayMode}
                  placeholder="e.g. 18.0"
                  className="px-2 py-1.5 rounded border border-light-outline-variant bg-light-surface-container-lowest font-mono text-mono-sm text-light-on-surface disabled:opacity-50"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label
                  htmlFor="skid-owner-select"
                  className="font-label text-label-sm text-light-on-surface"
                >
                  Skid owner
                </label>
                <select
                  id="skid-owner-select"
                  value={skidOwner}
                  onChange={(e) => setSkidOwner(e.target.value as SkidOwner)}
                  disabled={isRunning || resuming || isReplayMode}
                  className="px-2 py-1.5 rounded border border-light-outline-variant bg-light-surface-container-lowest font-mono text-mono-sm text-light-on-surface disabled:opacity-50"
                >
                  <option value="VEHICLE_A">VEHICLE_A</option>
                  <option value="VEHICLE_B">VEHICLE_B</option>
                </select>
              </div>
            </div>

            {resumeValidationError ? (
              <p role="alert" className="font-body text-body-sm text-light-error">
                {resumeValidationError}
              </p>
            ) : null}

            {resumeError ? (
              <p role="alert" className="font-body text-body-sm text-light-error">
                {resumeError}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={isRunning || resuming || isReplayMode}
              className="inline-flex items-center justify-center gap-1.5 px-gutter-md py-gutter-xs rounded bg-light-primary text-light-on-primary font-label text-label-lg hover:bg-light-primary-container disabled:opacity-50 disabled:cursor-not-allowed transition-colors duration-state-change"
            >
              <span>{resuming ? "Resuming..." : "Resume with measurement"}</span>
            </button>
          </form>
        </article>
      ) : null}

      {/* Removed Gap Notice after Resume */}
      {resumeHighlights && resumeHighlights.removedGapIds.length > 0 ? (
        <div
          role="status"
          className="rounded-md border border-success/40 bg-success-container p-gutter-sm flex items-start gap-gutter-sm text-on-success-container"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="flex flex-col gap-0.5 font-body text-body-sm">
            <span className="font-label text-label-sm">Gap resolved after measurement</span>
            <span className="font-mono text-mono-sm">
              Removed: {resumeHighlights.removedGapIds.join(", ")}
            </span>
          </div>
        </div>
      ) : null}

      {/* Findings + Physics */}
      <article className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md flex flex-col gap-gutter-sm">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <ClipboardCheck className="w-4 h-4 text-light-primary" aria-hidden="true" />
            <h2 className="font-headline text-title-md text-light-on-surface">
              Findings &amp; Physics
            </h2>
          </div>
          {run.physics ? (
            <span className="font-mono text-mono-sm text-light-on-surface-variant">
              {run.physics.status_label}
            </span>
          ) : null}
        </div>

        {run.physics ? (
          <div className="p-gutter-sm rounded bg-light-surface-container-low border border-light-outline-variant flex flex-col gap-1 font-body text-body-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-label text-label-sm text-light-on-surface">
                Skid-to-speed ({run.physics.status})
              </span>
              <span className="font-mono text-mono-sm text-light-primary tabular-nums">
                {run.physics.speed_range_kmh
                  ? `Low ${run.physics.speed_range_kmh.low} | Nominal ${run.physics.speed_range_kmh.nominal} | High ${run.physics.speed_range_kmh.high} km/h`
                  : run.physics.reason ?? "NOT_RUN"}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
              <span className="px-1.5 py-0.5 rounded bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface">
                Formula: {run.physics.formula ?? "v = sqrt(2 * mu * 9.8 * d) * 3.6"}
              </span>
              <span className="px-1.5 py-0.5 rounded bg-light-secondary-container text-light-on-secondary-container">
                Ref: {run.physics.speed_reference}
              </span>
              {run.physics.friction_source === "MEASURED" ? (
                <span className="px-1.5 py-0.5 rounded bg-success-container text-on-success-container">
                  Friction: MEASURED
                </span>
              ) : run.physics.friction_source === "UNAVAILABLE" ? (
                <span className="px-1.5 py-0.5 rounded bg-light-error-container text-light-on-error-container">
                  Friction: UNAVAILABLE
                </span>
              ) : (
                <span className="px-1.5 py-0.5 rounded bg-warning-container text-on-warning-container">
                  Friction: ASSUMED (NOT MEASURED)
                </span>
              )}
            </div>
            <div className="font-mono text-[11px] text-light-on-surface-variant flex flex-wrap gap-x-2 gap-y-0.5">
              <span>
                Inputs: d={run.physics.skid_distance_m ?? "missing"} m • owner=
                {run.physics.vehicle_attributed ?? "Unconfirmed"} • road=
                {run.physics.road_condition ?? run.case_input?.road_condition ?? "unstated"}
              </span>
              {run.physics.friction_range ? (
                <span>
                  • mu=[{run.physics.friction_range.low}, {run.physics.friction_range.nominal},{" "}
                  {run.physics.friction_range.high}]
                </span>
              ) : null}
            </div>
            {run.physics.measurement_metadata ? (
              <span className="font-mono text-[10px] text-light-on-surface-variant">
                Measurement: {run.physics.measurement_metadata.measurement_id} (
                {run.physics.measurement_metadata.skid_distance ?? "missing"}{" "}
                {run.physics.measurement_metadata.unit},{" "}
                {run.physics.measurement_metadata.measurement_method},{" "}
                {run.physics.measurement_metadata.verification_status})
              </span>
            ) : null}
            {run.physics.unit_conversions && run.physics.unit_conversions.length > 0 ? (
              <span className="font-mono text-[10px] text-light-on-surface-variant">
                Unit conversions: {run.physics.unit_conversions.join("; ")}
              </span>
            ) : null}
            <span className="text-light-on-surface-variant">
              Assumptions: {run.physics.assumptions.join("; ")}
            </span>
            <span className="text-light-on-surface-variant">
              Limitations: {run.physics.limitations.join("; ")}
            </span>
          </div>
        ) : null}

        {run.findings.length === 0 ? (
          <p className="font-body text-body-sm text-light-on-surface-variant">
            No comparison findings recorded yet.
          </p>
        ) : (
          <div className="flex flex-col gap-gutter-sm">
            {run.findings.map((finding) => {
              const isHighlighted =
                resumeHighlights?.highlightedFindingIds.includes(finding.finding_id) ?? false;
              const recordMap = new Map(
                (run.evidence_records ?? []).map((r) => [r.evidence_id, r]),
              );
              const linkedRecords = (finding.evidence_ids ?? [])
                .map((eid) => recordMap.get(eid))
                .filter((r): r is EvidenceRecord => Boolean(r));
              return (
                <article
                  key={finding.finding_id}
                  className={`p-gutter-sm rounded border flex flex-col gap-1.5 ${
                    isHighlighted
                      ? "border-light-primary bg-light-secondary-container/30"
                      : "border-light-outline-variant bg-light-surface-container-low"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="font-mono text-mono-sm font-semibold text-light-on-surface">
                      {finding.kind} ({finding.verdict})
                    </span>
                    <div className="flex items-center gap-1">
                      {isHighlighted ? (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-light-primary text-light-on-primary font-mono text-[10px]">
                          <Sparkles className="w-2.5 h-2.5" aria-hidden="true" />
                          <span>UPDATED</span>
                        </span>
                      ) : null}
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-warning-container text-on-warning-container font-mono text-[10px]">
                        <AlertTriangle className="w-2.5 h-2.5" aria-hidden="true" />
                        <span>Requires human verification</span>
                      </span>
                    </div>
                  </div>

                  <p className="font-body text-body-sm text-light-on-surface">
                    {finding.summary}
                  </p>

                  {finding.evidence_ids && finding.evidence_ids.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="font-label text-label-sm text-light-on-surface-variant">
                        Evidence refs:
                      </span>
                      {finding.evidence_ids.map((eid) => (
                        <button
                          key={eid}
                          type="button"
                          onClick={() => onSelectEvidence?.(eid)}
                          className={`px-1.5 py-0.5 rounded border font-mono text-[10px] transition-colors cursor-pointer ${
                            selectedEvidenceId === eid
                              ? "bg-light-primary text-light-on-primary border-light-primary"
                              : "bg-light-surface-container-lowest text-light-primary border-light-outline-variant hover:border-light-primary"
                          }`}
                        >
                          {eid}
                        </button>
                      ))}
                    </div>
                  ) : null}

                  {linkedRecords.length > 0 ? (
                    <div
                      aria-label={`Linked original evidence for ${finding.finding_id}`}
                      className="flex flex-col gap-1 p-gutter-xs rounded bg-light-surface-container-lowest border border-light-outline-variant"
                    >
                      <span className="font-label text-label-sm text-light-on-surface">
                        Original Evidence &amp; Provenance
                      </span>
                      {linkedRecords.map((rec) => {
                        const badge = getFactNatureStyle(rec.fact_nature);
                        return (
                          <div
                            key={rec.evidence_id}
                            className="flex flex-col gap-0.5 border-l-2 border-light-primary pl-2 font-body text-body-sm"
                          >
                            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                              <button
                                type="button"
                                onClick={() => onSelectEvidence?.(rec.evidence_id)}
                                className="text-light-primary font-semibold hover:underline cursor-pointer"
                              >
                                {rec.evidence_id}
                              </button>
                              <span className={`px-1 py-0.5 rounded ${badge.className}`}>
                                {badge.label}
                              </span>
                              <span className="text-light-on-surface-variant">
                                {rec.evidence_status} • {rec.attribution} • {rec.verification_status}
                              </span>
                            </div>
                            <span className="font-mono text-[11px] text-light-on-surface-variant break-words">
                              Source: {rec.source_file}
                              {rec.source_location.page_number != null
                                ? ` (p. ${rec.source_location.page_number})`
                                : rec.evidence_type === "FIR_STATEMENT"
                                  ? " (unpaged)"
                                  : ""}
                              {rec.source_location.measurement_id
                                ? ` • ${rec.source_location.measurement_id}`
                                : ""}
                            </span>
                            {rec.source_location.quotation ? (
                              <blockquote className="italic text-light-on-surface text-body-sm">
                                &ldquo;{rec.source_location.quotation}&rdquo;
                              </blockquote>
                            ) : rec.summary ? (
                              <span className="text-light-on-surface-variant">
                                {rec.summary}
                              </span>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  ) : null}

                  {finding.source_references.length > 0 ? (
                    <ul className="flex flex-col gap-1 pl-3 border-l-2 border-light-outline-variant">
                      {finding.source_references.map((ref, idx) => (
                        <li
                          key={idx}
                          className="font-mono text-[11px] text-light-on-surface-variant break-words"
                        >
                          {ref}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}

        {/* Damage Matches */}
        {run.damage_matches.length > 0 ? (
          <div className="flex flex-col gap-1 pt-gutter-xs border-t border-light-outline-variant">
            <span className="font-label text-label-sm text-light-on-surface">
              FIR vs Photo Damage Match
            </span>
            <div className="grid grid-cols-1 gap-1">
              {run.damage_matches.map((dm) => (
                <div
                  key={`${dm.vehicle_label}-${dm.party}`}
                  className={`px-2 py-1 rounded border flex flex-col gap-1 font-mono text-mono-sm ${
                    dm.match === "MISMATCH"
                      ? "bg-light-error-container/35 border-light-error/50"
                      : "bg-light-surface-container-low border-light-outline-variant"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-light-on-surface">
                      {dm.vehicle_label}: FIR={dm.fir_zone ?? "none"} vs Vision=
                      {dm.vision_zone ?? "none"}
                    </span>
                    <span className={dm.match === "MISMATCH" ? "text-light-error font-semibold" : "text-light-on-surface-variant"}>
                      {dm.match}
                    </span>
                  </div>
                  {dm.evidence_ids && dm.evidence_ids.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {dm.evidence_ids.map((eid) => (
                        <button
                          key={eid}
                          type="button"
                          onClick={() => onSelectEvidence?.(eid)}
                          className="px-1 py-0.5 rounded bg-light-surface-container-lowest border border-light-outline-variant text-light-primary text-[10px] hover:border-light-primary cursor-pointer"
                        >
                          {eid}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {/* Cross-Evidence Contradiction Matrix */}
        <div
          aria-label="Evidence contradiction analysis"
          className="flex flex-col gap-1.5 pt-gutter-xs border-t border-light-outline-variant"
        >
          <span className="font-label text-label-sm text-light-on-surface">
            Cross-Evidence Verification Matrix
          </span>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse font-mono text-[11px]">
              <thead>
                <tr className="border-b border-light-outline-variant text-light-on-surface-variant uppercase text-[10px]">
                  <th className="py-1 pr-2">Source</th>
                  <th className="py-1 pr-2">Finding</th>
                  <th className="py-1 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant/60">
                <tr>
                  <td className="py-1.5 pr-2 text-light-on-surface">FIR</td>
                  <td className="py-1.5 pr-2 text-light-on-surface-variant">
                    {run.facts?.statements.length
                      ? `${run.facts.statements.length} statement(s) extracted`
                      : "Pending FIR extraction"}
                  </td>
                  <td className="py-1.5 text-right text-light-primary font-medium">
                    {run.facts?.statements.length ? "Extracted" : "Pending"}
                  </td>
                </tr>
                <tr>
                  <td className="py-1.5 pr-2 text-light-on-surface">Vehicle Image</td>
                  <td className="py-1.5 pr-2 text-light-on-surface-variant">
                    {run.observations.length > 0
                      ? run.observations.map((o) => `${o.vehicle_label}: ${o.damage_zone}`).join("; ")
                      : "No photo observation"}
                  </td>
                  <td className="py-1.5 text-right text-on-warning-container font-medium">
                    {run.observations.length > 0 ? "Observed (Unverified)" : "Skipped"}
                  </td>
                </tr>
                <tr>
                  <td className="py-1.5 pr-2 text-light-on-surface">Measurement</td>
                  <td className="py-1.5 pr-2 text-light-on-surface-variant">
                    {run.physics?.skid_distance_m != null
                      ? `${run.physics.skid_distance_m} m (${run.physics.vehicle_attributed ?? "?"})`
                      : "Missing / Unconfirmed"}
                  </td>
                  <td className="py-1.5 text-right text-light-on-surface-variant">
                    {run.physics?.measurement_metadata?.verification_status ?? "UNAVAILABLE"}
                  </td>
                </tr>
                <tr>
                  <td className="py-1.5 pr-2 text-light-on-surface">Physics Engine</td>
                  <td className="py-1.5 pr-2 text-light-on-surface-variant">
                    {run.findings.some((f) => f.is_conflict)
                      ? "Speed conflict flagged"
                      : run.physics?.speed_range_kmh
                        ? `${run.physics.speed_range_kmh.low}-${run.physics.speed_range_kmh.high} km/h`
                        : run.physics?.reason ?? "NOT_RUN"}
                  </td>
                  <td
                    className={`py-1.5 text-right ${
                      run.findings.some((f) => f.is_conflict) ? "text-light-error font-semibold" : "text-success"
                    }`}
                  >
                    {run.findings.some((f) => f.is_conflict) ? "Contradiction" : "Evaluated"}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </article>

      {/* Review Flags & Gaps */}
      {(run.review_flags.length > 0 || run.gaps.length > 0 || run.drafted_requests.length > 0) ? (
        <article className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md flex flex-col gap-gutter-sm">
          <div className="flex items-center gap-1.5">
            <Flag className="w-4 h-4 text-warning" aria-hidden="true" />
            <h2 className="font-headline text-title-md text-light-on-surface">
              Review Flags &amp; Gaps
            </h2>
          </div>

          {run.review_flags.length > 0 ? (
            <ul className="flex flex-col gap-1">
              {run.review_flags.map((flagText, idx) => (
                <li
                  key={idx}
                  className="p-1.5 rounded bg-warning-container/40 border border-warning/30 font-body text-body-sm text-light-on-surface flex items-start gap-1.5"
                >
                  <FileWarning className="w-3.5 h-3.5 text-warning shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{flagText}</span>
                </li>
              ))}
            </ul>
          ) : null}

          {run.drafted_requests.length > 0 ? (
            <div className="flex flex-col gap-1 pt-gutter-xs border-t border-light-outline-variant">
              <span className="font-label text-label-sm text-light-on-surface">
                Drafted Evidence Requests ({run.drafted_requests.length})
              </span>
              {run.drafted_requests.map((req) => (
                <div
                  key={req.gap_id}
                  className="p-1.5 rounded bg-light-surface-container-low border border-light-outline-variant font-body text-body-sm"
                >
                  <span className="font-mono text-mono-sm text-light-primary block">
                    To: {req.recipient} ({req.gap_id})
                  </span>
                  <span className="text-light-on-surface-variant">{req.text}</span>
                </div>
              ))}
            </div>
          ) : null}
        </article>
      ) : null}

      {/* Risk Breakdown per Party + Adjudication */}
      <article className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md flex flex-col gap-gutter-sm">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Scale className="w-4 h-4 text-light-primary" aria-hidden="true" />
            <h2 className="font-headline text-title-md text-light-on-surface">
              Risk Indicators by Party
            </h2>
          </div>
          <span className="font-mono text-mono-sm text-light-on-surface-variant">
            max 90
          </span>
        </div>

        {reviewEndpointUnavailable ? (
          <div
            role="status"
            className="p-gutter-sm rounded bg-warning-container text-on-warning-container border border-warning/40 flex items-center gap-1.5 font-label text-label-sm"
          >
            <Info className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Reviewer endpoint not available</span>
          </div>
        ) : null}

        {reviewError && !reviewEndpointUnavailable ? (
          <p role="alert" className="font-body text-body-sm text-light-error">
            {reviewError}
          </p>
        ) : null}

        <PartyRiskCard
          run={run}
          party="DRIVER_B"
          defaultExpanded={true}
          isRunning={isRunning}
          isReplayMode={isReplayMode}
          reviewingKey={reviewingKey}
          reviewEndpointUnavailable={reviewEndpointUnavailable}
          onReview={onReview}
          onSelectEvidence={onSelectEvidence}
        />

        <PartyRiskCard
          run={run}
          party="DRIVER_A"
          defaultExpanded={false}
          isRunning={isRunning}
          isReplayMode={isReplayMode}
          reviewingKey={reviewingKey}
          reviewEndpointUnavailable={reviewEndpointUnavailable}
          onReview={onReview}
          onSelectEvidence={onSelectEvidence}
        />

        {/* Append-Only Audit / Review History */}
        <div className="pt-gutter-xs border-t border-light-outline-variant flex flex-col gap-1.5">
          <div className="flex items-center gap-1.5">
            <History className="w-4 h-4 text-light-on-surface-variant" aria-hidden="true" />
            <h3 className="font-label text-label-sm text-light-on-surface">
              Audit &amp; Review History ({reviewHistory.length})
            </h3>
          </div>

          {reviewHistory.length === 0 ? (
            <p className="font-body text-body-sm text-light-on-surface-variant">
              No human review or measurement audit entries yet.
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {reviewHistory.map((entry, idx) => (
                <li
                  key={`${entry.timestamp}-${idx}`}
                  className="p-1.5 rounded bg-light-surface-container-low border border-light-outline-variant font-mono text-[11px] text-light-on-surface"
                >
                  {entry.action === "REVIEW_INDICATOR" ? (
                    <div className="flex flex-col gap-0.5">
                      <span>
                        [{entry.actor}] {entry.party} • {entry.indicator_id}:{" "}
                        {entry.before.status ?? "?"} ({entry.before.score ?? "?"}) →{" "}
                        {entry.after.status ?? "?"} ({entry.after.score ?? "?"})
                      </span>
                      <span className="font-body text-body-sm text-light-on-surface-variant">
                        Reason: {entry.reason}
                      </span>
                    </div>
                  ) : (
                    <span>
                      [{entry.actor}] {entry.action}:{" "}
                      {JSON.stringify(entry.after)}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </article>

      {/* Investigation Reports & Export Actions */}
      <article
        id="investigation-reports-section"
        aria-label="Investigation report actions"
        className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md flex flex-col gap-gutter-sm"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-headline text-title-md text-light-on-surface">
            Investigation Report &amp; Dossier
          </h2>
          <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-success-container text-on-success-container">
            HUMAN REVIEW REQUIRED
          </span>
        </div>

        <p className="font-body text-body-sm text-light-on-surface-variant">
          Distinguishes extracted allegations, UNVERIFIED AI photo observations, physics assumptions,
          and human review logs with SHA-256 &amp; numeric integrity checks.
        </p>

        <div className="flex flex-wrap items-center gap-2">
          {onExportPdf ? (
            <button
              type="button"
              onClick={onExportPdf}
              disabled={isRunning || exporting || isReplayMode}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-light-primary text-light-on-primary font-label text-label-sm hover:bg-light-primary-container disabled:opacity-50 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{exporting ? "Generating..." : "Download PDF"}</span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-light-outline-variant bg-light-surface-container-low text-light-on-surface font-label text-label-sm hover:border-light-primary/50 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Print Report</span>
          </button>

          <button
            type="button"
            disabled
            title="Telegram delivery endpoint is not implemented in the backend API"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-dashed border-light-outline-variant bg-light-surface-container-low/50 text-light-on-surface-variant font-label text-label-sm opacity-60 cursor-not-allowed"
          >
            <Send className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Telegram (Not configured)</span>
          </button>
        </div>
      </article>
    </section>
  );
}
