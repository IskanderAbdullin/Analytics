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
- Each observation is bound to a server-side `YOUTUBE_QUOTA_PROJECT_ID` plain-text Worker binding. The owner must enter the exact project ID displayed by the selected Google Cloud project; the Worker compares it to that binding, and the coordinator stores it with the snapshot and checks it again before reserve. The checked-in evidence records only the display name `T-Invest MCP Proxy`, not the exact project ID. Do not infer the ID from the display name. Deployment helper refuses to add a new coordinator namespace without a valid project ID supplied through the deployment environment or an already verified matching binding.
- The Desktop OAuth client remains unconsented and inactive. The local GitHub-first candidate and every other client must use this same coordinator before any dispatch can be enabled.

## Worker integration candidate

- `cloud-archive.mjs` uses one fixed namespace instance name for the YouTube Data API project.
- `youtube_cloud_archive_one` no longer accepts quota snapshot fields or an `exclusive` flag.
- The one-shot sequence reserves 291 units, claims the archive operation, records `started` before the first YouTube request, records `success` after source retrieval, and records `unknown` on ambiguous source failures. Pre-source failures may close unused.
- Status reports the coordinator snapshot and active lease; stale Console observations are shown as not dispatch-ready. Missing binding fails closed.
- A server-side `QUOTA_DISPATCH_ENABLED` gate is checked by both status and the one-shot route. It must remain false until every authorized client is demonstrably routed through the same coordinator and independent review is complete. Caller arguments cannot set this gate.
- Added Worker-level tests for tool discovery, explicit observation, exact project ID matching/missing configuration, stale or changed project identity in status, missing confirmation, missing owner-bound channel, and the all-client dispatch gate.
- `oauth.mjs` exports `QuotaCoordinator` from `quota-coordinator-do.mjs`, the Cloudflare `DurableObject` subclass. The adapter delegates to the Node-testable transactional core; the production bundle keeps the `cloudflare:*` runtime import external.
- The SQLite v1-to-v2 migration adds a blank project identity sentinel to old snapshots (so they cannot authorize reserve) and rewrites only the request-hash version prefix so existing operation IDs remain replayable.

## Unknown recovery

The coordinator deliberately has no unknown-resolution endpoint. See [QUOTA_COORDINATOR_RECOVERY.md](./QUOTA_COORDINATOR_RECOVERY.md). Unknown outcomes retain the full reservation and global lease indefinitely unless a separately reviewed recovery mechanism can prove the original execution is terminal. Time, midnight, new snapshots, caller claims, or GitHub tag state are not proof.

## Deployment boundary

`quota-deployment-config.mjs` validates the exact project ID, rejects mismatches with an existing binding, and refuses a namespace creation request without project identity. `deploy-oauth.mjs` uses it for the SQLite class export and `QUOTA_COORDINATOR` binding. It only adds the binding/export when `CREATE_QUOTA_COORDINATOR_NAMESPACE=YES` is explicitly supplied; Cloudflare provisions the namespace on the deployment that applies this export. The script always sets `QUOTA_DISPATCH_ENABLED=false`. The gate was not supplied, the deploy script was not run, no namespace was created, no Cloudflare deployment occurred, and the live Worker remains unchanged. Even with a namespace, one-shot dispatch remains blocked until a separate reviewed code change establishes full client coverage.

The Desktop OAuth client remains unconsented and inactive until it is integrated with the same coordinator. No Google OAuth scope was added. The actual project ID has not been independently read from Google Cloud Console in this stage, so no deployment configuration value has been invented.

## Validation

On Node.js v24.21.0:
- `node --check` for `cloud-archive.mjs`, `oauth.mjs`, `quota-coordinator-do.mjs`, `deploy-oauth.mjs` and `quota-deployment-config.mjs`.
- `node --test` across `cloud-archive.test.mjs`, `quota-coordinator.test.mjs`, and `quota-coordinator-worker.test.mjs`: 50/50 passed.

Tests use Node's built-in SQLite engine as a local transactional test double. A separate local Cloudflare-compatible runtime check also passed: esbuild 0.25.12 bundled the actual `oauth.mjs` entrypoint; Wrangler 4.169.1 / workerd 1.20261127.1 local dev loaded the exported adapter with a SQLite-backed DO binding. Status, project-bound observation, reservation, competing-reservation rejection, unknown replay, and persistence across runtime restart passed. The same bundled Worker was also loaded without a DO binding/export; `/healthz` returned 200 with coordinator/project unconfigured and dispatch false, confirming the no-namespace path remains bootable and fail-closed. This does not prove a live Cloudflare account deployment, namespace binding, Console snapshot provenance, or that every external caller has been routed through the coordinator. The v1-to-v2 SQLite migration test confirms operation replay remains idempotent while old snapshots stay blocked until a fresh project-bound observation. Status also fails closed if the configured project identity changes after a snapshot. No YouTube API calls or real subtitle uploads were made.
