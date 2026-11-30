# Exact phase concentration on actual public captures: a non-target dominates

The published exact phase search completed at code `72717a29c09dc946e5d39376691bd656158f1272`. It retained all four registered outcomes: training case 01 was not evaluated, the identical replay case 02 was rejected, and both dependent source contrasts were scanned over every registered period and width. There were **zero new engine executions and zero independent evaluation worlds**.

The fixed-20 s hard negative has a 45 s concentration score **208.306432701**, versus **16.906642533** for the TWAP-45 s case. The negative's selected pulse occupies only three cycles, and one of these contains 68.18% of its matching clusters. At its own 20 s period the same background occupies every one of the 18 observed cycles and has score 3116.248046221. These are observable periodic features; they do not identify the injected strategy or an owner.

## Evidence and all period maxima

- [Original unchanged aggregate](../fixtures/abides_public_phase_development_20261130.json), SHA-256 `1a83af946915324295ac6dac7f9a732d204a1bc56ddbb2dbcf43f8fca050f73d`.
- [Prior development plan](../research/public_phase_concentration_development_precommit_20261130.json), published at `43001ac98ff43a5b0984b3efe470106526f6de3f` before implementation and source scoring.
- [Exact algorithm](PUBLIC_PHASE_CONCENTRATION.md), including every width's result and numerical tie policy.
- [Public source CI](https://github.com/IskanderAbdullin/Analytics/actions/runs/46469448097) and [provenance CI](https://github.com/IskanderAbdullin/Analytics/actions/runs/46469460720) succeeded at the exact executable commit. Local suite: 437 tests passed, including exhaustive integer-phase comparison in 70 small-clock scenarios.

| Case | Period, s | Maximum working score | Selected width, ms | Pulse clusters | Conditional expected clusters | Occupied pulse cycles | Largest cycle share |
|---|---:|---:|---:|---:|---:|---:|---:|
| case-03 | 5 | 1942.104352494 | 250 | 479 | 36.845102 | 30 | 0.062630 |
| case-03 | 10 | 2494.987952368 | 250 | 468 | 18.507716 | 19 | 0.064103 |
| case-03 | 15 | 575.580736838 | 250 | 163 | 12.268786 | 10 | 0.184049 |
| case-03 | 20 | 3116.248046221 | 250 | 467 | 9.362383 | 18 | 0.064240 |
| case-03 | 30 | 764.289269590 | 250 | 159 | 6.125178 | 6 | 0.188679 |
| case-03 | 45 | 208.306432701 | 100 | 44 | 1.619608 | 3 | 0.681818 |
| case-03 | 60 | 978.433196101 | 250 | 159 | 3.076733 | 6 | 0.188679 |
| case-04 | 5 | 17.875288837 | 1 | 4 | 0.164514 | 4 | 0.250000 |
| case-04 | 10 | 15.761068873 | 1 | 3 | 0.082157 | 3 | 0.333333 |
| case-04 | 15 | 18.116666100 | 1 | 3 | 0.054982 | 3 | 0.333333 |
| case-04 | 20 | 19.823636794 | 1 | 3 | 0.041179 | 3 | 0.333333 |
| case-04 | 30 | 14.131123059 | 10 | 4 | 0.269666 | 3 | 0.500000 |
| case-04 | 45 | 16.906642533 | 10 | 4 | 0.186719 | 4 | 0.250000 |
| case-04 | 60 | 16.060344680 | 1 | 2 | 0.013379 | 2 | 0.500000 |

All 70 period/width results across both contrast cases remain in the aggregate. Selected maxima are descriptive search outcomes, **not p-values**. The full 360-second causal exposure remains in every calculation; no one-sided book interval was dropped. The analysis ran from 17:06:11.484965 through 17:06:12.499132 UTC on 2026-11-30.

## Interpretation and route revision

The result falsifies using the largest unqualified phase concentration as a TWAP alarm on this development pair. Narrow chance alignments and heavily populated cycles can dominate a sparse periodic component. The explicit single-burst unit control also attains a high raw concentration with only one occupied cycle. A later independent calibration could control false alarms for this statistic, but calibration alone cannot guarantee useful sensitivity.

Static inspection of the pinned engine shows that the slicing agent schedules its next wakeup from the **spread-response time plus the configured frequency**, rather than from an immutable absolute grid: [base execution agent at the pinned source](https://github.com/GabrieleDiCorato/abides-ng/blob/ac7a2a7bf6e406cd2bbed887e22c5a5a790bb242/abides-markets/abides_markets/agents/base_execution_agent.py). Accordingly, a configured 45 s wake interval does not by itself imply identical public execution phase. A post-result paired public-tape comparison found 34 newly appearing timestamp clusters in the analysis window; these are counterfactual differences, **not 34 identified target executions**. Their phase pattern motivated checking a wider pulse family already frozen in the original scan. Private actor identities were not read for this comparison.

The next engineering method will combine predeclared public cluster-volume/side strata, learned only from case 01, with a minimum of four occupied cycles and a largest-cycle share at most one half. These are new development choices after observing this failure. They will be frozen in a separate protocol before marked scoring. Every stratum and width remains reportable, and future null calibration must repeat the entire selection. No new source seeds are allocated yet, and the independent release gate remains open.

Real-market FDR, physical identities, general algorithm detection and scientific release are not established by these dependent comparisons.
