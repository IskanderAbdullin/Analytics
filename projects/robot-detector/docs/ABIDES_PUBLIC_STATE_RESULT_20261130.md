# Actual public-state intensity: complete coverage, non-target likelihood gain

The registered state-model development ran at code `3caad055bc8d433642c019a79be6bf679fd601e7` using the previously captured public tapes, with **zero new engine executions**. It fitted only Poisson case 01, rejected identical case 02 as a training replay, and scored both specified cross-cohort cases over the complete fixed 360-second interval. Every event cluster and elapsed state segment was retained.

The hard negative improved more than the TWAP case. This is direct actual-engine evidence that **predictive likelihood gain is not an algorithm alarm**. The cases share spent seed 3301 and were inspected during engineering development, so the contrasts do not estimate independent detection power or false-alarm rates.

## Exact evidence

- [Development preregistration](../research/abides_state_intensity_development_precommit_20261130.json), published at `cfc7759ab41aeb2394774ec8a6b55b2056e688f3` before implementation fitting.
- [Original aggregate](../fixtures/abides_public_state_development_20261130.json), all four case outcomes, code and protocol hashes, execution times and limitations.
- [Frozen trained model](../fixtures/abides_public_state_trained_model_20261130.json), SHA-256 `1ed233d2170555853589cdb59a329d271b0d65b167b59709d1aea84bab7790f3`.
- [Model contract and reproduction command](PUBLIC_STATE_INTENSITY.md); [implementation verification](../reports/20261130-state-intensity/implementation-verification.json).
- Exact code CI: [public source tests](https://github.com/IskanderAbdullin/Analytics/actions/runs/46466561365), [provenance PR](https://github.com/IskanderAbdullin/Analytics/actions/runs/46466575641) and [provenance push](https://github.com/IskanderAbdullin/Analytics/actions/runs/46466561641) all succeeded. Local primary suite: 421 passed; complete existing provenance workflow passed separately.

The source-analysis run lasted from 16:50:59.574052 to 16:50:59.731573 UTC on 2026-11-30. Its small runtime reflects analysis of existing checked captures, not four new simulations.

## All outcomes

| Case | Role | Exact clusters / retained public prints | M0 full-window LL | State M1 full-window LL | M1 minus M0 | Outcome |
|---|---|---:|---:|---:|---:|---|
| 01 | Poisson training only | 823 / 853 | — | — | — | Fitted; no evaluation score |
| 02 | Identical source replay | 823 / 853 | — | — | — | Expected overlap abstention |
| 03 | Fixed-20 s hard negative | 737 / 894 | −213.609951280 | −204.865569694 | +8.744381585 | Dependent descriptive score |
| 04 | TWAP-45 s positive | 826 / 869 | −140.020108219 | −137.306877455 | +2.713230763 | Dependent descriptive score |

For both scored cases the retained elapsed duration is exactly 360,000,000,000 ns. M0's full-window compensator is 823. M1's compensator is 808.120733446 for the fixed-cadence case and 812.810995765 for the TWAP case. The score includes the full compensator; it is not an event-only sum.

## Training and previously unsupported states

The training global rate is 2.286111111 clusters/s. The duration-weighted two-sided relative-spread median is exactly 1/66671. Fixed state rates are:

| State | Training clusters | Training duration, seconds | Fixed clusters/s |
|---|---:|---:|---:|
| Two-sided low spread | 430 | 178.757274951 | 2.399171694 |
| Two-sided high spread | 387 | 176.787686934 | 2.194261934 |
| Bid only | 6 | 4.455038115 | 1.996612592 |
| Ask only | 0 | 0 | 2.286111111 |
| Empty | 0 | 0 | 2.286111111 |

The fixed-20 s case contains 0.007793254 seconds of ask-only exposure, a state absent from training. The preregistered pooling formula assigns the global training rate and explicitly discloses zero training exposure. No test-time refit or interval deletion occurred. The old spread-only model's four abstentions remain unchanged.

## Scientific decision

Keep state intensity as a public conditional baseline. Do not use positive M1-minus-M0 likelihood as a classifier: this hard negative has the larger gain. The next missing component is a candidate statistic for coherent recurrence, with all phase/width selection included in null calibration. Existing adjacent-gap scans can miss a sparse periodic component interleaved with frequent unrelated executions; fixing their zero-harmonic bug alone does not solve that problem.

The next registered engineering method will fold **all** exact public event times and the complete trained baseline exposure by period, search phase and a fixed width family, and report a one-sided concentration score. The current same-seed cases will remain descriptive. After that implementation is verified, a separate source protocol can allocate disjoint calibration/evaluation worlds and include Poisson, fixed-cadence and momentum backgrounds. No new source allocation is implicit in the candidate-method work.

A stale research test briefly expected exactly one replay when the registry now correctly contained two. Its failure at `cfc7759...` was retained, and the test now verifies both historical identities and the seed-3301 dependent parent. Both exact corrected provenance CI runs above passed. No scientific guard or old negative result was removed.

Physical owner count, real-market FDR, exchange-feed completeness and independent scientific acceptance remain unestablished. Master #72 remains open.
