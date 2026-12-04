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


## One-time owner-approved legacy deferral (v0.2.10)

The owner explicitly elected to defer the single historical legacy incident after review of actual unsampled aggregate provider metrics. This is an availability decision under residual uncertainty, **not** a proof of the exact source sequence or a successful/unused operation. The default unknown recovery contract remains in force for every other operation. A versioned migration runs only while dispatch is explicitly disabled, only for an expired prior-day attested legacy archive reservation with an empty source journal, and only when a sealed SHA-256 binding of its operation digest and immutable ledger facts matches the approved incident. It atomically adds a separate immutable deferral audit row and releases just the matching singleton lease. It never rewrites or refunds the original unknown record, never exposes a generic resolution route, and never initiates a source request or transfer. Repeat migration and old operation replay cannot reacquire the lease or replay the old request. A new operation still requires fresh quota attestation, exact activation, owner consent, and every existing dispatch/destination gate. The skipped video is not a new pilot candidate unless later specifically reviewed. The original incident remains open for investigation. The authenticated status shows deferral evidence without raw operation IDs.


## Next short pilot (v0.2.11 candidate)

The original 18-second historical video remains deferred and may not be replayed. A new exact generation-two administrative authorization may specify expectedDurationSeconds=23 for the distinct next public native Russian ASR candidate. No caller field or arbitrary duration accepted; absent the administrative field the old exact 18-second guard remains. The live owned public video metadata must match the approved duration and the exact track must match before any claim or caption content request. For a completely read and journaled owned public video whose valid duration differs, return a separate public_pilot_duration_changed terminal metadata outcome, with only completed channels and videos journal steps; keep the full 291-unit charge and release the lease without any caption list, content request or destination claim. Malformed, ambiguous, identity or privacy mismatches remain fail-closed. The original deferral audit and other quota/authorization gates are unchanged.
