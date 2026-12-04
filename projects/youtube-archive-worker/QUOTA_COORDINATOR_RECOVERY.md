# Quota coordinator — unknown-operation recovery contract

Status: design constraint for the non-deploying prototype, 2026-11-30.

## Why unknown is quarantined

The coordinator reserves the full 291-unit upper bound before any YouTube request. Once the operation transitions to `started`, the Worker may have sent one or more YouTube requests. A timeout, connection loss, worker termination, or lost response cannot prove that the upstream service did not receive or complete a request.

Therefore an ambiguous outcome is recorded as `unknown` and:

- remains charged for the full 291 units;
- retains the single global executor lease;
- is returned unchanged on an identical operation replay, including after the Pacific quota-day reset;
- blocks all other clients, even after midnight or a fresh quota snapshot;
- is never retried automatically and is never refunded by TTL, day reset, snapshot refresh, GitHub tag state, or caller assertion.

The active lease is global, not day-scoped. The operation's original Pacific quota day and request identity remain immutable.

## Allowed terminal paths

| State | Permitted transition | Evidence required |
|---|---|---|
| `reserved` | `started` | The Worker is about to make the first source request. |
| `reserved` | `closed_unused` | Positive server-side proof that no source request was initiated. Only the Worker may make this transition. |
| `started` | `success` | All source requests returned terminal responses and the source result was fully received/validated. The full reservation remains charged; only the executor lease is released. |
| `started` | `unknown` | Any ambiguous response, timeout, connection loss or interrupted execution. Full charge and lease remain. |
| `unknown` | none in this prototype | No recovery endpoint is implemented. |

A repeated identical transition is an idempotent read of the committed result. A mismatched replay is rejected. An operation ID may be replayed after midnight and still resolves to its original durable state; it does not become a new operation.

## Future recovery review — not implemented

An unknown lease may be considered for resolution only after an independent review can prove the original execution is terminal and no source request remains in flight. Evidence must be bound to the exact operation ID and include a trusted Worker execution record with the source-call sequence, terminal outcome for every attempted request, and UTC timestamps. The evidence must not contain credentials, private transcript text or unrelated user data.

- If every source request is proven complete, a future reviewed transition may settle the operation as completed, keep the full 291 units charged, and release only the executor lease. No source retry is allowed.
- If positive evidence proves the source stage never began, a future reviewed transition may close the reservation unused. A started operation cannot be refunded merely because the final response is missing.
- If execution termination or request outcome cannot be proven, the lease remains quarantined indefinitely. The safe action is to keep dispatch blocked, not to clear the lease.

A fresh Console snapshot, elapsed time, midnight reset, manual owner assertion without execution evidence, GitHub tag/release state, or a second client request is not sufficient proof. Any future recovery endpoint must be private to the Worker, owner-authorized, idempotent, evidence-bound and independently reviewed before use.

## Current implementation boundary

The current coordinator deliberately exposes no `resolve-unknown` route. It has only `/status`, `/observe`, `/reserve`, `/started`, `/success`, `/unknown` and `/close-unused`. An unknown operation therefore blocks all future work until a separately reviewed recovery design is implemented. This sacrifices availability to prevent quota overspend or duplicate source access.

## Prospective terminal metadata outcome (review candidate)

For a newly started operation only, a fully received and parsed sequence of successful owner-channel, exact-video, and caption-list responses may establish that the selected track is no longer eligible. The private Worker-to-coordinator transition records the exact ordered metadata method categories, HTTP 200 statuses, UTC start/completion timestamps and attempted units, without IDs or response payloads. It atomically records the distinct `terminal_no_content` state, keeps the full reservation charged, and releases only that operation's active lease. Identical operation replay remains terminal. A newly selected track requires a different, separately authorized exact operation; a candidate fingerprint is not authority. The one-shot GitHub claim remains before the content request, but is not created on a confirmed metadata-only mismatch. Timeouts, malformed results, interrupted/ambiguous calls and pre-existing unknown records remain quarantined. This change supplies no public recovery endpoint and does not reconstruct evidence for the December 3 historical operation. Its old unknown row, claim and charge are unchanged. Do not use this prospective behavior to relabel historical unknown without the required execution record.

Authenticated archive status also reports the active operation's SHA-256 and recorded ledger transition timestamps, including across Pacific midnight, without contacting YouTube. These are ledger facts only, not a reconstructed per-request execution journal. They cannot establish that every historical source request completed or authorize releasing an unknown lease. The deployment verifier waits for both the new code version and the complete expected health configuration to propagate, instead of accepting a stale response followed by an unchecked second read.

## Durable source-call journal (prospective candidate)

For future archive transfers the private coordinator admits each sequential source call once and persists its own UTC start marker before the Worker issues the request. After HTTP 200 and a full JSON or bounded byte read it records completion. Only fixed method categories, units, ordinal, timestamps and HTTP status are stored. A missing completion is deliberately inconclusive, including a crash after admission but before the HTTP request. No response payload, track ID, credentials or transcript enters this journal. Terminal metadata settlement must match the recorded completed sequence. Authenticated status reports these minimal facts for the active lease. Existing unknown operations have no retroactive journal and cannot be released through this change. Bootstrap behavior is unchanged. No public recovery RPC or refund is introduced.


## Bounded second destination candidate (prospective only)

Generation two requires explicit short-lived administrative authorization of the exact new request plus the previous operation ID and exact prior draft digest (or verified absence). The private coordinator performs a read-only check for a previously proven terminal_no_content operation, same project and full charge, and no active lease. An unknown operation cannot satisfy this check and no recovery transition is added. The existing immutable generation-one claim must be present, and a retained generation-one draft must be exact, empty and in intent state; otherwise no source reservation is allowed. Generation two has its own fixed immutable claim and draft; the original claim is not deleted or reused. No third generation or bulk acquisition is authorized. Maintenance processes each fixed generation using existing retention/consent and identity checks, does not renew the heartbeat on any error, and still attempts cleanup of the other exact generation if one fails. Explicit owner purge accepts a generation selector; without it, two drafts remain ambiguous. No production activation or retrospective evidence is implied by this candidate.
