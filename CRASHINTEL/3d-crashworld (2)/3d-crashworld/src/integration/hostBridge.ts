import type { ReconstructionCameraViewId } from '../reconstruction/ReconstructionCameraController';
import type { ScreenshotCapture } from '../types/reconstruction';

export type HostToWorldMessage =
  | {
      type: 'CRUSHINTEL_LOAD_CASE';
      caseId: string;
      durationS?: 8 | 9 | 10;
    }
  | {
      type: 'CRUSHINTEL_SET_CAMERA';
      view: ReconstructionCameraViewId;
    }
  | {
      type: 'CRUSHINTEL_SET_TIME';
      timeS?: number;
      playing?: boolean;
    }
  | {
      type: 'CRUSHINTEL_CAPTURE_SCREENSHOTS';
      requestId: string;
    };

export type WorldToHostMessage =
  | {
      type: 'CRUSHINTEL_3D_READY';
      embedded: boolean;
    }
  | {
      type: 'CRUSHINTEL_RECONSTRUCTION_LOADING';
      caseId: string;
    }
  | {
      type: 'CRUSHINTEL_RECONSTRUCTION_LOADED';
      caseId: string;
      scenarioType: string;
      reconstructionStatus: string;
      supportLevel: string | null;
    }
  | {
      type: 'CRUSHINTEL_RECONSTRUCTION_ERROR';
      caseId: string;
      error: string;
      code?: string;
    }
  | {
      type: 'CRUSHINTEL_SCREENSHOTS_CAPTURED';
      requestId: string;
      screenshots: ScreenshotCapture[];
    };

export function getAllowedParentOrigins(): Set<string> {
  const allowed = new Set<string>([
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://localhost:5174',
    'http://127.0.0.1:5174',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
  ]);
  if (typeof window !== 'undefined' && window.location?.origin) {
    allowed.add(window.location.origin);
  }
  const extra = import.meta.env.VITE_PARENT_ORIGIN;
  if (typeof extra === 'string' && extra.trim()) {
    for (const part of extra.split(',')) {
      const clean = part.trim();
      if (clean) allowed.add(clean);
    }
  }
  return allowed;
}

export function isAllowedParentOrigin(origin: string): boolean {
  if (!origin) return false;
  return getAllowedParentOrigins().has(origin);
}

export function postToParentHost(
  message: WorldToHostMessage,
  targetOrigin?: string | null,
): void {
  if (typeof window === 'undefined' || !window.parent || window.parent === window) {
    return;
  }
  const origin =
    targetOrigin && isAllowedParentOrigin(targetOrigin)
      ? targetOrigin
      : '*';
  window.parent.postMessage(message, origin);
}
