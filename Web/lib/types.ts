export type CoreStatus = {
  checks?: Record<
    string,
    { status: string; checkedAt: string | null; detail?: string }
  >;
  status: string;
  service: string;
  version: string;
  provider?: string;
  model: string;
  memory?: {
    enabled: boolean;
    storage: string;
    capture: string;
    retrieval: string;
  };
  sharedContext?: {
    enabled: boolean;
    version: string;
    storage: string;
  };
  requestId: string;
};

export type ActivityItem = {
  id: string;
  projectKey: string | null;
  projectName: string | null;
  eventType: string;
  summary: string;
  source: string;
  details: Record<string, unknown>;
  createdAt: string;
};

export type ProjectItem = {
  projectKey: string;
  name: string;
  description: string | null;
  repository: string | null;
  status: "active" | "archived";
  updatedAt: string;
};

export type DecisionItem = {
  id: string;
  projectId?: string;
  title: string;
  decision: string;
  reason: string | null;
  status: string;
  source: string;
  updatedAt: string;
};

export type TaskItem = {
  projectId?: string;
  version?: number;
  id: string;
  title: string;
  description: string | null;
  status: "open" | "in_progress" | "blocked" | "done" | "cancelled";
  priority: "low" | "normal" | "high" | "critical";
  source: string;
  dueAt: string | null;
  updatedAt: string;
};

/** Explicit task reads include completed work; context is only a bounded summary. */
export type TaskView = TaskItem & {
  version: number;
  projectId: string;
  createdAt: string;
  completedAt: string | null;
  editable: boolean;
  requiresApproval: boolean;
};

export type TaskPage = {
  authority: "bob-core";
  project: { id: string; projectKey: string; name: string };
  tasks: TaskView[];
  nextCursor: string | null;
  checkedAt: string;
  taskBinding: string;
};

export type TaskDetail = Omit<TaskPage, "tasks" | "nextCursor"> & { task: TaskView };
export type TaskMutation = {
  operationId: string;
  title?: string;
  expectedVersion?: number;
  newTitle?: string;
  description?: string | null;
  status?: "open" | "in_progress" | "blocked" | "done";
  priority?: TaskItem["priority"];
  dueAt?: string | null;
};
export type TaskReceipt = { task: TaskView; created: boolean; changed: boolean; idempotent: boolean };

export type ContextPackage = {
  revision?: string;
  partial?: boolean;
  sources?: Record<
    string,
    {
      status: "available" | "unavailable";
      checkedAt: string;
      latestChangeAt: string | null;
      truncated: boolean;
    }
  >;
  handoffs?: Array<{
    id: string;
    outcome: string;
    unresolved: string[];
    nextActions: string[];
    source: string;
    createdAt: string;
  }>;
  authority: {
    source: string;
    version: string;
    rule: string;
  };
  request: {
    projectKey: string;
    task: string | null;
    surface: string;
  };
  project: ProjectItem & { id: string };
  decisions: DecisionItem[];
  tasks: TaskItem[];
  recentEvents: ActivityItem[];
  memories: Array<{
    id: string;
    scope: string;
    subject: string | null;
    content: string;
    source: string;
    projectKey: string | null;
    updatedAt: string;
  }>;
  generatedAt: string;
};

export type InterfaceCredentialSummary = {
  id: string;
  surface: string;
  scopes: string[];
  enabled: boolean;
  createdAt: string | null;
};

export type PendingApproval = {
  id: string;
  version: number;
  review?: {
    operationId: string;
    binding: string;
    expectedDecisionTitleHash: string;
    expectedProposalDigest: string;
    expectedRepositoryHash: string;
  } | null;
  title: string;
  decisionTitle: string;
  proposal: string;
  reason: string | null;
  source: string;
  interfaceId: string | null;
  surface: string | null;
  status: string;
  priority: string;
  createdAt: string;
  updatedAt: string;
};

export type OAuthConnections = {
  status: "available" | "unavailable"; checkedAt: string; truncated: boolean;
  grants: Array<{ id: string; surface: string; scopes: string[]; createdAt: string; revokedAt: string | null }>;
};
export type ControlCenterAdminData = {
  oauthConnections?: OAuthConnections;
  projects: ProjectItem[];
  selectedProject: ProjectItem & { id?: string };
  interfaces: InterfaceCredentialSummary[];
  legacyCredentialCount: number;
  approvals: PendingApproval[];
  releaseEvents: ActivityItem[];
  generatedAt: string;
  requestId: string;
};

export type DashboardData = {
  status: CoreStatus | null;
  context: ContextPackage | null;
  activity: ActivityItem[];
  controlCenter: ControlCenterAdminData | null;
  errors: string[];
};
