import { getWorldBase, type ExportScreenshotPayload } from "./api";

export interface WorldBridgeStatusEvent {
  type:
    | "CRUSHINTEL_3D_READY"
    | "CRUSHINTEL_RECONSTRUCTION_LOADING"
    | "CRUSHINTEL_RECONSTRUCTION_LOADED"
    | "CRUSHINTEL_RECONSTRUCTION_ERROR"
    | "CRUSHINTEL_SCREENSHOTS_CAPTURED";
  caseId?: string;
  embedded?: boolean;
  scenarioType?: string;
  reconstructionStatus?: string;
  supportLevel?: string | null;
  error?: string;
  requestId?: string;
  screenshots?: Array<{
    view_name?: string;
    viewName?: string;
    caption?: string;
    data_url?: string;
    dataUrl?: string;
  }>;
}

export function getWorldOrigin(): string {
  const base = getWorldBase();
  try {
    if (typeof window !== "undefined") {
      return new URL(base, window.location.origin).origin;
    }
    return new URL(base).origin;
  } catch {
    return typeof window !== "undefined" ? window.location.origin : "http://127.0.0.1:5174";
  }
}

export function isAllowedWorldOrigin(origin: string): boolean {
  if (!origin) return false;
  const normalized = new Set<string>([
    getWorldOrigin(),
    "http://127.0.0.1:5174",
    "http://localhost:5174",
    "http://127.0.0.1:5173",
    "http://localhost:5173",
  ]);
  if (typeof window !== "undefined" && window.location?.origin) {
    normalized.add(window.location.origin);
  }
  return normalized.has(origin);
}

export function sendToWorldIframe(
  iframe: HTMLIFrameElement | null,
  message: Record<string, unknown>,
): boolean {
  if (!iframe?.contentWindow) return false;
  try {
    iframe.contentWindow.postMessage(message, getWorldOrigin());
    return true;
  } catch {
    return false;
  }
}

export function requestWorldScreenshots(
  iframe: HTMLIFrameElement | null,
  timeoutMs: number = 6000,
): Promise<ExportScreenshotPayload[]> {
  return new Promise((resolve) => {
    if (typeof window === "undefined" || !iframe?.contentWindow) {
      resolve([]);
      return;
    }

    const requestId = `shot_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const timer = window.setTimeout(() => {
      window.removeEventListener("message", handleMsg);
      resolve([]);
    }, timeoutMs);

    function handleMsg(event: MessageEvent<unknown>) {
      if (!isAllowedWorldOrigin(event.origin)) return;
      const data = event.data as WorldBridgeStatusEvent | null;
      if (
        !data ||
        typeof data !== "object" ||
        data.type !== "CRUSHINTEL_SCREENSHOTS_CAPTURED" ||
        data.requestId !== requestId
      ) {
        return;
      }
      window.clearTimeout(timer);
      window.removeEventListener("message", handleMsg);
      const raw = Array.isArray(data.screenshots) ? data.screenshots : [];
      const mapped: ExportScreenshotPayload[] = raw
        .map((s) => ({
          view_name: s.view_name || s.viewName || "3D View",
          caption: s.caption,
          data_url: s.data_url || s.dataUrl || "",
        }))
        .filter((s) => s.data_url.startsWith("data:image/"));
      resolve(mapped);
    }

    window.addEventListener("message", handleMsg);
    const posted = sendToWorldIframe(iframe, {
      type: "CRUSHINTEL_CAPTURE_SCREENSHOTS",
      requestId,
    });
    if (!posted) {
      window.clearTimeout(timer);
      window.removeEventListener("message", handleMsg);
      resolve([]);
    }
  });
}
