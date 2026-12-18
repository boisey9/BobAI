import { expect, test, type Locator, type Page } from "@playwright/test";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { once } from "node:events";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import { resolve } from "node:path";

// Run from a clean, built Web directory. Playwright creates its own temporary
// Chrome profile and a new, unsigned-in browser context for every scenario.
test.use({
  javaScriptEnabled: false,
  actionTimeout: 15_000,
  navigationTimeout: 30_000,
  serviceWorkers: "block",
  launchOptions: {
    executablePath: process.env.BOB_E2E_CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    args: ["--no-proxy-server", "--disable-background-networking", "--disable-component-update",
      "--host-resolver-rules=MAP localhost 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"],
  },
});

type Outcome = "confirmed" | "unavailable" | "receipt lost" | "wrong receipt" | "project replaced";
const project = {
  id: randomUUID(), projectKey: "bobai", name: "Synthetic workspace", status: "active",
  description: null, repository: "example/workspace", updatedAt: new Date().toISOString(),
};
const other = { ...project, projectKey: "other", name: "Other workspace", id: randomUUID(), repository: "example/other" };
const pending = {
  id: randomUUID(), version: 7, status: "open", source: "codex",
  title: "Review decision: Synthetic proposal", priority: "high", surface: "codex", interfaceId: "fixture",
  decisionTitle: "Synthetic proposal", proposal: "Keep this example local.", reason: "Fixture only",
  createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
};
const decisionId = randomUUID();
const secret = () => randomBytes(32).toString("hex");
const incomplete = [
  "uuid", "repository", "directory", "archived", "missing project id", "missing repository",
  "wrong authority", "wrong surface", "wrong context key", "missing revision", "missing context",
  "missing generation time", "missing update", "invalid update", "missing creation", "reversed timestamps",
  "missing source", "missing surface", "missing provenance", "missing reason", "blank reason",
  "missing version", "task conflict", "complete omission", "metadata mismatch", "foreign task", "old snapshot", "future snapshot", "alias",
] as const;
type Scenario = typeof incomplete[number] | "aligned" | "null reason" | "long title";

function localCore(certPath: string, outcome: Outcome) {
  // Only the public certificate goes on disk. Node verifies the IP and TLS
  // certificate using the child process's own trust configuration.
  const key = spawnSync("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
    "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1",
    "-keyout", "-", "-out", certPath,
  ], { env: { NODE_ENV: "test", PATH: "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin" } });
  if (key.status !== 0) throw Error("Could not generate a local TLS certificate with OpenSSL.");

  const token = secret();
  const reviews: unknown[] = [];
  const reads = { inbox: 0, context: 0 };
  const unexpected: string[] = [];
  const fixture: { scenario: Scenario } = { scenario: "aligned" };
  let resolution: "approved" | "rejected" | undefined;
  const server = createServer({ key: key.stdout, cert: readFileSync(certPath) }, async (req, res) => {
    function send(status: number, body: object) {
      res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify(body));
    }
    if (req.headers.authorization !== `Bearer ${token}`) return send(403, {});
    const generatedAt = new Date().toISOString();
    const scenario = fixture.scenario;
    const current = outcome === "project replaced" && resolution ? { ...project, id: other.id } : project;
    const selected = req.url?.includes("?project=other") ? other : current;
    const { id, ...directory } = selected;
    if (req.method === "GET" && req.url === `/v1/control-center?project=${selected.projectKey}`) {
      reads.inbox++;
      return send(200, {
        generatedAt: scenario === "missing generation time" ? undefined : scenario === "old snapshot" ? new Date(Date.now()-3600000).toISOString() : scenario === "future snapshot" ? new Date(Date.now()+3600000).toISOString() : generatedAt, requestId: randomUUID(),
        projects: [{ ...directory, repository: scenario === "directory" ? other.repository : selected.repository }],
        selectedProject: {
          ...selected,
          id: scenario === "missing project id" ? undefined : id,
          status: scenario === "archived" ? "archived" : selected.status,
          repository: scenario === "missing repository" ? undefined : selected.repository,
        },
        approvals: resolution || selected === other ? [] : [{
          ...pending,
          ...(scenario === "foreign task" ? {projectId: other.id} : {}),
          ...(scenario === "alias" ? {id: "ABCDEABB-1111-4111-8111-111111111111"} : {}),
          ...(scenario === "long title" ? {decisionTitle:"x".repeat(162)+" next", title:"Review decision: "+"x".repeat(162)+" "} : {}),
          version: scenario === "missing version" ? undefined : pending.version,
          source: scenario === "missing source" || scenario === "missing provenance" ? undefined : pending.source,
          surface: scenario === "missing surface" || scenario === "missing provenance" ? undefined : pending.surface,
          reason: scenario === "missing reason" ? undefined : scenario === "blank reason" ? "  "
            : scenario === "null reason" ? null : pending.reason,
          createdAt: scenario === "missing creation" ? undefined : scenario === "reversed timestamps"
            ? new Date(Date.parse(pending.updatedAt) + 1).toISOString() : pending.createdAt,
          updatedAt: scenario === "missing update" ? undefined : scenario === "invalid update"
            ? "2025-02-30T12:00:00.000Z" : pending.updatedAt,
          // An upstream field can never confer the Web session's authority.
          review: { operationId: randomUUID(), binding: "forged" },
        }],
        interfaces: [], releaseEvents: [], legacyCredentialCount: 0,
      });
    }
    if (req.method === "GET" && req.url === `/v1/context?project=${selected.projectKey}&surface=web`) {
      reads.context++;
      if (scenario === "missing context") return send(503, {});
      return send(200, { context: {
        project: {
          ...selected, id: scenario === "uuid" ? other.id : id,
          repository: scenario === "repository" ? other.repository : selected.repository,
        },
        generatedAt, authority: { source: scenario === "wrong authority" ? "other" : "bob-core",
          version: "0.2", rule: "Synthetic" },
        revision: scenario === "missing revision" ? undefined : "1".repeat(64), partial: true,
        request: { projectKey: scenario === "wrong context key" ? other.projectKey : selected.projectKey,
          surface: scenario === "wrong surface" ? "codex" : "web", task: null },
        sources: Object.fromEntries(["decisions", "tasks", "events", "memories", "handoffs"].map(name =>
          [name, { status: "available", checkedAt: generatedAt, latestChangeAt: null, truncated: name === "events" || (name === "tasks" && scenario !== "complete omission") }])),
        decisions: resolution === "approved" && selected === project ? [{
          id: decisionId, projectId: id, title: pending.decisionTitle, decision: pending.proposal, reason: pending.reason,
          status: "active", source: "web", updatedAt: generatedAt,
        }] : [],
        tasks: scenario === "metadata mismatch" ? [{...pending,projectId:id,metadata:{kind:"task"}}] : scenario === "task conflict" ? [{ ...pending, projectId: id, version: pending.version + 1,
          dueAt: null, description: null, metadata: { kind: "decision_review" } }] : [],
        memories: [], recentEvents: [], handoffs: [],
      } });
    }
    if (req.method === "POST" && req.url === `/v1/control-center/approvals/${pending.id}/review`) {
      let body = "";
      for await (const chunk of req) body += chunk;
      const review = JSON.parse(body);
      reviews.push(review);
      if (outcome === "unavailable") return send(503, {});
      resolution = review.action === "approve" ? "approved" : "rejected";
      if (outcome === "receipt lost") return send(503, {});
      return send(200, {
        projectId: outcome === "wrong receipt" ? other.id : project.id, taskId: pending.id, reviewedVersion: pending.version,
        resolvedVersion: pending.version + 1, operationId: review.operationId, resolution,
        proposalDigest: review.expectedProposalDigest, repositoryHash: review.expectedRepositoryHash,
        decisionTitle: pending.decisionTitle, decisionId: resolution === "approved" ? decisionId : null,
        eventId: randomUUID(), requestId: randomUUID(), idempotent: false,
      });
    }
    // The unrelated health and activity sources are deliberately unavailable.
    if (req.method !== "GET" || !["/v1/status", `/v1/activity?project=${selected.projectKey}&limit=80`].includes(req.url ?? "")) {
      unexpected.push(req.method ?? "unknown");
    }
    send(503, {});
  });
  return { server, reviews, reads, token, unexpected, fixture };
}

async function withLocalWeb(certPath: string, outcome: Outcome, run: (
  origin: string, password: string, core: ReturnType<typeof localCore>,
) => Promise<void>) {
  if (!existsSync(".next/BUILD_ID")) throw Error("Build Web before running the native approval test.");
  if ([".env", ".env.local", ".env.production", ".env.production.local"].some(existsSync)) {
    throw Error("Use a clean Web copy without environment files.");
  }
  if ((await lookup("localhost", { all: true })).some(({ address }) => !["127.0.0.1", "::1"].includes(address))) {
    throw Error("localhost must resolve exclusively to loopback.");
  }
  const core = localCore(certPath, outcome);
  try {
    core.server.listen(0, "127.0.0.1");
    await once(core.server, "listening");
    const address = core.server.address();
    if (!address || typeof address === "string") throw Error("Missing loopback TLS port.");
    const password = secret();
    const web = spawn(process.execPath, [
      "--dns-result-order=ipv4first", resolve("node_modules/next/dist/bin/next"),
      "start", "--hostname", "localhost", "--port", "0",
    ], {
      stdio: ["ignore", "pipe", "inherit"],
      env: {
        NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1", NO_COLOR: "1",
        NODE_EXTRA_CA_CERTS: certPath, BOB_CORE_BASE_URL: `https://127.0.0.1:${address.port}`,
        BOB_CORE_DEVICE_TOKEN: core.token, BOB_CONTROL_CENTER_OWNER_PASSWORD: password,
        BOB_CONTROL_CENTER_SESSION_SECRET: secret(), BOB_CONTROL_CENTER_DEFAULT_PROJECT: project.projectKey,
      },
    });
    const closed = new Promise<void>(done => web.once("close", () => done()));
    try {
      // Port zero lets Next bind its own unique listener without probing other local services.
      const origin = await new Promise<string>((ready, fail) => {
        const timer = setTimeout(() => fail(Error("Next did not announce a localhost port.")), 30_000);
        let output = "";
        web.stdout.on("data", chunk => {
          output += chunk;
          const url = output.match(/http:\/\/localhost:\d+(?=\s)/)?.[0];
          if (url) { clearTimeout(timer); ready(url); }
        });
        web.once("error", fail);
        web.once("close", () => { clearTimeout(timer); fail(Error("Next stopped before startup.")); });
      });
      await run(origin, password, core);
    } finally {
      web.kill("SIGTERM");
      const timer = setTimeout(() => web.kill("SIGKILL"), 5_000);
      await closed;
      clearTimeout(timer);
    }
  } finally {
    core.server.closeAllConnections();
    core.server.close();
    rmSync(certPath, { force: true });
  }
}

// Without JavaScript, wait for the dashboard's smooth scroll before starting
// the response timer or moving focus to a control outside the viewport.
async function reveal(target: Locator) {
  await target.scrollIntoViewIfNeeded();
  await expect(target).toBeInViewport({ ratio: 0.95 });
}

async function submit(page: Page, button: string, endpoint: string) {
  const target = page.getByRole("button", { name: button, exact: true });
  await reveal(target);
  const [response] = await Promise.all([
    page.waitForResponse(r => r.url() === endpoint && r.request().method() === "POST"),
    target.click(),
  ]);
  expect(response.request().isNavigationRequest()).toBe(true);
  expect(response.status()).toBe(303);
}

async function signIn(page: Page, origin: string, password: string) {
  await page.goto(origin + "/login");
  await page.getByLabel("Control Center password").fill(password);
  await submit(page, "Open Control Center", origin + "/api/session");
  await expect(page).toHaveURL(origin + "/");
}

async function noConfirmation(page: Page) {
  await expect(page.getByText(/Owner action completed\.|Bob Core receipt confirmed\.|Decision proposal was (approved|rejected)\./)).toHaveCount(0);
}

test("owner review needs aligned project snapshots and complete proposal evidence", async ({ page }, info) => {
  await withLocalWeb(info.outputPath("fixture-public.pem"), "confirmed", async (origin, password, core) => {
    const posts: string[] = [];
    let blocked = 0;
    await page.context().route("**/*", route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin || (request.method() !== "GET" &&
          !(request.method() === "POST" && url.pathname === "/api/session"))) {
        blocked++;
        return route.abort();
      }
      if (request.method() === "POST") posts.push(url.pathname);
      return route.continue();
    });
    await signIn(page, origin, password);
    const inbox = page.locator("#approvals");
    const approve = inbox.getByRole("button", { name: "Approve decision", exact: true });
    const reject = inbox.getByRole("button", { name: "Reject", exact: true });
    await expect(approve).toBeEnabled();
    await expect(reject).toBeEnabled();
    await expect(inbox.locator('input[name="expectedProjectId"]')).toHaveValue(project.id);
    await expect(inbox.locator('input[name="binding"]')).toHaveValue(/^[\w-]{43}$/);
    await expect(page.getByText(/Partial context: some sources/)).toBeVisible();

    for (const injected of ["notice", "error", "review"]) {
      const params = new URLSearchParams({ project: project.projectKey, [injected]: "Decision proposal was approved." });
      await page.goto(`${origin}/?${params}#approvals`);
      await noConfirmation(page);
      await expect(approve).toBeEnabled();
    }

    for (const scenario of incomplete) {
      await test.step(scenario, async () => {
        core.fixture.scenario = scenario;
        // A new request for the same project must not reuse any prior signature.
        await page.goto(origin + "/?project=bobai");
        await expect(inbox.getByText(pending.decisionTitle, { exact: true })).toBeVisible();
        await expect(inbox.getByRole("alert").filter({ hasText: "Review unavailable." })).toBeVisible();
        await expect(inbox.locator('form, input[name="binding"]')).toHaveCount(0);
        await expect(approve).toHaveCount(0);
        await expect(reject).toHaveCount(0);
        await noConfirmation(page);
      });
    }
    core.fixture.scenario = "long title";
    await page.reload();
    await expect(approve).toBeEnabled();
    await expect(reject).toBeEnabled();
    core.fixture.scenario = "null reason";
    await page.reload();
    await expect(inbox.getByText("No reason provided.")).toBeVisible();
    await expect(approve).toBeEnabled();
    await expect(reject).toBeEnabled();
    expect(posts).toEqual(["/api/session"]);
    expect(core.reviews).toHaveLength(0);
    expect(core.unexpected).toEqual([]);
    expect(blocked).toBe(0);
  });
});

for (const [action, outcome] of [
  ["approve", "confirmed"], ["reject", "confirmed"], ["reject", "unavailable"], ["approve", "receipt lost"],
  ["approve", "wrong receipt"], ["approve", "project replaced"],
] as const) {
  test(`native approval without JavaScript: ${action}, ${outcome}`, async ({ page }, info) => {
    await withLocalWeb(info.outputPath("fixture-public.pem"), outcome, async (origin, password, core) => {
      const posts: string[] = [];
      let blocked = 0;
      await page.context().route("**/*", route => {
        const request = route.request();
        if (new URL(request.url()).origin !== origin) { blocked++; return route.abort(); }
        if (request.method() === "POST") posts.push(new URL(request.url()).pathname);
        return route.continue();
      });
      await signIn(page, origin, password);
      const inbox = page.locator("#approvals");
      const decisions = page.locator("#decisions");
      await expect(inbox.getByText(pending.decisionTitle)).toBeVisible();
      await expect(decisions.getByText("No active decisions returned in this snapshot.")).toBeVisible();
      expect((await page.content()).includes(core.token)).toBe(false);

      const operationId = await inbox.locator('input[name="operationId"]').inputValue();
      const note = inbox.getByLabel("Optional owner note");
      await reveal(note);
      await note.fill("First");
      await note.press("Enter");
      await note.pressSequentially("Second");
      await expect(note).toHaveValue("First\nSecond");
      expect(posts).toEqual(["/api/session"]);
      expect(core.reviews).toHaveLength(0);

      const before = { ...core.reads };
      const endpoint = `/api/approvals/${pending.id}`;
      await submit(page, action === "approve" ? "Approve decision" : "Reject", origin + endpoint);
      const confirmed = outcome === "confirmed";
      const message = confirmed
        ? `Decision proposal was ${action === "approve" ? "approved" : "rejected"}.`
        : outcome === "project replaced"
        ? "This one-time result is unavailable. Verify the selected project and check decisions and the inbox before reviewing again."
        : "Confirmation unavailable. Check your project decisions before taking another action.";
      await expect(page).toHaveURL(url => url.origin === origin && url.pathname === "/" && url.hash === "#approvals"
        && url.searchParams.get("project") === project.projectKey
        && /^[a-f0-9-]{36}$/.test(url.searchParams.get("review") ?? ""));
      const redirect = new URL(page.url());
      expect([...redirect.searchParams.keys()]).toEqual(["project", "review"]);
      const feedback = inbox.getByRole(confirmed ? "status" : "alert").filter({ hasText: message });
      await expect(feedback).toBeVisible();
      await expect(feedback.getByText(message, { exact: true })).toBeInViewport({ ratio: 0.95 });
      const resultCookieName = `bob_review_${redirect.searchParams.get("review")}`;
      expect((await page.context().cookies(origin)).some(cookie => cookie.name === resultCookieName)).toBe(false);
      if (confirmed) {
        await expect(feedback).toContainText(action === "approve"
          ? "The latest snapshot also shows the matching active decision."
          : "The latest inbox snapshot did not return this proposal.");
      } else await noConfirmation(page);
      expect(core.reads.inbox).toBeGreaterThan(before.inbox);
      expect(core.reads.context).toBeGreaterThan(before.context);

      // An unconfirmed response can precede or follow a commit. Read both sources
      // independently, then refresh through the visible link without resubmitting.
      const redirected = { ...core.reads };
      await expect(inbox.getByRole("heading", { name: "Decision proposals" })).toBeInViewport();
      const refresh = page.locator("header").getByRole("link", { name: /Refresh workspace/ });
      await refresh.focus();
      await expect(refresh).toBeFocused();
      await expect(refresh).toBeInViewport({ ratio: 0.95 });
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(origin + "/?project=bobai");
      expect(core.reads.inbox).toBeGreaterThan(redirected.inbox);
      expect(core.reads.context).toBeGreaterThan(redirected.context);
      const committed = outcome !== "unavailable";
      await expect(inbox.getByText(committed ? "No proposals returned." : pending.decisionTitle)).toBeVisible();
      const approved = committed && action === "approve" && outcome !== "project replaced";
      await expect(decisions.getByText(approved ? pending.decisionTitle : "No active decisions returned in this snapshot.")).toBeVisible();
      await noConfirmation(page);
      await page.goto(redirect.href);
      await noConfirmation(page);
      await expect(inbox.getByText(/This one-time result is unavailable/)).toBeVisible();
      await page.reload();
      await noConfirmation(page);
      redirect.searchParams.set("project", other.projectKey);
      await page.goto(redirect.href);
      await expect(page.locator("#project-picker")).toHaveValue(other.projectKey);
      await noConfirmation(page);
      if (confirmed && action === "approve") {
        // A subsequent sign-in must not bring back the consumed result.
        await page.context().clearCookies({ name: "bob_control_session" });
        redirect.searchParams.set("project", project.projectKey);
        await page.goto(redirect.href);
        // The browser carries the original fragment across the login redirect.
        await expect(page).toHaveURL(origin + "/login#approvals");
        await expect(page.locator("#approvals")).toHaveCount(0);
        await noConfirmation(page);
        await signIn(page, origin, password);
        await page.goto(redirect.href);
        await noConfirmation(page);
      }
      expect(posts).toEqual(["/api/session", endpoint, ...(confirmed && action === "approve" ? ["/api/session"] : [])]);
      expect(core.reviews).toEqual([{
        project: project.projectKey, expectedProjectId: project.id, expectedVersion: pending.version,
        expectedProposalDigest:expect.stringMatching(/^[a-zA-Z0-9_-]{43}$/),
        expectedRepositoryHash:expect.stringMatching(/^[a-zA-Z0-9_-]{43}$/),
        operationId, action, note: "First\nSecond",
      }]);
      expect(core.unexpected).toEqual([]);
      expect(blocked).toBe(0);
    });
  });
}
