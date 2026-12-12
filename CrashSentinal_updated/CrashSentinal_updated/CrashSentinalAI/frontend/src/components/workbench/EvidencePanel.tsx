"use client";

import { useEffect, useState } from "react";
import {
  Camera,
  CheckCircle2,
  Eye,
  FileText,
  FlaskConical,
  ImageOff,
  ShieldAlert,
} from "lucide-react";
import { fileUrl } from "@/lib/api";
import type { AgentRun, EvidenceRecord } from "@/lib/types";

interface EvidencePanelProps {
  caseId: string;
  run: AgentRun | null;
  loading: boolean;
  selectedEvidenceId?: string | null;
  onSelectEvidence?: (evidenceId: string) => void;
}

function formatFactNatureBadge(factNature?: EvidenceRecord["fact_nature"]): string {
  switch (factNature) {
    case "DRIVER_ALLEGATION":
      return "DRIVER ALLEGATION";
    case "AI_OBSERVATION_UNVERIFIED":
      return "AI OBSERVATION (UNVERIFIED)";
    case "PHYSICAL_MEASUREMENT":
      return "INDEPENDENT MEASUREMENT";
    case "DETERMINISTIC_CALCULATION":
      return "DETERMINISTIC CALCULATION";
    case "EXTERNAL_RECORD":
      return "EXTERNAL RECORD";
    case "HUMAN_VERIFIED_FACT":
      return "HUMAN VERIFIED";
    case "UNAVAILABLE":
      return "UNAVAILABLE";
    default:
      return "RECORDED";
  }
}

function PhotoCard({
  caseId,
  file,
  dbEvidenceId,
  vehicleLabel,
  evidenceId,
  imageId,
  timestamp,
  isSelected,
  damageZone,
  additionalZones,
  severity,
  description,
  statusLabel,
  verificationStatus,
}: {
  caseId: string;
  file: string;
  dbEvidenceId?: number | null;
  vehicleLabel: string;
  evidenceId?: string | null;
  imageId?: string | null;
  timestamp?: string | null;
  isSelected?: boolean;
  damageZone?: string;
  additionalZones?: string[];
  severity?: string;
  description?: string;
  statusLabel?: string;
  verificationStatus?: string;
}) {
  const [imgError, setImgError] = useState(false);
  const src = fileUrl(caseId, file, dbEvidenceId);

  return (
    <article
      id={evidenceId ? `evidence-${evidenceId}` : undefined}
      data-evidence-id={evidenceId ?? undefined}
      data-selected={isSelected ? "true" : undefined}
      className={`rounded border overflow-hidden flex flex-col transition-all ${
        isSelected
          ? "border-light-primary ring-2 ring-light-primary bg-light-secondary-container/25"
          : "border-light-outline-variant bg-light-surface-container-low"
      }`}
    >
      <div className="relative bg-light-surface-container h-32 flex items-center justify-center">
        {!imgError ? (
          <img
            src={src}
            alt={`${vehicleLabel} public-sample vehicle damage`}
            className="w-full h-full object-cover"
            onError={() => setImgError(true)}
          />
        ) : (
          <div className="flex flex-col items-center gap-1 text-light-on-surface-variant p-gutter-sm text-center">
            <ImageOff className="w-5 h-5" aria-hidden="true" />
            <span className="font-mono text-mono-sm">Image unavailable offline</span>
          </div>
        )}
        <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-light-inverse-surface/90 text-light-inverse-on-surface font-mono text-[10px]">
          {dbEvidenceId ? "UPLOADED EVIDENCE" : "PUBLIC-SAMPLE IMAGE"}
        </span>
      </div>

      <div className="p-gutter-sm flex flex-col gap-gutter-xs">
        <div className="flex items-center justify-between gap-1">
          <span className="font-mono text-mono-sm font-semibold text-light-on-surface uppercase">
            {vehicleLabel}
          </span>
          <div className="flex items-center gap-1 flex-wrap justify-end">
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-light-secondary-container text-light-on-secondary-container font-mono text-[10px]">
              <Eye className="w-2.5 h-2.5" aria-hidden="true" />
              <span>{statusLabel ?? "OBSERVED"}</span>
            </span>
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-warning-container text-on-warning-container font-mono text-[10px]">
              <ShieldAlert className="w-2.5 h-2.5" aria-hidden="true" />
              <span>{verificationStatus ?? "UNVERIFIED"}</span>
            </span>
          </div>
        </div>

        {damageZone ? (
          <div className="flex flex-wrap items-center gap-1.5 font-mono text-mono-sm">
            <span className="px-1.5 py-0.5 rounded bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface">
              Zone: {damageZone}
              {additionalZones && additionalZones.length > 0
                ? ` (+${additionalZones.join(", ")})`
                : ""}
            </span>
            {severity ? (
              <span className="px-1.5 py-0.5 rounded bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface">
                Severity: {severity}
              </span>
            ) : null}
          </div>
        ) : (
          <span className="font-body text-body-sm text-light-on-surface-variant">
            Awaiting vision observation
          </span>
        )}

        {description ? (
          <p className="font-body text-body-sm text-light-on-surface-variant">
            {description}
          </p>
        ) : null}

        <div className="flex flex-wrap gap-x-2 gap-y-0.5 font-mono text-[10px] text-light-on-surface-variant">
          {evidenceId ? <span>ID: {evidenceId}</span> : null}
          {imageId ? <span>Img: {imageId}</span> : null}
          <span>File: {file}</span>
          {timestamp ? <span>ts: {timestamp}</span> : null}
        </div>
      </div>
    </article>
  );
}

export function EvidencePanel({
  caseId,
  run,
  loading,
  selectedEvidenceId = null,
}: EvidencePanelProps) {
  useEffect(() => {
    if (!selectedEvidenceId) return;
    const el = document.getElementById(`evidence-${selectedEvidenceId}`);
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [selectedEvidenceId]);
  if (loading && !run) {
    return (
      <section
        aria-label="Evidence panel loading"
        className="flex flex-col gap-gutter-md"
      >
        <div className="h-6 w-32 bg-light-surface-container rounded animate-pulse" />
        <div className="h-48 bg-light-surface-container rounded animate-pulse" />
        <div className="h-36 bg-light-surface-container rounded animate-pulse" />
      </section>
    );
  }

  if (!run) {
    return (
      <section
        aria-label="Evidence panel empty"
        className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg flex flex-col gap-gutter-sm"
      >
        <h2 className="font-headline text-title-md text-light-on-surface">
          Case Evidence
        </h2>
        <p className="font-body text-body-sm text-light-on-surface-variant">
          No active run data for {caseId}. Click &ldquo;Run investigation&rdquo; or enable Recorded
          Replay to inspect evidence.
        </p>
      </section>
    );
  }

  const photos = run.case_input?.evidence?.photos ?? [];
  const observations = run.observations ?? [];
  const statements = run.facts?.statements ?? [];
  const measurements = run.case_input?.measurements;
  const insurerRecords = run.case_input?.insurer_records ?? {};
  const dashcamEvents = run.case_input?.dashcam_events ?? [];
  const evidenceRecords = run.evidence_records ?? [];
  const recordById = new Map(evidenceRecords.map((r) => [r.evidence_id, r]));
  const measRecord = recordById.get("ev_meas_skid_1");
  const physRecord = recordById.get("ev_phys_skid_1");

  return (
    <section
      aria-label="Case evidence"
      className="flex flex-col gap-gutter-md"
    >
      {/* Vehicle Photos */}
      <div className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md flex flex-col gap-gutter-sm">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Camera className="w-4 h-4 text-light-primary" aria-hidden="true" />
            <h2 className="font-headline text-title-md text-light-on-surface">
              Vehicle Photos
            </h2>
          </div>
          <span className="font-mono text-mono-sm text-light-on-surface-variant">
            {photos.length} file{photos.length === 1 ? "" : "s"}
          </span>
        </div>

        {photos.length === 0 ? (
          <div className="p-gutter-sm rounded bg-light-surface-container-low border border-dashed border-light-outline-variant font-body text-body-sm text-light-on-surface-variant">
            No vehicle photos supplied for {caseId}.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-gutter-sm">
            {photos.map((photo) => {
              const obs = observations.find(
                (o) => o.vehicle_label === photo.vehicle_label,
              );
              const evId = obs?.evidence_id ?? null;
              return (
                <PhotoCard
                  key={`${photo.vehicle_label}-${photo.file}-${photo.evidence_id ?? "demo"}`}
                  caseId={caseId}
                  file={photo.file}
                  dbEvidenceId={photo.evidence_id}
                  vehicleLabel={photo.vehicle_label}
                  evidenceId={evId}
                  imageId={obs?.image_id}
                  timestamp={obs?.timestamp}
                  isSelected={Boolean(evId && selectedEvidenceId === evId)}
                  damageZone={obs?.damage_zone}
                  additionalZones={obs?.additional_zones}
                  severity={obs?.severity}
                  description={obs?.description}
                  statusLabel={obs?.status_label}
                  verificationStatus={obs?.verification_status}
                />
              );
            })}
          </div>
        )}
      </div>

      {/* FIR Statements */}
      <div className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md flex flex-col gap-gutter-sm">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <FileText className="w-4 h-4 text-light-primary" aria-hidden="true" />
            <h2 className="font-headline text-title-md text-light-on-surface">
              FIR Statements
            </h2>
          </div>
          <span className="px-1.5 py-0.5 rounded bg-light-secondary-container text-light-on-secondary-container font-mono text-[10px]">
            EXTRACTED
          </span>
        </div>

        {statements.length === 0 ? (
          <p className="font-body text-body-sm text-light-on-surface-variant">
            FIR extraction not yet available.
          </p>
        ) : (
          <div className="flex flex-col gap-gutter-sm">
            {statements.map((stmt, idx) => {
              const evId = stmt.evidence_id ?? undefined;
              const rec = evId ? recordById.get(evId) : undefined;
              const isSelected = Boolean(evId && selectedEvidenceId === evId);
              const pageText =
                stmt.page_number != null
                  ? `Page ${stmt.page_number}`
                  : "Unpaged text";
              return (
                <article
                  key={`${stmt.party}-${idx}`}
                  id={evId ? `evidence-${evId}` : undefined}
                  data-evidence-id={evId}
                  data-selected={isSelected ? "true" : undefined}
                  className={`p-gutter-sm rounded border flex flex-col gap-1.5 transition-all ${
                    isSelected
                      ? "border-light-primary ring-2 ring-light-primary bg-light-secondary-container/25"
                      : "bg-light-surface-container-low border-light-outline-variant"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono text-mono-sm font-semibold text-light-on-surface">
                        {stmt.party}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-warning-container/70 text-on-warning-container font-mono text-[10px]">
                        {formatFactNatureBadge(rec?.fact_nature ?? "DRIVER_ALLEGATION")}
                      </span>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-[10px] ${
                        stmt.quote_verified
                          ? "bg-success-container text-on-success-container"
                          : "bg-warning-container text-on-warning-container"
                      }`}
                    >
                      <CheckCircle2 className="w-2.5 h-2.5" aria-hidden="true" />
                      <span>{stmt.quote_verified ? "VERIFIED QUOTE" : "UNVERIFIED QUOTE"}</span>
                    </span>
                  </div>

                  <blockquote className="font-body text-body-sm text-light-on-surface border-l-2 border-light-primary pl-gutter-sm italic">
                    &ldquo;{stmt.source_quote}&rdquo;
                  </blockquote>

                  <div className="flex flex-wrap gap-1.5 font-mono text-mono-sm text-light-on-surface-variant">
                    <span>
                      Speed:{" "}
                      {stmt.claimed_speed_kmh !== null
                        ? `${stmt.claimed_speed_kmh} km/h (${stmt.speed_reference})`
                        : "unstated"}
                    </span>
                    {stmt.own_vehicle_zone ? (
                      <span>• Zone: {stmt.own_vehicle_zone}</span>
                    ) : null}
                  </div>

                  {evId || stmt.source_file ? (
                    <div className="flex flex-wrap gap-x-2 gap-y-0.5 font-mono text-[10px] text-light-on-surface-variant">
                      {evId ? <span>ID: {evId}</span> : null}
                      <span>
                        Source: {stmt.source_file ?? rec?.source_file ?? run.case_input?.evidence?.fir_text_file ?? "inline"} ({pageText})
                      </span>
                      {rec?.record_version ? <span>{rec.record_version}</span> : null}
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Case Demonstration Inputs */}
      <div className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md flex flex-col gap-gutter-sm">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <FlaskConical className="w-4 h-4 text-light-primary" aria-hidden="true" />
            <h2 className="font-headline text-title-md text-light-on-surface">
              {run.case_input?.data_origin === "USER_SUPPLIED"
                ? "User-Supplied Case Inputs"
                : "Synthetic Case Inputs"}
            </h2>
          </div>
          <span className="px-1.5 py-0.5 rounded bg-warning-container text-on-warning-container font-mono text-[10px] uppercase">
            demonstration input
          </span>
        </div>

        <dl className="flex flex-col gap-1.5 font-body text-body-sm">
          <div
            id={measRecord ? `evidence-${measRecord.evidence_id}` : undefined}
            data-evidence-id={measRecord?.evidence_id}
            data-selected={
              measRecord && selectedEvidenceId === measRecord.evidence_id ? "true" : undefined
            }
            className={`p-gutter-xs rounded border flex flex-col gap-0.5 ${
              measRecord && selectedEvidenceId === measRecord.evidence_id
                ? "border-light-primary ring-2 ring-light-primary bg-light-secondary-container/25"
                : "bg-light-surface-container-low border-light-outline-variant"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <dt className="text-light-on-surface-variant flex items-center gap-1.5">
                <span>Skid measurement</span>
                {measRecord ? (
                  <span className="px-1 py-0.5 rounded bg-light-secondary-container text-light-on-secondary-container font-mono text-[10px]">
                    {measRecord.evidence_status}
                  </span>
                ) : null}
              </dt>
              <dd className="font-mono text-mono-sm text-light-on-surface tabular-nums">
                {measurements?.skid_length_m != null
                  ? `${measurements.skid_length_m} m (${measurements.skid_owner ?? "UNSPECIFIED"})`
                  : `Missing (${measurements?.skid_owner ?? "UNSPECIFIED"})`}
              </dd>
            </div>
            {measRecord ? (
              <dd className="font-mono text-[10px] text-light-on-surface-variant">
                ID: {measRecord.evidence_id} • {measRecord.source_location.measurement_id ?? "skid_mark_1"} ({measRecord.source_file})
              </dd>
            ) : null}
          </div>

          {physRecord ? (
            <div
              id={`evidence-${physRecord.evidence_id}`}
              data-evidence-id={physRecord.evidence_id}
              data-selected={selectedEvidenceId === physRecord.evidence_id ? "true" : undefined}
              className={`p-gutter-xs rounded border flex flex-col gap-0.5 ${
                selectedEvidenceId === physRecord.evidence_id
                  ? "border-light-primary ring-2 ring-light-primary bg-light-secondary-container/25"
                  : "bg-light-surface-container-low border-light-outline-variant"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <dt className="text-light-on-surface-variant flex items-center gap-1.5">
                  <span>Physics calculation</span>
                  <span className="px-1 py-0.5 rounded bg-success-container text-on-success-container font-mono text-[10px]">
                    {physRecord.evidence_status}
                  </span>
                </dt>
                <dd className="font-mono text-mono-sm text-light-on-surface">
                  {physRecord.summary}
                </dd>
              </div>
              <dd className="font-mono text-[10px] text-light-on-surface-variant">
                ID: {physRecord.evidence_id} • {physRecord.verification_status}
              </dd>
            </div>
          ) : null}

          <div className="p-gutter-xs rounded bg-light-surface-container-low border border-light-outline-variant flex items-center justify-between gap-2">
            <dt className="text-light-on-surface-variant">Road condition</dt>
            <dd className="font-mono text-mono-sm text-light-on-surface">
              {run.case_input?.road_condition ?? "unstated"}
            </dd>
          </div>

          <div className="p-gutter-xs rounded bg-light-surface-container-low border border-light-outline-variant flex flex-col gap-1">
            <dt className="text-light-on-surface-variant">Insurer records</dt>
            {Object.keys(insurerRecords).length === 0 ? (
              <dd className="font-mono text-mono-sm text-light-on-surface-variant">
                None supplied
              </dd>
            ) : (
              Object.entries(insurerRecords).map(([party, rec]) => {
                const evId = `ev_insurer_${party}`;
                const isSelected = selectedEvidenceId === evId;
                return (
                  <dd
                    key={party}
                    id={`evidence-${evId}`}
                    data-evidence-id={evId}
                    data-selected={isSelected ? "true" : undefined}
                    className={`font-mono text-mono-sm text-light-on-surface rounded px-1 ${
                      isSelected ? "ring-2 ring-light-primary bg-light-secondary-container/25" : ""
                    }`}
                  >
                    {party}: policy {rec.policy_days_before_incident ?? "?"}d prior,{" "}
                    {rec.prior_rear_end_claims_24m ?? 0} prior rear-end claims (24m)
                  </dd>
                );
              })
            )}
          </div>

          <div className="p-gutter-xs rounded bg-light-surface-container-low border border-light-outline-variant flex flex-col gap-1">
            <dt className="text-light-on-surface-variant">Dashcam events</dt>
            {dashcamEvents.length === 0 ? (
              <dd className="font-mono text-mono-sm text-light-on-surface-variant">
                None supplied
              </dd>
            ) : (
              dashcamEvents.map((ev, idx) => {
                const evId = `ev_dashcam_${ev.party}_${idx + 1}`;
                const isSelected = selectedEvidenceId === evId;
                return (
                  <dd
                    key={`${ev.party}-${ev.event}-${idx}`}
                    id={`evidence-${evId}`}
                    data-evidence-id={evId}
                    data-selected={isSelected ? "true" : undefined}
                    className={`font-mono text-mono-sm text-light-on-surface rounded px-1 ${
                      isSelected ? "ring-2 ring-light-primary bg-light-secondary-container/25" : ""
                    }`}
                  >
                    {ev.party}: {ev.event} ({ev.confirmed_by ? `HUMAN VERIFIED: ${ev.confirmed_by}` : "unconfirmed"})
                  </dd>
                );
              })
            )}
          </div>
        </dl>
      </div>
    </section>
  );
}
