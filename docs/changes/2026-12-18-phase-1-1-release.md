# Bob Personal Phase 1.1 release checks and live continuity

December 18, 2026, Toronto. Based on [PR 55](https://github.com/boisey9/BobAI/pull/55) at `d8645c93734c813ed06c569538f599ab85478f53`. The [client comparison](2026-12-17-bob-personal-client-alignment.md) and [original candidate](2026-12-17-bob-personal-phase-1-1.md) describe earlier tests. The current change keeps Git-driven deployment disabled for main and this release branch on both services.

## What is verified on the existing live release

Vercel CLI inspection matched both canonical Production aliases to the November 22 release. Core and Control Center returned healthy responses. The current Codex connection did not advertise the new focused read option.

The existing project-scoped Codex connection and installed ChatGPT OAuth connection returned the registered BobAI project, their respective authenticated surfaces and the same initial revision. All five sources were available. Tasks and decisions were complete within the response. Events and memories were truncated. Their absence cannot establish that an older event or memory does not exist.

At 21:17 UTC the ChatGPT connection created a distinct Phase 1.1 release task. Codex read it at version 1 and updated it by stable ID and expected version. The same payload and operation ID for each action returned the stored result on retry. The bounded activity view showed one create and one update. Both connections returned identical revisions and task IDs, versions and statuses after each action. The signed-in owner Workbench independently showed the task in progress at version 2.

The owner access, dependable synchronization, live acceptance and ChatGPT connection records were reconciled with separate version checks and operation IDs. The first three remain in progress. The connection task was marked done and the owner Workbench showed it at version 2 on the second page. The active task list omits completed tasks. Private receipts remain outside source control.

This exercised the installed ChatGPT grant from Codex and the repository Codex MCP endpoint. It did not exercise a fresh ChatGPT conversation, device pairing, Copilot, token renewal or revocation. It does not automatically transfer conversation transcripts between clients.

## Changes after independent review

- Require an explicit matching client surface even when its name is `other`. Omit the description on focused reads of completed and cancelled tasks. Keep the global snapshot limits independent of each focused result.
- Match canonical Unicode title spelling across the two stores, including accents and edge whitespace. Reject ambiguous titles. Preserve original display spelling and valid Unicode when truncating the review label.
- Bind owner reviews to the displayed title digest as well as the selected project, exact version, owner session, destination and operation. Reject unconfirmed receipts including a missing decision ID field on rejection. Keep the project lock, version check, event and receipt in the same transaction.
- Use a labeled multiline note so pressing Enter cannot implicitly reject a proposal. Restore focus to the outcome when appropriate. Keep the fallback notice neutral after a lost response.
- Accept up to 6,000 characters in read-only review descriptions. Ordinary editable tasks retain the 2,000 limit. A maximum-size review no longer prevents listing or saving other tasks.

## Local verification

| Check | Evidence |
| --- | --- |
| Core `npm run check` | Type check, 2,657 tests passed, 138 gated skips, eight lifecycle checks and three import dry runs. |
| Isolated database | The [runner](../../Core/scripts/run-isolated-client-postgres.mjs) created and removed its own PostgreSQL 17 cluster over Unix sockets, with synthetic data. All 13 review and two focused lookup cases passed. These suites are skipped by ordinary discovery. |
| Web | Type check and optimized build passed. The targeted Web task and approval suites passed all 65 cases. |
| Browser | Loopback Next server, synthetic login and simulated Core in Chrome. Keyboard editing submitted nothing. Approval succeeded. An uncertain rejection retried with the identical payload. A changed proposal refreshed to a new version. A wrong-title response stayed unconfirmed. |
| HTML fallback | A rendered form with React bundles withheld completed both actions and handled lost confirmation with a neutral redirect. Cold start with JavaScript disabled remained on the pre-existing streaming loading screen. |

## Remaining release checks

The read-only Production inspection under the restricted application role confirmed the active registered project, PostgreSQL 18, UTF-8 Unicode comparison, enabled version trigger, decision row lock capability, receipt and decision inserts. One enabled owner Web registration had the required review scopes. No grant or migration was applied.

1. Obtain a fresh encrypted snapshot and independently verify a restore from the approved offline copy. Follow the [recovery runbook](../recovery.md). Do not substitute an old backup or equate a successful USB checksum with a restore.
2. Verify source review and CI at the release commit. Recheck the active deployments, actual runtime configuration, Web reviewer identity and recovery window. Preserve the current provider, auth and owner Workbench settings.
3. Release Core first. Old approval forms must request refresh. Then release Web and verify the owner inbox, binding, exact task and decision reads and task continuity from both authenticated clients. Refresh client tool schemas if necessary. Reverting Web should leave the guarded Core resolver in place.
4. Keep hosted acceptance separate from local testing. Device, recurring backup and recovery timing checks are still open. No live decision was approved or rejected by the test.
