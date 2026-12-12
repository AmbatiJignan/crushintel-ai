import type { DbCaseCreatePayload, VehicleModelChoice } from "./types";

export const MAX_TITLE_LEN = 80;
export const MIN_TITLE_LEN = 3;
export const MAX_FIR_TEXT_CHARS = 20_000;
export const MAX_FIR_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
export const MAX_SKID_LENGTH_M = 200;

export interface InsurerDraft {
  policyDays: string;
  priorClaims: string;
}

export interface NewCaseFormState {
  caseTitle: string;
  locationText: string;
  accidentType: string;
  roadType: string;
  weather: string;
  occurredAt: string;
  accidentDescription: string;
  vehicleAModel: VehicleModelChoice;
  vehicleBModel: VehicleModelChoice;
  vehicleANotes: string;
  vehicleBNotes: string;
  roadCondition: "" | "dry" | "wet";
  firMode: "text" | "file";
  firText: string;
  firFile: File | null;
  photoVehicleA: File | null;
  extraPhotosA: File[];
  photoVehicleB: File | null;
  extraPhotosB: File[];
  skidLengthM: string;
  skidOwner: "" | "VEHICLE_A" | "VEHICLE_B";
  insurerDriverA: InsurerDraft;
  insurerDriverB: InsurerDraft;
  dashcamEnabled: boolean;
  dashcamParty: "DRIVER_A" | "DRIVER_B";
  dashcamConfirmedBy: string;
}

export interface NewCaseValidationResult {
  valid: boolean;
  errors: string[];
}

export function hasJpegOrPngMagicBytes(bytes: Uint8Array): boolean {
  const isJpeg =
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff;
  const isPng =
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a;
  return isJpeg || isPng;
}

async function readHeaderBytes(file: File): Promise<Uint8Array | null> {
  if (typeof file.slice !== "function") return null;
  const headerSlice = file.slice(0, 8);
  if (typeof headerSlice.arrayBuffer === "function") {
    const buf = await headerSlice.arrayBuffer();
    return new Uint8Array(buf);
  }
  if (typeof FileReader !== "undefined") {
    return new Promise<Uint8Array | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => {
        resolve(
          reader.result instanceof ArrayBuffer
            ? new Uint8Array(reader.result)
            : null,
        );
      };
      reader.onerror = () => resolve(null);
      reader.readAsArrayBuffer(headerSlice);
    });
  }
  return null;
}

export async function validatePhotoFile(
  file: File,
  label: string,
): Promise<string | null> {
  if (file.size === 0) {
    return `${label} is empty.`;
  }
  if (file.size > MAX_PHOTO_BYTES) {
    return `${label} exceeds the 10 MB size limit.`;
  }
  try {
    const bytes = await readHeaderBytes(file);
    if (bytes) {
      if (!hasJpegOrPngMagicBytes(bytes)) {
        return `${label} must be a valid JPEG or PNG image (checked by file content).`;
      }
      return null;
    }
  } catch {
    // Fallback to MIME check if reading bytes fails
  }
  if (file.type && !["image/jpeg", "image/png"].includes(file.type)) {
    return `${label} must be a JPEG or PNG image.`;
  }
  return null;
}

export function validateFirFile(file: File): string | null {
  const lower = file.name.toLowerCase();
  if (!lower.endsWith(".txt") && !lower.endsWith(".pdf")) {
    return "FIR upload must be a .txt or .pdf file.";
  }
  if (file.size === 0) {
    return "FIR file must not be empty.";
  }
  if (file.size > MAX_FIR_FILE_BYTES) {
    return "FIR file exceeds the 10 MB size limit.";
  }
  return null;
}

function validateNonNegIntPair(
  draft: InsurerDraft,
  partyLabel: string,
): { error: string | null; value: { policy_days_before_incident: number; prior_rear_end_claims_24m: number } | null } {
  const daysRaw = draft.policyDays.trim();
  const claimsRaw = draft.priorClaims.trim();
  if (!daysRaw && !claimsRaw) {
    return { error: null, value: null };
  }
  if (!daysRaw || !claimsRaw) {
    return {
      error: `Enter both policy days and prior rear-end claims for ${partyLabel}, or leave both blank.`,
      value: null,
    };
  }
  if (!/^\d+$/.test(daysRaw) || !/^\d+$/.test(claimsRaw)) {
    return {
      error: `${partyLabel} insurer fields must be whole numbers >= 0.`,
      value: null,
    };
  }
  return {
    error: null,
    value: {
      policy_days_before_incident: Number(daysRaw),
      prior_rear_end_claims_24m: Number(claimsRaw),
    },
  };
}

export async function validateNewCaseForm(
  state: NewCaseFormState,
): Promise<NewCaseValidationResult> {
  const errors: string[] = [];

  const title = state.caseTitle.trim();
  if (title.length < MIN_TITLE_LEN || title.length > MAX_TITLE_LEN) {
    errors.push(`Case title must be between ${MIN_TITLE_LEN} and ${MAX_TITLE_LEN} characters.`);
  }

  if (state.roadCondition !== "dry" && state.roadCondition !== "wet") {
    errors.push("Road condition is required (dry or wet).");
  }

  if (state.firMode === "text") {
    const trimmedFir = state.firText.trim();
    if (!trimmedFir) {
      errors.push("FIR statement text is required.");
    } else if (state.firText.length > MAX_FIR_TEXT_CHARS) {
      errors.push(`FIR text must be at most ${MAX_FIR_TEXT_CHARS.toLocaleString()} characters.`);
    }
  } else {
    if (!state.firFile) {
      errors.push("Select a .txt FIR file to upload.");
    } else {
      const firErr = validateFirFile(state.firFile);
      if (firErr) errors.push(firErr);
    }
  }

  if (state.photoVehicleA) {
    const errA = await validatePhotoFile(state.photoVehicleA, "Vehicle A photo");
    if (errA) errors.push(errA);
  }
  for (const extraA of state.extraPhotosA) {
    const errExtra = await validatePhotoFile(extraA, `Vehicle A photo (${extraA.name})`);
    if (errExtra) errors.push(errExtra);
  }
  if (state.photoVehicleB) {
    const errB = await validatePhotoFile(state.photoVehicleB, "Vehicle B photo");
    if (errB) errors.push(errB);
  }
  for (const extraB of state.extraPhotosB) {
    const errExtra = await validatePhotoFile(extraB, `Vehicle B photo (${extraB.name})`);
    if (errExtra) errors.push(errExtra);
  }

  const skidRaw = state.skidLengthM.trim();
  if (skidRaw) {
    const num = Number(skidRaw);
    if (!Number.isFinite(num) || num <= 0 || num > MAX_SKID_LENGTH_M) {
      errors.push(`Skid length must be > 0 and <= ${MAX_SKID_LENGTH_M} metres.`);
    }
    if (state.skidOwner !== "VEHICLE_A" && state.skidOwner !== "VEHICLE_B") {
      errors.push("Skid owner (VEHICLE_A or VEHICLE_B) is required when skid length is provided.");
    }
  }

  const insA = validateNonNegIntPair(state.insurerDriverA, "DRIVER_A");
  if (insA.error) errors.push(insA.error);
  const insB = validateNonNegIntPair(state.insurerDriverB, "DRIVER_B");
  if (insB.error) errors.push(insB.error);

  if (state.dashcamEnabled) {
    const enteredBy = state.dashcamConfirmedBy.trim();
    if (enteredBy.length < 2 || enteredBy.length > 40) {
      errors.push("Dashcam 'Entered by' name must be between 2 and 40 characters.");
    }
  }

  return { valid: errors.length === 0, errors };
}

export function buildNewCaseFormData(state: NewCaseFormState): FormData {
  const fd = new FormData();
  fd.append("case_title", state.caseTitle.trim());
  fd.append("road_condition", state.roadCondition);

  if (state.firMode === "text") {
    fd.append("fir_text", state.firText.trim());
  } else if (state.firFile) {
    fd.append("fir_file", state.firFile);
  }

  if (state.photoVehicleA) {
    fd.append("photo_vehicle_a", state.photoVehicleA);
  }
  if (state.photoVehicleB) {
    fd.append("photo_vehicle_b", state.photoVehicleB);
  }

  const skidRaw = state.skidLengthM.trim();
  if (skidRaw) {
    fd.append("skid_length_m", skidRaw);
    if (state.skidOwner) {
      fd.append("skid_owner", state.skidOwner);
    }
  } else if (state.skidOwner) {
    fd.append("skid_owner", state.skidOwner);
  }

  const insurerPayload: Record<string, { policy_days_before_incident: number; prior_rear_end_claims_24m: number }> = {};
  const insA = validateNonNegIntPair(state.insurerDriverA, "DRIVER_A");
  if (insA.value) insurerPayload.DRIVER_A = insA.value;
  const insB = validateNonNegIntPair(state.insurerDriverB, "DRIVER_B");
  if (insB.value) insurerPayload.DRIVER_B = insB.value;
  if (Object.keys(insurerPayload).length > 0) {
    fd.append("insurer_records", JSON.stringify(insurerPayload));
  }

  if (state.dashcamEnabled) {
    fd.append(
      "dashcam_events",
      JSON.stringify([
        {
          party: state.dashcamParty,
          event: "abrupt_stop_no_hazard",
          confirmed_by: state.dashcamConfirmedBy.trim(),
        },
      ]),
    );
  }

  return fd;
}

export function buildDbCasePayload(state: NewCaseFormState): DbCaseCreatePayload {
  const title = state.caseTitle.trim();
  const loc = state.locationText.trim() || title;
  const descParts = [
    state.accidentDescription.trim() || title,
    state.vehicleANotes.trim() ? `Vehicle A notes: ${state.vehicleANotes.trim()}` : "",
    state.vehicleBNotes.trim() ? `Vehicle B notes: ${state.vehicleBNotes.trim()}` : "",
  ].filter(Boolean);

  const skidRaw = state.skidLengthM.trim();
  const skidNum = skidRaw ? Number(skidRaw) : null;

  return {
    accident_type: state.accidentType.trim() || "vehicle_collision",
    location_text: loc,
    road_condition: state.roadCondition || "dry",
    status: "OPEN",
    data_origin: "USER_UPLOADED",
    accident_description: descParts.join("\n"),
    occurred_at: state.occurredAt.trim() || null,
    road_type: state.roadType.trim() || null,
    weather: state.weather.trim() || (state.roadCondition === "wet" ? "rain" : "clear"),
    vehicle_a_model: state.vehicleAModel,
    vehicle_b_model: state.vehicleBModel,
    skid_length_m: skidNum && Number.isFinite(skidNum) ? skidNum : null,
    skid_owner: state.skidOwner || null,
  };
}
