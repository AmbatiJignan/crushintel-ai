import type {
  AgentRunState,
  CaseCreateInput,
  CaseDetail,
  DemoCaseInfo,
  EvidenceLabel,
  EvidenceResponse,
  ExportPdfResponse,
  ReconstructionPayload,
  ScreenshotCapture,
} from '../types/reconstruction';

export const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000'
).replace(/\/+$/, '');

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 0, code = 'API_ERROR') {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const url = path.startsWith('http') ? path : `${API_BASE_URL}${path}`;
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: {
        ...(init?.body && !(init.body instanceof FormData)
          ? { 'Content-Type': 'application/json' }
          : {}),
        ...init?.headers,
      },
    });
  } catch (err) {
    throw new ApiError(
      err instanceof Error
        ? `Cannot reach CRUSHINTEL backend at ${API_BASE_URL}: ${err.message}`
        : `Cannot reach CRUSHINTEL backend at ${API_BASE_URL}`,
      0,
      'NETWORK_UNREACHABLE',
    );
  }

  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    const errObj =
      parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    const message =
      typeof errObj.message === 'string'
        ? errObj.message
        : typeof errObj.detail === 'string'
          ? errObj.detail
          : `Request failed with HTTP ${response.status}`;
    const code =
      typeof errObj.error_code === 'string' ? errObj.error_code : `HTTP_${response.status}`;
    throw new ApiError(message, response.status, code);
  }

  return parsed as T;
}

export async function checkBackendHealth(): Promise<{ online: boolean; error?: string }> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 20000);
  try {
    const resp = await fetch(`${API_BASE_URL}/api/cases`, { signal: controller.signal });
    if (!resp.ok) {
      return { online: false, error: `HTTP ${resp.status}` };
    }
    return { online: true };
  } catch (err) {
    return {
      online: false,
      error: err instanceof Error ? err.message : 'Backend unreachable',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export function listCases(): Promise<CaseDetail[]> {
  return requestJson<CaseDetail[]>('/api/cases');
}

export function getCase(caseId: string | number): Promise<CaseDetail> {
  return requestJson<CaseDetail>(`/api/cases/${encodeURIComponent(String(caseId))}`);
}

export function createCase(payload: CaseCreateInput): Promise<CaseDetail> {
  return requestJson<CaseDetail>('/api/cases', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export interface LabeledUploadFile {
  file: File;
  label: EvidenceLabel;
}

function uploadSingleEvidence(
  caseId: string | number,
  item: LabeledUploadFile,
  onFileProgress?: (fraction: number) => void,
): Promise<EvidenceResponse> {
  const formData = new FormData();
  formData.append('file', item.file);
  formData.append('label', item.label);

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_BASE_URL}/api/cases/${encodeURIComponent(String(caseId))}/evidence`);

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onFileProgress) {
        onFileProgress(ev.loaded / Math.max(1, ev.total));
      }
    };

    xhr.onload = () => {
      let data: Record<string, unknown> | null = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        data = null;
      }
      if (xhr.status >= 200 && xhr.status < 300 && data) {
        resolve(data as unknown as EvidenceResponse);
        return;
      }
      const msg =
        (data && typeof data.message === 'string' && data.message) ||
        `Upload failed for ${item.file.name} (HTTP ${xhr.status})`;
      const code =
        (data && typeof data.error_code === 'string' && data.error_code) ||
        `HTTP_${xhr.status}`;
      reject(new ApiError(msg, xhr.status, code));
    };

    xhr.onerror = () => {
      reject(
        new ApiError(
          `Network error uploading ${item.file.name} to ${API_BASE_URL}`,
          0,
          'NETWORK_UPLOAD_ERROR',
        ),
      );
    };

    xhr.send(formData);
  });
}

export async function uploadEvidenceFiles(
  caseId: string | number,
  items: LabeledUploadFile[],
  onProgress?: (percent: number) => void,
): Promise<EvidenceResponse[]> {
  const results: EvidenceResponse[] = [];
  const total = Math.max(1, items.length);
  for (let i = 0; i < items.length; i++) {
    const uploaded = await uploadSingleEvidence(caseId, items[i], (frac) => {
      onProgress?.(Math.round(((i + frac) / total) * 100));
    });
    results.push(uploaded);
    onProgress?.(Math.round(((i + 1) / total) * 100));
  }
  return results;
}

export function updateEvidenceLabel(
  caseId: string | number,
  evidenceId: number,
  label: EvidenceLabel,
): Promise<EvidenceResponse> {
  return requestJson<EvidenceResponse>(
    `/api/cases/${encodeURIComponent(String(caseId))}/evidence/${evidenceId}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ label }),
    },
  );
}

export function startCaseRun(
  caseId: string | number,
): Promise<{ case_id: string; run_id: string; status: string; message?: string }> {
  return requestJson(`/api/cases/${encodeURIComponent(String(caseId))}/start`, {
    method: 'POST',
  });
}

export function startDemoRun(
  caseId: string,
): Promise<{ case_id: string; run_id: string; status: string; message?: string }> {
  return requestJson(`/api/runs/${encodeURIComponent(caseId)}/start`, {
    method: 'POST',
  });
}

export function getRunStatus(caseId: string): Promise<AgentRunState> {
  return requestJson<AgentRunState>(`/api/runs/${encodeURIComponent(caseId)}`);
}

export async function pollRunUntilSettled(
  caseId: string,
  onProgress?: (state: AgentRunState) => void,
  timeoutMs = 90000,
  signal?: AbortSignal,
): Promise<AgentRunState> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (signal?.aborted) {
      throw new ApiError('Investigation request cancelled by user.', 499, 'REQUEST_CANCELLED');
    }
    const state = await getRunStatus(caseId);
    if (signal?.aborted) {
      throw new ApiError('Investigation request cancelled by user.', 499, 'REQUEST_CANCELLED');
    }
    onProgress?.(state);
    if (state.status === 'COMPLETED' || state.status === 'FAILED') {
      return state;
    }
    await new Promise((r) => window.setTimeout(r, 700));
  }
  throw new ApiError('Investigation timed out waiting for backend completion.', 504, 'RUN_TIMEOUT');
}

export function getReconstruction(
  caseId: string,
  durationS = 10,
  signal?: AbortSignal,
): Promise<ReconstructionPayload> {
  return requestJson<ReconstructionPayload>(
    `/api/runs/${encodeURIComponent(caseId)}/reconstruction?duration_s=${durationS}`,
    signal ? { signal } : undefined,
  );
}

export function resumeMeasurement(
  caseId: string,
  skidLengthM: number,
  skidOwner: 'DRIVER_A' | 'DRIVER_B',
): Promise<AgentRunState> {
  return requestJson<AgentRunState>(`/api/runs/${encodeURIComponent(caseId)}/resume`, {
    method: 'POST',
    body: JSON.stringify({ skid_length_m: skidLengthM, skid_owner: skidOwner }),
  });
}

export function reviewIndicator(
  caseId: string,
  indicatorId: string,
  decision: 'ACCEPTED' | 'REJECTED',
  reviewerNote = '',
): Promise<AgentRunState> {
  return requestJson<AgentRunState>(`/api/runs/${encodeURIComponent(caseId)}/review`, {
    method: 'POST',
    body: JSON.stringify({
      indicator_id: indicatorId,
      decision,
      reviewer_note: reviewerNote,
    }),
  });
}

export function exportPdfReport(
  caseId: string,
  screenshots: ScreenshotCapture[],
): Promise<ExportPdfResponse> {
  return requestJson<ExportPdfResponse>(
    `/api/runs/${encodeURIComponent(caseId)}/export-pdf`,
    {
      method: 'POST',
      body: JSON.stringify({ screenshots }),
    },
  );
}

export function listDemoCases(): Promise<DemoCaseInfo[]> {
  return requestJson<DemoCaseInfo[]>('/api/demo-cases');
}

export function resolveBackendUrl(pathOrUrl: string | null | undefined): string | null {
  if (!pathOrUrl) return null;
  if (pathOrUrl.startsWith('http://') || pathOrUrl.startsWith('https://')) {
    return pathOrUrl;
  }
  return `${API_BASE_URL}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;
}
