# Exact paired finite-population numerical gate feasibility — 2026-12-04 UTC (#118)

Scope fixed before calculation in [#118 comment](https://github.com/IskanderAbdullin/Analytics/issues/118#issuecomment-7424979155), context `7b6357d7002b1f0f50be5eed24bee7d45d24f2a1`. Uses the current frozen 60-block evaluation acceptance vectors, not the different November 22 IID/Bonferroni power grid. No new source runs, seeds, market data, model changes or execution authorization. Hypothetical full observations, fixed score/threshold/model, simple random sampling without replacement from M=2,147,483,490 remaining registered blocks. These are conditional design calculations, not empirical power.

## Exact derivation

Let A be the population count of blocks with any of the four negative-cohort flags (paired OR), B the population count of primary positive flags, and C the intersection. Then max(0,A+B-M) <= C <= min(A,B). Sample n=60 blocks; the numerical gate requires zero negative OR flags and at least k=48 positive flags.

The exact numerator is
`sum_{i=48..60} choose(B-C,i) * choose(M-A-B+C,60-i)`;
denominator `choose(M,60)`. An impossible combination contributes zero. A successful sample must be drawn entirely from the M-A clean blocks, of which B-C are positive. Conditional on no negative flags the positive count is hypergeometric, not independent of the negative endpoint. Increasing C replaces a clean success with a clean failure at fixed clean-population size, hence the upper tail is nonincreasing by a common subset coupling. Both extreme overlaps are feasible and give sharp lower/upper joint gate probabilities. This does not assert independence within a block or multiply marginal pass probabilities. Calibration, coverage, repeat, attestation and independent acceptance are additional gates, excluded from this conditional probability.

## All 18 preregistered scenarios

Counts are floor(M times the specified rate), exact BigInt combinations and integer comparisons; displayed probabilities truncated to 12 decimals by the script, percentages below rounded. Negative rates refer to the joint OR, not each negative cohort or real-market FDR.

| Negative OR rate | Primary 80% | Primary 90% | Primary 95% | Zero-negative probability (upper ceiling) |
|---:|---:|---:|---:|---:|
| 0% | 57.6440% | 99.4319% | 99.9993% | 100.0000% |
| 0.1% | 54.1409–54.8635% | 93.6341–93.6777% | 94.1730–94.1731% | 94.1736% |
| 0.5% | 42.1007–44.9459% | 73.5876–73.7419% | 74.0256–74.0259% | 74.0261% |
| 1% | 30.6917–34.9004% | 54.3777–54.5785% | 54.7152–54.7156% | 54.7157% |
| 2% | 16.2193–20.7783% | 29.5554–29.7271% | 29.7551–29.7553% | 29.7553% |
| 5% | 2.2838–3.9500% | 4.5671–4.6069% | 4.6069–4.6070% | 4.6070% |

Exact integer inversion of choose(M-A,60)/choose(M,60) >= target:
- 80%: maximum A = 7,971,785 (0.3712151938%); A+1 fails.
- 90%: maximum A = 3,767,690 (0.1754467504%); A+1 fails.

These are necessary ceilings on negative OR rates for the indicated chance of acceptance, not sufficient conditions. Even a hypothetical primary rate of exactly 80% and no false alarms yields only 57.6440% chance of meeting the 48/60 count. A 5% scientific risk limit is not equivalent to 95% power to pass that gate. No retrospective relaxation is proposed. The original infinite-threshold study remains scientific usefulness FAIL (660 attempts, 516 scored, 144 abstain, zero flags).

## Reproduction and evidence

```
node projects/robot-detector/research/paired_finite_population_gate_feasibility_20261204.js
```

[Exact source commit](https://github.com/IskanderAbdullin/Analytics/commit/c22138620d868c0bc9e823d1231b9953fb13081e); raw Git blob `c473fe1d74e2e9e6b6f2ad445183257112b9dae1`, SHA-256 `f7c3918ece46c030f743abf311a15815d0a01a09f9555b5fc12497b5baf086d8`. Connector JavaScript runtime: 8358 assertions PASS, including 8316 exhaustive enumeration comparisons over all populations M=1..7, valid A/B/C, sample sizes and positive cutoffs. Bounds, interior overlap, zero-negative edge, exact adjacent integer limits, malformed arguments also checked. Independently executed same published source in isolated Windows 11 checkout at c221386: Node v24.21.0, exact raw blob matched, 8358 assertions, 8316 exhaustive comparisons, 18 rows, 0.3194552s observed command+output parsing, exit 0, 2026-12-04 21:41:44.448 UTC. These are not 8358 repository unit tests; no new full suite or CI claimed. Source-free deterministic cases, not original worlds.

## Chronology and next action

Request marker ~21:38 UTC (minute precision); direct cloud Git DNS failed at 21:40:22 UTC; checked both paired hosts. Selected isolated Windows Workspace with CPU 3%, free RAM 51.05%, verified exact checkout and ran standalone reference. Canonical Lab module checkout initially had newline mismatch; exact raw extraction from Git objects verified all 37 pinned blobs by 21:42:30 UTC; global Python 3.13.17 lacked jsonschema. Official Lab event to be attached only after real record/validate. Active agent time not separately measured. No source data or trading. Preserve canonical #118 next action (trusted coherent collector, external monotone pins, paired numerical and repeat gates, role/source/parent/model/score attestation). Add this hypothetical feasibility calculation to future design review, not the frozen acceptance logic. #118/#97/#72 remain open.

## Official Lab Control and published verification

Pinned Robots@41479a1114a3a55670017dad33ff5bc6e72f2434, tree d41cdd303095a59d592762bdfcd007c14959a8e4: 37/37 raw Git blobs matched after isolated extraction. Global Python lacked jsonschema; dedicated venv installed canonical requirements (jsonschema 4.26.0); a version print quoting error did not undo successful installation, `pip show` verified version. An oversized command was rejected before execution; payload was written separately and read back before official record. Canonical pre-record validate 33 events PASS, record and post-validate 34 events PASS at 21:44:17.729 UTC (exit 0). [Official event](https://github.com/IskanderAbdullin/Analytics/blob/6288dd965eab684bf65d26d4b212d5c9bce41cf9/reports/osengine-lab/events/20261204T214416653801Z-ab93c8d9-041e-4cf0-99b9-bbafeaea5f34.json), exact raw Git blob df2dddff0459b053b85f790beb91148bed0c43cf, verified via connector. Isolated Windows checkout then fast-forwarded to exact 6288dd965eab684bf65d26d4b212d5c9bce41cf9, one-file diff, same raw blob; canonical validator again 34 events PASS at 21:44:45.896 UTC, exit 0. No existing project copy or system configuration modified. This completes the independent source-free diagnostic, not #118 integration or the scientific release gate.
