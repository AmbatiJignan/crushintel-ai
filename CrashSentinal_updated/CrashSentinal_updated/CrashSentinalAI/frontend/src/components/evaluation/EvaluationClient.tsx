"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Database,
  RefreshCw,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import { getEvaluation } from "@/lib/api";
import type { EvaluationReport } from "@/lib/types";

export function EvaluationClient() {
  const [report, setReport] = useState<EvaluationReport | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  async function loadEvaluation() {
    setLoading(true);
    setError(null);
    try {
      const data = await getEvaluation(true);
      setReport(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load evaluation report.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadEvaluation();
  }, []);

  return (
    <div className="max-w-[1440px] w-full mx-auto px-gutter-xl py-gutter-lg flex flex-col gap-gutter-lg">
      {/* Page Header */}
      <section className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-light-primary" aria-hidden="true" />
            <h1 className="font-headline text-headline-sm text-light-on-surface">
              Reproducible Evaluation &amp; Benchmarks
            </h1>
          </div>
          <p className="font-body text-body-md text-light-on-surface-variant">
            Evaluates manually verified synthetic FIR texts, manually labelled vehicle photos, and deterministic safety &amp; physics checks.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadEvaluation()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-gutter-md py-gutter-sm rounded bg-light-primary text-light-on-primary font-label text-label-lg hover:bg-light-primary-container disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          <span>{loading ? "Evaluating..." : "Re-run Evaluation"}</span>
        </button>
      </section>

      {error ? (
        <div
          role="alert"
          className="rounded-md border border-light-error/40 bg-light-error-container p-gutter-md text-light-on-error-container font-body text-body-md flex items-center gap-2"
        >
          <XCircle className="w-5 h-5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}

      {loading && !report ? (
        <div className="grid grid-cols-1 md:grid-cols-4 gap-gutter-md">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-24 rounded-md bg-light-surface-container animate-pulse" />
          ))}
        </div>
      ) : null}

      {report ? (
        <>
          {/* Methodology & Separation Notice */}
          <div
            role="note"
            className="rounded-md border border-warning/40 bg-warning-container p-gutter-md flex items-start gap-gutter-sm text-on-warning-container"
          >
            <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="flex flex-col gap-0.5">
              <span className="font-label text-label-md">
                Evaluation Separation Policy ({report.evaluation_mode})
              </span>
              <p className="font-body text-body-sm">{report.separation_notice}</p>
            </div>
          </div>

          {/* Summary KPI Cards */}
          <section
            aria-label="Evaluation summary metrics"
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-md"
          >
            <article className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md flex flex-col gap-1">
              <span className="font-label text-label-sm text-light-on-surface-variant">
                Total Evaluation Cases
              </span>
              <span className="font-headline text-headline-md text-light-on-surface tabular-nums">
                {report.total_cases}
              </span>
              <span className="font-mono text-mono-sm text-light-on-surface-variant">
                {report.passed_cases} passed • {report.failed_cases} failed
              </span>
            </article>

            <article className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md flex flex-col gap-1">
              <span className="font-label text-label-sm text-light-on-surface-variant">
                Passed / Failed Cases
              </span>
              <div className="flex items-baseline gap-2">
                <span className="font-headline text-headline-md text-success tabular-nums">
                  {report.passed_cases}
                </span>
                <span className="font-body text-body-sm text-light-on-surface-variant">/</span>
                <span className="font-headline text-headline-md text-light-error tabular-nums">
                  {report.failed_cases}
                </span>
              </div>
              <span className="font-mono text-mono-sm text-light-on-surface-variant">
                Empirical misses reflect actual cached errors
              </span>
            </article>

            <article className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md flex flex-col gap-1">
              <span className="font-label text-label-sm text-light-on-surface-variant">
                Model Accuracy Benchmarks
              </span>
              <span className="font-headline text-headline-md text-light-primary tabular-nums">
                {report.model_benchmark_passed}/{report.model_benchmark_cases}
              </span>
              <span className="font-mono text-mono-sm text-light-on-surface-variant">
                Synthetic FIR + labelled vehicle photos
              </span>
            </article>

            <article className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md flex flex-col gap-1">
              <span className="font-label text-label-sm text-light-on-surface-variant">
                Deterministic Rule Checks
              </span>
              <span className="font-headline text-headline-md text-light-on-surface tabular-nums">
                {report.deterministic_check_passed}/{report.deterministic_check_cases}
              </span>
              <span className="font-mono text-mono-sm text-light-on-surface-variant">
                Physics, evidence, agent, risk &amp; PDF invariants
              </span>
            </article>
          </section>

          {/* Dataset Composition */}
          <section
            aria-label="Evaluation dataset composition"
            className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md flex flex-col gap-gutter-sm"
          >
            <div className="flex items-center gap-1.5">
              <Database className="w-4 h-4 text-light-primary" aria-hidden="true" />
              <h2 className="font-headline text-title-md text-light-on-surface">
                Evaluation Dataset Composition
              </h2>
            </div>
            <dl className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-gutter-sm font-body text-body-sm">
              <div className="p-gutter-sm rounded bg-light-surface-container-low border border-light-outline-variant">
                <dt className="text-light-on-surface-variant">FIR Texts (Ground Truth)</dt>
                <dd className="font-mono text-mono-sm text-light-on-surface">
                  {report.dataset_composition.fir_sample_count} samples (
                  {Object.entries(report.dataset_composition.fir_languages)
                    .map(([lang, count]) => `${lang}:${count}`)
                    .join(", ")}
                  )
                </dd>
              </div>
              <div className="p-gutter-sm rounded bg-light-surface-container-low border border-light-outline-variant">
                <dt className="text-light-on-surface-variant">Labelled Vehicle Photos</dt>
                <dd className="font-mono text-mono-sm text-light-on-surface">
                  {report.dataset_composition.vision_sample_count} samples (
                  {report.dataset_composition.vision_unclear_count} unclear)
                </dd>
              </div>
              <div className="p-gutter-sm rounded bg-light-surface-container-low border border-light-outline-variant">
                <dt className="text-light-on-surface-variant">Case Fixtures</dt>
                <dd className="font-mono text-mono-sm text-light-on-surface">
                  {report.dataset_composition.case_fixtures.join(", ") || "none"}
                </dd>
              </div>
              <div className="p-gutter-sm rounded bg-light-surface-container-low border border-light-outline-variant">
                <dt className="text-light-on-surface-variant">Ground Truth Files</dt>
                <dd className="font-mono text-[11px] text-light-on-surface break-all">
                  {report.dataset_composition.ground_truth_files.join(", ")}
                </dd>
              </div>
            </dl>
          </section>

          {/* Per-Module Evaluation Results */}
          <section aria-label="Per-module evaluation breakdown" className="flex flex-col gap-gutter-md">
            <h2 className="font-headline text-title-lg text-light-on-surface">
              Per-Module Results
            </h2>
            <div className="grid grid-cols-1 gap-gutter-md">
              {report.categories.map((cat) => (
                <article
                  key={cat.category}
                  className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md flex flex-col gap-gutter-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-headline text-title-md text-light-on-surface">
                        {cat.title}
                      </h3>
                      <span
                        className={`px-2 py-0.5 rounded font-mono text-[10px] ${
                          cat.measurement_type === "MODEL_ACCURACY"
                            ? "bg-light-secondary-container text-light-on-secondary-container"
                            : "bg-light-surface-container text-light-on-surface-variant"
                        }`}
                      >
                        {cat.measurement_type === "MODEL_ACCURACY"
                          ? "MODEL ACCURACY BENCHMARK"
                          : "DETERMINISTIC CHECK"}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 font-mono text-mono-sm">
                      <span className="text-light-on-surface">
                        {cat.passed_cases}/{cat.total_cases} passed
                      </span>
                      {cat.primary_rate_pct !== null ? (
                        <span className="px-2 py-0.5 rounded bg-light-primary text-light-on-primary">
                          {cat.measurement_type === "MODEL_ACCURACY"
                            ? `Accuracy: ${cat.primary_rate_pct.toFixed(1)}%`
                            : `Pass Rate: ${cat.primary_rate_pct.toFixed(1)}%`}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {cat.sub_metrics.length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-xs">
                      {cat.sub_metrics.map((m) => (
                        <div
                          key={m.name}
                          className="p-gutter-xs rounded bg-light-surface-container-low border border-light-outline-variant flex items-center justify-between gap-2 font-mono text-[11px]"
                        >
                          <span className="text-light-on-surface-variant">{m.name}</span>
                          <span className="text-light-on-surface font-semibold shrink-0">
                            {m.hits}/{m.total} ({m.rate_pct.toFixed(1)}%)
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : null}

                  {cat.notes.length > 0 ? (
                    <ul className="font-body text-body-sm text-light-on-surface-variant list-disc pl-5">
                      {cat.notes.map((n, idx) => (
                        <li key={idx}>{n}</li>
                      ))}
                    </ul>
                  ) : null}

                  <details className="pt-1">
                    <summary className="cursor-pointer font-label text-label-sm text-light-primary">
                      View {cat.cases.length} evaluated case(s)
                    </summary>
                    <ul className="mt-2 flex flex-col gap-1">
                      {cat.cases.map((c) => (
                        <li
                          key={c.case_id}
                          className={`p-1.5 rounded border flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] ${
                            c.passed
                              ? "bg-success-container/25 border-success/30 text-light-on-surface"
                              : "bg-light-error-container/35 border-light-error/30 text-light-on-surface"
                          }`}
                        >
                          <span className="flex items-center gap-1.5 font-semibold">
                            {c.passed ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-success shrink-0" aria-hidden="true" />
                            ) : (
                              <XCircle className="w-3.5 h-3.5 text-light-error shrink-0" aria-hidden="true" />
                            )}
                            <span>{c.case_id}</span>
                          </span>
                          <span className="text-light-on-surface-variant">
                            Expected: {c.expected} | Actual: {c.actual}
                            {c.error_category ? ` [${c.error_category}]` : ""}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </details>
                </article>
              ))}
            </div>
          </section>

          {/* Error Categories & Known Limitations */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-md">
            <article className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md flex flex-col gap-gutter-sm">
              <div className="flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-warning" aria-hidden="true" />
                <h2 className="font-headline text-title-md text-light-on-surface">
                  Observed Error Categories
                </h2>
              </div>
              {report.error_categories.length === 0 ? (
                <p className="font-body text-body-sm text-light-on-surface-variant">
                  No error categories observed in this evaluation run.
                </p>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {report.error_categories.map((err) => (
                    <li
                      key={err.code}
                      className="p-gutter-xs rounded bg-light-surface-container-low border border-light-outline-variant flex flex-col gap-0.5"
                    >
                      <div className="flex items-center justify-between gap-2 font-mono text-mono-sm">
                        <span className="font-semibold text-light-on-surface">{err.code}</span>
                        <span className="px-1.5 py-0.5 rounded bg-light-error-container text-light-on-error-container">
                          count={err.count}
                        </span>
                      </div>
                      <span className="font-body text-body-sm text-light-on-surface-variant">
                        {err.description}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </article>

            <article className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md flex flex-col gap-gutter-sm">
              <div className="flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4 text-light-primary" aria-hidden="true" />
                <h2 className="font-headline text-title-md text-light-on-surface">
                  Known Limitations
                </h2>
              </div>
              <ul className="flex flex-col gap-1.5 list-disc pl-5 font-body text-body-sm text-light-on-surface-variant">
                {report.known_limitations.map((lim, idx) => (
                  <li key={idx}>{lim}</li>
                ))}
              </ul>
            </article>
          </section>
        </>
      ) : null}
    </div>
  );
}
