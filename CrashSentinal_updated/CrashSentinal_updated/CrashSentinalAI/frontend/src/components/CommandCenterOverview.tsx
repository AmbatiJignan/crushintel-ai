"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  FilePlus2,
  FolderSearch,
  Gauge,
  RefreshCw,
  ShieldAlert,
  UserCheck,
  Wifi,
  WifiOff,
} from "lucide-react";
import { getRun, getUnifiedCases, isApiOfflineError, listReportsSafely } from "@/lib/api";
import { getRunRisks, type AgentRun, type DemoCaseInfo, type ReportSummaryItem } from "@/lib/types";

interface LoadedCaseRow {
  info: DemoCaseInfo;
  run: AgentRun | null;
}

interface ActivityEvent {
  id: string;
  caseId: string;
  timestamp: string;
  action: string;
  detail: string;
  status: string;
}

function getHighestRiskScore(run: AgentRun | null): number | null {
  if (!run) return null;
  const risks = getRunRisks(run);
  const scores = Object.values(risks).map((r) => r.score);
  if (scores.length === 0) return null;
  return Math.max(...scores);
}

function getLastTimestamp(run: AgentRun | null): string | null {
  if (!run) return null;
  const timestamps: string[] = [];
  for (const t of run.trace ?? []) {
    if (t.timestamp) timestamps.push(t.timestamp);
  }
  for (const a of run.review_history ?? []) {
    if (a.timestamp) timestamps.push(a.timestamp);
  }
  if (timestamps.length === 0) return null;
  return [...timestamps].sort().at(-1) ?? null;
}

function formatShortTime(iso: string | null): string {
  if (!iso) return "Not recorded";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace("T", " ").slice(0, 19) + " UTC";
}

function StatusBadge({ status }: { status: string }) {
  const upper = status.toUpperCase();
  const styles =
    upper === "COMPLETED"
      ? "bg-success-container text-on-success-container border-success/35"
      : upper === "RUNNING"
        ? "bg-light-primary-soft text-light-primary border-light-primary/30"
        : upper === "PARTIAL"
          ? "bg-warning-container text-on-warning-container border-warning/35"
          : upper === "FAILED"
            ? "bg-light-error-container text-light-on-error-container border-light-error/35"
            : "bg-light-surface-container text-light-on-surface-variant border-light-outline-variant";
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded border font-mono text-[11px] ${styles}`}>
      {upper}
    </span>
  );
}

export function CommandCenterOverview() {
  const [rows, setRows] = useState<LoadedCaseRow[]>([]);
  const [reports, setReports] = useState<ReportSummaryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadCommandCenter = useCallback(async () => {
    setLoading(true);
    setOffline(false);
    setErrorMsg(null);
    try {
      const [caseList, reportList] = await Promise.all([
        getUnifiedCases(),
        listReportsSafely(),
      ]);
      const runs = await Promise.all(
        caseList.map(async (c) => {
          if (!c.has_run) return null;
          try {
            return await getRun(c.case_id);
          } catch {
            return null;
          }
        }),
      );
      setRows(caseList.map((info, idx) => ({ info, run: runs[idx] ?? null })));
      setReports(reportList);
    } catch (err) {
      if (isApiOfflineError(err)) {
        setOffline(true);
        setErrorMsg("Backend API is currently offline. Start FastAPI or open Recorded Replay in the workbench.");
      } else {
        setErrorMsg(err instanceof Error ? err.message : "Failed to load investigation cases.");
      }
      setRows([]);
      setReports([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCommandCenter();
  }, [loadCommandCenter]);

  const metrics = useMemo(() => {
    const total = rows.length;
    const activeOrCompleted = rows.filter(
      (r) => r.run && (r.run.status === "RUNNING" || r.run.status === "COMPLETED" || r.run.status === "PARTIAL"),
    ).length;
    const awaitingEvidence = rows.filter(
      (r) => !r.run || (r.run.gaps && r.run.gaps.length > 0),
    ).length;
    const needsHumanReview = rows.filter(
      (r) => r.run !== null && (r.run.human_review_required || r.run.needs_human_attention),
    ).length;
    const activeRunning = rows.filter((r) => r.run?.status === "RUNNING").length;
    const totalStatements = rows.reduce((acc, r) => acc + (r.run?.facts?.statements.length ?? 0), 0);
    const totalPhotos = rows.reduce((acc, r) => acc + (r.run?.observations.length ?? 0), 0);
    const totalConflicts = rows.reduce(
      (acc, r) => acc + (r.run?.findings.filter((f) => f.is_conflict).length ?? 0),
      0,
    );
    return {
      total,
      activeOrCompleted,
      awaitingEvidence,
      needsHumanReview,
      activeRunning,
      totalStatements,
      totalPhotos,
      totalConflicts,
    };
  }, [rows]);

  const activityEvents = useMemo(() => {
    const events: ActivityEvent[] = [];
    for (const row of rows) {
      if (!row.run) continue;
      for (const entry of row.run.trace ?? []) {
        events.push({
          id: `${row.info.case_id}-step-${entry.step}-${entry.action}`,
          caseId: row.info.case_id,
          timestamp: entry.timestamp,
          action: entry.action,
          detail: entry.tool_result_summary || entry.reason,
          status: entry.outcome ?? entry.status,
        });
      }
      for (const audit of row.run.review_history ?? []) {
        events.push({
          id: `${row.info.case_id}-audit-${audit.timestamp}-${audit.action}`,
          caseId: row.info.case_id,
          timestamp: audit.timestamp,
          action: audit.action,
          detail:
            audit.action === "REVIEW_INDICATOR"
              ? `${audit.actor} marked ${audit.party} ${audit.indicator_id} as ${audit.after.status ?? "updated"}`
              : `${audit.actor} added scene measurement`,
          status: "HUMAN_VERIFIED",
        });
      }
    }
    return events.sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, 10);
  }, [rows]);

  return (
    <section
      aria-label="Accident Investigation Command Center"
      className="max-w-[1600px] w-full mx-auto px-4 lg:px-6 pt-6 flex flex-col gap-6"
    >
      {/* Top Command Banner */}
      <header className="rounded-lg border border-light-outline-variant bg-light-surface-container-lowest shadow-card-subtle p-5 lg:p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <div className="inline-flex items-center gap-2 self-start px-2.5 py-0.5 rounded bg-light-primary-soft border border-light-primary/25 font-mono text-[11px] text-light-primary">
            <Activity className="w-3.5 h-3.5" aria-hidden="true" />
            <span>AUTONOMOUS FORENSIC COMMAND CENTER</span>
          </div>
          <h1 className="font-display text-display-lg-mobile md:text-headline-lg text-light-on-surface tracking-tight">
            Accident Investigation Command Center
          </h1>
          <p className="font-body text-body-md text-light-on-surface-variant max-w-2xl">
            Autonomous evidence analysis and forensic intelligence — cross-checking multilingual FIR statements,
            photo observations, and skid-to-speed physics with mandatory human claim review.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void loadCommandCenter()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded border border-light-outline-variant bg-light-surface-container-low text-light-on-surface font-label text-label-sm hover:border-light-primary/50 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>

          <Link
            href="/workbench"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded border border-light-outline-variant bg-light-surface-container-low text-light-on-surface font-label text-label-lg hover:border-light-primary/50 transition-colors"
          >
            <Bot className="w-4 h-4 text-light-secondary" aria-hidden="true" />
            <span>Open AI Investigator</span>
          </Link>

          <Link
            href="/reconstruction"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded border border-light-primary/35 bg-light-primary-soft text-light-primary font-label text-label-lg hover:bg-light-primary/15 transition-colors"
          >
            <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
            <span>3D Reconstruction</span>
          </Link>

          <Link
            href="/workbench/new"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-light-primary text-light-on-primary font-label text-label-lg hover:bg-light-primary-container transition-colors"
          >
            <FilePlus2 className="w-4 h-4" aria-hidden="true" />
            <span>+ New Investigation</span>
          </Link>
        </div>
      </header>

      {errorMsg ? (
        <div
          role="alert"
          className="rounded-md border border-warning/40 bg-warning-container/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-on-warning-container"
        >
          <div className="flex items-center gap-2 font-body text-body-sm">
            <WifiOff className="w-4 h-4 text-warning shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
          <Link
            href="/workbench?mode=replay"
            className="font-mono text-mono-sm text-light-primary hover:underline"
          >
            Open Recorded Replay →
          </Link>
        </div>
      ) : null}

      {/* Real Backend KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <article className="rounded-lg border border-light-outline-variant bg-light-surface-container-lowest shadow-card-subtle p-4 flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-light-on-surface-variant">
            <span className="font-label text-label-sm">Total Investigation Cases</span>
            <Database className="w-4 h-4 text-light-primary" aria-hidden="true" />
          </div>
          <span className="font-headline text-2xl font-bold text-light-on-surface tabular-nums">
            {loading ? "—" : offline ? "Unavailable" : metrics.total}
          </span>
          <span className="font-mono text-[11px] text-light-on-surface-muted">
            {offline ? "Backend API offline" : `Unified Registry • ${reports.length} PDF report(s)`}
          </span>
        </article>

        <article className="rounded-lg border border-light-outline-variant bg-light-surface-container-lowest shadow-card-subtle p-4 flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-light-on-surface-variant">
            <span className="font-label text-label-sm">Investigations with Runs</span>
            <Bot className="w-4 h-4 text-light-secondary" aria-hidden="true" />
          </div>
          <span className="font-headline text-2xl font-bold text-light-primary tabular-nums">
            {loading ? "—" : offline ? "Unavailable" : metrics.activeOrCompleted}
          </span>
          <span className="font-mono text-[11px] text-light-on-surface-muted">
            {offline ? "Unavailable offline" : `${metrics.activeRunning} currently running`}
          </span>
        </article>

        <article className="rounded-lg border border-light-outline-variant bg-light-surface-container-lowest shadow-card-subtle p-4 flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-light-on-surface-variant">
            <span className="font-label text-label-sm">Cases Awaiting Evidence</span>
            <FolderSearch className="w-4 h-4 text-warning" aria-hidden="true" />
          </div>
          <span className="font-headline text-2xl font-bold text-warning tabular-nums">
            {loading ? "—" : offline ? "Unavailable" : metrics.awaitingEvidence}
          </span>
          <span className="font-mono text-[11px] text-light-on-surface-muted">
            Missing photos, skid measurements, or unrun
          </span>
        </article>

        <article className="rounded-lg border border-light-outline-variant bg-light-surface-container-lowest shadow-card-subtle p-4 flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-light-on-surface-variant">
            <span className="font-label text-label-sm">Requiring Human Review</span>
            <UserCheck className="w-4 h-4 text-success" aria-hidden="true" />
          </div>
          <span className="font-headline text-2xl font-bold text-success tabular-nums">
            {loading ? "—" : offline ? "Unavailable" : metrics.needsHumanReview}
          </span>
          <span className="font-mono text-[11px] text-light-on-surface-muted">
            AI never finalizes a claim decision
          </span>
        </article>
      </div>

      {/* Main Grid: Recent Investigations Table + Activity Timeline + Intelligence Panel */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Recent Investigations Table (7 cols) */}
        <article
          id="recent-cases"
          className="xl:col-span-7 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest shadow-card-subtle p-4 flex flex-col gap-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-headline text-title-md text-light-on-surface">
                Recent Investigations
              </h2>
              <p className="font-body text-body-sm text-light-on-surface-variant">
                Inspect saved and user-supplied cases backed by live FastAPI storage.
              </p>
            </div>
            <Link
              href="/workbench/new"
              className="font-mono text-mono-sm text-light-primary hover:underline shrink-0"
            >
              + Create Case
            </Link>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-light-divider font-mono text-[10px] uppercase tracking-wider text-light-on-surface">
                  <th className="py-2 pr-3">Case ID</th>
                  <th className="py-2 pr-3">Vehicle / Origin</th>
                  <th className="py-2 pr-3">Road</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Peak Risk</th>
                  <th className="py-2 pr-3">Last Updated</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-divider font-body text-body-sm">
                {loading ? (
                  <tr>
                    <td colSpan={7} className="py-6 text-center text-light-on-surface-variant font-mono text-mono-sm">
                      Loading investigation registry...
                    </td>
                  </tr>
                ) : rows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-6 text-center text-light-on-surface-variant font-mono text-mono-sm">
                      {offline ? "Unavailable offline." : "No investigation cases found."}
                    </td>
                  </tr>
                ) : (
                  rows.map(({ info, run }) => {
                    const maxRisk = getHighestRiskScore(run);
                    const road = run?.case_input?.road_condition ?? "unstated";
                    const vehicleOwner = run?.case_input?.measurements?.skid_owner ?? "A & B";
                    const lastTs = getLastTimestamp(run);
                    return (
                      <tr key={info.case_id} className="hover:bg-light-surface-container-low transition-colors">
                        <td className="py-2.5 pr-3">
                          <div className="font-mono text-mono-sm font-semibold text-light-primary">
                            {info.case_id}
                          </div>
                          <div className="text-[11px] text-light-on-surface-variant truncate max-w-[160px]">
                            {info.title}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-[11px] text-light-on-surface">
                          <div>{vehicleOwner}</div>
                          <div className="text-[10px] text-light-on-surface-muted">
                            {info.data_origin ?? "SYNTHETIC"}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-[11px] text-light-on-surface-variant uppercase">
                          {road}
                        </td>
                        <td className="py-2.5 pr-3">
                          <StatusBadge status={run?.status ?? (info.has_run ? "SAVED" : "IDLE")} />
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-mono-sm tabular-nums">
                          {maxRisk !== null ? (
                            <span className={maxRisk >= 60 ? "text-light-error font-semibold" : "text-light-on-surface"}>
                              {maxRisk}/90
                            </span>
                          ) : (
                            <span className="text-light-on-surface-muted">N/A</span>
                          )}
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-[10px] text-light-on-surface-muted whitespace-nowrap">
                          {formatShortTime(lastTs)}
                        </td>
                        <td className="py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <Link
                              href={`/reconstruction?caseId=${encodeURIComponent(info.case_id)}`}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface font-mono text-[11px] hover:border-light-primary/50 transition-colors"
                            >
                              <span>3D Scene</span>
                            </Link>
                            <Link
                              href={`/workbench?caseId=${encodeURIComponent(info.case_id)}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-light-primary/30 bg-light-primary-soft text-light-primary font-mono text-[11px] hover:bg-light-primary/15 transition-colors"
                            >
                              <span>View Investigation</span>
                              <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                            </Link>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </article>

        {/* Activity Timeline + Investigation Intelligence Panel (5 cols) */}
        <div className="xl:col-span-5 flex flex-col gap-4">
          {/* Investigation Intelligence Panel */}
          <article className="rounded-lg border border-light-outline-variant bg-light-surface-container-lowest shadow-card-subtle p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Gauge className="w-4 h-4 text-light-primary" aria-hidden="true" />
                <h2 className="font-headline text-title-md text-light-on-surface">
                  Investigation Intelligence Status
                </h2>
              </div>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono text-[10px] ${
                  offline
                    ? "bg-light-error-container text-light-on-error-container"
                    : "bg-success-container text-on-success-container"
                }`}
              >
                {offline ? <WifiOff className="w-2.5 h-2.5" /> : <Wifi className="w-2.5 h-2.5" />}
                <span>{offline ? "OFFLINE" : "CONNECTED"}</span>
              </span>
            </div>

            <dl className="grid grid-cols-2 gap-2 font-body text-body-sm">
              <div className="p-2.5 rounded bg-light-surface-container-low border border-light-outline-variant">
                <dt className="text-[11px] text-light-on-surface-variant">Active Agent Tasks</dt>
                <dd className="font-mono text-mono-sm text-light-on-surface mt-0.5">
                  {offline ? "Unavailable" : `${metrics.activeRunning} running / ${metrics.activeOrCompleted} runs`}
                </dd>
              </div>
              <div className="p-2.5 rounded bg-light-surface-container-low border border-light-outline-variant">
                <dt className="text-[11px] text-light-on-surface-variant">Evidence Processed</dt>
                <dd className="font-mono text-mono-sm text-light-on-surface mt-0.5">
                  {offline ? "Unavailable" : `${metrics.totalStatements} FIR stmts • ${metrics.totalPhotos} photos`}
                </dd>
              </div>
              <div className="p-2.5 rounded bg-light-surface-container-low border border-light-outline-variant">
                <dt className="text-[11px] text-light-on-surface-variant">Detected Speed Conflicts</dt>
                <dd className="font-mono text-mono-sm text-light-error mt-0.5">
                  {offline ? "Unavailable" : `${metrics.totalConflicts} verified finding(s)`}
                </dd>
              </div>
              <div className="p-2.5 rounded bg-light-surface-container-low border border-light-outline-variant">
                <dt className="text-[11px] text-light-on-surface-variant">Orchestration Engine</dt>
                <dd className="font-mono text-mono-sm text-light-secondary mt-0.5 flex items-center gap-1">
                  <Cpu className="w-3 h-3" aria-hidden="true" />
                  <span>LangGraph + Critic</span>
                </dd>
              </div>
            </dl>
          </article>

          {/* Investigation Activity Timeline */}
          <article className="rounded-lg border border-light-outline-variant bg-light-surface-container-lowest shadow-card-subtle p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-light-secondary" aria-hidden="true" />
                <h2 className="font-headline text-title-md text-light-on-surface">
                  Recent Agent &amp; Audit Activity
                </h2>
              </div>
              <span className="font-mono text-[10px] text-light-on-surface-muted">
                Actual backend events
              </span>
            </div>

            {activityEvents.length === 0 ? (
              <p className="font-body text-body-sm text-light-on-surface-variant py-4 text-center border border-dashed border-light-outline-variant rounded">
                {offline
                  ? "Activity timeline unavailable offline."
                  : "No recorded investigation events yet."}
              </p>
            ) : (
              <ol className="flex flex-col gap-1.5 max-h-64 overflow-y-auto pr-1">
                {activityEvents.map((ev) => (
                  <li
                    key={ev.id}
                    className="p-2 rounded bg-light-surface-container-low border border-light-outline-variant flex items-start justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-mono text-[11px]">
                        <span className="text-light-primary font-semibold">{ev.caseId}</span>
                        <span className="text-light-on-surface">• {ev.action}</span>
                      </div>
                      <p className="font-body text-[11px] text-light-on-surface-variant truncate max-w-[320px]">
                        {ev.detail}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-0.5 shrink-0 font-mono text-[10px]">
                      <span
                        className={
                          ev.status === "FAILED"
                            ? "text-light-error"
                            : ev.status === "HUMAN_VERIFIED" || ev.status === "COMPLETED"
                              ? "text-success"
                              : "text-warning"
                        }
                      >
                        {ev.status === "FAILED" ? (
                          <span className="inline-flex items-center gap-0.5">
                            <ShieldAlert className="w-2.5 h-2.5" /> {ev.status}
                          </span>
                        ) : ev.status === "COMPLETED" || ev.status === "HUMAN_VERIFIED" ? (
                          <span className="inline-flex items-center gap-0.5">
                            <CheckCircle2 className="w-2.5 h-2.5" /> {ev.status}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-0.5">
                            <AlertTriangle className="w-2.5 h-2.5" /> {ev.status}
                          </span>
                        )}
                      </span>
                      <span className="text-light-on-surface-variant/80">
                        {formatShortTime(ev.timestamp).slice(11, 19)}
                      </span>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </article>
        </div>
      </div>
    </section>
  );
}
