# Public marked recurrence: a development candidate

This extension searches repeated public execution patterns using exact timestamps, aggregate cluster volume and public aggressor side. The [development protocol](../research/public_marked_recurrence_development_precommit_20261130.json) was published at `443d8c1a6646eff6aa3dc8839e7d47ac3a7da9fa` before this implementation or marked-source scoring. It was chosen after the preceding unmarked phase failure, so the existing source contrasts remain development evidence.

## Public marks and training boundary

Every distinct exact-nanosecond execution cluster receives the sum of its public print quantities. A cluster is BUY or SELL only when all its prints agree; mixed-side clusters appear only in ANY-side strata. This unit is an observable same-time aggregate, not an identified parent order or trader. Splitting a print into smaller same-time, same-side fills with conserved total volume leaves the modeled marks unchanged.

The training-only mark model records nearest-rank volume quantiles q90 and q99, the observed maximum, the training count and the exact existing state-model/source bindings. Four volume filters (all, at least q90, at least q99, greater than training maximum) cross with ANY/BUY/SELL to create twelve named strata. All twelve remain in the report even if some choose identical timestamps. Empty strata return an explicit zero candidate score. Invalid source, stale exposure or training replay causes ABSTAIN.

Neither volume cutoffs nor the fixed conditional state-intensity shape are refitted to an evaluation capture. The common temporal intensity shape across mark strata is a working baseline, not an established generative model. Statistical calibration must therefore use separate actual source controls and repeat the complete mark/phase/width selection.

## Exact constrained phase search

The existing count deviance and exact folded exposure remain unchanged. A phase receives that score only if its matching clusters occupy **at least four pulse cycles**, with **no one cycle containing more than half** of those clusters. Other phases receive zero. The constraints apply during maximization; discarding only an unconstrained winning phase would miss a weaker eligible recurrent pattern.

Within an interval between event-entry/exit phase boundaries, pulse membership and cycle counts are constant. Between exposure breakpoints the pulse mass is linear. The upper-tail score decreases with pulse mass at fixed counts, so its maximum lies at a boundary already included in the exact search. Ninety deterministic tiny-clock cases are checked against complete integer-phase enumeration, including the recurrence constraints and changing exposure.

Every period in 5/10/15/20/30/45/60 seconds and every width in 1/10/100/250/500 milliseconds is retained. Selection uses the largest score, then smaller width, earlier registered stratum and smaller phase, with absolute numerical tolerance 1e-12. The selected actual score is compared against the global maximum to prevent accumulated tolerance across successive selections.

## What the recurrence constraint does and does not establish

A single short burst cannot satisfy four occupied cycles. A burst plus isolated events in other cycles can still pass: the optimizer may clip the burst and retain a less concentrated eligible subset. An initial unit assertion incorrectly expected every phase in such a constructed tape to score zero. Complete enumeration showed a valid weaker recurrent subset with score 3.452184869; the test now checks the actual specified per-pulse share rule and compares it with the stronger unqualified burst score. The [initial failure log](../reports/20261130-marked-recurrence/initial-tests.log) is retained, and the implementation rule was not changed to fit that assertion.

This remains a candidate feature, not a probability, physical-owner result or generic bot label. Chance alignments, periodic backgrounds, high-volume bursts, adverse coverage and domain changes still require explicit evaluation. A source calibration study must account for all twelve strata, all declared widths and the phase optimization, with disjoint training/calibration/evaluation worlds.

## Reproduction

Source-free verification:

```sh
python3 -m unittest discover -s tests -p 'test_public_marked*.py' -v
```

Registered dependent analysis, only after the implementation is committed:

```sh
python3 -m tools.public_marked_recurrence_development \
  --capture-root data/raw/capture-replay-20261130 \
  --output-root data/raw/marked-recurrence-development-20261130
```

The command writes exclusive intent/model/outcome files, fits marks only on case 01, requires replay case 02 to abstain, and retains cases 03/04 without selecting a replacement. It starts no engine and allocates no new source seed.
