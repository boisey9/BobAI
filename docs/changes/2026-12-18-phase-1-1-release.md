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

## Integrated review candidate

[Draft PR 56](https://github.com/boisey9/BobAI/pull/56) initially used the December 17 working tree. A separate December 18 local revision included additional checks and a failing one-hour-old decision rehearsal. This follow-up integrates the applicable runtime safeguards with the original branch fixes. The separate private certification changes and evidence parsers are outside this patch. Their earlier reports do not qualify the combined source.

- Require the displayed proposal text, reason, title and repository to match the locked records on a new approval or rejection. Preserve exact retries of previously stored outcomes. Omit owner notes and free text from shared decision events while preserving the original audit trail.
- Check project identity and task evidence against the inbox before issuing a form. Reject contradictory descriptions or versions. A confirmed receipt proves an operation. A separate fresh, unambiguous, project-bound match is required to also confirm the current decision.
- A native redirect carries an opaque identifier. A session-bound proof and one-use server record expire after 60 seconds. A worker change or restart can remove this transient feedback. Show the unavailable result and re-check the inbox. A URL parameter alone cannot announce a successful action.
- Remove the dashboard streaming placeholder that previously prevented a cold HTML login without JavaScript. Preserve the keyboard and focus protections.

## Verification of the combined behavior

| Check | Result |
| --- | --- |
| Core | Type check and 2,723 tests passed, with 140 fixture-dependent cases skipped by ordinary discovery. Eight lifecycle checks and three import dry runs passed. An earlier run under concurrent build load returned a shutdown error instead of the expected invalid output code in one exporter test. The complete rerun passed without changing that test. |
| Local PostgreSQL | All 140 gated cases passed separately with synthetic data. The [client runner](../../Core/scripts/run-isolated-client-postgres.mjs) covered 15 owner review and two focused lookup cases. The workflow runner covered 49 workflow, 12 evidence-storage, 13 private record and five recovery cases. The remaining suites covered 17 backup and 27 local TLS and bootstrap cases. These runs provide test observations only. |
| Web | Type check and optimized build passed. The 150 focused Web cases are included in the Core count. Seven cold JavaScript-disabled Chrome cases passed, including wrong or lost receipts. |
| Signed-in browser | Better Auth with local PostgreSQL and simulated Core responses. Six login, action, keyboard and retry cases passed. Three more initially returned to login after five sign-ins. With the same limits in place all three passed separately, including a changing proposal, logout followed by fresh navigation, and the one-hour-old decision source. The stale source gave one confirmed receipt, zero matching-state claims and no replay. |
| Independent source review | Additional review found no critical blocker in the combined runtime diff. Formal validation and the owner's own walkthrough remain separate. |

## Recovery observation

A single read-only capture began at 21:31:31 UTC on December 18. The operator used the authorized one-release Mac identity exception. The seven USB files matched their capture checksums. A new PostgreSQL 18.6 database on a private Unix socket and RAM disk restored the encrypted USB copy. The unmodified full-content verifier matched all 24 tables and 236 constraints. All 25 foreign keys validated. A corrupted archive and a nonempty target were refused. Copied credentials, sessions and grants were quarantined. The single-owner constraint remained in place, the cluster stopped, the plaintext workspace was removed and the RAM disk was detached. No source permissions, credential settings, database schema or backup schedule changed.

The initial plain C locale produced a content mismatch on the table with a generated full-text search vector. The [recovery guide](../recovery.md) now calls for matching the source's built-in C.UTF-8 locale. The final restore used the same encrypted bytes and the original integrity checks. This proves local USB database recovery with the Mac identity. Independent-key recovery, restored owner access and end-to-end service recovery timing remain unverified. Apply the 24-hour freshness target at rollout.

## Remaining release checks

The read-only Production inspection under the restricted application role confirmed the active registered project, PostgreSQL 18, UTF-8 Unicode comparison, enabled version trigger, decision row lock capability, receipt and decision inserts. One enabled owner Web registration had the required review scopes. No grant or migration was applied.

1. Independently validate the exact review candidate. The owner should exercise approval and rejection, two tabs with a changed proposal, an uncertain retry, logout and replay, decision readback and conflicting evidence. Record the owner's release decision separately. Recheck the recovery window and scope of the key exception before release.
2. Verify source review and CI at the release commit. Recheck the active deployments, actual runtime configuration, Web reviewer identity and recovery window. Preserve the current provider, auth and owner Workbench settings.
3. Release Core first. Old approval forms must request refresh. Then release Web and verify the owner inbox, binding, exact task and decision reads and task continuity from both authenticated clients. Refresh client tool schemas if necessary. Reverting Web should leave the guarded Core resolver in place.
4. Keep hosted acceptance separate from local testing. Device, recurring backup and recovery timing checks are still open. No live decision was approved or rejected by the test.
