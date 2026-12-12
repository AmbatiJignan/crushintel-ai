"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Box,
  Camera,
  ExternalLink,
  Gauge,
  MapPin,
  Play,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import { buildWorldEmbedUrl, fileUrl } from "@/lib/api";
import {
  isAllowedWorldOrigin,
  sendToWorldIframe,
  type WorldBridgeStatusEvent,
} from "@/lib/worldBridge";
import type { AgentRun, ReconstructionSummaryPayload } from "@/lib/types";

export interface SceneViewerProps {
  caseId: string;
  run?: AgentRun | null;
  reconstruction?: ReconstructionSummaryPayload | null;
  reconstructing?: boolean;
  onReconstruct?: () => void;
  iframeRef?: React.RefObject<HTMLIFrameElement | null>;
}

export function SceneViewer({
  caseId,
  run = null,
  reconstruction = null,
  reconstructing = false,
  onReconstruct,
  iframeRef,
}: SceneViewerProps) {
  const localIframeRef = useRef<HTMLIFrameElement | null>(null);
  const activeIframeRef = iframeRef ?? localIframeRef;

  const [worldReady, setWorldReady] = useState(false);
  const [worldError, setWorldError] = useState<string | null>(null);
  const [loadedCaseStatus, setLoadedCaseStatus] = useState<string | null>(null);

  const photos = run?.case_input?.evidence?.photos ?? [];
  const observations = run?.observations ?? [];
  const physics = run?.physics;
  const roadCondition =
    physics?.road_condition ?? run?.case_input?.road_condition ?? "unstated";

  useEffect(() => {
    function handleWorldMessage(event: MessageEvent<unknown>) {
      if (!isAllowedWorldOrigin(event.origin)) return;
      const data = event.data as WorldBridgeStatusEvent | null;
      if (!data || typeof data !== "object" || typeof data.type !== "string") return;

      if (data.type === "CRUSHINTEL_3D_READY") {
        setWorldReady(true);
        setWorldError(null);
      } else if (data.type === "CRUSHINTEL_RECONSTRUCTION_LOADING") {
        setLoadedCaseStatus("LOADING");
        setWorldError(null);
      } else if (data.type === "CRUSHINTEL_RECONSTRUCTION_LOADED") {
        setWorldReady(true);
        setWorldError(null);
        setLoadedCaseStatus(
          `${data.scenarioType ?? "scenario"} · ${data.reconstructionStatus ?? "READY"}`,
        );
      } else if (data.type === "CRUSHINTEL_RECONSTRUCTION_ERROR") {
        setWorldError(data.error ?? "3D scene failed to load for this case.");
      }
    }

    window.addEventListener("message", handleWorldMessage);
    return () => window.removeEventListener("message", handleWorldMessage);
  }, []);

  useEffect(() => {
    if (!worldReady || !caseId) return;
    sendToWorldIframe(activeIframeRef.current, {
      type: "CRUSHINTEL_LOAD_CASE",
      caseId,
      durationS: 10,
    });
  }, [activeIframeRef, caseId, run?.run_id, run?.status, worldReady]);

  const [embedBootUrl] = useState<string>(() =>
    buildWorldEmbedUrl({ caseId, durationS: 10 }),
  );

  return (
    <section
      aria-label="Accident reconstruction workspace"
      className="flex flex-col gap-gutter-md"
    >
      {/* Header Controls for Interactive 3D CrashWorld */}
      <div className="rounded-md border border-light-outline-variant bg-light-surface-container-low px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Box className="w-4 h-4 text-light-primary" aria-hidden="true" />
          <div className="flex flex-col">
            <span className="font-mono text-mono-sm text-light-primary font-semibold">
              3D CRASHWORLD • CASE {caseId || "UNSELECTED"}
            </span>
            <span className="font-mono text-[11px] text-light-on-surface-variant">
              {reconstruction?.collision?.impact_type?.value
                ? `Scenario: ${reconstruction.collision.impact_type.value} • ${reconstruction.reconstruction_status}`
                : loadedCaseStatus
                  ? `Active: ${loadedCaseStatus}`
                  : worldReady
                    ? "Connected to 3D World engine"
                    : "Connecting to 3D World (:5174)..."}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onReconstruct ? (
            <button
              type="button"
              onClick={onReconstruct}
              disabled={reconstructing || !caseId}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-light-primary text-light-on-primary font-label text-label-sm hover:bg-light-primary-container disabled:opacity-50 transition-colors"
            >
              {reconstructing ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{reconstructing ? "Reconstructing..." : "Reconstruct Accident"}</span>
            </button>
          ) : null}

          <Link
            href={`/reconstruction?caseId=${encodeURIComponent(caseId)}`}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface font-label text-label-sm hover:bg-light-surface-container-low"
          >
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Full 3D Workspace</span>
          </Link>
        </div>
      </div>

      {worldError ? (
        <div
          role="alert"
          className="rounded border border-warning/40 bg-warning-container/60 px-3 py-2 font-body text-body-sm text-on-warning-container flex items-center justify-between gap-2"
        >
          <span>{worldError}</span>
          <button
            type="button"
            onClick={() =>
              sendToWorldIframe(activeIframeRef.current, {
                type: "CRUSHINTEL_LOAD_CASE",
                caseId,
                durationS: 10,
              })
            }
            className="font-mono text-mono-sm underline"
          >
            Reload 3D Scene
          </button>
        </div>
      ) : null}

      {/* Real Embedded Three.js / React Three Fiber 3D CrashWorld Viewport */}
      <div
        aria-label="3D collision scene viewport"
        className="w-full h-[380px] rounded-md border border-light-outline-variant bg-slate-950 shadow-card-subtle overflow-hidden relative"
      >
        <iframe
          ref={activeIframeRef}
          title={`3D Accident Reconstruction — ${caseId}`}
          src={embedBootUrl}
          className="w-full h-full border-0"
          allow="fullscreen"
        />
      </div>

      {/* Road Condition & Physics Kinematics Context */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
        <div className="p-3 rounded-md border border-light-outline-variant bg-light-surface-container-low flex flex-col gap-1">
          <div className="flex items-center gap-1.5 font-label text-label-sm text-light-on-surface">
            <MapPin className="w-3.5 h-3.5 text-light-primary" aria-hidden="true" />
            <span>Surface &amp; Road Condition</span>
          </div>
          <span className="font-mono text-mono-md text-light-on-surface uppercase">
            {roadCondition}
          </span>
          <span className="font-mono text-[11px] text-light-on-surface-variant">
            Friction:{" "}
            {physics?.friction_range
              ? `mu=${physics.friction_range.low}-${physics.friction_range.high} (${physics.friction_source ?? "ASSUMED"})`
              : "UNAVAILABLE / NOT ASSUMED"}
          </span>
        </div>

        <div className="p-3 rounded-md border border-light-outline-variant bg-light-surface-container-low flex flex-col gap-1">
          <div className="flex items-center gap-1.5 font-label text-label-sm text-light-on-surface">
            <Gauge className="w-3.5 h-3.5 text-light-secondary" aria-hidden="true" />
            <span>Measured Skid &amp; Impact Context</span>
          </div>
          <span className="font-mono text-mono-md text-light-primary">
            {physics?.speed_range_kmh
              ? `${physics.speed_range_kmh.low}–${physics.speed_range_kmh.high} km/h (${physics.vehicle_attributed ?? "unconfirmed"})`
              : physics?.reason ?? "Physics NOT_RUN"}
          </span>
          <span className="font-mono text-[11px] text-light-on-surface-variant">
            Reference: {physics?.speed_reference ?? "START_OF_MEASURED_SKID"}
          </span>
        </div>
      </div>

      {/* Accident Photograph Comparison & Damage Zones */}
      <div className="p-3 rounded-md border border-light-outline-variant bg-light-surface-container-low flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-label text-label-sm text-light-on-surface">
            <Camera className="w-3.5 h-3.5 text-light-primary" aria-hidden="true" />
            <span>Vehicle Photograph &amp; Damage Zone Comparison</span>
          </div>
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-warning-container text-on-warning-container font-mono text-[10px]">
            <ShieldAlert className="w-2.5 h-2.5" aria-hidden="true" />
            <span>OBSERVED / UNVERIFIED</span>
          </span>
        </div>

        {photos.length === 0 ? (
          <p className="font-body text-body-sm text-light-on-surface-variant">
            No vehicle damage photographs uploaded for this case.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {photos.map((photo) => {
              const obs = observations.find((o) => o.vehicle_label === photo.vehicle_label);
              const dm = run?.damage_matches.find(
                (d) => d.vehicle_label === photo.vehicle_label,
              );
              return (
                <div
                  key={`${photo.vehicle_label}-${photo.file}-${photo.evidence_id ?? "demo"}`}
                  className="rounded border border-light-outline-variant bg-light-surface-container-lowest overflow-hidden flex flex-col"
                >
                  <img
                    src={fileUrl(caseId, photo.file, photo.evidence_id)}
                    alt={`${photo.vehicle_label} reconstruction reference`}
                    className="w-full h-28 object-cover bg-light-surface-container"
                  />
                  <div className="p-2 flex flex-col gap-0.5 font-mono text-[11px]">
                    <span className="text-light-on-surface font-semibold uppercase">
                      {photo.vehicle_label}
                    </span>
                    <span className="text-light-on-surface-variant">
                      AI Zone: {obs?.damage_zone ?? "Pending"} ({obs?.severity ?? "n/a"})
                    </span>
                    {dm ? (
                      <span className="text-light-primary">
                        FIR vs Photo: {dm.match} ({dm.fir_zone ?? "none"})
                      </span>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
