import { createHash } from "node:crypto";
import { createApp } from "../src/app.js";
import { mountBobMcp } from "../src/mcp/mount.js";
import { createInterfaceCredentialGateway } from "../src/security/interface-credential.js";
import { createOAuthGateway, type OAuthGrant } from "../src/security/oauth.js";
import { createTestConfig } from "./test-config.js";
import { describe, expect, it, vi } from "vitest";
import { InMemorySharedContextStore } from "../src/context/in-memory-store.js";
import { SharedContextService, SharedContextTaskAmbiguousError } from "../src/context/service.js";
import type { DecisionItem, ProjectItem, TaskItem } from "../src/context/types.js";
import { createBobMcpHandler, type BobMcpContextBinding } from "../src/mcp/server.js";
import { InMemoryMemoryStore } from "../src/memory/in-memory-store.js";
import { MemoryService } from "../src/memory/service.js";

const ownerId = "synthetic-owner";
const projectId = "10000000-0000-4000-8000-000000000001";
const otherId = crypto.randomUUID();
const stamp = "2026-09-09T12:34:56.789Z";
const project: ProjectItem = {
  id: projectId, ownerId, projectKey: "fixture", name: "Fixture", repository: "synthetic/fixture",
  status: "active", description: null, metadata: {}, createdAt: stamp, updatedAt: stamp,
};
const task: TaskItem = {
  id: crypto.randomUUID(), ownerId, projectId, title: "Review label", priority: "normal",
  status: "open", description: null, dueAt: null, completedAt: null, version: 4, source: "web",
  metadata: { privateField: "hidden-marker" }, createdAt: stamp, updatedAt: stamp,
};
const decision: DecisionItem = {
  id: crypto.randomUUID(), ownerId, projectId, title: "Label approval", decision: "Owner review required",
  status: "active", source: "web", reason: "Synthetic", supersedesDecisionId: null,
  metadata: { note: "hidden-marker" }, createdAt: stamp, updatedAt: stamp,
};
const review: TaskItem = {
  ...task, id: crypto.randomUUID(), title: "Synthetic task with no title convention",
  metadata: { kind: "decision_review", decisionTitle: decision.title, resolutionNote: "hidden-marker" },
};
const focus = { expectedProjectId: projectId, taskId: task.id, expectedVersion: 4, decisionTitle: decision.title };
const binding = { projectKey: project.projectKey, surface: "codex" } as const;

function fixture(tasks = [task, review], decisions = [decision]) {
  const store = new InMemorySharedContextStore({
    projects: [project, { ...project, id: otherId, projectKey: "personal" }],
    tasks, decisions,
  });
  const service = new SharedContextService(store, ownerId, new MemoryService(new InMemoryMemoryStore(), ownerId, 6));
  async function send(args: object, identity: BobMcpContextBinding = binding) {
    const handler = createBobMcpHandler(service, { binding: identity });
    const response = await handler.fetch(new Request("https://core.example/mcp/context", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call",
        params: { name: "bob_get_context", arguments: args } }),
    }));
    expect(response.status).toBe(200);
    const body = await response.text();
    return response.headers.get("content-type")?.includes("application/json")
      ? JSON.parse(body)
      : body.split("\n").filter(line => line.startsWith("data:"))
        .map(line => JSON.parse(line.slice(5))).find(message => message.id === 1);
  }
  async function read(target?: object, identity: BobMcpContextBinding = binding) {
    const reply = await send({ ...identity, ...(target ? { focus: target } : {}) }, identity);
    expect(reply.error).toBeUndefined();
    expect(reply.result.isError).not.toBe(true);
    expect(JSON.stringify(reply)).not.toContain("hidden-marker");
    const data = reply.result.structuredContent;
    expect(JSON.parse(reply.result.content[0].text)).toEqual(data);
    return data;
  }
  return { send, read, store };
}

describe("focused evidence on bob_get_context", () => {
  it("verifies the same completed task through scoped Codex and OAuth ChatGPT, without replaying authority", async () => {
    const oauth = {
      issuer: "https://owner.example/api/auth", resource: "https://core.example/mcp/linked",
      clientId: "test-resource", clientSecret: "fixture-introspection-only",
    };
    const config = createTestConfig({ ownerId, oauth, sharedContextEnabled: true });
    const store = new InMemorySharedContextStore({ projects: [project],
      tasks: [{ ...task, status: "done", completedAt: stamp, description: "hidden-marker" }, review],
      decisions: [decision] });
    const service = new SharedContextService(store, ownerId);
    const app = createApp({ config, sharedContextService: service,
      aiProvider: { generate: async () => { throw Error("Offline fixture"); } } });
    mountBobMcp(app, config, service);
    const handler = app.fetch.bind(app);
    const scopes = ["mcp:context:read", "mcp:sync"];
    const sync = createInterfaceCredentialGateway(handler, config, async hash =>
      hash === createHash("sha256").update("codex-fixture").digest("hex")
        ? { ...binding, id: "fixture-codex", scopes: ["mcp:context:read", "mcp:sync"] } : null);
    const grant: OAuthGrant = { id: crypto.randomUUID(), ownerId, userId: "fixture-owner",
      clientId: "fixture-client", projectKey: project.projectKey, surface: "chatgpt", scopes };
    let revoked = false;
    const gateway = createOAuthGateway(handler, sync, config, {
      readGrant: async id => !revoked && id === grant.id ? grant : null,
      attemptLimiter: async () => ({ allowed: true, retryAfterSeconds: 1 }),
      fetch: async (_, init) => Response.json({
        active: new URLSearchParams(String(init?.body)).get("token") === "chatgpt-fixture",
        iss: oauth.issuer, aud: oauth.resource, exp: Date.now() / 1000 + 900,
        sub: grant.userId, client_id: grant.clientId, bob_grant_id: grant.id, bob_owner_id: ownerId,
        bob_project_key: grant.projectKey, bob_surface: grant.surface, scope: scopes.join(" "),
      }),
    });
    const request = (surface: "codex" | "chatgpt") => gateway(new Request(
      surface === "codex" ? "https://core.example/mcp/sync" : oauth.resource, {
        method: "POST", headers: {
          authorization: "Bearer " + surface + "-fixture", "content-type": "application/json",
          accept: "application/json, text/event-stream", "x-bob-core-interface-project": "personal",
          "x-bob-core-interface-surface": "web",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call",
          params: { name: "bob_get_context", arguments: { ...binding, surface, focus } } }),
      }));
    for (const surface of ["codex", "chatgpt"] as const) {
      const response = await request(surface);
      expect(response.status).toBe(200);
      const body = await response.text();
      const reply = response.headers.get("content-type")?.includes("application/json")
        ? JSON.parse(body) : body.split("\n").filter(line => line.startsWith("data:"))
          .map(line => JSON.parse(line.slice(5))).find(message => message.id === 1);
      expect(reply.result.structuredContent).toMatchObject({
        project: { id: projectId, projectKey: project.projectKey }, request: { surface }, partial: true,
        focus: { selector: focus, task: { status: "found", record: { id: task.id, version: 4, status: "done" } },
          decision: { record: { id: decision.id } }, review: { record: { id: review.id } } },
      });
      expect(body).not.toContain("hidden-marker");
    }
    revoked = true;
    expect((await request("chatgpt")).status).toBe(401);
  });

  it("finds the same exact rows beneath both interfaces' limits without changing global context", async () => {
    const newer = "2026-11-04T10:00:00.000Z";
    const { read } = fixture([
      task, review, ...Array.from({ length: 21 }, (_, i) => ({ ...task,
        id: crypto.randomUUID(), title: "Newer task " + i, updatedAt: newer })),
    ], [
      decision, ...Array.from({ length: 21 }, (_, i) => ({ ...decision,
        id: crypto.randomUUID(), title: "Newer decision " + i, updatedAt: newer })),
    ]);
    const baseline = await read();
    expect(baseline).not.toHaveProperty("focus");
    expect(baseline.tasks.map((t: TaskItem) => t.id)).not.toContain(task.id);
    expect(baseline.decisions.map((d: DecisionItem) => d.title)).not.toContain(decision.title);
    for (const surface of ["codex", "chatgpt"] as const) {
      const data = await read(focus, { ...binding, surface });
      expect(data).toMatchObject({
        revision: baseline.revision, partial: true, request: { surface },
        sources: { tasks: { truncated: true }, decisions: { truncated: true } },
        focus: {
          selector: focus,
          task: { status: "found", latestChangeAt: stamp, checkedAt: expect.any(String),
            record: { id: task.id, version: task.version, requiresApproval: false, reviewStatus: null } },
          decision: { status: "found", latestChangeAt: stamp, record: {
            id: decision.id, status: "active", decision: decision.decision } },
          review: { status: "found", record: { id: review.id, version: review.version, status: "pending_review" } },
        },
      });
    }
  });

  it("distinguishes title matches, stale versions, cancelled items, pending reviews and absence", async () => {
    const { read } = fixture([
      { ...task, status: "done" }, { ...task, id: crypto.randomUUID(), status: "cancelled" }, review,
      { ...task, id: crypto.randomUUID(), ownerId: "other" }, { ...task, id: crypto.randomUUID(), projectId: otherId },
    ], [{ ...decision, status: "superseded" }]);
    const byTitle = await read({ expectedProjectId: projectId, taskTitle: "  review LABEL " });
    expect(byTitle.focus).not.toHaveProperty("decision");
    expect(byTitle.focus.task).toMatchObject({ status: "found", record: { id: task.id, status: "done" } });
    const stale = await read({ ...focus, expectedVersion: 3 });
    expect(stale.focus).toMatchObject({
      task: { status: "version_mismatch", record: { id: task.id, version: 4 } },
      decision: { status: "absent", record: null, latestChangeAt: null },
      review: { status: "found" },
    });
    const pending = await read({ expectedProjectId: projectId, taskId: review.id });
    expect(pending.focus.task.record).toMatchObject({ requiresApproval: true, reviewStatus: "pending_review" });
    const unused = await read({ expectedProjectId: projectId, taskTitle: "unused" });
    expect(unused.focus.selector).toEqual({ expectedProjectId: projectId, taskTitle: "unused" });
    expect(unused.focus.task).toMatchObject({ status: "absent", latestChangeAt: null, record: null });
  });

  it("omits terminal descriptions even on stale ID and title lookups and keeps active details", async () => {
    const cancelled = { ...task, id: crypto.randomUUID(), status: "cancelled" as const,
      description: "hidden-marker" };
    const active = { ...task, id: crypto.randomUUID(), title: "Active", description: "Current detail" };
    const { read } = fixture([{ ...task, status: "done", description: "hidden-marker" }, cancelled, active]);
    const byTitle = await read({ expectedProjectId: projectId, taskTitle: task.title });
    expect(byTitle.focus.task.record).toMatchObject({ id: task.id, status: "done" });
    expect(byTitle.focus.task.record).not.toHaveProperty("description");
    for (const taskId of [task.id, cancelled.id]) {
      const stale = await read({ ...focus, taskId, expectedVersion: 3 });
      expect(stale.focus.task).toMatchObject({ status: "version_mismatch", record: { id: taskId, version: 4 } });
      expect(stale.focus.task.record).not.toHaveProperty("description");
    }
    expect((await read({ ...focus, taskId: active.id })).focus.task.record.description).toBe(active.description);
  });

  it("uses the same Unicode title comparison for focused reads and task reuse without guessing a match", async () => {
    const label = "\tÉTAPE\u00a0";
    const selector = { expectedProjectId: projectId, taskTitle: "e\u0301tape", decisionTitle: "étape" };
    const match = { ...task, title: label };
    const pending = { ...review, metadata: { ...review.metadata, decisionTitle: label } };
    const { read, store } = fixture([match, pending], [{ ...decision, title: label }]);
    expect((await read(selector)).focus).toMatchObject({
      task: { status: "found", record: { id: match.id, title: label } },
      decision: { status: "found", record: { id: decision.id } },
      review: { status: "found", record: { id: review.id } },
    });
    expect((await read({ ...selector, taskTitle: "etape" })).focus.task.status).toBe("absent");
    expect((await store.findPendingReviewByTitle(ownerId, projectId, selector.decisionTitle))?.id).toBe(pending.id);
    const second = { ...match, id: crypto.randomUUID(), title: selector.taskTitle };
    const duplicate = fixture([match, second]);
    expect((await duplicate.read(selector)).focus.task).toMatchObject({ status: "ambiguous", record: null });
    const service = new SharedContextService(duplicate.store, ownerId);
    const change = { projectKey: project.projectKey, actor: { interfaceId: "demo", surface: "codex" as const },
      priority: "high" as const, operationId: crypto.randomUUID() };
    await expect(service.updateSyncedTask({ ...change, title: "étape" }))
      .rejects.toBeInstanceOf(SharedContextTaskAmbiguousError);
    const updated = await service.updateSyncedTask({ ...change, operationId: crypto.randomUUID(),
      taskId: second.id, expectedVersion: second.version });
    expect(updated.task).toMatchObject({ id: second.id, priority: "high", version: second.version + 1 });
    expect(await duplicate.store.readTaskById(ownerId, projectId, match.id)).toEqual(match);
  });

  it("never selects an arbitrary duplicate or turns a resolved proposal into a pending review", async () => {
    const resolved = { ...review, status: "done" as const, metadata: { ...review.metadata, resolution: "rejected" } };
    const { read } = fixture([task, { ...task, id: crypto.randomUUID(), status: "done" }, resolved],
      [decision, { ...decision, id: crypto.randomUUID() }]);
    const duplicate = await read({ expectedProjectId: projectId, taskTitle: task.title, decisionTitle: decision.title });
    expect(duplicate.focus).toMatchObject({
      task: { status: "ambiguous", record: null },
      decision: { status: "ambiguous", record: null },
      review: { status: "absent", record: null },
    });
    expect((await read({ ...focus, taskId: review.id })).focus.task.record.reviewStatus).toBe("rejected");
    const twoReviews = fixture([review, { ...review, id: crypto.randomUUID() }]);
    expect((await twoReviews.read(focus)).focus.review).toMatchObject({ status: "ambiguous", record: null });
  });

  it("distinguishes unavailable targeted evidence from a completed search with no match", async () => {
    const { store, read } = fixture();
    vi.spyOn(store, "readFocus").mockRejectedValue(new Error("hidden-marker"));
    const data = await read(focus);
    expect(data.partial).toBe(false);
    for (const field of ["task", "decision", "review"]) {
      expect(data.focus[field]).toMatchObject({ status: "unavailable", record: null, latestChangeAt: null });
    }
  });

  it("requires matching project, UUID, bound surface and a strict selector before reading", async () => {
    const { send, store } = fixture();
    const lookup = vi.spyOn(store, "readFocus");
    const cases: [object, BobMcpContextBinding][] = [
      [{ ...binding, focus }, {}],
      [{ ...binding, focus, projectKey: "personal" }, binding],
      [{ ...binding, focus, surface: "chatgpt" }, binding],
      [{ projectKey: project.projectKey, focus }, binding],
      [{ projectKey: project.projectKey, focus }, { ...binding, surface: "other" }],
      [{ projectKey: "personal", surface: "web", focus: { ...focus, expectedProjectId: otherId } },
        { projectKey: "personal", surface: "web" }],
      ...[
        { ...focus, expectedProjectId: otherId }, { taskId: task.id },
        { ...focus, taskTitle: task.title }, { ...focus, expectedVersion: 0 },
        { ...focus, unknown: true }, { expectedProjectId: projectId, taskTitle: " ", decisionTitle: decision.title },
        { expectedProjectId: projectId, taskTitle: task.title, expectedVersion: 2 },
      ].map(input => [{ ...binding, focus: input }, binding] as [object, BobMcpContextBinding]),
    ];
    for (const [args, identity] of cases) {
      const reply = await send(args, identity);
      expect(Boolean(reply.error || reply.result?.isError)).toBe(true);
      expect(reply.result?.structuredContent).toBeUndefined();
    }
    expect(lookup).not.toHaveBeenCalled();
  });

  it("allows an explicit other binding and preserves the ordinary unbound default", async () => {
    const { send, read } = fixture();
    const other = await read(focus, { ...binding, surface: "other" });
    expect(other.focus.task.record.id).toBe(task.id);
    const ordinary = await send({ projectKey: project.projectKey }, {});
    expect(ordinary.result.structuredContent.request.surface).toBe("other");
  });

  it("refuses a project rebound or wrong-owner result without returning data", async () => {
    const { store, send } = fixture();
    const lookup = vi.spyOn(store, "readFocus").mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ tasks: [{ ...task, ownerId: "other" }], decisions: [], reviews: [] })
      .mockResolvedValueOnce({ tasks: [review], decisions: [], reviews: [] });
    for (let i = 0; i < 3; i++) {
      const reply = await send({ ...binding, focus });
      expect(reply.result.isError).toBe(true);
      expect(reply.result.structuredContent).toBeUndefined();
    }
    expect(lookup).toHaveBeenCalledTimes(3);
  });
});
