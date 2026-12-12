"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ApiError,
  exportPdf,
  getReconstruction,
  getRun,
  getUnifiedCases,
  isApiOfflineError,
  resumeRun,
  retryNarration,
  reviewIndicator,
  startRun,
  type ExportScreenshotPayload,
} from "@/lib/api";
import { buildReplaySnapshot, replayFileUrl, sortTraceEntries } from "@/lib/replay";
import type {
  AgentRun,
  DemoCaseInfo,
  ExportReportResponse,
  PlannerMode,
  ReconstructionSummaryPayload,
  ResumeMeasurementRequest,
  ReviewRequest,
} from "@/lib/types";

export const POLL_INTERVAL_MS = 1000;
export const REPLAY_STEP_MS = 700;

const FALLBACK_REPLAY_CASES: DemoCaseInfo[] = [
  { case_id: "CASE_02", title: "Case 02 — Dry Road (Recorded)", has_run: true },
  { case_id: "CASE_03", title: "Case 03 — Dry Road (Recorded)", has_run: true },
];

export interface ResumeHighlights {
  addedStepsFrom: number;
  removedGapIds: string[];
  highlightedFindingIds: string[];
}

export interface UseInvestigationRunResult {
  cases: DemoCaseInfo[];
  selectedCaseId: string;
  selectCase: (caseId: string) => void;
  run: AgentRun | null;
  loading: boolean;
  starting: boolean;
  resuming: boolean;
  reviewingKey: string | null;
  exporting: boolean;
  error: string | null;
  isOffline: boolean;
  isReplayMode: boolean;
  toggleReplayMode: (enabled?: boolean) => void;
  reviewEndpointUnavailable: boolean;
  reviewError: string | null;
  resumeError: string | null;
  exportResult: ExportReportResponse | null;
  exportError: string | null;
  retryingNarration: boolean;
  narrationError: string | null;
  resumeHighlights: ResumeHighlights | null;
  plannerMode: PlannerMode;
  setPlannerMode: (mode: PlannerMode) => void;
  reconstruction: ReconstructionSummaryPayload | null;
  triggerStart: (modeOverride?: PlannerMode) => Promise<void>;
  triggerResume: (payload: ResumeMeasurementRequest) => Promise<boolean>;
  triggerReview: (payload: ReviewRequest) => Promise<boolean>;
  triggerExportPdf: (screenshots?: ExportScreenshotPayload[]) => Promise<ExportReportResponse | null>;
  triggerRetryNarration: () => Promise<AgentRun | null>;
  retry: () => Promise<void>;
}

export function useInvestigationRun(
  initialCaseId: string = "CASE_02",
): UseInvestigationRunResult {
  const [cases, setCases] = useState<DemoCaseInfo[]>([]);
  const [selectedCaseId, setSelectedCaseId] = useState<string>(initialCaseId);
  const [run, setRun] = useState<AgentRun | null>(null);
  const [reconstruction, setReconstruction] = useState<ReconstructionSummaryPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [starting, setStarting] = useState<boolean>(false);
  const [resuming, setResuming] = useState<boolean>(false);
  const [reviewingKey, setReviewingKey] = useState<string | null>(null);
  const [exporting, setExporting] = useState<boolean>(false);

  const [error, setError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState<boolean>(false);
  const [isReplayMode, setIsReplayMode] = useState<boolean>(false);
  const [reviewEndpointUnavailable, setReviewEndpointUnavailable] = useState<boolean>(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const [exportResult, setExportResult] = useState<ExportReportResponse | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [retryingNarration, setRetryingNarration] = useState<boolean>(false);
  const [narrationError, setNarrationError] = useState<string | null>(null);
  const [resumeHighlights, setResumeHighlights] = useState<ResumeHighlights | null>(null);
  const [plannerMode, setPlannerMode] = useState<PlannerMode>("deterministic");

  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const replayTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const mountedRef = useRef<boolean>(true);
  const activeCaseRef = useRef<string>(selectedCaseId);
  const replayModeRef = useRef<boolean>(isReplayMode);

  activeCaseRef.current = selectedCaseId;
  replayModeRef.current = isReplayMode;

  const clearPollTimer = useCallback(() => {
    if (pollTimerRef.current !== null) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const clearReplayTimer = useCallback(() => {
    if (replayTimerRef.current !== null) {
      clearInterval(replayTimerRef.current);
      replayTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearPollTimer();
      clearReplayTimer();
    };
  }, [clearPollTimer, clearReplayTimer]);

  const startRecordedReplay = useCallback(
    async (caseId: string) => {
      clearPollTimer();
      clearReplayTimer();
      setLoading(true);
      setError(null);
      setIsOffline(false);
      setReviewError(null);
      setResumeError(null);
      setExportResult(null);
      setExportError(null);
      setResumeHighlights(null);

      try {
        const res = await fetch(replayFileUrl(caseId), { cache: "no-store" });
        if (!res.ok) {
          throw new Error(`Recorded replay file for ${caseId} could not be loaded.`);
        }
        const fullRun = (await res.json()) as AgentRun;
        if (!mountedRef.current || activeCaseRef.current !== caseId || !replayModeRef.current) {
          return;
        }
        const orderedTrace = sortTraceEntries(fullRun.trace);
        let stepCursor = orderedTrace.length > 0 ? 1 : 0;
        setRun(buildReplaySnapshot(fullRun, stepCursor));
        setLoading(false);

        if (orderedTrace.length > 1) {
          replayTimerRef.current = setInterval(() => {
            if (!mountedRef.current || activeCaseRef.current !== caseId || !replayModeRef.current) {
              clearReplayTimer();
              return;
            }
            stepCursor += 1;
            setRun(buildReplaySnapshot(fullRun, stepCursor));
            if (stepCursor >= orderedTrace.length) {
              clearReplayTimer();
            }
          }, REPLAY_STEP_MS);
        }
      } catch (err) {
        if (!mountedRef.current) return;
        setRun(null);
        setLoading(false);
        setError(err instanceof Error ? err.message : "Failed to load recorded replay.");
      }
    },
    [clearPollTimer, clearReplayTimer],
  );

  const pollRunOnce = useCallback(
    async (caseId: string, showLoadingSpinner: boolean = false) => {
      clearPollTimer();
      if (showLoadingSpinner) {
        setLoading(true);
      }

      try {
        const data = await getRun(caseId);
        if (!mountedRef.current || activeCaseRef.current !== caseId || replayModeRef.current) {
          return;
        }
        setRun(data);
        setError(null);
        setIsOffline(false);
        setLoading(false);

        if (data.status === "RUNNING") {
          setReconstruction(null);
          pollTimerRef.current = setTimeout(() => {
            void pollRunOnce(caseId, false);
          }, POLL_INTERVAL_MS);
        } else if (data.status === "COMPLETED" || data.status === "PARTIAL") {
          try {
            const recon = await getReconstruction(caseId, 10);
            if (mountedRef.current && activeCaseRef.current === caseId) {
              setReconstruction(recon);
            }
          } catch {
            // Optional reconstruction fetch cleanly ignored in unit mocks
          }
        }
      } catch (err) {
        if (!mountedRef.current || activeCaseRef.current !== caseId || replayModeRef.current) {
          return;
        }
        setLoading(false);

        if (err instanceof ApiError && err.status === 404) {
          // Case exists but has no run yet -> IDLE empty state
          setRun(null);
          setError(null);
          setIsOffline(false);
          return;
        }

        if (isApiOfflineError(err)) {
          setIsOffline(true);
          setError("Backend offline");
          return;
        }

        if (err instanceof ApiError && err.status === 409) {
          setError(err.message || "Run state conflict (409). Retry to resync.");
          return;
        }

        setError(err instanceof Error ? err.message : "Failed to load investigation run.");
      }
    },
    [clearPollTimer],
  );

  const loadCasesAndInitialRun = useCallback(
    async (targetCaseId: string) => {
      if (replayModeRef.current) {
        setCases(FALLBACK_REPLAY_CASES);
        await startRecordedReplay(targetCaseId);
        return;
      }

      clearPollTimer();
      clearReplayTimer();
      setLoading(true);
      setError(null);
      setIsOffline(false);

      try {
        const list = await getUnifiedCases();
        if (!mountedRef.current) return;
        setCases(list);
        const resolvedId =
          list.some((c) => c.case_id === targetCaseId) || list.length === 0
            ? targetCaseId
            : list[0].case_id;
        if (resolvedId !== targetCaseId) {
          setSelectedCaseId(resolvedId);
          activeCaseRef.current = resolvedId;
        }
        await pollRunOnce(resolvedId, true);
      } catch (err) {
        if (!mountedRef.current) return;
        setLoading(false);
        if (isApiOfflineError(err)) {
          setIsOffline(true);
          setError("Backend offline");
          setCases(FALLBACK_REPLAY_CASES);
        } else {
          setError(err instanceof Error ? err.message : "Failed to load demo cases.");
        }
      }
    },
    [clearPollTimer, clearReplayTimer, pollRunOnce, startRecordedReplay],
  );

  useEffect(() => {
    void loadCasesAndInitialRun(selectedCaseId);
    // Only run on mount; case switches use selectCase
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectCase = useCallback(
    (caseId: string) => {
      clearPollTimer();
      clearReplayTimer();
      setSelectedCaseId(caseId);
      activeCaseRef.current = caseId;
      setRun(null);
      setReconstruction(null);
      setReviewError(null);
      setResumeError(null);
      setExportResult(null);
      setExportError(null);
      setResumeHighlights(null);

      if (replayModeRef.current) {
        void startRecordedReplay(caseId);
      } else {
        void pollRunOnce(caseId, true);
      }
    },
    [clearPollTimer, clearReplayTimer, pollRunOnce, startRecordedReplay],
  );

  const toggleReplayMode = useCallback(
    (enabled?: boolean) => {
      const next = enabled ?? !replayModeRef.current;
      replayModeRef.current = next;
      setIsReplayMode(next);
      clearPollTimer();
      clearReplayTimer();
      setError(null);
      setIsOffline(false);
      setReviewError(null);
      setResumeError(null);
      setExportResult(null);
      setExportError(null);
      setResumeHighlights(null);

      if (next) {
        if (cases.length === 0) {
          setCases(FALLBACK_REPLAY_CASES);
        }
        const replayTarget =
          activeCaseRef.current === "CASE_03" ? "CASE_03" : "CASE_02";
        if (replayTarget !== activeCaseRef.current) {
          setSelectedCaseId(replayTarget);
          activeCaseRef.current = replayTarget;
        }
        void startRecordedReplay(replayTarget);
      } else {
        void loadCasesAndInitialRun(activeCaseRef.current);
      }
    },
    [cases.length, clearPollTimer, clearReplayTimer, loadCasesAndInitialRun, startRecordedReplay],
  );

  const triggerStart = useCallback(
    async (modeOverride?: PlannerMode) => {
      if (replayModeRef.current) {
        await startRecordedReplay(activeCaseRef.current);
        return;
      }
      const caseId = activeCaseRef.current;
      const effectiveMode = modeOverride ?? plannerMode;
      clearPollTimer();
      setStarting(true);
      setError(null);
      setIsOffline(false);
      setReviewError(null);
      setResumeError(null);
      setExportResult(null);
      setExportError(null);
      setResumeHighlights(null);

      try {
        await startRun(caseId, effectiveMode);
        if (!mountedRef.current || activeCaseRef.current !== caseId) return;
        await pollRunOnce(caseId, false);
      } catch (err) {
        if (!mountedRef.current) return;
        if (isApiOfflineError(err)) {
          setIsOffline(true);
          setError("Backend offline");
        } else {
          setError(err instanceof Error ? err.message : "Failed to start investigation.");
        }
      } finally {
        if (mountedRef.current) {
          setStarting(false);
        }
      }
    },
    [clearPollTimer, plannerMode, pollRunOnce, startRecordedReplay],
  );

  const triggerResume = useCallback(
    async (payload: ResumeMeasurementRequest): Promise<boolean> => {
      if (replayModeRef.current) {
        setResumeError("Resume is unavailable in Recorded Replay mode.");
        return false;
      }
      const caseId = activeCaseRef.current;
      const priorStepCount = run?.trace.length ?? 0;
      const priorGapIds = new Set((run?.gaps ?? []).map((g) => g.gap_id));

      setResuming(true);
      setResumeError(null);
      setExportResult(null);

      try {
        const updated = await resumeRun(caseId, payload);
        if (!mountedRef.current || activeCaseRef.current !== caseId) return false;

        const nextGapIds = new Set(updated.gaps.map((g) => g.gap_id));
        const removedGapIds = [...priorGapIds].filter((id) => !nextGapIds.has(id));
        const highlightedFindingIds = updated.findings
          .filter((f) => f.kind !== "UNKNOWN")
          .map((f) => f.finding_id);

        setResumeHighlights({
          addedStepsFrom: priorStepCount,
          removedGapIds,
          highlightedFindingIds,
        });
        setRun(updated);
        // Re-poll once (or continuously if RUNNING) to confirm persisted state & audit history
        await pollRunOnce(caseId, false);
        return true;
      } catch (err) {
        if (!mountedRef.current) return false;
        if (isApiOfflineError(err)) {
          setIsOffline(true);
          setResumeError("Backend offline");
        } else {
          setResumeError(
            err instanceof Error ? err.message : "Failed to resume investigation.",
          );
        }
        return false;
      } finally {
        if (mountedRef.current) {
          setResuming(false);
        }
      }
    },
    [pollRunOnce, run?.gaps, run?.trace.length],
  );

  const triggerReview = useCallback(async (payload: ReviewRequest): Promise<boolean> => {
    if (replayModeRef.current) {
      setReviewError("Reviewer actions are unavailable in Recorded Replay mode.");
      return false;
    }
    const caseId = activeCaseRef.current;
    const key = `${payload.party}:${payload.indicator_id}`;
    setReviewingKey(key);
    setReviewError(null);

    try {
      const updated = await reviewIndicator(caseId, payload);
      if (!mountedRef.current || activeCaseRef.current !== caseId) return false;
      setRun(updated);
      setExportResult(null);
      return true;
    } catch (err) {
      if (!mountedRef.current) return false;
      if (err instanceof ApiError && err.status === 404) {
        setReviewEndpointUnavailable(true);
        setReviewError("Reviewer endpoint not available");
      } else if (isApiOfflineError(err)) {
        setIsOffline(true);
        setReviewError("Backend offline");
      } else {
        setReviewError(
          err instanceof Error ? err.message : "Failed to submit indicator review.",
        );
      }
      return false;
    } finally {
      if (mountedRef.current) {
        setReviewingKey(null);
      }
    }
  }, []);

  const triggerExportPdf = useCallback(
    async (screenshots?: ExportScreenshotPayload[]): Promise<ExportReportResponse | null> => {
      if (replayModeRef.current) {
        setExportError("PDF export is unavailable in Recorded Replay mode.");
        return null;
      }
      const caseId = activeCaseRef.current;
      setExporting(true);
      setExportError(null);
      try {
        const res = await exportPdf(caseId, screenshots);
        if (!mountedRef.current || activeCaseRef.current !== caseId) return null;
        setExportResult(res);
        return res;
      } catch (err) {
        if (!mountedRef.current) return null;
        if (isApiOfflineError(err)) {
          setIsOffline(true);
          setExportError("Backend offline");
        } else {
          setExportError(err instanceof Error ? err.message : "Failed to export PDF report.");
        }
        return null;
      } finally {
        if (mountedRef.current) {
          setExporting(false);
        }
      }
    },
    [],
  );

  const triggerRetryNarration = useCallback(async (): Promise<AgentRun | null> => {
    if (replayModeRef.current) {
      setNarrationError("Voice narration generation is unavailable in Recorded Replay mode.");
      return null;
    }
    const caseId = activeCaseRef.current;
    setRetryingNarration(true);
    setNarrationError(null);
    try {
      const updated = await retryNarration(caseId);
      if (!mountedRef.current || activeCaseRef.current !== caseId) return null;
      setRun(updated);
      if (updated.narration?.status === "FAILED" && updated.narration.error) {
        setNarrationError(updated.narration.error);
      }
      return updated;
    } catch (err) {
      if (!mountedRef.current) return null;
      if (isApiOfflineError(err)) {
        setIsOffline(true);
        setNarrationError("Backend offline");
      } else {
        setNarrationError(
          err instanceof Error ? err.message : "Failed to generate voice narration.",
        );
      }
      return null;
    } finally {
      if (mountedRef.current) {
        setRetryingNarration(false);
      }
    }
  }, []);

  const retry = useCallback(async () => {
    if (replayModeRef.current) {
      await startRecordedReplay(activeCaseRef.current);
      return;
    }
    if (cases.length === 0) {
      await loadCasesAndInitialRun(activeCaseRef.current);
    } else {
      await pollRunOnce(activeCaseRef.current, true);
    }
  }, [cases.length, loadCasesAndInitialRun, pollRunOnce, startRecordedReplay]);

  return {
    cases,
    selectedCaseId,
    selectCase,
    run,
    loading,
    starting,
    resuming,
    reviewingKey,
    exporting,
    error,
    isOffline,
    isReplayMode,
    toggleReplayMode,
    reviewEndpointUnavailable,
    reviewError,
    resumeError,
    exportResult,
    exportError,
    retryingNarration,
    narrationError,
    resumeHighlights,
    plannerMode,
    setPlannerMode,
    reconstruction,
    triggerStart,
    triggerResume,
    triggerReview,
    triggerExportPdf,
    triggerRetryNarration,
    retry,
  };
}
