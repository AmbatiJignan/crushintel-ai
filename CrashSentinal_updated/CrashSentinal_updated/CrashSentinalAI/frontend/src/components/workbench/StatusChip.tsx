import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  HelpCircle,
  Loader2,
  RotateCw,
  SkipForward,
  XCircle,
} from "lucide-react";

export type DisplayStatus =
  | "IDLE"
  | "RUNNING"
  | "COMPLETED"
  | "PARTIAL"
  | "FAILED"
  | "RETRYING"
  | "CALCULATED"
  | "SKIPPED"
  | "NOT_RUN"
  | "UNKNOWN";

const STATUS_STYLES: Record<
  DisplayStatus,
  { bg: string; text: string; border: string; label: string }
> = {
  IDLE: {
    bg: "bg-light-surface-container",
    text: "text-light-on-surface-variant",
    border: "border-light-outline-variant",
    label: "IDLE",
  },
  RUNNING: {
    bg: "bg-light-secondary-container",
    text: "text-light-on-secondary-container",
    border: "border-light-outline-variant",
    label: "RUNNING",
  },
  COMPLETED: {
    bg: "bg-success-container",
    text: "text-on-success-container",
    border: "border-success/30",
    label: "COMPLETED",
  },
  PARTIAL: {
    bg: "bg-warning-container",
    text: "text-on-warning-container",
    border: "border-warning/50",
    label: "PARTIAL",
  },
  CALCULATED: {
    bg: "bg-light-secondary-container",
    text: "text-light-on-secondary-container",
    border: "border-light-primary/30",
    label: "CALCULATED",
  },
  FAILED: {
    bg: "bg-light-error-container",
    text: "text-light-on-error-container",
    border: "border-light-error/30",
    label: "FAILED",
  },
  RETRYING: {
    bg: "bg-warning-container",
    text: "text-on-warning-container",
    border: "border-warning/40",
    label: "RETRYING",
  },
  SKIPPED: {
    bg: "bg-light-surface-container-high",
    text: "text-light-on-surface-variant",
    border: "border-light-outline-variant border-dashed",
    label: "SKIPPED",
  },
  NOT_RUN: {
    bg: "bg-warning-container",
    text: "text-on-warning-container",
    border: "border-warning/40 border-dashed",
    label: "NOT_RUN",
  },
  UNKNOWN: {
    bg: "bg-light-tertiary-container",
    text: "text-light-on-tertiary-container",
    border: "border-light-tertiary/40 border-dotted",
    label: "UNKNOWN",
  },
};

export function StatusChip({ status }: { status: string }) {
  const normalized = (status.toUpperCase() in STATUS_STYLES
    ? status.toUpperCase()
    : "UNKNOWN") as DisplayStatus;
  const style = STATUS_STYLES[normalized];

  function renderIcon() {
    switch (normalized) {
      case "RUNNING":
        return <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />;
      case "RETRYING":
        return <RotateCw className="w-3.5 h-3.5" aria-hidden="true" />;
      case "COMPLETED":
      case "CALCULATED":
        return <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />;
      case "PARTIAL":
      case "NOT_RUN":
        return <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />;
      case "FAILED":
        return <XCircle className="w-3.5 h-3.5" aria-hidden="true" />;
      case "SKIPPED":
        return <SkipForward className="w-3.5 h-3.5" aria-hidden="true" />;
      case "IDLE":
        return <Clock className="w-3.5 h-3.5" aria-hidden="true" />;
      case "UNKNOWN":
      default:
        return <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />;
    }
  }

  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-mono text-mono-sm whitespace-nowrap ${style.bg} ${style.text} ${style.border}`}
    >
      {renderIcon()}
      <span>{status}</span>
    </span>
  );
}
