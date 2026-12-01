# Versioned public notice delivery and exact-byte binding — 2026-12-01

Base: existing PR #107, `a06894a6024c7c5686986ca526125754c79abcff`. Route: YouTube → existing cloud Worker → private Archive release asset. No PC source acquisition. No new ticket.

Implemented same-Worker public `/privacy` (GET/HEAD only) to avoid an additional service or public repository. Four policy configuration fields are atomic: version, SHA-256, canonical Worker URL, exact owner-reviewed public UTF-8 text. Bound size 4800 bytes, below Cloudflare's documented 5 KB environment-variable limit. Invalid/missing/altered text, noncanonical URL, invalid Unicode/control bytes and digest mismatch fail closed; no public data except intended notice text. Deployment validates exact text/hash before upload and reads back served bytes afterward. No draft or invented contact is published by default.

OAuth GET shows unchecked opt-in only with matching published bytes and consent binding; POST rejects invalid/stale input before authorizing; callback revalidates version/hash/URL before token exchange; authenticated cloud operations invalidate consent verification if public text cannot be verified. Local revocation remains possible without Google refresh or valid notice. Does not claim policy content is complete or accepted.

Local exact source-only isolated tests (Node 24.21.0):
- `node --check` on all changed JS modules: pass.
- `node --test archive-policy-oauth-flow.test.mjs archive-policy-publication.test.mjs archive-deployment-config.test.mjs archive-consent.test.mjs oauth-revoke-entrypoint.test.mjs quota-coordinator.test.mjs quota-coordinator-worker.test.mjs cloud-archive.test.mjs`: 79/79 PASS, 0 fail/skip.
- `node archive-deployment-runtime-check.mjs`: 9/9 checks with esbuild 0.25.12, Wrangler 4.169.1, actual local workerd 1.20261127.1; exact public bytes, combined health, consent storage/revocation, quota reservation/exclusion, restart durability and no-binding fail-closed behavior. No actual Google OAuth grant or API calls; OAuth endpoint tests use model-only OAuth helper and synthetic Google responses.
- Both paired PC environments: no named CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN, GOOGLE_CLOUD_PROJECT, GCLOUD_PROJECT, GOOGLE_APPLICATION_CREDENTIALS, YOUTUBE_QUOTA_PROJECT_ID in remote terminal environment; no gcloud CLI. No credential value read or printed. No available authorized authenticated deployment/Console tool found in this session. This is not proof that the owner's cloud accounts lack credentials.
- Initial batch publishing call exceeded tool-call limit; verified PR unchanged before continuing with content-addressed blobs. No repeated branch update.

Sources: https://developers.cloudflare.com/workers/platform/limits/ ; https://developers.cloudflare.com/api/resources/workers/subresources/scripts/methods/update/ ; https://developers.google.com/youtube/terms/developer-policies/

Production remains unchanged. Need accurate final public notice/contact, actual owner-grant acceptance, verified exact Google project and fresh quota/all-client coverage, authenticated deployment access, live destination/maintenance/retention checks and independent review. Existing repository-wide CI baseline remains unresolved. The broad owner-selected GitHub token has not been changed. No real captions or release assets transferred.
