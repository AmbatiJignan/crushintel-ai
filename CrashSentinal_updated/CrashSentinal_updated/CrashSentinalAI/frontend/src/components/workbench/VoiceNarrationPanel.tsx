"use client";

import { useEffect, useRef, useState } from "react";
import {
  Download,
  Pause,
  Play,
  RefreshCw,
  Volume2,
  VolumeX,
} from "lucide-react";
import { audioUrlForCase } from "@/lib/api";
import type { AgentRun } from "@/lib/types";

interface VoiceNarrationPanelProps {
  run: AgentRun;
  isReplayMode: boolean;
  retryingNarration?: boolean;
  narrationError?: string | null;
  onRetryNarration?: () => void;
}

function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function VoiceNarrationPanel({
  run,
  isReplayMode,
  retryingNarration = false,
  narrationError = null,
  onRetryNarration,
}: VoiceNarrationPanelProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState<number>(run.narration?.duration_seconds ?? 0);
  const [playbackError, setPlaybackError] = useState<string | null>(null);

  const narration = run.narration ?? null;
  const isRunRunning = run.status === "RUNNING";
  const status = isRunRunning
    ? "PENDING"
    : narration?.status ?? (run.status === "FAILED" ? "SKIPPED" : "PENDING");

  const resolvedAudioSrc =
    status === "COMPLETED" && narration?.audio_url
      ? audioUrlForCase(run.case_id, narration.audio_url)
      : null;

  useEffect(() => {
    setPlaying(false);
    setCurrentTime(0);
    setPlaybackError(null);
    setDuration(narration?.duration_seconds ?? 0);
  }, [run.case_id, narration?.generated_at, narration?.duration_seconds]);

  async function togglePlay() {
    const el = audioRef.current;
    if (!el || !resolvedAudioSrc) return;
    setPlaybackError(null);
    if (playing) {
      el.pause();
      setPlaying(false);
    } else {
      try {
        await el.play();
        setPlaying(true);
      } catch (err) {
        setPlaying(false);
        setPlaybackError(
          err instanceof Error ? err.message : "Audio playback failed in browser.",
        );
      }
    }
  }

  function handleSeek(nextSeconds: number) {
    const el = audioRef.current;
    if (!el) return;
    el.currentTime = nextSeconds;
    setCurrentTime(nextSeconds);
  }

  const effectiveDuration = duration > 0 ? duration : narration?.duration_seconds ?? 0;

  return (
    <article
      aria-label="AI Voice Investigation Summary"
      className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest shadow-card-subtle p-gutter-md flex flex-col gap-gutter-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Volume2 className="w-4 h-4 text-light-primary" aria-hidden="true" />
          <h2 className="font-headline text-title-md text-light-on-surface tracking-wide uppercase">
            AI VOICE INVESTIGATION SUMMARY
          </h2>
        </div>

        <div className="flex items-center gap-1.5 font-mono text-[10px]">
          <span className="px-1.5 py-0.5 rounded bg-light-primary-soft border border-light-primary/25 text-light-primary">
            Case: {run.case_id}
          </span>
          <span
            className={`px-1.5 py-0.5 rounded border ${
              status === "COMPLETED"
                ? "bg-success-container text-on-success-container border-success/40"
                : status === "FAILED"
                  ? "bg-light-error-container text-light-on-error-container border-light-error/40"
                  : "bg-warning-container text-on-warning-container border-warning/40"
            }`}
          >
            {retryingNarration ? "GENERATING" : status}
          </span>
        </div>
      </div>

      {status === "COMPLETED" && resolvedAudioSrc ? (
        <div className="rounded border border-light-outline-variant bg-light-surface-container-low p-3 flex flex-col gap-2.5">
          <audio
            ref={audioRef}
            src={resolvedAudioSrc}
            preload="metadata"
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration;
              if (Number.isFinite(d) && d > 0) setDuration(d);
            }}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            onEnded={() => setPlaying(false)}
            onPause={() => setPlaying(false)}
            onPlay={() => setPlaying(true)}
            onError={() =>
              setPlaybackError("Unable to load MP3 stream from backend audio endpoint.")
            }
          />

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => void togglePlay()}
              aria-label={playing ? "Pause narration audio" : "Play narration audio"}
              className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-light-primary text-light-on-primary hover:bg-light-primary-container transition-colors shrink-0 cursor-pointer"
            >
              {playing ? (
                <Pause className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Play className="w-4 h-4 ml-0.5" aria-hidden="true" />
              )}
            </button>

            <div className="flex-1 flex flex-col gap-1 min-w-0">
              <label htmlFor={`narration-seek-${run.case_id}`} className="sr-only">
                Audio narration progress
              </label>
              <input
                id={`narration-seek-${run.case_id}`}
                type="range"
                min={0}
                max={effectiveDuration > 0 ? effectiveDuration : 100}
                step={0.1}
                value={Math.min(currentTime, effectiveDuration > 0 ? effectiveDuration : 100)}
                onChange={(e) => handleSeek(Number(e.target.value))}
                className="w-full accent-light-primary cursor-pointer"
              />
              <div className="flex items-center justify-between font-mono text-[11px] text-light-on-surface-variant tabular-nums">
                <span>{formatDuration(currentTime)}</span>
                <span>
                  {narration?.voice ?? "Neural Voice"} • {formatDuration(effectiveDuration)}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-light-outline-variant/60">
            <a
              href={resolvedAudioSrc}
              download={`${run.case_id}_narration.mp3`}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-light-primary/35 bg-light-primary-soft text-light-primary font-mono text-[11px] hover:bg-light-primary/15 transition-colors"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Download Audio</span>
            </a>

            {onRetryNarration ? (
              <button
                type="button"
                onClick={onRetryNarration}
                disabled={isReplayMode || retryingNarration || isRunRunning}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface-variant font-mono text-[11px] hover:text-light-on-surface hover:border-light-primary/50 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3 h-3 ${retryingNarration ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                <span>{retryingNarration ? "Regenerating..." : "Regenerate Audio"}</span>
              </button>
            ) : null}
          </div>

          {playbackError ? (
            <p role="alert" className="font-body text-body-sm text-light-error">
              {playbackError}
            </p>
          ) : null}
        </div>
      ) : (
        <div className="rounded border border-dashed border-light-outline-variant bg-light-surface-container-low p-3 flex flex-col gap-2">
          <div className="flex items-center gap-2 font-body text-body-sm text-light-on-surface-variant">
            <VolumeX className="w-4 h-4 shrink-0 text-warning" aria-hidden="true" />
            <span>
              {isRunRunning
                ? "Audio briefing will generate automatically when the investigation finishes."
                : status === "FAILED"
                  ? "Voice synthesis failed, but all investigation results remain intact."
                  : status === "SKIPPED"
                    ? "Automatic narration was skipped for this run status."
                    : "Audio recording has not been generated for this saved case yet."}
            </span>
          </div>

          {(narrationError || narration?.error) ? (
            <p role="alert" className="font-mono text-[11px] text-light-error">
              {narrationError ?? narration?.error}
            </p>
          ) : null}

          {onRetryNarration && !isRunRunning ? (
            <div>
              <button
                type="button"
                onClick={onRetryNarration}
                disabled={isReplayMode || retryingNarration}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-light-primary text-light-on-primary font-label text-label-sm hover:bg-light-primary-container disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${retryingNarration ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                <span>
                  {retryingNarration
                    ? "Generating audio..."
                    : status === "FAILED"
                      ? "Retry Audio Generation"
                      : "Generate Audio Briefing"}
                </span>
              </button>
            </div>
          ) : null}
        </div>
      )}

      {narration?.script ? (
        <details className="pt-0.5">
          <summary className="cursor-pointer font-mono text-[11px] text-light-secondary select-none">
            View spoken briefing transcript ({narration.script.split(/\s+/).length} words)
          </summary>
          <div className="mt-2 p-2.5 rounded bg-light-surface-container-low border border-light-outline-variant font-body text-body-sm text-light-on-surface-variant whitespace-pre-line leading-relaxed max-h-48 overflow-y-auto">
            {narration.script}
          </div>
        </details>
      ) : null}
    </article>
  );
}
