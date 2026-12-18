import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import type { createApp } from "../app.js";
import type { BobCoreConfig } from "../config.js";
import { NeonSharedContextStore, ProjectOperationBindingError } from "../context/neon-store.js";
import { TITLE_TRIM, titleKey } from "../context/title.js";
import { fingerprint, SharedContextOperationConflictError, SharedContextTaskVersionError } from "../context/operations.js";
import {
  BOB_INTERFACE_ID_HEADER,
  BOB_INTERFACE_PROJECT_HEADER,
  BOB_INTERFACE_SCOPES_HEADER,
  BOB_INTERFACE_SURFACE_HEADER,
} from "../security/interface-credential.js";

const reviewDigest = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const command = z.object({
  project: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_-]{0,99}$/),
  expectedProjectId: z.guid().toLowerCase(),
  expectedVersion: z.number().int().positive().max(2_147_483_647),
  operationId: z.uuid().toLowerCase(),
  expectedProposalDigest: reviewDigest.optional(),
  expectedRepositoryHash: reviewDigest.optional(),
  action: z.enum(["approve", "reject"]),
  note: z.string().trim().max(500).optional().transform(value => value || null),
}).strict().refine(body => (body.expectedProposalDigest === undefined) === (body.expectedRepositoryHash === undefined));

const proposal = z.object({
  kind: z.literal("decision_review"),
  decisionTitle: z.string().trim().min(1).max(300),
  proposal: z.string().trim().min(1).max(6000),
  reason: z.string().trim().max(6000).nullish().transform(value => value || null),
});
class ReviewChanged extends Error {}
class DecisionConflict extends Error {}

type Request = z.output<typeof command> & { taskId: string; interfaceId: string };
type ActiveDecision = { id: string; title: string; decision: string; reason: string | null };

function resolveReview(store: NeonSharedContextStore, ownerId: string, input: Request) {
  const { project, expectedProjectId: projectId, taskId, expectedVersion, operationId,
    interfaceId, action, note } = input;
  const kind = "decision.review";
  return store.runProjectOperation({
    ownerId, projectId, operationId, expectedProjectKey: project, kind,
    fingerprint: fingerprint({ kind, request: input }),
  }, async (transaction, sql) => {
    // The project lock is shared with proposal creation/revision and is held
    // through the receipt insert. Task versions advance via migration 003.
    const task = await transaction.findTaskById(ownerId, projectId, taskId);
    if (!task || task.version !== expectedVersion ||
        !["open", "blocked", "in_progress"].includes(task.status)) throw new ReviewChanged();
    const parsed = proposal.safeParse(task.metadata);
    if (!parsed.success) throw new ReviewChanged();
    const { decisionTitle, proposal: text, reason } = parsed.data;
    // Pre-binding receipts may replay before the callback. Every new action
    // must match both the displayed proposal and the locked project repository.
    if (!input.expectedProposalDigest || !input.expectedRepositoryHash) throw new ReviewChanged();
    const [row] = await sql`
      SELECT repository FROM public.bob_projects WHERE owner_id = ${ownerId}
        AND id = ${projectId}::uuid AND deleted_at IS NULL AND status = 'active'
    ` as Array<{ repository: string | null }>;
    if (!row || (row.repository !== null && typeof row.repository !== "string")) throw new ReviewChanged();
    const digest = fingerprint(parsed.data);
    const proposalDigest = Buffer.from(digest, "hex").toString("base64url");
    const repositoryHash = Buffer.from(fingerprint(row.repository), "hex").toString("base64url");
    if (input.expectedProposalDigest !== proposalDigest || input.expectedRepositoryHash !== repositoryHash)
      throw new ReviewChanged();
    const resolution = action === "approve" ? "approved" : "rejected";
    const reviewed = { reviewTaskId: taskId, reviewedVersion: expectedVersion, operationId,
      proposalDigest: digest, resolvedByInterface: interfaceId };
    let decisionId: string | null = null;
    if (action === "approve") {
      // Exact existing content is safe to reference. A replacement requires a
      // separate owner-reviewed supersession. Never infer one from the title.
      const active = await sql`
        SELECT id, title, decision, reason FROM public.bob_decisions
        WHERE owner_id = ${ownerId} AND project_id = ${projectId}::uuid AND status = 'active'
          AND lower(normalize(btrim(title, ${TITLE_TRIM}), NFC) COLLATE pg_catalog."unicode") = ${titleKey(decisionTitle)}
        LIMIT 2 FOR UPDATE
      ` as ActiveDecision[];
      const existing = active[0];
      if (active.length > 1 || (existing && (existing.title !== decisionTitle ||
          existing.decision !== text || existing.reason !== reason))) throw new DecisionConflict();
      if (existing) {
        decisionId = existing.id;
      } else {
        decisionId = crypto.randomUUID();
        const metadata = { ...reviewed, approvedByInterface: interfaceId,
          approvedAt: new Date().toISOString(), note };
        const inserted = await sql`
          INSERT INTO public.bob_decisions (
            id, owner_id, project_id, title, decision, reason, status, source, metadata
          ) VALUES (
            ${decisionId}::uuid, ${ownerId}, ${projectId}::uuid, ${decisionTitle}, ${text},
            ${reason}, 'active', 'control-center', ${JSON.stringify(metadata)}::jsonb
          ) RETURNING id
        ` as { id: string }[];
        if (inserted[0]?.id !== decisionId) throw new ReviewChanged();
      }
    }

    const updated = await transaction.updateTask({
      ownerId, projectId, taskId, expectedVersion, status: "done",
      metadata: { resolution, resolvedAt: new Date().toISOString(),
        resolvedByInterface: interfaceId, resolutionNote: note, decisionId,
        resolutionOperationId: operationId, reviewedVersion: expectedVersion,
        proposalDigest: reviewed.proposalDigest },
    });
    if (!updated || updated.version !== expectedVersion + 1 || updated.status !== "done")
      throw new ReviewChanged();
    const event = await transaction.recordEvent({
      ownerId, projectId, eventType: "decision." + resolution, source: "web",
      summary: "Decision " + resolution + " in Bob Control Center: " + decisionTitle,
      details: { ...reviewed, interfaceId, decisionId, decisionTitle, resolvedVersion: updated.version },
    });
    return { proposalDigest, repositoryHash, resolution, operationId, taskId, projectId, reviewedVersion: expectedVersion,
      resolvedVersion: updated.version, decisionTitle, decisionId, eventId: event.id, idempotent: false };
  });
}

export function mountBobControlCenterApprovalTransaction(
  app: ReturnType<typeof createApp>,
  config: BobCoreConfig,
): void {
  const store = config.databaseURL ? new NeonSharedContextStore(config.databaseURL) : null;
  // A new route also protects a new Web client talking to an older Core
  // that would otherwise ignore the new version and project requirements.
  app.post("/v1/control-center/approvals/:taskId", context =>
    context.json({ error: { code: "approval_refresh_required",
      message: "Reload the approval inbox to review the current proposal.",
      requestId: context.get("requestId") } }, 409));

  app.post("/v1/control-center/approvals/:taskId/review", bodyLimit({
    maxSize: 8192, onError: context =>
      context.json({ error: { code: "request_too_large", requestId: context.get("requestId") } }, 413),
  }), async context => {
    const requestId = context.get("requestId");
    const fail = (status: 400 | 403 | 409 | 415 | 503, code: string, message: string) =>
      context.json({ error: { code, message, requestId } }, status);
    const interfaceId = context.req.header(BOB_INTERFACE_ID_HEADER)?.trim();
    const scopes = new Set((context.req.header(BOB_INTERFACE_SCOPES_HEADER) ?? "").split(","));
    if (!interfaceId || context.req.header(BOB_INTERFACE_SURFACE_HEADER) !== "web" ||
        context.req.header(BOB_INTERFACE_PROJECT_HEADER) !== undefined ||
        !scopes.has("control-center:owner") || !scopes.has("decision:review"))
      return fail(403, "decision_review_scope_forbidden", "Owner review access is required.");
    if (!/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(context.req.header("content-type") ?? ""))
      return fail(415, "unsupported_media_type", "A JSON review request is required.");
    const taskId = z.uuid().toLowerCase().safeParse(context.req.param("taskId"));
    const body = command.safeParse(await context.req.json().catch(() => null));
    if (!taskId.success || !body.success)
      return fail(400, "invalid_approval_request", "Reload and review the exact project and proposal version.");
    if (!store) return fail(503, "control_center_not_configured", "Owner reviews are unavailable.");
    try {
      const receipt = await resolveReview(store, config.ownerId, {
        ...body.data, taskId: taskId.data, interfaceId,
      });
      return context.json({ ...receipt, requestId });
    } catch (error) {
      if (error instanceof ProjectOperationBindingError)
        return fail(409, "project_binding_changed", "The selected workspace changed. Reload the inbox.");
      if (error instanceof ReviewChanged || error instanceof SharedContextTaskVersionError)
        return fail(409, "approval_version_conflict", "The proposal changed or closed. Review the current version.");
      if (error instanceof DecisionConflict)
        return fail(409, "decision_title_conflict", "An active decision already uses this title. Review it separately.");
      if (error instanceof SharedContextOperationConflictError)
        return fail(409, "operation_conflict", "This review request conflicts with a previous operation.");
      return fail(503, "decision_review_unavailable", "The outcome could not be confirmed. Check the inbox before retrying.");
    }
  });
}
