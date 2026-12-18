import { createHash } from "node:crypto";
import type {
  ActivityItem,
  ContextPackage,
  ControlCenterAdminData,
  CoreStatus,
  DashboardData,
  InterfaceCredentialSummary,
  PendingApproval,
  TaskPage,
  TaskDetail,
  TaskMutation,
  TaskReceipt,
  TaskView,
} from "@/lib/types";
import { TASK_ID } from "@/lib/task-contract";
import { getOwnerTaskBinding, taskBindingMatches, getOwnerProjectBinding, projectBindingMatches } from "@/lib/session";
import { publicProjectReadiness, publicProjectReceipt, type ProjectCreation, type ProjectReadiness, type ProjectReceipt } from "@/lib/project-contract";
import { decisionBindingMatches, ownerDecisionBinding, reviewRepositoryHash, signOwnerCheckpointReview } from "@/lib/session";
import { CORE_ORIGIN, type CheckpointBody } from "@/lib/checkpoint-import-contract";

const REQUEST_TIMEOUT_MS = 15_000;

function checkpointConnection() {
  const current = configuration();
  if (process.env.VERCEL_ENV !== "production" || current.baseURL !== CORE_ORIGIN)
    throw new Error("Checkpoint import requires the pinned Production Core connection.");
  return current;
}
export async function getCheckpointImportContext(project: string): Promise<unknown> {
  checkpointConnection(); return getProjectContext(project);
}
export async function writeCheckpointImport(project: string, body: CheckpointBody & { expectedProjectId: string }): Promise<unknown> {
  checkpointConnection(); return requestCore(`/v1/handoffs?${new URLSearchParams({ project })}`, { method: "POST", body });
}
export async function signCheckpointImportReview(payload: string): Promise<string> {
  const { baseURL, token } = checkpointConnection();
  return signOwnerCheckpointReview({ payload, coreBaseURL: baseURL, coreCredential: token });
}

type CoreErrorBody = {
  error?: {
    code?: string;
    message?: string;
    requestId?: string;
    current?: unknown;
  };
};

type CoreRequestOptions = {
  timeoutMs?: number;
  method?: "GET" | "POST" | "PATCH";
  body?: Record<string, unknown>;
};

export class CoreRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly requestId?: string,
    readonly current?: unknown,
  ) { super(message); }
}

function configuration() {
  const baseURL = (
    process.env.BOB_CORE_BASE_URL?.trim() || "https://bob-core.vercel.app"
  ).replace(/\/$/, "");
  const token = process.env.BOB_CORE_DEVICE_TOKEN?.trim();

  if (!token) {
    throw new Error(
      "BOB_CORE_DEVICE_TOKEN is not configured for the web server.",
    );
  }
  if (
    process.env.NODE_ENV === "production" &&
    !baseURL.startsWith("https://")
  ) {
    throw new Error("BOB_CORE_BASE_URL must use HTTPS in production.");
  }

  return { baseURL, token };
}

function coreResponse(
  path: string,
  options: CoreRequestOptions = {},
): Promise<Response> {
  const { baseURL, token } = configuration();
  const method = options.method ?? "GET";
  return fetch(`${baseURL}${path}`, {
    method,
    redirect: "error",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/json",
      "user-agent": "Bob-Control-Center-Web/0.2",
      ...(process.env.VERCEL_ENV === "preview" &&
      process.env.BOB_CORE_PREVIEW_BYPASS_SECRET &&
      new URL(baseURL).hostname.endsWith(".vercel.app")
        ? { "x-vercel-protection-bypass": process.env.BOB_CORE_PREVIEW_BYPASS_SECRET }
        : {}),
      ...(options.body ? { "content-type": "application/json" } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
    cache: "no-store",
    signal: AbortSignal.timeout(options.timeoutMs ?? REQUEST_TIMEOUT_MS),
  });
}

async function requestCore<T>(path: string, options: CoreRequestOptions = {}): Promise<T> {
  const response = await coreResponse(path, options);
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as CoreErrorBody;
    const message =
      body.error?.message || `Bob Core returned HTTP ${response.status}.`;
    const requestId = body.error?.requestId;
    throw new CoreRequestError(requestId ? `${message} Request: ${requestId}` : message,
      response.status, body.error?.code, requestId, body.error?.current);
  }

  return (await response.json()) as T;
}

const workbenchReadPaths = new Set(["/v1/control-center", "/v1/workbench/tasks", "/v1/workbench/context"]);

// The owner Workbench uses the same server credential and destination as the dashboard.
export function readWorkbenchCore(path: string): Promise<Response> {
  const [endpoint = ""] = path.split("?", 1);
  const directoryMode = new URLSearchParams(path.slice(endpoint.length + 1)).getAll("view");
  if (!workbenchReadPaths.has(endpoint) || path.includes("#")
    || (endpoint === "/v1/control-center" && (directoryMode.length !== 1 || directoryMode[0] !== "workbench"))) {
    throw new Error("Invalid Workbench read path.");
  }
  return coreResponse(path);
}

function validTaskDescription(value: unknown, requiresApproval: boolean) {
  if (value === null) return true;
  if (typeof value !== "string") return false;
  if (!requiresApproval) return value.length <= 2_000;
  // Migration 002 allows 6,000 PostgreSQL characters, including supplementary Unicode.
  return value.length <= 6_000 || (value.length <= 12_000 && Array.from(value).length <= 6_000);
}

// Do not forward the mutation API's internal owner ID or metadata to a browser.
export function publicTask(task: TaskView & { metadata?: Record<string, unknown> }): TaskView {
  const requiresApproval = task?.requiresApproval === true || task?.metadata?.kind === "decision_review";
  if (!task || !TASK_ID.test(task.id) || !TASK_ID.test(task.projectId)
      || !Number.isSafeInteger(task.version) || task.version < 1
      || typeof task.title !== "string" || !task.title.trim() || task.title.length > 180
      || !validTaskDescription(task.description, requiresApproval)
      || !["open", "in_progress", "blocked", "done", "cancelled"].includes(task.status)
      || !["low", "normal", "high", "critical"].includes(task.priority) || typeof task.source !== "string"
      || !validTimestamp(task.createdAt) || !validTimestamp(task.updatedAt)
      || (task.dueAt !== null && !validTimestamp(task.dueAt))
      || (task.completedAt !== null && !validTimestamp(task.completedAt))) {
    throw new Error("Core returned invalid task details.");
  }
  return {
    id: task.id, projectId: task.projectId, version: task.version, title: task.title,
    description: task.description, status: task.status, priority: task.priority,
    source: task.source, dueAt: task.dueAt, createdAt: task.createdAt,
    updatedAt: task.updatedAt, completedAt: task.completedAt,
    editable: !requiresApproval && task.status !== "cancelled" && task.editable !== false,
    requiresApproval,
  };
}

function validTimestamp(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
}

function publicTaskProject(project: TaskPage["project"], key: string) {
  if (!project || project.projectKey !== key || !TASK_ID.test(project.id) || typeof project.name !== "string") {
    throw new Error("Core returned an unexpected task workspace.");
  }
  return { id: project.id, projectKey: project.projectKey, name: project.name };
}

async function bindTaskProject(project: TaskPage["project"]) {
  const { baseURL, token } = configuration();
  return getOwnerTaskBinding({ projectKey: project.projectKey, projectId: project.id, coreBaseURL: baseURL, coreCredential: token });
}

export async function getTasks(project: string, cursor?: string): Promise<TaskPage> {
  const query = new URLSearchParams({ project, limit: "30", ...(cursor ? { cursor } : {}) });
  const result = await requestCore<TaskPage>(`/v1/tasks?${query}`);
  const identity = publicTaskProject(result.project, project);
  if (result.authority !== "bob-core" || !Array.isArray(result.tasks) || !validTimestamp(result.checkedAt)
      || (result.nextCursor !== null && !TASK_ID.test(result.nextCursor))
      || result.tasks.some(task => task.projectId !== result.project.id)) {
    throw new Error("Core returned an unexpected task workspace.");
  }
  return { authority: result.authority, project: identity, tasks: result.tasks.map(publicTask),
    nextCursor: result.nextCursor, checkedAt: result.checkedAt, taskBinding: await bindTaskProject(identity) };
}

export async function getTask(project: string, id: string): Promise<TaskDetail> {
  const result = await requestCore<TaskDetail>(`/v1/tasks/${encodeURIComponent(id)}?${new URLSearchParams({ project })}`);
  const identity = publicTaskProject(result.project, project);
  if (result.authority !== "bob-core" || !validTimestamp(result.checkedAt)
      || result.task.id !== id || result.task.projectId !== result.project.id) {
    throw new Error("Core returned an unexpected task workspace.");
  }
  return { authority: result.authority, project: identity, task: publicTask(result.task), checkedAt: result.checkedAt, taskBinding: await bindTaskProject(identity) };
}

export async function saveTask(project: string, input: TaskMutation, binding: string, id?: string): Promise<TaskReceipt> {
  // Bind the response to Core's canonical project ID before issuing a write.
  const page = await getTasks(project);
  const identity = page.project;
  if (!taskBindingMatches(binding, page.taskBinding)) {
    throw new CoreRequestError("Task connection changed. No mutation was sent.", 403, "task_binding_changed");
  }
  let result: TaskReceipt;
  try {
    result = await requestCore<TaskReceipt>(`/v1/tasks${id ? `/${encodeURIComponent(id)}` : ""}?${new URLSearchParams({ project })}`,
      { method: id ? "PATCH" : "POST", body: { ...input, expectedProjectId: identity.id } });
  } catch (error) {
    if (error instanceof CoreRequestError && error.code === "project_binding_changed") {
      throw new CoreRequestError("Task connection changed. Core rejected the mutation.", 403, "task_binding_changed");
    }
    if (error instanceof CoreRequestError && error.code === "task_version_conflict") {
      const current = publicTask(error.current as TaskView);
      if (!id || current.id !== id || current.projectId !== identity.id) throw new Error("Core returned an unexpected conflict.");
    }
    throw error;
  }
  const task = publicTask(result.task);
  if (typeof result.created !== "boolean" || typeof result.changed !== "boolean" || typeof result.idempotent !== "boolean"
      || task.projectId !== identity.id || (id && task.id !== id)
      || (id ? result.created || task.version !== input.expectedVersion! + (result.changed ? 1 : 0)
        : !result.created || !result.changed || task.version !== 1 || task.status !== "open")
      || (input.title !== undefined && task.title !== input.title.trim())
      || (input.newTitle !== undefined && task.title !== input.newTitle.trim())
      || (input.description !== undefined && task.description !== (input.description?.trim() || null))
      || (input.status !== undefined && task.status !== input.status)
      || (input.priority !== undefined && task.priority !== input.priority)
      || (input.dueAt !== undefined && task.dueAt !== (input.dueAt === null ? null : new Date(input.dueAt).toISOString()))) {
    throw new Error("Core returned an unexpected task receipt.");
  }
  return { task, created: result.created, changed: result.changed, idempotent: result.idempotent };
}

export async function getCoreStatus(): Promise<CoreStatus> {
  return requestCore<CoreStatus>("/v1/status");
}

export async function getProjectCreationReadiness(): Promise<ProjectReadiness> {
  const result = publicProjectReadiness(await requestCore<unknown>("/v1/control-center/projects/new"));
  if (!result) throw new Error("Core returned an unexpected project anchor.");
  const { baseURL, token } = configuration();
  return { ...result, projectBinding: await getOwnerProjectBinding({ anchorId: result.anchor.id, coreBaseURL: baseURL, coreCredential: token }) };
}

export async function createProject(input: ProjectCreation, binding: string): Promise<ProjectReceipt> {
  // Re-read the trusted anchor immediately before the write. Core also checks
  // its identity inside the transaction, so replacing it cannot redirect a retry.
  const ready = await getProjectCreationReadiness();
  if (input.expectedAnchorId !== ready.anchor.id || !projectBindingMatches(binding, ready.projectBinding)) {
    throw new CoreRequestError("Project connection changed. No mutation was sent.", 403, "project_binding_changed");
  }
  const result = publicProjectReceipt(await requestCore<unknown>("/v1/control-center/projects", {
    method: "POST", body: { ...input, expectedAnchorId: ready.anchor.id },
  }), input);
  if (!result) throw new Error("Core returned an unexpected project receipt.");
  return result;
}

export async function chatWithBob(input: {
  projectKey: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
}) {
  const context = await getProjectContext(input.projectKey);
  if (!context.revision || context.project.projectKey !== input.projectKey) {
    throw new Error(
      "This Core deployment needs the shared-context update before workspace chat can be used.",
    );
  }
  return requestCore<{
    message: { role: "assistant"; content: string };
    context?: {
      revision: string;
      partial: boolean;
      sources: Record<string, { checkedAt: string }>;
    };
  }>("/v1/chat", { method: "POST", body: input, timeoutMs: 50_000 });
}

export async function getProjectContext(
  projectKey: string,
): Promise<ContextPackage> {
  const query = new URLSearchParams({
    project: projectKey,
    surface: "web",
  });
  const response = await requestCore<{ context: ContextPackage }>(
    `/v1/context?${query.toString()}`,
  );
  const context = response.context;
  if (!context || context.authority?.source !== "bob-core"
      || context.request?.projectKey !== projectKey || context.request?.surface !== "web"
      || context.project?.projectKey !== projectKey || !validProjectId(context.project.id)
      || context.project.status !== "active" || !validTimestamp(context.generatedAt)
      || !Array.isArray(context.decisions) || !Array.isArray(context.tasks)
      || context.tasks.some(task => !task || typeof task.id !== "string" || typeof task.status !== "string")
      || !Array.isArray(context.memories) || !Array.isArray(context.recentEvents)) {
    throw new Error("Core returned an unexpected project context.");
  }
  return context;
}

export async function getActivity(
  projectKey: string,
  limit = 50,
): Promise<ActivityItem[]> {
  const query = new URLSearchParams({
    project: projectKey,
    limit: String(Math.max(1, Math.min(limit, 100))),
  });
  const response = await requestCore<{ activity: ActivityItem[] }>(
    `/v1/activity?${query.toString()}`,
  );
  if (!Array.isArray(response.activity) || response.activity.some(event => event.projectKey !== projectKey)) {
    throw new Error("Core returned unexpected project activity.");
  }
  return response.activity;
}

const PROJECT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validProjectId(value: unknown): value is string {
  // Core accepts registered GUIDs including older, non-v4 project IDs.
  return typeof value === "string" && PROJECT_ID.test(value) && value !== "00000000-0000-0000-0000-000000000000";
}

type DecisionReview = {
  project: string;
  expectedProjectId: string;
  expectedDecisionTitleHash: string;
  expectedRepositoryHash: string;
  expectedProposalDigest: string;
  taskId: string;
  expectedVersion: number;
  operationId: string;
};

// Bind the exact title without relying on browser form serialization of its line breaks.
function decisionTitleHash(title: string) {
  return createHash("sha256").update(title, "utf8").digest("base64url");
}

// Match the canonical field order in Core's decision_review fingerprint. Bind
// the displayed wording without putting proposal text or rationale in the form.
export function reviewProposalDigest(decisionTitle: string, proposal: string, reason: string | null) {
  return createHash("sha256").update(JSON.stringify({ decisionTitle, kind: "decision_review", proposal, reason }))
    .digest("base64url");
}

function decisionBinding(input: DecisionReview) {
  const { baseURL, token } = configuration();
  return ownerDecisionBinding({ ...input, coreBaseURL: baseURL, coreCredential: token });
}

async function readAdministration(
  projectKey: string,
): Promise<ControlCenterAdminData> {
  const query = new URLSearchParams({ project: projectKey });
  const result = await requestCore<ControlCenterAdminData>(
    `/v1/control-center?${query.toString()}`,
  );
  if (result.selectedProject?.projectKey !== projectKey) throw new Error("Core returned an unexpected control workspace.");
  if (!Array.isArray(result.projects) || !Array.isArray(result.approvals) || result.approvals.length > 50
      || result.approvals.some(item => !item || typeof item !== "object" || Array.isArray(item))) {
    throw new Error("Approval inbox unavailable.");
  }
  // A review is a Web capability. Never trust one supplied by an upstream response.
  return { ...result, approvals: result.approvals.map(item => ({ ...item, review: null })) };
}

function reviewTime(value: unknown): value is string {
  // Both Core projections emit UTC ISO timestamps. Round-trip to reject invalid
  // calendar dates that Date.parse silently normalizes.
  return validTimestamp(value) && new Date(value).toISOString() === value;
}

function currentReviewSnapshot(value: unknown) {
  if (!reviewTime(value)) return false;
  const age = Date.now() - Date.parse(value);
  return age >= -30_000 && age <= 5 * 60_000;
}

// A recent context envelope cannot make an old, missing or contradictory
// source check current. A bounded source can still prove a positive match.
export function currentReviewSource(context: ContextPackage, name: "tasks" | "decisions") {
  const source = context.sources?.[name];
  if (source?.status !== "available" || typeof source.truncated !== "boolean"
      || (source.truncated && !context.partial) || !currentReviewSnapshot(source.checkedAt)
      || source.checkedAt > context.generatedAt) return false;
  const latest = source.latestChangeAt;
  return latest == null || (reviewTime(latest) && latest <= context.generatedAt &&
    context[name].every(row => row && reviewTime(row.updatedAt) && row.updatedAt <= latest));
}

function reviewText(value: unknown, maximum: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= maximum
    && value.trim() === value && !value.includes("\0");
}

// Only for detecting ambiguity. Signed proposal and receipt fields stay exact.
function reviewTitleKey(title: string) {
  return title.trim().normalize("NFC").toLowerCase();
}

export function verifiedReviewProject(
  context: ContextPackage | null, admin: ControlCenterAdminData | null, projectKey: string,
) {
  const project = context?.project;
  const selected = admin?.selectedProject;
  if (!context || !project || !admin || !selected || !/^[a-z0-9][a-z0-9_-]{0,99}$/.test(projectKey)
      || context.authority?.source !== "bob-core" || context.authority.version !== "0.2"
      || !reviewText(context.authority.rule, 4_000)
      || context.request?.surface !== "web" || context.request.projectKey !== projectKey
      || typeof context.revision !== "string" || !/^[a-f0-9]{64}$/.test(context.revision)
      || typeof context.partial !== "boolean" || !currentReviewSnapshot(context.generatedAt) || !currentReviewSnapshot(admin.generatedAt)
      || !validProjectId(project.id) || project.id !== project.id.toLowerCase() || selected.id !== project.id
      || project.projectKey !== projectKey || project.status !== "active" || !reviewText(project.name, 200)
      || !(project.repository === null || reviewText(project.repository, 500))
      || !reviewTime(project.updatedAt) || project.updatedAt > context.generatedAt || project.updatedAt > admin.generatedAt
      || !Array.isArray(admin.projects)) return null;

  // Directory entries normally omit the ID. If present it must also agree.
  const matches = admin.projects.filter(item => item?.projectKey === projectKey);
  if (matches.length !== 1 || [selected, ...matches].some(item =>
    item.projectKey !== projectKey || item.status !== "active" || item.name !== project.name
    || item.repository !== project.repository || item.updatedAt !== project.updatedAt
    || ("id" in item && item.id !== project.id))) return null;
  return { id: project.id, projectKey, repository: project.repository };
}

// Match SharedContextService.proposeDecision. The original task source is
// retained on revision, but the description credits the revising surface.
function reviewDescription(item: PendingApproval) {
  const describe = (reason: string | null) => [
    `Decision proposed by ${item.surface ?? item.source}.`,
    "",
    item.proposal,
    ...(reason ? ["", `Reason: ${reason}`] : []),
    "",
    "This proposal is not authoritative until the owner approves it.",
  ].join("\n");
  const full = describe(item.reason);
  return full.length <= 6_000 ? full : describe("See the full reason in Approvals.");
}

function completeReview(item: PendingApproval, admin: ControlCenterAdminData, context: ContextPackage) {
  if (typeof item.id !== "string" || !TASK_ID.test(item.id) || item.id !== item.id.toLowerCase()
      || ("projectId" in item && item.projectId !== context.project.id)
      || admin.approvals.filter(other => typeof other.id === "string" && other.id.toLowerCase() === item.id).length !== 1
      || !Number.isSafeInteger(item.version) || item.version < 1 || item.version > 2_147_483_647
      || !["open", "in_progress", "blocked"].includes(item.status)
      || !["low", "normal", "high", "critical"].includes(item.priority)
      || typeof item.title !== "string" || !item.title.trim() || item.title.length > 180 || item.title.includes("\0") || !reviewText(item.decisionTitle, 300)
      || !reviewText(item.proposal, 6_000) || !(item.reason === null || reviewText(item.reason, 6_000))
      || !reviewText(item.source, 100) || !(item.surface === null || reviewText(item.surface, 100))
      || !(item.interfaceId === null || reviewText(item.interfaceId, 500))
      || !reviewTime(item.createdAt) || !reviewTime(item.updatedAt)
      || item.createdAt > item.updatedAt || item.updatedAt > admin.generatedAt
      || item.updatedAt > context.generatedAt || !currentReviewSource(context, "tasks")) return false;

  const title = reviewTitleKey(item.decisionTitle);
  if (admin.approvals.some(other => other !== item && typeof other.decisionTitle === "string"
      && reviewTitleKey(other.decisionTitle) === title)) return false;

  // The shared context is bounded. A task may be absent, but a returned
  // record for the same ID must agree with the inbox snapshot.
  const matches = context.tasks.filter(task => typeof task?.id === "string" && task.id.toLowerCase() === item.id);
  if (!matches.length) return context.sources?.tasks?.truncated === true;
  return matches.length === 1 && matches.every(task =>
    task.id === item.id && task.version === item.version && task.status === item.status && task.updatedAt === item.updatedAt
    && task.title === item.title && task.source === item.source && task.priority === item.priority
    && task.projectId === context.project.id && task.description === reviewDescription(item)
    && (!("createdAt" in task) || task.createdAt === item.createdAt)
    && (!("completedAt" in task) || task.completedAt === null)
    && ("metadata" in task && (task.metadata as {kind?:unknown} | null)?.kind === "decision_review")
    && (!("requiresApproval" in task) || task.requiresApproval === true));
}

export function matchingReviewDecision(context: ContextPackage, decisionId: string | null, digest: string) {
  if (!decisionId) return false;
  const matches = context.decisions.filter(row =>
    typeof row?.id === "string" && row.id.toLowerCase() === decisionId.toLowerCase());
  const decision = matches[0];
  if (matches.length !== 1 || decision.id !== decisionId || decision.projectId !== context.project.id
      || decision.status !== "active" || !reviewTime(decision.updatedAt) || decision.updatedAt > context.generatedAt
      || !reviewText(decision.title, 300) || !reviewText(decision.decision, 6_000)
      || !(decision.reason === null || reviewText(decision.reason, 6_000))
      || reviewProposalDigest(decision.title, decision.decision, decision.reason) !== digest) return false;
  // Core treats titles as case-insensitive. Another active row with the same
  // title would make this read ambiguous even if it had a different UUID.
  const key = reviewTitleKey(decision.title);
  return !context.decisions.some(row => row !== decision && row?.status === "active"
    && typeof row.title === "string" && reviewTitleKey(row.title) === key);
}

async function prepareReviews(
  projectKey: string, context: ContextPackage | null, result: ControlCenterAdminData, errors: string[],
) {
  const project = verifiedReviewProject(context, result, projectKey);
  if (!project || !context) {
    if (result.approvals.length) errors.push(context && result.selectedProject.id
      ? "Review unavailable. Project snapshots disagree or lack verification details. Refresh the workspace."
      : "Review unavailable. Project identity could not be verified. Refresh the workspace.");
    return result;
  }
  const expectedProjectId = project.id;
  const expectedRepositoryHash = reviewRepositoryHash(project.repository);
  const approvals = await Promise.all(result.approvals.map(async approval => {
    if (!completeReview(approval, result, context)) return approval;
    const operationId = crypto.randomUUID();
    const expectedDecisionTitleHash = decisionTitleHash(approval.decisionTitle);
    const expectedProposalDigest = reviewProposalDigest(approval.decisionTitle, approval.proposal, approval.reason);
    const evidence = { expectedDecisionTitleHash, expectedRepositoryHash, expectedProposalDigest };
    const binding = await decisionBinding({ project: projectKey, expectedProjectId, ...evidence,
      taskId: approval.id, expectedVersion: approval.version, operationId });
    return { ...approval, review: { binding, operationId, ...evidence } };
  }));
  if (approvals.some(item => !item.review)) errors.push("Review unavailable for incomplete or conflicting proposals. Refresh the workspace.");
  return { ...result, approvals };
}

export async function getControlCenterAdmin(projectKey: string): Promise<ControlCenterAdminData> {
  const result = await readAdministration(projectKey);
  if (!result.approvals.length) return result;
  const context = await getProjectContext(projectKey).catch(() => null);
  return prepareReviews(projectKey, context, result, []);
}

export async function resolveDecisionApproval(input: DecisionReview & {
  binding: string;
  action: "approve" | "reject";
  note?: string;
}) {
  const { taskId, project, expectedProjectId, expectedVersion, operationId, action, note } = input;
  if (!decisionBindingMatches(input.binding, await decisionBinding(input))) {
    throw new CoreRequestError("Review changed.", 409, "approval_binding_changed");
  }
  // An older resolver ignores unknown fields. Never fall back to its unversioned endpoint.
  const receipt = await requestCore<Record<string, unknown>>(
    `/v1/control-center/approvals/${encodeURIComponent(taskId)}/review`,
    { method: "POST", body: { project, expectedProjectId, expectedVersion, operationId, action,
      expectedRepositoryHash: input.expectedRepositoryHash, expectedProposalDigest: input.expectedProposalDigest,
      ...(note ? { note } : {}) } },
  );
  const resolution: "approved" | "rejected" = action === "approve" ? "approved" : "rejected";
  if (receipt.proposalDigest !== input.expectedProposalDigest || receipt.repositoryHash !== input.expectedRepositoryHash ||
      receipt.taskId !== taskId || receipt.projectId !== expectedProjectId ||
      receipt.reviewedVersion !== expectedVersion || receipt.resolvedVersion !== expectedVersion + 1 ||
      receipt.operationId !== operationId || typeof receipt.eventId !== "string" || !TASK_ID.test(receipt.eventId) ||
      receipt.resolution !== resolution || typeof receipt.idempotent !== "boolean" ||
      typeof receipt.requestId !== "string" || !receipt.requestId.trim() ||
      typeof receipt.decisionTitle !== "string" || !receipt.decisionTitle.trim() ||
      decisionTitleHash(receipt.decisionTitle) !== input.expectedDecisionTitleHash ||
      (action === "approve" ? typeof receipt.decisionId !== "string" || !TASK_ID.test(receipt.decisionId)
        : receipt.decisionId !== null)) {
    throw new Error("Unconfirmed decision receipt.");
  }
  const receiptDigest = createHash("sha256").update(JSON.stringify(receipt)).digest("base64url");
  return { resolution, operationId, receiptDigest, decisionId: receipt.decisionId as string | null };
}

export async function setInterfaceCredentialEnabled(input: {
  credentialId: string;
  project: string;
  enabled: boolean;
}): Promise<{ credential: InterfaceCredentialSummary }> {
  return requestCore<{ credential: InterfaceCredentialSummary }>(
    `/v1/control-center/credentials/${encodeURIComponent(input.credentialId)}`,
    {
      method: "POST",
      body: {
        project: input.project,
        enabled: input.enabled,
      },
    },
  );
}

function settledValue<T>(
  result: PromiseSettledResult<T>,
  label: string,
  errors: string[],
): T | null {
  if (result.status === "fulfilled") return result.value;
  errors.push(`${label}: unavailable. Refresh to retry.`);
  return null;
}

// The dashboard's active list and the result message must agree. Withhold
// the whole section on unsafe rows rather than reporting a false empty list.
function dashboardContext(context: ContextPackage | null): ContextPackage | null {
  if (!context || context.sources?.decisions?.status !== "available") return context;
  const ids = new Set<string>();
  const valid = currentReviewSource(context, "decisions") && context.decisions.every(row => {
    if (!row || !validProjectId(row.id) || ids.has(row.id.toLowerCase()) || row.projectId !== context.project.id
        || row.status !== "active" || !reviewTime(row.updatedAt) || row.updatedAt > context.generatedAt
        || typeof row.title !== "string" || typeof row.decision !== "string" || typeof row.source !== "string"
        || !(row.reason === null || typeof row.reason === "string")) return false;
    ids.add(row.id.toLowerCase());
    return true;
  });
  if (valid) return context;
  return { ...context, partial: typeof context.partial === "boolean" ? true : context.partial, decisions: [], sources: {
    ...context.sources, decisions: { ...context.sources.decisions, status: "unavailable" },
  } };
}

export async function getDashboardData(
  projectKey: string,
): Promise<DashboardData> {
  const [statusResult, contextResult, activityResult, controlCenterResult] =
    await Promise.allSettled([
      getCoreStatus(),
      getProjectContext(projectKey),
      getActivity(projectKey, 80),
      readAdministration(projectKey),
    ]);
  const errors: string[] = [];
  const context = settledValue(contextResult, "Project context", errors);
  const administration = settledValue(controlCenterResult, "Control Center administration", errors);
  // Sign only against the exact two snapshots the owner will see.
  const controlCenter = administration && await prepareReviews(projectKey, context, administration, errors)
    .catch(() => {
      errors.push("Review unavailable. Refresh the workspace and verify owner access.");
      return administration;
    });

  return {
    status: settledValue(statusResult, "Core status", errors),
    context: dashboardContext(context),
    activity: settledValue(activityResult, "Activity", errors) ?? [],
    controlCenter,
    errors,
  };
}
