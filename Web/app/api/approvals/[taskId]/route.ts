import { NextRequest, NextResponse } from "next/server";

import { nativeReviewRedirect } from "@/lib/approval-feedback";
import { CoreRequestError, resolveDecisionApproval } from "@/lib/bob-core";
import { hasOwnerSession, validateOwnerCsrfToken } from "@/lib/session";
import { ownerAuthEnabled } from "@/lib/owner-auth";
import { TASK_ID } from "@/lib/task-contract";

const PROJECT_KEY = /^[a-z0-9][a-z0-9_-]{0,99}$/;
const PROJECT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DIGEST = /^[A-Za-z0-9_-]{43}$/;
const FIELDS = new Set([
  "csrfToken", "project", "action", "note", "expectedProjectId", "expectedVersion", "operationId", "binding",
  "expectedDecisionTitleHash", "expectedProposalDigest", "expectedRepositoryHash",
]);
const headers = { "cache-control": "private, no-store" };
const unconfirmed = "Confirmation unavailable. Check your project decisions before taking another action.";

function json(value: object, status: number) {
  return NextResponse.json(value, { status, headers });
}

// Native HTML submits the same fields as the enhanced form. Reject duplicates and oversized notes.
async function readForm(request: NextRequest) {
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/x-www-form-urlencoded") return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const bytes = new Uint8Array(8192);
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.byteLength > bytes.length) { await reader.cancel(); return null; }
    bytes.set(value, size);
    size += value.byteLength;
  }
  const fields = new URLSearchParams(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size)));
  for (const name of fields.keys()) {
    if (!FIELDS.has(name) || fields.getAll(name).length !== 1) return null;
  }
  return fields;
}

function conflictMessage(code: string | undefined) {
  switch (code) {
    case "approval_version_conflict":
      return "This proposal changed or was resolved. Refresh the workspace and review its current state.";
    case "decision_title_conflict":
      return "An active decision already uses this title. Review that decision before considering a replacement.";
    case "operation_conflict":
      return "This submission was already used for another action. Check the recorded decision before continuing.";
    case "project_binding_changed":
    case "approval_binding_changed":
      return "The review no longer matches this workspace or session. Reopen the proposal and review it again.";
    default:
      return "Review conflict. Refresh the workspace before continuing.";
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ taskId: string }> },
) {
  // Match the session/logout routes. Next can normalize a loopback or proxy
  // request URL to another hostname. Keep native redirects on the public
  // sign-in origin without trusting posted fields or forwarded headers.
  const returnBase = ownerAuthEnabled() ? process.env.BOB_AUTH_BASE_URL : request.url;
  const enhanced = request.headers.get("accept") === "application/json";
  const owner = await hasOwnerSession().catch(() => null);
  if (owner === null) return json({ error: "Owner access unavailable." }, 503);
  if (!owner) {
    return enhanced ? json({ error: "Sign in again to review this proposal." }, 401)
      : NextResponse.redirect(new URL("/login", returnBase), { status: 303, headers });
  }

  const { taskId } = await params;
  const form = await readForm(request).catch(() => null);
  if (!TASK_ID.test(taskId) || !form) return json({ error: "Invalid approval request." }, 400);
  if (!(await validateOwnerCsrfToken(form.get("csrfToken") ?? "").catch(() => false))) {
    return json({ error: "Invalid owner action token." }, 403);
  }

  const project = form.get("project") ?? "";
  const action = form.get("action");
  // Native form submissions use CRLF for textarea line breaks. Match the enhanced form's LF.
  const note = (form.get("note") ?? "").replace(/\r\n?/g, "\n");
  const versionText = form.get("expectedVersion") ?? "";
  const expectedVersion = Number(versionText);
  const expectedProjectId = form.get("expectedProjectId") ?? "";
  const expectedDecisionTitleHash = form.get("expectedDecisionTitleHash") ?? "";
  const expectedProposalDigest = form.get("expectedProposalDigest") ?? "";
  const expectedRepositoryHash = form.get("expectedRepositoryHash") ?? "";
  const binding = form.get("binding") ?? "";
  const operationId = form.get("operationId") ?? "";
  if (!PROJECT_KEY.test(project) || (action !== "approve" && action !== "reject")
      || note.length > 500 || !/^[1-9][0-9]{0,9}$/.test(versionText) || expectedVersion > 2_147_483_647
      || !PROJECT_ID.test(expectedProjectId) || !TASK_ID.test(operationId) || !DIGEST.test(binding)
      || !DIGEST.test(expectedDecisionTitleHash) || !DIGEST.test(expectedProposalDigest)
      || !DIGEST.test(expectedRepositoryHash)) {
    return json({ error: "Incomplete review. Refresh the workspace before continuing." }, 400);
  }

  const review = {
    taskId, project, expectedProjectId, expectedRepositoryHash, expectedProposalDigest, expectedVersion, operationId,
  };
  try {
    const result = await resolveDecisionApproval({
      ...review, expectedDecisionTitleHash, binding, action,
      ...(note.trim() ? { note: note.trim() } : {}),
    });
    if (enhanced) return json({ resolution: result.resolution, operationId: result.operationId }, 200);
    return nativeReviewRedirect(returnBase, review, {
      resolution: result.resolution, decisionId: result.decisionId, receiptDigest: result.receiptDigest,
    });
  } catch (error) {
    // Dependency messages and titles must stay out of URLs and untrusted error text.
    const status = error instanceof CoreRequestError && [400, 401, 403, 404, 409].includes(error.status)
      ? error.status : 503;
    const message = status === 409 && error instanceof CoreRequestError ? conflictMessage(error.code)
      : status === 503 ? unconfirmed : "Review unavailable. Check your access and refresh the workspace.";
    return enhanced ? json({ error: message }, status) : nativeReviewRedirect(returnBase, review, { error: message });
  }
}
