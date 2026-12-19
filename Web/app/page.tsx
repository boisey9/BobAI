import { DashboardWorkspace } from "@/components/dashboard-workspace";
import {workspaceEntryEnabled} from "@/lib/workflow-entry";
import { redirect } from "next/navigation";
import { getDashboardData } from "@/lib/bob-core";
import { consumeReviewFeedback } from "@/lib/approval-feedback";
import { getOwnerCsrfToken, hasOwnerSession } from "@/lib/session";
import { ownerWorkbenchEnabled, ownerWorkbenchReadsEnabled } from "@/lib/workbench/owner-preview";

type DashboardPageProps = {
  searchParams: Promise<{
    project?: string;
    task?: string;
    taskView?: string;
    review?: string;
    credential?: string;
  }>;
};

export const dynamic = "force-dynamic";
export const revalidate = 0;

function projectKey(value: unknown): string {
  const fallback =
    process.env.BOB_CONTROL_CENTER_DEFAULT_PROJECT?.trim() || "bobai";
  const candidate = (typeof value === "string" && value.trim().toLowerCase()) || fallback.toLowerCase();
  return /^[a-z0-9][a-z0-9_-]{0,99}$/.test(candidate) ? candidate : "bobai";
}

export default async function DashboardPage({
  searchParams,
}: DashboardPageProps) {
  if (!(await hasOwnerSession())) redirect("/login");
  if(workspaceEntryEnabled())redirect("/work");
  const csrfToken = await getOwnerCsrfToken();
  if (!csrfToken) redirect("/login");

  const params = await searchParams;
  const selectedProject = projectKey(params.project);
  const data = await getDashboardData(selectedProject);
  const reviewFeedback = await consumeReviewFeedback(params, data);
  if (reviewFeedback?.staleTaskId && data.controlCenter) {
    data.controlCenter.approvals = data.controlCenter.approvals.map(proposal =>
      proposal.id === reviewFeedback.staleTaskId ? { ...proposal, review: null } : proposal);
  }
  return <DashboardWorkspace data={data} selectedProject={selectedProject} csrfToken={csrfToken}
    params={{ task: params.task, taskView: params.taskView }}
    coreLocation={coreDestination()} buildId={process.env.VERCEL_GIT_COMMIT_SHA?.slice(0,12) || "Build identity not reported"}
    reviewFeedback={reviewFeedback}
    credentialHint={params.credential === "check" || params.credential === "unconfirmed" ? params.credential : undefined}
    showWorkbenchPreview={ownerWorkbenchEnabled()} showWorkbenchReads={ownerWorkbenchReadsEnabled()} />;
}

function coreDestination() {
  try { const url = new URL(process.env.BOB_CORE_BASE_URL || "https://bob-core.vercel.app"); return url.hostname === "bob-core.vercel.app" ? "Hosted BobCore · Vercel" : url.origin; }
  catch { return "Destination unverified"; }
}
