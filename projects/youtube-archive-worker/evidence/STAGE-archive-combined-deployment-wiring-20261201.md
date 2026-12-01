# Combined cloud deployment wiring — 2026-12-01

Existing [PR #107](https://github.com/IskanderAbdullin/Analytics/pull/107), parent source `c174d7aa2fb648729750d79b1d4d5c075902af77`, tested source commit `b7f2fd60c1b04a55bd0bbb685b6ef45a56a64e63`. Owner-directed cloud-only route, no new tickets, no PC caption acquisition, preserve 17 existing local SRTs.

## Changes

- Combined guarded deployment configuration for the `QuotaCoordinator` and `ArchiveConsent` SQLite Durable Object classes. Explicit provisioning flags, atomic policy identity (version, SHA-256, canonical HTTPS URL), reject partial/mismatched policy or foreign Worker namespace, preserve existing bindings.
- No default namespace creation and no change to the dispatch-disabled deployment default. Worker candidate health version 0.2.6 exposes only boolean consent/policy binding configuration and preserves existing health checks.
- Four exact tested source blobs published to the existing branch; readback confirmed. No changes to production settings or secrets.

## Verified tests

Node v24.21.0, isolated authorized Workspace with source-only copies at exact PR head:
```
node --check archive-deployment-config.mjs
node --check archive-deployment-config.test.mjs
node --check deploy-oauth.mjs
node --check oauth.mjs
node --test archive-deployment-config.test.mjs archive-consent.test.mjs oauth-revoke-entrypoint.test.mjs quota-coordinator.test.mjs quota-coordinator-worker.test.mjs cloud-archive.test.mjs
```
71 tests, 71 pass, 0 fail/skip. Six new deployment configuration tests.

Local runtime check of actual bundled Worker (no production deployment):
- Node 24.21.0; Wrangler 4.169.1; Miniflare 5.20261127.1-beta; workerd 1.20261127.1; esbuild 0.25.12; OAuth provider 1.2.4.
- Reproduce in isolated source copy, not in a live deployment: install exact npm packages `wrangler@4.169.1 @cloudflare/workers-oauth-provider@1.2.4 esbuild@0.25.12` (the run used existing offline npm cache, no package lifecycle scripts). Then run `node archive-deployment-runtime-check.mjs` from the Worker directory. The harness uses synthetic values, a loopback-only runtime and an isolated temporary persistence directory; it does not call Google or GitHub.
- First attempt used outdated Miniflare constructor options; corrected using its installed `convertV4MiniflareOptions` API. The repeatable version of the harness passed.
- Seven checks passed: combined health; consent accept/read/revoke/tombstone; quota observe/reserve/exclusion; restart health; consent revocation persistence; quota lease persistence; no-bindings fail-closed health.
- This is local actual workerd runtime evidence, not production OAuth acceptance, deployment, quota provenance, independent review, or a real subtitle upload. No actual production namespace or source API call; no release asset created.

Remaining: published accurate notice and confirmed contact, actual owner-grant acceptance and exact Google project ID, all-client coverage, live heartbeat/retention/revoke checks, CI baseline and independent review. Keep dispatch disabled until these controls are verified. Do not use the broad owner-selected GitHub token beyond the archive application's verified private destination. No new ticket.
