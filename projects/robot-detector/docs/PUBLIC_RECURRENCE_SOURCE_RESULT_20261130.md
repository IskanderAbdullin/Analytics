# Registered competing-recurrence source study: negative result, 30 November 2026

## Conclusion

The registered candidate fails its usefulness gate. Its prescribed calibration threshold is **positive infinity**, because at least one control abstains in 55 of the 59 calibration seed blocks. It therefore flags no evaluation case, including all 180 intended TWAP-positive cases. The zero false-alarm count is a consequence of a detector that never flags anything; it is not useful discrimination.

All **660** registered attempts completed and were retained: 236 calibration cases, 420 evaluation cases and four dependent repeats. There are **516 SCORED, 144 ABSTAIN and zero operational FAILED** outcomes. Every abstention has the original reason `STALE_BOOK_EXPOSURE`. The full-window gate, scores, allocations, infinity rule and acceptance thresholds were not changed during execution.

The project remains active and unreleased. This result rejects the tested pipeline as a useful detector under its registered source settings. It does not establish real-market robot identity, owner count, market FDR or a general impossibility of observing algorithmic patterns.

## Immutable source and execution record

- Main [protocol](../research/public_recurrence_source_study_precommit_20261130.json), published at `c1f5b98917e01b5358297b970b42bf9f54372005`: SHA-256 `85b8a6f035efe1f1d5484c320ef74b7708574a7e6cd2a26d95b5bc63bc2bcee1`.
- Separate [single-slice execution addendum](../research/public_recurrence_source_study_execution_addendum_20261130.json), published before source execution: SHA-256 `fb7d90f01c7e2e5b2ca09644b4e02396c9d4cc371328235ef24e14d41d96bb0c`.
- Exact source executable: `eb4107b422f1286779ce0c1b60038f866bb45d53`, clean detached checkout. [Public CI](https://github.com/IskanderAbdullin/Analytics/actions/runs/46475684208), [provenance push](https://github.com/IskanderAbdullin/Analytics/actions/runs/46475684272) and [provenance PR](https://github.com/IskanderAbdullin/Analytics/actions/runs/46475700138) succeeded at that exact head.
- Pinned simulator: `GabrieleDiCorato/abides-ng@ac7a2a7bf6e406cd2bbed887e22c5a5a790bb242`, with verified import origin, clean tracked sources and recorded dependency versions. Each source attempt used a fresh process; at most two ran concurrently.
- Actual source start: **2026-11-30T17:39:53.879222+00:00**; finish: **2026-11-30T18:02:32.808427+00:00**; elapsed **1358.929205 seconds**. This is measured source-study wall time, not a measurement of human-equivalent active work or summed CPU time.
- Calibration was written at **2026-11-30T17:48:05.920737+00:00**, before every evaluation intent. Its SHA-256 is `5641f4e55814fef2e28fdd061e5129e76bca45be4a73504a19dec033a0fbcdde`.
- Original full aggregate: **4,247,107 bytes**, SHA-256 **`66386bbbb2acc9f686c33126249e4bb26b1a1fe2530f32bc83055b1856739643`**. The public shards reconstruct that exact canonical aggregate, including all outcomes. [Bundle index](../fixtures/public_recurrence_source_study_20261130/index.json) SHA-256: `0aeeaca791d52bf6146d3df6d370ea52a5d3fa14718df5ff1466492efc61613d`.

The 119 randomly allocated, distinct seed blocks are now spent. The 656 original seed-by-cohort worlds are paired within seed; they are not 656 independent seed draws. The four original repeats add zero independent trials. Full captures and private worker diagnostics remain in ignored local storage.

## Evaluation outcomes

Every row below has 60 allocated seed blocks. All intended injections remain in the denominator, including unscored cases and cases where a planned execution did not fill.

| Cohort | Scored | Abstained | Failed | Flags | Cases with observed controlled executions |
|---|---:|---:|---:|---:|---:|
| poisson_noise_null | 59 | 1 | 0 | 0 | 0 |
| fixed_20s_noise_hard_negative | 7 | 53 | 0 | 0 | 0 |
| momentum_noise_hard_negative | 59 | 1 | 0 | 0 | 0 |
| single_large_slice_hard_negative | 54 | 6 | 0 | 0 | 41 |
| twap_45s_buy_1200 | 52 | 8 | 0 | 0 | 60 |
| twap_45s_sell_1200 | 47 | 13 | 0 | 0 | 60 |
| twap_45s_buy_400 | 57 | 3 | 0 | 0 | 60 |

The primary BUY-1200 cohort has controlled executions in all 60 cases, with 5–8 distinct controlled execution timestamps per case. SELL-1200 has 2–8 and BUY-400 has 4–8. Those are post-public-inference source-accounting counts, not feature inputs or physical-owner labels. The single-large-slice control produces an observed fill in 41 of 60 evaluation cases; its other 19 cases are retained.

The original numerical gates are: primary observed sensitivity at least 0.8 — **FAIL**; primary individual one-sided 95% lower bound at least 0.65 — **FAIL**; negative-family individual one-sided 95% upper bound at most 0.05 — PASS; every cohort at least 95% scored coverage — **FAIL**. The overall gate is **FAIL**.

The generic exact finite-population interval routine reports, for 0/60 flags, a central 95% interval of [0, 0.05962949126095493] and an individual one-sided 95% upper bound of 0.04870291226313456. These original outputs are retained. They are individual bounds, not simultaneous confidence across cohorts, and pertain only to the specified finite simulator seed population. Here the infinity rule makes the non-alarm output structural, so those generic intervals should not be interpreted as evidence of an effective low-false-alarm classifier.

## Calibration, recurrence and coverage diagnosis

Calibration has 178 scored and 58 abstained source cases. Its four cohort score counts are 59/59 Poisson, 6/59 fixed-20s, 58/59 momentum and 55/59 single-large-slice. Every unscored control raises its seed-block maximum to infinity; the maximum over all blocks is therefore infinity. No abstained block was removed or replaced.

The finite-population calibration argument, conditional on fixed training/code/environment and the stated seed-allocation mechanism, has the predeclared upper violation bound 0.04849452665188582 for nominal risk 0.05. It remains a simulator-population statement. It cannot turn the degenerate infinity threshold into a useful test, nor establish market FDR.

The exact age diagnostic accounts for every nanosecond of every original 360-second analysis window. It finds no missing initial lagged-book exposure in these retained captures. Fixed-20s calibration cases have 532.118864877 aggregate seconds past the ten-second age limit; fixed-20s evaluation cases have 434.483389618 such seconds. Even a small fraction of stale elapsed time can invalidate many complete windows: 53/60 fixed-20s evaluation windows abstain. The largest individual stale duration is 47.990545507 seconds in a BUY-1200 case. Nothing is trimmed to make a case eligible.

The simulator publishes book states after events rather than at regular heartbeat times. A quiet interval might represent an unchanged book, but the original high-level result did not record a telemetry-failure audit. The new [source-integrity tool](PUBLIC_EVENT_STREAM_COVERAGE.md) is separate and cannot retroactively certify all older source runs. Its planned four dependent replays compare exact original capture hashes; no silent rewrite of this study is permitted.

## Replay and evidence checks

All four original replay configurations and complete public-capture hashes match their originals, including the fixed-20s abstention and its reason. The frozen stricter repeat gate additionally requires both runs to have a score. It is therefore false for the abstaining fixed-20s pair and true for the other three. Both the exact byte equality and the original strict gate failure are reported; the gate was not changed after the result.

The local validator checked 660 original case files against the final aggregate, allocation, intent and source-code bindings. It read every retained public capture, recomputed capture summaries, reconstructed every scored summary from all retained mark/period/width search results, reproduced calibration, all evaluation decisions, exact finite-population bounds and the original repeat/overall gates. It verified that public inference was saved before the posthoc attribution checkpoint and that calibration preceded every evaluation intent. See [validation](../fixtures/public_recurrence_source_study_20261130/validation.json) and [case proof manifest](../fixtures/public_recurrence_source_study_20261130/case-proof-manifest.json).

The captures contain **651,592 public execution rows**, **611,238 distinct-nanosecond execution clusters** and **1,062,076 book rows**, including the four dependent repeats. These totals count observations, not statistical independence.

## Reproduction and review limits

From the project directory, the following reads only the published public aggregates and verifies every member hash and exact original aggregate reconstruction:

```bash
python3 -m tools.public_source_study_validation --verify-bundle fixtures/public_recurrence_source_study_20261130
```

`reconstruct_source_report` in that module rebuilds the original report from the shards. The source run itself is implemented by `tools.public_recurrence_source_study` at the exact source commit above. A separately registered, bounded independent replay can use the pinned engine and recorded environment; all such executions must remain explicitly dependent reproductions of already spent seeds.

The source-free verification at this result checkpoint has 497 passing tests. A newly constructed counterexample exposed a missing consistency check in the *separate future* coverage audit: an empty queue with a kernel time earlier than retained events could pass. The initial failure log is preserved, and runtime plus serialized-audit checks now reject such records. No source attempt used that new audit before this repair. Implementation tests, byte readback and this agent's reconciliation are not the mandatory independent scientific review.

## Next research decision

[Post-study descriptive score summaries](../fixtures/public_recurrence_completed_score_diagnostics_20261130.json) keep all abstentions explicit. Among originally eligible cases, the primary target-minus-competitor score has median 11.12958227493097; a calibration momentum control reaches 13.649113702366446. Repairing coverage alone consequently does not establish acceptable power.

The next [separately frozen development hypothesis](../research/public_gated_recurrence_development_precommit_20261130.json) retains absolute 45s concentration strength only when it exceeds every competing period in the same stratum. The motivation is that subtracting the full 15s harmonic score can compress the evidence for a genuine 45s sequence. This is development on already inspected data. It changes neither this study's decisions nor its negative conclusion. Any future confirmation must use a newly declared source-integrity contract, fixed scoring and calibration, fresh allocation and explicit handling of adaptive version selection. Master #72 and stage #97 remain open.
