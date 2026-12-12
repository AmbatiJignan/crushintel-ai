import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CommandCenterOverview } from "@/components/CommandCenterOverview";
import { AgentWorkflowGraph } from "@/components/workbench/AgentWorkflowGraph";
import { SceneViewer } from "@/components/SceneViewer";
import type { AgentRun, TraceEntry } from "@/lib/types";

describe("Command Center Overview & Forensic Components", () => {
  it("renders real backend metrics, recent investigations table, and actual activity timeline on CommandCenterOverview", async () => {
    const sampleRun: AgentRun = {
      run_id: "run-02",
      status: "COMPLETED",
      error: null,
      case_id: "CASE_02",
      case_input: {
        case_id: "CASE_02",
        road_condition: "dry",
        measurements: { skid_length_m: 18.0, skid_owner: "VEHICLE_A" },
      },
      observations: [],
      route: {
        route: "ROUTE_TO_SIU_ADJUSTER",
        reason_codes: ["HIGH_RISK_SCORE"],
        human_review_required: true,
        final_claim_decision: null,
      },
      findings: [
        {
          finding_id: "f1",
          party: "DRIVER_A",
          kind: "SPEED_CONFLICT",
          verdict: "BELOW_RANGE",
          is_conflict: true,
          reason: null,
          claimed_speed_kmh: 25,
          calculated_range_kmh: { low: 47.8, nominal: 56.6, high: 60.5 },
          source_references: ['FIR (DRIVER_A): "25 km/h"', "Measurement: 18 m"],
          summary: "Conflict detected.",
        },
      ],
      damage_matches: [],
      review_flags: [],
      risk: {
        DRIVER_B: {
          party: "DRIVER_B",
          score: 75,
          score_type: "RISK_INDICATOR_NOT_PROBABILITY",
          included: [],
          excluded: [],
          rule_version: "demo-1",
        },
      },
      gaps: [],
      drafted_requests: [],
      completed_actions: ["run_extraction", "route_case"],
      failed_actions: [],
      trace: [
        {
          step: 1,
          node: "observe",
          action: "run_extraction",
          reason: "Extracted 2 verified FIR statements.",
          planner_note: null,
          status: "COMPLETED",
          tool_result_summary: "Extracted 2 FIR statements.",
          timestamp: "2026-12-11T10:00:00Z",
        },
      ],
      needs_human_attention: false,
      human_review_required: true,
      final_claim_decision: null,
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/demo-cases")) {
        return new Response(
          JSON.stringify([
            { case_id: "CASE_02", title: "Case 02 — Dry Road", data_origin: "SYNTHETIC", has_run: true },
            { case_id: "CASE_03", title: "Case 03 — Missing Data", data_origin: "SYNTHETIC", has_run: false },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/api/runs/CASE_02")) {
        return new Response(JSON.stringify(sampleRun), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<CommandCenterOverview />);

    await waitFor(() => {
      expect(screen.getByText("Accident Investigation Command Center")).toBeInTheDocument();
    });

    expect(screen.getAllByText("CASE_02").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("75/90")).toBeInTheDocument();
    expect(screen.getByText(/Extracted 2 FIR statements\./)).toBeInTheDocument();
    expect(screen.getByText("1 verified finding(s)")).toBeInTheDocument();
  });

  it("renders WHY DID THE AGENT CHOOSE THIS ACTION? and switches inspected trace step", () => {
    const trace: TraceEntry[] = [
      {
        step: 1,
        node: "observe",
        action: "run_extraction",
        reason: "Extract FIR facts first.",
        planner_note: null,
        status: "COMPLETED",
        outcome: "COMPLETED",
        execution_mode: "llm",
        mode_label: "AUTONOMOUS / LLM PLANNER MODE",
        planner_explanation: "Selected extraction before physics.",
        validation_passed: true,
        tool_result_summary: "Extracted 2 statements.",
        next_action: "run_physics",
        next_action_reason: "Skid distance present.",
        timestamp: "2026-12-11T10:00:00Z",
      },
      {
        step: 2,
        node: "observe",
        action: "run_physics",
        reason: "Compute skid-to-speed range.",
        planner_note: null,
        status: "COMPLETED",
        outcome: "COMPLETED",
        execution_mode: "llm",
        mode_label: "AUTONOMOUS / LLM PLANNER MODE",
        planner_explanation: "Rejected compare_claim; re-planned to run_physics.",
        validation_passed: false,
        rejected_action: "compare_claim",
        rejection_reason: "run_physics has not completed",
        tool_result_summary: "Calculated 47.8-60.5 km/h.",
        next_action: "compare_claim",
        next_action_reason: "Physics complete.",
        timestamp: "2026-12-11T10:00:05Z",
      },
    ];
    const onSelectStep = vi.fn();

    render(
      <AgentWorkflowGraph
        trace={trace}
        status="COMPLETED"
        selectedStep={2}
        onSelectStep={onSelectStep}
      />,
    );

    expect(screen.getByText(/Why did the agent choose this action\?/i)).toBeInTheDocument();
    expect(screen.getByText(/Rejected compare_claim; re-planned to run_physics\./)).toBeInTheDocument();
    expect(screen.getByText(/Rejected invalid proposal: run_physics has not completed/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Inspect trace step decision"), {
      target: { value: "1" },
    });
    expect(onSelectStep).toHaveBeenCalledWith(1);
  });

  it("renders integrated 3D CrashWorld iframe viewport for selected case", () => {
    render(<SceneViewer caseId="CASE_02" run={null} />);
    expect(screen.getByText(/3D CRASHWORLD • CASE CASE_02/)).toBeInTheDocument();
    const iframe = screen.getByTitle("3D Accident Reconstruction — CASE_02");
    expect(iframe).toHaveAttribute("src", expect.stringContaining("embed=1&caseId=CASE_02"));
  });
});
