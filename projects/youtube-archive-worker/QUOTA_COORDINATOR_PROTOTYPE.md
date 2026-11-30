# SQLite-backed shared quota coordinator prototype

This is a candidate Durable Object implementation for Info task [#65](https://github.com/IskanderAbdullin/Info/issues/65).

## Status

- Prototype only. It is not imported/exported by `oauth.mjs`, not bound in the deployed Worker, and not deployed.
- No Durable Object namespace has been created.
- No YouTube API calls or subtitle uploads are performed by this module.
- The current Desktop OAuth client remains unconsented and inactive.

## Design

- One Durable Object instance is intended to coordinate every client using the same Google Cloud project.
- SQLite transactions protect the quota snapshot, idempotent operation records and a single global executor lease.
- The lease is global across Pacific quota-day boundaries. An unknown operation remains charged and retains the lease indefinitely in this prototype; midnight does not release it. There is deliberately no unknown-resolution endpoint until positive, independently verifiable recovery evidence is designed.
- A successful operation releases the executor lease but keeps the full reserved amount charged for the quota day.
- A reservation can be closed unused only while still unstarted and with an internal Worker proof. This is a trust-boundary assertion, not cryptographic evidence; only the private Worker binding may call this operation.
- Quota snapshots are day-scoped, time-bounded, owner-principal-bound and reconciled with the durable operation ledger. Only `google_cloud_console` snapshots are accepted; Cloud Monitoring is rejected until the exact project metric and provenance are verified. Snapshot ingestion/UI is not implemented. The Worker must authenticate the owner and must never expose `ownerVerification`, `clientId`, or snapshot fields as ordinary MCP arguments.
- Allowed client IDs are currently limited to the configured Web Worker and the not-yet-authorized Desktop client. The Desktop client must remain inactive until it is integrated with this same coordinator.

## Validation

Run:

```sh
node --test projects/youtube-archive-worker/quota-coordinator.test.mjs
```

The tests use Node's built-in SQLite engine as a local transactional test double. They cover idempotent transition replay and reconstruction of durable state after coordinator recreation. They do not prove Cloudflare production runtime behavior, namespace binding, deployment metadata, Google Console snapshot provenance, or that every external caller has been routed through the coordinator.

## Required integration before use

1. Verify the exact YouTube quota metric in this Google Cloud project or implement a separate owner-facing snapshot-entry control.
2. Export and bind this class as a SQLite-backed Durable Object in the Worker deployment metadata.
3. Remove caller-provided quota/exclusivity values from the cloud archive tool schema.
4. Integrate every authorized client with this same coordinator; otherwise leave dispatch disabled.
5. Add crash/unknown reconciliation, expiry and provider-runtime tests; independently review before deployment.

## Worker integration candidate — 2026-11-30

The draft branch now connects the archive tool code path to the coordinator interface:

- `oauth.mjs` re-exports `QuotaCoordinator` for a future Durable Object binding.
- `cloud-archive.mjs` calls one fixed namespace instance, adds a separate `youtube_cloud_archive_quota_observe` tool for a fresh manually entered Google Cloud Console observation, and removes `quotaObservedUtc`, `quotaLimit`, `quotaUsed` and `exclusive` from the one-shot download tool.
- The one-shot flow reserves 291 units, claims the archive operation, transitions to `started` before the first YouTube request, transitions to `success` after source retrieval, and transitions to `unknown` on ambiguous source failures. A reservation can be closed unused only before source start.
- Status reports the shared snapshot and active lease. If the binding is missing, it reports dispatch blocked; the one-shot and observation operations fail closed.
- Added Worker-level tests for tool discovery, explicit observation, missing confirmation and missing owner-bound channel.

The observation is a **manual owner attestation** submitted through the already owner-bound YouTube OAuth grant. It does not independently authenticate Google Cloud Console project ownership or prove the submitted values. Cloud Monitoring input remains rejected until the exact metric and provenance are verified.

The production binding is intentionally not present yet: `deploy-oauth.mjs` has not been modified to create/configure the namespace or migration, no Durable Object namespace has been created, and no Worker deployment has occurred. The live Worker remains unchanged. The Desktop OAuth client remains unconsented and inactive until it is integrated with this same coordinator.

Latest local validation on Node v24.21.0: `node --check` for `cloud-archive.mjs` and `oauth.mjs`, plus 30/30 tests across `cloud-archive.test.mjs`, `quota-coordinator.test.mjs` and `quota-coordinator-worker.test.mjs`. SQLite is a local test double, not Cloudflare production runtime evidence.
