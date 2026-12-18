import { observeDatabaseErrors } from "../../scripts/lib/database-errors.mjs";
import { neon, Pool } from "@neondatabase/serverless";
import {
  SharedContextOperationConflictError,
  SharedContextTaskVersionError,
  SharedContextTaskAmbiguousError,
  SharedContextProjectExistsError,
  type OperationInput,
} from "./operations.js";

import type { ContextFocusInput, FocusRows } from "./focus.js";
import { TITLE_TRIM, titleKey } from "./title.js";
import type {
  ActivityItem,
  CreateProjectInput,
  HandoffItem,
  CreateProjectTaskInput,
  DecisionItem,
  DecisionStatus,
  ProjectEventItem,
  ProjectItem,
  ProjectStatus,
  RecordProjectEventInput,
  SharedContextStore,
  TaskItem,
  TaskPriority,
  TaskStatus,
  UpdateProjectTaskInput,
} from "./types.js";

type ProjectRow = {
  id: string;
  owner_id: string;
  project_key: string;
  name: string;
  description: string | null;
  repository: string | null;
  status: ProjectStatus;
  metadata: unknown;
  created_at: string | Date;
  updated_at: string | Date;
};

type DecisionRow = {
  id: string;
  owner_id: string;
  project_id: string;
  title: string;
  decision: string;
  reason: string | null;
  status: DecisionStatus;
  supersedes_decision_id: string | null;
  source: string;
  metadata: unknown;
  created_at: string | Date;
  updated_at: string | Date;
};

type TaskRow = {
  version: number;
  id: string;
  owner_id: string;
  project_id: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  source: string;
  due_at: string | Date | null;
  metadata: unknown;
  created_at: string | Date;
  updated_at: string | Date;
  completed_at: string | Date | null;
};

type EventRow = {
  id: string;
  owner_id: string;
  project_id: string | null;
  event_type: string;
  summary: string;
  source: string;
  details: unknown;
  created_at: string | Date;
};

type ActivityRow = EventRow & {
  project_key: string | null;
  project_name: string | null;
};

function toISOString(value: string | Date): string {
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

function toOptionalISOString(value: string | Date | null): string | null {
  return value === null ? null : toISOString(value);
}

function toObject(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function toProject(row: ProjectRow): ProjectItem {
  return {
    id: row.id,
    ownerId: row.owner_id,
    projectKey: row.project_key,
    name: row.name,
    description: row.description,
    repository: row.repository,
    status: row.status,
    metadata: toObject(row.metadata),
    createdAt: toISOString(row.created_at),
    updatedAt: toISOString(row.updated_at),
  };
}

function toDecision(row: DecisionRow): DecisionItem {
  return {
    id: row.id,
    ownerId: row.owner_id,
    projectId: row.project_id,
    title: row.title,
    decision: row.decision,
    reason: row.reason,
    status: row.status,
    supersedesDecisionId: row.supersedes_decision_id,
    source: row.source,
    metadata: toObject(row.metadata),
    createdAt: toISOString(row.created_at),
    updatedAt: toISOString(row.updated_at),
  };
}

function toTask(row: TaskRow): TaskItem {
  return {
    version: row.version,
    id: row.id,
    ownerId: row.owner_id,
    projectId: row.project_id,
    title: row.title,
    description: row.description,
    status: row.status,
    priority: row.priority,
    source: row.source,
    dueAt: toOptionalISOString(row.due_at),
    metadata: toObject(row.metadata),
    createdAt: toISOString(row.created_at),
    updatedAt: toISOString(row.updated_at),
    completedAt: toOptionalISOString(row.completed_at),
  };
}

function toEvent(row: EventRow): ProjectEventItem {
  return {
    id: row.id,
    ownerId: row.owner_id,
    projectId: row.project_id,
    eventType: row.event_type,
    summary: row.summary,
    source: row.source,
    details: toObject(row.details),
    createdAt: toISOString(row.created_at),
  };
}

function toActivity(row: ActivityRow): ActivityItem {
  return {
    id: row.id,
    projectKey: row.project_key,
    projectName: row.project_name,
    eventType: row.event_type,
    summary: row.summary,
    source: row.source,
    details: toObject(row.details),
    createdAt: toISOString(row.created_at),
  };
}

export class ProjectOperationBindingError extends Error {}

export class NeonSharedContextStore implements SharedContextStore {
  async listHandoffs(
    ownerId: string,
    projectId: string,
    limit: number,
  ): Promise<HandoffItem[]> {
    const rows = await this
      .sql`SELECT * FROM public.bob_handoffs WHERE owner_id = ${ownerId} AND project_id = ${projectId} ORDER BY created_at DESC, id LIMIT ${limit}`;
    return rows.map((value) => {
      const row = value as {
        id: string;
        owner_id: string;
        project_id: string;
        outcome: string;
        unresolved: string[];
        next_actions: string[];
        source: string;
        created_at: string;
      };
      return {
        id: row.id,
        ownerId: row.owner_id,
        projectId: row.project_id,
        outcome: row.outcome,
        unresolved: row.unresolved,
        nextActions: row.next_actions,
        source: row.source,
        createdAt: toISOString(row.created_at),
      };
    });
  }

  async createHandoff(
    input: Omit<HandoffItem, "id" | "createdAt">,
  ): Promise<HandoffItem> {
    const id = crypto.randomUUID();
    const rows = await this
      .sql`INSERT INTO public.bob_handoffs(id, owner_id, project_id, outcome, unresolved, next_actions, source) VALUES (${id}, ${input.ownerId}, ${input.projectId}, ${input.outcome}, ${JSON.stringify(input.unresolved)}::jsonb, ${JSON.stringify(input.nextActions)}::jsonb, ${input.source}) RETURNING created_at`;
    return {
      ...input,
      id,
      createdAt: toISOString((rows[0] as { created_at: string }).created_at),
    };
  }
  private readonly sql: (
    strings: TemplateStringsArray,
    ...values: unknown[]
  ) => Promise<unknown[]>;

  constructor(
    private readonly connectionString: string,
    sql?: (
      strings: TemplateStringsArray,
      ...values: unknown[]
    ) => Promise<unknown[]>,
  ) {
    this.sql = sql ?? neon(connectionString);
  }

  async runOperation<T extends { idempotent: boolean }>(
    input: OperationInput,
    action: (store: SharedContextStore) => Promise<T>,
  ): Promise<T> {
    return this.runProjectOperation(input, action);
  }

  // Owner reviews use the same project lock, receipt namespace and pinned
  // connection as task operations. Check the selected key before even a replay.
  async runProjectOperation<T extends { idempotent: boolean }>(
    input: OperationInput & { expectedProjectKey?: string },
    action: (store: NeonSharedContextStore, sql: NeonSharedContextStore["sql"]) => Promise<T>,
  ): Promise<T> {
    // Request-scoped WebSocket connection; HTTP reads remain independent.
    const pool = observeDatabaseErrors(new Pool({
      connectionString: this.connectionString,
      max: 1,
      connectionTimeoutMillis: 10_000,
    }));
    const client = await pool.connect().catch(async (error: unknown) => {
      await pool.end();
      throw error;
    });
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL statement_timeout = '15s'");
      await client.query("SET LOCAL lock_timeout = '10s'");
      // Serialize only this owner's project. This also prevents concurrent legacy
      // title-based creates with different operation IDs from racing each other.
      const project = await client.query(
        "SELECT id, project_key FROM public.bob_projects WHERE owner_id = $1 AND id = $2 AND deleted_at IS NULL AND status = 'active' FOR UPDATE",
        [input.ownerId, input.projectId],
      );
      if (input.expectedProjectKey !== undefined &&
          project.rows[0]?.project_key?.toLowerCase() !== input.expectedProjectKey)
        throw new ProjectOperationBindingError();
      if (!project.rows.length)
        throw new Error("Active workspace unavailable.");
      const prior = await client.query(
        "SELECT request_fingerprint, kind, response FROM public.bob_operation_receipts WHERE owner_id = $1 AND project_id = $2 AND operation_id = $3",
        [input.ownerId, input.projectId, input.operationId],
      );
      if (prior.rows[0]) {
        if (prior.rows[0].request_fingerprint !== input.fingerprint)
          throw new SharedContextOperationConflictError(
            input.operationId,
            prior.rows[0].kind,
          );
        await client.query("COMMIT");
        return { ...(prior.rows[0].response as T), idempotent: true };
      }
      const sql = async (
        strings: TemplateStringsArray,
        ...values: unknown[]
      ) => {
        const query = strings.reduce(
          (text, part, i) => text + (i ? `$${i}` : "") + part,
          "",
        );
        return (await client.query(query, values)).rows as unknown[];
      };
      const transaction = new NeonSharedContextStore(
        this.connectionString,
        sql,
      );
      const legacy = await transaction.findEventByOperationId(
        input.ownerId,
        input.projectId,
        input.operationId,
      );
      if (legacy)
        throw new SharedContextOperationConflictError(
          input.operationId,
          legacy.eventType,
        );
      const response = await action(transaction, sql);
      await client.query(
        "INSERT INTO public.bob_operation_receipts (owner_id, project_id, operation_id, request_fingerprint, kind, response) VALUES ($1, $2, $3, $4, $5, $6::jsonb)",
        [
          input.ownerId,
          input.projectId,
          input.operationId,
          input.fingerprint,
          input.kind,
          JSON.stringify(response),
        ],
      );
      await client.query("COMMIT");
      return response;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
      await pool.end();
    }
  }

  async findTaskById(
    ownerId: string,
    projectId: string,
    taskId: string,
  ): Promise<TaskItem | null> {
    const rows = (await this
      .sql`SELECT * FROM public.bob_tasks WHERE owner_id = ${ownerId} AND project_id = ${projectId} AND id = ${taskId} FOR UPDATE`) as TaskRow[];
    return rows[0] ? toTask(rows[0]) : null;
  }

  async readFocus(ownerId: string, projectKey: string, input: ContextFocusInput): Promise<FocusRows | null> {
    const taskId = "taskId" in input ? input.taskId : null;
    const taskTitle = "taskTitle" in input ? titleKey(input.taskTitle) : null;
    const decisionTitle = input.decisionTitle ? titleKey(input.decisionTitle) : null;
    // One statement gives all requested records the same PostgreSQL snapshot.
    // Correlated lookups cannot see a replaced, archived or different project.
    const [row] = (await this.sql`
      SELECT
        to_jsonb(ARRAY(
          SELECT to_jsonb(t) FROM public.bob_tasks t
          WHERE t.owner_id = p.owner_id AND t.project_id = p.id
            AND (t.id = ${taskId}::uuid OR
              (t.status <> 'cancelled' AND
                lower(normalize(btrim(t.title, ${TITLE_TRIM}), NFC) COLLATE pg_catalog."unicode") = ${taskTitle}::text))
          ORDER BY t.updated_at DESC, t.id LIMIT 2
        )) AS tasks,
        to_jsonb(ARRAY(
          SELECT to_jsonb(d) FROM public.bob_decisions d
          WHERE d.owner_id = p.owner_id AND d.project_id = p.id
            AND d.status = 'active'
            AND lower(normalize(btrim(d.title, ${TITLE_TRIM}), NFC) COLLATE pg_catalog."unicode") = ${decisionTitle}::text
          ORDER BY d.updated_at DESC, d.id LIMIT 2
        )) AS decisions,
        to_jsonb(ARRAY(
          SELECT to_jsonb(r) FROM public.bob_tasks r
          WHERE r.owner_id = p.owner_id AND r.project_id = p.id
            AND r.status IN ('open', 'in_progress', 'blocked')
            AND r.metadata ->> 'kind' = 'decision_review'
            AND jsonb_typeof(r.metadata -> 'decisionTitle') = 'string'
            AND lower(normalize(btrim(r.metadata ->> 'decisionTitle', ${TITLE_TRIM}), NFC)
              COLLATE pg_catalog."unicode") = ${decisionTitle}::text
          ORDER BY r.updated_at DESC, r.id LIMIT 2
        )) AS reviews
      FROM public.bob_projects p
      WHERE p.owner_id = ${ownerId} AND p.id = ${input.expectedProjectId}::uuid
        AND p.project_key = ${projectKey} AND p.project_key <> 'personal'
        AND p.status = 'active' AND p.deleted_at IS NULL
    `) as Array<{ tasks: TaskRow[]; decisions: DecisionRow[]; reviews: TaskRow[] }>;
    return row ? {
      tasks: row.tasks.map(toTask),
      decisions: row.decisions.map(toDecision),
      reviews: row.reviews.map(toTask),
    } : null;
  }

  async readTaskById(ownerId: string, projectId: string, taskId: string) {
    const rows = (await this.sql`
      SELECT * FROM public.bob_tasks
      WHERE owner_id = ${ownerId} AND project_id = ${projectId} AND id = ${taskId}
    `) as TaskRow[];
    return rows[0] ? toTask(rows[0]) : null;
  }

  async listTasks(ownerId: string, projectId: string, limit: number, cursor?: string) {
    // Compare the stored timestamp directly: JS dates would lose PostgreSQL microseconds.
    const rows = (await this.sql`
      SELECT t.* FROM public.bob_tasks t
      WHERE t.owner_id = ${ownerId} AND t.project_id = ${projectId}
        AND (${cursor ?? null}::uuid IS NULL OR (t.created_at, t.id) < (
          SELECT c.created_at, c.id FROM public.bob_tasks c
          WHERE c.owner_id = ${ownerId} AND c.project_id = ${projectId}
            AND c.id = ${cursor ?? null}::uuid
        ))
      ORDER BY t.created_at DESC, t.id DESC
      LIMIT ${limit}
    `) as TaskRow[];
    return rows.map(toTask);
  }

  async getProject(
    ownerId: string,
    projectKey: string,
  ): Promise<ProjectItem | null> {
    const rows = (await this.sql`
      SELECT
        id,
        owner_id,
        project_key,
        name,
        description,
        repository,
        status,
        metadata,
        created_at,
        updated_at
      FROM public.bob_projects
      WHERE owner_id = ${ownerId}
        AND lower(project_key) = lower(${projectKey})
        AND deleted_at IS NULL
      LIMIT 1
    `) as ProjectRow[];

    return rows[0] ? toProject(rows[0]) : null;
  }

  async createProject(input: CreateProjectInput): Promise<ProjectItem> {
    try {
      const rows = (await this.sql`
        INSERT INTO public.bob_projects (id, owner_id, project_key, name, description, repository, status, metadata)
        VALUES (${crypto.randomUUID()}::uuid, ${input.ownerId}, ${input.projectKey}, ${input.name},
          ${input.description}, ${input.repository}, 'active', '{}'::jsonb)
        RETURNING id, owner_id, project_key, name, description, repository, status, metadata, created_at, updated_at
      `) as ProjectRow[];
      if (!rows[0]) throw new Error("Project creation did not return a record.");
      return toProject(rows[0]);
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "23505" &&
        "constraint" in error && error.constraint === "bob_projects_owner_key_unique")
        throw new SharedContextProjectExistsError();
      throw error;
    }
  }

  async listActiveDecisions(
    ownerId: string,
    projectId: string,
    limit: number,
  ): Promise<DecisionItem[]> {
    const rows = (await this.sql`
      SELECT
        id,
        owner_id,
        project_id,
        title,
        decision,
        reason,
        status,
        supersedes_decision_id,
        source,
        metadata,
        created_at,
        updated_at
      FROM public.bob_decisions
      WHERE owner_id = ${ownerId}
        AND project_id = ${projectId}
        AND status = 'active'
      ORDER BY updated_at DESC
      LIMIT ${limit}
    `) as DecisionRow[];

    return rows.map(toDecision);
  }

  async listActiveTasks(
    ownerId: string,
    projectId: string,
    limit: number,
  ): Promise<TaskItem[]> {
    const rows = (await this.sql`
      SELECT
        id,
        owner_id,
        project_id,
        title,
        description,
        status,
        priority,
        source,
        due_at,
        metadata,
        created_at,
        updated_at,
        completed_at, version
      FROM public.bob_tasks
      WHERE owner_id = ${ownerId}
        AND project_id = ${projectId}
        AND status IN ('open', 'in_progress', 'blocked')
      ORDER BY
        CASE priority
          WHEN 'critical' THEN 1
          WHEN 'high' THEN 2
          WHEN 'normal' THEN 3
          ELSE 4
        END,
        updated_at DESC
      LIMIT ${limit}
    `) as TaskRow[];

    return rows.map(toTask);
  }

  async listRecentEvents(
    ownerId: string,
    projectId: string,
    limit: number,
  ): Promise<ProjectEventItem[]> {
    const rows = (await this.sql`
      SELECT
        id,
        owner_id,
        project_id,
        event_type,
        summary,
        source,
        details,
        created_at
      FROM public.bob_events
      WHERE owner_id = ${ownerId}
        AND project_id = ${projectId}
        AND event_type <> 'context.retrieved'
      ORDER BY created_at DESC
      LIMIT ${limit}
    `) as EventRow[];

    return rows.map(toEvent);
  }

  async listRecentActivity(
    ownerId: string,
    limit: number,
    projectId?: string,
  ): Promise<ActivityItem[]> {
    const rows = projectId
      ? ((await this.sql`
          SELECT
            e.id,
            e.owner_id,
            e.project_id,
            e.event_type,
            e.summary,
            e.source,
            e.details,
            e.created_at,
            p.project_key,
            p.name AS project_name
          FROM public.bob_events e
          LEFT JOIN public.bob_projects p ON p.id = e.project_id
          WHERE e.owner_id = ${ownerId}
            AND e.project_id = ${projectId}
          ORDER BY e.created_at DESC
          LIMIT ${limit}
        `) as ActivityRow[])
      : ((await this.sql`
          SELECT
            e.id,
            e.owner_id,
            e.project_id,
            e.event_type,
            e.summary,
            e.source,
            e.details,
            e.created_at,
            p.project_key,
            p.name AS project_name
          FROM public.bob_events e
          LEFT JOIN public.bob_projects p ON p.id = e.project_id
          WHERE e.owner_id = ${ownerId}
          ORDER BY e.created_at DESC
          LIMIT ${limit}
        `) as ActivityRow[]);

    return rows.map(toActivity);
  }

  async findPendingReviewByTitle(ownerId: string, projectId: string, decisionTitle: string) {
    const rows = (await this.sql`
      SELECT * FROM public.bob_tasks
      WHERE owner_id = ${ownerId} AND project_id = ${projectId}::uuid
        AND status IN ('open', 'blocked', 'in_progress')
        AND metadata ->> 'kind' = 'decision_review'
        AND jsonb_typeof(metadata -> 'decisionTitle') = 'string'
        AND lower(normalize(btrim(metadata ->> 'decisionTitle', ${TITLE_TRIM}), NFC)
          COLLATE pg_catalog."unicode") = ${titleKey(decisionTitle)}
      LIMIT 2 FOR UPDATE
    `) as TaskRow[];
    if (rows.length > 1) throw new SharedContextTaskAmbiguousError(decisionTitle);
    return rows[0] ? toTask(rows[0]) : null;
  }

  async findTaskByTitle(
    ownerId: string,
    projectId: string,
    title: string,
  ): Promise<TaskItem | null> {
    const rows = (await this.sql`
      SELECT
        id,
        owner_id,
        project_id,
        title,
        description,
        status,
        priority,
        source,
        due_at,
        metadata,
        created_at,
        updated_at,
        completed_at, version
      FROM public.bob_tasks
      WHERE owner_id = ${ownerId}
        AND project_id = ${projectId}
        AND lower(normalize(btrim(title, ${TITLE_TRIM}), NFC) COLLATE pg_catalog."unicode") = ${titleKey(title)}
        AND status <> 'cancelled'
      ORDER BY updated_at DESC
      LIMIT 2
      FOR UPDATE
    `) as TaskRow[];

    if (rows.length > 1) throw new SharedContextTaskAmbiguousError(title);
    return rows[0] ? toTask(rows[0]) : null;
  }

  async findEventByOperationId(
    ownerId: string,
    projectId: string,
    operationId: string,
  ): Promise<ProjectEventItem | null> {
    const rows = (await this.sql`
      SELECT
        id,
        owner_id,
        project_id,
        event_type,
        summary,
        source,
        details,
        created_at
      FROM public.bob_events
      WHERE owner_id = ${ownerId}
        AND project_id = ${projectId}
        AND details ->> 'operationId' = ${operationId}
      ORDER BY created_at DESC
      LIMIT 1
    `) as EventRow[];

    return rows[0] ? toEvent(rows[0]) : null;
  }

  async createTask(input: CreateProjectTaskInput): Promise<TaskItem> {
    const taskId = crypto.randomUUID();
    const metadata = input.metadata ?? {};
    const rows = (await this.sql`
      INSERT INTO public.bob_tasks (
        id,
        owner_id,
        project_id,
        title,
        description,
        status,
        priority,
        source,
        due_at,
        metadata
      ) VALUES (
        ${taskId},
        ${input.ownerId},
        ${input.projectId},
        ${input.title},
        ${input.description},
        'open',
        ${input.priority},
        ${input.source},
        ${input.dueAt ?? null},
        ${JSON.stringify(metadata)}::jsonb
      )
      RETURNING
        id,
        owner_id,
        project_id,
        title,
        description,
        status,
        priority,
        source,
        due_at,
        metadata,
        created_at,
        updated_at,
        completed_at, version
    `) as TaskRow[];

    const row = rows[0];
    if (!row) {
      throw new Error("Bob Core did not return the created task.");
    }

    return toTask(row);
  }

  async updateTask(input: UpdateProjectTaskInput): Promise<TaskItem | null> {
    const hasDescription = input.description !== undefined;
    const hasStatus = input.status !== undefined;
    const hasPriority = input.priority !== undefined;
    const metadata = input.metadata ?? {};
    const rows = (await this.sql`
      UPDATE public.bob_tasks
      SET
        title = CASE WHEN ${input.title !== undefined} THEN ${input.title ?? ""} ELSE title END,
        due_at = CASE WHEN ${input.dueAt !== undefined} THEN ${input.dueAt ?? null}::timestamptz ELSE due_at END,
        description = CASE
          WHEN ${hasDescription} THEN ${input.description ?? null}
          ELSE description
        END,
        status = CASE
          WHEN ${hasStatus} THEN ${input.status ?? "open"}
          ELSE status
        END,
        priority = CASE
          WHEN ${hasPriority} THEN ${input.priority ?? "normal"}
          ELSE priority
        END,
        metadata = metadata || ${JSON.stringify(metadata)}::jsonb,
        completed_at = CASE
          WHEN ${input.status === "done"} THEN COALESCE(completed_at, now())
          WHEN ${hasStatus && input.status !== "done"} THEN NULL
          ELSE completed_at
        END,
        updated_at = now()
      WHERE id = ${input.taskId}
        AND owner_id = ${input.ownerId}
        AND project_id = ${input.projectId}
        AND (${input.expectedVersion ?? null}::integer IS NULL OR version = ${input.expectedVersion ?? null})
      RETURNING
        id,
        owner_id,
        project_id,
        title,
        description,
        status,
        priority,
        source,
        due_at,
        metadata,
        created_at,
        updated_at,
        completed_at, version
    `) as TaskRow[];

    if (!rows[0] && input.expectedVersion !== undefined) {
      const current = await this.findTaskById(
        input.ownerId,
        input.projectId,
        input.taskId,
      );
      if (current) throw new SharedContextTaskVersionError(current);
    }
    return rows[0] ? toTask(rows[0]) : null;
  }

  async recordEvent(input: RecordProjectEventInput): Promise<ProjectEventItem> {
    const eventId = crypto.randomUUID();
    const details = input.details ?? {};
    const rows = (await this.sql`
      INSERT INTO public.bob_events (
        id,
        owner_id,
        project_id,
        event_type,
        summary,
        source,
        details
      ) VALUES (
        ${eventId},
        ${input.ownerId},
        ${input.projectId},
        ${input.eventType},
        ${input.summary},
        ${input.source},
        ${JSON.stringify(details)}::jsonb
      )
      RETURNING
        id,
        owner_id,
        project_id,
        event_type,
        summary,
        source,
        details,
        created_at
    `) as EventRow[];

    const row = rows[0];
    if (!row) {
      throw new Error("Bob Core did not return the recorded activity event.");
    }

    return toEvent(row);
  }
}
