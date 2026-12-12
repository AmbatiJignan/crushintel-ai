"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import {
  Activity,
  Box,
  CheckCircle2,
  Download,
  ExternalLink,
  Play,
  Plus,
  Radio,
  RefreshCw,
  ShieldAlert,
  WifiOff,
} from "lucide-react";
import { SceneViewer } from "@/components/SceneViewer";
import { AgentTimeline } from "@/components/workbench/AgentTimeline";
import { DecisionPanel } from "@/components/workbench/DecisionPanel";
import { EvidencePanel } from "@/components/workbench/EvidencePanel";
import { StatusChip } from "@/components/workbench/StatusChip";
import { useInvestigationRun } from "@/hooks/useInvestigationRun";
import { reportDownloadUrl } from "@/lib/api";
import { requestWorldScreenshots } from "@/lib/worldBridge";
import type { PlannerMode } from "@/lib/types";

type CenterTab = "timeline" | "scene";

export function WorkbenchClient({
  initialCaseId = "CASE_02",
  initialTab = "timeline",
  initialView = null,
}: {
  initialCaseId?: string;
  initialTab?: "timeline" | "scene";
  initialView?: "evidence" | "reports" | null;
} = {}) {
  const {
    cases,
    selectedCaseId,
    selectCase,
    run,
    loading,
    starting,
    resuming,
    reviewingKey,
    exporting,
    error,
    isOffline,
    isReplayMode,
    toggleReplayMode,
    reviewEndpointUnavailable,
    reviewError,
    resumeError,
    exportResult,
    exportError,
    resumeHighlights,
    plannerMode,
    setPlannerMode,
    reconstruction,
    retryingNarration,
    narrationError,
    triggerStart,
    triggerResume,
    triggerReview,
    triggerExportPdf,
    triggerRetryNarration,
    retry,
  } = useInvestigationRun(initialCaseId);

  const [activeTab, setActiveTab] = useState<CenterTab>(initialTab);
  const [selectedEvidenceId, setSelectedEvidenceId] = useState<string | null>(null);
  const sceneIframeRef = useRef<HTMLIFrameElement | null>(null);
  const latestTraceEntry = run?.trace?.[run.trace.length - 1];

  const selectedCaseInfo = cases.find((c) => c.case_id === selectedCaseId);
  const dataOrigin =
    run?.case_input?.data_origin ?? selectedCaseInfo?.data_origin ?? "SYNTHETIC";
  const isUserSupplied =
    dataOrigin.toUpperCase() === "USER_SUPPLIED" || dataOrigin.toUpperCase() === "USER_UPLOADED";

  const effectiveStatus = run ? run.status : loading ? "LOADING" : "IDLE";
  const isRunning = run?.status === "RUNNING";

  async function handleDownloadReport() {
    const shots =
      activeTab === "scene" && sceneIframeRef.current
        ? await requestWorldScreenshots(sceneIframeRef.current)
        : [];
    const res = await triggerExportPdf(shots);
    if (res) {
      const url = reportDownloadUrl(res.download_url);
      window.open(url, "_blank", "noopener,noreferrer");
    }
  }

  function handleTabKeyDown(e: React.KeyboardEvent<HTMLButtonElement>) {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      setActiveTab((prev) => (prev === "timeline" ? "scene" : "timeline"));
    }
  }

  return (
    <div className="max-w-[1440px] w-full mx-auto px-gutter-lg py-gutter-sm flex-1 flex flex-col gap-gutter-sm lg:h-[calc(100vh-132px)] lg:min-h-[560px] lg:overflow-hidden">
      {/* Top Workbench Bar */}
      <section
        aria-label="Workbench controls"
        className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md py-gutter-sm flex flex-wrap items-center justify-between gap-gutter-sm shrink-0"
      >
        <div className="flex flex-wrap items-center gap-gutter-sm">
          <div className="flex items-center gap-gutter-xs">
            <label
              htmlFor="case-picker"
              className="font-label text-label-sm text-light-on-surface-variant"
            >
              Case
            </label>
            <select
              id="case-picker"
              value={selectedCaseId}
              onChange={(e) => selectCase(e.target.value)}
              className="px-2 py-1 rounded border border-light-outline-variant bg-light-surface font-mono text-mono-sm text-light-on-surface focus-visible:outline focus-visible:outline-2 focus-visible:outline-light-primary"
            >
              {(cases.length > 0
                ? cases
                : [
                    { case_id: "CASE_02", title: "Case 02 — Dry Road", has_run: true },
                    { case_id: "CASE_03", title: "Case 03 — Dry Road", has_run: false },
                  ]
              ).map((c) => (
                <option key={c.case_id} value={c.case_id}>
                  {c.case_id} — {c.title}
                  {c.data_origin === "USER_SUPPLIED" ? " [USER-SUPPLIED]" : ""}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-gutter-xs">
            <label
              htmlFor="planner-mode-picker"
              className="font-label text-label-sm text-light-on-surface-variant"
            >
              Mode
            </label>
            <select
              id="planner-mode-picker"
              aria-label="Planner mode"
              value={plannerMode}
              onChange={(e) => setPlannerMode(e.target.value as PlannerMode)}
              disabled={starting || isRunning || isReplayMode}
              className="px-2 py-1 rounded border border-light-outline-variant bg-light-surface font-mono text-mono-sm text-light-on-surface disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-light-primary"
            >
              <option value="deterministic">DEMO / DETERMINISTIC</option>
              <option value="llm">AUTONOMOUS / LLM</option>
            </select>
          </div>

          <button
            type="button"
            onClick={() => void triggerStart()}
            disabled={starting || isRunning}
            className="inline-flex items-center gap-1.5 px-gutter-md py-1.5 rounded bg-light-primary text-light-on-primary font-label text-label-lg hover:bg-light-primary-container disabled:opacity-50 disabled:cursor-not-allowed transition-colors duration-state-change"
          >
            <Play className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{starting ? "Starting..." : "Run investigation"}</span>
          </button>

          <StatusChip status={effectiveStatus === "LOADING" ? "IDLE" : effectiveStatus} />

          {isUserSupplied ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-warning-container text-on-warning-container border border-warning/30 font-mono text-mono-sm">
              <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
              <span>USER-SUPPLIED</span>
            </span>
          ) : (
            <span className="px-2 py-0.5 rounded bg-light-secondary-container text-light-on-secondary-container font-mono text-mono-sm">
              SYNTHETIC / PUBLIC-SAMPLE DEMO DATA
            </span>
          )}

          <Link
            href="/workbench/new"
            className="inline-flex items-center gap-1 px-gutter-md py-1.5 rounded border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface font-label text-label-sm hover:bg-light-surface-container-low transition-colors duration-state-change"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>New case</span>
          </Link>

          <Link
            href={`/reconstruction?caseId=${encodeURIComponent(selectedCaseId)}`}
            className="inline-flex items-center gap-1 px-gutter-md py-1.5 rounded border border-light-primary/35 bg-light-primary-soft text-light-primary font-label text-label-sm hover:bg-light-primary/15 transition-colors duration-state-change"
          >
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
            <span>3D Reconstruction</span>
          </Link>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-sm">
          <button
            type="button"
            aria-pressed={isReplayMode}
            onClick={() => toggleReplayMode()}
            className={`inline-flex items-center gap-1.5 px-gutter-md py-1.5 rounded border font-label text-label-sm transition-colors duration-state-change ${
              isReplayMode
                ? "bg-warning-container text-on-warning-container border-warning"
                : "bg-light-surface-container-lowest text-light-on-surface border-light-outline-variant hover:bg-light-surface-container-low"
            }`}
          >
            <Radio className="w-3.5 h-3.5" aria-hidden="true" />
            <span>RECORDED REPLAY</span>
          </button>

          <button
            type="button"
            onClick={() => void handleDownloadReport()}
            disabled={!run || isRunning || exporting || isReplayMode}
            className="inline-flex items-center gap-1.5 px-gutter-md py-1.5 rounded border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface font-label text-label-sm hover:bg-light-surface-container-low disabled:opacity-50 disabled:cursor-not-allowed transition-colors duration-state-change"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{exporting ? "Exporting..." : "Download report"}</span>
          </button>
        </div>
      </section>

      {/* Partial / Failed Run Banner */}
      {run && (run.status === "PARTIAL" || run.status === "FAILED") ? (
        <div
          role="status"
          className={`rounded border px-gutter-md py-gutter-xs flex flex-wrap items-center justify-between gap-2 shrink-0 ${
            run.status === "FAILED"
              ? "border-light-error/50 bg-light-error-container text-light-on-error-container"
              : "border-warning/50 bg-warning-container text-on-warning-container"
          }`}
        >
          <div className="flex items-center gap-1.5 font-body text-body-sm">
            <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              <strong>
                {run.status === "FAILED"
                  ? "Investigation FAILED"
                  : "Investigation PARTIAL"}
              </strong>
              {run.error ? `: ${run.error}` : " — review module outcomes and preserved findings."}
            </span>
          </div>
          {run.failed_actions && run.failed_actions.length > 0 ? (
            <span className="font-mono text-mono-sm">
              Failed: {run.failed_actions.join(", ")}
            </span>
          ) : null}
        </div>
      ) : null}

      {/* Recorded Replay Banner */}
      {isReplayMode ? (
        <div
          role="status"
          className="rounded border border-warning/50 bg-warning-container px-gutter-md py-gutter-xs flex flex-wrap items-center justify-between gap-2 text-on-warning-container shrink-0"
        >
          <span className="font-mono text-mono-sm font-semibold">
            RECORDED REPLAY - not a live run
          </span>
          <button
            type="button"
            onClick={() => toggleReplayMode(false)}
            className="font-label text-label-sm underline"
          >
            Exit Recorded Replay
          </button>
        </div>
      ) : null}

      {/* Export Verification Banner */}
      {exportResult ? (
        <div
          role="status"
          className="rounded border border-success/40 bg-success-container px-gutter-md py-gutter-xs flex flex-wrap items-center justify-between gap-2 text-on-success-container shrink-0"
        >
          <div className="flex items-center gap-1.5 font-mono text-mono-sm">
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              PDF exported ({exportResult.report_id}) • numbers_verified:{" "}
              {String(exportResult.numbers_verified)} • SHA-256:{" "}
              {exportResult.sha256.slice(0, 16)}…
            </span>
          </div>
          <a
            href={reportDownloadUrl(exportResult.download_url)}
            target="_blank"
            rel="noopener noreferrer"
            className="font-label text-label-sm underline"
          >
            Open PDF
          </a>
        </div>
      ) : null}

      {exportError ? (
        <div
          role="alert"
          className="rounded border border-light-error/40 bg-light-error-container px-gutter-md py-gutter-xs text-light-on-error-container font-body text-body-sm shrink-0"
        >
          {exportError}
        </div>
      ) : null}

      {/* Error / Offline Banner */}
      {error ? (
        <div
          role="alert"
          className="rounded border border-light-error/40 bg-light-error-container px-gutter-md py-gutter-sm flex flex-wrap items-center justify-between gap-2 text-light-on-error-container shrink-0"
        >
          <div className="flex items-center gap-2 font-body text-body-md">
            <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              {isOffline
                ? "Backend offline. You can retry connecting or switch to a client-side Recorded Replay."
                : error}
            </span>
          </div>
          <div className="flex items-center gap-gutter-sm">
            <button
              type="button"
              onClick={() => void retry()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-light-surface-container-lowest text-light-on-surface border border-light-outline-variant font-label text-label-sm hover:bg-light-surface-container-low"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Retry</span>
            </button>
            {isOffline && !isReplayMode ? (
              <button
                type="button"
                onClick={() => toggleReplayMode(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-light-primary text-light-on-primary font-label text-label-sm hover:bg-light-primary-container"
              >
                <Radio className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Use Recorded Replay</span>
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Case Investigation Forensic Header Strip */}
      <div className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest shadow-card-subtle px-gutter-md py-2 flex flex-wrap items-center justify-between gap-2 shrink-0 font-mono text-[11px]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-light-primary font-semibold">CASE: {selectedCaseId}</span>
          <span className="text-light-on-surface-variant">
            Vehicle: {run?.case_input?.measurements?.skid_owner ?? "A & B"}
          </span>
          <span className="text-light-on-surface-variant">
            Stage: <strong className="text-light-secondary">{latestTraceEntry?.action ?? "idle"}</strong>
          </span>
          {initialView ? (
            <span className="px-1.5 py-0.5 rounded bg-light-primary-soft text-light-primary uppercase text-[10px]">
              Focus: {initialView}
            </span>
          ) : null}
        </div>
        <div className="text-light-on-surface-muted">
          Last update: {latestTraceEntry?.timestamp ?? "Not yet run"}
        </div>
      </div>

      {/* 3-Column Workbench Frame */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-gutter-md lg:overflow-hidden">
        {/* Left: Evidence */}
        <div
          className={`lg:col-span-3 lg:h-full lg:overflow-y-auto pr-0.5 ${
            initialView === "evidence" ? "ring-1 ring-light-primary/50 rounded-md" : ""
          }`}
        >
          <EvidencePanel
            caseId={selectedCaseId}
            run={run}
            loading={loading}
            selectedEvidenceId={selectedEvidenceId}
            onSelectEvidence={setSelectedEvidenceId}
          />
        </div>

        {/* Center: Agent Timeline / 3D Scene */}
        <section
          aria-label="Investigation timeline and 3D scene"
          className="lg:col-span-5 lg:h-full flex flex-col min-h-0 rounded-md border border-light-outline-variant bg-light-surface-container-lowest overflow-hidden"
        >
          <div
            role="tablist"
            aria-label="Center workspace view"
            className="flex items-center border-b border-light-outline-variant bg-light-surface-container-low px-gutter-sm pt-gutter-xs gap-gutter-xs shrink-0"
          >
            <button
              type="button"
              role="tab"
              id="tab-timeline"
              aria-selected={activeTab === "timeline"}
              aria-controls="panel-timeline"
              onKeyDown={handleTabKeyDown}
              onClick={() => setActiveTab("timeline")}
              className={`inline-flex items-center gap-1.5 px-gutter-md py-gutter-sm border-b-2 font-label text-label-lg transition-colors duration-state-change ${
                activeTab === "timeline"
                  ? "border-light-primary text-light-primary bg-light-surface-container-lowest rounded-t"
                  : "border-transparent text-light-on-surface-variant hover:text-light-on-surface"
              }`}
            >
              <Activity className="w-4 h-4" aria-hidden="true" />
              <span>Agent timeline</span>
            </button>

            <button
              type="button"
              role="tab"
              id="tab-scene"
              aria-selected={activeTab === "scene"}
              aria-controls="panel-scene"
              onKeyDown={handleTabKeyDown}
              onClick={() => setActiveTab("scene")}
              className={`inline-flex items-center gap-1.5 px-gutter-md py-gutter-sm border-b-2 font-label text-label-lg transition-colors duration-state-change ${
                activeTab === "scene"
                  ? "border-light-primary text-light-primary bg-light-surface-container-lowest rounded-t"
                  : "border-transparent text-light-on-surface-variant hover:text-light-on-surface"
              }`}
            >
              <Box className="w-4 h-4" aria-hidden="true" />
              <span>3D scene</span>
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto p-gutter-md">
            {activeTab === "timeline" ? (
              <div role="tabpanel" id="panel-timeline" aria-labelledby="tab-timeline">
                <AgentTimeline
                  trace={run?.trace ?? []}
                  status={effectiveStatus}
                  loading={loading}
                  addedStepsFrom={resumeHighlights?.addedStepsFrom}
                  actionOutcomes={run?.action_outcomes}
                  completedActions={run?.completed_actions}
                  skippedActions={run?.skipped_actions}
                  failedActions={run?.failed_actions}
                  criticIssues={run?.critic_issues}
                  runError={run?.error}
                  plannerMode={run?.planner_mode}
                  modeLabel={run?.mode_label}
                />
              </div>
            ) : (
              <div
                role="tabpanel"
                id="panel-scene"
                aria-labelledby="tab-scene"
                className="h-full"
              >
                <SceneViewer
                  caseId={selectedCaseId}
                  run={run}
                  reconstruction={reconstruction}
                  reconstructing={starting || isRunning}
                  onReconstruct={() => void triggerStart()}
                  iframeRef={sceneIframeRef}
                />
              </div>
            )}
          </div>
        </section>

        {/* Right: Route, Findings, Review & Risk */}
        <div className="lg:col-span-4 lg:h-full lg:overflow-y-auto pr-0.5">
          <DecisionPanel
            run={run}
            loading={loading}
            isReplayMode={isReplayMode}
            resuming={resuming}
            reviewingKey={reviewingKey}
            reviewEndpointUnavailable={reviewEndpointUnavailable}
            reviewError={reviewError}
            resumeError={resumeError}
            resumeHighlights={resumeHighlights}
            selectedEvidenceId={selectedEvidenceId}
            onSelectEvidence={setSelectedEvidenceId}
            onResume={triggerResume}
            onReview={triggerReview}
            onExportPdf={() => void handleDownloadReport()}
            exporting={exporting}
            retryingNarration={retryingNarration}
            narrationError={narrationError}
            onRetryNarration={() => void triggerRetryNarration()}
          />
        </div>
      </div>
    </div>
  );
}
