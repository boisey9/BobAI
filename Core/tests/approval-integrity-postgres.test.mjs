// Exercise the production gateways, resolver, store and project transaction against
// an owned Unix-socket cluster. Use a synthetic owner session and replace
// the Neon network transport with the test-only PostgreSQL adapter.
import { createElement } from "../../Web/node_modules/react/index.js";
import { renderToStaticMarkup } from "../../Web/node_modules/react-dom/server.node.js";
import { NextRequest } from "../../Web/node_modules/next/server.js";
import { ControlCenterV2 } from "../../Web/components/control-center-v2";
import { getControlCenterAdmin } from "../../Web/lib/bob-core";
import { getOwnerCsrfToken } from "../../Web/lib/session";
import { POST } from "../../Web/app/api/approvals/[taskId]/route";

vi.mock("../../Web/lib/owner-auth", () => ({
  ownerAuthEnabled: () => true,
  ownerEmail: () => "owner@example.test",
  withOwnerAuth: async work => work({ api: { getSession: async () =>
    ({ user: { email: "owner@example.test" }, session: { token: "local-fixture" } }) } }),
}));
vi.mock("../../Web/node_modules/next/headers.js", () => ({ headers: async () => new Headers() }));
import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { localQuery, localConnection } from "./local-pg-fixture.mjs";
import { createApp } from "../src/app.ts";
import { SharedContextService } from "../src/context/service.ts";
import { NeonSharedContextStore } from "../src/context/neon-store.ts";
import { mountBobControlCenter } from "../src/control-center/mount.ts";
import { mountBobControlCenterApprovalTransaction } from "../src/control-center/approval-transaction.ts";
import { createInterfaceCredentialGateway } from "../src/security/interface-credential.ts";
import { createTestConfig } from "./test-config.ts";

const fault = vi.hoisted(() => ({ at: null }));
vi.mock("@neondatabase/serverless", async importOriginal => ({
  ...await importOriginal(),
  neon: () => Object.assign(async (strings, ...values) => {
    const sql = strings.reduce((s, part, i) => s + (i ? "$" + i : "") + part, "");
    return (await localQuery(sql, values)).rows;
  }, { query: async () => [] }),
  Pool: class {
    on() {}
    async connect() {
      this.client = localConnection();
      return {
        query: (sql, args) => {
          if (fault.at && sql.includes(fault.at)) throw Error("fixture fault");
          return this.client.query(sql, args);
        },
        release() {},
      };
    }
    async end() { await this.client.close(); }
  },
}));

async function fixture() {
  const ownerId = randomUUID(), projectId = randomUUID();
  await localQuery("INSERT INTO public.bob_projects(id,owner_id,project_key,name) VALUES ($1,$2,'sample','Example')",
    [projectId, ownerId]);
  const config = createTestConfig({ ownerId, databaseURL: "postgresql://fixture.invalid/unused" });
  const store = new NeonSharedContextStore(config.databaseURL);
  const service = new SharedContextService(store, ownerId);
  const app = createApp({ config, sharedContextService: service,
    aiProvider: { generate: async () => { throw Error("No inference"); } } });
  mountBobControlCenterApprovalTransaction(app, config);
  mountBobControlCenter(app, config);
  const asReviewer = credential => createInterfaceCredentialGateway(app.fetch.bind(app), config, async () => ({
    id: "fixture-owner", surface: "web", projectKey: null,
    scopes: ["decision:review", "control-center:owner", "control-center:read", "context:read"], ...credential,
  }));
  const gateway = asReviewer({});
  const headers = { authorization: "Bearer fixture-owner", "content-type": "application/json" };
  const inbox = async () => {
    const response = await gateway(new Request("https://fixture.invalid/v1/control-center?project=sample", { headers }));
    expect(response.status).toBe(200);
    const page = await response.json();
    expect(page.selectedProject.id).toBe(projectId);
    return page.approvals;
  };
  const propose = async (proposal, title = "Review policy", reason = "Fixture") => {
    const res = await service.proposeDecision({ projectKey: "sample", operationId: randomUUID(), title,
      proposal, reason, actor: { surface: "codex", interfaceId: "fixture-codex" } });
    return res.reviewTask;
  };
  const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("base64url");
  const command = (task, action = "approve", repository = null) => {
    const fields = task.metadata ?? task;
    return { project: "sample", operationId: randomUUID(), expectedRepositoryHash: hash(repository),
      expectedProposalDigest: hash({ decisionTitle: fields.decisionTitle, kind: "decision_review",
        proposal: fields.proposal, reason: fields.reason ?? null }),
      expectedProjectId: projectId, expectedVersion: task.version, action, note: "Owner-only note." };
  };
  const send = async (task, body) => {
    const response = await gateway(new Request(
      "https://fixture.invalid/v1/control-center/approvals/" + task.id + "/review",
      { headers, method: "POST", body: JSON.stringify(body) }));
    return { status: response.status, body: await response.json() };
  };
  const outcomes = async () => (await localQuery(`
    SELECT
      (SELECT count(*) FROM public.bob_decisions WHERE project_id=$1) AS decisions,
      (SELECT count(*) FROM public.bob_tasks WHERE project_id=$1 AND status='done') AS done,
      (SELECT count(*) FROM public.bob_events WHERE project_id=$1 AND event_type IN
          ('decision.approved','decision.rejected')) AS events,
      (SELECT count(*) FROM public.bob_operation_receipts WHERE project_id=$1 AND kind='decision.review') AS receipts
  `, [projectId])).rows[0];
  const directory = async credential => {
    const response = await asReviewer(credential)(new Request(
      "https://fixture.invalid/v1/control-center?project=sample", { headers }));
    expect(response.status).toBe(200);
    return response.json();
  };
  return { projectId, ownerId, service, store, inbox, propose, command, send, outcomes, directory, gateway };
}

const none = { decisions: 0, done: 0, events: 0, receipts: 0 };

describe.skipIf(!process.env.BOB_LOCAL_PG_FIXTURE)("owner review on isolated PostgreSQL", () => {
  it("resolves only the current server-rendered Web form across two tabs and an uncertain retry", async () => {
    const f = await fixture();
    const first = await f.propose("What the first tab showed.");
    vi.stubEnv("BOB_AUTH_SECRET", "synthetic-local-owner-session-secret-00000");
    vi.stubEnv("BOB_CORE_BASE_URL", "https://fixture.invalid");
    vi.stubEnv("BOB_CORE_DEVICE_TOKEN", "fixture-owner");
    let loseConfirmation = false;
    vi.stubGlobal("fetch", async (url, init) => {
      const request = new Request(url, init);
      expect(new URL(request.url).origin).toBe("https://fixture.invalid");
      expect(request.headers.get("authorization")).toBe("Bearer fixture-owner");
      const response = await f.gateway(request);
      if (loseConfirmation && request.method === "POST" && response.ok) {
        loseConfirmation = false;
        throw Error("Simulated connection loss after commit");
      }
      return response;
    });

    try {
      async function tab(text) {
        const data = await getControlCenterAdmin("sample");
        const html = renderToStaticMarkup(createElement(ControlCenterV2, {
          data, csrfToken: await getOwnerCsrfToken(), selectedProject: "sample",
          activity: [], coreConnected: true, activityUnavailable: false,
        }));
        expect(html).toContain(text);
        const form = html.match(/<form[^>]*action="\/api\/approvals\/[^"]+"[^>]*>([\s\S]*?)<\/form>/)?.[1];
        expect(form).toBeDefined();
        const fields = new URLSearchParams({ action: "approve", note: "Synthetic tab note" });
        for (const field of form.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]+)"\/>/g))
          fields.set(field[1], field[2]);
        return fields;
      }
      const submit = fields => POST(new NextRequest("https://web.example/api/approvals/" + first.id, {
        method: "POST", headers: { accept: "application/json" }, body: fields,
      }), { params: Promise.resolve({ taskId: first.id }) });
      const old = await tab("What the first tab showed.");
      expect(old.get("expectedProposalDigest")).toBe(f.command(first).expectedProposalDigest);
      expect(old.get("expectedRepositoryHash")).toBe(f.command(first).expectedRepositoryHash);
      await localQuery("UPDATE public.bob_projects SET repository='example/changed' WHERE id=$1", [f.projectId]);
      expect((await submit(old)).status).toBe(409);
      expect(await f.outcomes()).toEqual(none);
      await localQuery("UPDATE public.bob_projects SET repository=NULL WHERE id=$1", [f.projectId]);
      await f.propose("The updated proposal.");
      const current = await tab("The updated proposal.");
      expect(old.get("expectedVersion")).toBe("1");
      expect(current.get("expectedVersion")).toBe("2");
      expect((await submit(old)).status).toBe(409);
      expect(await f.outcomes()).toEqual(none);
      loseConfirmation = true;
      expect((await submit(current)).status).toBe(503);
      expect(loseConfirmation).toBe(false);
      const response = await submit(current);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ operationId: current.get("operationId"), resolution: "approved" });
      expect(await f.outcomes()).toEqual({ decisions: 1, done: 1, events: 1, receipts: 1 });
      expect((await getControlCenterAdmin("sample")).approvals).toEqual([]);
      expect((await f.store.listActiveDecisions(f.ownerId, f.projectId, 2)).map(d => d.decision))
        .toEqual(["The updated proposal."]);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it.each(["approve", "reject"])("requires the exact repository and wording for new %s actions", async action => {
    const f = await fixture();
    const task = await f.propose("Current wording.");
    const repository = "example/current";
    await localQuery("UPDATE public.bob_projects SET repository=$1 WHERE id=$2", [repository, f.projectId]);
    const cmd = f.command(task, action, repository);
    const unbound = { ...cmd, expectedProposalDigest: undefined, expectedRepositoryHash: undefined };
    expect((await f.send(task, unbound)).status).toBe(409);
    for (const key of ["expectedProposalDigest", "expectedRepositoryHash"]) {
      expect((await f.send(task, { ...cmd, [key]: undefined })).status).toBe(400);
      expect((await f.send(task, { ...cmd, [key]: "x".repeat(43) })).status).toBe(409);
    }
    const changed = { ...task, metadata: { ...task.metadata, reason: "Different reason." } };
    expect((await f.send(task, f.command(changed, action, repository))).status).toBe(409);
    expect(await f.outcomes()).toEqual(none);
    const result = await f.send(task, cmd);
    expect(result).toMatchObject({ status: 200, body: {
      proposalDigest: cmd.expectedProposalDigest, repositoryHash: cmd.expectedRepositoryHash,
    } });
    expect(await f.send(task, { ...cmd, expectedRepositoryHash: "x".repeat(43) })).toMatchObject({
      status: 409, body: { error: { code: "operation_conflict" } },
    });
    expect(await f.outcomes()).toEqual({ decisions: action === "approve" ? 1 : 0, done: 1, events: 1, receipts: 1 });
  });

  it("offers a bound review only to an owner Web reviewer and keeps the directory unchanged", async () => {
    const f = await fixture();
    await f.propose("Synthetic review.");
    const reviewer = await f.directory({});
    expect(reviewer.selectedProject.id).toBe(f.projectId);
    expect(reviewer.projects[0]).not.toHaveProperty("id");
    for (const credential of [{ projectKey: "sample" }, { surface: "codex" },
      { scopes: ["control-center:read", "decision:review"] },
      { scopes: ["control-center:read", "control-center:owner"] }]) {
      const page = await f.directory(credential);
      expect(page.selectedProject).not.toHaveProperty("id");
      expect(page.projects).toEqual(reviewer.projects);
    }
  });

  it.each(["approve", "reject"])("rejects a stale %s after an edit on the same ID", async action => {
    const f = await fixture();
    await f.propose("First wording.");
    const [shown] = await f.inbox();
    expect(shown).toMatchObject({ proposal: "First wording.", version: 1 });
    const latest = await f.propose("Changed wording.");
    expect(latest).toMatchObject({ id: shown.id, version: 2 });
    expect(await f.send(shown, f.command(shown, action))).toMatchObject({
      status: 409, body: { error: { code: "approval_version_conflict" } },
    });
    expect(await f.outcomes()).toEqual(none);
    expect(await f.inbox()).toMatchObject([{ id: shown.id, version: 2, proposal: "Changed wording." }]);
  });

  it.each(["approve", "reject"])("commits %s once under simultaneous delivery and exact retry", async action => {
    const f = await fixture();
    const review = await f.propose("Reviewed content.");
    const command = f.command(review, action);
    const both = await Promise.all([f.send(review, command), f.send(review, command)]);
    expect(both.map(r => r.status)).toEqual([200, 200]);
    expect(both.map(r => r.body.idempotent).sort()).toEqual([false, true]);
    const resolution = action === "approve" ? "approved" : "rejected";
    const receipt = both[0].body;
    expect(receipt).toMatchObject({ reviewedVersion: 1, resolvedVersion: 2, resolution,
      taskId: review.id, projectId: f.projectId, operationId: command.operationId });
    expect(both[1].body.eventId).toBe(receipt.eventId);
    expect(await f.send(review, { ...command, note: "Changed" })).toMatchObject({
      status: 409, body: { error: { code: "operation_conflict" } },
    });
    expect((await f.send(review, { ...command, expectedVersion: 2 })).status).toBe(409);
    expect((await f.send(review, { ...command, project: "different" })).status).toBe(409);
    expect(await f.outcomes()).toEqual({ decisions: action === "approve" ? 1 : 0, done: 1, events: 1, receipts: 1 });
    const task = await f.store.readTaskById(f.ownerId, f.projectId, review.id);
    expect(task).toMatchObject({ status: "done", version: 2, metadata: { resolution, decisionId: receipt.decisionId } });
    const events = await f.store.listRecentEvents(f.ownerId, f.projectId, 20);
    const audit = events.find(row => row.id === receipt.eventId);
    expect(audit).toMatchObject({ eventType: "decision." + resolution, source: "web", details: {
      reviewTaskId: review.id, reviewedVersion: 1, operationId: command.operationId,
      proposalDigest: task.metadata.proposalDigest,
    } });
    expect(JSON.stringify(audit)).not.toContain(command.note);
    expect(task.metadata.resolutionNote).toBe(command.note);
    const view = await f.service.build({ projectKey: "sample", surface: "codex",
      focus: { expectedProjectId: f.projectId, taskId: review.id, decisionTitle: "Review policy" } });
    expect(view.focus.task.record.reviewStatus).toBe(resolution);
    expect(view.focus.review.status).toBe("absent");
    expect(view.focus.decision.status).toBe(action === "approve" ? "found" : "absent");
    expect(JSON.stringify(view)).not.toContain(command.note);
    if (action === "approve") {
      expect(await f.store.listActiveDecisions(f.ownerId, f.projectId, 20)).toMatchObject([
        { id: receipt.decisionId, decision: "Reviewed content.", reason: "Fixture" }]);
    } else expect(receipt.decisionId).toBeNull();
  });

  it("chooses one winner for competing approve and reject requests", async () => {
    const f = await fixture();
    const task = await f.propose("Competing requests.");
    const results = await Promise.all(["approve", "reject"].map(action => f.send(task, f.command(task, action))));
    expect(results.map(result => result.status).sort()).toEqual([200, 409]);
    const approved = results.find(result => result.status === 200).body.resolution === "approved";
    expect(await f.outcomes()).toEqual({ decisions: approved ? 1 : 0, done: 1, events: 1, receipts: 1 });
  });

  it("serializes a concurrent edit and approval without ever accepting unseen content", async () => {
    const f = await fixture();
    const first = await f.propose("Shown.");
    const [result, edited] = await Promise.all([f.send(first, f.command(first)), f.propose("Unseen.")]);
    const active = await f.store.listActiveDecisions(f.ownerId, f.projectId, 10);
    expect([200, 409]).toContain(result.status);
    if (result.status === 200) {
      expect(active).toMatchObject([{ decision: "Shown." }]);
      expect(edited.id).not.toBe(first.id);
    } else {
      expect(active).toHaveLength(0);
      expect(edited.version).toBe(2);
    }
    expect(await f.inbox()).toMatchObject([{ proposal: "Unseen." }]);
  });

  it("preserves prior review history, refuses changed same-title content and reuses exact content", async () => {
    const f = await fixture();
    const first = await f.propose("First decision.");
    const receipt = await f.send(first, f.command(first));
    expect(receipt.status).toBe(200);
    const second = await f.propose("Different decision.");
    expect(second.id).not.toBe(first.id);
    expect(await f.send(second, f.command(second))).toMatchObject({
      status: 409, body: { error: { code: "decision_title_conflict" } },
    });
    const changedReason = await f.propose("First decision.", "Review policy", "Changed reason");
    expect((await f.send(changedReason, f.command(changedReason))).status).toBe(409);
    expect(await f.outcomes()).toEqual({ decisions: 1, done: 1, events: 1, receipts: 1 });
    const exact = await f.propose("First decision.");
    expect(await f.send(exact, f.command(exact))).toMatchObject({
      status: 200, body: { decisionId: receipt.body.decisionId },
    });
    expect(await f.outcomes()).toEqual({ decisions: 1, done: 2, events: 2, receipts: 2 });
  });

  it("persists a Unicode title safely and refuses a canonically equivalent conflicting decision", async () => {
    const f = await fixture();
    const prefix = "T".repeat(162);
    const first = await f.propose("Initial.", prefix + "🚐 ÉTAPE");
    expect(first.title).toBe("Review decision: " + prefix);
    expect((await f.send(first, f.command(first))).status).toBe(200);
    const second = await f.propose("Changed.", prefix + "🚐 e\u0301tape");
    expect(await f.send(second, f.command(second))).toMatchObject({
      status: 409, body: { error: { code: "decision_title_conflict" } },
    });
    expect(await f.outcomes()).toEqual({ decisions: 1, done: 1, events: 1, receipts: 1 });
  });

  it.each(["INSERT INTO public.bob_events", "INSERT INTO public.bob_operation_receipts"])(
    "rolls back all changes if %s fails", async at => {
      const f = await fixture();
      const task = await f.propose("Transactional.");
      const request = f.command(task);
      fault.at = at;
      try { expect((await f.send(task, request)).status).toBe(503); }
      finally { fault.at = null; }
      expect(await f.outcomes()).toEqual(none);
      expect(await f.inbox()).toMatchObject([{ id: task.id, version: 1 }]);
      expect((await f.send(task, request)).status).toBe(200);
    });

  it("rejects project substitution, unbound task substitution and an ordinary task", async () => {
    const f = await fixture();
    const other = await fixture();
    const request = await f.propose("Do not switch projects.");
    const foreign = await other.propose("Foreign.");
    const cmd = f.command(request);
    expect((await f.send(request, { ...cmd, expectedProjectId: other.projectId })).status).toBe(409);
    expect((await f.send(request, { ...cmd, project: "personal" })).status).toBe(409);
    expect((await f.send(foreign, cmd)).status).toBe(409);
    const { task } = await f.service.createSyncedTask({ projectKey: "sample", operationId: randomUUID(),
      title: "Ordinary task", actor: { surface: "codex", interfaceId: "fixture-codex" } });
    expect((await f.send(task, cmd)).status).toBe(409);
    expect(await f.outcomes()).toEqual(none);
    expect(await other.outcomes()).toEqual(none);
  });
});
