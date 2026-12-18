import { GovernedPacketService } from "../src/workflow/packet-service.js";
import { describe, expect, it, vi } from "vitest";
import { mountBobActivity } from "../src/activity/mount.js";
import { createApp } from "../src/app.js";
import { InMemorySharedContextStore } from "../src/context/in-memory-store.js";
import { SharedContextOperationConflictError, SharedContextService } from "../src/context/service.js";
import { mountBobControlCenter } from "../src/control-center/mount.js";
import { createInterfaceCredentialGateway } from "../src/security/interface-credential.js";
import { createTestConfig, TEST_DEVICE_TOKEN } from "./test-config.js";

const sql = vi.hoisted(() => vi.fn());
vi.mock("@neondatabase/serverless", async importOriginal => ({
  ...await importOriginal<typeof import("@neondatabase/serverless")>(),
  neon: () => Object.assign(sql, { query: async () => [] }),
}));

const stamp = "2026-12-17T10:00:00.000Z";
const project = {
  id: crypto.randomUUID(), ownerId: "rick", projectKey: "demo", name: "Demo", status: "active" as const,
  metadata: {}, description: null, repository: null, createdAt: stamp, updatedAt: stamp,
};
const input = {
  projectKey: project.projectKey, actor: { interfaceId: "fixture-codex", surface: "codex" as const },
  operationId: crypto.randomUUID(), title: "Review example",
  proposal: "PRIVATE_PROPOSAL", reason: "PRIVATE_REASON",
};
const legacy = {
  id: crypto.randomUUID(), ownerId: project.ownerId, projectId: project.id,
  eventType: "decision.proposed", source: "codex", summary: "PRIVATE_SUMMARY", createdAt: stamp,
  details: { operationId: crypto.randomUUID(), proposal: input.proposal, reason: input.reason,
    approvalRequired: true, reviewVersion: 1, note: "PRIVATE_NOTE", extra: { text: "PRIVATE_OTHER" } },
};
const safeDetails = { approvalRequired: true, reviewVersion: 1 };

function fixture() {
  const store = new InMemorySharedContextStore({ projects: [project], events: [legacy] });
  const service = new SharedContextService(store, project.ownerId);
  const config = createTestConfig({ sharedContextEnabled: true, databaseURL: "postgresql://fixture.invalid/unused" });
  const app = createApp({ config, sharedContextService: service,
    aiProvider: { generate: async () => { throw Error("No inference"); } } });
  mountBobActivity(app, service);
  mountBobControlCenter(app, config);
  return { app, config, store, service };
}

describe("decision event privacy", () => {
  it("keeps new proposal text out of the audit event without changing retries or legacy conflicts", async () => {
    const { store, service } = fixture();
    const { reviewTask } = await service.proposeDecision(input);
    expect((await service.proposeDecision(input)).idempotent).toBe(true);
    for (const patch of [{ reason: "Changed reason" }, { operationId: legacy.details.operationId }]) {
      await expect(service.proposeDecision({ ...input, ...patch }))
        .rejects.toBeInstanceOf(SharedContextOperationConflictError);
    }
    const events = await store.listRecentEvents(project.ownerId, project.id, 10);
    expect(events).toHaveLength(2);
    const audit = events.find(event => event.id !== legacy.id);
    expect(audit?.details).toEqual({ ...safeDetails, operationId: input.operationId, ...input.actor,
      decisionTitle: input.title, reviewTaskId: reviewTask.id });
    expect(JSON.stringify(audit)).not.toContain("PRIVATE_");
    expect((await service.build({ projectKey: project.projectKey })).recentEvents.map(e => e.details))
      .toEqual([safeDetails, safeDetails]);
  });

  it("filters legacy proposals and resolutions from REST context and both activity views", async () => {
    const { app, service, store } = fixture();
    for (const eventType of ["decision.approved", "decision.rejected"]) {
      await service.recordActivity({ projectKey: project.projectKey, eventType, source: "web",
        summary: legacy.summary, details: { ...legacy.details, reviewedVersion: 1, resolvedVersion: { private: "PRIVATE" } } });
    }
    for (const path of ["/v1/context?project=demo", "/v1/activity?project=demo", "/v1/activity"]) {
      const response = await app.request(path, { headers: { authorization: `Bearer ${TEST_DEVICE_TOKEN}` } });
      expect(response.status).toBe(200);
      const body = await response.json();
      const events = body.activity ?? body.context.recentEvents;
      expect(JSON.stringify(events)).not.toContain("PRIVATE");
      expect(events).toEqual(expect.arrayContaining([
        expect.objectContaining({ eventType: "decision.proposed", details: safeDetails }),
        expect.objectContaining({ eventType: "decision.approved", details: { reviewedVersion: 1 } }),
        expect.objectContaining({ eventType: "decision.rejected", details: { reviewedVersion: 1 } }),
      ]));
    }
    expect((await store.findEventByOperationId(project.ownerId, project.id, legacy.details.operationId))
      ?.details.proposal).toBe(input.proposal);
  });

  it("returns full text in the owner inbox while filtering historical release events", async () => {
    const { app, config, service } = fixture();
    const { reviewTask } = await service.proposeDecision(input);
    sql.mockResolvedValueOnce([{ ...project, project_key: project.projectKey, updated_at: stamp }])
      .mockResolvedValueOnce([{ ...reviewTask, updated_at: stamp, created_at: stamp }])
      .mockResolvedValueOnce([{ ...legacy, event_type: legacy.eventType, created_at: stamp }]);
    const read = createInterfaceCredentialGateway(app.fetch.bind(app), config, async () => ({
      id: "fixture-owner", surface: "web", projectKey: null,
      scopes: ["control-center:read", "control-center:owner", "decision:review"],
    }));
    const response = await read(new Request("https://fixture.invalid/v1/control-center?project=demo",
      { headers: { authorization: "Bearer fixture-owner" } }));
    expect(response.status).toBe(200);
    const page = await response.json();
    expect(page.approvals).toMatchObject([{ id: reviewTask.id, proposal: input.proposal, reason: input.reason }]);
    expect(page.releaseEvents[0].details).toEqual(safeDetails);
    expect(JSON.stringify(page.releaseEvents)).not.toContain("PRIVATE");
  });
});

it("redacts historical decision summaries on the governed workspace read", async () => {
  const events = [
    { event_type: "decision.approved", summary: "PRIVATE_NOTE" },
    { event_type: "decision.rejected", summary: "PRIVATE_NOTE" },
    { event_type: "decision.proposed", summary: "PRIVATE_REASON" },
    { event_type: "task.created", summary: "Task created" },
  ];
  const query = async (sql: string) => ({ rows: sql.includes("FROM public.bob_events") ? events
    : sql.includes("FROM public.bob_projects") ? [project] : [] });
  const workspace = new GovernedPacketService({
    scoped: async (_principal: unknown, _mode: string, read: (state: unknown) => unknown) =>
      read({ query, packets: [], records: [] }),
  } as never);
  const result = await workspace.workspace({ ownerId: "synthetic-owner", actorId: "synthetic-actor", projectKey: "sample" });
  expect(result.history.map(row => row.summary)).toEqual([
    "Decision approved.", "Decision rejected.", "Decision proposed for owner review.", "Task created",
  ]);
  expect(events[0]?.summary).toBe("PRIVATE_NOTE");
});
