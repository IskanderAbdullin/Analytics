# SQLite-backed shared quota coordinator prototype

This is a non-deploying candidate for Info task [#65](https://github.com/IskanderAbdullin/Info/issues/65).

## Status and design

- One SQLite-backed Durable Object instance is intended to coordinate every client using the same Google Cloud project.
- `quota-coordinator.mjs` is the Node-testable transactional core; `quota-coordinator-do.mjs` is the Cloudflare adapter extending `DurableObject`; `oauth.mjs` exports the adapter as `QuotaCoordinator`.
- SQLite transactions protect the day-scoped quota snapshot, idempotent operation records and a single global executor lease.
- The lease is global across Pacific quota-day boundaries. An unknown operation remains charged and retains the lease indefinitely; midnight does not release it.
- Operation request identity is stable across Pacific day reset. Replaying the same operation ID after midnight returns the original durable state rather than creating a new operation or producing a false request mismatch.
- A successful source operation releases the executor lease but keeps the full 291-unit reservation charged for the quota day.
- A reservation can be closed unused only while still unstarted and with an internal Worker proof. This is a trust-boundary assertion, not cryptographic evidence; only the private Worker binding may call this operation.
- Quota snapshots are day-scoped, time-bounded, owner-principal-bound and reconciled with the durable operation ledger. Only `google_cloud_console` snapshots are accepted; Cloud Monitoring is rejected until the exact project metric and provenance are verified.
- The separate `youtube_cloud_archive_quota_observe` tool records a manually entered Console observation through the existing owner-bound YouTube OAuth grant. This is a manual owner attestation, not independent authentication of Google Cloud Console project ownership or proof of the submitted values.
- The Desktop OAuth client remains unconsented and inactive. The local GitHub-first candidate and every other client must use this same coordinator before any dispatch can be enabled.

## Worker integration candidate

- `cloud-archive.mjs` uses one fixed namespace instance name for the YouTube Data API project.
- `youtube_cloud_archive_one` no longer accepts quota snapshot fields or an `exclusive` flag.
- The one-shot sequence reserves 291 units, claims the archive operation, records `started` before the first YouTube request, records `success` after source retrieval, and records `unknown` on ambiguous source failures. Pre-source failures may close unused.
- Status reports the coordinator snapshot and active lease; stale Console observations are shown as not dispatch-ready. Missing binding fails closed.
- A server-side `QUOTA_DISPATCH_ENABLED` gate is checked by both status and the one-shot route. It must remain false until every authorized client is demonstrably routed through the same coordinator and independent review is complete. Caller arguments cannot set this gate.
- Added Worker-level tests for tool discovery, explicit observation, missing confirmation, missing owner-bound channel, and the all-client dispatch gate.

## Unknown recovery

The coordinator deliberately has no unknown-resolution endpoint. See [QUOTA_COORDINATOR_RECOVERY.md](./QUOTA_COORDINATOR_RECOVERY.md). Unknown outcomes retain the full reservation and global lease indefinitely unless a separately reviewed recovery mechanism can prove the original execution is terminal. Time, midnight, new snapshots, caller claims, or GitHub tag state are not proof.

## Deployment boundary

`deploy-oauth.mjs` now contains a guarded configuration path for the SQLite class export and `QUOTA_COORDINATOR` binding. It only adds the binding/export when `CREATE_QUOTA_COORDINATOR_NAMESPACE=YES` is explicitly supplied; Cloudflare provisions the namespace on the deployment that applies this export. The script always sets `QUOTA_DISPATCH_ENABLED=false`. The gate was not supplied, the deploy script was not run, no namespace was created, no Cloudflare deployment occurred, and the live Worker remains unchanged. Even with a namespace, one-shot dispatch remains blocked until a separate reviewed code change establishes full client coverage.

The Desktop OAuth client remains unconsented and inactive until it is integrated with the same coordinator. No Google OAuth scope was added.

## Validation

On Node.js v24.21.0:
- `node --check` for `cloud-archive.mjs`, `oauth.mjs`, `quota-coordinator-do.mjs`, and `deploy-oauth.mjs` and `quota-deployment-config.mjs`.
- `node --test` across `cloud-archive.test.mjs`, `quota-coordinator.test.mjs`, and `quota-coordinator-worker.test.mjs`: 40/40 passed.

Tests use Node's built-in SQLite engine as a local transactional test double. They do not prove Cloudflare production runtime behavior, actual namespace binding, Console snapshot provenance, or that every external caller has been routed through the coordinator. No YouTube API calls or real subtitle uploads were made.
