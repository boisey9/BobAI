# Bob Personal Prototype 1.0 · Phase 1.1

December 17, 2026 · Toronto · Local implementation and qualification

**Status** — Ready for review in `codex/bob-personal-client-alignment`. The base is `boisey9/BobAI` at `d8645c93734c813ed06c569538f599ab85478f53`. This uncommitted change follows the [client alignment work](2026-12-17-bob-personal-client-alignment.md). The base SHA identifies the starting point only. The separate local review patch identifies the exact delta over that earlier work.

## Objective and authority

ChatGPT and Codex need to identify the same task and distinguish an active decision from an open proposal even when the latest context omits older records. The authenticated owner needs to approve or reject precisely what they read. BobCore owns these transitions. The project repository remains authoritative for implementation evidence.

At 21:11:50 UTC the existing Codex read returned the registered BobAI project, repository and trusted surface. The project context was partial. Events and memories were truncated. The earlier [client comparison](2026-12-17-bob-personal-client-alignment.md) remains dated read evidence. No hosted system was exercised with this candidate. There is no live approval inventory or synchronized project update in this change.

## Implemented locally

### Verify the specific item

The [existing MCP tool](../../Core/src/mcp/server.ts) accepts an optional, strict [focus selector](../../Core/src/context/focus.ts). Project and surface come from the authenticated binding. Require a matching active non-Personal workspace, expected project UUID and one explicit task selector. The task ID supports an optional expected version. A title check includes active and completed records, excludes cancelled ones and refuses ambiguous matches. The optional decision title checks active decisions separately from pending reviews. The [MCP contract](../../Core/MCP.md) describes the response and error states.

The [context service](../../Core/src/context/service.ts) retains the bounded baseline and normal operational retrieval logging. The [PostgreSQL implementation](../../Core/src/context/neon-store.ts) scopes each focused search to the owner and project before limiting to two matches. The three targeted searches share one statement. The baseline uses separate reads. The focused result cannot certify the entire history or reserve a title. Compare each returned selector, source timestamp, task ID and version. A different version requires reconciliation. An unavailable lookup leaves existence unknown. A confirmation in one interface does not grant another interface access.

### Review the version the owner saw

1. Only a pending decision-review task matching the full decision title can be revised. The service preserves ordinary tasks with colliding names and creates a fresh review after a previous resolution. It refuses duplicate pending reviews. For a maximum-size proposal and reason the task description directs the reader to Approvals for the full reason. The full wording remains in the review record.
2. The [administration route](../../Core/src/control-center/mount.ts) supplies the selected UUID only for an owner-wide Web reviewer and includes proposal versions. The [form](../../Web/components/approval-form.tsx) shows the action outcome. Its parent renders the proposal, current version, source, reason and update time. [Session binding](../../Web/lib/session.ts) covers destination, server credential, project key and UUID, task ID, version and unique operation ID. [Web](../../Web/app/api/approvals/%5BtaskId%5D/route.ts) still verifies owner session and CSRF. The [Web client](../../Web/lib/bob-core.ts) validates receipt identity, versions and outcome before confirming.
3. The [Core resolver](../../Core/src/control-center/approval-transaction.ts) verifies the Web reviewer and command, then uses the existing project transaction and operation receipt store. It verifies the selected key inside the active project lock, checks a prior receipt and locks the review task. A matching retry returns the recorded outcome. A conflicting reuse fails. Both actions require an open review at the expected version. The existing [003 trigger and receipts](../../Core/migrations/003_durable_continuity.sql) are required. No migration was added.
4. Approval inserts an active decision or references exactly matching active content. A different title casing, text, rationale or ambiguous same-title result blocks replacement. Rejection closes only the review. The task version increment, audit event with reviewed version and proposal digest, and receipt commit together with any decision insertion. A failed transaction rolls back. Owner notes stay in internal records. The shared context projection excludes private decision metadata and reduces review task metadata to its kind, including for older rows.
5. Review recovery and the HTML fallback are described in the [Web guide](../../Web/README.md). Exact retries are available while the enhanced form still holds the submitted payload. Losing the page requires fresh readback. A successful submit is distinct from independent confirmation on another client.

## Local evidence

Issuer for all rows is Codex on the local Mac on December 17, 2026. These are development checks on the local changes, without independent reviewer or owner sign-off. Node 22.22.2, Vitest 4.1.10, Next.js 16.3.2 and PostgreSQL 17.11 used existing installed binaries and dependencies. Tests used synthetic identities and data.

| Check | UTC | Result | Inspectable evidence and limit |
| --- | --- | --- | --- |
| Core and Web TypeScript, syntax of the continuity fixture | 21:29–21:34 | pass | Both type checks returned zero. The continuity preview script passed syntax checking only. |
| Web optimized build | 21:31–21:33 | pass | Next compiled, type checked and generated 9 static pages. The approval route was dynamic. Generated type references were restored to their original bytes. |
| Focus, gateway, context, task, review, Workbench and runtime regression selection | 21:33:51 | pass | 327 tests across 25 files. Includes [focused MCP and synthetic OAuth/bearer paths](../../Core/tests/focused-context.test.ts), [authorization and privacy](../../Core/tests/approval-integrity.test.ts), [Web forms and receipts](../../Core/tests/web-approval-integrity.test.mjs) and the preserved [client continuity baseline](../../Core/tests/client-continuity.test.ts). Full CI was not run. |
| Isolated PostgreSQL | 21:36 | pass | 12 [review cases](../../Core/tests/approval-integrity-postgres.test.mjs) and 1 [focused lookup case](../../Core/tests/focused-context-postgres.test.mjs). No skips. The [runner](../../Core/scripts/run-isolated-client-postgres.mjs) checked migration hashes, applied 001–003 in a new Unix-only cluster and removed it. The [test adapter](../../Core/tests/local-pg-fixture.mjs) uses psql for the transport. Neon networking, hosted auth and production data were outside the test. |
| Local browser | 21:26–21:28 | pass | Playwright CLI with an isolated Chrome session, Next development server and a synthetic loopback API. An attempted approval of version 7 received 409. Refresh on the same fragment showed version 8 and revised text. Rejection received an uncertain 503. Explicit retry sent identical data, received 200 and showed the rejection. Refresh returned an empty fixture inbox. Non-approval endpoints were deliberately unavailable. This exercised the Web flow only. |
| Hosted runtime, full cross-client acceptance, real owner and device | — | not_run | Require separate approval and per-client checks. |
| Independent review and release approval | — | blocked | No configured independent verdict or authenticated owner validation of this exact patch has been established. |

The first regression run identified two failures in the existing ordinary directory contract when the selected project ID was returned too broadly. Restricting the new field to Web reviewers fixed both. The original assertions were retained. A new PostgreSQL case checks both exposure and omission. The browser verified the same-fragment reload correction. The final database run additionally exercised two separately rendered forms through the real Web handler, Core gateway, SQL transaction and readback. The older form failed, the current form committed, an injected lost response triggered recovery with the same operation ID and the database held one decision, one resolved task, one audit outcome and one review receipt.

### Reproduction

Run from this working tree with the existing dependencies, preserved Phase 1.0 tests and no local environment files. The explicit database runner is required. Ordinary test discovery skips the two private cluster suites. Adjust only the installed PostgreSQL 17 binary path for a different Mac. Never supply a database URL.

```sh
(cd Core && env -i PATH=/usr/local/bin:/usr/bin:/bin HOME=/private/tmp TMPDIR=/private/tmp CI=1 NODE_ENV=test node node_modules/typescript/bin/tsc --noEmit)
(cd Web && env -i PATH=/usr/local/bin:/usr/bin:/bin HOME=/private/tmp TMPDIR=/private/tmp CI=1 NODE_ENV=test node node_modules/typescript/bin/tsc --noEmit --incremental false)
(cd Web && env -i PATH=/usr/local/bin:/usr/bin:/bin HOME=/private/tmp TMPDIR=/private/tmp CI=1  NEXT_TELEMETRY_DISABLED=1 BOB_CORE_BASE_URL=https://127.0.0.1:34617 node node_modules/next/dist/bin/next build --webpack)
(cd Core && env -i PATH=/usr/local/bin:/usr/bin:/bin HOME=/private/tmp TMPDIR=/private/tmp CI=1 NODE_ENV=test node node_modules/vitest/vitest.mjs run --no-cache \
  tests/mcp-identity.test.ts \
  tests/mcp.test.ts \
  tests/oauth-checkpoint.test.ts \
  tests/context-service.test.ts \
  tests/context-api.test.ts \
  tests/sync-service.test.ts \
  tests/client-continuity.test.ts \
  tests/task-read-reconciliation.test.mjs \
  tests/web-task-project.test.mjs \
  tests/approval-integrity.test.ts \
  tests/focused-context.test.ts \
  tests/connection-route.test.ts \
  tests/workbench-owner-directory.test.ts \
  tests/workbench-owner-context.test.ts \
  tests/runtime-reconciliation.test.ts \
  tests/control-center-api.test.ts \
  tests/interface-credential.test.ts \
  tests/continuity.test.ts \
  tests/credential-rate-limit.test.ts \
  tests/control-center-approval-route-order.test.ts \
  tests/workbench-owner-tasks.test.ts \
  tests/runtime-entrypoint.test.ts \
  tests/vercel-entrypoint.test.ts \
  tests/web-context-presentation.test.mjs \
  tests/web-approval-integrity.test.mjs)
(cd Core && env -i PATH=/usr/local/bin:/usr/bin:/bin HOME=/private/tmp TMPDIR=/private/tmp CI=1 NODE_ENV=test node scripts/run-isolated-client-postgres.mjs --pg-bin=/usr/local/opt/postgresql@17/bin)
node --check Core/scripts/serve-continuity-preview.mjs
git diff --check
```

## Review and rollout boundaries

- Compare the patch and verification evidence before any publication. Changed behavior invalidates affected checks and candidate approval. The owner review of a project decision cannot approve an engineering release.
- A later approved rollout must verify the existing schema, version trigger, Web owner grant and protected environment first. Use Core first and then Web. Old form submissions to the unversioned Core path receive a conflict. New Web cannot submit through an old resolver and withholds forms on incomplete inbox records. The duplicate resolver was removed. During rollback keep the guarded Core in place or suspend reviews until a compatible pair is verified. Restoring the old pair would reintroduce stale approval risk.
- There is no new supersession action, general context pagination, live approval count, grant expansion, production access change, deployment, device integration or automatic release gate. An authorized future supersession workflow must record the relationship explicitly.
- The local [deployment guide](../deployment.md) distinguishes disposable tests from hosted acceptance. Preserve the independent recovery and operational readiness gates. No changes were made to signing, workflows, infrastructure, packages, migrations or credentials.

## Pending local checkpoint

**Outcome** — Focused task and decision verification and versioned owner reviews are implemented and tested locally. The original review, implementation index and earlier proposed reconciliation remain separate.

**Unresolved** — The live context remains bounded under the current no-write rule. The three previously suggested task corrections were not submitted. No new approval or grant is inferred from this work. Live agreement between the actual ChatGPT interface and the native Codex connection still requires proof.

**Next** — Review this patch, the focused evidence contract and the mixed-version behavior. After a separately approved release, confirm the schema and actual project/surface binding in each client, compare the same task ID, version and decision and inspect the inbox through an authenticated owner session. Keep writes on hold for any incomplete, stale, mismatched or unverified evidence. Only a separately authorized exercise may create a real task, check a receipt, update by ID and version, and read it back from ChatGPT and Web. Follow the [client acceptance procedure](../bobcore-client-acceptance.md).
