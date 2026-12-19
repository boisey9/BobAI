# Bob database recovery runbook

November 2 successor: the [integrated publication/release record](changes/2026-11-02-custody-integration-release.md) combines the latest reviewed local slices and owner-authorized main publication. The [uploader/reader integration packet](changes/2026-11-02-backup-uploader-reader-integration.md) stays disabled. The owner reconfirmed no separate recovery destination; cutover remains subject to the existing recovery/configuration prerequisites. Historical evidence below retains its dates.

The [shared restore operation](changes/2026-11-01-backup-restore-operation.md) now qualifies the previously separate operating logic and public copied-access quarantine locally. The CLI and fixture use the same normalized destination, verification, transaction, readback and cleanup path. Final acceptance: 1,832 Core tests, 17 actual cases on each PostgreSQL major, and 1,045 backup tests in the pinned Linux image. The [47-path source replay](changes/2026-11-01-backup-restore-source-inventory.json) remains unpublished/default-off. Finalize the exact dormant publication and hosted-testing approval packet next; remote Neon transport, effective IAM/custody, off-device owner recovery and release still require acceptance.

The [local encrypted recovery chain](changes/2026-11-01-backup-recovery-chain.md) now passes all 17 cases on PostgreSQL 17.11 and 18.6, including actual capture, retained handoff, Get-only operator/SDK download and restoration after deleting originals. Its isolated [44-path replay](changes/2026-11-01-backup-recovery-source-inventory.json) passes 1,733 Core tests, types, eight lifecycle checks and three import dry runs. That earlier slice proved the local data-restore path only. The successor above now also qualifies the shared operating logic and public quarantine; the actual hosted Neon connection remains separate. Hosted IAM/custody and off-device owner recovery remain separate.

The [default-off download operator](changes/2026-11-01-backup-download-operator.md) now composes the retained handoff with a reviewed storage target, private static Get-only credentials and an empty private destination. Its check mode validates only local evidence; download uses exactly three object keys and does no decryption, restoration or database work. Completed files survive lost output acknowledgement; conflicting/nonempty destinations refuse before requests. Effective IAM and independently authenticated custody remain external gates. The successor above qualifies this operator composition in the real encrypted synthetic restore fixture; its own evidence does not cover quarantine; the shared-operation successor above now adds that bounded local acceptance.

The [local recovery handoff](changes/2026-11-01-backup-recovery-handoff.md) supplies the previously missing capture-to-download verification record. Workflow success now requires its exclusive private creation, file/directory sync and exact readback after exporter/input cleanup. It is retained outside the runner temporary tree; conflicting/partial records remain for same-UUID reconciliation. A later capture is not a retry. This proves local retention only: authenticated custody, off-device retrieval and hosted acceptance remain open. That slice's proposed download operator is now implemented locally by the successor above. Existing testing YAML does not bind a retention directory or custody transport and remains held.

The [testing authority packet](changes/2026-11-01-backup-testing-authority-packet.md) records fresh hosted resource metadata, the dormant source/image publication sequence and exact authority choices still unbound. No reviewed active synthetic source/restore destination is selected. The handoff and operator gaps identified in that packet are now implemented locally above. The bounded local encrypted data-restore chain is now qualified by the successor above; independently authenticated hosted custody and actual hosted restore-transport acceptance remain open. The current restore CLI uses Neon's WebSocket transport, so it is not a generic offline Docker restore command. Standalone coverage checks are preliminary; strict capture and separate ledger checks remain required. These are execution dependencies, not waived by toolchain qualification.

The [local runner image successor](changes/2026-11-01-backup-runner-image.md) adds pinned toolchain inputs, a local isolation/encryption qualifier and explicit init in the still-disabled testing candidate after Linux process tests exposed orphan cleanup failures. Local image acceptance, publication, testing authority and hosted recovery remain separate. The binding remains disabled/unbound, and deployment guards are unchanged.

This runbook covers a complete encrypted disaster backup. A company project export is a separate, credential-excluding format. The operational target is a snapshot no older than 24 hours and a usable recovered service within two hours. A successful synthetic restore alone does not prove either service target.

## Local storage transport — November 1

The [bounded SDK transport](changes/2026-11-01-backup-storage-transport.md) implements the remaining local full-response deadline and cancellation contract, with raw error/metadata limits before parsing and safe failure/UUID preservation through the exporter supervisor. Independent review and final local validation pass: 1,357 Core tests, 123 gated skips, typecheck, lifecycle and import checks. Tests use the actual locked SDK with injected in-memory requests and no sockets. This is not hosted upload, independent custody or recovery acceptance. Those results preceded the image successor above; hosted image binding and exact owner-reviewed destinations remain unbound.

## Local integrity integration — November 1

Later November1 successor: the [disabled testing-runner and download slice](changes/2026-11-01-backup-testing-runner.md) prepares separate manual-only workflow wiring and immutable-binding checks, with both jobs and the committed binding disabled. Its trusted-receipt download helper and actual synthetic database fixture restore downloaded objects after removing the originals. Final local validation passes 1,240 Core tests (123 gated skips), both 17-case PostgreSQL 17/18 fixtures and independent review. No reviewed runner image or hosted destination is bound, no real object-storage transport is exercised, and independent-key/off-device recovery remains open. That original transport-body timeout/cancellation task is completed by the storage transport successor above.

The [same-snapshot integrity slice](changes/2026-11-01-backup-integrity-evidence.md) adds encrypted manifest/receipt v2 while retaining three bundle objects. Counts, full logical content fingerprints, user-schema constraint records and table/domain nullability share the held source snapshot. Restore compares all evidence before ledger correction or copied-access quarantine. Independent review and local validation pass: 1,133 Core tests, with 123 gated skips, and all 17 synthetic database cases on each of PostgreSQL 17.11 and 18.6. Schedules, hosted transport and deployment remain disabled/unperformed.

New v2 restores require the same supported PostgreSQL major and complete integrity evidence. Historical v1 bundles require explicit `--allow-legacy-counts-only` and report that weaker level. The October31 separately encrypted supplemental operator evidence still requires its own reviewed restore procedure; the generic legacy flag does not verify it. No Production snapshot or owner-key/off-device restore is created by this integration.

## Local backup adapter — November 1

The [private-file workflow adapter](changes/2026-11-01-backup-workflow-adapter.md) is implemented, validated and independently reviewed locally, with 977 passing Core tests and 123 gated skips. It remains default-off. It creates private inputs for the existing guarded exporter, strips unrelated child environment values, supervises owned process groups and reports a final outcome after cleanup. It does not alter the scheduled workflow or create an enabled plan, grant, credential or destination. Retention remains explicitly refused by this initial wrapper.

The adapter is an execution-step bridge, not a complete backup activation. Keep secrets out of dependency setup and shell interpolation; require reviewed pinned tools and an ephemeral runner before activation. Uncatchable termination can leave private residual files until that runner is destroyed. Supplemental same-snapshot full-content/constraint evidence, authorized isolated transport and independent-key/off-device restoration remain open. No new backup or restore was run in this slice.

## Current operational evidence — October 31

Fresh encrypted snapshot `64abcffe-1590-4b6d-9611-caaf454926e2`, started `2026-10-31T17:40:28.057Z`, passed an isolated Docker restore: all 24 table counts/content fingerprints, 236 constraint definitions and 25 foreign keys matched. Corruption/nonempty refusal, copied-access quarantine, six approved memories and synthetic task retry/conflict/version/project guards passed. The complete automated restore/Core/cleanup segment took 22.080 seconds, not a full hosted-service RTO. The owned container and plaintext were removed, unrelated resources preserved and Docker returned to its original stopped state. See the [fresh artifact, review, acceptance and remaining gates](changes/2026-10-31-fresh-encrypted-snapshot-docker-restore.md).

Production stayed read-only using existing manual operator access. No backup ledger row, upload, schedule, permission or live credential change occurred. Owner-password recovery was excluded for this run. The current offline key copy's existence is owner-attested; independent-copy decryption and off-device artifact restoration remain unverified. This supersedes earlier key-existence/freshness wording only; recurring protection and complete hosted recovery remain open. The encrypted bundle is on the Mac in `~/.local/share/bob/recovery/hosted-20261031-64abcffe-1590-4b6d-9611-caaf454926e2/`; Docker is not its storage location.

## Earlier operational evidence — October 28

A fresh manual encrypted snapshot, ID `0d4fe156-a6ee-4d3e-8e5b-0e015332fa93`, is retained in the protected local recovery directory. An isolated PostgreSQL 18.6 Docker restore matched all 24 current tables by count/content fingerprint, 236 constraints and 25 foreign keys. Copied access was quarantined; actual owner recovery/login/revocation and selected Core memory/task continuity checks passed. The disposable container and plaintext/recovery-password outputs were removed. See the [complete artifact and acceptance record](changes/2026-10-28-encrypted-backup-docker-restore.md).

The current `bob_backup_personal` credential is deliberately denied the 14 authentication/OAuth tables by the October 23 authentication-isolation correction. It cannot produce a complete current backup unchanged. This manual export used existing operator access in read-only transactions; it did not modify those permissions, use the unattended upload/retention runner, or write the Production backup ledger. Do not replace the scheduled credential with an owner credential or restore broad grants to bypass this boundary.

A default-off coverage preflight is now integrated into the encrypted export snapshot. Source/project/schema checks, table locks, counts and `pg_dump` share the held read-only transaction. Capture finishes before the separately bound ledger role opens; coverage refusal causes no ledger/upload/retention action. Real PostgreSQL 17.11 and 18.6 acceptance passes, including the `pgx` inventory fix and complete 25-table synthetic restoration. The existing runner now requires an explicit private enabled plan and distinct credentials; the legacy environment-only invocation is refused. No enabled plan or operational permission was created. See the [review, integration contract, tests and next task](changes/2026-10-28-backup-snapshot-ledger-integration.md).

Before configuring recurring protection, review the exact capture/ledger permission and activation packet, then separately authorize a real testing-environment transport/upload/download/restore drill. The setup reference below requires reviewed current applied-state and authorization; it is not an instruction to rerun migrations, recreate credentials or undo auth isolation. Fresh off-device artifact verification, independent recovery-key custody, observed scheduled/retention/failure behavior and complete hosted-service RPO/RTO remain open. The October28 report of only an old Bob Staging key copy was superseded by the owner's October30 confirmation that a current BobCore offline copy exists; that statement does not prove independent-copy decryption. Docker was a disposable restore destination; the encrypted real backup remains in the private Mac recovery directory, not a Docker volume.

## State and custody

The private bucket is `bob-encrypted-backups` on personal Neon branch `br-rapid-hall-aykwycjn`. The initial pre-release artifact is `personal/2026-09-07/pre-continuity.dump.age`; it predates the versioned manifest format and has separate local drill evidence. The application runner produces a `.dump.age`, `.manifest.age` and `.receipt.json` set for each UUID. Never mix sets.

The owner's recovery directory is `~/.local/share/bob/recovery`, mode 0700. The age identity is a mode-0600 file outside Git, Vercel and GitHub. Its public recipient may be copied to the runner. Make a separate owner-controlled offline copy of the identity and verify that copy can decrypt before considering custody accepted. Do not place the private identity in environment variables, CI secrets, object storage or chat.

Keep access to the source-control, hosting and Neon accounts independent of Bob sign-in. Restoring the database does not restore Vercel secrets, DNS, GitHub permissions, APNs keys or future OAuth registrations; those require the owner's secure inventory and replacement credentials.

## Legacy nightly setup reference — held for coverage review

**Do not execute this older procedure unchanged.** Its broad public/default grants conflict with the current deliberate auth-table denial and satisfy neither new strict role profile. The existing provisioner/workflow are preserved as evidence; private-file workflow wiring, exact grants and activation require separate review. The current CLI accepts `--plan-file`, `--capture-url-file` and `--ledger-url-file`; setting the old schedule flag is insufficient. The [disabled plan example and current contract](changes/2026-10-28-backup-snapshot-ledger-integration.md#activation-boundary-and-proposed-authority) supersede the old single-credential setup below. Verify applied migrations and an explicitly authorized testing environment; retired staging is not an alternative authority.

Production Core uses a dedicated runtime role; the database owner credential stays with the operator. Neon child branches inherit role passwords. Immediately rotate the owner password on each newly created staging/recovery branch and refresh its private operator file before running fixtures. Never assume a different hostname means a different password. PostgreSQL pool diagnostics must use the safe event/code adapter and never serialize driver error objects.

1. Review/apply migration 005 in staging, then production after release review. Migration 006 is the separate Core rate-limit ledger.
2. From `Core/`, provision a dedicated database credential. Supply a direct connection in a private file outside the repository; the command refuses existing role names and existing output files:

   ```sh
   node scripts/provision-backup-role.mjs \
     --admin-url-file=/private/operator/source-database-url \
     --role=bob_backup_personal \
     --output=/private/operator/backup-database-url
   ```

   The new role reads public tables/sequences and writes only the backup ledger. It cannot change tasks, create roles/databases or bypass row security. Future migrations must run as the same schema owner for default grants to apply; recheck backup permission after schema-owner changes. If COMMIT acknowledgement is lost, retain the private output, inspect the named role and reconcile before retrying; the tool preserves that credential copy.

3. In Neon Branch → Credentials, create a dedicated application storage credential with `storage:write` (includes read). Record its access-key ID and S3 secret only in the protected GitHub environment. The connected operator's MCP tools are not an application credential. Neon beta credential expiry is not enforced; revocation must be explicit. [Neon storage authentication](https://neon.com/docs/storage/authentication).
4. Create GitHub environment `bob-personal-backups` and restrict deployment branches to main. Store `BOB_BACKUP_DATABASE_URL`, `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` as environment secrets. Set environment variables `BOB_BACKUP_OWNER_ID`, `BOB_BACKUP_RECIPIENT` (public), and `AWS_ENDPOINT_URL_S3`. Use the private bucket's HTTPS endpoint and path-style S3.
5. Set repository variable `BOB_BACKUP_SCHEDULE_ENABLED=true` only after the environment is ready. Manually dispatch **Bob encrypted backup** on main, confirm `backup.verified`, and check both `verified_at` and `retention_checked_at` for its UUID. The runner never receives the private age identity.
6. Download that complete artifact set and pass the restoration procedure below. Enable Core `BOB_CORE_BACKUP_MONITORING_ENABLED=true` only once configuration and a verified job exist. Confirm that a simulated failed/stale record appears degraded in staging. Scheduler failures must also be visible in GitHub Actions; Bob's proactive failure notifications remain a later delivery gate.
7. Observe the first scheduled run. The schedule is 07:17 UTC (02:17/03:17 Toronto), once nightly across DST. GitHub schedule timing is best effort; read snapshot freshness rather than assuming a scheduled run occurred.

Retention is enforced by the job after a verified new upload. It lists only its instance prefix and deletes recognized artifact names older than thirty full days, preserving the current set and unknown objects. Neon currently stores lifecycle configuration without enforcing expiration; do not rely on an S3 lifecycle rule for cleanup. [Neon S3 compatibility](https://neon.com/docs/storage/s3-compatibility). This is application-visible retention, not an immutable-storage guarantee.

The job uses at most three total storage attempts within one 60-second operation budget through response EOF. PostgreSQL export is bounded to five minutes and 100 MiB; a larger database requires a reviewed capacity change. A failed export/upload/read-back does not replace the last verified backup. A retention failure remains visible independently of a verified new archive.

## Restore into an isolated destination

1. Record the incident start, selected backup UUID/snapshot time, source and destination instance IDs, and the last known successful operation time. Do not record content or credentials. Download all three files from private storage into a protected operator directory.
2. Create an isolated PostgreSQL 18 branch and an **empty** database using `TEMPLATE template0`. Do not attach a public Bob deployment yet. Save its direct URL in a new mode-0600 file outside the repository. Keep the source database and deployment available for rollback.

   Match the source encoding, locale provider, locale, character classification and collation before restoring. The December 18 source used UTF-8 and the built-in `C.UTF-8` locale. On a plain `C` destination the generated `bob_memory_items.search_document` vector can change during restore even when counts and constraints match. Compare the settings on both databases. Always require a complete content fingerprint match.

   ```sql
   SELECT pg_encoding_to_char(encoding), datlocprovider, datlocale, datctype, datcollate
   FROM pg_catalog.pg_database WHERE datname = current_database();
   ```

3. Install PostgreSQL 18 client tools and age from official packages. From `Core/` run:

   ```sh
   node scripts/restore-database.mjs \
     --archive=/private/operator/backup.dump.age \
     --manifest=/private/operator/backup.manifest.age \
     --receipt=/private/operator/receipt.json \
     --identity=/private/offline/personal.agekey \
     --destination-url-file=/private/operator/restore-database-url \
     --confirm-empty-destination
   ```

   Optional binary paths are `BOB_PG_RESTORE_BIN` and `BOB_AGE_BIN`. The URL and password are not passed on the command line. Decryption uses a private temporary directory, removed on normal completion/failure. After a machine crash, remove only the identified abandoned restore directory after assessing the incident.

4. For v2, require `restore.verified` with `integrityLevel: "full-content-and-constraints"`, exact table membership/counts, matching content digests, constraint definitions/flags and column/domain nullability. Source and destination PostgreSQL major must match. For an intentionally selected v1 bundle, add `--allow-legacy-counts-only` and retain the weaker reported result; this is not full-integrity acceptance. Authentication of age ciphertext protects the archive and manifest; the public receipt alone is not independent producer provenance. The tool refuses any existing user table/view/sequence, including a `pgx` schema, and never drops an existing destination.
5. Provision fresh deployment secrets and scoped interface credentials. Copied project grants, owner sessions and authentication challenges are revoked by the tool. The selected backup's archived running ledger row is normalized after authenticated restoration; destination retention remains unverified until a fresh job runs. When migration 007 exists, restoration disables copied OAuth clients, revokes project grants, and clears OAuth tokens and consents. Future device registrations must receive equivalent restore revocation when their schema ships. Never expose the restored instance with copied primary or provider secrets.
6. Apply reviewed migrations newer than the artifact, then deploy the corresponding reviewed Core/Web release to protected recovery origins. Auth origins must be deliberate: passkeys are origin-bound, so use the canonical owner origin only during controlled cutover or bootstrap a recovery ceremony on the isolated origin.
7. Exercise context/baseline isolation, create/retry/update a synthetic task, owner sign-in and session revocation, a synthetic owner approval and provider-failure capture behavior. Use operator owner recovery if passkeys are lost; see [deployment](deployment.md). Clear test fixtures through their scoped lifecycle rather than deleting unrelated records.
8. Compare the accepted snapshot time to the last successful source operation to calculate data loss. Measure until all required runtime workflows and owner access pass to calculate restoration time. If either target is missed, keep the gate open and document the cause.
9. Perform a controlled origin/client cutover. Keep the old deployment and database for rollback until reconciliation is accepted. Reconfigure the nightly backup role/storage destination, execute and restore a fresh backup from the recovered service, then revoke obsolete credentials.

## Repeatable acceptance

`check-backup-postgres.mjs` is confined to the named isolated recovery branch and its independently verified exact endpoint; connection-override query parameters are rejected. Install locked dependencies in both Core and Web before this fixture. Supply `BOB_TEST_BRANCH_ID`, `BOB_TEST_ADMIN_URL_FILE`, `BOB_TEST_RECOVERY_IDENTITY_FILE`, `BOB_TEST_RECIPIENT_FILE` and optional PostgreSQL/age binary paths, then run `node --import tsx scripts/check-backup-postgres.mjs`. It creates and removes only its own empty fixture databases and temporary backup role. Never point it at production.

The drill checks concurrent snapshot consistency, encrypted manifest/table counts, corruption rejection before mutation, preserved nonempty destinations, copied-session/grant revocation, restored task receipt replay/versioned update cross-instance credential limits, and offline restored-owner login/revocation. It is repeatable code evidence; a downloaded scheduled artifact and complete service/owner recovery remain required for the operational exit gate.
