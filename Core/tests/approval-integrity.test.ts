import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { InMemorySharedContextStore } from "../src/context/in-memory-store.js";
import { SharedContextService, SharedContextTaskAmbiguousError } from "../src/context/service.js";
import { mountBobControlCenterApprovalTransaction } from "../src/control-center/approval-transaction.js";
import { mountBobControlCenter } from "../src/control-center/mount.js";
import {
  createInterfaceCredentialGateway, type InterfaceCredential,
  BOB_INTERFACE_ID_HEADER, BOB_INTERFACE_SURFACE_HEADER, BOB_INTERFACE_SCOPES_HEADER,
} from "../src/security/interface-credential.js";
import { createTestConfig, TEST_DEVICE_TOKEN } from "./test-config.js";

const project = {
  id: crypto.randomUUID(), ownerId: "rick", projectKey: "demo", status: "active" as const,
  name: "Synthetic", metadata: {}, description: null, repository: null,
  createdAt: "2026-12-17T10:00:00.000Z", updatedAt: "2026-12-17T10:00:00.000Z",
};
const owner: InterfaceCredential = {
  id: "fixture-web", surface: "web", projectKey: null, scopes: ["decision:review", "control-center:owner"],
};
const actor = { interfaceId: "synthetic", surface: "codex" as const };
const config = createTestConfig({ sharedContextEnabled: true });
const api = (credential: InterfaceCredential | null, store = new InMemorySharedContextStore()) => {
  const app = createApp({ config, aiProvider: { generate: async () => { throw Error("AI unavailable"); } },
    sharedContextService: new SharedContextService(store, project.ownerId) });
  mountBobControlCenterApprovalTransaction(app, config);
  mountBobControlCenter(app, config);
  return createInterfaceCredentialGateway(app.fetch.bind(app), config, async () => credential);
};

const legacy = "https://fixture.invalid/v1/control-center/approvals/" + crypto.randomUUID();
const path = legacy + "/review";
const body = { action: "approve", project: "demo", expectedProjectId: project.id,
  expectedVersion: 1, operationId: crypto.randomUUID() };
function request(url = path, input: object = body, token = "fixture-web", type = "application/json") {
  return new Request(url, { method: "POST", body: JSON.stringify(input), headers: {
    "content-type": type, ...(token ? { authorization: "Bearer " + token } : {}),
    [BOB_INTERFACE_ID_HEADER]: owner.id, [BOB_INTERFACE_SURFACE_HEADER]: owner.surface,
    [BOB_INTERFACE_SCOPES_HEADER]: owner.scopes.join(","),
  } });
}

describe("versioned review boundary", () => {
  it("refuses forged authority, missing credentials and primary access", async () => {
    for (const token of ["", "untrusted"])
      expect((await api(null)(request(path, body, token))).status).toBe(401);
    expect((await api(null)(request(path, body, TEST_DEVICE_TOKEN))).status).toBe(403);
  });
  it.each<InterfaceCredential>([
    { ...owner, projectKey: "demo" }, { ...owner, surface: "codex" },
    { ...owner, scopes: ["control-center:owner"] }, { ...owner, scopes: ["decision:review"] },
  ])("requires a Web owner and a review grant even with forged headers %j", async credential => {
    expect((await api(credential)(request())).status).toBe(403);
  });
  it("never resolves the old form and requires a usable database even for a valid new command", async () => {
    const gateway = api(owner);
    const old = await gateway(request(legacy));
    expect(old.status).toBe(409);
    expect(await old.json()).toMatchObject({ error: { code: "approval_refresh_required" } });
    expect((await gateway(request(path, body, "fixture-web", "text/plain"))).status).toBe(415);
    expect((await gateway(request(path, { ...body, note: "X".repeat(9000) }))).status).toBe(413);
    expect((await gateway(request())).status).toBe(503);
  });
  it("rejects incomplete, unknown or malformed fields before database access", async () => {
    const gateway = api(owner);
    for (const patch of [
      { project: "" }, { expectedProjectId: undefined }, { expectedProjectId: "demo" },
      { expectedVersion: undefined }, { expectedVersion: 0 }, { expectedVersion: 1.5 },
      { expectedVersion: "1" }, { expectedVersion: 2 ** 31 }, { operationId: undefined },
      { expectedProposalDigest: "x".repeat(43) }, { expectedRepositoryHash: "x".repeat(43) },
      { expectedProposalDigest: "x".repeat(43), expectedRepositoryHash: "invalid" },
      { operationId: "old" }, { action: "done" }, { note: "a".repeat(501) }, { supersede: true },
    ]) expect((await gateway(request(path, { ...body, ...patch }))).status).toBe(400);
    expect((await gateway(request(path.replace(/approvals\/[^/]+/, "approvals/bad-id")))).status).toBe(400);
  });
});

describe("review identity and visibility", () => {
  it("keeps a full Unicode proposal title and a valid truncated display title", async () => {
    const store = new InMemorySharedContextStore({ projects: [project] });
    const service = new SharedContextService(store, project.ownerId);
    const prefix = "T".repeat(162);
    const title = prefix + "🚐";
    const input = { projectKey: project.projectKey, actor, operationId: crypto.randomUUID(), title,
      proposal: "Use the current label." };
    const { reviewTask } = await service.proposeDecision(input);
    expect(reviewTask.title).toBe("Review decision: " + prefix);
    expect(reviewTask.metadata.decisionTitle).toBe(title);
    expect((await service.proposeDecision(input)).reviewTask.title).toBe(reviewTask.title);
  });

  it("leaves colliding ordinary tasks and long display titles alone, even on revision", async () => {
    const store = new InMemorySharedContextStore({ projects: [project] });
    const service = new SharedContextService(store, project.ownerId);
    const prefix = "T".repeat(164);
    const input = { projectKey: project.projectKey, actor };
    const ordinary = await service.createSyncedTask({ ...input, operationId: crypto.randomUUID(),
      title: ("Review decision: " + prefix).slice(0, 180) });
    const propose = async (title: string, proposal: string, reason: string) =>
      (await service.proposeDecision({ ...input, operationId: crypto.randomUUID(), title, proposal, reason })).reviewTask;
    const first = await propose(prefix + "1", "Original", "A");
    const second = await propose(prefix + "2", "Other", "B");
    const revised = await propose(prefix + "1", "X".repeat(4000), "Y".repeat(2000));
    expect(new Set([ordinary.task.id, first.id, second.id]).size).toBe(3);
    expect(revised).toMatchObject({ id: first.id, version: 2, metadata: {
      proposal: "X".repeat(4000), reason: "Y".repeat(2000),
    } });
    expect(revised.description?.length).toBeLessThanOrEqual(6000);
    expect(revised.description).toContain("See the full reason in Approvals.");
    expect(await store.readTaskById(project.ownerId, project.id, ordinary.task.id)).toEqual(ordinary.task);
    expect(await store.readTaskById(project.ownerId, project.id, second.id)).toEqual(second);
    const ambiguous = new SharedContextService(new InMemorySharedContextStore({
      projects: [project], tasks: [first, { ...first, id: crypto.randomUUID() }],
    }), project.ownerId);
    await expect(ambiguous.proposeDecision({ ...input, title: prefix + "1",
      proposal: "No arbitrary selection", operationId: crypto.randomUUID() }))
      .rejects.toBeInstanceOf(SharedContextTaskAmbiguousError);
  });

  it("keeps legacy owner notes in storage and out of a project reader's REST context", async () => {
    const decision = {
      ownerId: project.ownerId, projectId: project.id, id: crypto.randomUUID(), title: "Reviewed",
      status: "active" as const, decision: "Public outcome", reason: "Reviewed rationale", source: "web",
      createdAt: project.createdAt, updatedAt: project.updatedAt, supersedesDecisionId: null,
      metadata: { note: "PRIVATE_OWNER_NOTE" },
    };
    const store = new InMemorySharedContextStore({ projects: [project], decisions: [decision] });
    const gateway = api({ id: "fixture-reader", scopes: ["context:read"], surface: "codex", projectKey: "demo" }, store);
    const response = await gateway(new Request("https://fixture.invalid/v1/context?project=demo&surface=codex",
      { headers: { authorization: "Bearer fixture-reader" } }));
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).toContain("Public outcome");
    expect(text).not.toContain("PRIVATE_OWNER_NOTE");
    expect((await store.listActiveDecisions(project.ownerId, project.id, 1))[0]?.metadata).toEqual(decision.metadata);
    expect(decision.metadata.note).toBe("PRIVATE_OWNER_NOTE");
  });
});
