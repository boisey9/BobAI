# Bob Core MCP

## Continuity migration contract

The `codex/daily-continuity` release requires migration `003_durable_continuity.sql` before activation. Context adds a revision, source timestamps, unavailable/truncated indicators, separate handoffs, and stable task IDs/versions. REST and chat assemble context through the same service. Project credentials cannot retrieve Personal content; legacy unassigned memories remain Personal.

`bob_create_task` retains legacy title reuse and adds an optional ISO due date. `bob_update_task` accepts a stable `taskId` with required `expectedVersion`, optional `newTitle` and due date, while preserving title-based calls. Prefer ID/version updates. Ambiguous historical titles fail without deleting candidates. Stale versions return a `task_version_conflict` tool error containing the current task for reconciliation.

Every supported sync mutation commits its change, audit event, and stored response receipt in one PostgreSQL transaction. Identical owner/project/operation-ID retries replay the original result, including after subsequent task edits. Conflicting payload reuse fails. An operation ID found only in a historical event cannot prove identical input and fails explicitly; reconcile state and use a new ID. An authorized replacement credential can retry identical content without changing original audit provenance.

OAuth account linking is implemented behind explicit flags at `/mcp/linked`. The October 23/24 release record reports Production activation, while native Codex acceptance and commissioning-password retirement remain incomplete in that dated record. The [October 26 reconciliation record](../docs/changes/2026-10-26-core-context-checkpoint-reconciliation.md) distinguishes the saved release, this local Core implementation, and outstanding client/release gates. See [setup and authorization](../docs/account-linking.md) for the operator procedure and [client acceptance](../docs/bobcore-client-acceptance.md) for the separate Codex and ChatGPT evidence requirements. `/mcp/context` remains read-only, `/mcp/sync` retains scoped writes, and `/mcp` remains the separately protected primary boundary. Do not substitute Codex's custom bearer token for ChatGPT account linking.

Bob Core exposes provider-independent Shared Context and audited project synchronization through authenticated MCP endpoints for Codex, GitHub Copilot, ChatGPT, and future AI interfaces.

## Endpoints

### External read-only context

```text
https://bob-core.vercel.app/mcp/context
```

Transport: Streamable HTTP.

Authentication: a dedicated Bob interface credential with scope:

```text
mcp:context:read
```

This endpoint is permanently read-only. Write tools must never be added here.

### External two-way project sync

```text
https://bob-core.vercel.app/mcp/sync
```

Transport: Streamable HTTP.

Authentication: a dedicated project-bound interface credential containing:

```text
mcp:sync
```

The tools visible on this endpoint are derived from the credential's additional scopes:

```text
mcp:context:read
handoffs:write
mcp:event:write
mcp:task:write
mcp:decision:propose
```

The endpoint supports safe project synchronization without granting direct memory writes, direct decision activation, task deletion, or destructive operations.

### Owner-approved OAuth connection

```text
https://bob-core.vercel.app/mcp/linked
```

Transport: Streamable HTTP with OAuth account linking. Core validates the token and live owner-approved project grant before forwarding to the existing scoped sync handler. The grant binds the project and interface surface; token scopes limit the tools. Both `mcp:context:read` and `mcp:sync` are required at this boundary, while checkpoint, event, task and decision-proposal permissions remain separately scoped. It grants neither Personal access nor owner-wide authority. See [account linking](../docs/account-linking.md).

### Primary Bob Core MCP

```text
https://bob-core.vercel.app/mcp
```

Authentication: the primary Bob Core device credential.

The primary endpoint remains separately protected for explicitly privileged Bob Core clients and future capabilities that require a stronger permission boundary.

## Credential model

Every interface receives its own revocable credential for the Bob project it can access. The raw token is stored only by the client or operating-system secret store. Bob Core stores only its SHA-256 hash and non-secret metadata under the project's `metadata.auth.interfaceCredentials` collection.

A credential record contains:

- interface ID;
- trusted surface;
- scopes;
- enabled state;
- project binding inherited from the project row.

Bob Core strips incoming internal identity headers, verifies the raw bearer token against stored hashes, checks endpoint scope, then injects the trusted project, surface, interface ID, and scopes. Tool arguments cannot override those bindings.

Legacy Control Center `readCredentialHashes` remain supported for REST reads during migration but are not used for new AI interfaces.

## Tools

### `bob_get_context`

Read Bob Core's bounded authoritative context:

- project metadata, including the stored UUID in `project.id` and stable `project.projectKey`;
- active decisions;
- active tasks;
- recent events;
- approved relevant non-sensitive memories.

The response also carries separate handoffs, a context revision, generation/check timestamps, and per-source availability/truncation. Verify these alongside the authenticated project/surface binding before relying on the result. A requested project or surface does not override the credential's binding.

Available on `/mcp/context`, `/mcp/sync` when the credential has `mcp:context:read`, and the primary `/mcp` endpoint.

#### Focused verification in the local Phase 1.1 candidate

First verify the authenticated environment, repository, project key, UUID and actual surface using the [client acceptance procedure](../docs/bobcore-client-acceptance.md). Confirm the discovered tool schema exposes `focus`. A server that omits the requested section has supplied no focused evidence.

On a project-bound connection, pass the matching `projectKey` and `surface` explicitly. Add one optional `focus` object. An unbound credential, Personal workspace or incorrect binding cannot perform a focused lookup. The `task` string remains a memory relevance hint. A synthetic example follows.

```json
{
  "projectKey": "fixture",
  "surface": "codex",
  "task": "Verify the label change",
  "focus": {
    "expectedProjectId": "11111111-1111-4111-8111-111111111111",
    "taskId": "22222222-2222-4222-8222-222222222222",
    "expectedVersion": 4,
    "decisionTitle": "Label approval"
  }
}
```

- Use a stored task ID with an optional positive `expectedVersion`. To check for name reuse, replace both fields with `taskTitle`. The title check matches trimmed, case-insensitive noncancelled tasks including completed work. An ID can also identify a cancelled task. Completed and cancelled results omit the description. Titles use NFC normalization, trimming and Unicode lowercase. Internal spaces and accents remain significant. Duplicate normalized titles require an ID. Neither a matching title nor an absent title reserves a task.
- `focus.selector` echoes the normalized input. `focus.task` and, when `decisionTitle` is supplied, `focus.decision` and `focus.review` return separate `status`, `checkedAt`, `latestChangeAt` and `record` fields. A decision is active. A review is pending. Both can exist for the same title. A review task can have a recorded resolution without a currently active decision.
- `found` identifies one scoped record. `version_mismatch` includes the current task for reconciliation. `absent` means no match in that lookup. `ambiguous` means at least two matches. `unavailable` means the lookup failed. These last three have no selected record. Do not infer permission, an approval count, or availability to write from these statuses.
- Compare the selector, actual binding, version, status, record timestamps and source limitations. The three targeted lookups share one database snapshot. The bounded context is assembled separately. Its `partial`, source limits and `revision` retain their original meaning. Keep any write hold on mismatched, partial, stale, contradictory or missing evidence. Normal context access can still produce the existing operational retrieval event.

### `bob_record_handoff`

Save a concise checkpoint with outcome, unresolved issues, and next actions for the authenticated project. Requires both `mcp:sync` and `handoffs:write`; an OAuth request must also retain the scope in its currently valid project grant. Revocation is checked before receipt replay. No existing grant is expanded automatically.

Input is strict:

- `operationId`: stable identifier, 8–120 characters, following the existing sync identifier contract;
- `expectedProjectId`: optional project UUID; new clients should copy `project.id` from the verified context response;
- `outcome`: 1–2,000 characters after trimming;
- `unresolved` and `nextActions`: required arrays, at most ten entries each, each entry 1–500 characters after trimming.

Project, interface identity, and source surface come from authentication. Callers cannot supply an actor or change the target project through this tool. A mismatched expected UUID fails before writing. REST `POST /v1/handoffs` returns `409 project_binding_changed`; MCP returns an unsuccessful tool result. Older REST/MCP payloads may omit the optional UUID for compatibility. Keep omission/presence identical when retrying an operation, because it is part of the fingerprint.

Successful MCP output contains public handoff fields (`id`, `outcome`, `unresolved`, `nextActions`, `source`, `createdAt`) and `idempotent`, in both structured content and JSON text. The existing service commits the handoff, `handoff.created` audit event, and receipt together. Identical retries preserve the original handoff and provenance; changed-content reuse fails. Read back through `bob_get_context`.

This tool is available only on the scoped sync surface, including its authenticated OAuth `/mcp/linked` gateway. `/mcp/context` and the current primary `/mcp` tool set remain read-only. A checkpoint does not approve decisions, create approved memories, or grant execution capability.

Migration [008 source](migrations/008_oauth_checkpoint_scope.sql) restores the exact saved release artifact to Git. Its recorded application is historical evidence, not an instruction to rerun it. The repository's Web consent vocabulary still needs the separately planned Web authentication reconciliation; this Core change alone does not provision a working client connection.

### `bob_record_event`

Record concise operational activity such as:

- work started/progress/completed/blocked;
- validation passed/failed;
- deployment completed/failed.

Requires `mcp:event:write`.

Activity contains outcomes, source, timestamp, interface identity, and a stable operation ID. It must not contain credentials, raw prompts, private reasoning, or unrelated sensitive content.

### `bob_create_task`

Create a persistent Bob Core project task, or reuse an existing task with the same title.

Requires `mcp:task:write`.

### `bob_update_task`

Update an existing task by exact title. Supported states are:

```text
open
in_progress
blocked
done
```

Task cancellation and deletion are intentionally unavailable.

Requires `mcp:task:write`.

### `bob_propose_decision`

Submit a project decision proposal for owner review.

Requires `mcp:decision:propose`.

This tool does **not** create or modify an active decision. It creates:

- a `decision.proposed` audit event;
- a high-priority owner-review task.

The decision becomes authoritative only after an approved workflow records it as an active Bob Core decision.

## Idempotency

Every write tool requires an `operationId`.

The client must:

1. generate a stable unique ID for a new operation;
2. reuse that same ID when retrying the identical operation;
3. never reuse it for different work.

Bob Core returns the prior result for a repeated identical operation and rejects an operation ID already used for another write type.

## Credential generation

From `Core/`:

```bash
npm run generate:interface-token -- copilot
npm run generate:interface-token -- codex
npm run generate:interface-token -- chatgpt
```

The command prints a raw token and SHA-256 hash.

- Store the raw token only in the interface's secure configuration.
- Register only the hash in Bob Core project metadata.
- Never commit either the raw token or a secret-bearing local configuration file.

## GitHub Copilot app

BobAI includes a repository custom agent profile at:

```text
.github/agents/bob.agent.md
```

After the standalone GitHub Copilot app is configured with the `/mcp/sync` server and a dedicated Copilot credential, select **Bob** from the agent picker. The profile requires a Bob Core preflight and tells Copilot how to synchronize tasks, progress, and decision proposals safely.

Copilot must not receive the primary Bob Core device token or the Control Center credential.

## Codex

The repository's [`.codex/config.toml`](../.codex/config.toml) configures the `bob-core` server at `/mcp/sync`, marks it required, and references its dedicated bearer value through:

```text
BOB_CORE_CODEX_TOKEN
```

Its client allowlist includes `bob_get_context`, `bob_record_event`, `bob_create_task`, `bob_update_task` and `bob_propose_decision`. It does not include `bob_record_handoff`. That omission does not establish that the server lacks checkpoints: the server exposes them only with `mcp:sync` and `handoffs:write`, and the client must also permit the tool. Configuration, tool visibility and approval settings do not grant server permissions or authorize a write.

On November 1, local inspection also found a separate native OAuth entry, `bobcore_bobai`, in the owner's global `~/.codex/config.toml`. It targets `/mcp/linked`, allows context and checkpoint tools, and is explicitly disabled. This is a dated local configuration observation, not authentication acceptance. An installed app/plugin connection is another client path and must be inspected through its own exposed connection and tools; neither TOML entry proves that path is active.

Accept Codex and ChatGPT independently using the [client acceptance checklist](../docs/bobcore-client-acceptance.md). Preserve existing working access while verifying the intended connection's destination, project UUID/repository, surface, scopes and freshness. Do not enable the disabled entry, expand an allowlist or grant, replace credentials, or reuse the retired staging connection as an automatic setup repair.

## Security boundary

- `/mcp/context` is permanently read-only.
- `/mcp/sync` exposes only tools allowed by the verified credential scopes.
- `/mcp/linked` adds OAuth validation and live project-grant checks before the same scoped sync boundary.
- `/mcp` remains separately authenticated.
- Interface credentials are project-bound and surface-bound.
- Internal identity headers cannot be supplied by the client.
- Direct active-decision writes are unavailable to external interfaces.
- Direct memory writes are unavailable to external interfaces.
- Task cancellation, deletion, and destructive operations are unavailable.
- Sensitive memories are excluded before MCP receives Shared Context.
- Project-scoped memories remain isolated by project key.
- Tool output exposes contract-defined project/task/handoff identifiers and omits arbitrary storage metadata; those identifiers support project binding, version checks and readback.
- Write activity records only safe operational state and explicit decision proposals.
- Unexpected service/database failures return safe errors rather than raw upstream details.

## Validation

Automated tests cover:

- missing authentication;
- read-only endpoint tool isolation;
- sync endpoint scope-filtered tool discovery;
- trusted project/surface/interface binding;
- project isolation;
- spoofed-header removal;
- task creation, update, completion, and retry idempotency;
- event retry idempotency;
- operation-ID conflict rejection;
- decision proposal review boundaries;
- production Vercel wrapper preservation;
- legacy Control Center read compatibility.

A production client acceptance test additionally requires a dedicated interface token registered in Bob Core project metadata and stored in that client's secure configuration.
