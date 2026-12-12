import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { WorkbenchClient } from "@/components/workbench/WorkbenchClient";
import type { AgentRun } from "@/lib/types";

function makeCase02Run(overrides: Partial<AgentRun> = {}): AgentRun {
  return {
    run_id: "run-02",
    status: "COMPLETED",
    error: null,
    case_id: "CASE_02",
    case_input: {
      case_id: "CASE_02",
      data_origin: "SYNTHETIC",
      road_condition: "dry",
      measurements: { skid_length_m: 18.0, skid_owner: "VEHICLE_A" },
      evidence: {
        fir_text_file: "data/fir_samples/fir_en_before_braking.txt",
        photos: [
          { file: "data/vision_samples/c2_teal_sedan.jpg", vehicle_label: "vehicle_a" },
          { file: "data/vision_samples/c2_grey_suv.jpg", vehicle_label: "vehicle_b" },
        ],
      },
      insurer_records: {
        DRIVER_B: { policy_days_before_incident: 9, prior_rear_end_claims_24m: 2 },
      },
      dashcam_events: [
        { party: "DRIVER_B", event: "abrupt_stop_no_hazard", confirmed_by: "reviewer_demo" },
      ],
    },
    facts: {
      statements: [
        {
          party: "DRIVER_A",
          claimed_speed_kmh: 25,
          speed_unit_stated: "kmh",
          speed_reference: "BEFORE_BRAKING",
          brake_point_m: 15,
          brake_unit_stated: "m",
          signal_claim: "green",
          own_vehicle_zone: "front_bumper",
          other_vehicle_zone: "rear_bumper",
          own_vehicle_zone_text: "front bumper",
          other_vehicle_zone_text: "rear bumper",
          source_quote: "I was approaching the signal on a green light at 25 km/h.",
          source_language: "en",
          quote_verified: true,
        },
      ],
      extraction_status: "COMPLETED",
      ambiguity_notes: [],
      cached: true,
    },
    observations: [
      {
        damage_zone: "left_front",
        additional_zones: ["front_bumper"],
        severity: "severe",
        description: "Severe crush damage to left front.",
        status_label: "OBSERVED",
        verification_status: "UNVERIFIED",
        model_confidence: 0.95,
        image_id: "img1",
        vehicle_label: "vehicle_a",
      },
    ],
    physics: {
      check_type: "SKID_TO_SPEED",
      status: "COMPLETED",
      reason: null,
      vehicle_attributed: "VEHICLE_A",
      skid_distance_m: 18,
      friction_range: { low: 0.5, nominal: 0.7, high: 0.8 },
      speed_range_kmh: { low: 47.8, nominal: 56.6, high: 60.5 },
      speed_reference: "START_OF_MEASURED_SKID",
      status_label: "CALCULATED",
      assumptions: ["level road"],
      limitations: ["ABS may reduce visible marks"],
      human_verification_required: true,
    },
    route: {
      route: "ROUTE_TO_SIU_ADJUSTER",
      reason_codes: ["HIGH_RISK_SCORE"],
      human_review_required: true,
      final_claim_decision: null,
    },
    findings: [
      {
        finding_id: "speed_comparison_DRIVER_A",
        party: "DRIVER_A",
        kind: "SPEED_CONFLICT",
        verdict: "BELOW_RANGE",
        is_conflict: true,
        reason: null,
        claimed_speed_kmh: 25,
        calculated_range_kmh: { low: 47.8, nominal: 56.6, high: 60.5 },
        source_references: ["FIR (DRIVER_A): quote", "Measurement: skid_length_m=18.0 m"],
        summary: "DRIVER_A claimed 25.0 km/h; calculated range 47.8-60.5 km/h.",
      },
    ],
    damage_matches: [],
    review_flags: [],
    risk: {
      DRIVER_A: {
        party: "DRIVER_A",
        score: 0,
        score_type: "RISK_INDICATOR_NOT_PROBABILITY",
        included: [],
        excluded: [],
        rule_version: "demo-1",
      },
      DRIVER_B: {
        party: "DRIVER_B",
        score: 75,
        score_type: "RISK_INDICATOR_NOT_PROBABILITY",
        included: [
          {
            id: "POLICY_NEW",
            weight: 25,
            source: "insurer_records",
            reason: "Policy bound 9 days before incident (< 15).",
          },
          {
            id: "PRIOR_REAR_END_CLAIMS",
            weight: 25,
            source: "insurer_records",
            reason: "2 prior rear-end claims.",
          },
          {
            id: "ABRUPT_STOP_NO_HAZARD",
            weight: 25,
            source: "dashcam_events",
            reason: "Confirmed by reviewer_demo.",
          },
        ],
        excluded: [],
        rule_version: "demo-1",
      },
    },
    gaps: [],
    drafted_requests: [],
    completed_actions: ["run_extraction", "run_vision", "run_physics"],
    failed_actions: [],
    trace: [
      {
        step: 1,
        node: "observe",
        action: "run_extraction",
        reason: "Extract explicitly stated facts.",
        planner_note: null,
        status: "COMPLETED",
        timestamp: "2026-12-10T09:10:36Z",
      },
    ],
    review_history: [],
    needs_human_attention: false,
    human_review_required: true,
    final_claim_decision: null,
    ...overrides,
  };
}

function makeCase03NotRun(): AgentRun {
  return makeCase02Run({
    run_id: "run-03",
    case_id: "CASE_03",
    case_input: {
      case_id: "CASE_03",
      data_origin: "SYNTHETIC",
      road_condition: "dry",
      measurements: { skid_owner: "VEHICLE_A" },
      evidence: { fir_text_file: "data/fir.txt", photos: [] },
      insurer_records: {},
      dashcam_events: [],
    },
    observations: [],
    physics: {
      check_type: "SKID_TO_SPEED",
      status: "NOT_RUN",
      reason: "MISSING_MEASUREMENT",
      vehicle_attributed: null,
      skid_distance_m: null,
      friction_range: { low: 0.5, nominal: 0.7, high: 0.8 },
      speed_range_kmh: null,
      speed_reference: "START_OF_MEASURED_SKID",
      status_label: "NOT_RUN",
      assumptions: ["level road"],
      limitations: ["ABS may reduce visible marks"],
      human_verification_required: true,
    },
    route: {
      route: "STANDARD_ADJUSTER_REVIEW",
      reason_codes: ["CRITICAL_INPUTS_MISSING"],
      human_review_required: true,
      final_claim_decision: null,
    },
    findings: [
      {
        finding_id: "speed_comparison_DRIVER_A",
        party: "DRIVER_A",
        kind: "UNKNOWN",
        verdict: "UNKNOWN",
        is_conflict: false,
        reason: "INSUFFICIENT_DATA: missing skid_length_m",
        claimed_speed_kmh: 25,
        calculated_range_kmh: null,
        source_references: ["FIR (DRIVER_A): quote", "Measurement: skid_length_m=None"],
        summary: "Cannot check speed claim due to missing skid_length_m.",
      },
    ],
    gaps: [
      {
        gap_id: "MISSING_SKID_LENGTH",
        category: "skid_length",
        description: "Missing measured skid length (m).",
        party_or_vehicle: null,
      },
    ],
    risk: {
      DRIVER_A: {
        party: "DRIVER_A",
        score: 0,
        score_type: "RISK_INDICATOR_NOT_PROBABILITY",
        included: [],
        excluded: [],
        rule_version: "demo-1",
      },
      DRIVER_B: {
        party: "DRIVER_B",
        score: 0,
        score_type: "RISK_INDICATOR_NOT_PROBABILITY",
        included: [],
        excluded: [],
        rule_version: "demo-1",
      },
    },
    trace: [
      {
        step: 1,
        node: "observe",
        action: "run_extraction",
        reason: "Extract FIR facts.",
        planner_note: null,
        status: "COMPLETED",
        timestamp: "2026-12-10T09:05:24Z",
      },
      {
        step: 2,
        node: "observe",
        action: "run_physics",
        reason: "Missing skid length.",
        planner_note: null,
        status: "NOT_RUN",
        timestamp: "2026-12-10T09:05:25Z",
      },
    ],
  });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("WorkbenchClient", () => {
  it("polls GET /api/runs/{case_id} while RUNNING and stops at COMPLETED", async () => {
    vi.useFakeTimers();
    let getRunCalls = 0;

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/demo-cases")) {
        return jsonResponse([
          { case_id: "CASE_02", title: "Case 02 — Dry Road", has_run: true },
        ]);
      }
      if (url.endsWith("/api/runs/CASE_02")) {
        getRunCalls += 1;
        if (getRunCalls < 3) {
          return jsonResponse(
            makeCase02Run({
              status: "RUNNING",
              trace: [
                {
                  step: getRunCalls,
                  node: "observe",
                  action: getRunCalls === 1 ? "run_extraction" : "run_vision",
                  reason: `Step ${getRunCalls}`,
                  planner_note: null,
                  status: "COMPLETED",
                  timestamp: "2026-12-10T09:10:36Z",
                },
              ],
            }),
          );
        }
        return jsonResponse(makeCase02Run({ status: "COMPLETED" }));
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<WorkbenchClient />);

    // Initial load: getDemoCases + getRun (call #1 -> RUNNING)
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(getRunCalls).toBe(1);
    expect(screen.getByText("RUNNING")).toBeInTheDocument();

    // Advance 1s -> poll #2 (still RUNNING)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(getRunCalls).toBe(2);

    // Advance 1s -> poll #3 (COMPLETED)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(getRunCalls).toBe(3);

    // Advance another 5s -> polling MUST have stopped at COMPLETED
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(getRunCalls).toBe(3);
  });

  it("handles 409 error with visible state and retry, and handles network offline error", async () => {
    let failMode: "409" | "offline" | "ok" = "409";
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/demo-cases")) {
        return jsonResponse([
          { case_id: "CASE_02", title: "Case 02 — Dry Road", has_run: true },
        ]);
      }
      if (url.endsWith("/api/runs/CASE_02")) {
        if (failMode === "409") {
          return jsonResponse(
            { error_code: "RUN_CONFLICT", message: "Run state conflict (409)." },
            409,
          );
        }
        if (failMode === "offline") {
          throw new TypeError("Failed to fetch");
        }
        return jsonResponse(makeCase02Run());
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<WorkbenchClient />);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Run state conflict (409).");
    });

    // Retry while offline -> shows Backend offline + Use Recorded Replay button
    failMode = "offline";
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/backend offline/i);
    });
    expect(screen.getByRole("button", { name: /use recorded replay/i })).toBeInTheDocument();

    // Retry when recovered -> loads run cleanly
    failMode = "ok";
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    await waitFor(() => {
      expect(screen.getByText("ROUTE_TO_SIU_ADJUSTER")).toBeInTheDocument();
    });
  });

  it("validates review reason (min 5 chars) and handles 404 reviewer endpoint gracefully", async () => {
    let return404 = false;
    const reviewCalls: unknown[] = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/demo-cases")) {
        return jsonResponse([
          { case_id: "CASE_02", title: "Case 02 — Dry Road", has_run: true },
        ]);
      }
      if (url.endsWith("/api/runs/CASE_02")) {
        return jsonResponse(makeCase02Run());
      }
      if (url.endsWith("/api/runs/CASE_02/review")) {
        reviewCalls.push(JSON.parse(String(init?.body ?? "{}")));
        if (return404) {
          return jsonResponse({ detail: "Not Found" }, 404);
        }
        return jsonResponse(
          makeCase02Run({
            risk: {
              DRIVER_A: {
                party: "DRIVER_A",
                score: 0,
                score_type: "RISK_INDICATOR_NOT_PROBABILITY",
                included: [],
                excluded: [],
                rule_version: "demo-1",
              },
              DRIVER_B: {
                party: "DRIVER_B",
                score: 90,
                score_type: "RISK_INDICATOR_NOT_PROBABILITY",
                included: [
                  {
                    id: "POLICY_NEW",
                    weight: 25,
                    source: "insurer_records",
                    reason: "Policy bound 9 days before incident (< 15).",
                  },
                  {
                    id: "PRIOR_REAR_END_CLAIMS",
                    weight: 25,
                    source: "insurer_records",
                    reason: "2 prior rear-end claims.",
                  },
                  {
                    id: "ABRUPT_STOP_NO_HAZARD",
                    weight: 25,
                    source: "dashcam_events",
                    reason: "Confirmed by reviewer_demo.",
                  },
                  {
                    id: "PRE_EXISTING_DAMAGE",
                    weight: 15,
                    source: "reviewer_entered",
                    reason: "Visible paint oxidation",
                  },
                ],
                excluded: [],
                rule_version: "demo-1",
              },
            },
          }),
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<WorkbenchClient />);

    await waitFor(() => {
      expect(screen.getByText("75 (max 90)")).toBeInTheDocument();
    });

    const reasonInput = screen.getByLabelText("Review reason for DRIVER_B PRE_EXISTING_DAMAGE");
    const confirmButtons = screen.getAllByRole("button", { name: /^confirm$/i });
    const preExistingConfirm = confirmButtons[3]; // 4th indicator in DRIVER_B

    // Short reason (< 5 chars) must fail validation without calling POST /review
    fireEvent.change(reasonInput, { target: { value: "rust" } });
    fireEvent.click(preExistingConfirm);
    expect(screen.getByText("Reason must be at least 5 characters.")).toBeInTheDocument();
    expect(reviewCalls).toHaveLength(0);

    // Valid reason (>= 5 chars) posts to /review and updates score to 90 (max 90)
    fireEvent.change(reasonInput, { target: { value: "Visible paint oxidation" } });
    fireEvent.click(preExistingConfirm);
    await waitFor(() => {
      expect(screen.getByText("90 (max 90)")).toBeInTheDocument();
    });
    expect(reviewCalls).toHaveLength(1);

    // 404 on /review shows "Reviewer endpoint not available" and disables controls
    return404 = true;
    fireEvent.change(reasonInput, { target: { value: "Another valid reason" } });
    fireEvent.click(preExistingConfirm);
    await waitFor(() => {
      expect(screen.getByText("Reviewer endpoint not available")).toBeInTheDocument();
    });
    expect(preExistingConfirm).toBeDisabled();
  });

  it("validates resume skid measurement (> 0) and highlights resolved gap and new finding", async () => {
    const resumeCalls: unknown[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/demo-cases")) {
        return jsonResponse([
          { case_id: "CASE_03", title: "Case 03 — Dry Road", has_run: true },
        ]);
      }
      if (url.endsWith("/api/runs/CASE_03")) {
        if (resumeCalls.length > 0) {
          return jsonResponse(
            makeCase02Run({
              case_id: "CASE_03",
              gaps: [],
              trace: [
                ...makeCase03NotRun().trace,
                {
                  step: 3,
                  node: "observe",
                  action: "run_physics",
                  reason: "Recalculated speed range.",
                  planner_note: null,
                  status: "CALCULATED",
                  timestamp: "2026-12-10T09:06:00Z",
                },
              ],
            }),
          );
        }
        return jsonResponse(makeCase03NotRun());
      }
      if (url.endsWith("/api/runs/CASE_03/resume")) {
        resumeCalls.push(JSON.parse(String(init?.body ?? "{}")));
        return jsonResponse(
          makeCase02Run({
            case_id: "CASE_03",
            gaps: [],
            trace: [
              ...makeCase03NotRun().trace,
              {
                step: 3,
                node: "observe",
                action: "run_physics",
                reason: "Recalculated speed range.",
                planner_note: null,
                status: "CALCULATED",
                timestamp: "2026-12-10T09:06:00Z",
              },
            ],
          }),
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<WorkbenchClient />);

    await waitFor(() => {
      expect(screen.getByText("Add skid measurement")).toBeInTheDocument();
    });

    const lengthInput = screen.getByLabelText("Skid length (m)");
    const submitBtn = screen.getByRole("button", { name: /resume with measurement/i });

    // Invalid <= 0
    fireEvent.change(lengthInput, { target: { value: "0" } });
    fireEvent.click(submitBtn);
    expect(
      screen.getByText("Skid length must be a finite number greater than 0."),
    ).toBeInTheDocument();
    expect(resumeCalls).toHaveLength(0);

    // Valid > 0
    fireEvent.change(lengthInput, { target: { value: "18" } });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByText(/Gap resolved after measurement/i)).toBeInTheDocument();
    });
    expect(resumeCalls).toEqual([{ skid_length_m: 18, skid_owner: "VEHICLE_A" }]);
    expect(screen.getByText("NEW STEP")).toBeInTheDocument();
  });

  it("replays recorded trace steps in ascending order at 700ms per step", async () => {
    vi.useFakeTimers();

    const unsortedReplayRun = makeCase02Run({
      trace: [
        {
          step: 3,
          node: "observe",
          action: "run_physics",
          reason: "Third step",
          planner_note: null,
          status: "CALCULATED",
          timestamp: "2026-12-10T09:10:38Z",
        },
        {
          step: 1,
          node: "observe",
          action: "run_extraction",
          reason: "First step",
          planner_note: null,
          status: "COMPLETED",
          timestamp: "2026-12-10T09:10:36Z",
        },
        {
          step: 2,
          node: "observe",
          action: "run_vision",
          reason: "Second step",
          planner_note: null,
          status: "COMPLETED",
          timestamp: "2026-12-10T09:10:37Z",
        },
      ],
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/demo-cases")) {
        return jsonResponse([
          { case_id: "CASE_02", title: "Case 02 — Dry Road", has_run: true },
        ]);
      }
      if (url.endsWith("/api/runs/CASE_02")) {
        return jsonResponse(makeCase02Run());
      }
      if (url.endsWith("/demo/CASE_02.run.json")) {
        return jsonResponse(unsortedReplayRun);
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<WorkbenchClient />);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // Toggle Recorded Replay ON
    fireEvent.click(screen.getByRole("button", { name: /recorded replay/i }));

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText("RECORDED REPLAY - not a live run")).toBeInTheDocument();
    expect(screen.getByText("First step")).toBeInTheDocument();
    expect(screen.queryByText("Second step")).not.toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    expect(screen.getByText("Second step")).toBeInTheDocument();
    expect(screen.queryByText("Third step")).not.toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    expect(screen.getByText("Third step")).toBeInTheDocument();

    // Check DOM ordering is #1, #2, #3
    const timelineList = screen.getByRole("list", {
      name: /autonomous agent execution timeline/i,
    });
    const text = timelineList.textContent ?? "";
    expect(text.indexOf("First step")).toBeLessThan(text.indexOf("Second step"));
    expect(text.indexOf("Second step")).toBeLessThan(text.indexOf("Third step"));
  });

  it("displays PARTIAL run status and distinct completed, skipped, retrying, and failed steps in AgentTimeline", async () => {
    const partialRun = makeCase02Run({
      status: "PARTIAL",
      error: "Failed module(s): run_vision.",
      completed_actions: ["run_extraction", "run_physics", "score_risk", "route_case"],
      skipped_actions: ["draft_evidence_request"],
      failed_actions: ["run_vision"],
      action_outcomes: {
        run_extraction: "COMPLETED",
        run_vision: "FAILED",
        run_physics: "COMPLETED",
        draft_evidence_request: "SKIPPED",
        score_risk: "COMPLETED",
        route_case: "COMPLETED",
      },
      critic_issues: ["Case photos were provided, but 'run_vision' produced no observations."],
      needs_human_attention: true,
      trace: [
        {
          step: 1,
          node: "observe",
          action: "run_extraction",
          reason: "Extract FIR facts.",
          planner_note: null,
          status: "COMPLETED",
          outcome: "COMPLETED",
          attempt: 1,
          timestamp: "2026-12-10T09:10:36Z",
        },
        {
          step: 2,
          node: "observe",
          action: "run_vision",
          reason: "Transient error. Retrying (attempt 2 of 2).",
          planner_note: null,
          status: "RETRYING",
          outcome: "RETRYING",
          attempt: 1,
          timestamp: "2026-12-10T09:10:37Z",
        },
        {
          step: 3,
          node: "observe",
          action: "run_vision",
          reason: "Vision service failed.",
          planner_note: null,
          status: "FAILED",
          outcome: "FAILED",
          attempt: 2,
          timestamp: "2026-12-10T09:10:38Z",
        },
        {
          step: 4,
          node: "observe",
          action: "draft_evidence_request",
          reason: "Skipped drafting.",
          planner_note: null,
          status: "SKIPPED",
          outcome: "SKIPPED",
          attempt: 1,
          timestamp: "2026-12-10T09:10:39Z",
        },
      ],
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/demo-cases")) {
        return jsonResponse([
          { case_id: "CASE_02", title: "Case 02 — Dry Road", has_run: true },
        ]);
      }
      if (url.endsWith("/api/runs/CASE_02")) {
        return jsonResponse(partialRun);
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<WorkbenchClient />);

    await waitFor(() => {
      expect(screen.getByText("PARTIAL")).toBeInTheDocument();
    });
    expect(screen.getByText("Investigation PARTIAL")).toBeInTheDocument();
    expect(screen.getByText("Investigation partially completed")).toBeInTheDocument();
    expect(screen.getByText("Failed: run_vision")).toBeInTheDocument();

    const summary = screen.getByLabelText("Module execution outcome summary");
    expect(summary).toHaveTextContent("4 completed");
    expect(summary).toHaveTextContent("1 skipped");
    expect(summary).toHaveTextContent("1 failed");

    const timelineList = screen.getByRole("list", {
      name: /autonomous agent execution timeline/i,
    });
    const items = timelineList.querySelectorAll("li");
    expect(items).toHaveLength(4);
    expect(items[0].getAttribute("data-outcome")).toBe("COMPLETED");
    expect(items[1].getAttribute("data-outcome")).toBe("RETRYING");
    expect(items[2].getAttribute("data-outcome")).toBe("FAILED");
    expect(items[3].getAttribute("data-outcome")).toBe("SKIPPED");
  });

  it("renders autonomous LLM mode selector and structured trace visibility fields from backend data", async () => {
    const startedUrls: string[] = [];
    const llmRun = makeCase02Run({
      planner_mode: "llm",
      mode_label: "AUTONOMOUS / LLM PLANNER MODE",
      trace: [
        {
          step: 1,
          node: "observe",
          action: "run_extraction",
          reason: "Extract explicitly stated facts and quotes from the FIR text.",
          planner_note: "Fallback to deterministic planner (unmet prerequisites for 'compare_claim'): Selected prerequisite 'run_extraction'.",
          status: "COMPLETED",
          outcome: "COMPLETED",
          attempt: 1,
          execution_mode: "llm",
          mode_label: "AUTONOMOUS / LLM PLANNER MODE",
          selection_source: "LLM_REPLAN_PREREQUISITE",
          state_summary: { case_id: "CASE_02", step_count: 0, has_facts: false },
          planner_explanation: "LLM proposed 'compare_claim', rejected; re-planned to prerequisite 'run_extraction'.",
          proposed_action: "compare_claim",
          validation_passed: false,
          rejected_action: "compare_claim",
          rejection_reason: "unmet prerequisites for 'compare_claim': ['run_extraction', 'run_physics']",
          replan_reason: "Rejected 'compare_claim'; selected prerequisite action 'run_extraction'.",
          tool_ok: true,
          tool_status_label: "COMPLETED",
          tool_result_summary: "Extracted 2 verified FIR statement(s).",
          next_action: "run_physics",
          next_action_reason: "Physics needed before claim comparison.",
          timestamp: "2026-12-10T09:10:36Z",
        },
      ],
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/demo-cases")) {
        return jsonResponse([
          { case_id: "CASE_02", title: "Case 02 — Dry Road", has_run: true },
        ]);
      }
      if (url.includes("/api/runs/CASE_02/start")) {
        startedUrls.push(url);
        return jsonResponse({
          run_id: "run-llm",
          status: "COMPLETED",
          planner_mode: "llm",
          mode_label: "AUTONOMOUS / LLM PLANNER MODE",
        });
      }
      if (url.endsWith("/api/runs/CASE_02")) {
        return jsonResponse(llmRun);
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<WorkbenchClient />);

    await waitFor(() => {
      expect(screen.getByText("AUTONOMOUS / LLM PLANNER MODE")).toBeInTheDocument();
    });

    expect(screen.getByText("Re-planned prerequisite")).toBeInTheDocument();
    expect(screen.getByText("Validation: REJECTED")).toBeInTheDocument();
    expect(screen.getByText(/Tool result: Extracted 2 verified FIR statement\(s\)\./)).toBeInTheDocument();
    expect(screen.getByText(/Physics needed before claim comparison\./)).toBeInTheDocument();
    expect(screen.getByText("State summary (step #1)")).toBeInTheDocument();

    // Switch mode selector to Autonomous LLM and click Run investigation
    const modeSelect = screen.getByLabelText("Planner mode");
    fireEvent.change(modeSelect, { target: { value: "llm" } });
    fireEvent.click(screen.getByRole("button", { name: /run investigation/i }));

    await waitFor(() => {
      expect(startedUrls).toHaveLength(1);
    });
    expect(startedUrls[0]).toContain("planner_mode=llm");
  });

  it("displays original evidence provenance alongside findings and focuses linked evidence on click", async () => {
    const provenanceRun = makeCase02Run({
      evidence_records: [
        {
          evidence_id: "ev_fir_DRIVER_A_1",
          source_file: "data/fir_samples/fir_en_before_braking.txt",
          evidence_type: "FIR_STATEMENT",
          attribution: "DRIVER_A",
          attribution_role: "PARTY",
          fact_nature: "DRIVER_ALLEGATION",
          source_location: {
            page_number: null,
            quotation: "I was approaching the signal on a green light at 25 km/h.",
            input_source: "document_service.extract_facts",
          },
          evidence_status: "EXTRACTED",
          verification_status: "VERIFIED_QUOTE",
          timestamp: "2026-12-10T09:10:36Z",
          record_version: "prompt:v4",
          summary: "DRIVER_A FIR allegation (claimed 25.0 km/h)",
        },
        {
          evidence_id: "ev_meas_skid_1",
          source_file: "case_input.measurements",
          evidence_type: "SCENE_MEASUREMENT",
          attribution: "VEHICLE_A",
          attribution_role: "VEHICLE",
          fact_nature: "PHYSICAL_MEASUREMENT",
          source_location: {
            measurement_id: "skid_mark_1",
            input_source: "case_input.measurements",
          },
          evidence_status: "MEASURED",
          verification_status: "MEASURED_SUPPLIED",
          timestamp: "2026-12-10T09:10:38Z",
          record_version: "measurement-v1",
          summary: "Measured skid mark 18.0 m (owner=VEHICLE_A)",
        },
        {
          evidence_id: "ev_phys_skid_1",
          source_file: "forensic_solver.skid_to_speed",
          evidence_type: "PHYSICS_CALCULATION",
          attribution: "VEHICLE_A",
          attribution_role: "VEHICLE",
          fact_nature: "DETERMINISTIC_CALCULATION",
          source_location: {
            measurement_id: "skid_mark_1",
            input_source: "forensic_solver.skid_to_speed",
          },
          evidence_status: "CALCULATED",
          verification_status: "DETERMINISTIC",
          timestamp: "2026-12-10T09:10:38Z",
          record_version: "physics-v1",
          summary: "Calculated skid-start speed 42.0-53.1 km/h (nominal 49.7 km/h)",
        },
      ],
      findings: [
        {
          finding_id: "speed_comparison_DRIVER_A",
          party: "DRIVER_A",
          kind: "SPEED_CONFLICT",
          verdict: "BELOW_RANGE",
          is_conflict: true,
          reason: null,
          claimed_speed_kmh: 25,
          calculated_range_kmh: { low: 42, nominal: 49.7, high: 53.1 },
          source_references: [
            'FIR (DRIVER_A): "I was approaching the signal on a green light at 25 km/h."',
            "Measurement: skid_length_m=18.0 m, skid_owner=VEHICLE_A",
          ],
          evidence_ids: ["ev_fir_DRIVER_A_1", "ev_meas_skid_1", "ev_phys_skid_1"],
          summary: "DRIVER_A claimed 25.0 km/h; calculated range 42.0-53.1 km/h.",
        },
      ],
      facts: {
        statements: [
          {
            party: "DRIVER_A",
            claimed_speed_kmh: 25,
            speed_unit_stated: "kmh",
            speed_reference: "BEFORE_BRAKING",
            brake_point_m: 15,
            brake_unit_stated: "m",
            signal_claim: "green",
            own_vehicle_zone: "front_bumper",
            other_vehicle_zone: "rear_bumper",
            own_vehicle_zone_text: "front bumper",
            other_vehicle_zone_text: "rear bumper",
            source_quote: "I was approaching the signal on a green light at 25 km/h.",
            source_language: "en",
            quote_verified: true,
            evidence_id: "ev_fir_DRIVER_A_1",
            source_file: "data/fir_samples/fir_en_before_braking.txt",
            page_number: null,
          },
        ],
        extraction_status: "COMPLETED",
        ambiguity_notes: [],
        cached: true,
      },
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/demo-cases")) {
        return jsonResponse([
          { case_id: "CASE_02", title: "Case 02 — Dry Road", has_run: true },
        ]);
      }
      if (url.endsWith("/api/runs/CASE_02")) {
        return jsonResponse(provenanceRun);
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<WorkbenchClient />);

    await waitFor(() => {
      expect(screen.getByText("Original Evidence & Provenance")).toBeInTheDocument();
    });

    // Allegations vs independent measurements are explicitly distinguished
    expect(screen.getByText("Driver Allegation (Unverified)")).toBeInTheDocument();
    expect(screen.getByText("Independent Measurement")).toBeInTheDocument();
    expect(screen.getByText("Deterministic Calculation")).toBeInTheDocument();

    // Evidence reference in findings is clickable and highlights matching item in EvidencePanel
    const refButtons = screen.getAllByRole("button", { name: "ev_fir_DRIVER_A_1" });
    fireEvent.click(refButtons[0]);

    const linkedEvidenceCard = document.getElementById("evidence-ev_fir_DRIVER_A_1");
    expect(linkedEvidenceCard).not.toBeNull();
    expect(linkedEvidenceCard?.getAttribute("data-selected")).toBe("true");
  });

  it("displays hardened physics formula, measurement metadata, unit conversions, and assumed friction status", async () => {
    const physicsRun = makeCase02Run({
      physics: {
        check_type: "SKID_TO_SPEED",
        status: "COMPLETED",
        reason: null,
        formula: "v = sqrt(2 * mu * 9.8 * d) * 3.6",
        measurement_metadata: {
          measurement_id: "skid_ui_01",
          skid_distance: 59.0551,
          unit: "ft",
          vehicle_attribution: "VEHICLE_A",
          measurement_source: "police_sketch",
          measurement_method: "steel_tape",
          verification_status: "UNVERIFIED",
        },
        unit_conversions: [
          "59.0551 ft -> 18.0 m (factor 0.3048 m/ft)",
          "m/s to km/h factor: 3.6",
        ],
        vehicle_attributed: "VEHICLE_A",
        skid_distance_m: 18.0,
        road_condition: "wet",
        friction_range: { low: 0.3, nominal: 0.4, high: 0.5 },
        friction_source: "ASSUMED",
        friction_is_assumed: true,
        speed_range_kmh: { low: 37.0, nominal: 42.8, high: 47.8 },
        speed_reference: "START_OF_MEASURED_SKID",
        status_label: "CALCULATED",
        assumptions: [
          "level road",
          "ASSUMED: wet road friction range (0.30, 0.40, 0.50) [not measured]",
        ],
        limitations: ["ABS may reduce visible marks", "not an impact-speed estimate"],
        human_verification_required: true,
      },
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/demo-cases")) {
        return jsonResponse([
          { case_id: "CASE_02", title: "Case 02 — Wet Road", has_run: true },
        ]);
      }
      if (url.endsWith("/api/runs/CASE_02")) {
        return jsonResponse(physicsRun);
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<WorkbenchClient />);

    await waitFor(() => {
      expect(screen.getByText("Low 37 | Nominal 42.8 | High 47.8 km/h")).toBeInTheDocument();
    });

    expect(screen.getByText(/Formula: v = sqrt\(2 \* mu \* 9\.8 \* d\) \* 3\.6/)).toBeInTheDocument();
    expect(screen.getByText("Ref: START_OF_MEASURED_SKID")).toBeInTheDocument();
    expect(screen.getByText("Friction: ASSUMED (NOT MEASURED)")).toBeInTheDocument();
    expect(screen.getByText(/Measurement: skid_ui_01 \(59\.0551 ft, steel_tape, UNVERIFIED\)/)).toBeInTheDocument();
    expect(screen.getByText(/Unit conversions: 59\.0551 ft -> 18\.0 m/)).toBeInTheDocument();
  });

  it("renders AI Voice Investigation Summary audio player, controls, download link, and case attribution", async () => {
    const narratedRun = makeCase02Run({
      narration: {
        case_id: "CASE_02",
        run_id: "run-02",
        status: "COMPLETED",
        voice: "en-US-AndrewNeural",
        rate: "-5%",
        script: "Case Introduction. CASE 02 spoken forensic briefing.",
        script_sha256: "abc123",
        audio_file: "CASE_02.mp3",
        audio_url: "/api/runs/CASE_02/audio",
        mime_type: "audio/mpeg",
        duration_seconds: 125.4,
        size_bytes: 32000,
        generated_at: "2026-12-11T12:00:00Z",
        error: null,
        attempts: 1,
      },
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/demo-cases")) {
        return jsonResponse([
          { case_id: "CASE_02", title: "Case 02 — Signal Rear-End", has_run: true },
        ]);
      }
      if (url.endsWith("/api/runs/CASE_02")) {
        return jsonResponse(narratedRun);
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<WorkbenchClient />);

    await waitFor(() => {
      expect(screen.getByText("AI VOICE INVESTIGATION SUMMARY")).toBeInTheDocument();
    });

    const voiceCard = screen.getByLabelText("AI Voice Investigation Summary");
    expect(within(voiceCard).getByText("Case: CASE_02")).toBeInTheDocument();
    expect(within(voiceCard).getByText("COMPLETED")).toBeInTheDocument();
    expect(within(voiceCard).getByRole("button", { name: "Play narration audio" })).toBeInTheDocument();
    expect(within(voiceCard).getByText("0:00")).toBeInTheDocument();
    expect(within(voiceCard).getByText(/2:05/)).toBeInTheDocument();

    const seek = screen.getByLabelText("Audio narration progress") as HTMLInputElement;
    expect(seek.type).toBe("range");
    expect(seek.max).toBe("125.4");

    const downloadLink = screen.getByRole("link", { name: /Download Audio/i });
    expect(downloadLink).toHaveAttribute("download", "CASE_02_narration.mp3");
    expect(downloadLink.getAttribute("href")).toContain("/api/runs/CASE_02/audio");

    const audioEl = document.querySelector("audio");
    expect(audioEl).not.toBeNull();
    expect(audioEl?.getAttribute("src")).toContain("/api/runs/CASE_02/audio");

    expect(screen.getByText(/View spoken briefing transcript/i)).toBeInTheDocument();
  });

  it("allows retrying failed voice narration while preserving investigation results", async () => {
    const failedNarrationRun = makeCase02Run({
      narration: {
        case_id: "CASE_02",
        run_id: "run-02",
        status: "FAILED",
        voice: "en-US-AndrewNeural",
        rate: "-5%",
        script: "Case Introduction. CASE 02 transcript ready.",
        script_sha256: "abc123",
        audio_file: null,
        audio_url: null,
        mime_type: "audio/mpeg",
        duration_seconds: null,
        size_bytes: null,
        generated_at: "2026-12-11T12:00:00Z",
        error: "Simulated TTS outage",
        attempts: 1,
      },
    });
    const recoveredRun = makeCase02Run({
      narration: {
        case_id: "CASE_02",
        run_id: "run-02",
        status: "COMPLETED",
        voice: "en-US-AndrewNeural",
        rate: "-5%",
        script: "Case Introduction. CASE 02 transcript ready.",
        script_sha256: "abc123",
        audio_file: "CASE_02.mp3",
        audio_url: "/api/runs/CASE_02/audio",
        mime_type: "audio/mpeg",
        duration_seconds: 84.0,
        size_bytes: 24000,
        generated_at: "2026-12-11T12:01:00Z",
        error: null,
        attempts: 2,
      },
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/demo-cases")) {
        return jsonResponse([
          { case_id: "CASE_02", title: "Case 02 — Signal Rear-End", has_run: true },
        ]);
      }
      if (url.endsWith("/api/runs/CASE_02") && (!init?.method || init.method === "GET")) {
        return jsonResponse(failedNarrationRun);
      }
      if (url.endsWith("/api/runs/CASE_02/narrate") && init?.method === "POST") {
        return jsonResponse(recoveredRun);
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<WorkbenchClient />);

    await waitFor(() => {
      expect(screen.getByText("Simulated TTS outage")).toBeInTheDocument();
    });

    // Investigation results stay intact even when narration fails.
    expect(screen.getByText("Routing Recommendation")).toBeInTheDocument();
    expect(screen.getAllByText("ROUTE_TO_SIU_ADJUSTER").length).toBeGreaterThan(0);

    const retryBtn = screen.getByRole("button", { name: /Retry Audio Generation/i });
    fireEvent.click(retryBtn);

    await waitFor(() => {
      expect(screen.getByRole("link", { name: /Download Audio/i })).toBeInTheDocument();
    });
    expect(
      fetchMock.mock.calls.some(
        ([u, init]) => String(u).endsWith("/api/runs/CASE_02/narrate") && init?.method === "POST",
      ),
    ).toBe(true);
  });
});
