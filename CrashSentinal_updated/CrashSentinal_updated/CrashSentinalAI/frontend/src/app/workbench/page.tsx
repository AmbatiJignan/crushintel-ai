import { WorkbenchClient } from "@/components/workbench/WorkbenchClient";

export default async function WorkbenchPage({
  searchParams,
}: {
  searchParams: Promise<{ caseId?: string; tab?: string; view?: string }>;
}) {
  const params = await searchParams;
  const initialCaseId = params?.caseId?.trim() || "CASE_02";
  const initialTab = params?.tab === "scene" ? "scene" : "timeline";
  const initialView =
    params?.view === "evidence" || params?.view === "reports" ? params.view : null;
  return (
    <WorkbenchClient
      initialCaseId={initialCaseId}
      initialTab={initialTab}
      initialView={initialView}
    />
  );
}
