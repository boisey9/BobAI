# Bob Personal Prototype 1.0 · ChatGPT and Codex continuity

December 17, 2026 · Toronto · Local test and reconciliation preparation

Branch `codex/bob-personal-client-alignment` starts at `d8645c93734c813ed06c569538f599ab85478f53`, verified against GitHub main. The changes comprise a [Core regression suite](../../Core/tests/client-continuity.test.ts), this record and the [implementation index](../../implementation.md). There is no runtime, schema, client settings, account or deployment change. Private task IDs and proposed record corrections stay in a local owner worksheet outside Git.

## What the two connections demonstrated

Follow the [client acceptance guide](../bobcore-client-acceptance.md), [interface standard](../standards/bob-interface-standard-v1.md) and [project registration](../../.bob/project.yml). Local read-only inspection found no repository server in the original launch directory. The registered checkout and attached worktree both resolved the [repository server](../../.codex/config.toml) at the canonical sync endpoint. Its configuration and advertised tools matched. Attaching the worktree does not guarantee reinitialization of an already running client's tool inventory.

| Observation on December 17 UTC | Result | Limit |
|---|---|---|
| 20:57:27 · installed BobCore plugin for BobAI | The authenticated surface was `chatgpt` even with a Codex argument. | This validates the plugin response. A fresh ChatGPT UI action remains outstanding. |
| 21:01:13 · direct read through the repository's existing project-bound Codex MCP connection | The surface was `codex`. Discovery returned context, create/update task, record event and propose decision. | This validates the configured bearer and endpoint. No native OAuth enablement or handoff permission change. |
| Same objective and project on both paths | The active key, UUID and repository agreed with registration. Same revision, all ten task IDs, versions and returned status fields matched. Decision titles and update times, handoff ID and time, memory subjects and update times, and event type/source/time also matched. | Both results were partial. Events and approved memories were bounded. All five sources reported available. No claim of full history, client write acceptance, or freshness of underlying work. |

The [server](../../Core/src/mcp/server.ts) trusts the authenticated binding over caller-supplied arguments. The [context service](../../Core/src/context/service.ts) computes a revision from projected state and source flags. A revision alone cannot identify the client, guarantee recency or verify environment. Different task wording can change the memory projection. Verify the stable task identity and version even when revision strings match.

## Context strategy for the next client review

BobCore owns project records, approved memory and handoffs. The repository owns implementation evidence. An active decision outranks older narrative text. A proposed decision or conversational answer cannot authorize a change. Preserve the [activity privacy boundary](../standards/bob-activity-standard-v1.md).

The December 17 BobCore – MemoMind conversation and local Advisor interaction record informed this proposed integration contract. The MemoMind thread confirmed the strategy in a follow-up consultation. The separate Advisor candidate uses fictional data. This suite exercises the Core side only.

1. Scope the session to one verified owner, project UUID and client. A new connection must re-read the destination and validate its actual surface. Preserve Personal isolation. No credentials, conversation archives or automatic access transfers to the display.
2. Keep only the last confirmed subject and intent for local follow-ups. Bind a task reference to project UUID and stable task ID. Re-read the current version and source time. A draft, rank, title similarity or memory-search hint cannot silently change that reference. On ambiguity ask which item. On reset, workspace change or revoked access clear it. Reject cancelled, failed or late callbacks so they cannot restore a cleared selection.
3. Present the source and freshness for facts. If the requested item is missing, stale or unavailable, disclose the gap. A missing approver field does not prove approval is unnecessary. Return one concise sourced answer first on the phone. A later user-selected, expiring glasses card can mirror it. Clear on expiry, reset, project switch or disconnect. The initial future Advisor read is read-only, keeps service credentials on the server and requires separate authorization. Scheduled checks are independent of interactive sessions. No added background listener, raw sensor stream or second memory store.
4. Cross-client continuity comes from explicit task changes or scoped handoffs. ChatGPT can submit a handoff only with its own approved tool and grant. The current repository Codex route can read returned handoffs and has no handoff write tool. Keep a local checkpoint when no authorized path exists.

## Local verification

Issuer was the implementing Codex session on the isolated macOS worktree, Node 22.22.2 and Vitest 4.1.10. Existing dependency trees were reused with matching package and lock files. Core dependencies were copied locally and the temporary Web dependency link was for module resolution. The command environment excluded application settings and credentials. No installation or live write was required.

| Check | Result |
|---|---|
| Unchanged six-suite baseline, 16:02 Toronto | 48 passed |
| Final nine focused suites, 16:05 Toronto | 103 passed, including five new in-process tests |
| Core type check on final test source | Passed |
| Application build, hosted mutations, real PostgreSQL failure tests, live UI task round trip, model, device, recovery and deployment | Not run in this preparation |
| Owner approval inbox, full client acceptance, independent release review | Pending |

From `Core/`, with the normal matching dependencies present, the final checks were run with the following commands.

```sh
env -i PATH=/usr/local/bin:/usr/bin:/bin HOME=/private/tmp TMPDIR=/private/tmp CI=1 NODE_ENV=test node node_modules/vitest/vitest.mjs run --no-cache tests/mcp-identity.test.ts tests/mcp.test.ts tests/oauth-checkpoint.test.ts tests/context-service.test.ts tests/context-api.test.ts tests/sync-service.test.ts tests/client-continuity.test.ts tests/task-read-reconciliation.test.mjs tests/web-task-project.test.mjs
env -i PATH=/usr/local/bin:/usr/bin:/bin HOME=/private/tmp TMPDIR=/private/tmp CI=1 NODE_ENV=test node node_modules/typescript/bin/tsc --noEmit
```

The new suite uses the existing OAuth and interface credential gateways, MCP handlers, shared context service and in-memory stores. Credential verification and OAuth introspection use synthetic fixtures. The test source SHA-256 is `d1c9a0c3a4d4289d0a619ef1e1fc1d298870339c38d741ee6e9b56da27196557`.

- Create one task through linked ChatGPT, update by ID and version through Codex, then read the current task through both. Exact retries replay the original receipts. Conflicting reuse and stale edits fail. One audit outcome per accepted mutation.
- Crossed tokens fail. Caller-specified Personal or another surface cannot override the binding. Personal memory stays excluded.
- ChatGPT's synthetic scoped handoff replays once and appears for Codex. Wrong project and unsupported Codex handoff submission fail. Active decisions stay unchanged.
- A higher ranked similar task stays untouched when updating an explicitly confirmed ID. No Advisor natural-language resolver is exercised.
- Bounded history and a failed task source remain distinguishable. The original record returns after recovery.

## Next gate

Keep the live reconciliation pending. Resolve the partial-context limitation under the owner's current rules first. Never hide truncation, increase permissions or reinterpret an empty response as proof. Review the current record versions, authoritative destination and scope before separately approving any live exercise. Require one unique title, a new-task receipt, versioned Codex update, independent readback through ChatGPT and Web, and exactly one outcome per accepted operation. Stop on title reuse, mismatch, stale state, missing evidence or uncertainty. See the [receipt and scope rules](../bobcore-client-acceptance.md). No published change, release approval or synchronized checkpoint is claimed.
