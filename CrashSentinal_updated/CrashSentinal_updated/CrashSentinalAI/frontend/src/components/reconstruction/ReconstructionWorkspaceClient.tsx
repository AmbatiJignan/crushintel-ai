"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  Maximize2,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import {
  ApiError,
  buildWorldEmbedUrl,
  exportPdf,
  fileUrl,
  getApiBase,
  getDbCase,
  getReconstruction,
  getRun,
  getUnifiedCases,
  isApiOfflineError,
  listReportsSafely,
  reportDownloadUrl,
  startRun,
  uploadedEvidenceFileUrl,
} from "@/lib/api";
import {
  isAllowedWorldOrigin,
  requestWorldScreenshots,
  sendToWorldIframe,
  type WorldBridgeStatusEvent,
} from "@/lib/worldBridge";
import type {
  AgentRun,
  DbCaseDetail,
  DemoCaseInfo,
  ExportReportResponse,
  ReconstructionSummaryPayload,
  ReportSummaryItem,
} from "@/lib/types";

function mapRealtimeStatusLabel(
  run: AgentRun | null,
  dbCase: DbCaseDetail | null,
  recon: ReconstructionSummaryPayload | null,
  starting: boolean,
): { code: string; tone: string } {
  if (starting || run?.status === "RUNNING") {
    return {
      code: run?.pipeline_stage === "ANALYZING" ? "ANALYSING_IMAGES" : "GENERATING_SCENE",
      tone: "bg-light-primary-soft text-light-primary border-light-primary/35",
    };
  }
  if (run?.status === "FAILED") {
    return {
      code: "FAILED",
      tone: "bg-light-error-container text-light-on-error-container border-light-error/35",
    };
  }
  if (recon) {
    return {
      code:
        recon.reconstruction_status === "READY"
          ? "RECONSTRUCTION_COMPLETED"
          : recon.reconstruction_status,
      tone: "bg-success-container text-on-success-container border-success/35",
    };
  }
  if ((dbCase?.evidence_files?.length ?? 0) > 0) {
    return {
      code: "EVIDENCE_UPLOADED",
      tone: "bg-warning-container text-on-warning-container border-warning/35",
    };
  }
  return {
    code: dbCase?.pipeline_stage ?? "CASE_CREATED",
    tone: "bg-light-surface-container text-light-on-surface-variant border-light-outline-variant",
  };
}

export function ReconstructionWorkspaceClient({
  initialCaseId = "",
}: {
  initialCaseId?: string;
}) {
  const [cases, setCases] = useState<DemoCaseInfo[]>([]);
  const [selectedCaseId, setSelectedCaseId] = useState<string>(initialCaseId);
  const [dbCase, setDbCase] = useState<DbCaseDetail | null>(null);
  const [run, setRun] = useState<AgentRun | null>(null);
  const [reconstruction, setReconstruction] =
    useState<ReconstructionSummaryPayload | null>(null);
  const [caseReports, setCaseReports] = useState<ReportSummaryItem[]>([]);

  const [loadingCases, setLoadingCases] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [starting, setStarting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportResult, setExportResult] = useState<ExportReportResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [worldReady, setWorldReady] = useState(false);
  const [worldMessage, setWorldMessage] = useState<string | null>(null);
  const [durationS, setDurationS] = useState<8 | 9 | 10>(10);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const viewportWrapRef = useRef<HTMLDivElement | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeCaseRef = useRef<string>(selectedCaseId);
  activeCaseRef.current = selectedCaseId;
  const [iframeBootSrc] = useState<string>(() =>
    buildWorldEmbedUrl({ caseId: initialCaseId || undefined, durationS: 10 }),
  );
  const lastWorldSyncRef = useRef<string | null>(
    initialCaseId ? `${initialCaseId}:10` : null,
  );

  const clearPoll = useCallback(() => {
    if (pollTimerRef.current !== null) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const loadSelectedCaseState = useCallback(
    async (caseId: string) => {
      clearPoll();
      if (!caseId) return;
      setLoadingDetail(true);
      setErrorMsg(null);
      setExportResult(null);

      try {
        const [dbDetail, reports, runData] = await Promise.all([
          getDbCase(caseId).catch(() => null),
          listReportsSafely(caseId),
          getRun(caseId).catch((err) => {
            if (err instanceof ApiError && err.status === 404) return null;
            throw err;
          }),
        ]);
        if (activeCaseRef.current !== caseId) return;
        setDbCase(dbDetail);
        setCaseReports(reports);
        setRun(runData);

        if (runData?.status === "RUNNING") {
          setReconstruction(null);
          pollTimerRef.current = setTimeout(() => {
            void loadSelectedCaseState(caseId);
          }, 1200);
        } else if (runData && runData.status !== "FAILED") {
          try {
            const recon = await getReconstruction(caseId, durationS);
            if (activeCaseRef.current !== caseId) return;
            setReconstruction(recon);
          } catch {
            if (activeCaseRef.current !== caseId) return;
            setReconstruction(null);
          }
        } else {
          setReconstruction(null);
        }
      } catch (err) {
        if (activeCaseRef.current !== caseId) return;
        setErrorMsg(
          isApiOfflineError(err)
            ? `Authoritative FastAPI backend is temporarily unreachable at ${getApiBase()} (cloud free-tier wake-up may take ~30–50s; please retry).`
            : err instanceof Error
              ? err.message
              : "Failed to load selected case.",
        );
      } finally {
        if (activeCaseRef.current === caseId) {
          setLoadingDetail(false);
        }
      }
    },
    [clearPoll, durationS],
  );

  const refreshCaseList = useCallback(async () => {
    setLoadingCases(true);
    try {
      const list = await getUnifiedCases();
      setCases(list);
      const nextId =
        activeCaseRef.current && list.some((c) => c.case_id === activeCaseRef.current)
          ? activeCaseRef.current
          : list[0]?.case_id || "";
      if (nextId !== activeCaseRef.current) {
        setSelectedCaseId(nextId);
        activeCaseRef.current = nextId;
      }
      if (nextId) {
        await loadSelectedCaseState(nextId);
      }
    } catch (err) {
      setErrorMsg(
        isApiOfflineError(err)
          ? `Backend temporarily unreachable at ${getApiBase()} (cloud free-tier wake-up may take ~30–50s; please retry).`
          : err instanceof Error
            ? err.message
            : "Unable to load cases.",
      );
    } finally {
      setLoadingCases(false);
    }
  }, [loadSelectedCaseState]);

  useEffect(() => {
    void refreshCaseList();
    return () => clearPoll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    function handleWorldMsg(event: MessageEvent<unknown>) {
      if (!isAllowedWorldOrigin(event.origin)) return;
      const data = event.data as WorldBridgeStatusEvent | null;
      if (!data || typeof data !== "object" || typeof data.type !== "string") return;

      if (data.type === "CRUSHINTEL_3D_READY") {
        setWorldReady(true);
        setWorldMessage("3D World connected and ready.");
      } else if (data.type === "CRUSHINTEL_RECONSTRUCTION_LOADING") {
        setWorldMessage(`3D scene loading ${data.caseId ?? ""}...`);
      } else if (data.type === "CRUSHINTEL_RECONSTRUCTION_LOADED") {
        setWorldReady(true);
        setWorldMessage(
          `3D Scene active: ${data.caseId} (${data.scenarioType}, ${data.supportLevel ?? data.reconstructionStatus})`,
        );
      } else if (data.type === "CRUSHINTEL_RECONSTRUCTION_ERROR") {
        setWorldMessage(data.error ?? "3D scene load error.");
      }
    }
    window.addEventListener("message", handleWorldMsg);
    return () => window.removeEventListener("message", handleWorldMsg);
  }, []);

  useEffect(() => {
    if (!worldReady || !selectedCaseId || !reconstruction) return;
    const syncKey = `${selectedCaseId}:${durationS}:${reconstruction.reconstruction_id}`;
    if (lastWorldSyncRef.current === syncKey) return;
    lastWorldSyncRef.current = syncKey;
    sendToWorldIframe(iframeRef.current, {
      type: "CRUSHINTEL_LOAD_CASE",
      caseId: selectedCaseId,
      durationS,
    });
  }, [worldReady, selectedCaseId, durationS, reconstruction]);

  function handleSelectCase(nextId: string) {
    setSelectedCaseId(nextId);
    activeCaseRef.current = nextId;
    setRun(null);
    setReconstruction(null);
    setDbCase(null);
    setExportResult(null);
    setWorldMessage(null);
    lastWorldSyncRef.current = null;
    void loadSelectedCaseState(nextId);
  }

  async function handleReconstructAccident() {
    if (!selectedCaseId || starting) return;
    setStarting(true);
    setErrorMsg(null);
    setExportResult(null);
    try {
      await startRun(selectedCaseId);
      await loadSelectedCaseState(selectedCaseId);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to trigger reconstruction.",
      );
    } finally {
      setStarting(false);
    }
  }

  async function handleGenerateReport() {
    if (!selectedCaseId || exporting) return;
    if (!reconstruction) {
      setErrorMsg("Run RECONSTRUCT ACCIDENT before generating the final report.");
      return;
    }
    setExporting(true);
    setErrorMsg(null);
    try {
      const shots = await requestWorldScreenshots(iframeRef.current, 6500);
      const res = await exportPdf(selectedCaseId, shots);
      setExportResult(res);
      const refreshed = await listReportsSafely(selectedCaseId);
      setCaseReports(refreshed);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to export PDF report.",
      );
    } finally {
      setExporting(false);
    }
  }

  function handleFullscreen() {
    const el = viewportWrapRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      void el.requestFullscreen?.();
    } else {
      void document.exitFullscreen?.();
    }
  }

  const selectedSummary = useMemo(
    () => cases.find((c) => c.case_id === selectedCaseId) ?? null,
    [cases, selectedCaseId],
  );
  const statusPill = mapRealtimeStatusLabel(run, dbCase, reconstruction, starting);

  const imageEvidence = useMemo(() => {
    if (dbCase && dbCase.evidence_files.length > 0) {
      return dbCase.evidence_files
        .filter((ev) => ev.kind === "image")
        .map((ev) => ({
          id: String(ev.id),
          label: ev.label,
          url: uploadedEvidenceFileUrl(dbCase.case_number, ev.id),
          name: ev.storage_key,
        }));
    }
    return (run?.case_input?.evidence?.photos ?? []).map((p, idx) => ({
      id: `demo_${idx}`,
      label: p.vehicle_label,
      url: fileUrl(selectedCaseId, p.file, p.evidence_id),
      name: p.file,
    }));
  }, [dbCase, run?.case_input?.evidence?.photos, selectedCaseId]);

  const popoutSrc = buildWorldEmbedUrl({ caseId: selectedCaseId || undefined, durationS });

  return (
    <div className="max-w-[1600px] w-full mx-auto px-4 lg:px-6 py-4 flex flex-col gap-4">
      {/* Top Studio Header */}
      <section className="rounded-lg border border-light-outline-variant bg-light-surface-container-lowest shadow-card-subtle p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-light-primary-soft border border-light-primary/25 font-mono text-[11px] text-light-primary">
              <Box className="w-3.5 h-3.5" aria-hidden="true" />
              <span>3D ACCIDENT RECONSTRUCTION STUDIO</span>
            </span>
            <span className={`px-2 py-0.5 rounded border font-mono text-[11px] ${statusPill.tone}`}>
              {statusPill.code}
            </span>
            {reconstruction?.quality_assessment?.support_level ? (
              <span className="px-2 py-0.5 rounded border border-light-outline-variant bg-light-surface-container-low font-mono text-[11px] text-light-on-surface">
                {reconstruction.quality_assessment.support_level}
              </span>
            ) : null}
          </div>
          <h1 className="font-headline text-headline-md text-light-on-surface">
            {selectedCaseId
              ? `${selectedCaseId} — ${dbCase?.location_text ?? selectedSummary?.title ?? "Selected Investigation"}`
              : "Select an Accident Case for 3D Reconstruction"}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleReconstructAccident()}
            disabled={!selectedCaseId || starting || run?.status === "RUNNING"}
            className="inline-flex items-center gap-2 px-4 py-2 rounded bg-light-primary text-light-on-primary font-label text-label-lg hover:bg-light-primary-container disabled:opacity-50 cursor-pointer transition-colors"
          >
            {starting || run?.status === "RUNNING" ? (
              <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="w-4 h-4" aria-hidden="true" />
            )}
            <span>
              {starting || run?.status === "RUNNING"
                ? "RECONSTRUCTING..."
                : "RECONSTRUCT ACCIDENT"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void handleGenerateReport()}
            disabled={!reconstruction || exporting || run?.status === "RUNNING"}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded border border-light-primary/35 bg-light-primary-soft text-light-primary font-label text-label-lg hover:bg-light-primary/15 disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>{exporting ? "Generating PDF..." : "Generate Report PDF"}</span>
          </button>

          <Link
            href="/workbench/new"
            className="inline-flex items-center gap-1 px-3 py-2 rounded border border-light-outline-variant bg-light-surface-container-low text-light-on-surface font-label text-label-sm hover:border-light-primary/50"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>New Case</span>
          </Link>
        </div>
      </section>

      {errorMsg ? (
        <div
          role="alert"
          className="rounded-md border border-light-error/40 bg-light-error-container px-4 py-3 text-light-on-error-container flex flex-wrap items-center justify-between gap-2"
        >
          <span className="font-body text-body-sm">{errorMsg}</span>
          <button
            type="button"
            onClick={() => void loadSelectedCaseState(selectedCaseId)}
            className="font-label text-label-sm underline"
          >
            Retry
          </button>
        </div>
      ) : null}

      {exportResult ? (
        <div
          role="status"
          className="rounded-md border border-success/40 bg-success-container px-4 py-2.5 text-on-success-container flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2 font-mono text-mono-sm">
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              Report {exportResult.report_id} ready ({exportResult.screenshots_included ?? 0} 3D WebGL view(s) embedded)
            </span>
          </div>
          <div className="flex items-center gap-3">
            <a
              href={reportDownloadUrl(exportResult.download_url)}
              target="_blank"
              rel="noopener noreferrer"
              className="font-label text-label-sm underline"
            >
              Download PDF
            </a>
            <Link
              href={`/reports?caseId=${encodeURIComponent(selectedCaseId)}`}
              className="font-label text-label-sm underline"
            >
              View in Reports History →
            </Link>
          </div>
        </div>
      ) : null}

      {reconstruction?.conflicts && reconstruction.conflicts.length > 0 ? (
        <div
          role="note"
          className="rounded-md border border-warning/40 bg-warning-container/60 px-4 py-2.5 text-on-warning-container flex items-start gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="font-body text-body-sm">
            <strong>Evidence Conflict(s):</strong> {reconstruction.conflicts.join(" | ")}
          </div>
        </div>
      ) : null}

      {/* Main Split Workspace: Case Selector & Evidence (Left) + Real 3D World Viewport (Right) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        <aside className="xl:col-span-3 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest shadow-card-subtle p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-headline text-title-md text-light-on-surface">
              Case Selection ({cases.length})
            </h2>
            <button
              type="button"
              onClick={() => void refreshCaseList()}
              disabled={loadingCases}
              className="font-mono text-[11px] text-light-primary hover:underline"
            >
              Refresh
            </button>
          </div>

          <label htmlFor="recon-case-select" className="sr-only">
            Select case for 3D reconstruction
          </label>
          <select
            id="recon-case-select"
            value={selectedCaseId}
            onChange={(e) => handleSelectCase(e.target.value)}
            className="w-full px-2.5 py-2 rounded border border-light-outline-variant bg-light-surface font-mono text-mono-sm text-light-on-surface"
          >
            {cases.map((c) => (
              <option key={c.case_id} value={c.case_id}>
                {c.case_id} — {c.title}
              </option>
            ))}
          </select>

          <dl className="grid grid-cols-2 gap-2 text-[11px] font-mono">
            <div className="p-2 rounded bg-light-surface-container-low border border-light-outline-variant">
              <dt className="text-light-on-surface-muted">Vehicles</dt>
              <dd className="text-light-on-surface mt-0.5 truncate">
                {dbCase ? `${dbCase.vehicle_a_model} vs ${dbCase.vehicle_b_model}` : "Fortuner vs GLS 580"}
              </dd>
            </div>
            <div className="p-2 rounded bg-light-surface-container-low border border-light-outline-variant">
              <dt className="text-light-on-surface-muted">Evidence</dt>
              <dd className="text-light-on-surface mt-0.5">
                {dbCase ? `${dbCase.evidence_files.length} file(s)` : `${imageEvidence.length} photo(s)`}
              </dd>
            </div>
            <div className="p-2 rounded bg-light-surface-container-low border border-light-outline-variant">
              <dt className="text-light-on-surface-muted">Date / Road</dt>
              <dd className="text-light-on-surface mt-0.5 truncate">
                {dbCase?.occurred_at ?? dbCase?.road_type ?? selectedSummary?.road_condition ?? "Unstated"}
              </dd>
            </div>
            <div className="p-2 rounded bg-light-surface-container-low border border-light-outline-variant">
              <dt className="text-light-on-surface-muted">Reports</dt>
              <dd className="text-light-on-surface mt-0.5">
                {caseReports.length} PDF(s)
              </dd>
            </div>
          </dl>

          {/* Uploaded Case Photos Preview */}
          <div className="flex flex-col gap-2">
            <span className="font-label text-label-sm text-light-on-surface">
              Uploaded Case Photos
            </span>
            {loadingDetail ? (
              <span className="font-mono text-[11px] text-light-on-surface-variant">
                Loading case evidence...
              </span>
            ) : imageEvidence.length === 0 ? (
              <span className="font-body text-body-sm text-light-on-surface-variant">
                No photographs uploaded yet.
              </span>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {imageEvidence.map((img) => (
                  <div
                    key={img.id}
                    className="rounded border border-light-outline-variant overflow-hidden bg-light-surface-container-low"
                  >
                    <img
                      src={img.url}
                      alt={img.label}
                      className="w-full h-20 object-cover"
                    />
                    <div className="px-1.5 py-1 font-mono text-[10px] uppercase text-light-on-surface truncate">
                      {img.label}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {reconstruction ? (
            <div className="p-2.5 rounded border border-light-outline-variant bg-light-surface-container-low flex flex-col gap-1 text-[11px] font-mono">
              <span className="font-semibold text-light-primary">
                Scenario: {reconstruction.collision.impact_type.value ?? "undetermined"}
              </span>
              <span className="text-light-on-surface-variant">
                Road: {reconstruction.road_scene.road_id.value ?? "auto"} •{" "}
                {reconstruction.road_scene.surface_condition.value ?? "dry"}
              </span>
              {reconstruction.vehicles.map((v) => (
                <span key={v.vehicle_id} className="text-light-on-surface truncate">
                  {v.vehicle_id}:{" "}
                  {v.damage_observations.map((d) => `${d.damage_zone}(${d.severity})`).join(", ") || "none_visible"}
                </span>
              ))}
            </div>
          ) : (
            <div className="p-2.5 rounded border border-dashed border-light-outline-variant text-[11px] font-body text-light-on-surface-variant flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5 shrink-0 text-warning" aria-hidden="true" />
              <span>Click RECONSTRUCT ACCIDENT to run Gemini Vision + 3D scenario solver.</span>
            </div>
          )}

          <div className="flex flex-wrap gap-2 pt-1">
            <Link
              href={`/workbench?caseId=${encodeURIComponent(selectedCaseId)}`}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-mono text-[11px] hover:border-light-primary/50"
            >
              <span>Investigation Workbench</span>
            </Link>
            <Link
              href={`/reports?caseId=${encodeURIComponent(selectedCaseId)}`}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-mono text-[11px] hover:border-light-primary/50"
            >
              <FileText className="w-3 h-3" aria-hidden="true" />
              <span>Reports ({caseReports.length})</span>
            </Link>
          </div>
        </aside>

        {/* Right: Embedded Real 3D CrashWorld Canvas */}
        <section
          ref={viewportWrapRef}
          aria-label="Interactive 3D CrashWorld Canvas"
          className="xl:col-span-9 rounded-lg border border-light-outline-variant bg-slate-950 shadow-card-subtle overflow-hidden flex flex-col"
        >
          <div className="bg-slate-900 border-b border-slate-800 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-slate-200 text-xs font-mono">
            <span>
              {worldMessage ??
                (worldReady ? "3D CrashWorld ready" : "Starting embedded 3D CrashWorld...")}
            </span>
            <div className="flex items-center gap-2">
              {([8, 9, 10] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => {
                    setDurationS(d);
                    if (!reconstruction && worldReady && selectedCaseId) {
                      sendToWorldIframe(iframeRef.current, {
                        type: "CRUSHINTEL_LOAD_CASE",
                        caseId: selectedCaseId,
                        durationS: d,
                      });
                    }
                  }}
                  className={`px-2 py-0.5 rounded ${
                    durationS === d
                      ? "bg-sky-500 text-slate-950 font-bold"
                      : "bg-slate-800 text-slate-300"
                  }`}
                >
                  {d}s
                </button>
              ))}
              <button
                type="button"
                onClick={handleFullscreen}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
              >
                <Maximize2 className="w-3 h-3" aria-hidden="true" />
                <span>Fullscreen</span>
              </button>
              <a
                href={popoutSrc}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-sky-300"
              >
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
                <span>Pop-out</span>
              </a>
            </div>
          </div>

          <div className="w-full h-[680px]">
            <iframe
              ref={iframeRef}
              title={`CRUSHINTEL 3D Reconstruction Studio — ${selectedCaseId || "City"}`}
              src={iframeBootSrc}
              className="w-full h-full border-0"
              allow="fullscreen"
            />
          </div>
        </section>
      </div>
    </div>
  );
}
