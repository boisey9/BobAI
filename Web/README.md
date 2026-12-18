# Bob Control Center Web

Responsive, owner-only administration and monitoring interface for Bob Core.

The repository includes workspace chat, context freshness, Better Auth owner passkeys/sessions, and project-scoped OAuth consent behind explicit configuration gates. Legacy password/HMAC authentication remains available when Better Auth is disabled. Source availability does not establish the deployed configuration or operational acceptance. See [deployment and offline owner recovery](../docs/deployment.md) and [release acceptance](../docs/release-gates.md).

The local [2026-10-26 authentication/session/consent reconciliation](../docs/changes/2026-10-26-web-auth-session-consent-reconciliation.md) adds private authentication error handling, explicit optional `handoffs:write` consent, and owner consistency proofs for later task/project/checkpoint interfaces. It preserves database-backed session revocation, guarded workflow integration, existing password gates, and server-only Core credentials. Proofs are not authentication grants. No credentials, settings, migrations, or deployments were activated by this work; live acceptance remains separate.

The successor [task/context/project reconciliation](../docs/changes/2026-10-26-web-task-context-project-reconciliation.md) consumes the task and project proofs in owner-authenticated, CSRF-protected routes. It adds task capture/edit/completion with current-version checks and receipt recovery, project creation through Core's existing Personal anchor contract, and honest source status for context, decisions, memory, handoffs and activity. The existing governed-workspace entry gate still takes precedence. These are local source changes, not deployed acceptance.

Pending task and project requests retain synthetic or owner-entered content in this tab's `sessionStorage` until a receipt or definitive rejection is confirmed. Retries preserve the operation ID and payload; a historical receipt is followed by a fresh task read before editing. Recovery is bound to the same owner/Core/project connection and does not grant access. Closing the tab, clearing storage, or changing that connection may require manual reconciliation; session storage is not a durable backup or a new memory authority.

The local [owner-reviewed checkpoint importer](../docs/changes/2026-10-26-web-checkpoint-import-reconciliation.md) is available in source at `/import` through the account page. A prepared file must match the saved fixed project identities and pinned Production Core destination. The current owner session, CSRF protection, live Core authorization and short-lived owner/connection/payload proof remain required. These local source changes do not enable a deployed import or broaden any credential.

Checkpoint review sends the selected content to Web and reads fresh Core context, including source limitations; it creates no handoff, although normal context reads may create audit events. Saving requires explicit owner confirmation. A batch may partially complete; receipts and identical operation IDs support deliberate recovery. The final context read is not atomic with the Core write. Checkpoint files stay in component memory, with reload recovery requiring the same unchanged original file. They are not placed in session storage or promoted into approved memory/active decisions. Preview/local/staging connections are rejected by this saved Production-only contract; no privileged Production credential should be copied to a local Web instance to bypass it.

## Architecture

The web application is a client of the existing Bob Core backend. It does not own or duplicate project state.

```text
Browser
  -> signed owner session
  -> session-bound signed owner-action token
Next.js server
  -> server-only owner Control Center credential
Bob Core
  -> Neon/Postgres
```

The browser never receives `BOB_CORE_DEVICE_TOKEN`. Dashboard pages are server-rendered with `cache: no-store`, and Bob Core remains authoritative for projects, decisions, tasks, approved memory, interface permissions, and activity.

## Control Center v2

V2 turns the dashboard into an owner command center while preserving Bob Core as the authority.

Current capabilities:

- owner passkey/database sessions behind the existing gate, with legacy password/HMAC login only when Better Auth is disabled;
- session-bound signed CSRF protection for approval and credential mutation forms;
- Core, Memory, Shared Context, and approval health cards;
- owner-wide project selector for Bob projects registered to the same owner;
- project-scoped context, activity, approvals, release events, and interface inventory after a project is selected;
- bounded implementation activity with release acceptance explicitly unverified;
- explicit task reads, capture, versioned edits and completion; proposals remain separate from active decisions;
- owner project creation without granting iPhone or AI interfaces new project access;
- source freshness, availability, truncation and context revision, with bounded Today suggestions;
- owner-reviewed prepared checkpoint import with explicit confirmation, scoped receipts and deliberate partial-batch recovery;
- owner approval inbox for AI-generated decision proposals;
- approve or reject a proposal without allowing an AI interface to activate decisions itself;
- connected-interface inventory with safe scope metadata;
- enable or revoke structured interface credentials;
- protection against disabling the Control Center's own credential;
- privacy-safe operational activity timeline;
- responsive desktop, tablet, and mobile layout;
- public web-service health endpoint at `/api/health`.

No credential hash or raw token is returned to the browser. Credential rotation still requires generating a fresh raw token in a trusted local environment and registering only its hash in Bob Core.

## Owner action protection

Sensitive owner POST actions do not depend on Safari/Vercel `Origin`, `Host`, forwarded-host, or Fetch Metadata heuristics.

After validating the signed owner session, the server derives a dedicated HMAC owner-action token from that session and `BOB_CONTROL_CENTER_SESSION_SECRET`. The dashboard embeds that token in authenticated approval and credential forms. Mutation routes require the same active session plus a constant-time token match before they call Bob Core.

The session cookie remains `HttpOnly`, `SameSite=Strict`, and `Secure` in production. The owner-action token is not a Bob Core credential, is not persisted in Neon, and grants no authority by itself without the matching owner session.

## Owner decision reviews in the local Phase 1.1 candidate

The server reads the selected project through `GET /v1/control-center`. Only the owner-wide Web reviewer with the read and decision-review permissions receives the selected project ID for review. Older responses or unavailable provenance leave the inbox readable with actions unavailable. A proposal card shows the updated time, submitted text and version. The list is bounded to 50 records.

Web binds each form to the session, Core destination and credential, project key and UUID, task ID, version, decision title digest and new operation ID. The signature is a consistency check. Owner authentication and CSRF validation remain required. The Core credential stays on the server. Both native HTML and enhanced forms post to the existing Web route, which calls only `POST /v1/control-center/approvals/:taskId/review` on Core.

- Read the current wording and reason. Enter in the note adds a line break. Select Approve or Reject to submit. A changed or resolved proposal requires refresh and a new review. An existing active decision with different wording or reason requires a separate replacement workflow.
- The enhanced page keeps the original action and note in memory while awaiting confirmation. **Retry same action** resends that submission exactly. A refresh, a closed tab or a new sign-in loses that in-page retry. Inspect the current inbox and decision state before continuing. A rendered form can submit without React and redirects with a generic notice. The streaming page shell still requires JavaScript during initial load.
- A validated Core receipt confirms the operation. **Refresh workspace** retrieves a new administration snapshot. Any claim of cross-client synchronization still needs a separate readback. Private owner notes remain in internal storage.

For deployment ordering, compatibility limits and local evidence, see the [Phase 1.1 change record](../docs/changes/2026-12-17-bob-personal-phase-1-1.md).

## Owner-wide credential boundary

Normal Bob interface credentials remain project-bound. Codex, GitHub Copilot, Microsoft Copilot, ChatGPT, BobAI, and future project clients cannot silently switch to another project.

The server-side Control Center credential is the deliberate owner-admin exception. It may be marked `ownerWide: true` only when:

- its trusted surface is `web`;
- it carries the dedicated `control-center:owner` capability;
- it also carries the ordinary scopes required for the operation.

Bob Core then leaves the project selector under explicit owner control instead of binding the request back to the project row where the credential is stored. Context, activity, approvals, credentials, and release data remain scoped to the selected project on each request.

An `ownerWide` flag without `control-center:owner`, or on any non-web surface, remains project-bound.

## Required Bob Core credential scopes

The owner Control Center credential should have only:

```text
status:read
context:read
activity:read
control-center:read
control-center:owner
decision:review
credentials:manage
```

The same raw credential remains server-only in Vercel. Do not use a `NEXT_PUBLIC_` variable.

In the existing Core gateway, a verified owner-wide `web` credential carrying `control-center:owner` may perform task writes and project creation. Ordinary project credentials still need their own `tasks:write` scope and cannot create projects. Task reads require `context:read`. Listing source requirements does not authorize changing an existing credential; this reconciliation changes none.

## Environment variables

Copy `.env.example` to `.env.local` and replace every placeholder.

```bash
cp .env.example .env.local
```

Required variables:

- `BOB_CORE_BASE_URL`
- `BOB_CORE_DEVICE_TOKEN`
- `BOB_CONTROL_CENTER_OWNER_PASSWORD`
- `BOB_CONTROL_CENTER_SESSION_SECRET`
- `BOB_CONTROL_CENTER_DEFAULT_PROJECT`

Generate a session secret locally:

```bash
openssl rand -base64 48
```

## Local development

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

Validation:

```bash
npm run check
```

## Vercel deployment

Use a separate Vercel project for the same GitHub repository:

- Root Directory: `Web`
- Framework: Next.js
- Node.js: 24
- Production Branch: `main`

Add all required environment variables as encrypted Vercel project variables. Use separate Preview values when appropriate. Do not reuse the `bob-core` Vercel project; Bob Core and the web interface are separate deployable clients with different security boundaries.

## Release acceptance

A release is complete only when all three gates pass independently:

1. **Build:** GitHub Actions and Vercel build succeed.
2. **Runtime:** `/api/health`, login, and server-side Bob Core calls respond correctly.
3. **Functional:** the owner sees all registered projects, switching to another project loads only that project's context/activity/admin state, approvals and credential controls operate on the selected project, and normal project-bound interface isolation remains intact.

## Privacy and safety

The Control Center shows operational outcomes, timestamps, sources, safe diagnostics, decisions, tasks, and non-secret permission metadata. It is not a chain-of-thought viewer.

The following never belong in UI payloads or activity:

- raw interface tokens;
- token hashes;
- provider keys or database URLs;
- private reasoning;
- raw prompts by default;
- sensitive memory content.

Decision proposals remain pending until the owner approves them. External AI interfaces cannot directly activate decisions, write memory, or bypass project-bound permissions.
