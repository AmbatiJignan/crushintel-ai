"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Box,
  FilePlus2,
  FileText,
  FolderKanban,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import {
  deleteDbCase,
  getApiBase,
  getUnifiedCases,
  isApiOfflineError,
  listReportsSafely,
} from "@/lib/api";
import type { DemoCaseInfo, ReportSummaryItem } from "@/lib/types";

export function CasesRegistryClient() {
  const [cases, setCases] = useState<DemoCaseInfo[]>([]);
  const [reports, setReports] = useState<ReportSummaryItem[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [list, rep] = await Promise.all([getUnifiedCases(), listReportsSafely()]);
      setCases(list);
      setReports(rep);
    } catch (err) {
      setErrorMsg(
        isApiOfflineError(err)
          ? `Authoritative FastAPI backend is temporarily unreachable at ${getApiBase()} (cloud free-tier wake-up may take ~30–50s; please retry).`
          : err instanceof Error
            ? err.message
            : "Failed to load cases.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleDelete(caseId: string) {
    if (
      !window.confirm(
        `Delete case ${caseId} and its uploaded photos? Historical PDF reports remain intentionally archived.`,
      )
    ) {
      return;
    }
    setDeletingId(caseId);
    setErrorMsg(null);
    try {
      await deleteDbCase(caseId);
      setCases((prev) => prev.filter((c) => c.case_id !== caseId));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : `Failed to delete ${caseId}.`);
    } finally {
      setDeletingId(null);
    }
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return cases;
    return cases.filter(
      (c) =>
        c.case_id.toLowerCase().includes(q) ||
        c.title.toLowerCase().includes(q) ||
        (c.location_text ?? "").toLowerCase().includes(q) ||
        (c.pipeline_stage ?? "").toLowerCase().includes(q),
    );
  }, [cases, search]);

  return (
    <div className="max-w-[1440px] w-full mx-auto px-4 lg:px-6 py-6 flex flex-col gap-5">
      <header className="rounded-lg border border-light-outline-variant bg-light-surface-container-lowest shadow-card-subtle p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <div className="inline-flex items-center gap-1.5 font-mono text-[11px] text-light-primary">
            <FolderKanban className="w-3.5 h-3.5" aria-hidden="true" />
            <span>AUTHORITATIVE CASE DATABASE &amp; REGISTRY</span>
          </div>
          <h1 className="font-headline text-headline-lg text-light-on-surface">
            Accident Case Registry ({cases.length})
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search
              className="w-4 h-4 text-light-on-surface-muted absolute left-2.5 top-2.5"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter by Case ID or location..."
              className="pl-8 pr-3 py-1.5 rounded border border-light-outline-variant bg-light-surface font-body text-body-sm text-light-on-surface"
            />
          </div>

          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-light-outline-variant bg-light-surface-container-low font-label text-label-sm"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>

          <Link
            href="/workbench/new"
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded bg-light-primary text-light-on-primary font-label text-label-lg hover:bg-light-primary-container"
          >
            <FilePlus2 className="w-4 h-4" aria-hidden="true" />
            <span>Create Case</span>
          </Link>
        </div>
      </header>

      {errorMsg ? (
        <div role="alert" className="rounded-md border border-light-error/40 bg-light-error-container p-3 text-light-on-error-container font-body text-body-sm">
          {errorMsg}
        </div>
      ) : null}

      <div className="rounded-lg border border-light-outline-variant bg-light-surface-container-lowest shadow-card-subtle overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-light-divider bg-light-surface-container-low font-mono text-[11px] uppercase text-light-on-surface">
              <th className="py-3 px-4">Case ID</th>
              <th className="py-3 px-4">Scenario &amp; Location</th>
              <th className="py-3 px-4">Vehicles</th>
              <th className="py-3 px-4">Evidence</th>
              <th className="py-3 px-4">Status / Stage</th>
              <th className="py-3 px-4">Reports</th>
              <th className="py-3 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-light-divider font-body text-body-sm">
            {loading ? (
              <tr>
                <td colSpan={7} className="py-8 text-center font-mono text-mono-sm text-light-on-surface-variant">
                  Loading database cases...
                </td>
              </tr>
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-8 text-center font-mono text-mono-sm text-light-on-surface-variant">
                  No matching cases found.
                </td>
              </tr>
            ) : (
              filtered.map((c) => {
                const repCount = reports.filter((r) => r.case_id === c.case_id).length;
                const isDbCase = typeof c.db_id === "number";
                return (
                  <tr key={c.case_id} className="hover:bg-light-surface-container-low">
                    <td className="py-3 px-4 font-mono text-mono-sm font-semibold text-light-primary">
                      <div>{c.case_id}</div>
                      <div className="text-[10px] text-light-on-surface-muted font-normal">
                        {c.data_origin ?? "SYNTHETIC"}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-light-on-surface">{c.title}</div>
                      <div className="font-mono text-[11px] text-light-on-surface-variant">
                        Road: {c.road_condition ?? "dry"} {c.road_type ? `• ${c.road_type}` : ""}{" "}
                        {c.weather ? `• ${c.weather}` : ""}
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px]">
                      {c.vehicle_a_model ?? "toyota_fortuner"} /{" "}
                      {c.vehicle_b_model ?? "mercedes_gls_580"}
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px]">
                      {typeof c.evidence_count === "number" ? `${c.evidence_count} file(s)` : "Fixture"}
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px]">
                      <span className="px-2 py-0.5 rounded border border-light-outline-variant bg-light-surface">
                        {c.pipeline_stage ?? (c.has_run ? "COMPLETED" : "CREATED")}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px]">
                      {repCount > 0 ? (
                        <Link href={`/reports?caseId=${encodeURIComponent(c.case_id)}`} className="text-light-primary underline">
                          {repCount} PDF
                        </Link>
                      ) : (
                        <span className="text-light-on-surface-muted">None</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <Link
                          href={`/workbench?caseId=${encodeURIComponent(c.case_id)}`}
                          className="px-2.5 py-1 rounded border border-light-outline-variant bg-light-surface font-mono text-[11px] hover:border-light-primary/50"
                        >
                          Open Case
                        </Link>
                        <Link
                          href={`/reconstruction?caseId=${encodeURIComponent(c.case_id)}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-light-primary text-light-on-primary font-mono text-[11px] hover:bg-light-primary-container"
                        >
                          <Box className="w-3 h-3" aria-hidden="true" />
                          <span>3D Reconstruct</span>
                        </Link>
                        <Link
                          href={`/reports?caseId=${encodeURIComponent(c.case_id)}`}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-light-outline-variant bg-light-surface font-mono text-[11px] hover:border-light-primary/50"
                        >
                          <FileText className="w-3 h-3" aria-hidden="true" />
                          <span>Reports</span>
                        </Link>
                        {isDbCase ? (
                          <button
                            type="button"
                            onClick={() => void handleDelete(c.case_id)}
                            disabled={deletingId === c.case_id}
                            aria-label={`Delete case ${c.case_id}`}
                            className="p-1.5 rounded border border-light-error/30 text-light-error hover:bg-light-error-container disabled:opacity-40"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
