"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Eye,
  RefreshCw,
  ShieldAlert,
  WifiOff,
} from "lucide-react";
import { fileUrl, getRun, isApiOfflineError } from "@/lib/api";
import { getRunRisks, type AgentRun } from "@/lib/types";

export function CaseSnapshotCard() {
  const [run, setRun] = useState<AgentRun | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [offline, setOffline] = useState<boolean>(false);

  const loadSnapshot = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    setOffline(false);
    try {
      const data = await getRun("CASE_02");
      setRun(data);
    } catch (err) {
      if (isApiOfflineError(err)) {
        setOffline(true);
        setErrorMsg("Backend offline");
      } else {
        setErrorMsg(err instanceof Error ? err.message : "Unable to load CASE_02 snapshot.");
      }
      setRun(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  if (loading) {
    return (
      <article
        aria-label="Loading CASE_02 snapshot"
        className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-xl flex flex-col gap-gutter-md"
      >
        <div className="flex items-center justify-between pb-gutter-sm border-b border-light-outline-variant">
          <div className="space-y-2">
            <div className="h-3 w-32 bg-light-surface-container rounded animate-pulse" />
            <div className="h-5 w-48 bg-light-surface-container rounded animate-pulse" />
          </div>
          <div className="h-6 w-36 bg-light-surface-container rounded-full animate-pulse" />
        </div>
        <div className="grid grid-cols-2 gap-gutter-sm">
          <div className="h-24 bg-light-surface-container-low rounded animate-pulse" />
          <div className="h-24 bg-light-surface-container-low rounded animate-pulse" />
        </div>
        <div className="grid grid-cols-2 gap-gutter-sm">
          <div className="h-32 bg-light-surface-container-low rounded animate-pulse" />
          <div className="h-32 bg-light-surface-container-low rounded animate-pulse" />
        </div>
      </article>
    );
  }

  if (errorMsg || !run) {
    return (
      <article
        aria-label="CASE_02 snapshot unavailable"
        className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-xl flex flex-col gap-gutter-md"
      >
        <header className="flex items-center justify-between gap-gutter-sm pb-gutter-sm border-b border-light-outline-variant">
          <div>
            <span className="font-mono text-mono-sm text-light-on-surface-variant">
              LIVE CASE SNAPSHOT
            </span>
            <h2 className="font-headline text-headline-md text-light-on-surface">
              CASE_02
            </h2>
          </div>
          <span className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-full bg-light-error-container text-light-on-error-container font-mono text-mono-sm">
            <WifiOff className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{offline ? "Backend offline" : "Unavailable"}</span>
          </span>
        </header>

        <div className="p-gutter-lg rounded bg-light-surface-container-low border border-light-outline-variant flex flex-col gap-gutter-sm">
          <p className="font-body text-body-md text-light-on-surface">
            {offline
              ? "Backend offline. Start the FastAPI server or open the workbench to run a recorded replay."
              : errorMsg}
          </p>
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <button
              type="button"
              onClick={() => void loadSnapshot()}
              className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-light-primary text-light-on-primary font-label text-label-sm hover:bg-light-primary-container transition-colors duration-state-change ease-state-change"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Retry</span>
            </button>
            <Link
              href="/workbench"
              className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface font-label text-label-sm hover:bg-light-surface-container-low"
            >
              <span>Open Workbench</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </article>
    );
  }

  const risks = getRunRisks(run);
  const driverBRisk = risks.DRIVER_B;
  const speedRange = run.physics?.speed_range_kmh;
  const driverAFinding = run.findings.find((f) => f.party === "DRIVER_A") ?? run.findings[0];
  const claimedSpeed =
    driverAFinding?.claimed_speed_kmh ??
    run.facts?.statements.find((s) => s.party === "DRIVER_A")?.claimed_speed_kmh ??
    null;

  const photos = run.case_input?.evidence?.photos ?? [];

  return (
    <article
      aria-label="Live CASE_02 investigation snapshot"
      className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-xl flex flex-col gap-gutter-md"
    >
      <header className="flex flex-wrap items-center justify-between gap-gutter-sm pb-gutter-sm border-b border-light-outline-variant">
        <div>
          <span className="font-mono text-mono-sm text-light-on-surface-variant">
            SAMPLE INVESTIGATION
          </span>
          <h2 className="font-headline text-headline-md text-light-on-surface">
            {run.case_id} • {run.case_input?.road_condition ? `${run.case_input.road_condition} road` : "Recorded run"}
          </h2>
        </div>
        {run.route ? (
          <span className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-full bg-light-error-container text-light-on-error-container font-mono text-mono-sm">
            <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{run.route.route}</span>
          </span>
        ) : null}
      </header>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
        <div className="p-gutter-md rounded bg-light-surface-container-low border border-light-outline-variant flex flex-col gap-gutter-xs">
          <span className="font-label text-label-sm text-light-on-surface-variant">
            Skid-Start Range
          </span>
          <span className="font-display text-headline-md text-light-primary tabular-nums">
            {speedRange ? `${speedRange.low}–${speedRange.high} km/h` : "Not calculated"}
          </span>
          <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
            {claimedSpeed !== null ? `vs ${claimedSpeed.toFixed(1)} km/h claimed` : "Claimed speed unstated"}
          </span>
          {driverAFinding ? (
            <span className="font-label text-label-sm text-warning inline-flex items-center gap-gutter-xs pt-gutter-xs">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Requires human verification</span>
            </span>
          ) : null}
        </div>

        <div className="p-gutter-md rounded bg-light-surface-container-low border border-light-outline-variant flex flex-col gap-gutter-xs">
          <span className="font-label text-label-sm text-light-on-surface-variant">
            DRIVER_B Score
          </span>
          <span className="font-display text-headline-md text-light-error tabular-nums">
            {driverBRisk ? `${driverBRisk.score} (max 90)` : "Unavailable"}
          </span>
          <span className="font-body text-body-sm text-light-on-surface-variant">
            risk indicator score (max 90), not a probability
          </span>
          {driverBRisk ? (
            <span className="font-mono text-mono-sm text-light-on-surface-variant">
              {driverBRisk.included.length} confirmed indicators
            </span>
          ) : null}
        </div>
      </div>

      {photos.length > 0 ? (
        <div className="grid grid-cols-2 gap-gutter-sm">
          {photos.slice(0, 2).map((photo) => {
            const matchRec = run.damage_matches.find(
              (m) => m.vehicle_label === photo.vehicle_label,
            );
            const obs = run.observations.find(
              (o) => o.vehicle_label === photo.vehicle_label,
            );
            return (
              <div
                key={`${photo.vehicle_label}-${photo.file}`}
                className="rounded overflow-hidden border border-light-outline-variant bg-light-surface-container-low flex flex-col"
              >
                <div className="relative">
                  <img
                    src={fileUrl(run.case_id, photo.file)}
                    alt={`${photo.vehicle_label} public-sample vehicle damage`}
                    className="w-full h-28 object-cover"
                  />
                  <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-light-inverse-surface/90 text-light-inverse-on-surface font-mono text-[10px] leading-tight">
                    PUBLIC-SAMPLE IMAGE
                  </span>
                </div>
                <div className="p-gutter-xs flex flex-col gap-1">
                  <div className="font-mono text-mono-sm text-light-on-surface flex items-center justify-between gap-1">
                    <span className="uppercase">{photo.vehicle_label}</span>
                    {matchRec ? (
                      <span className="inline-flex items-center gap-1 text-light-on-surface-variant">
                        {matchRec.match === "FULL" ? (
                          <CheckCircle2 className="w-3 h-3 text-success" aria-hidden="true" />
                        ) : (
                          <AlertTriangle className="w-3 h-3 text-warning" aria-hidden="true" />
                        )}
                        <span>{matchRec.match}</span>
                      </span>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-light-secondary-container text-light-on-secondary-container font-mono text-[10px]">
                      <Eye className="w-2.5 h-2.5" aria-hidden="true" />
                      <span>{obs?.status_label ?? "OBSERVED"}</span>
                    </span>
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-warning-container text-on-warning-container font-mono text-[10px]">
                      <span>{obs?.verification_status ?? "UNVERIFIED"}</span>
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      <footer className="pt-gutter-sm border-t border-light-outline-variant flex items-center justify-between gap-gutter-sm">
        <span className="font-body text-body-sm text-light-on-surface-variant">
          Human review required before decision
        </span>
        <Link
          href="/workbench"
          className="inline-flex items-center gap-gutter-xs font-label text-label-lg text-light-primary hover:underline"
        >
          <span>Inspect in Dashboard</span>
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </Link>
      </footer>
    </article>
  );
}
