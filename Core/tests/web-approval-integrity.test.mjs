import { createHash } from "node:crypto";
import { createElement } from "../../Web/node_modules/react/index.js";
import { renderToStaticMarkup } from "../../Web/node_modules/react-dom/server.node.js";
import { NextRequest } from "../../Web/node_modules/next/server.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ session: "synthetic-session", fail: false }));
vi.mock("../../Web/lib/owner-auth", () => ({
  ownerAuthEnabled: () => true,
  ownerEmail: () => "owner@example.test",
  withOwnerAuth: async work => {
    if (auth.fail) throw Error("synthetic-private-driver-failure");
    return work({ api: { getSession: async () => auth.session
      ? { user: { email: "owner@example.test" }, session: { token: auth.session } } : null } });
  },
}));
vi.mock("../../Web/node_modules/next/headers.js", () => ({ headers: async () => new Headers() }));
vi.mock("../../Web/node_modules/next/navigation.js", () => ({ useRouter: () => ({}) }));

import { ControlCenterV2 } from "../../Web/components/control-center-v2";
import { DashboardWorkspace } from "../../Web/components/dashboard-workspace";
import { getControlCenterAdmin } from "../../Web/lib/bob-core";
import { getOwnerCsrfToken } from "../../Web/lib/session";
import { POST } from "../../Web/app/api/approvals/[taskId]/route";

const uuid = n => `11111111-1111-4111-8111-${String(n).padStart(12, "0")}`;
const stamp = new Date().toISOString();
const project = { id: "10000000-0000-0000-0000-000000000001", projectKey: "bobai", name: "Fixture",
  status: "active", repository: "example/fixture", description: null, updatedAt: stamp };
const pending = {
  id: uuid(2), version: 7, title:"Review decision: Private title",priority:"high",surface:"codex",interfaceId:"fixture-codex", status: "open", source: "codex", decisionTitle: "Private title",
  proposal: "First line\n  Indented text", reason: "Draft only", createdAt: stamp, updatedAt: stamp,
};
const receipt = ({ operationId, action, expectedProposalDigest, expectedRepositoryHash }) => ({
  proposalDigest: expectedProposalDigest, repositoryHash: expectedRepositoryHash,
  projectId: project.id, taskId: pending.id, reviewedVersion: pending.version,
  resolvedVersion: pending.version + 1, decisionTitle: pending.decisionTitle,
  decisionId: action === "approve" ? uuid(3) : null, eventId: uuid(5),
  resolution: action === "approve" ? "approved" : "rejected",
  operationId, idempotent: false, requestId: uuid(4),
});
let state;
beforeEach(() => {
  auth.fail = false;
  auth.session = "synthetic-session";
  vi.stubEnv("BOB_AUTH_BASE_URL", "https://web.example");
  vi.stubEnv("BOB_AUTH_SECRET", "synthetic-secret-only-for-testing-000000");
  vi.stubEnv("BOB_CORE_BASE_URL", "https://core.example");
  vi.stubEnv("BOB_CORE_DEVICE_TOKEN", "synthetic-server-credential");
  vi.stubEnv("VERCEL_ENV", "");
  state = {
    inbox: { selectedProject: { ...project }, projects: [project], approvals: [{ ...pending }],
      interfaces: [], releaseEvents: [], legacyCredentialCount: 0, generatedAt: stamp },
    requests: [],
    respond: body => Response.json(receipt(body)),
  };
  vi.stubGlobal("fetch", vi.fn(async (url, init) => {
    const request = new Request(url, init);
    expect(request.headers.get("authorization")).toBe("Bearer synthetic-server-credential");
    expect(request.redirect).toBe("error");
    if (request.method === "GET") {
      if(url==="https://core.example/v1/context?project=bobai&surface=web")return Response.json({context:{
        project,generatedAt:stamp,authority:{source:"bob-core",version:"0.2",rule:"Synthetic"},
        partial:true,revision:"1".repeat(64),request:{projectKey:"bobai",surface:"web"},
        decisions:[],tasks:[],memories:[],recentEvents:[],handoffs:[],sources:{tasks:{status:"available",checkedAt:stamp,truncated:true}},
      }});
      expect(url).toBe("https://core.example/v1/control-center?project=bobai");
      return Response.json(state.inbox);
    }
    const body = await request.json();
    state.requests.push({ url, body, method: request.method, type: request.headers.get("content-type") });
    return state.respond(body);
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function inbox() {
  const data = await getControlCenterAdmin(project.projectKey);
  return renderToStaticMarkup(createElement(ControlCenterV2, {
    data, csrfToken: await getOwnerCsrfToken(), selectedProject: project.projectKey,
    activity: [], coreConnected: true, activityUnavailable: false,
  }));
}

async function form(action = "approve") {
  const html = await inbox();
  const markup = html.match(/<form[^>]*action="\/api\/approvals\/[^"]+"[^>]*>([\s\S]*?)<\/form>/)?.[1];
  expect(markup).toBeDefined();
  const fields = new URLSearchParams({ action, note: "Owner note" });
  for (const field of markup.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]+)"\/>/g))
    fields.set(field[1], field[2]);
  return fields;
}

function post(body, taskId = pending.id, enhanced = true, origin = "https://web.example") {
  const request = new NextRequest(`${origin}/api/approvals/${taskId}`, {
    method: "POST", headers: { accept: enhanced ? "application/json" : "text/html" }, body,
  });
  return POST(request, { params: Promise.resolve({ taskId }) });
}

describe("version-bound owner proposal forms", () => {
  it("shows the proposal, version, source and exact actions, without the server credential", async () => {
    const html = await inbox();
    expect(html).toContain(pending.proposal);
    expect(html).toContain("Version 7");
    expect(html).toContain("Approve decision");
    expect(html).toContain("Reject");
    expect(html).not.toMatch(/synthetic-server-credential|synthetic-session/);
    const first = await form();
    expect(first.get("operationId")).not.toEqual((await form()).get("operationId"));
    expect(first.get("expectedVersion")).toBe("7");
    expect(first.get("expectedProjectId")).toBe(project.id);
    expect(first.get("binding")).toMatch(/^[\w-]{43}$/);
    expect(first.get("expectedDecisionTitleHash")).toBe(createHash("sha256").update(pending.decisionTitle).digest("base64url"));
    const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("base64url");
    expect(first.get("expectedRepositoryHash")).toBe(digest(project.repository));
    expect(first.get("expectedProposalDigest")).toBe(digest({
      decisionTitle: pending.decisionTitle, kind: "decision_review", proposal: pending.proposal, reason: pending.reason,
    }));
  });

  it("names each form after its proposal and makes Enter in the note a line break", async () => {
    state.inbox.approvals.push({ ...pending, id: uuid(6), decisionTitle: "Another proposal" });
    const html = await inbox();
    for (const approval of state.inbox.approvals) {
      const id = `approval-title-${approval.id}`;
      expect(html).toContain(`<h3 id="${id}">${approval.decisionTitle}</h3>`);
      expect(html).toContain(`aria-labelledby="${id}"`);
    }
    expect(html.match(/<textarea[^>]+name="note"[^>]*>/g)).toHaveLength(2);
    expect(html).not.toMatch(/<input[^>]+name="note"/);
  });

  it("keeps Enter in the owner note multiline and requires an explicit action", async () => {
    const html = await inbox();
    expect(html).toMatch(/<label>Optional owner note<textarea[^>]*name="note"[^>]*maxLength="500"/i);
    expect(html).not.toMatch(/<input[^>]*name="note"/);
    const input = await form();
    input.delete("action");
    expect((await post(input, pending.id, false)).status).toBe(400);
    expect(state.requests).toHaveLength(0);
  });

  it("preserves the same 500-character multiline note in native and enhanced submissions", async () => {
    const input = await form("reject");
    const note = "x".repeat(498) + "\ny";
    input.set("note", note.replace("\n", "\r\n"));
    expect((await post(input, pending.id, false)).status).toBe(303);
    expect(state.requests[0].body.note).toBe(note);
    input.set("note", note);
    expect((await post(input)).status).toBe(200);
    expect(state.requests[1]).toEqual(state.requests[0]);
  });

  it.each(["approve", "reject"])("submits %s over the versioned route and supports exact retry", async action => {
    const input = await form(action);
    const operationId = input.get("operationId");
    const response = await post(input);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ operationId, resolution: action === "approve" ? "approved" : "rejected" });
    expect(state.requests).toEqual([{
      url: `https://core.example/v1/control-center/approvals/${pending.id}/review`, method: "POST",
      type: "application/json", body: { operationId, project: project.projectKey, action,
        expectedProposalDigest:input.get("expectedProposalDigest"), expectedRepositoryHash:input.get("expectedRepositoryHash"),
        expectedVersion: 7, expectedProjectId: project.id, note: "Owner note" },
    }]);
    state.respond = body => Response.json({ ...receipt(body), idempotent: true });
    expect((await post(input)).status).toBe(200);
    expect(state.requests[1]).toEqual(state.requests[0]);
  });

  it.each(["version", "project", "archived", "resolved", "title"])("withholds the form for missing or invalid %s", async field => {
    if (field === "version") delete state.inbox.approvals[0].version;
    if (field === "project") delete state.inbox.selectedProject.id;
    if (field === "archived") state.inbox.selectedProject.status = "archived";
    if (field === "resolved") state.inbox.approvals[0].status = "done";
    if (field === "title") state.inbox.approvals[0].decisionTitle = "a".repeat(301);
    state.inbox.approvals[0].review = { operationId: uuid(4), binding: "fake" };
    const html = await inbox();
    expect(html).toContain("Review unavailable");
    expect(html).not.toContain("/api/approvals/");
  });

  it("rejects an older form even if its CSRF token remains valid", async () => {
    const legacy = new URLSearchParams({ project: "bobai", csrfToken: await getOwnerCsrfToken(), action: "reject" });
    expect((await post(legacy)).status).toBe(400);
    expect(state.requests).toHaveLength(0);
  });

  it.each([
    ["expectedRepositoryHash", "r".repeat(43)], ["expectedProposalDigest", "p".repeat(43)], ["expectedProjectId", uuid(6)], ["expectedVersion", "8"], ["operationId", uuid(9)],
    ["project", "personal"], ["binding", "x".repeat(43)], ["expectedDecisionTitleHash", "z".repeat(43)],
  ])("refuses a forged %s before contacting Core", async (field, value) => {
    const fields = await form();
    fields.set(field, value);
    expect((await post(fields)).status).toBe(409);
    expect(state.requests).toHaveLength(0);
  });

  it("binds task, session and destination, including when CSRF uses a fresh session", async () => {
    const fields = await form();
    expect((await post(fields, uuid(9))).status).toBe(409);
    vi.stubEnv("BOB_CORE_BASE_URL", "https://other.example");
    expect((await post(fields)).status).toBe(409);
    vi.stubEnv("BOB_CORE_BASE_URL", "https://core.example");
    auth.session = "second-session";
    expect((await post(fields)).status).toBe(403);
    fields.set("csrfToken", await getOwnerCsrfToken());
    expect((await post(fields)).status).toBe(409);
    auth.session = "";
    expect((await post(fields)).status).toBe(401);
    expect((await post(fields, pending.id, false)).headers.get("location")).toBe("https://web.example/login");
    const expired = await post(fields, pending.id, false, "http://localhost:3430");
    expect(expired.headers.get("location")).toBe("https://web.example/login");
    auth.fail = true;
    const failure = await post(fields);
    expect(failure.status).toBe(503);
    expect(await failure.text()).not.toContain("synthetic-private");
    expect(state.requests).toHaveLength(0);
  });

  it("rejects duplicate, foreign, malformed, oversized and missing input", async () => {
    const fields = await form();
    for (const append of [["action", "reject"], ["expectedVersion", "7"], ["owner", "other"],
      ["expectedDecisionTitleHash", fields.get("expectedDecisionTitleHash")]]) {
      const duplicate = new URLSearchParams(fields);
      duplicate.append(...append);
      expect((await post(duplicate)).status).toBe(400);
    }
    for (const [name, value] of [["action", "yes"], ["expectedVersion", ""], ["expectedVersion", "7.0"],
      ["expectedVersion", "2147483648"], ["note", "a".repeat(501)], ["note", "a".repeat(9000)],
      ["expectedDecisionTitleHash", ""], ["expectedDecisionTitleHash", "bad"]]) {
      const malformed = new URLSearchParams(fields);
      malformed.set(name, value);
      expect((await post(malformed)).status).toBe(400);
    }
    fields.delete("csrfToken");
    expect((await post(fields)).status).toBe(403);
    expect(state.requests).toHaveLength(0);
  });

  it.each([
    ["approval_version_conflict", "changed or was resolved"],
    ["project_binding_changed", "workspace or session"],
    ["decision_title_conflict", "active decision"],
    ["operation_conflict", "already used"],
  ])("shows actionable %s without automatic resubmission", async (code, expected) => {
    state.respond = () => Response.json({ error: { code, message: "synthetic-private-diagnostics" } }, { status: 409 });
    const response = await post(await form("reject"));
    expect(response.status).toBe(409);
    const error = await response.text();
    expect(error).toContain(expected);
    expect(error).not.toContain("synthetic-private");
    expect(state.requests).toHaveLength(1);
  });

  it("redirects HTML with a safe notice and no proposal data or upstream diagnostics", async () => {
    const fields = await form();
    const redirect = await post(fields, pending.id, false);
    expect(redirect.status).toBe(303);
    const url = new URL(redirect.headers.get("location"));
    expect(url.hash).toBe("#approvals");
    const proxied = await post(await form(), pending.id, false, "http://localhost:3430");
    expect(new URL(proxied.headers.get("location")).origin).toBe("https://web.example");
    expect([...url.searchParams.keys()]).toEqual(["project","review"]);
    expect(url.searchParams.get("review")).toMatch(/^[0-9a-f-]{36}$/);
    expect(url.searchParams.get("review")).not.toBe(fields.get("operationId"));
    expect(redirect.headers.get("set-cookie")).toContain("HttpOnly");
    expect(redirect.headers.get("set-cookie")).toContain("Max-Age=60");
    expect(url.toString()).not.toMatch(/Private|Owner|synthetic/);
    state.respond = () => Response.json({ error: { message: "synthetic-private" } }, { status: 503 });
    const failure = await post(await form(), pending.id, false);
    const failureURL = new URL(failure.headers.get("location"));
    expect(failureURL.origin).toBe("https://web.example");
    expect([...failureURL.searchParams.keys()]).toEqual(["project","review"]);
    expect(failureURL.searchParams.get("review")).toMatch(/^[0-9a-f-]{36}$/);
    expect(failureURL.searchParams.get("review")).not.toEqual(url.searchParams.get("review"));
    expect(failure.headers.get("set-cookie")).toContain("HttpOnly");
    expect(failureURL.toString()).not.toMatch(/synthetic-private|Private|Owner|expectedDecisionTitleHash/);
    const html = renderToStaticMarkup(createElement(DashboardWorkspace, {
      data: { status: null, context: null, activity: [], controlCenter: null, errors: [] },
      selectedProject: project.projectKey, csrfToken: await getOwnerCsrfToken(),
      reviewFeedback: {kind:"unconfirmed",message:"Confirmation unavailable. Check your project decisions before taking another action.",readback:null},
    }));
    expect(html).toContain("Check the status of this owner action.");
    expect(html).toContain("Confirmation unavailable");
    expect(html).not.toMatch(/could not be completed|Owner action completed|synthetic-private|Private title|Owner note/);
  });

  it("requires explicit null decisionId on a rejection receipt", async () => {
    state.respond = body => Response.json({ ...receipt(body), decisionId: undefined });
    const result = await post(await form("reject"));
    expect(result.status).toBe(503);
    expect(await result.text()).toContain("Confirmation unavailable");
  });

  it.each(["approve", "reject"])("treats a different receipt title as unconfirmed for %s", async action => {
    state.respond = body => Response.json({ ...receipt(body), decisionTitle: "private title" });
    const input = await form(action);
    const response = await post(input);
    expect(response.status).toBe(503);
    const message = await response.text();
    expect(message).toContain("Confirmation unavailable");
    expect(message).not.toMatch(/private title|Owner note|operationId/i);
    const native = await post(input, pending.id, false);
    expect(native.status).toBe(303);
    const url = new URL(native.headers.get("location"));
    expect(url.searchParams.has("error")).toBe(false);
    expect(url.searchParams.get("review")).toMatch(/^[0-9a-f-]{36}$/);
    expect(native.headers.get("set-cookie")).toContain("HttpOnly");
    expect(url.searchParams.has("notice")).toBe(false);
    expect(url.toString()).not.toMatch(/private|owner|operationId/i);
  });

  it.each([
    ["proposalDigest",null], ["repositoryHash","different"], ["operationId", uuid(9)], ["projectId", uuid(1)], ["taskId", uuid(8)], ["reviewedVersion", 8],
    ["resolution", "rejected"], ["idempotent", null], ["decisionId", null], ["resolvedVersion", 3],
    ["eventId", null], ["requestId", ""], ["decisionTitle", null], ["decisionTitle", " "],
  ])("never confirms an unverified receipt field %s", async (field, value) => {
    state.respond = body => Response.json({ ...receipt(body), [field]: value });
    const response = await post(await form());
    expect(response.status).toBe(503);
    expect(await response.text()).toContain("Confirmation unavailable");
    expect(state.requests).toHaveLength(1);
  });
});
