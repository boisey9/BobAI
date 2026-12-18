import type { ContextFocusInput, FocusRows } from "./focus.js";
import { titleKey } from "./title.js";
import type {
  ActivityItem,
  CreateProjectInput,
  HandoffItem,
  CreateProjectTaskInput,
  DecisionItem,
  ProjectEventItem,
  ProjectItem,
  RecordProjectEventInput,
  SharedContextStore,
  TaskItem,
  UpdateProjectTaskInput,
} from "./types.js";
import {
  SharedContextOperationConflictError,
  SharedContextTaskVersionError,
  SharedContextTaskAmbiguousError,
  SharedContextProjectExistsError,
  type OperationInput,
} from "./operations.js";

type SeedData = {
  projects?: ProjectItem[];
  decisions?: DecisionItem[];
  tasks?: TaskItem[];
  events?: ProjectEventItem[];
};

export class InMemorySharedContextStore implements SharedContextStore {
  private readonly handoffs: HandoffItem[] = [];

  async listHandoffs(
    ownerId: string,
    projectId: string,
    limit: number,
  ): Promise<HandoffItem[]> {
    return this.handoffs
      .filter((h) => h.ownerId === ownerId && h.projectId === projectId)
      .sort(
        (a, b) =>
          b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id),
      )
      .slice(0, limit);
  }

  async createHandoff(
    input: Omit<HandoffItem, "id" | "createdAt">,
  ): Promise<HandoffItem> {
    const handoff = {
      ...input,
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
    };
    this.handoffs.push(handoff);
    return handoff;
  }
  private queue: Promise<unknown> = Promise.resolve();
  private readonly receipts = new Map<
    string,
    { fingerprint: string; kind: string; response: { idempotent: boolean } }
  >();
  private readonly projects: ProjectItem[];
  private readonly decisions: DecisionItem[];
  private readonly tasks: TaskItem[];
  private readonly events: ProjectEventItem[];

  constructor(seed: SeedData = {}) {
    this.projects = [...(seed.projects ?? [])];
    this.decisions = [...(seed.decisions ?? [])];
    this.tasks = [...(seed.tasks ?? [])];
    this.events = [...(seed.events ?? [])];
  }

  async runOperation<T extends { idempotent: boolean }>(
    input: OperationInput,
    action: (store: SharedContextStore) => Promise<T>,
  ): Promise<T> {
    const pending = this.queue.then(async () => {
      const key = JSON.stringify([
        input.ownerId,
        input.projectId,
        input.operationId,
      ]);
      const receipt = this.receipts.get(key);
      if (receipt) {
        if (receipt.fingerprint !== input.fingerprint)
          throw new SharedContextOperationConflictError(
            input.operationId,
            receipt.kind,
          );
        return {
          ...(structuredClone(receipt.response) as T),
          idempotent: true,
        };
      }
      const legacy = await this.findEventByOperationId(
        input.ownerId,
        input.projectId,
        input.operationId,
      );
      if (legacy)
        throw new SharedContextOperationConflictError(
          input.operationId,
          legacy.eventType,
        );
      const projects = structuredClone(this.projects);
      const tasks = structuredClone(this.tasks);
      const events = structuredClone(this.events);
      const handoffs = structuredClone(this.handoffs);
      try {
        const response = await action(this);
        this.receipts.set(key, {
          fingerprint: input.fingerprint,
          kind: input.kind,
          response: structuredClone(response),
        });
        return response;
      } catch (error) {
        this.projects.splice(0, this.projects.length, ...projects);
        this.tasks.splice(0, this.tasks.length, ...tasks);
        this.events.splice(0, this.events.length, ...events);
        this.handoffs.splice(0, this.handoffs.length, ...handoffs);
        throw error;
      }
    });
    this.queue = pending.catch(() => undefined);
    return pending;
  }

  async findTaskById(
    ownerId: string,
    projectId: string,
    taskId: string,
  ): Promise<TaskItem | null> {
    return (
      this.tasks.find(
        (task) =>
          task.ownerId === ownerId &&
          task.projectId === projectId &&
          task.id === taskId,
      ) ?? null
    );
  }

  async readFocus(ownerId: string, projectKey: string, input: ContextFocusInput): Promise<FocusRows | null> {
    const projectId = input.expectedProjectId;
    if (projectKey === "personal" || !this.projects.some(p =>
      p.id === projectId && p.ownerId === ownerId && p.projectKey === projectKey && p.status === "active",
    )) return null;

    const inScope = (row: TaskItem | DecisionItem) =>
      row.ownerId === ownerId && row.projectId === projectId;
    const title = input.decisionTitle && titleKey(input.decisionTitle);
    const taskTitle = "taskTitle" in input ? titleKey(input.taskTitle) : null;
    const newest = <T extends TaskItem | DecisionItem>(rows: T[]) => rows
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id)).slice(0, 2);
    return structuredClone({
      tasks: newest(this.tasks.filter(t => inScope(t) && ("taskId" in input
        ? t.id === input.taskId
        : t.status !== "cancelled" && titleKey(t.title) === taskTitle))),
      decisions: title ? newest(this.decisions.filter(d => inScope(d) &&
        d.status === "active" && titleKey(d.title) === title)) : [],
      reviews: title ? newest(this.tasks.filter(r => inScope(r) &&
        ["open", "in_progress", "blocked"].includes(r.status) && r.metadata.kind === "decision_review" &&
        typeof r.metadata.decisionTitle === "string" &&
        titleKey(r.metadata.decisionTitle) === title)) : [],
    });
  }

  async readTaskById(ownerId: string, projectId: string, taskId: string) {
    const task = await this.findTaskById(ownerId, projectId, taskId);
    return task ? structuredClone(task) : null;
  }

  async listTasks(ownerId: string, projectId: string, limit: number, cursor?: string) {
    const tasks = this.tasks
      .filter((task) => task.ownerId === ownerId && task.projectId === projectId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
    const start = cursor ? tasks.findIndex((task) => task.id === cursor) + 1 : 0;
    if (cursor && start === 0) return [];
    return structuredClone(tasks.slice(start, start + limit));
  }

  async getProject(
    ownerId: string,
    projectKey: string,
  ): Promise<ProjectItem | null> {
    const normalizedKey = projectKey.trim().toLowerCase();

    return (
      this.projects.find(
        (project) =>
          project.ownerId === ownerId &&
          project.projectKey.toLowerCase() === normalizedKey,
      ) ?? null
    );
  }

  async createProject(input: CreateProjectInput): Promise<ProjectItem> {
    if (await this.getProject(input.ownerId, input.projectKey))
      throw new SharedContextProjectExistsError();
    const timestamp = new Date().toISOString();
    const project: ProjectItem = { ...input, id: crypto.randomUUID(), status: "active",
      metadata: {}, createdAt: timestamp, updatedAt: timestamp };
    this.projects.push(project);
    return structuredClone(project);
  }

  async listActiveDecisions(
    ownerId: string,
    projectId: string,
    limit: number,
  ): Promise<DecisionItem[]> {
    return this.decisions
      .filter(
        (decision) =>
          decision.ownerId === ownerId &&
          decision.projectId === projectId &&
          decision.status === "active",
      )
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
      .slice(0, limit);
  }

  async listActiveTasks(
    ownerId: string,
    projectId: string,
    limit: number,
  ): Promise<TaskItem[]> {
    const priorityRank = { critical: 0, high: 1, normal: 2, low: 3 } as const;

    return this.tasks
      .filter(
        (task) =>
          task.ownerId === ownerId &&
          task.projectId === projectId &&
          ["open", "in_progress", "blocked"].includes(task.status),
      )
      .sort(
        (left, right) =>
          priorityRank[left.priority] - priorityRank[right.priority] ||
          right.updatedAt.localeCompare(left.updatedAt),
      )
      .slice(0, limit);
  }

  async listRecentEvents(
    ownerId: string,
    projectId: string,
    limit: number,
  ): Promise<ProjectEventItem[]> {
    return this.events
      .filter(
        (event) =>
          event.ownerId === ownerId &&
          event.projectId === projectId &&
          event.eventType !== "context.retrieved",
      )
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, limit);
  }

  async listRecentActivity(
    ownerId: string,
    limit: number,
    projectId?: string,
  ): Promise<ActivityItem[]> {
    return this.events
      .filter(
        (event) =>
          event.ownerId === ownerId &&
          (projectId === undefined || event.projectId === projectId),
      )
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, limit)
      .map((event) => {
        const project = event.projectId
          ? this.projects.find((candidate) => candidate.id === event.projectId)
          : undefined;

        return {
          id: event.id,
          projectKey: project?.projectKey ?? null,
          projectName: project?.name ?? null,
          eventType: event.eventType,
          summary: event.summary,
          source: event.source,
          details: event.details,
          createdAt: event.createdAt,
        };
      });
  }

  async findPendingReviewByTitle(ownerId: string, projectId: string, decisionTitle: string) {
    const normalizedTitle = titleKey(decisionTitle);
    const matches = this.tasks.filter(task =>
      task.ownerId === ownerId && task.projectId === projectId &&
      ["open", "blocked", "in_progress"].includes(task.status) &&
      task.metadata.kind === "decision_review" &&
      typeof task.metadata.decisionTitle === "string" &&
      titleKey(task.metadata.decisionTitle) === normalizedTitle,
    );
    if (matches.length > 1) throw new SharedContextTaskAmbiguousError(decisionTitle);
    return matches[0] ?? null;
  }

  async findTaskByTitle(
    ownerId: string,
    projectId: string,
    title: string,
  ): Promise<TaskItem | null> {
    const normalizedTitle = titleKey(title);

    const matches = this.tasks.filter(
      (task) =>
        task.ownerId === ownerId &&
        task.projectId === projectId &&
        task.status !== "cancelled" &&
        titleKey(task.title) === normalizedTitle,
    );
    if (matches.length > 1) throw new SharedContextTaskAmbiguousError(title);

    return matches[0] ?? null;
  }

  async findEventByOperationId(
    ownerId: string,
    projectId: string,
    operationId: string,
  ): Promise<ProjectEventItem | null> {
    return (
      this.events
        .filter(
          (event) =>
            event.ownerId === ownerId &&
            event.projectId === projectId &&
            event.details.operationId === operationId,
        )
        .sort((left, right) =>
          right.createdAt.localeCompare(left.createdAt),
        )[0] ?? null
    );
  }

  async createTask(input: CreateProjectTaskInput): Promise<TaskItem> {
    const now = new Date().toISOString();
    const task: TaskItem = {
      version: 1,
      id: crypto.randomUUID(),
      ownerId: input.ownerId,
      projectId: input.projectId,
      title: input.title,
      description: input.description,
      status: "open",
      priority: input.priority,
      source: input.source,
      dueAt: input.dueAt ?? null,
      metadata: input.metadata ?? {},
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    };

    this.tasks.push(task);
    return task;
  }

  async updateTask(input: UpdateProjectTaskInput): Promise<TaskItem | null> {
    const index = this.tasks.findIndex(
      (task) =>
        task.id === input.taskId &&
        task.ownerId === input.ownerId &&
        task.projectId === input.projectId,
    );

    if (index < 0) return null;

    const current = this.tasks[index];
    if (!current) return null;
    if (
      input.expectedVersion !== undefined &&
      input.expectedVersion !== current.version
    )
      throw new SharedContextTaskVersionError(current);

    const status = input.status ?? current.status;
    const now = new Date().toISOString();
    const updated: TaskItem = {
      ...current,
      version: current.version + 1,
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.dueAt !== undefined ? { dueAt: input.dueAt } : {}),
      ...(input.description !== undefined
        ? { description: input.description }
        : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.priority !== undefined ? { priority: input.priority } : {}),
      metadata: {
        ...current.metadata,
        ...(input.metadata ?? {}),
      },
      updatedAt: now,
      completedAt:
        status === "done"
          ? (current.completedAt ?? now)
          : input.status !== undefined
            ? null
            : current.completedAt,
    };

    this.tasks[index] = updated;
    return updated;
  }

  async recordEvent(input: RecordProjectEventInput): Promise<ProjectEventItem> {
    const event: ProjectEventItem = {
      id: crypto.randomUUID(),
      ownerId: input.ownerId,
      projectId: input.projectId,
      eventType: input.eventType,
      summary: input.summary,
      source: input.source,
      details: input.details ?? {},
      createdAt: new Date().toISOString(),
    };

    this.events.push(event);
    return event;
  }
}
