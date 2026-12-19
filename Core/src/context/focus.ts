import { z } from "zod/v4";
import { titleKey } from "./title.js";
import { TASK_PRIORITIES, TASK_STATUSES } from "./types.js";
import type { DecisionItem, SharedContextStore, TaskItem } from "./types.js";

const title = z.string().trim().min(1).max(300);
const target = {
  expectedProjectId: z.guid().toLowerCase(),
  decisionTitle: title.optional(),
};

// The prompt is a memory relevance hint. Only explicit selectors can request
// targeted evidence. A version belongs to a stable ID, never to a title.
export const contextFocusInputSchema = z.union([
  z.strictObject({ ...target, taskId: z.guid().toLowerCase(), expectedVersion: z.int().positive().max(2_147_483_647).optional() }),
  z.strictObject({ ...target, taskTitle: title }),
]);
export type ContextFocusInput = z.infer<typeof contextFocusInputSchema>;

// Two matches are sufficient to refuse an ambiguous selection. Never return
// raw records, approval notes or an arbitrary first match to the caller.
export type FocusRows = {
  tasks: TaskItem[];
  decisions: DecisionItem[];
  reviews: TaskItem[];
};

const observation = {
  checkedAt: z.iso.datetime(),
  latestChangeAt: z.iso.datetime().nullable(),
  status: z.enum(["found", "absent", "ambiguous", "unavailable"]),
};
const taskReference = {
  id: z.guid(), version: z.int().positive(), updatedAt: z.iso.datetime(),
};
export const contextFocusOutputSchema = z.object({
  selector: contextFocusInputSchema,
  task: z.object({
    ...observation, status: observation.status.or(z.literal("version_mismatch")),
    record: z.object({
      ...taskReference, title: z.string(), description: z.string().nullable().optional(),
      status: z.enum(TASK_STATUSES), priority: z.enum(TASK_PRIORITIES),
      dueAt: z.string().nullable(), completedAt: z.string().nullable(),
      requiresApproval: z.boolean(),
      reviewStatus: z.enum(["pending_review", "approved", "rejected", "unknown"]).nullable(),
    }).nullable(),
  }),
  decision: z.object({
    ...observation,
    record: z.object({
      id: z.guid(), title: z.string(), decision: z.string(), reason: z.string().nullable(),
      status: z.literal("active"), updatedAt: z.iso.datetime(),
    }).nullable(),
  }).optional(),
  review: z.object({
    ...observation,
    record: z.object({ ...taskReference, status: z.literal("pending_review") }).nullable(),
  }).optional(),
});
export type ContextFocus = z.infer<typeof contextFocusOutputSchema>;

function publicTask(task: TaskItem) {
  const { id, version, title, description, status, priority, dueAt, completedAt, updatedAt } = task;
  const requiresApproval = task.metadata.kind === "decision_review";
  const resolution = task.metadata.resolution;
  const reviewStatus = !requiresApproval ? null
    : status === "done" && (resolution === "approved" || resolution === "rejected") ? resolution
    : status === "open" || status === "in_progress" || status === "blocked" ? "pending_review"
    : "unknown";
  return { id, version, title, ...(status === "done" || status === "cancelled" ? {} : { description }),
    status, priority, dueAt, completedAt, updatedAt,
    requiresApproval, reviewStatus } as const;
}

function observed<T extends { updatedAt: string }, R>(
  checkedAt: string, matches: T[] | undefined, projectRow: (row: T) => R,
) {
  const [first, second] = matches ?? [];
  return {
    checkedAt,
    latestChangeAt: first?.updatedAt ?? null,
    status: !matches ? "unavailable" : !first ? "absent" : second ? "ambiguous" : "found",
    record: first && !second ? projectRow(first) : null,
  } as const;
}

export async function readContextFocus(
  store: SharedContextStore, ownerId: string, projectKey: string, input: ContextFocusInput,
): Promise<ContextFocus | null> {
  const checkedAt = new Date().toISOString();
  // Null signals that the scoped project no longer matches. Query failure is
  // separate from absence and is never evidence that a title is available.
  let rows: FocusRows | undefined;
  try {
    const result = await store.readFocus(ownerId, projectKey, input);
    if (!result) return null;
    const scoped = (row: TaskItem | DecisionItem) =>
      row.ownerId === ownerId && row.projectId === input.expectedProjectId;
    const decisionTitle = input.decisionTitle && titleKey(input.decisionTitle);
    const tasksMatch = result.tasks.every(row => scoped(row) && ("taskId" in input
      ? row.id === input.taskId
      : row.status !== "cancelled" && titleKey(row.title) === titleKey(input.taskTitle)));
    const decisionsMatch = result.decisions.every(row => scoped(row) &&
      row.status === "active" && titleKey(row.title) === decisionTitle);
    const reviewsMatch = result.reviews.every(row => scoped(row) &&
      row.metadata.kind === "decision_review" && ["open", "in_progress", "blocked"].includes(row.status) &&
      typeof row.metadata.decisionTitle === "string" &&
      titleKey(row.metadata.decisionTitle) === decisionTitle);
    if (!tasksMatch || !decisionsMatch || !reviewsMatch) return null;
    rows = result;
  } catch {
    rows = undefined;
  }
  const task = observed(checkedAt, rows?.tasks, publicTask);
  const mismatch = "expectedVersion" in input && input.expectedVersion !== undefined &&
    task.record !== null && task.record.version !== input.expectedVersion;
  return {
    selector: input,
    task: mismatch ? { ...task, status: "version_mismatch" } : task,
    ...(input.decisionTitle ? {
      decision: observed(checkedAt, rows?.decisions, ({ id, title, decision, reason, updatedAt }) =>
        ({ id, title, decision, reason, updatedAt, status: "active" as const })),
      review: observed(checkedAt, rows?.reviews, ({ id, version, updatedAt }) =>
        ({ id, version, updatedAt, status: "pending_review" as const })),
    } : {}),
  };
}
