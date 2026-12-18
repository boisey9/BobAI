import type { ProjectEventItem } from "./types.js";

export const PROPOSAL_SUMMARY = "Decision proposed for owner review.";

export function decisionSummary(type: unknown): string | null {
  switch (type) {
    case "decision.proposed": return PROPOSAL_SUMMARY;
    case "decision.approved": return "Decision approved.";
    case "decision.rejected": return "Decision rejected.";
    default: return null;
  }
}

// Older events can carry the entire proposal, notes or free text in the summary.
// Project only the review state. Leave the original audit and retry keys intact.
export function sharedEvent<T extends Pick<ProjectEventItem, "eventType" | "summary" | "details">>(event: T) {
  const summary = decisionSummary(event.eventType);
  if (!summary) return event;
  const proposed = event.eventType === "decision.proposed";
  const details: Record<string, unknown> = {};
  if (proposed && event.details.approvalRequired === true) details.approvalRequired = true;
  for (const key of proposed ? ["reviewVersion"] : ["reviewedVersion", "resolvedVersion"]) {
    const version = event.details[key];
    if (typeof version === "number" && Number.isSafeInteger(version) && version > 0)
      details[key] = version;
  }
  return { ...event, summary, details };
}
