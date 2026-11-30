# Prospective simulator population and calibration contract

## Frozen scope

The [source protocol](../research/public_recurrence_source_study_precommit_20261130.json) defines the complete score, source family, role allocation, negative controls, positive stress cases and success criteria before new simulations. All119 allocated seeds are absent from the98 prior canonical project seeds. They were sampled as one ordered uniform sample without replacement from positive31-bit integers, rejecting known or duplicate entries, using the operating system random source. The first59 are calibration blocks; the remaining60 are evaluation blocks. Absence from this local ledger is not proof of global novelty elsewhere.

Training state and volume models are already fixed from spent seed3301. Their bytes and source identities are frozen. The new score is explicitly a development choice based on existing marked results: in each of twelve fixed public strata, compare45s against5/10/15/20/30/60s after the full exact phase and width search. The maximum positive difference is a target-specific dominance feature. Calibration cannot convert this into owner identification or generic algorithm detection.

## Calibration by a worst-control seed block

Let T(s,c) be the frozen score generated at seed s for control cohort c. Define B(s) as the maximum of T over all four registered negative cohorts: Poisson, fixed20, momentum and a single large slicing order. This is one deterministic seed-block value; four cohorts are not four independent seeds. If any calibration control fails or abstains, use positive infinity for the block, preserving it rather than conditioning on successful controls.

Set the threshold to the maximum B across all59 calibration seeds. A successful evaluation case triggers only when its score is strictly greater than this threshold and greater than zero; ties do not trigger. Thus an alarm in any of the four negative cohorts is bounded by the same seed's block event B(s)>threshold. A failed/abstained evaluation produces no statistical verdict and is separately reported.

[Tong, Feng and Li (2018)](https://pmc.ncbi.nlm.nih.gov/articles/PMC5804623/) explain why a held-out negative-score order statistic can control type-I risk with high probability and give59 as the minimum IID calibration size for alpha=delta=.05. Their IID assumption is not automatically valid for seed sampling without replacement. The following direct finite-population calculation is the justification used here.

## Direct finite-population bound

Fix all training/development results, executable code and the deterministic simulator environment. The population consists of M=2147483549 allowed seeds. Calibration is a uniform subset of n=59. The remaining population has M-n seeds. For alpha=1/20, set K=floor(alpha*(M-n))+1.

If more than an alpha fraction of remaining seeds have B above the sampled maximum, the calibration subset must have missed a fixed set of the K highest-scoring population seeds. A deterministic ordering within ties can only enlarge this miss event. Therefore

`P(remaining-population block false-alarm fraction > alpha) <= C(M-K,n) / C(M,n)`.

The exact rational bound for this allocation is approximately 0.048494526652, below delta=.05. The implementation must verify that exact comparison, not rely on rounded display. Infinity imputation can only raise the threshold, so it preserves this conservative implication. This is a probability over the random calibration allocation, conditional on the fixed training/development environment. It does not imply a95% probability statement about an arbitrary observed market stream, nor an FDR guarantee.

The preallocated evaluation seeds form a uniform sample without replacement from the remaining population, conditional on the calibration set. Their per-seed outcomes therefore admit exact hypergeometric intervals for the finite-population incidence at the fixed threshold. The primary negative endpoint is whether any of four negative cohorts alarms within that seed. Per-cohort and primary-positive rates are also reported, with paired seed counts and no pseudoreplication.

## Missingness, operational order and sensitivity

Each source case runs in a fresh process, with at most two processes at once. All calibration cases finish and the canonical calibration artifact is hashed before evaluation starts. The first calibration seed's four controls repeat only at the end, to check deterministic public capture and score digests; these repetitions are not additional sample units. The finite experiment permits656 original attempts plus4 dependent repeats, with no replacement seed or hidden retry.

All public features and inference are complete and hashed before private source identifiers are read for aggregate assessment. A zero-fill positive remains in the intention-to-inject denominator; an oracle-observable subset is secondary. Controlled actors exist in the single-order negative, but their existence does not make that case a positive45s recurrence. No identifiers or raw tapes are published.

The primary gate combines observed sensitivity at least.8, its one-sided95% lower bound at least.65, the primary null endpoint's one-sided95% upper bound at most.05, at least.95 scored coverage in every cohort and exact repeat hashes. Each confidence bound is a separate statement; multiple bounds are not advertised as a joint simultaneous95% guarantee. Direction and lower-quantity stress results must be shown even when they fail. Independent scientific review is still required if all numerical gates pass.

A competing rhythm can suppress a real45s component, marks may change across market regimes, and the fixed eight-minute simulator family is narrow. These limits remain even if the prospective experiment succeeds.
