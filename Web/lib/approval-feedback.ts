import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { currentReviewSource, matchingReviewDecision, verifiedReviewProject } from "./bob-core";
import { reviewCookieName } from "./review-cookie";
import {
  decisionBindingMatches, ownerReviewFeedbackBinding, ownerSessionCookie, reviewRepositoryHash,
} from "./session";
import { TASK_ID } from "./task-contract";
import type { DashboardData } from "./types";

type Review = {
  project: string;
  expectedProjectId: string;
  expectedRepositoryHash: string;
  taskId: string;
  expectedVersion: number;
  expectedProposalDigest: string;
  operationId: string;
};

type Result = { error: string } | {
  resolution: "approved" | "rejected";
  decisionId: string | null;
  receiptDigest: string;
};

type Pending = { review: Review; result: Result; expiresAt: number };
export type ReviewFeedback = {
  kind: "confirmed" | "unconfirmed";
  message: string;
  readback: string | null;
  staleTaskId?: string;
};

const lifetimeSeconds = 60;
const unavailable: ReviewFeedback = {
  kind: "unconfirmed", readback: null,
  message: "This one-time result is unavailable. Verify the selected project and check decisions and the inbox before reviewing again.",
};

// A redirect and page render can be separate Next bundles. Keep only bounded, short-lived
// receipt references on the issuing Node worker. Another worker, an eviction or a restart
// yields no confirmation. Neither a link nor a replayed cookie can reconstruct a record.
const worker = globalThis as typeof globalThis & { bobReviewResults?: Map<string, Pending> };
const pending = worker.bobReviewResults ??= new Map<string, Pending>();

export async function nativeReviewRedirect(returnBase: string | undefined, review: Review, result: Result) {
  const id = randomUUID();
  const url = new URL("/", returnBase);
  url.searchParams.set("project", review.project);
  url.searchParams.set("review", id);
  url.hash = "approvals";
  const response = NextResponse.redirect(url, { status: 303, headers: { "cache-control": "private, no-store" } });
  const entry = { review, result, expiresAt: Date.now() + lifetimeSeconds * 1000 };
  const proof = await ownerReviewFeedbackBinding(JSON.stringify([id, entry])).catch(() => null);
  if (!proof) return response;

  for (const [key, value] of pending) {
    if (value.expiresAt <= Date.now() || pending.size >= 128) pending.delete(key);
  }
  pending.set(id, entry);
  response.cookies.set(reviewCookieName(id), proof, { ...ownerSessionCookie.options, maxAge: lifetimeSeconds });
  return response;
}

/** Called only after the dashboard has authenticated the owner and refreshed both sources. */
export async function consumeReviewFeedback(
  query: Record<string, unknown>, data: DashboardData,
): Promise<ReviewFeedback | null> {
  const id = query.review;
  if (id === undefined) return null;
  if (typeof id !== "string" || !TASK_ID.test(id)) return unavailable;
  const entry = pending.get(id);
  // No await between lookup and deletion. Even concurrent requests with the same proof
  // get at most one display, and a failed verification cannot be retried on a new project.
  pending.delete(id);
  if (!entry || entry.expiresAt <= Date.now() || query.project !== entry.review.project ||
      Object.keys(query).some(key => key !== "project" && key !== "review")) return unavailable;

  const cookie = (await cookies()).get(reviewCookieName(id))?.value;
  if (!cookie) return unavailable;
  const proof = await ownerReviewFeedbackBinding(JSON.stringify([id, entry])).catch(() => null);
  if (!proof || !decisionBindingMatches(cookie, proof) || entry.expiresAt <= Date.now()) return unavailable;

  const { review, result } = entry;
  const { context, controlCenter } = data;
  const project = verifiedReviewProject(context, controlCenter, review.project);
  if (!context || !controlCenter || !project || project.id !== review.expectedProjectId ||
      reviewRepositoryHash(project.repository) !== review.expectedRepositoryHash) return unavailable;
  if ("error" in result) return { kind: "unconfirmed", message: result.error, readback: null };

  const message = `Decision proposal was ${result.resolution}.`;
  if (controlCenter.approvals.some(proposal => typeof proposal.id === "string"
      && proposal.id.toLowerCase() === review.taskId)) {
    return {
      kind: "confirmed", message, staleTaskId: review.taskId,
      readback: "The latest inbox still lists this proposal. Refresh the workspace before reviewing again.",
    };
  }
  let readback = "The latest inbox snapshot did not return this proposal.";
  if (context.tasks.some(task => typeof task?.id === "string" && task.id.toLowerCase() === review.taskId)) {
    readback = "The task snapshot still lists this proposal. Refresh the workspace to check.";
  } else if (result.resolution === "approved") {
    readback = !currentReviewSource(context, "decisions")
      ? "The decision snapshot is unavailable or out of date. Refresh the workspace to check."
      : matchingReviewDecision(context, result.decisionId, review.expectedProposalDigest)
        ? "The latest snapshot also shows the matching active decision."
        : "The latest snapshot did not show the matching active decision. Refresh the workspace to check.";
  }
  return { kind: "confirmed", message, readback };
}
