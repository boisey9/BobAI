import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

import { createApp } from "../src/app.js";
import { InMemorySharedContextStore } from "../src/context/in-memory-store.js";
import { SharedContextService } from "../src/context/service.js";
import type { ProjectItem } from "../src/context/types.js";
import { mountBobMcp } from "../src/mcp/mount.js";
import { InMemoryMemoryStore } from "../src/memory/in-memory-store.js";
import { MemoryService } from "../src/memory/service.js";
import { createInterfaceCredentialGateway } from "../src/security/interface-credential.js";
import { createOAuthGateway, type OAuthGrant } from "../src/security/oauth.js";
import { createTestConfig } from "./test-config.js";

const stamp = "2026-12-17T12:00:00.000Z";
const project: ProjectItem = {
  id: "11111111-1111-4111-8111-111111111111", ownerId: "rick",
  projectKey: "bobai", name: "Synthetic BobAI", repository: "fixture/example",
  description: null, status: "active", metadata: {}, createdAt: stamp, updatedAt: stamp,
};
const personal = { ...project, id: "22222222-2222-4222-8222-222222222222",
  projectKey: "personal", name: "Private fixture", repository: null };
const oauth = {
  issuer: "https://owner.example/api/auth", resource: "https://core.example/mcp/linked",
  clientId: "fixture-resource", clientSecret: "fixture-introspection-only",
};
const codexToken = "fixture-codex-" + crypto.randomUUID();
const chatToken = "fixture-chat-" + crypto.randomUUID();
const grantId = "33333333-3333-4333-8333-333333333333";
const create = { operationId: "fixture-create-001", title: "Check the revised label", priority: "high" };

// Both transports reach the same Core handlers. No external identity, inference or storage.
async function fixture() {
  const config = createTestConfig({ oauth, sharedContextEnabled: true });
  const grant: OAuthGrant = {
    id: grantId, userId: "fixture-user",
    ownerId: project.ownerId, clientId: "fixture-chat", surface: "chatgpt",
    projectKey: project.projectKey,
    scopes: ["mcp:context:read", "mcp:sync", "mcp:task:write", "handoffs:write"],
  };
  const store = new InMemorySharedContextStore({
    projects: [project, personal],
    decisions: [{
      id: crypto.randomUUID(), ownerId: project.ownerId, projectId: project.id,
      title: "Review process", decision: "Owner reviews the final label.", reason: null,
      status: "active", supersedesDecisionId: null, source: "web", metadata: {},
      createdAt: stamp, updatedAt: stamp,
    }],
  });
  const memory = new MemoryService(new InMemoryMemoryStore(), project.ownerId, 6);
  await memory.remember("Label reference is in the project folder.", {
    scope: "project", subject: "Label", metadata: { projectKey: project.projectKey },
  });
  await memory.remember("Personal label information stays private.", {
    scope: "personal", subject: "Label",
  });
  const service = new SharedContextService(store, project.ownerId, memory, 6);
  const generate = vi.fn(async () => { throw Error("Unexpected inference"); });
  const app = createApp({ config, aiProvider: { generate }, memoryService: memory, sharedContextService: service });
  mountBobMcp(app, config, service);
  const handler = app.fetch.bind(app);
  const sync = createInterfaceCredentialGateway(handler, config, async hash =>
    hash === createHash("sha256").update(codexToken).digest("hex") ? {
      id: "fixture-codex", surface: "codex", projectKey: project.projectKey,
      scopes: ["mcp:context:read", "mcp:sync", "mcp:task:write"],
    } : null);
  const gateway = createOAuthGateway(handler, sync, config, {
    attemptLimiter: async () => ({ allowed: true, retryAfterSeconds: 1 }),
    readGrant: async id => id === grant.id ? grant : null,
    fetch: async (url, init) => {
      expect(String(url)).toBe(oauth.issuer + "/oauth2/introspect");
      const valid = new URLSearchParams(String(init?.body)).get("token") === chatToken;
      return Response.json({
        active: valid, iss: oauth.issuer, aud: oauth.resource, exp: Date.now() / 1000 + 900,
        client_id: grant.clientId, sub: grant.userId, bob_owner_id: grant.ownerId,
        bob_grant_id: grant.id, bob_project_key: grant.projectKey, bob_surface: grant.surface,
        scope: grant.scopes.join(" "),
      });
    },
  });

  function client(surface: "chatgpt" | "codex") {
    const linked = surface === "chatgpt";
    const url = linked ? oauth.resource : "https://core.example/mcp/sync";
    function send(method: string, params: object, token = linked ? chatToken : codexToken) {
      return gateway(new Request(url, {
        method: "POST",
        headers: {
          authorization: "Bearer " + token, "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      }));
    }
    async function rpc(method: string, params: object) {
      const response = await send(method, params);
      expect(response.status).toBe(200);
      const text = await response.text();
      const message = response.headers.get("content-type")?.includes("application/json")
        ? JSON.parse(text)
        : text.split("\n").filter(line => line.startsWith("data:"))
          .map(line => JSON.parse(line.slice(5))).find(message => message.id === 1);
      expect(message?.id).toBe(1);
      return message;
    }
    const call = (name: string, args: object) => rpc("tools/call", { name, arguments: args });
    async function ok(name: string, args: object) {
      const { result, error } = await call(name, args);
      expect(error).toBeUndefined();
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toBeDefined();
      return result.structuredContent;
    }
    async function read(overrides = {}) {
      const context = await ok("bob_get_context", {
        projectKey: project.projectKey, surface, task: "Check the label", ...overrides,
      });
      expect(context).toMatchObject({
        authority: { source: "bob-core" }, request: { projectKey: project.projectKey, surface },
        project: { id: project.id, projectKey: project.projectKey, repository: project.repository, status: "active" },
        revision: expect.stringMatching(/^[a-f0-9]{64}$/),
        decisions: [{ decision: "Owner reviews the final label." }],
        memories: [{ projectKey: project.projectKey, content: "Label reference is in the project folder." }],
      });
      return context;
    }
    return { read, ok, call, send, list: async () =>
      (await rpc("tools/list", {})).result.tools.map((tool: { name: string }) => tool.name).sort() };
  }
  return { chat: client("chatgpt"), codex: client("codex"), store, generate };
}

describe("BobAI continuity between linked ChatGPT and repository Codex", () => {
  it("keeps one task, the original receipts and the latest version across both transports", async () => {
    const { chat, codex, store, generate } = await fixture();
    const start = await chat.read();
    expect(start).toMatchObject({ partial: false, tasks: [] });
    const first = await chat.ok("bob_create_task", create);
    expect(first).toMatchObject({ created: true, changed: true, idempotent: false,
      task: { title: create.title, priority: "high", version: 1, status: "open" } });
    const fromCodex = await codex.read();
    expect(fromCodex.tasks).toMatchObject([{ id: first.task.id, title: create.title, version: 1 }]);
    expect(fromCodex.partial).toBe(false);
    const update = { operationId: "fixture-update-001", taskId: fromCodex.tasks[0].id,
      expectedVersion: fromCodex.tasks[0].version, status: "in_progress", description: "Await owner review." };
    const second = await codex.ok("bob_update_task", update);
    expect(second).toMatchObject({ created: false, changed: true, idempotent: false,
      task: { id: first.task.id, version: 2, status: update.status, description: update.description } });

    // A lost acknowledgement followed by a retry must not overwrite intervening work.
    expect(await chat.ok("bob_create_task", create)).toEqual({ ...first, idempotent: true });
    expect(await codex.ok("bob_update_task", update)).toEqual({ ...second, idempotent: true });
    const conflict = await chat.call("bob_create_task", { ...create, title: "Different request" });
    expect(conflict.result.isError).toBe(true);
    expect(conflict.result.content[0].text).toContain("already used");
    const stale = await chat.call("bob_update_task", { ...update, operationId: "fixture-stale-001", status: "done" });
    expect(stale.result.isError).toBe(true);
    expect(JSON.parse(stale.result.content[0].text)).toMatchObject({
      code: "task_version_conflict", current: second.task,
    });

    const fresh = await chat.read();
    expect(fresh.revision).not.toBe(fromCodex.revision);
    expect(fresh.tasks).toMatchObject([{ id: first.task.id, version: 2, status: update.status,
      priority: create.priority, title: create.title, description: update.description }]);
    const verified = await codex.read();
    expect(verified.tasks).toEqual(fresh.tasks);
    expect(verified.revision).toBe(fresh.revision);
    for (const response of [fresh, verified]) {
      expect(response.sources.tasks.latestChangeAt).toBe(second.task.updatedAt);
      expect(response.tasks[0].updatedAt).toBe(second.task.updatedAt);
    }
    const events = await store.listRecentEvents(project.ownerId, project.id, 10);
    expect(events).toHaveLength(2);
    for (const [eventType, source, operationId, interfaceId] of [
      ["task.created", "chatgpt", create.operationId, "oauth:" + grantId],
      ["task.updated", "codex", update.operationId, "fixture-codex"],
    ]) {
      expect(events.filter(e => e.eventType === eventType)).toMatchObject([{
        source, details: { operationId, interfaceId, taskId: first.task.id },
      }]);
    }
    expect(await store.listActiveTasks(project.ownerId, personal.id, 10)).toEqual([]);
    expect(generate).not.toHaveBeenCalled();
  });

  it("preserves the grant's project and surface when arguments disagree or tokens are crossed", async () => {
    const { chat, codex } = await fixture();
    const a = await chat.read({ projectKey: "personal", surface: "codex" });
    const b = await codex.read({ projectKey: "personal", surface: "chatgpt" });
    expect(a.revision).toBe(b.revision);
    expect(a.request.surface).not.toBe(b.request.surface);
    expect((await chat.send("tools/list", {}, codexToken)).status).toBe(401);
    expect((await codex.send("tools/list", {}, chatToken)).status).toBe(401);
  });

  it("lets ChatGPT leave a scoped handoff for Codex without granting Codex that write", async () => {
    const { chat, codex, store } = await fixture();
    const common = ["bob_create_task", "bob_get_context", "bob_update_task"];
    expect(await codex.list()).toEqual(common);
    expect(await chat.list()).toEqual([...common, "bob_record_handoff"].sort());
    const initial = await chat.read();
    const checkpoint = { operationId: "fixture-handoff-001", expectedProjectId: initial.project.id,
      outcome: "Label draft checked.", unresolved: ["Owner review pending."], nextActions: ["Inspect the draft."] };
    const denied = await codex.call("bob_record_handoff", checkpoint);
    expect(Boolean(denied.error || denied.result?.isError)).toBe(true);
    const wrongProject = await chat.call("bob_record_handoff", { ...checkpoint, expectedProjectId: personal.id });
    expect(wrongProject.result.isError).toBe(true);
    expect((await codex.read()).handoffs).toEqual([]);
    const receipt = await chat.ok("bob_record_handoff", checkpoint);
    expect(receipt.idempotent).toBe(false);
    expect(await chat.ok("bob_record_handoff", checkpoint)).toEqual({ ...receipt, idempotent: true });
    const current = await codex.read();
    expect(current.handoffs).toEqual([receipt.handoff]);
    expect(receipt.handoff).toMatchObject({ source: "chatgpt", outcome: checkpoint.outcome,
      unresolved: checkpoint.unresolved, nextActions: checkpoint.nextActions });
    expect(current.decisions).toEqual(initial.decisions);
    expect(await store.listHandoffs(project.ownerId, personal.id, 10)).toEqual([]);
    expect(await store.listRecentEvents(project.ownerId, project.id, 10)).toMatchObject([{
      eventType: "handoff.created", source: "chatgpt",
      details: { operationId: checkpoint.operationId, interfaceId: "oauth:" + grantId, handoffId: receipt.handoff.id },
    }]);
  });

  it("keeps an explicitly selected task distinct from a similar, higher priority result", async () => {
    const { chat, codex, store } = await fixture();
    const selected = (await chat.ok("bob_create_task", create)).task;
    const other = (await chat.ok("bob_create_task", { operationId: "fixture-other-001",
      title: "Check the revised label dimensions", priority: "critical" })).task;

    // A relevance hint is neither a confirmed subject nor a mutation.
    const read = await codex.read({ task: "When is the label due?" });
    expect(read.partial).toBe(false);
    expect(read.tasks).toMatchObject([{ id: other.id }, { id: selected.id }]);
    expect(await store.listRecentEvents(project.ownerId, project.id, 10)).toHaveLength(2);
    const confirmed = read.tasks.find((item: { id: string }) => item.id === selected.id);
    expect(confirmed).toMatchObject({ title: create.title, version: selected.version });
    await codex.ok("bob_update_task", {
      operationId: "fixture-confirmed-001", taskId: confirmed.id, expectedVersion: confirmed.version,
      dueAt: "2027-01-12T15:00:00.000Z",
    });
    const next = await chat.read({ task: "When is it due?" });
    expect(next.tasks).toMatchObject([
      { id: other.id, dueAt: null, version: other.version, updatedAt: other.updatedAt },
      { id: selected.id, dueAt: "2027-01-12T15:00:00.000Z", version: selected.version + 1 },
    ]);
  });

  it("exposes bounded history separately from a failed task source on both clients", async () => {
    const { chat, codex, store } = await fixture();
    const confirmed = (await chat.ok("bob_create_task", create)).task;
    for (let i = 0; i < 13; i++) {
      await store.recordEvent({ ownerId: project.ownerId, projectId: project.id, source: "web",
        eventType: "validation.passed", summary: "Synthetic observation " + i, details: {} });
    }
    const bounded = await chat.read();
    expect(bounded).toMatchObject({ partial: true, sources: {
      events: { status: "available", truncated: true },
      tasks: { status: "available", truncated: false },
    } });
    expect(bounded.recentEvents).toHaveLength(12);
    for (const read of [bounded, await codex.read()]) {
      expect(read.revision).toBe(bounded.revision);
      expect(read.tasks).toMatchObject([{ id: confirmed.id, version: confirmed.version }]);
      expect(read.sources.tasks.latestChangeAt).toBe(confirmed.updatedAt);
    }
    const outage = vi.spyOn(store, "listActiveTasks").mockRejectedValue(new Error("Synthetic outage"));
    for (const client of [chat, codex]) {
      const result = await client.read();
      expect(result.partial).toBe(true);
      expect(result.tasks).toEqual([]);
      expect(result.sources.tasks).toMatchObject({
        status: "unavailable", latestChangeAt: null, checkedAt: expect.any(String),
      });
      expect(result.revision).not.toBe(bounded.revision);
    }
    outage.mockRestore();
    expect((await codex.read()).tasks).toEqual(bounded.tasks);
  });
});
