import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { EvaluationClient } from "@/components/evaluation/EvaluationClient";
import type { EvaluationReport } from "@/lib/types";

function makeSampleEvaluationReport(): EvaluationReport {
  return {
    generated_at: "2026-12-11T11:00:00Z",
    evaluation_mode: "CACHE_ONLY_REPRODUCIBLE",
    total_cases: 39,
    passed_cases: 34,
    failed_cases: 5,
    model_benchmark_cases: 17,
    model_benchmark_passed: 12,
    deterministic_check_cases: 22,
    deterministic_check_passed: 22,
    dataset_composition: {
      fir_sample_count: 6,
      fir_languages: { en: 4, hi: 1, te: 1 },
      vision_sample_count: 11,
      vision_unclear_count: 1,
      case_fixtures: ["case_02.json", "case_03.json"],
      ground_truth_files: [
        "backend/data/evaluation/fir_ground_truth.json",
        "backend/data/vision_samples/labels.json",
      ],
    },
    categories: [
      {
        category: "DOCUMENT_EXTRACTION",
        title: "1. Document Extraction (Multilingual FIR Benchmark + Guardrails)",
        measurement_type: "MODEL_ACCURACY",
        total_cases: 9,
        passed_cases: 9,
        failed_cases: 0,
        primary_rate_pct: 100.0,
        sub_metrics: [
          { name: "Party Attribution Accuracy", hits: 12, total: 12, rate_pct: 100.0, kind: "MODEL_ACCURACY" },
          { name: "Telugu FIR Sample Accuracy", hits: 1, total: 1, rate_pct: 100.0, kind: "MODEL_ACCURACY" },
        ],
        error_categories: {},
        cases: [
          {
            case_id: "fir_en_before_braking",
            passed: true,
            check_kind: "MODEL_BENCHMARK",
            expected: "party/speed/ref/unit/quote/lang (en)",
            actual: "Matched ground truth",
            error_category: null,
            details: "statements=2, cached=True",
          },
        ],
        notes: ["Evaluated 6 synthetic FIR ground-truth files across EN/HI/TE."],
      },
      {
        category: "VISION_ANALYSIS",
        title: "2. Vision Analysis (Labelled Photo Benchmark)",
        measurement_type: "MODEL_ACCURACY",
        total_cases: 11,
        passed_cases: 6,
        failed_cases: 5,
        primary_rate_pct: 81.8,
        sub_metrics: [
          { name: "Primary Damage Zone Exact Accuracy", hits: 9, total: 11, rate_pct: 81.8, kind: "MODEL_ACCURACY" },
          { name: "Severity Exact Match", hits: 7, total: 11, rate_pct: 63.6, kind: "MODEL_ACCURACY" },
        ],
        error_categories: {
          VISION_LEFT_RIGHT_CONFUSION: 1,
          VISION_SEVERITY_OVERESTIMATION: 3,
        },
        cases: [
          {
            case_id: "c5_blue_suv.jpg",
            passed: false,
            check_kind: "MODEL_BENCHMARK",
            expected: "zone=right_front, severity=severe",
            actual: "zone=left_front, severity=severe (self_conf=0.98)",
            error_category: "VISION_LEFT_RIGHT_CONFUSION",
            details: "vehicle_label=vehicle_a, verification_status=UNVERIFIED",
          },
        ],
        notes: ["Self-reported confidence is NOT used as accuracy."],
      },
    ],
    error_categories: [
      {
        code: "VISION_LEFT_RIGHT_CONFUSION",
        category: "VISION_ANALYSIS",
        count: 1,
        description: "Vision model confused left vs right vehicle orientation.",
      },
      {
        code: "VISION_SEVERITY_OVERESTIMATION",
        category: "VISION_ANALYSIS",
        count: 3,
        description: "Vision model overestimated damage severity by one level.",
      },
    ],
    known_limitations: [
      "Vision left/right orientation errors observed on public-sample photos.",
      "Model self-reported confidence is excluded from all accuracy metrics.",
    ],
    separation_notice:
      "Model Accuracy benchmarks are strictly separated from Deterministic Check pass rates. Model self-reported confidence is never counted as accuracy.",
  };
}

describe("EvaluationClient (/evaluation)", () => {
  it("renders summary counts, separated model vs rule benchmarks, error categories, limitations, and re-runs evaluation", async () => {
    let calls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/evaluation")) {
        calls += 1;
        return new Response(JSON.stringify(makeSampleEvaluationReport()), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<EvaluationClient />);

    await waitFor(() => {
      expect(screen.getByText("Reproducible Evaluation & Benchmarks")).toBeInTheDocument();
    });

    expect(screen.getByText("39")).toBeInTheDocument();
    expect(screen.getByText("12/17")).toBeInTheDocument();
    expect(screen.getByText("22/22")).toBeInTheDocument();
    expect(screen.getByText(/6 samples \(en:4, hi:1, te:1\)/)).toBeInTheDocument();
    expect(screen.getByText(/11 samples \(1 unclear\)/)).toBeInTheDocument();
    expect(screen.getByText("Accuracy: 81.8%")).toBeInTheDocument();
    expect(screen.getByText("VISION_LEFT_RIGHT_CONFUSION")).toBeInTheDocument();
    expect(screen.getByText("VISION_SEVERITY_OVERESTIMATION")).toBeInTheDocument();
    expect(screen.getByText(/Vision left\/right orientation errors observed/)).toBeInTheDocument();
    expect(calls).toBe(1);

    fireEvent.click(screen.getByRole("button", { name: /re-run evaluation/i }));
    await waitFor(() => {
      expect(calls).toBe(2);
    });
  });
});
