import { randomUUID } from "node:crypto";
import { renderToStaticMarkup } from "../../Web/node_modules/react-dom/server.node.js";
import { NextRequest } from "../../Web/node_modules/next/server.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const owner = vi.hoisted(() => ({ session: "", cookies: new Map() }));
vi.mock("../../Web/lib/owner-auth", () => ({
  ownerAuthEnabled: () => true,
  ownerEmail: () => "owner@example.test",
  withOwnerAuth: async work => work({ api: { getSession: async () => owner.session
    ? { user: { email: "owner@example.test" }, session: { token: owner.session } } : null } }),
}));
vi.mock("../../Web/node_modules/next/headers.js", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: key => owner.cookies.get(key) }),
}));
vi.mock("../../Web/node_modules/next/navigation.js", () => ({
  useRouter: () => ({}),
  redirect: destination => { throw Error(`redirect ${destination}`); },
}));

import DashboardPage from "../../Web/app/page";
import { POST } from "../../Web/app/api/approvals/[taskId]/route";
import { proxy } from "../../Web/proxy";
import { createSessionToken, validateSessionToken } from "../../Web/lib/session";

const stamp = new Date().toISOString();
const pending = {
  id: randomUUID(), title: "Review decision: Fixture", status: "open", version: 7, priority: "high",
  decisionTitle: "Fixture", proposal: "Use synthetic data", reason: null,
  source: "codex", surface: "codex", interfaceId: "fixture", createdAt: stamp, updatedAt: stamp,
};
const decision = {
  id: randomUUID(), title: pending.decisionTitle, decision: pending.proposal, reason: pending.reason,
  source: "web", status: "active", updatedAt: stamp,
};
const confirmation = "Bob Core receipt confirmed.";
const unavailable = "This one-time result is unavailable.";
let state;

beforeEach(() => {
  owner.session = "synthetic-session";
  owner.cookies.clear();
  vi.stubEnv("BOB_AUTH_BASE_URL", "https://web.example");
  vi.stubEnv("BOB_AUTH_SECRET", "synthetic-secret-only-for-testing-000000");
  vi.stubEnv("BOB_CORE_BASE_URL", "https://core.example");
  vi.stubEnv("BOB_CORE_DEVICE_TOKEN", "synthetic-server-credential");
  vi.stubEnv("BOB_GOVERNED_WORKFLOW_ENABLED", "");
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("VERCEL_ENV", "");
  const project = {
    id: randomUUID(), projectKey: "bobai", name: "Synthetic", status: "active",
    repository: "synthetic/project", description: null, updatedAt: stamp,
  };
  state = {
    inbox: {
      projects: [project], selectedProject: project, approvals: [pending], interfaces: [], releaseEvents: [],
      legacyCredentialCount: 0, generatedAt: stamp, requestId: randomUUID(),
    },
    context: {
      project, generatedAt: stamp, partial: true, revision: "a".repeat(64),
      authority: { source: "bob-core", version: "0.2", rule: "Synthetic fixture" },
      request: { surface: "web", projectKey: "bobai" },
      sources: { tasks: { status:"available", checkedAt: stamp, truncated:true }, decisions: { status: "available", checkedAt: stamp, truncated: false } },
      tasks: [], decisions: [], recentEvents: [], memories: [],
    },
    posts: [], failure: null,
  };
  vi.stubGlobal("fetch", vi.fn(async (url, init) => {
    const path = new URL(url).pathname;
    if (init.method === "GET") {
      if (path === "/v1/control-center") return Response.json(state.inbox);
      if (path === "/v1/context") return Response.json({ context: state.context });
      return Response.json({}, { status: 503 });
    }
    expect(path).toBe(`/v1/control-center/approvals/${pending.id}/review`);
    const body = JSON.parse(init.body);
    state.posts.push(body);
    const approved = body.action === "approve";
    if (state.failure !== "before") {
      state.inbox.approvals = [];
      if (approved) state.context.decisions = [{ ...decision, projectId: project.id }];
    }
    if (["before", "after"].includes(state.failure)) return Response.json({}, { status: 503 });
    return Response.json({
      proposalDigest:body.expectedProposalDigest,repositoryHash:body.expectedRepositoryHash,
      projectId: project.id, taskId: pending.id, reviewedVersion: 7, resolvedVersion: 8,
      operationId: state.failure === "receipt" ? randomUUID() : body.operationId,
      decisionTitle: pending.decisionTitle, decisionId: approved ? decision.id : null,
      resolution: approved ? "approved" : "rejected", eventId: randomUUID(), requestId: randomUUID(),
      idempotent: false,
    });
  }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function dashboard(query) {
  return renderToStaticMarkup(await DashboardPage({ searchParams: Promise.resolve(query) }));
}

async function submit(action = "approve") {
  const html = await dashboard({ project: "bobai" });
  const form = html.match(/<form[^>]*action="\/api\/approvals\/[^"]+"[^>]*>([\s\S]*?)<\/form>/)?.[1];
  expect(form).toBeDefined();
  const body = new URLSearchParams({ action, note: "Private synthetic note" });
  for (const match of form.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]+)"\/>/g))
    body.set(match[1], match[2]);
  const request = new NextRequest(`https://web.example/api/approvals/${pending.id}`, {
    method: "POST", headers: { accept: "text/html" }, body,
  });
  const response = await POST(request, { params: Promise.resolve({ taskId: pending.id }) });
  expect(response.status).toBe(303);
  expect(response.headers.get("cache-control")).toContain("no-store");
  const url = new URL(response.headers.get("location"));
  expect(url.hash).toBe("#approvals");
  expect([...url.searchParams.keys()]).toEqual(["project", "review"]);
  const query = Object.fromEntries(url.searchParams);
  expect(query.review).not.toBe(body.get("operationId"));
  const cookie = response.cookies.get(`bob_review_${query.review}`);
  expect(cookie).toMatchObject({ maxAge: 60, httpOnly: true, sameSite: "strict", path: "/" });
  expect(cookie.value).toMatch(/^[\w-]{43}$/);
  expect(url.toString() + cookie.value).not.toMatch(/Fixture|Private|synthetic|approved|rejected|unavailable/);
  owner.cookies.set(cookie.name, cookie);
  return { query, cookie };
}

describe("one-use native review feedback", () => {
  it("ignores text, repeated parameters and copied IDs without any POST", async () => {
    const message = "Decision proposal was approved.";
    for (const fields of [
      { notice: message }, { error: message }, { notice: [message, message] },
      { project: ["bobai", "other"], review: [randomUUID(), randomUUID()] },
      { review: randomUUID() }, { review: message }, { credential: message },
      { credential: ["check", "unconfirmed"] },
    ]) {
      expect(await dashboard({ project: "bobai", ...fields })).not.toMatch(
        /Owner action completed|Bob Core receipt confirmed|Decision proposal was approved/);
    }
    for (const [credential, hint] of [
      ["check", "Check the current credential status"],
      ["unconfirmed", "Treat the credential change as unconfirmed"],
    ]) {
      const html = await dashboard({ project: "bobai", credential, notice: message, error: "private-error" });
      expect(html.split('id="interfaces"')[1].split("</section>")[0]).toContain(hint);
      expect(html).not.toMatch(/private-error|Owner action completed|Bob Core receipt confirmed|Decision proposal was approved/);
    }
    expect(state.posts).toHaveLength(0);
  });

  it.each(["approve", "reject"])("shows the %s receipt once in the inbox, even on concurrent reads", async action => {
    const { query, cookie } = await submit(action);
    const html = await Promise.all([dashboard(query), dashboard(query)]);
    const confirmed = html.filter(page => page.includes(confirmation));
    expect(confirmed).toHaveLength(1);
    const inbox = confirmed[0].split('id="approvals"')[1].split("</section>")[0];
    expect(inbox).toContain(action === "approve" ? "Decision proposal was approved." : "Decision proposal was rejected.");
    expect(inbox).toContain(action === "approve" ? "matching active decision" : "did not return this proposal");
    for (const secret of [owner.session, cookie.value, "Private synthetic note", state.posts[0].operationId,
      "synthetic-server-credential"]) expect(confirmed[0]).not.toContain(secret);
    expect(await dashboard(query)).toContain(unavailable);
    expect(state.posts).toHaveLength(1);
  });

  it.each(["missing cookie", "wrong cookie", "session", "expiry", "key", "UUID", "repository",
    "split snapshots", "Core destination", "Core credential", "extra notice"])("fails closed on %s", async change => {
    const { query, cookie } = await submit();
    const altered = { ...query };
    if (change === "missing cookie") owner.cookies.clear();
    if (change === "wrong cookie") owner.cookies.set(cookie.name, { value: "x".repeat(43) });
    if (change === "session") owner.session = "synthetic-relogin";
    if (change === "expiry") vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61_000);
    if (change === "key") altered.project = "other";
    if (change === "UUID") state.context.project.id = randomUUID();
    if (change === "repository") state.context.project.repository = "other/repository";
    if (change === "split snapshots") state.inbox.selectedProject = { ...state.context.project, id: randomUUID() };
    if (change === "Core destination") vi.stubEnv("BOB_CORE_BASE_URL", "https://other.example");
    if (change === "Core credential") vi.stubEnv("BOB_CORE_DEVICE_TOKEN", "synthetic-replacement");
    if (change === "extra notice") altered.notice = "Decision proposal was approved.";
    const result = await dashboard(altered);
    expect(result).toContain(unavailable);
    expect(result).not.toContain(confirmation);
    owner.cookies.set(cookie.name, cookie);
    expect(await dashboard(query)).not.toContain(confirmation);
    expect(state.posts).toHaveLength(1);
  });

  it("requires authentication again on the redirect", async () => {
    const { query } = await submit();
    owner.session = "";
    await expect(dashboard(query)).rejects.toThrow("redirect /login");
  });

  it.each(["before", "after", "receipt"])("does not infer success from a fresh read after %s failure", async failure => {
    state.failure = failure;
    const { query } = await submit();
    const page = await dashboard(query);
    expect(page).toContain("Confirmation unavailable.");
    expect(page).not.toContain(confirmation);
    expect(page.includes(`id="decision-${decision.id}"`)).toBe(failure !== "before");
    expect(state.posts).toHaveLength(1);
  });

  it("separates a verified receipt from a stale inbox and suppresses its duplicate action", async () => {
    const { query } = await submit();
    state.inbox.approvals = [pending];
    const page = await dashboard(query);
    expect(page).toContain(confirmation);
    expect(page).toContain("The latest inbox still lists this proposal.");
    expect(page).not.toContain("/api/approvals/");
  });

  it.each(["id", "decision", "reason", "projectId"])("does not report a matching read when the decision %s differs", async field => {
    const { query } = await submit();
    state.context.decisions[0][field] = randomUUID();
    const page = await dashboard(query);
    expect(page).toContain(confirmation);
    if (field === "projectId") {
      expect(page).toContain("The decision snapshot is unavailable");
      expect(page).not.toContain(`id="decision-${decision.id}"`);
    } else expect(page).toContain("did not show the matching active decision");
  });

  it.each([
    "fresh", "older decision", "stale", "missing", "future", "after generation", "invalid date",
    "inconsistent truncation", "inconsistent latest change", "duplicate id", "duplicate title",
    "unbound", "future update", "pending task",
  ])("separates receipt confirmation from the %s decision snapshot", async variant => {
    const { query } = await submit();
    const { context } = state;
    const row = context.decisions[0];
    const source = context.sources.decisions;
    const earlier = new Date(Date.parse(stamp) - 3_600_000).toISOString();
    const later = new Date(Date.parse(stamp) + 3_600_000).toISOString();
    if (variant === "older decision") row.updatedAt = earlier;
    if (variant === "stale") source.checkedAt = earlier;
    if (variant === "missing") delete source.checkedAt;
    if (variant === "future") source.checkedAt = later;
    if (variant === "after generation") source.checkedAt = new Date(Date.parse(stamp) + 1).toISOString();
    if (variant === "invalid date") source.checkedAt = "2026-02-30T12:00:00.000Z";
    if (variant === "inconsistent truncation") { source.truncated = true; context.partial = false; }
    if (variant === "inconsistent latest change") source.latestChangeAt = earlier;
    if (variant === "duplicate id") context.decisions.push({ ...row, status: "superseded" });
    if (variant === "duplicate title") context.decisions.push({ ...row, id: randomUUID(), title: row.title.toUpperCase() });
    if (variant === "unbound") delete row.projectId;
    if (variant === "future update") row.updatedAt = later;
    if (variant === "pending task") context.tasks = [pending];
    const page = await dashboard(query);
    expect(page).toContain(confirmation);
    expect(page).toContain("Decision proposal was approved.");
    expect(page.includes("The latest snapshot also shows the matching active decision."))
      .toBe(variant === "fresh" || variant === "older decision");
    if (["stale", "missing", "future", "duplicate id", "unbound"].includes(variant)) {
      expect(page).toContain("Active decisions cannot be verified from this source.");
      expect(page).not.toContain(`id="decision-${decision.id}"`);
    }
    expect(await dashboard(query)).not.toContain(confirmation);
    expect(state.posts).toHaveLength(1);
  });

  it.each([
    "aligned", "revised", "long reason", "contradictory", "old version", "wrong reason", "missing description",
    "unbound", "duplicate task", "duplicate proposal title", "stale source", "future source",
  ])("checks the %s context task before signing review controls", async variant => {
    const { context, inbox } = state;
    const proposal = { ...pending };
    if (variant === "revised") { proposal.surface = "chatgpt"; proposal.reason = "Edited for clarity."; }
    if (variant === "long reason") { proposal.proposal = "p".repeat(4000); proposal.reason = "r".repeat(2000); }
    inbox.approvals = [proposal];
    const text = variant === "contradictory" ? "Another proposal" : proposal.proposal;
    const reason = variant === "long reason" ? "See the full reason in Approvals."
      : variant === "wrong reason" ? "A different reason" : proposal.reason;
    const description = [
      `Decision proposed by ${proposal.surface}.`, "", text,
      ...(reason ? ["", `Reason: ${reason}`] : []), "",
      "This proposal is not authoritative until the owner approves it.",
    ].join("\n");
    const task = { ...proposal, projectId: context.project.id, metadata: { kind: "decision_review" }, description };
    context.tasks = [task];
    if (variant === "old version") task.version--;
    if (variant === "missing description") delete task.description;
    if (variant === "unbound") delete task.projectId;
    if (variant === "duplicate task") context.tasks.push({ ...task });
    if (variant === "duplicate proposal title") inbox.approvals.push({ ...proposal, id: randomUUID() });
    if (variant === "stale source") context.sources.tasks.checkedAt = new Date(Date.now() - 3_600_000).toISOString();
    if (variant === "future source") context.sources.tasks.checkedAt = new Date(Date.parse(stamp) + 1).toISOString();
    const html = await dashboard({ project: "bobai" });
    expect(html.includes('name="expectedProposalDigest"')).toBe(["aligned", "revised", "long reason"].includes(variant));
    expect(state.posts).toHaveLength(0);
  });

  it("expires only the matching browser proof without masking the cookie on this GET", async () => {
    const { query, cookie } = await submit();
    const origin = "https://web.example/";
    const headers = { cookie: `bob_control_session=synthetic; ${cookie.name}=${cookie.value}` };
    const link = origin + "?" + new URLSearchParams(query);
    const request = new NextRequest(link, { headers });
    const response = proxy(request);
    expect(response.headers.get("set-cookie")).toBe(`${cookie.name}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict`);
    expect(request.cookies.get(cookie.name)?.value).toBe(cookie.value);
    expect(response.headers.has("x-middleware-set-cookie")).toBe(false);
    for (const other of [
      new NextRequest(origin, { headers }),
      new NextRequest(origin + "?review=" + randomUUID(), { headers }),
      new NextRequest(link, { headers, method: "HEAD" }),
      new NextRequest(link, { headers, method: "POST" }),
    ]) expect(proxy(other).headers.has("set-cookie")).toBe(false);
    expect(await dashboard(query)).toContain(confirmation);
  });

  it("distinguishes two legacy owner sign-ins issued in the same second", () => {
    const time = Date.now();
    const first = createSessionToken(time);
    const second = createSessionToken(time);
    expect(first).not.toBe(second);
    expect(validateSessionToken(first, time)).toBe(true);
    expect(validateSessionToken(second, time)).toBe(true);
  });
});
