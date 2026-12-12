"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  FileText,
  FlaskConical,
  Info,
  PlusCircle,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import {
  createDbCase,
  isApiOfflineError,
  uploadCaseEvidence,
} from "@/lib/api";
import {
  buildDbCasePayload,
  validateFirFile,
  validateNewCaseForm,
  validatePhotoFile,
  type NewCaseFormState,
} from "@/lib/caseFormValidation";

const INITIAL_STATE: NewCaseFormState = {
  caseTitle: "",
  locationText: "",
  accidentType: "rear_end",
  roadType: "highway",
  weather: "clear",
  occurredAt: "",
  accidentDescription: "",
  vehicleAModel: "toyota_fortuner",
  vehicleBModel: "mercedes_gls_580",
  vehicleANotes: "",
  vehicleBNotes: "",
  roadCondition: "",
  firMode: "text",
  firText: "",
  firFile: null,
  photoVehicleA: null,
  extraPhotosA: [],
  photoVehicleB: null,
  extraPhotosB: [],
  skidLengthM: "",
  skidOwner: "",
  insurerDriverA: { policyDays: "", priorClaims: "" },
  insurerDriverB: { policyDays: "", priorClaims: "" },
  dashcamEnabled: false,
  dashcamParty: "DRIVER_B",
  dashcamConfirmedBy: "",
};

export function NewCaseForm() {
  const router = useRouter();
  const [form, setForm] = useState<NewCaseFormState>(INITIAL_STATE);
  const [previewA, setPreviewA] = useState<string | null>(null);
  const [previewB, setPreviewB] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [backendError, setBackendError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [uploadProgress, setUploadProgress] = useState<string | null>(null);
  const [dragTarget, setDragTarget] = useState<"fir" | "photoVehicleA" | "photoVehicleB" | null>(null);

  useEffect(() => {
    return () => {
      if (previewA) URL.revokeObjectURL(previewA);
    };
  }, [previewA]);

  useEffect(() => {
    return () => {
      if (previewB) URL.revokeObjectURL(previewB);
    };
  }, [previewB]);

  async function handlePhotoFilesChange(
    slot: "photoVehicleA" | "photoVehicleB",
    files: File[],
  ) {
    setBackendError(null);
    if (files.length === 0) {
      if (slot === "photoVehicleA") {
        setForm((prev) => ({ ...prev, photoVehicleA: null, extraPhotosA: [] }));
        setPreviewA(null);
      } else {
        setForm((prev) => ({ ...prev, photoVehicleB: null, extraPhotosB: [] }));
        setPreviewB(null);
      }
      return;
    }

    const label = slot === "photoVehicleA" ? "Vehicle A photo" : "Vehicle B photo";
    for (const file of files) {
      const err = await validatePhotoFile(file, label);
      if (err) {
        setValidationErrors([err]);
        return;
      }
    }
    setValidationErrors([]);

    const [primary, ...rest] = files;
    const objectUrl =
      typeof URL.createObjectURL === "function" ? URL.createObjectURL(primary) : null;
    if (slot === "photoVehicleA") {
      setForm((prev) => ({ ...prev, photoVehicleA: primary, extraPhotosA: rest }));
      setPreviewA(objectUrl);
    } else {
      setForm((prev) => ({ ...prev, photoVehicleB: primary, extraPhotosB: rest }));
      setPreviewB(objectUrl);
    }
  }

  function handleFirFileChange(file: File | null) {
    setBackendError(null);
    if (!file) {
      setForm((prev) => ({ ...prev, firFile: null }));
      return;
    }
    const err = validateFirFile(file);
    if (err) {
      setValidationErrors([err]);
      return;
    }
    setValidationErrors([]);
    setForm((prev) => ({ ...prev, firFile: file }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setBackendError(null);

    const check = await validateNewCaseForm(form);
    if (!check.valid) {
      setValidationErrors(check.errors);
      return;
    }
    setValidationErrors([]);
    setSubmitting(true);
    setUploadProgress("Creating case in authoritative SQLite database...");

    try {
      const payload = buildDbCasePayload(form);
      const created = await createDbCase(payload);

      const uploads: Array<{ file: File; label: "vehicle_a" | "vehicle_b" | "document" }> = [];
      if (form.photoVehicleA) uploads.push({ file: form.photoVehicleA, label: "vehicle_a" });
      for (const extraA of form.extraPhotosA) uploads.push({ file: extraA, label: "vehicle_a" });
      if (form.photoVehicleB) uploads.push({ file: form.photoVehicleB, label: "vehicle_b" });
      for (const extraB of form.extraPhotosB) uploads.push({ file: extraB, label: "vehicle_b" });

      if (form.firMode === "file" && form.firFile) {
        uploads.push({ file: form.firFile, label: "document" });
      } else if (form.firText.trim()) {
        const firBlob = new File([form.firText.trim()], "fir_statement.txt", {
          type: "text/plain",
        });
        uploads.push({ file: firBlob, label: "document" });
      }

      for (let i = 0; i < uploads.length; i++) {
        setUploadProgress(`Uploading ${uploads[i].label} evidence (${i + 1}/${uploads.length})...`);
        await uploadCaseEvidence(created.case_number, uploads[i].file, uploads[i].label);
      }

      router.push(`/workbench?caseId=${encodeURIComponent(created.case_number)}`);
    } catch (err) {
      if (isApiOfflineError(err)) {
        setBackendError("Backend offline. Start the FastAPI server and try again.");
      } else {
        setBackendError(err instanceof Error ? err.message : "Failed to create case.");
      }
    } finally {
      setSubmitting(false);
      setUploadProgress(null);
    }
  }

  return (
    <div className="max-w-[960px] w-full mx-auto px-gutter-xl py-gutter-xl flex flex-col gap-gutter-lg">
      <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
        <div className="flex flex-col gap-1">
          <Link
            href="/cases"
            className="inline-flex items-center gap-1 font-label text-label-sm text-light-primary hover:underline self-start"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Back to Case Registry</span>
          </Link>
          <h1 className="font-headline text-headline-lg text-light-on-surface">
            New Accident Investigation Case
          </h1>
        </div>
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-warning-container text-on-warning-container font-mono text-mono-sm border border-warning/30">
          <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
          <span>USER-SUPPLIED EVIDENCE</span>
        </span>
      </div>

      {/* Required Privacy / Consent Notice */}
      <div
        role="note"
        className="rounded-md border border-warning/40 bg-warning-container/40 p-gutter-md flex items-start gap-gutter-sm text-on-warning-container"
      >
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-warning" aria-hidden="true" />
        <p className="font-body text-body-md">
          Use synthetic or consented data only. Do not upload real names, plates or personal records.
        </p>
      </div>

      {validationErrors.length > 0 ? (
        <div
          role="alert"
          className="rounded-md border border-light-error/40 bg-light-error-container p-gutter-md text-light-on-error-container flex flex-col gap-1"
        >
          <span className="font-label text-label-lg">Please fix the following errors:</span>
          <ul className="list-disc pl-5 font-body text-body-sm">
            {validationErrors.map((err, idx) => (
              <li key={idx}>{err}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {backendError ? (
        <div
          role="alert"
          className="rounded-md border border-light-error/40 bg-light-error-container p-gutter-md text-light-on-error-container font-body text-body-md"
        >
          {backendError}
        </div>
      ) : null}

      <form
        noValidate
        onSubmit={(e) => void handleSubmit(e)}
        className="flex flex-col gap-gutter-lg"
      >
        {/* Case Metadata */}
        <section className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg flex flex-col gap-gutter-md">
          <h2 className="font-headline text-title-md text-light-on-surface">
            Accident &amp; Scene Details
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-gutter-md">
            <div className="md:col-span-2 flex flex-col gap-1">
              <label
                htmlFor="case-title-input"
                className="font-label text-label-sm text-light-on-surface"
              >
                Case title (3–80 chars)
              </label>
              <input
                id="case-title-input"
                type="text"
                maxLength={80}
                value={form.caseTitle}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, caseTitle: e.target.value }))
                }
                placeholder="e.g. NH-16 Rear-End Collision Case"
                className="px-3 py-2 rounded border border-light-outline-variant bg-light-surface font-body text-body-md text-light-on-surface"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor="road-condition-select"
                className="font-label text-label-sm text-light-on-surface"
              >
                Road condition (required)
              </label>
              <select
                id="road-condition-select"
                value={form.roadCondition}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    roadCondition: e.target.value as "" | "dry" | "wet",
                  }))
                }
                className="px-3 py-2 rounded border border-light-outline-variant bg-light-surface font-body text-body-md text-light-on-surface"
              >
                <option value="">Select road condition...</option>
                <option value="dry">Dry</option>
                <option value="wet">Wet</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-gutter-md">
            <div className="md:col-span-2 flex flex-col gap-1">
              <label htmlFor="location-text-input" className="font-label text-label-sm text-light-on-surface">
                Accident location
              </label>
              <input
                id="location-text-input"
                type="text"
                value={form.locationText}
                onChange={(e) => setForm((prev) => ({ ...prev, locationText: e.target.value }))}
                placeholder="e.g. NH-16 Straight Corridor Junction"
                className="px-3 py-2 rounded border border-light-outline-variant bg-light-surface font-body text-body-md text-light-on-surface"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="accident-type-select" className="font-label text-label-sm text-light-on-surface">
                Accident type
              </label>
              <select
                id="accident-type-select"
                value={form.accidentType}
                onChange={(e) => setForm((prev) => ({ ...prev, accidentType: e.target.value }))}
                className="px-3 py-2 rounded border border-light-outline-variant bg-light-surface font-body text-body-md text-light-on-surface"
              >
                <option value="rear_end">Rear-End Collision</option>
                <option value="head_on">Head-On / Frontal</option>
                <option value="side_impact">Side Impact / T-Bone</option>
                <option value="sideswipe">Sideswipe / Lane Change</option>
                <option value="intersection_collision">Intersection Collision</option>
                <option value="vehicle_collision">General Vehicle Collision</option>
              </select>
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="road-type-select" className="font-label text-label-sm text-light-on-surface">
                Road geometry
              </label>
              <select
                id="road-type-select"
                value={form.roadType}
                onChange={(e) => setForm((prev) => ({ ...prev, roadType: e.target.value }))}
                className="px-3 py-2 rounded border border-light-outline-variant bg-light-surface font-body text-body-md text-light-on-surface"
              >
                <option value="highway">Highway Corridor</option>
                <option value="straight_urban">Straight Urban Arterial</option>
                <option value="curved_urban">Curved Ring Road</option>
                <option value="four_way">Four-Way Intersection</option>
                <option value="roundabout">Roundabout</option>
                <option value="hill">Hill / Sloping Drive</option>
                <option value="parking">Parking Plaza</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-gutter-md">
            <div className="flex flex-col gap-1">
              <label htmlFor="weather-select" className="font-label text-label-sm text-light-on-surface">
                Weather &amp; lighting
              </label>
              <select
                id="weather-select"
                value={form.weather}
                onChange={(e) => setForm((prev) => ({ ...prev, weather: e.target.value }))}
                className="px-3 py-2 rounded border border-light-outline-variant bg-light-surface font-body text-body-md text-light-on-surface"
              >
                <option value="clear">Clear Daylight</option>
                <option value="rain">Light Rain</option>
                <option value="heavy_rain">Heavy Rain</option>
                <option value="fog">Fog / Low Visibility</option>
                <option value="night">Night</option>
              </select>
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="occurred-at-input" className="font-label text-label-sm text-light-on-surface">
                Date &amp; time (optional)
              </label>
              <input
                id="occurred-at-input"
                type="text"
                value={form.occurredAt}
                onChange={(e) => setForm((prev) => ({ ...prev, occurredAt: e.target.value }))}
                placeholder="2026-12-11 08:45"
                className="px-3 py-2 rounded border border-light-outline-variant bg-light-surface font-mono text-mono-sm text-light-on-surface"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="accident-desc-input" className="font-label text-label-sm text-light-on-surface">
                Accident narrative
              </label>
              <input
                id="accident-desc-input"
                type="text"
                value={form.accidentDescription}
                onChange={(e) => setForm((prev) => ({ ...prev, accidentDescription: e.target.value }))}
                placeholder="e.g. Mercedes hit Fortuner rear bumper..."
                className="px-3 py-2 rounded border border-light-outline-variant bg-light-surface font-body text-body-md text-light-on-surface"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md pt-1">
            <div className="p-3 rounded border border-light-outline-variant bg-light-surface-container-low flex flex-col gap-2">
              <label htmlFor="vehicle-a-model" className="font-label text-label-sm text-light-on-surface">
                Vehicle A (3D Asset)
              </label>
              <select
                id="vehicle-a-model"
                value={form.vehicleAModel}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    vehicleAModel: e.target.value as "toyota_fortuner" | "mercedes_gls_580",
                  }))
                }
                className="px-2.5 py-1.5 rounded border border-light-outline-variant bg-light-surface font-mono text-mono-sm"
              >
                <option value="toyota_fortuner">Toyota Fortuner Legender 4x4</option>
                <option value="mercedes_gls_580">Mercedes-Benz GLS 580 4MATIC</option>
              </select>
              <input
                type="text"
                value={form.vehicleANotes}
                onChange={(e) => setForm((prev) => ({ ...prev, vehicleANotes: e.target.value }))}
                placeholder="Optional color / ID / damage note"
                className="px-2.5 py-1.5 rounded border border-light-outline-variant bg-light-surface font-body text-body-sm"
              />
            </div>

            <div className="p-3 rounded border border-light-outline-variant bg-light-surface-container-low flex flex-col gap-2">
              <label htmlFor="vehicle-b-model" className="font-label text-label-sm text-light-on-surface">
                Vehicle B (3D Asset)
              </label>
              <select
                id="vehicle-b-model"
                value={form.vehicleBModel}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    vehicleBModel: e.target.value as "toyota_fortuner" | "mercedes_gls_580",
                  }))
                }
                className="px-2.5 py-1.5 rounded border border-light-outline-variant bg-light-surface font-mono text-mono-sm"
              >
                <option value="mercedes_gls_580">Mercedes-Benz GLS 580 4MATIC</option>
                <option value="toyota_fortuner">Toyota Fortuner Legender 4x4</option>
              </select>
              <input
                type="text"
                value={form.vehicleBNotes}
                onChange={(e) => setForm((prev) => ({ ...prev, vehicleBNotes: e.target.value }))}
                placeholder="Optional color / ID / damage note"
                className="px-2.5 py-1.5 rounded border border-light-outline-variant bg-light-surface font-body text-body-sm"
              />
            </div>
          </div>
        </section>

        {/* FIR Statement */}
        <section className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg flex flex-col gap-gutter-md">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <FileText className="w-4 h-4 text-light-primary" aria-hidden="true" />
              <h2 className="font-headline text-title-md text-light-on-surface">
                FIR Statement
              </h2>
            </div>

            <div className="inline-flex rounded border border-light-outline-variant overflow-hidden">
              <button
                type="button"
                aria-pressed={form.firMode === "text"}
                onClick={() =>
                  setForm((prev) => ({ ...prev, firMode: "text", firFile: null }))
                }
                className={`px-3 py-1 font-label text-label-sm ${
                  form.firMode === "text"
                    ? "bg-light-primary text-light-on-primary"
                    : "bg-light-surface text-light-on-surface"
                }`}
              >
                Paste FIR text
              </button>
              <button
                type="button"
                aria-pressed={form.firMode === "file"}
                onClick={() =>
                  setForm((prev) => ({ ...prev, firMode: "file", firText: "" }))
                }
                className={`px-3 py-1 font-label text-label-sm ${
                  form.firMode === "file"
                    ? "bg-light-primary text-light-on-primary"
                    : "bg-light-surface text-light-on-surface"
                }`}
              >
                Upload .txt / .pdf file
              </button>
            </div>
          </div>

          {form.firMode === "text" ? (
            <div className="flex flex-col gap-1">
              <label
                htmlFor="fir-text-input"
                className="font-label text-label-sm text-light-on-surface"
              >
                FIR text (max 20,000 chars)
              </label>
              <textarea
                id="fir-text-input"
                rows={4}
                maxLength={20000}
                value={form.firText}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, firText: e.target.value }))
                }
                placeholder="Paste synthetic or consented FIR statement text..."
                className="w-full px-3 py-2 rounded border border-light-outline-variant bg-light-surface font-body text-body-md text-light-on-surface"
              />
            </div>
          ) : (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragTarget("fir");
              }}
              onDragLeave={() => setDragTarget(null)}
              onDrop={(e) => {
                e.preventDefault();
                setDragTarget(null);
                const dropped = e.dataTransfer?.files?.[0] ?? null;
                if (dropped) handleFirFileChange(dropped);
              }}
              className={`rounded-md border-2 border-dashed p-4 flex flex-col gap-2 transition-colors ${
                dragTarget === "fir"
                  ? "border-light-primary bg-light-primary-soft"
                  : "border-light-outline-variant bg-light-surface-container-low"
              }`}
            >
              <label
                htmlFor="fir-file-input"
                className="font-label text-label-sm text-light-on-surface"
              >
                FIR .txt or .pdf file (max 10 MB) — Drag &amp; drop or choose file
              </label>
              <input
                id="fir-file-input"
                type="file"
                accept=".txt,.pdf,text/plain,application/pdf"
                onChange={(e) => handleFirFileChange(e.target.files?.[0] ?? null)}
                className="font-body text-body-sm text-light-on-surface"
              />
              {form.firFile ? (
                <div className="flex items-center justify-between gap-2 font-mono text-mono-sm text-light-primary">
                  <span>
                    Selected: {form.firFile.name} ({form.firFile.size} bytes)
                  </span>
                  <button
                    type="button"
                    onClick={() => handleFirFileChange(null)}
                    className="text-light-error hover:underline text-xs"
                  >
                    Remove
                  </button>
                </div>
              ) : null}
            </div>
          )}
        </section>

        {/* Vehicle Photos (Multi-photo supported per vehicle) */}
        <section className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg flex flex-col gap-gutter-md">
          <div className="flex items-center gap-1.5">
            <Camera className="w-4 h-4 text-light-primary" aria-hidden="true" />
            <h2 className="font-headline text-title-md text-light-on-surface">
              Vehicle Photos (Supports Multiple Angles, JPEG/PNG/JFIF, max 10 MB each)
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
            {(
              [
                {
                  id: "photo-vehicle-a",
                  slot: "photoVehicleA" as const,
                  label: "Vehicle A photo",
                  file: form.photoVehicleA,
                  extras: form.extraPhotosA,
                  preview: previewA,
                },
                {
                  id: "photo-vehicle-b",
                  slot: "photoVehicleB" as const,
                  label: "Vehicle B photo",
                  file: form.photoVehicleB,
                  extras: form.extraPhotosB,
                  preview: previewB,
                },
              ] as const
            ).map((item) => (
              <div
                key={item.id}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragTarget(item.slot);
                }}
                onDragLeave={() => setDragTarget(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragTarget(null);
                  const dropped = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : [];
                  if (dropped.length > 0) void handlePhotoFilesChange(item.slot, dropped);
                }}
                className={`p-gutter-sm rounded border-2 border-dashed flex flex-col gap-gutter-sm transition-colors ${
                  dragTarget === item.slot
                    ? "border-light-primary bg-light-primary-soft"
                    : "border-light-outline-variant bg-light-surface-container-low"
                }`}
              >
                <label
                  htmlFor={item.id}
                  className="font-label text-label-sm text-light-on-surface"
                >
                  {item.label}
                </label>
                <span className="font-mono text-[10px] text-light-on-surface-variant">
                  Drag &amp; drop one or more JPEG/PNG photos here or browse
                </span>
                <input
                  id={item.id}
                  type="file"
                  multiple
                  accept=".jpg,.jpeg,.jfif,.png,image/jpeg,image/png"
                  onChange={(e) =>
                    void handlePhotoFilesChange(
                      item.slot,
                      e.target.files ? Array.from(e.target.files) : [],
                    )
                  }
                  className="font-body text-body-sm text-light-on-surface"
                />

                {item.file ? (
                  <div className="flex flex-col gap-1">
                    {item.preview ? (
                      <img
                        src={item.preview}
                        alt={`${item.label} preview`}
                        className="w-full h-32 object-cover rounded border border-light-outline-variant"
                      />
                    ) : null}
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-mono-sm text-light-on-surface-variant truncate">
                        {item.file.name}
                        {item.extras.length > 0 ? ` (+${item.extras.length} more)` : ""}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handlePhotoFilesChange(item.slot, [])}
                        className="inline-flex items-center gap-1 font-label text-label-sm text-light-error hover:underline"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Remove</span>
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </section>

        {/* Skid Measurement */}
        <section className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg flex flex-col gap-gutter-md">
          <h2 className="font-headline text-title-md text-light-on-surface">
            Scene Skid Measurement (Optional)
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
            <div className="flex flex-col gap-1">
              <label
                htmlFor="new-skid-length"
                className="font-label text-label-sm text-light-on-surface"
              >
                Skid length (m, &gt; 0 and &le; 200)
              </label>
              <input
                id="new-skid-length"
                type="number"
                step="0.1"
                min="0.1"
                max="200"
                value={form.skidLengthM}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, skidLengthM: e.target.value }))
                }
                placeholder="e.g. 18.0"
                className="px-3 py-2 rounded border border-light-outline-variant bg-light-surface font-mono text-mono-sm text-light-on-surface"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor="new-skid-owner"
                className="font-label text-label-sm text-light-on-surface"
              >
                Skid owner (required if skid length is entered)
              </label>
              <select
                id="new-skid-owner"
                value={form.skidOwner}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    skidOwner: e.target.value as "" | "VEHICLE_A" | "VEHICLE_B",
                  }))
                }
                className="px-3 py-2 rounded border border-light-outline-variant bg-light-surface font-mono text-mono-sm text-light-on-surface"
              >
                <option value="">None / Unconfirmed</option>
                <option value="VEHICLE_A">VEHICLE_A</option>
                <option value="VEHICLE_B">VEHICLE_B</option>
              </select>
            </div>
          </div>
        </section>

        {/* Insurer Records & Dashcam Demonstration Inputs */}
        <section className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg flex flex-col gap-gutter-md">
          <div className="flex items-center gap-1.5">
            <FlaskConical className="w-4 h-4 text-light-primary" aria-hidden="true" />
            <h2 className="font-headline text-title-md text-light-on-surface">
              Insurer Records &amp; Dashcam Events (Optional Demonstration Inputs)
            </h2>
          </div>

          <div
            role="note"
            className="p-gutter-sm rounded bg-light-secondary-container/60 text-light-on-secondary-container flex items-center gap-gutter-xs font-body text-body-sm"
          >
            <Info className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Insurer records and dashcam events are demonstration inputs entered by you.</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
            <fieldset className="p-gutter-sm rounded border border-light-outline-variant bg-light-surface-container-low flex flex-col gap-gutter-sm">
              <legend className="px-1 font-mono text-mono-sm font-semibold text-light-on-surface">
                DRIVER_A Insurer Record
              </legend>
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="driver-a-policy-days"
                  className="font-label text-label-sm text-light-on-surface"
                >
                  Policy days before incident (&ge; 0)
                </label>
                <input
                  id="driver-a-policy-days"
                  type="number"
                  min="0"
                  step="1"
                  value={form.insurerDriverA.policyDays}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      insurerDriverA: {
                        ...prev.insurerDriverA,
                        policyDays: e.target.value,
                      },
                    }))
                  }
                  className="px-2 py-1.5 rounded border border-light-outline-variant bg-light-surface font-mono text-mono-sm"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="driver-a-prior-claims"
                  className="font-label text-label-sm text-light-on-surface"
                >
                  Prior rear-end claims (24m, &ge; 0)
                </label>
                <input
                  id="driver-a-prior-claims"
                  type="number"
                  min="0"
                  step="1"
                  value={form.insurerDriverA.priorClaims}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      insurerDriverA: {
                        ...prev.insurerDriverA,
                        priorClaims: e.target.value,
                      },
                    }))
                  }
                  className="px-2 py-1.5 rounded border border-light-outline-variant bg-light-surface font-mono text-mono-sm"
                />
              </div>
            </fieldset>

            <fieldset className="p-gutter-sm rounded border border-light-outline-variant bg-light-surface-container-low flex flex-col gap-gutter-sm">
              <legend className="px-1 font-mono text-mono-sm font-semibold text-light-on-surface">
                DRIVER_B Insurer Record
              </legend>
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="driver-b-policy-days"
                  className="font-label text-label-sm text-light-on-surface"
                >
                  Policy days before incident (&ge; 0)
                </label>
                <input
                  id="driver-b-policy-days"
                  type="number"
                  min="0"
                  step="1"
                  value={form.insurerDriverB.policyDays}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      insurerDriverB: {
                        ...prev.insurerDriverB,
                        policyDays: e.target.value,
                      },
                    }))
                  }
                  className="px-2 py-1.5 rounded border border-light-outline-variant bg-light-surface font-mono text-mono-sm"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="driver-b-prior-claims"
                  className="font-label text-label-sm text-light-on-surface"
                >
                  Prior rear-end claims (24m, &ge; 0)
                </label>
                <input
                  id="driver-b-prior-claims"
                  type="number"
                  min="0"
                  step="1"
                  value={form.insurerDriverB.priorClaims}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      insurerDriverB: {
                        ...prev.insurerDriverB,
                        priorClaims: e.target.value,
                      },
                    }))
                  }
                  className="px-2 py-1.5 rounded border border-light-outline-variant bg-light-surface font-mono text-mono-sm"
                />
              </div>
            </fieldset>
          </div>

          <div className="p-gutter-sm rounded border border-light-outline-variant bg-light-surface-container-low flex flex-col gap-gutter-sm">
            <label className="inline-flex items-center gap-2 font-label text-label-lg text-light-on-surface cursor-pointer">
              <input
                type="checkbox"
                checked={form.dashcamEnabled}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, dashcamEnabled: e.target.checked }))
                }
                className="w-4 h-4 accent-light-primary"
              />
              <span>Abrupt stop without hazard lights (dashcam event)</span>
            </label>

            {form.dashcamEnabled ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-sm">
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="dashcam-party"
                    className="font-label text-label-sm text-light-on-surface"
                  >
                    Party
                  </label>
                  <select
                    id="dashcam-party"
                    value={form.dashcamParty}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        dashcamParty: e.target.value as "DRIVER_A" | "DRIVER_B",
                      }))
                    }
                    className="px-2 py-1.5 rounded border border-light-outline-variant bg-light-surface font-mono text-mono-sm"
                  >
                    <option value="DRIVER_B">DRIVER_B</option>
                    <option value="DRIVER_A">DRIVER_A</option>
                  </select>
                </div>
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="dashcam-entered-by"
                    className="font-label text-label-sm text-light-on-surface"
                  >
                    Entered by (2–40 chars)
                  </label>
                  <input
                    id="dashcam-entered-by"
                    type="text"
                    maxLength={40}
                    value={form.dashcamConfirmedBy}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        dashcamConfirmedBy: e.target.value,
                      }))
                    }
                    placeholder="e.g. reviewer_demo"
                    className="px-2 py-1.5 rounded border border-light-outline-variant bg-light-surface font-body text-body-sm"
                  />
                </div>
              </div>
            ) : null}
          </div>
        </section>

        {submitting ? (
          <div className="rounded border border-light-primary/35 bg-light-primary-soft p-3 flex flex-col gap-1.5">
            <div className="flex items-center justify-between font-mono text-[11px] text-light-primary">
              <span>{uploadProgress ?? "Saving case & evidence to FastAPI SQLite..."}</span>
              <span>Authoritative DB</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-light-surface-container overflow-hidden">
              <div className="h-full w-2/3 bg-light-primary rounded-full" />
            </div>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-end gap-gutter-sm">
          <Link
            href="/workbench"
            className="px-gutter-lg py-gutter-sm rounded border border-light-outline-variant bg-light-surface-container-lowest font-label text-label-lg text-light-on-surface hover:bg-light-surface-container-low"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-1.5 px-gutter-xl py-gutter-sm rounded bg-light-primary text-light-on-primary font-label text-label-lg hover:bg-light-primary-container disabled:opacity-50 disabled:cursor-not-allowed transition-colors duration-state-change"
          >
            <PlusCircle className="w-4 h-4" aria-hidden="true" />
            <span>{submitting ? "Creating case..." : "Create case — Ready to investigate"}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
