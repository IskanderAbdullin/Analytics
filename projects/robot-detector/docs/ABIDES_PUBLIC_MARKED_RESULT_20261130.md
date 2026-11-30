# Actual public marked recurrence: stronger target feature, stronger background remains

The precommitted marked method ran on the saved dependent captures at `db888cd6c5af9a8957488b362dc91f20c12d34a3`, from 17:18:16.653995 through 17:18:24.581058 UTC on 2026-11-30. No new engine or independent source world was used. Training case01 fitted public volume cutoffs; identical case02 was rejected; both other cases retained every declared mark/period/width result.

The 45s score remains larger for fixed20 background (**194.080715688**) than for TWAP (**37.879529773**). Marks make a six-cycle BUY/high-volume component visible in the TWAP case, but multi-cycle support alone does not suppress the background's aliased45s feature. This result does not validate a detector.

## Evidence

- [Original complete aggregate](../fixtures/abides_public_marked_development_20261130.json), SHA-256 `3dd5df205b0bbc1b9d6d73db184675b8e4ffd975ef279286d0b534a1b83a5171`; all840 mark/period/width outcomes across two cases.
- [Frozen training-only mark model](../fixtures/abides_public_mark_trained_model_20261130.json), SHA-256 `4ff606ae3e1b79c86f716a1efc54445fd7563e36baed1de15eb6d93f28ff07f6`.
- [Protocol](../research/public_marked_recurrence_development_precommit_20261130.json) published at443d8c1 before implementation/scoring; [algorithm and source-free verification](PUBLIC_MARKED_RECURRENCE.md),451 tests passed before source scoring. Exact code [public CI46471749748](https://github.com/IskanderAbdullin/Analytics/actions/runs/46471749748) and [provenance CI46471769567](https://github.com/IskanderAbdullin/Analytics/actions/runs/46471769567) succeeded.

Train case01 has823 clusters: q90 quantity109, q99 quantity281, maximum1069. These are observable aggregate same-time volumes, not parent-order sizes. Model source and state-model bindings remain explicit. Zero-event mark strata remain present as zero scores; no training-only or failed case is relabeled as an evaluation success.

| Case | Period,s | Maximum working recurrence | Selected stratum | Width,ms | Pulse/all stratum clusters | Occupied cycles | Largest cycle share |
|---|---:|---:|---|---:|---:|---:|---:|
| case-03 | 5 | 1942.104352494 | ALL:ANY | 250 | 479/737 | 30 | 0.062630 |
| case-03 | 10 | 2494.987952368 | ALL:ANY | 250 | 468/737 | 19 | 0.064103 |
| case-03 | 15 | 575.580736838 | ALL:ANY | 250 | 163/737 | 10 | 0.184049 |
| case-03 | 20 | 3116.248046221 | ALL:ANY | 250 | 467/737 | 18 | 0.064240 |
| case-03 | 30 | 764.289269590 | ALL:ANY | 250 | 159/737 | 6 | 0.188679 |
| case-03 | 45 | 194.080715688 | ALL:ANY | 250 | 56/737 | 4 | 0.500000 |
| case-03 | 60 | 978.433196101 | ALL:ANY | 250 | 159/737 | 6 | 0.188679 |
| case-04 | 5 | 22.921430961 | ALL:SELL | 1 | 4/432 | 4 | 0.250000 |
| case-04 | 10 | 16.231128408 | ALL:BUY | 10 | 5/394 | 5 | 0.200000 |
| case-04 | 15 | 24.998841063 | AT_LEAST_TRAIN_Q90:BUY | 100 | 6/46 | 6 | 0.166667 |
| case-04 | 20 | 16.539982549 | ALL:BUY | 10 | 4/394 | 4 | 0.250000 |
| case-04 | 30 | 14.229160319 | AT_LEAST_TRAIN_Q90:SELL | 500 | 6/48 | 5 | 0.333333 |
| case-04 | 45 | 37.879529773 | AT_LEAST_TRAIN_Q90:BUY | 100 | 6/46 | 6 | 0.166667 |
| case-04 | 60 | 16.660228368 | AT_LEAST_TRAIN_Q90:SELL | 250 | 4/48 | 4 | 0.250000 |

The fixed20 selected45s pulse now has four occupied cycles with exactly half its clusters in one cycle. The earlier largest-pulse rule was enforced correctly; it is simply not enough for specificity. At20s, the background's score3116.248046221 is much stronger. The TWAP q90-BUY stratum has45s score37.879529773 and15s score24.998841063, consistent with a competing-period comparison being a useful next development choice. This choice uses observed development evidence and is not described as a blind discovery.

## Next prospective question

Freeze one target45s dominance statistic: within each predeclared mark stratum subtract the largest competing-period score from its45s score, truncate at zero, then maximize over the twelve strata. This comparison may hide a weaker coexisting45s component when another rhythm dominates; that is an explicit sensitivity limit. It asks about a specific observable recurrence family, not generic automation or identities.

The next [source protocol](../research/public_recurrence_source_study_precommit_20261130.json) separately reserves59 calibration and60 evaluation seed blocks before new source generation. Four non-target cohorts include Poisson, fixed20, momentum and one large isolated slicing order. Evaluation also includes baseline BUY1200, SELL1200 and weaker BUY40045s schedules. Complete public inference precedes private posthoc aggregate attribution. The calibration maximum is frozen before any evaluation source case. Every error, miss and abstention remains in its assigned cohort.

A whitespace-only blank-line-at-EOF warning in the retained initial unit-failure log was inadvertently allowed through the implementation publication wrapper. The log terminator is corrected in this result checkpoint; no executable code, frozen method or scientific outcome changes. Publication orchestration now checks the exit code before creating a remote tree.

No scientific release, real-market FDR or physical-owner inference follows from these development results. Master#72 and stage#97 remain open.
