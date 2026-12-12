import { describe, expect, it } from "vitest";
import { fileUrl } from "@/lib/api";
import {
  buildReplaySnapshot,
  sortTraceEntries,
  validateResumeMeasurement,
  validateReviewInput,
} from "@/lib/replay";
import type { AgentRun, TraceEntry } from "@/lib/types";

const SAMPLE_TRACE: TraceEntry[] = [
  {
    step: 3,
    node: "observe",
    action: "run_physics",
    reason: "Calculate speed range.",
    planner_note: null,
    status: "NOT_RUN",
    timestamp: "2026-12-10T09:00:03Z",
  },
  {
    step: 1,
    node: "observe",
    action: "run_extraction",
    reason: "Extract FIR facts.",
    planner_note: null,
    status: "COMPLETED",
    timestamp: "2026-12-10T09:00:01Z",
  },
  {
    step: 2,
    node: "observe",
    action: "run_vision",
    reason: "Skipped vision.",
    planner_note: null,
    status: "SKIPPED",
    timestamp: "2026-12-10T09:00:02Z",
  },
];

const SAMPLE_RUN: AgentRun = {
  run_id: "r1",
  status: "COMPLETED",
  error: null,
  case_id: "CASE_03",
  observations: [],
  route: {
    route: "STANDARD_ADJUSTER_REVIEW",
    reason_codes: ["CRITICAL_INPUTS_MISSING"],
    human_review_required: true,
    final_claim_decision: null,
  },
  findings: [],
  damage_matches: [],
  review_flags: ["GAP (MISSING_SKID_LENGTH)"],
  risk: {},
  gaps: [
    {
      gap_id: "MISSING_SKID_LENGTH",
      category: "skid_length",
      description: "Missing skid length.",
      party_or_vehicle: null,
    },
  ],
  drafted_requests: [],
  completed_actions: ["run_extraction", "run_vision", "run_physics"],
  failed_actions: [],
  trace: SAMPLE_TRACE,
  needs_human_attention: false,
  human_review_required: true,
  final_claim_decision: null,
};

describe("replay ordering and validation helpers", () => {
  it("sorts trace entries in ascending step order", () => {
    const sorted = sortTraceEntries(SAMPLE_TRACE);
    expect(sorted.map((s) => s.step)).toEqual([1, 2, 3]);
    expect(sorted.map((s) => s.action)).toEqual([
      "run_extraction",
      "run_vision",
      "run_physics",
    ]);
  });

  it("builds progressive replay snapshots from sorted trace", () => {
    const step1 = buildReplaySnapshot(SAMPLE_RUN, 1);
    expect(step1.status).toBe("RUNNING");
    expect(step1.trace.map((t) => t.step)).toEqual([1]);

    const step3 = buildReplaySnapshot(SAMPLE_RUN, 3);
    expect(step3.status).toBe("COMPLETED");
    expect(step3.trace.map((t) => t.step)).toEqual([1, 2, 3]);
    expect(step3.review_flags).toEqual(["GAP (MISSING_SKID_LENGTH)"]);
  });

  it("validates resume skid measurement (> 0 and valid owner)", () => {
    expect(validateResumeMeasurement("", "VEHICLE_A").valid).toBe(false);
    expect(validateResumeMeasurement("0", "VEHICLE_A").valid).toBe(false);
    expect(validateResumeMeasurement("-4.5", "VEHICLE_A").valid).toBe(false);
    expect(validateResumeMeasurement("18.0", "VEHICLE_A")).toEqual({
      valid: true,
      error: null,
    });
  });

  it("validates review reason minimum length of 5 characters", () => {
    expect(
      validateReviewInput({
        party: "DRIVER_B",
        indicatorId: "PRE_EXISTING_DAMAGE",
        decision: "CONFIRMED",
        reason: "  abc ",
      }).valid,
    ).toBe(false);

    expect(
      validateReviewInput({
        party: "DRIVER_B",
        indicatorId: "PRE_EXISTING_DAMAGE",
        decision: "CONFIRMED",
        reason: "Rust visible on rear bumper",
      }),
    ).toEqual({ valid: true, error: null });
  });

  it("builds safe fileUrl from path or filename", () => {
    expect(fileUrl("CASE_02", "data/vision_samples/c2_teal_sedan.jpg")).toMatch(
      /\/api\/demo-cases\/CASE_02\/files\/c2_teal_sedan\.jpg$/,
    );
  });
});
