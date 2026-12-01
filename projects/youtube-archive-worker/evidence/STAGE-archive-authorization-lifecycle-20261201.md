# Authorization lifecycle bounded pilot — 2026-12-01

Base 200fc8be6bcd695f56b2fd046bd81f6c0c7f84b6. Source-only candidate in existing PR #102; no production operations.

- Force a successful Google refresh for one-shot dispatch, even when cached access token remains valid. Store only server-observed validity timestamp in the existing consent DO, not a second refresh-token copy. Missing/stale validity prevents pilot creation; scheduled maintenance can purge expired validity. Pilot hard expiry at most seven days (and never extends original source expiry), cleanup starts one day earlier, even if consent storage is unavailable. This bounded pilot is not the bulk refresh implementation.
- Separate explicit Google project authorization revoke tool with destructive hint and clear shared-project warning; authenticated owner only, exact confirmation, durable project-wide local stop before the fixed official Google revoke call, no token output. Pending/unknown is non-replayable and blocks new grants pending reconciliation; confirmed revoke invalidates earlier consents, subsequent fresh explicit acceptance can start a new grant. No actual upstream revocation, no changes to T-Invest or other clients. Review the owner-confirmation boundary, collateral effects and recovery before production.
- Existing policy publication and all-client dispatch gate remain fail closed. OAuth bootstrap owner verification consumes bounded YouTube calls outside the one-shot reservation; full project-level coverage must be independently reviewed, including this entrypoint. No assertion that T-Invest's registered client uses YouTube or that today's zero displayed usage proves exclusion.
- Public notice candidate must describe project-wide revocation and shortened pilot retention before deployment.

Local exact source-only Node 24.21.0 full suite: 113/113 PASS, 0 fail/skip; observation 2026-12-01T17:30:05.930Z. Real local bundled workerd: 13/13 checks including validity receipt, project-wide stop, unknown revocation persistence across restart, quota and consent persistence; 17:28:43.753Z. Actual public PR CI pending at this record. Synthetic Google/GitHub responses only, no real captions. Full review not performed by author.

Official references:
- https://developers.google.com/youtube/terms/developer-policies/ (III.D.1.c, III.D.3 and III.E.4).
- https://developers.google.com/identity/protocols/oauth2/web-server#tokenrevoke (revocation can affect all OAuth clients in the project).

Keep deployment and dispatch disabled until applicable independent review, actual client coverage and owner grant/notice/maintenance conditions are verified.
