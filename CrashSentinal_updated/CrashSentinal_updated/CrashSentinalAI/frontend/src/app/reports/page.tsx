import { ReportsHistoryClient } from "@/components/reports/ReportsHistoryClient";

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ caseId?: string }>;
}) {
  const params = await searchParams;
  const initialCaseId = params?.caseId?.trim() || "";
  return <ReportsHistoryClient initialCaseId={initialCaseId} />;
}
