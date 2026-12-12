import type {
  AgentRun,
  ApiErrorPayload,
  CreatedDemoCaseResponse,
  DbCaseCreatePayload,
  DbCaseDetail,
  DbCaseUpdatePayload,
  DbEvidenceFile,
  DemoCaseInfo,
  EvaluationReport,
  ExportReportResponse,
  PlannerMode,
  ReconstructionSummaryPayload,
  ReportSummaryItem,
  ResumeMeasurementRequest,
  ReviewRequest,
  StartRunResponse,
} from "./types";

const DEFAULT_API_BASE = "http://127.0.0.1:8000";
const DEFAULT_3D_WORLD_BASE = "http://127.0.0.1:5174";
const DEFAULT_TIMEOUT_MS = 45000;

export function getApiBase(): string {
  const raw = process.env.NEXT_PUBLIC_API_BASE?.trim();
  const base = raw && raw.length > 0 ? raw : DEFAULT_API_BASE;
  return base.replace(/\/+$/, "");
}

export function getWorldBase(): string {
  const raw = process.env.NEXT_PUBLIC_3D_WORLD_URL?.trim();
  const base = raw && raw.length > 0 ? raw : DEFAULT_3D_WORLD_BASE;
  return base.replace(/\/+$/, "");
}

export interface WorldEmbedUrlOptions {
  caseId?: string;
  durationS?: 8 | 9 | 10;
}

export function buildWorldEmbedUrl(options: WorldEmbedUrlOptions = {}): string {
  const params = new URLSearchParams();
  params.set("embed", "1");
  if (options.caseId && options.caseId.trim()) {
    params.set("caseId", options.caseId.trim());
  }
  if (options.durationS) {
    params.set("duration", String(options.durationS));
  }
  return `${getWorldBase()}/?${params.toString()}`;
}

export class ApiError extends Error {
  readonly status: number;
  readonly errorCode: string;
  readonly isNetworkError: boolean;
  readonly isTimeout: boolean;

  constructor(options: {
    status: number;
    errorCode: string;
    message: string;
    isNetworkError?: boolean;
    isTimeout?: boolean;
  }) {
    super(options.message);
    this.name = "ApiError";
    this.status = options.status;
    this.errorCode = options.errorCode;
    this.isNetworkError = Boolean(options.isNetworkError);
    this.isTimeout = Boolean(options.isTimeout);
  }
}

export function isApiOfflineError(err: unknown): boolean {
  return err instanceof ApiError && (err.isNetworkError || err.isTimeout);
}

async function parseErrorBody(response: Response): Promise<ApiErrorPayload | null> {
  try {
    const data = (await response.json()) as Partial<ApiErrorPayload> | null;
    if (
      data &&
      typeof data === "object" &&
      typeof data.error_code === "string" &&
      typeof data.message === "string"
    ) {
      return { error_code: data.error_code, message: data.message };
    }
    return null;
  } catch {
    return null;
  }
}

async function requestJson<T>(
  path: string,
  init?: RequestInit,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const headers = new Headers(init?.headers);
  if (init?.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  try {
    const response = await fetch(`${getApiBase()}${path}`, {
      ...init,
      headers,
      signal: controller.signal,
      cache: "no-store",
    });

    if (!response.ok) {
      const parsed = await parseErrorBody(response);
      throw new ApiError({
        status: response.status,
        errorCode: parsed?.error_code ?? `HTTP_${response.status}`,
        message: parsed?.message ?? `Request failed with status ${response.status}.`,
      });
    }

    return (await response.json()) as T;
  } catch (err) {
    if (err instanceof ApiError) {
      throw err;
    }
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new ApiError({
        status: 0,
        errorCode: "REQUEST_TIMEOUT",
        message: `Backend request timed out after ${Math.round(timeoutMs / 1000)} seconds.`,
        isNetworkError: true,
        isTimeout: true,
      });
    }
    throw new ApiError({
      status: 0,
      errorCode: "BACKEND_OFFLINE",
      message: "Backend temporarily unreachable (if free-tier cloud hosting is waking up, wait ~30–50 seconds and retry).",
      isNetworkError: true,
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function listDbCases(): Promise<DbCaseDetail[]> {
  return requestJson<DbCaseDetail[]>("/api/cases");
}

export async function getDbCase(caseRef: string): Promise<DbCaseDetail> {
  return requestJson<DbCaseDetail>(`/api/cases/${encodeURIComponent(caseRef)}`);
}

export async function createDbCase(payload: DbCaseCreatePayload): Promise<DbCaseDetail> {
  return requestJson<DbCaseDetail>("/api/cases", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateDbCase(
  caseRef: string,
  payload: DbCaseUpdatePayload,
): Promise<DbCaseDetail> {
  return requestJson<DbCaseDetail>(`/api/cases/${encodeURIComponent(caseRef)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function deleteDbCase(caseRef: string): Promise<{ deleted: boolean; case_number: string }> {
  return requestJson<{ deleted: boolean; case_number: string }>(
    `/api/cases/${encodeURIComponent(caseRef)}`,
    { method: "DELETE" },
  );
}

export async function uploadCaseEvidence(
  caseRef: string,
  file: File,
  label: "vehicle_a" | "vehicle_b" | "scene" | "document",
): Promise<DbEvidenceFile> {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("label", label);
  return requestJson<DbEvidenceFile>(
    `/api/cases/${encodeURIComponent(caseRef)}/evidence`,
    { method: "POST", body: fd },
    60000,
  );
}

export async function listCaseEvidence(caseRef: string): Promise<DbEvidenceFile[]> {
  return requestJson<DbEvidenceFile[]>(`/api/cases/${encodeURIComponent(caseRef)}/evidence`);
}

export async function getDemoCases(): Promise<DemoCaseInfo[]> {
  return requestJson<DemoCaseInfo[]>("/api/demo-cases");
}

export function dbCaseToInfo(c: DbCaseDetail): DemoCaseInfo {
  const completedStages = new Set(["RECONSTRUCTION_READY", "NEEDS_REVIEW", "COMPLETED"]);
  const hasRun = completedStages.has((c.pipeline_stage || "").toUpperCase());
  return {
    case_id: c.case_number,
    db_id: c.id,
    title: `${c.accident_type.replace(/_/g, " ")} — ${c.location_text}`,
    has_run: hasRun,
    data_origin: c.evidence_files.length > 0 ? "USER_UPLOADED" : c.data_origin,
    location_text: c.location_text,
    accident_type: c.accident_type,
    road_condition: c.road_condition,
    road_type: c.road_type,
    weather: c.weather,
    pipeline_stage: c.pipeline_stage,
    evidence_count: c.evidence_files.length,
    vehicle_a_model: c.vehicle_a_model,
    vehicle_b_model: c.vehicle_b_model,
    occurred_at: c.occurred_at,
  };
}

/**
 * Unified case registry fetching SQLite DB cases (`CI-2026-XXXX`) + fixture cases (`CASE_02`, etc.).
 * Preserves compatibility if a unit-test fetch mock only stubs `/api/demo-cases`.
 */
export async function getUnifiedCases(): Promise<DemoCaseInfo[]> {
  const [dbRes, demoRes] = await Promise.allSettled([listDbCases(), getDemoCases()]);

  if (dbRes.status === "rejected" && demoRes.status === "rejected") {
    throw demoRes.reason ?? dbRes.reason;
  }

  const dbCases = dbRes.status === "fulfilled" ? dbRes.value.map(dbCaseToInfo) : [];
  const seen = new Set(dbCases.map((c) => c.case_id));
  const demoCases =
    demoRes.status === "fulfilled"
      ? demoRes.value.filter((d) => !seen.has(d.case_id))
      : [];

  return [...dbCases, ...demoCases];
}

export async function createDemoCase(
  formData: FormData,
): Promise<CreatedDemoCaseResponse> {
  return requestJson<CreatedDemoCaseResponse>("/api/demo-cases", {
    method: "POST",
    body: formData,
  });
}

export async function startRun(
  caseId: string,
  plannerMode?: PlannerMode,
): Promise<StartRunResponse> {
  const query = plannerMode
    ? `?planner_mode=${encodeURIComponent(plannerMode)}`
    : "";
  return requestJson<StartRunResponse>(
    `/api/runs/${encodeURIComponent(caseId)}/start${query}`,
    { method: "POST" },
  );
}

export async function getRun(caseId: string): Promise<AgentRun> {
  return requestJson<AgentRun>(`/api/runs/${encodeURIComponent(caseId)}`);
}

export async function getReconstruction(
  caseId: string,
  durationS: 8 | 9 | 10 = 10,
): Promise<ReconstructionSummaryPayload> {
  return requestJson<ReconstructionSummaryPayload>(
    `/api/runs/${encodeURIComponent(caseId)}/reconstruction?duration_s=${durationS}`,
    undefined,
    45000,
  );
}

export async function resumeRun(
  caseId: string,
  payload: ResumeMeasurementRequest,
): Promise<AgentRun> {
  return requestJson<AgentRun>(`/api/runs/${encodeURIComponent(caseId)}/resume`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function reviewIndicator(
  caseId: string,
  payload: ReviewRequest,
): Promise<AgentRun> {
  return requestJson<AgentRun>(`/api/runs/${encodeURIComponent(caseId)}/review`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export interface ExportScreenshotPayload {
  view_name: string;
  caption?: string;
  data_url: string;
}

export async function exportPdf(
  caseId: string,
  screenshots?: ExportScreenshotPayload[],
): Promise<ExportReportResponse> {
  return requestJson<ExportReportResponse>(
    `/api/runs/${encodeURIComponent(caseId)}/export-pdf`,
    screenshots && screenshots.length > 0
      ? { method: "POST", body: JSON.stringify({ screenshots }) }
      : { method: "POST" },
    60000,
  );
}

export async function listReports(caseId?: string): Promise<ReportSummaryItem[]> {
  const q = caseId && caseId.trim() ? `?case_id=${encodeURIComponent(caseId.trim())}` : "";
  return requestJson<ReportSummaryItem[]>(`/api/reports${q}`);
}

export async function listReportsSafely(caseId?: string): Promise<ReportSummaryItem[]> {
  try {
    return await listReports(caseId);
  } catch {
    return [];
  }
}

export function uploadedEvidenceFileUrl(caseRef: string | number, evidenceId: number): string {
  return `${getApiBase()}/api/cases/${encodeURIComponent(String(caseRef))}/evidence/${evidenceId}/file`;
}

export function fileUrl(
  caseId: string,
  filePathOrName: string,
  evidenceId?: number | null,
): string {
  if (typeof evidenceId === "number" && evidenceId > 0) {
    return uploadedEvidenceFileUrl(caseId, evidenceId);
  }
  const segments = filePathOrName.split(/[\\/]/).filter(Boolean);
  const name = segments.length > 0 ? segments[segments.length - 1] : filePathOrName;
  return `${getApiBase()}/api/demo-cases/${encodeURIComponent(caseId)}/files/${encodeURIComponent(name)}`;
}

export async function getEvaluation(cacheOnly: boolean = true): Promise<EvaluationReport> {
  return requestJson<EvaluationReport>(
    `/api/evaluation?cache_only=${cacheOnly ? "true" : "false"}`,
    undefined,
    20000,
  );
}

export async function retryNarration(caseId: string): Promise<AgentRun> {
  return requestJson<AgentRun>(
    `/api/runs/${encodeURIComponent(caseId)}/narrate`,
    { method: "POST" },
    45000,
  );
}

export function audioUrlForCase(caseId: string, audioUrl?: string | null): string {
  if (audioUrl && (audioUrl.startsWith("http://") || audioUrl.startsWith("https://"))) {
    return audioUrl;
  }
  if (audioUrl && audioUrl.startsWith("/")) {
    return `${getApiBase()}${audioUrl}`;
  }
  return `${getApiBase()}/api/runs/${encodeURIComponent(caseId)}/audio`;
}

export function reportDownloadUrl(downloadPathOrId: string): string {
  if (downloadPathOrId.startsWith("http://") || downloadPathOrId.startsWith("https://")) {
    return downloadPathOrId;
  }
  if (downloadPathOrId.startsWith("/")) {
    return `${getApiBase()}${downloadPathOrId}`;
  }
  return `${getApiBase()}/api/reports/${encodeURIComponent(downloadPathOrId)}/download`;
}
