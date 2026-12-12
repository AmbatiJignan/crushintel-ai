"use client";

import {
  AlertTriangle,
  ArrowRight,
  Bot,
  CheckCircle2,
  Cpu,
  Eye,
  GitBranch,
  HelpCircle,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Wrench,
  XCircle,
} from "lucide-react";
import type { ActionOutcome, TraceEntry } from "@/lib/types";

interface AgentWorkflowGraphProps {
  trace: TraceEntry[];
  status: string;
  selectedStep: number | null;
  onSelectStep: (step: number) => void;
  actionOutcomes?: Record<string, ActionOutcome>;
}

type NodeStatus = "pending" | "running" | "completed" | "failed" | "retrying" | "review";

interface WorkflowNode {
  id: string;
  label: string;
  status: NodeStatus;
  icon: React.ComponentType<{ className?: string }>;
}

function nodeBadgeStyle(status: NodeStatus): string {
  switch (status) {
    case "completed":
      return "border-success/40 bg-success-container text-on-success-container";
    case "running":
      return "border-light-primary bg-light-primary-soft text-light-primary font-semibold";
    case "failed":
      return "border-light-error/45 bg-light-error-container text-light-on-error-container";
    case "retrying":
      return "border-warning/45 bg-warning-container text-on-warning-container";
    case "review":
      return "border-warning/45 bg-warning-container text-on-warning-container";
    default:
      return "border-light-outline-variant bg-light-surface-container-low text-light-on-surface-muted";
  }
}

export function AgentWorkflowGraph({
  trace,
  status,
  selectedStep,
  onSelectStep,
}: AgentWorkflowGraphProps) {
  if (trace.length === 0) return null;

  const activeEntry =
    (selectedStep !== null
      ? trace.find((t) => t.step === selectedStep)
      : undefined) ?? trace[trace.length - 1];

  const hasReplan = trace.some(
    (t) =>
      t.selection_source === "LLM_REPLAN_PREREQUISITE" ||
      Boolean(t.replan_reason) ||
      Boolean(t.retry_reason),
  );
  const hasFailed = trace.some((t) => (t.outcome ?? t.status).toUpperCase() === "FAILED");
  const isRunning = status === "RUNNING";
  const isFinished = status === "COMPLETED" || status === "PARTIAL" || status === "FAILED";

  const nodes: WorkflowNode[] = [
    { id: "input", label: "Evidence Input", status: "completed", icon: Sparkles },
    {
      id: "plan",
      label: "Planning",
      status: isRunning ? "running" : "completed",
      icon: Bot,
    },
    {
      id: "select",
      label: "Tool Selection",
      status: activeEntry.validation_passed === false ? "retrying" : "completed",
      icon: Cpu,
    },
    {
      id: "exec",
      label: "Tool Execution",
      status: hasFailed ? "failed" : isRunning ? "running" : "completed",
      icon: Wrench,
    },
    {
      id: "observe",
      label: "Result Observation",
      status: activeEntry.tool_ok === false ? "retrying" : "completed",
      icon: Eye,
    },
    {
      id: "critic",
      label: "Decision Evaluation",
      status: status === "FAILED" ? "failed" : status === "PARTIAL" ? "review" : isFinished ? "completed" : "pending",
      icon: ShieldCheck,
    },
    {
      id: "replan",
      label: "Re-planning",
      status: hasReplan ? "retrying" : "pending",
      icon: RefreshCw,
    },
    {
      id: "findings",
      label: "Final Findings",
      status: isFinished ? "review" : "pending",
      icon: CheckCircle2,
    },
  ];

  const activeNodeUpper = activeEntry.node.toUpperCase();
  const cyclePhases = [
    { key: "PLAN", active: activeNodeUpper.includes("PLAN") || Boolean(activeEntry.proposed_action) },
    { key: "ACT", active: activeNodeUpper.includes("ACT") || Boolean(activeEntry.action) },
    { key: "OBSERVE", active: activeNodeUpper.includes("OBSERVE") || Boolean(activeEntry.tool_result_summary) },
    { key: "RE-PLAN", active: hasReplan },
    { key: "SELF-CHECK", active: activeNodeUpper.includes("CRITIC") || isFinished },
  ];

  const explanationText =
    activeEntry.planner_explanation ??
    activeEntry.planner_note ??
    activeEntry.reason ??
    "Selected next valid investigation step based on case prerequisites.";

  return (
    <div className="flex flex-col gap-3">
      {/* Live 5-Phase LangGraph Execution Cycle */}
      <div
        aria-label="LangGraph execution cycle"
        className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-2.5 flex flex-wrap items-center justify-between gap-2"
      >
        <span className="font-mono text-[10px] uppercase tracking-wider text-light-on-surface-variant flex items-center gap-1">
          <GitBranch className="w-3 h-3 text-light-secondary" aria-hidden="true" />
          <span>Cycle</span>
        </span>
        <div className="flex flex-wrap items-center gap-1">
          {cyclePhases.map((phase, idx) => (
            <span key={phase.key} className="inline-flex items-center gap-1">
              <span
                className={`px-2 py-0.5 rounded font-mono text-[10px] border ${
                  phase.active
                    ? "bg-light-primary-soft border-light-primary/35 text-light-primary font-semibold"
                    : "bg-light-surface-container-low border-light-outline-variant text-light-on-surface-variant"
                }`}
              >
                {idx + 1}. {phase.key}
              </span>
              {idx < cyclePhases.length - 1 ? (
                <ArrowRight className="w-2.5 h-2.5 text-light-on-surface-variant/60" aria-hidden="true" />
              ) : null}
            </span>
          ))}
        </div>
      </div>

      {/* Autonomous Workflow Node Pipeline */}
      <div
        aria-label="Autonomous agent workflow visualization"
        className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-3 flex flex-col gap-2"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[10px] uppercase tracking-wider text-light-primary font-semibold">
            LangGraph Workflow State
          </span>
          {hasReplan ? (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-warning-container text-on-warning-container border border-warning/40 font-mono text-[10px]">
              <RefreshCw className="w-2.5 h-2.5" aria-hidden="true" />
              <span>Re-plan / Retry path triggered</span>
            </span>
          ) : null}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          {nodes.map((node) => {
            const Icon = node.icon;
            return (
              <div
                key={node.id}
                className={`px-2 py-1.5 rounded border flex items-center gap-1.5 font-mono text-[10px] transition-colors ${nodeBadgeStyle(
                  node.status,
                )}`}
              >
                <Icon className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{node.label}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Visual Highlight Panel: WHY DID THE AGENT CHOOSE THIS ACTION? */}
      <section
        aria-label="Why did the agent choose this action"
        className="rounded-md border border-light-secondary/30 bg-light-secondary-container/50 shadow-card-subtle p-3.5 flex flex-col gap-2"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <HelpCircle className="w-4 h-4 text-light-secondary shrink-0" aria-hidden="true" />
            <h3 className="font-headline text-label-lg tracking-wide text-light-on-surface uppercase">
              Why did the agent choose this action?
            </h3>
          </div>
          <div className="flex items-center gap-1.5">
            <label htmlFor="inspect-step-select" className="sr-only">
              Inspect trace step decision
            </label>
            <select
              id="inspect-step-select"
              value={activeEntry.step}
              onChange={(e) => onSelectStep(Number(e.target.value))}
              className="px-2 py-0.5 rounded border border-light-outline-variant bg-light-surface-container-lowest font-mono text-[11px] text-light-primary"
            >
              {trace.map((t) => (
                <option key={t.step} value={t.step}>
                  Step #{t.step}: {t.action}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
          <span className="px-2 py-0.5 rounded bg-light-primary-soft border border-light-primary/30 text-light-primary font-semibold">
            Action: {activeEntry.action}
          </span>
          {activeEntry.execution_mode ? (
            <span className="px-2 py-0.5 rounded bg-light-surface-container border border-light-outline-variant text-light-on-surface">
              {activeEntry.execution_mode === "llm" ? "Mode: Autonomous LLM" : "Mode: Deterministic"}
            </span>
          ) : null}
          {activeEntry.validation_passed === false ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-light-error-container text-light-on-error-container border border-light-error/40">
              <XCircle className="w-3 h-3" aria-hidden="true" />
              <span>Re-planned after rejecting {activeEntry.rejected_action ?? "invalid action"}</span>
            </span>
          ) : null}
        </div>

        <p className="font-body text-body-sm text-light-on-surface leading-relaxed">
          Decision explanation: {explanationText}
        </p>

        {activeEntry.rejection_reason ? (
          <div className="p-2 rounded bg-light-error-container/50 border border-light-error/40 font-mono text-[11px] text-light-on-error-container flex items-start gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
            <span>Rejected invalid proposal: {activeEntry.rejection_reason}</span>
          </div>
        ) : null}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 font-mono text-[11px]">
          <div className="p-2 rounded bg-light-surface-container-lowest/80 border border-light-outline-variant">
            <span className="text-light-on-surface-variant block text-[10px] uppercase">
              Execution Outcome
            </span>
            <span className="text-light-on-surface">
              {activeEntry.tool_status_label ?? activeEntry.outcome ?? activeEntry.status}
              {activeEntry.attempt && activeEntry.attempt > 1 ? ` (attempt ${activeEntry.attempt})` : ""}
            </span>
          </div>
          <div className="p-2 rounded bg-light-surface-container-lowest/80 border border-light-outline-variant">
            <span className="text-light-on-surface-variant block text-[10px] uppercase">
              Transition Path
            </span>
            <span className="text-light-primary">
              {activeEntry.next_action
                ? `Proceed to ${activeEntry.next_action}`
                : "Sequence complete / Critic check"}
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}
