"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Box,
  Download,
  Eye,
  FileText,
  RefreshCw,
} from "lucide-react";
import {
  exportPdf,
  getApiBase,
  getUnifiedCases,
  isApiOfflineError,
  listReports,
  reportDownloadUrl,
} from "@/lib/api";
import type { DemoCaseInfo, ReportSummaryItem } from "@/lib/types";

export function ReportsHistoryClient({
  initialCaseId = "",
}: {
  initialCaseId?: string;
}) {
  const [cases, setCases] = useState<DemoCaseInfo[]>([]);
  const [filterCaseId, setFilterCaseId] = useState<string>(initialCaseId);
  const [reports, setReports] = useState<ReportSummaryItem[]>([]);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadData = useCallback(async (caseFilter: string) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [caseList, reportList] = await Promise.all([
        getUnifiedCases(),
        listReports(caseFilter || undefined),
      ]);
      setCases(caseList);
      setReports(reportList);
      if (reportList.length > 0 && !previewUrl) {
        setPreviewUrl(reportDownloadUrl(reportList[0].download_url));
      }
    } catch (err) {
      setErrorMsg(
        isApiOfflineError(err)
          ? `Backend temporarily unreachable at ${getApiBase()} (cloud free-tier wake-up may take ~30–50s; please retry).`
          : err instanceof Error
            ? err.message
            : "Failed to load reports.",
      );
    } finally {
      setLoading(false);
    }
  }, [previewUrl]);

  useEffect(() => {
    void loadData(filterCaseId);
  }, [filterCaseId, loadData]);

  async function handleGenerateNow() {
    const target = filterCaseId || cases[0]?.case_id;
    if (!target || generating) return;
    setGenerating(true);
    setErrorMsg(null);
    try {
      const res = await exportPdf(target);
      setPreviewUrl(reportDownloadUrl(res.download_url));
      const refreshed = await listReports(filterCaseId || undefined);
      setReports(refreshed);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to generate PDF report (ensure analysis is completed).",
      );
    } finally {
      setGenerating(false);
    }
  }

  return (
    <div className="max-w-[1440px] w-full mx-auto px-4 lg:px-6 py-6 flex flex-col gap-5">
      <header className="rounded-lg border border-light-outline-variant bg-light-surface-container-lowest shadow-card-subtle p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <div className="inline-flex items-center gap-1.5 font-mono text-[11px] text-light-primary">
            <FileText className="w-3.5 h-3.5" aria-hidden="true" />
            <span>PRELIMINARY FORENSIC REPORTS &amp; PDF ARCHIVE</span>
          </div>
          <h1 className="font-headline text-headline-lg text-light-on-surface">
            Investigation Reports ({reports.length})
          </h1>
          <p className="font-body text-body-sm text-light-on-surface-variant">
            Retention policy: Generated PDF reports remain intentionally archived even if a source case is deleted.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Filter reports by case"
            value={filterCaseId}
            onChange={(e) => {
              setPreviewUrl(null);
              setFilterCaseId(e.target.value);
            }}
            className="px-3 py-1.5 rounded border border-light-outline-variant bg-light-surface font-mono text-mono-sm"
          >
            <option value="">All Cases</option>
            {cases.map((c) => (
              <option key={c.case_id} value={c.case_id}>
                {c.case_id} — {c.title}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => void handleGenerateNow()}
            disabled={generating || (!filterCaseId && cases.length === 0)}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded bg-light-primary text-light-on-primary font-label text-label-lg hover:bg-light-primary-container disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${generating ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>{generating ? "Generating..." : "Generate Report PDF"}</span>
          </button>

          {filterCaseId ? (
            <Link
              href={`/reconstruction?caseId=${encodeURIComponent(filterCaseId)}`}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-light-primary/35 bg-light-primary-soft text-light-primary font-label text-label-sm"
            >
              <Box className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Export w/ 3D Views</span>
            </Link>
          ) : null}
        </div>
      </header>

      {errorMsg ? (
        <div role="alert" className="rounded-md border border-light-error/40 bg-light-error-container p-3 text-light-on-error-container font-body text-body-sm">
          {errorMsg}
        </div>
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-5 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest shadow-card-subtle divide-y divide-light-divider">
          {loading ? (
            <div className="p-6 text-center font-mono text-mono-sm text-light-on-surface-variant">
              Loading generated PDF reports...
            </div>
          ) : reports.length === 0 ? (
            <div className="p-6 text-center font-body text-body-sm text-light-on-surface-variant">
              No generated PDF reports found for the selected filter. Complete an investigation first and click Generate Report PDF.
            </div>
          ) : (
            reports.map((rep) => {
              const url = reportDownloadUrl(rep.download_url);
              const isSelected = previewUrl === url;
              return (
                <div
                  key={rep.report_id}
                  className={`p-3.5 flex items-center justify-between gap-3 ${
                    isSelected ? "bg-light-primary-soft/50" : "hover:bg-light-surface-container-low"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="font-mono text-mono-sm font-semibold text-light-primary truncate">
                      {rep.case_id}
                    </div>
                    <div className="font-mono text-[11px] text-light-on-surface-variant truncate">
                      {rep.report_id}
                    </div>
                    <div className="font-mono text-[10px] text-light-on-surface-muted">
                      {(rep.size_bytes / 1024).toFixed(1)} KB • {rep.created_at_iso.slice(0, 19).replace("T", " ")} UTC
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setPreviewUrl(url)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-light-outline-variant bg-light-surface font-mono text-[11px]"
                    >
                      <Eye className="w-3 h-3" aria-hidden="true" />
                      <span>Preview</span>
                    </button>
                    <a
                      href={url}
                      download={`${rep.report_id}.pdf`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-light-primary text-light-on-primary font-mono text-[11px]"
                    >
                      <Download className="w-3 h-3" aria-hidden="true" />
                      <span>Download</span>
                    </a>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="lg:col-span-7 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest shadow-card-subtle overflow-hidden h-[680px] flex flex-col">
          <div className="px-4 py-2.5 border-b border-light-outline-variant bg-light-surface-container-low flex items-center justify-between font-mono text-[11px]">
            <span>PDF Inline Preview</span>
            {previewUrl ? (
              <a href={previewUrl} target="_blank" rel="noopener noreferrer" className="text-light-primary underline">
                Open Full PDF in Tab
              </a>
            ) : null}
          </div>
          {previewUrl ? (
            <iframe
              title="CRUSHINTEL PDF Report Preview"
              src={previewUrl}
              className="w-full flex-1 border-0"
            />
          ) : (
            <div className="flex-1 flex items-center justify-center font-body text-body-sm text-light-on-surface-variant p-6">
              Select a report on the left to preview its verified PDF output.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
