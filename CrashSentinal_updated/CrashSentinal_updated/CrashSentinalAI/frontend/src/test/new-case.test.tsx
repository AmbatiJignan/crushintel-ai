import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NewCaseForm } from "@/components/workbench/NewCaseForm";
import { WorkbenchClient } from "@/components/workbench/WorkbenchClient";

const pushMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: pushMock,
  }),
}));

const JPEG_HEADER = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const EXE_HEADER = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);

describe("NewCaseForm (/workbench/new)", () => {
  beforeEach(() => {
    pushMock.mockReset();
  });

  it("renders required privacy and demonstration input notices", () => {
    render(<NewCaseForm />);
    expect(
      screen.getByText(
        "Use synthetic or consented data only. Do not upload real names, plates or personal records.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Insurer records and dashcam events are demonstration inputs entered by you.",
      ),
    ).toBeInTheDocument();
  });

  it("validates road condition, invalid image content, skid owner, and dashcam entered-by on the client", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    render(<NewCaseForm />);

    // Submit empty -> catches missing title, road condition, FIR text
    fireEvent.click(screen.getByRole("button", { name: /create case/i }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        /Road condition is required/i,
      );
    });
    expect(fetchMock).not.toHaveBeenCalled();

    // Renamed .exe uploaded as .jpg -> rejected client-side via magic bytes
    const badFile = new File([EXE_HEADER], "fake.jpg", { type: "image/jpeg" });
    const photoInput = screen.getByLabelText("Vehicle A photo");
    fireEvent.change(photoInput, { target: { files: [badFile] } });
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        /valid JPEG or PNG image/i,
      );
    });

    // Oversized file (> 10 MB) -> rejected client-side
    const bigFile = new File([JPEG_HEADER], "big.jpg", { type: "image/jpeg" });
    Object.defineProperty(bigFile, "size", { value: 11 * 1024 * 1024 });
    fireEvent.change(photoInput, { target: { files: [bigFile] } });
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/10 MB size limit/i);
    });

    // Skid length without owner + dashcam checked without name
    fireEvent.change(screen.getByLabelText(/Case title/i), {
      target: { value: "Valid Title" },
    });
    fireEvent.change(screen.getByLabelText(/Road condition/i), {
      target: { value: "wet" },
    });
    fireEvent.change(screen.getByLabelText(/FIR text/i), {
      target: { value: "Driver A claimed 25 km/h." },
    });
    fireEvent.change(screen.getByLabelText(/^Skid length/i), {
      target: { value: "18" },
    });
    fireEvent.click(
      screen.getByLabelText(/Abrupt stop without hazard lights/i),
    );
    fireEvent.click(screen.getByRole("button", { name: /create case/i }));

    await waitFor(() => {
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent(/Skid owner/i);
      expect(alert).toHaveTextContent(/Entered by/i);
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("submits case to POST /api/cases + evidence to POST /api/cases/{id}/evidence and redirects to /workbench", async () => {
    let capturedCreateUrl = "";
    let capturedCreateJson: Record<string, unknown> | null = null;
    const evidenceLabels: string[] = [];
    const calledUrls: string[] = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.endsWith("/api/cases")) {
        capturedCreateUrl = url;
        capturedCreateJson = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            id: 18,
            case_number: "CI-2026-0018",
            accident_type: "rear_end",
            location_text: "Wet Road Demo Case",
            road_condition: "wet",
            status: "OPEN",
            data_origin: "USER_UPLOADED",
            pipeline_stage: "CREATED",
            created_at: "2026-12-11T10:00:00Z",
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/cases/CI-2026-0018/evidence")) {
        const fd = init?.body as FormData;
        evidenceLabels.push(String(fd.get("label")));
        return new Response(
          JSON.stringify({
            id: evidenceLabels.length,
            case_id: 18,
            kind: fd.get("label") === "document" ? "document" : "image",
            label: fd.get("label"),
            storage_key: "file.jpg",
            sha256: "abc",
            mime_type: "image/jpeg",
            size_bytes: 120,
            uploaded_at: "2026-12-11T10:00:01Z",
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(URL, "createObjectURL", {
      value: vi.fn(() => "blob:preview-a"),
      configurable: true,
      writable: true,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      value: vi.fn(),
      configurable: true,
      writable: true,
    });

    render(<NewCaseForm />);

    fireEvent.change(screen.getByLabelText(/Case title/i), {
      target: { value: "Wet Road Demo Case" },
    });
    fireEvent.change(screen.getByLabelText(/Road condition/i), {
      target: { value: "wet" },
    });
    fireEvent.change(screen.getByLabelText(/FIR text/i), {
      target: { value: "I braked on wet asphalt at 25 km/h." },
    });

    const jfifFile = new File([JPEG_HEADER], "damage.jfif", {
      type: "application/octet-stream",
    });
    fireEvent.change(screen.getByLabelText("Vehicle A photo"), {
      target: { files: [jfifFile] },
    });

    await waitFor(() => {
      expect(screen.getByAltText("Vehicle A photo preview")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/^Skid length/i), {
      target: { value: "18" },
    });
    fireEvent.change(screen.getByLabelText(/^Skid owner/i), {
      target: { value: "VEHICLE_A" },
    });

    fireEvent.click(screen.getByRole("button", { name: /create case/i }));

    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith("/workbench?caseId=CI-2026-0018");
    });
    expect(capturedCreateUrl).toMatch(/\/api\/cases$/);
    expect(capturedCreateJson?.road_condition).toBe("wet");
    expect(capturedCreateJson?.skid_length_m).toBe(18);
    expect(capturedCreateJson?.skid_owner).toBe("VEHICLE_A");
    expect(evidenceLabels).toEqual(["vehicle_a", "document"]);
    expect(calledUrls.some((u) => u.includes("/start"))).toBe(false);
  });

  it("displays backend 422 error message on submission failure", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error_code: "VALIDATION_ERROR",
          message: "skid_owner ('VEHICLE_A' or 'VEHICLE_B') is required.",
        }),
        { status: 422, headers: { "Content-Type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<NewCaseForm />);
    fireEvent.change(screen.getByLabelText(/Case title/i), {
      target: { value: "Backend Error Case" },
    });
    fireEvent.change(screen.getByLabelText(/Road condition/i), {
      target: { value: "dry" },
    });
    fireEvent.change(screen.getByLabelText(/FIR text/i), {
      target: { value: "Statement text." },
    });
    fireEvent.click(screen.getByRole("button", { name: /create case/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "skid_owner ('VEHICLE_A' or 'VEHICLE_B') is required.",
      );
    });
    expect(pushMock).not.toHaveBeenCalled();
  });
});

describe("WorkbenchClient New case button and USER-SUPPLIED badge", () => {
  it("shows New case link and USER-SUPPLIED badge for USER_SUPPLIED cases", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/demo-cases")) {
        return new Response(
          JSON.stringify([
            {
              case_id: "CASE_02",
              title: "Case 02 — Dry Road",
              has_run: true,
              data_origin: "SYNTHETIC",
            },
            {
              case_id: "CASE_U1",
              title: "User Wet Case",
              has_run: false,
              data_origin: "USER_SUPPLIED",
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/api/runs/CASE_U1")) {
        return new Response(
          JSON.stringify({
            error_code: "RUN_NOT_FOUND",
            message: "No run found for case 'CASE_U1'.",
          }),
          { status: 404, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<WorkbenchClient initialCaseId="CASE_U1" />);

    const newCaseLink = screen.getByRole("link", { name: /new case/i });
    expect(newCaseLink).toHaveAttribute("href", "/workbench/new");

    await waitFor(() => {
      expect(screen.getByText("USER-SUPPLIED")).toBeInTheDocument();
    });
    expect(
      screen.queryByText("SYNTHETIC / PUBLIC-SAMPLE DEMO DATA"),
    ).not.toBeInTheDocument();
  });
});
