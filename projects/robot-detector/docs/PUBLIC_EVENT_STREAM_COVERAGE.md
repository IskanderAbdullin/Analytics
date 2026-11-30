# Public event-stream coverage: source audit and age diagnostics

## Purpose and current scope

The fixed source study at `eb4107b422f1286779ce0c1b60038f866bb45d53` continues unchanged. Its ten-second quote-age limit and infinity calibration rule remain binding. Early calibration abstentions motivated a separate, explicitly post-observation development protocol, published at `7251fb1d517e8eb76fd7304374c04ed011d9d096`. The new tools do not authorize a relaxed freshness threshold or change a source-study outcome.

[The frozen separate protocol](../research/public_event_stream_coverage_audit_precommit_20261130.json) specifies full-window diagnostics, source-integrity checks and four dependent engineering replays after the original study completes. There are no newly allocated independent seeds.

## What the pinned source actually does

All source references below are fixed to ABIDES revision `ac7a2a7bf6e406cd2bbed887e22c5a5a790bb242`.

- [OrderBook publication](https://github.com/GabrieleDiCorato/abides-ng/blob/ac7a2a7bf6e406cd2bbed887e22c5a5a790bb242/abides-markets/abides_markets/order_book.py) emits sparse post-mutation snapshots. L2 captures configured depth on publication; it is not a regularly sampled heartbeat.
- [Snapshot and history memory sinks](https://github.com/GabrieleDiCorato/abides-ng/blob/ac7a2a7bf6e406cd2bbed887e22c5a5a790bb242/abides-core/abides_core/sinks/event_sinks.py) retain their accepted tuples in order. [L2 extraction](https://github.com/GabrieleDiCorato/abides-ng/blob/ac7a2a7bf6e406cd2bbed887e22c5a5a790bb242/abides-markets/abides_markets/simulation/metrics.py) transforms every returned snapshot without adding a time grid.
- [EventBus](https://github.com/GabrieleDiCorato/abides-ng/blob/ac7a2a7bf6e406cd2bbed887e22c5a5a790bb242/abides-core/abides_core/telemetry/event_bus.py) isolates a failing sink and skips later deliveries to it. Other simulation work can continue. A plausible-looking returned sequence therefore does not, by itself, rule out telemetry loss.
- [Kernel completion](https://github.com/GabrieleDiCorato/abides-ng/blob/ac7a2a7bf6e406cd2bbed887e22c5a5a790bb242/abides-core/abides_core/engine/kernel.py) drains telemetry and returns sink-failure records. The [high-level runner](https://github.com/GabrieleDiCorato/abides-ng/blob/ac7a2a7bf6e406cd2bbed887e22c5a5a790bb242/abides-markets/abides_markets/simulation/runner.py) provides a documented result-extractor extension, which can inspect those records and the terminated source state.

These code facts suggest that a long unchanged-state interval can be legitimate. They do **not** prove that a particular silent interval has complete observations. No telemetry failure is asserted to have occurred in the original study merely because the engine supports that failure mode.

## Exact age diagnostic

`inspect_quote_age` keeps the fixed analysis window and every public execution. At each time it uses the last snapshot available after the existing one-second causal lag, taking the last published snapshot when timestamps tie. It reports a cross-tabulation of observed book state and age class, with exact integer-nanosecond exposure, execution-row counts and distinct execution-timestamp counts. A print exactly at the age limit remains fresh; elapsed time after expiry is stale. Missing prior observations remain unknown. Empty, one-sided and crossed states remain visible in the accounting.

The original state projection is run separately and its original eligibility or abstention reason is retained. The diagnostic reports neither a robot decision nor a replacement eligibility rule. In particular, measuring a stale duration does not certify it as complete.

## Source-integrity extractor

The optional extractor runs after a completed pinned simulation and before any detector or private attribution. It reads only public execution price, quantity, passive-side convention, timestamps and book levels. Actor/order payload fields and message sender/recipient IDs are not needed.

It rejects a reported telemetry failure, active or undrained buffers, a wrong lifecycle or configured horizon, a runner hook, a non-L2 capture mode, the wrong depth, missing or duplicate required sinks, an execution filter without EXEC, truncated sink materialization, and a final visible book that disagrees with the last snapshot. An exhausted message queue is distinguished from an interrupted queue: the former cannot generate further events within this closed simulator without new external intervention. The replay wrapper uses fresh processes and the fixed source configuration.

The extractor independently reconstructs the **public projection** from retained sink fields, then binds its complete content hash to the exported public capture. Missing, reordered or altered exported rows fail that binding. The audit also records the session horizon and completion facts, and has a strict public-field schema and its own checksum.

This is reconciliation under the pinned engine's event-publication semantics. It is not a cryptographic attestation from an outside party, does not independently instrument every possible internal mutation, and cannot detect an unrecorded internal event solely from a self-consistent snapshot sequence. The explicit field `independent_book_mutation_completeness_attested` remains false. A future state-persistence model must name this source assumption and receive a separate prospective evaluation. Real exchange feeds require their own sequence/recovery/coverage evidence.

## Engineering replay and verification

The first original calibration seed, `1072253816`, is already observed. Exactly its four declared negative configurations are eligible for the new engineering replay; the original 660-case final report must exist first. Every replay uses a fresh process and an exclusive intent, and compares its configuration and complete public-capture hash with the original. An incomplete previous attempt becomes a retained failure without an automatic engine retry. Raw captures and worker logs stay in ignored local storage; compact outcomes may be published.

Seventeen focused source-free tests cover exact exposure boundaries, missing/stale one-sided states, tied timestamps, split prints, guarded private attributes, telemetry failures, incomplete horizons, duplicate sinks, final-book mismatch, export corruption, audit-schema tampering, original-study completion and no hidden retry. Constructed fake-engine cases are implementation tests, not actual source results. The implementation proof and full test log are in [the verification report](../reports/20261130-source-study/coverage-implementation-verification.json). Actual replay outcomes will be recorded separately after the source study completes.
