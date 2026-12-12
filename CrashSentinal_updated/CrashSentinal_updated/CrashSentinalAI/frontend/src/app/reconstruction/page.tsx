import { ReconstructionWorkspaceClient } from "@/components/reconstruction/ReconstructionWorkspaceClient";

export default async function ReconstructionPage({
  searchParams,
}: {
  searchParams: Promise<{ caseId?: string }>;
}) {
  const params = await searchParams;
  const initialCaseId = params?.caseId?.trim() || "";
  return <ReconstructionWorkspaceClient initialCaseId={initialCaseId} />;
}
