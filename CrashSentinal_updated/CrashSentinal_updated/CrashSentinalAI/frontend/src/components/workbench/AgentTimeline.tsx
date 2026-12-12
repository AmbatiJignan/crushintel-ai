"use client";

import { useState } from "react";
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  Cpu,
  RotateCw,
  SkipForward,
  Sparkles,
  XCircle,
} from "lucide-react";
import { sortTraceEntries } from "@/lib/replay";
import type { ActionOutcome, PlannerMode, SelectionSource, TraceEntry } from "@/lib/types";
import { AgentWorkflowGraph } from "./AgentWorkflowGraph";
import { StatusChip } from "./StatusChip";

interface AgentTimelineProps {
  trace: TraceEntry[];
  status: string;
  loading: boolean;
  addedStepsFrom?: number | null;
  actionOutcomes?: Record<string, ActionOutcome>;
  completedActions?: string[];
  skippedActions?: string[];
  failedActions?: string[];
  criticIssues?: string[];
  runError?: string | null;
  plannerMode?: PlannerMode;
  modeLabel?: string;
}

const SELECTION_SOURCE_LABELS: Record<SelectionSource, { label: string; badgeClass: string }> = {
  DETERMINISTIC_SEQUENCE: {
    label: "Deterministic sequence",
    badgeClass: "bg-light-surface-container-high text-light-on-surface border-light-outline-variant",
  },
  LLM_STRUCTURED_OUTPUT: {
    label: "LLM structured output",
    badgeClass: "bg-light-secondary-container text-light-on-secondary-container border-light-primary/30",
  },
  LLM_REPLAN_PREREQUISITE: {
    label: "Re-planned prerequisite",
    badgeClass: "bg-warning-container text-on-warning-container border-warning/40",
  },
  DETERMINISTIC_FALLBACK: {
    label: "Deterministic fallback",
    badgeClass: "bg-warning-container/70 text-on-warning-container border-warning/30",
  },
};

function getEffectiveEntryStatus(entry: TraceEntry): string {
  return (entry.outcome ?? entry.status).toUpperCase();
}

function getRowAccent(entry: TraceEntry, isNewAfterResume: boolean): string {
  if (isNewAfterResume) {
    return "border-light-primary bg-light-secondary-container/40";
  }
  const upper = entry.status.toUpperCase();
  const outcome = getEffectiveEntryStatus(entry);
  if (outcome === "FAILED" || upper === "FAILED") {
    return "border-light-error/60 bg-light-error-container/30";
  }
  if (outcome === "RETRYING" || upper === "RETRYING") {
    return "border-warning/60 bg-warning-container/30";
  }
  if (outcome === "SKIPPED" || upper === "SKIPPED") {
    return "border-light-outline-variant border-dashed bg-light-surface-container-low opacity-90";
  }
  if (upper === "NOT_RUN") {
    return "border-warning/50 border-dashed bg-warning-container/30";
  }
  if (upper === "UNKNOWN") {
    return "border-light-tertiary/50 border-dotted bg-light-tertiary-container/30";
  }
  return "border-success/35 bg-light-surface-container-lowest";
}

function deriveModuleGroups(options: {
  ordered: TraceEntry[];
  actionOutcomes?: Record<string, ActionOutcome>;
  completedActions?: string[];
  skippedActions?: string[];
  failedActions?: string[];
}): Record<ActionOutcome, string[]> {
  const groups: Record<ActionOutcome, string[]> = {
    COMPLETED: [],
    SKIPPED: [],
    FAILED: [],
    RETRYING: [],
  };

  const outcomes: Record<string, ActionOutcome> = {};
  if (options.actionOutcomes && Object.keys(options.actionOutcomes).length > 0) {
    for (const [act, outcome] of Object.entries(options.actionOutcomes)) {
      outcomes[act] = outcome;
    }
  } else if (
    (options.skippedActions && options.skippedActions.length > 0) ||
    (options.failedActions && options.failedActions.length > 0)
  ) {
    for (const act of options.completedActions ?? []) outcomes[act] = "COMPLETED";
    for (const act of options.skippedActions ?? []) outcomes[act] = "SKIPPED";
    for (const act of options.failedActions ?? []) outcomes[act] = "FAILED";
  } else {
    for (const entry of options.ordered) {
      if (!entry.action) continue;
      const upper = entry.status.toUpperCase();
      if (entry.outcome) {
        outcomes[entry.action] = entry.outcome;
      } else if (upper === "FAILED") {
        outcomes[entry.action] = "FAILED";
      } else if (upper === "RETRYING") {
        outcomes[entry.action] = "RETRYING";
      } else if (upper === "SKIPPED" || upper === "NOT_RUN" || upper === "UNKNOWN") {
        outcomes[entry.action] = "SKIPPED";
      } else {
        outcomes[entry.action] = "COMPLETED";
      }
    }
  }

  for (const [act, outcome] of Object.entries(outcomes)) {
    groups[outcome].push(act);
  }
  return groups;
}

function formatTime(timestamp: string): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return timestamp;
  return date.toISOString().slice(11, 19) + "Z";
}

export function AgentTimeline({
  trace,
  status,
  loading,
  addedStepsFrom,
  actionOutcomes,
  completedActions,
  skippedActions,
  failedActions,
  criticIssues,
  runError,
  plannerMode,
  modeLabel,
}: AgentTimelineProps) {
  const ordered = sortTraceEntries(trace);
  const [selectedStep, setSelectedStep] = useState<number | null>(null);
  const resolvedMode: PlannerMode =
    plannerMode ??
    ordered.find((e) => e.execution_mode)?.execution_mode ??
    "deterministic";
  const resolvedModeLabel =
    modeLabel ??
    ordered.find((e) => e.mode_label)?.mode_label ??
    (resolvedMode === "llm"
      ? "AUTONOMOUS / LLM PLANNER MODE"
      : "DEMO / DETERMINISTIC MODE");
  const isLlmMode = resolvedMode === "llm";
  const moduleGroups = deriveModuleGroups({
    ordered,
    actionOutcomes,
    completedActions,
    skippedActions,
    failedActions,
  });
  const hasAnyModules =
    moduleGroups.COMPLETED.length +
      moduleGroups.SKIPPED.length +
      moduleGroups.FAILED.length +
      moduleGroups.RETRYING.length >
    0;

  if (loading && ordered.length === 0) {
    return (
      <div className="flex flex-col gap-gutter-sm" aria-label="Loading agent timeline">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="h-16 rounded border border-light-outline-variant bg-light-surface-container-low animate-pulse"
          />
        ))}
      </div>
    );
  }

  if (ordered.length === 0) {
    return (
      <div className="rounded-md border border-dashed border-light-outline-variant bg-light-surface-container-low p-gutter-xl text-center flex flex-col items-center gap-gutter-sm">
        <Activity className="w-6 h-6 text-light-on-surface-variant" aria-hidden="true" />
        <p className="font-body text-body-md text-light-on-surface">
          No execution trace recorded yet.
        </p>
        <p className="font-body text-body-sm text-light-on-surface-variant">
          Click &ldquo;Run investigation&rdquo; to launch the autonomous investigator or enable
          Recorded Replay.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-gutter-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 text-light-on-surface-variant">
        <span className="font-mono text-mono-sm">
          {ordered.length} step{ordered.length === 1 ? "" : "s"} recorded • Status: {status}
        </span>
      </div>

      <AgentWorkflowGraph
        trace={ordered}
        status={status}
        selectedStep={selectedStep}
        onSelectStep={setSelectedStep}
        actionOutcomes={actionOutcomes}
      />

      {/* Explicit Execution Mode Banner */}
      <div
        aria-label="Execution mode"
        className={`rounded border px-gutter-sm py-gutter-xs flex flex-col gap-0.5 ${
          isLlmMode
            ? "border-light-primary/40 bg-light-secondary-container/40 text-light-on-surface"
            : "border-light-outline-variant bg-light-surface-container-low text-light-on-surface"
        }`}
      >
        <div className="flex items-center gap-1.5 font-mono text-mono-sm font-semibold">
          {isLlmMode ? (
            <Bot className="w-3.5 h-3.5 text-light-primary shrink-0" aria-hidden="true" />
          ) : (
            <Cpu className="w-3.5 h-3.5 text-light-on-surface-variant shrink-0" aria-hidden="true" />
          )}
          <span>{resolvedModeLabel}</span>
        </div>
        <p className="font-body text-[11px] text-light-on-surface-variant">
          {isLlmMode
            ? "Gemini structured output selects actions, validated against dependency rules, executed, observed, and re-planned per state."
            : "Uses the predefined deterministic sequence. Actions are not dynamically selected by an LLM."}
        </p>
      </div>

      {hasAnyModules ? (
        <div
          aria-label="Module execution outcome summary"
          className="rounded border border-light-outline-variant bg-light-surface-container-low p-gutter-xs flex flex-wrap items-center gap-1.5"
        >
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-success-container text-on-success-container font-mono text-[11px]">
            <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
            <span>{moduleGroups.COMPLETED.length} completed</span>
          </span>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-light-surface-container-high text-light-on-surface-variant border border-dashed border-light-outline-variant font-mono text-[11px]">
            <SkipForward className="w-3 h-3" aria-hidden="true" />
            <span>{moduleGroups.SKIPPED.length} skipped</span>
          </span>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-light-error-container text-light-on-error-container font-mono text-[11px]">
            <XCircle className="w-3 h-3" aria-hidden="true" />
            <span>{moduleGroups.FAILED.length} failed</span>
          </span>
          {moduleGroups.RETRYING.length > 0 ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-warning-container text-on-warning-container font-mono text-[11px]">
              <RotateCw className="w-3 h-3" aria-hidden="true" />
              <span>{moduleGroups.RETRYING.length} retrying</span>
            </span>
          ) : null}
        </div>
      ) : null}

      {(runError || (criticIssues && criticIssues.length > 0)) ? (
        <div
          role="status"
          className={`rounded border p-gutter-sm flex flex-col gap-1 font-body text-body-sm ${
            status === "FAILED"
              ? "border-light-error/50 bg-light-error-container/40 text-light-on-error-container"
              : "border-warning/50 bg-warning-container/40 text-on-warning-container"
          }`}
        >
          <div className="flex items-center gap-1.5 font-label text-label-sm">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>
              {status === "FAILED"
                ? "Investigation failed critical checks"
                : "Investigation partially completed"}
            </span>
          </div>
          {runError ? <p>{runError}</p> : null}
          {criticIssues && criticIssues.length > 0 ? (
            <ul className="list-disc pl-4 font-mono text-[11px]">
              {criticIssues.map((issue, idx) => (
                <li key={idx}>{issue}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <ol
        aria-label="Autonomous agent execution timeline"
        aria-live="polite"
        className="flex flex-col gap-gutter-sm"
      >
        {ordered.map((entry, idx) => {
          const isNewAfterResume =
            typeof addedStepsFrom === "number" && idx >= addedStepsFrom;
          const displayBadge =
            entry.outcome && entry.outcome !== entry.status.toUpperCase()
              ? `${entry.status} (${entry.outcome})`
              : entry.status;
          const sourceMeta = entry.selection_source
            ? SELECTION_SOURCE_LABELS[entry.selection_source]
            : null;
          const explanation = entry.planner_explanation ?? entry.planner_note;
          const hasValidationInfo = entry.validation_passed !== undefined && entry.validation_passed !== null;
          const showRejected = entry.validation_passed === false && entry.rejected_action;

          return (
            <li
              key={`${entry.step}-${entry.action}-${entry.timestamp}`}
              data-outcome={getEffectiveEntryStatus(entry)}
              onClick={() => setSelectedStep(entry.step)}
              className={`animate-trace-enter rounded border p-gutter-sm flex flex-col gap-1 transition-colors duration-state-change ease-state-change cursor-pointer ${getRowAccent(
                entry,
                isNewAfterResume,
              )}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-gutter-xs">
                <div className="flex items-center gap-gutter-sm min-w-0 flex-wrap">
                  <span className="inline-flex items-center justify-center px-1.5 py-0.5 rounded bg-light-surface-container font-mono text-mono-sm text-light-on-surface tabular-nums">
                    #{entry.step}
                  </span>
                  <span className="font-mono text-mono-md font-semibold text-light-on-surface truncate">
                    {entry.action}
                  </span>
                  {sourceMeta ? (
                    <span
                      className={`px-1.5 py-0.5 rounded border font-mono text-[10px] ${sourceMeta.badgeClass}`}
                    >
                      {sourceMeta.label}
                    </span>
                  ) : null}
                  {entry.attempt && entry.attempt > 1 ? (
                    <span className="px-1.5 py-0.5 rounded bg-warning-container text-on-warning-container font-mono text-[10px]">
                      attempt {entry.attempt}
                    </span>
                  ) : null}
                  {isNewAfterResume ? (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-light-primary text-light-on-primary font-mono text-[10px]">
                      <Sparkles className="w-2.5 h-2.5" aria-hidden="true" />
                      <span>NEW STEP</span>
                    </span>
                  ) : null}
                </div>

                <div className="flex items-center gap-gutter-xs">
                  <StatusChip status={entry.status} />
                  {entry.outcome && entry.outcome !== entry.status.toUpperCase() ? (
                    <span className="font-mono text-[10px] text-light-on-surface-variant">
                      {displayBadge}
                    </span>
                  ) : null}
                  <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                    {formatTime(entry.timestamp)}
                  </span>
                </div>
              </div>

              {/* Planner selection & validation */}
              {(entry.proposed_action || hasValidationInfo) ? (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[11px] text-light-on-surface-variant">
                  {entry.proposed_action ? (
                    <span>
                      Planner selected:{" "}
                      <strong className="text-light-on-surface">{entry.proposed_action}</strong>
                    </span>
                  ) : null}
                  {hasValidationInfo ? (
                    <span
                      className={
                        entry.validation_passed ? "text-on-success-container" : "text-light-error"
                      }
                    >
                      Validation: {entry.validation_passed ? "PASSED" : "REJECTED"}
                    </span>
                  ) : null}
                </div>
              ) : null}

              {showRejected ? (
                <div className="rounded bg-warning-container/40 border border-warning/40 px-2 py-1 font-mono text-[11px] text-on-warning-container">
                  <div>
                    Rejected: <strong>{entry.rejected_action}</strong>
                    {entry.rejection_reason ? ` (${entry.rejection_reason})` : ""}
                  </div>
                  {entry.replan_reason ? <div>Re-plan: {entry.replan_reason}</div> : null}
                </div>
              ) : null}

              {explanation ? (
                <p className="font-mono text-[11px] text-light-on-surface-variant">
                  Planner: {explanation}
                </p>
              ) : null}

              {/* Tool execution & result */}
              <p className="font-body text-body-sm text-light-on-surface">
                {entry.reason}
              </p>

              {entry.tool_result_summary && entry.tool_result_summary !== entry.reason ? (
                <p className="font-mono text-[11px] text-light-on-surface-variant">
                  Tool result: {entry.tool_result_summary}
                </p>
              ) : null}

              {entry.retry_reason ? (
                <p className="font-mono text-[11px] text-on-warning-container">
                  Retry reason: {entry.retry_reason}
                </p>
              ) : null}

              {entry.tool_error && !entry.retry_reason ? (
                <p className="font-mono text-[11px] text-light-error">
                  Tool error: {entry.tool_error}
                </p>
              ) : null}

              {/* Next action & reason */}
              {entry.next_action ? (
                <p className="font-mono text-[11px] text-light-on-surface-variant">
                  Next: <strong className="text-light-on-surface">{entry.next_action}</strong>
                  {entry.next_action_reason ? ` — ${entry.next_action_reason}` : ""}
                </p>
              ) : null}

              {/* Pre-step state summary */}
              {entry.state_summary ? (
                <details className="mt-0.5 rounded border border-light-outline-variant/70 bg-light-surface-container-low/70 px-2 py-1">
                  <summary className="cursor-pointer font-mono text-[10px] text-light-on-surface-variant select-none">
                    State summary (step #{entry.step})
                  </summary>
                  <pre className="mt-1 font-mono text-[10px] text-light-on-surface-variant whitespace-pre-wrap break-words">
                    {JSON.stringify(entry.state_summary, null, 2)}
                  </pre>
                </details>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
