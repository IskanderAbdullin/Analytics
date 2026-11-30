# Complete-time public book-state intensity

This descriptive model extends the supported public covariates after the [actual capture replay](ABIDES_PUBLIC_CAPTURE_RESULT_20261130.md) showed that all legacy spread-only windows contain one-sided books. The [development protocol](../research/abides_state_intensity_development_precommit_20261130.json) was published at `cfc7759ab41aeb2394774ec8a6b55b2056e688f3` before fitting or scoring the new model. The coverage outcomes had already been inspected, so this is explicitly post-capture development, not a confirmatory test.

## Observation contract

The input is a checked full public capture and a source-world key bound to the simulator revision, configuration digest and seed. Public labels are only display names. Every analysis execution row remains accounted for; the point-process event unit is a unique exact-nanosecond execution cluster. Such a cluster is not an owner or parent order.

Each returned book state is available after the unchanged 1 s lag. The last returned snapshot at an identical time is used only after that lag; the full source artifact retains the intermediate rows. The complete fixed elapsed interval is tiled into segments. Missing initial exposure, quote age above 10 s anywhere within a segment, and locked/crossed books cause abstention. Freshness is checked before classifying the book, so an old empty book cannot conceal a stale-data interval.

Fresh observed states are:

1. Two-sided, low relative spread.
2. Two-sided, high relative spread.
3. Bid side only.
4. Ask side only.
5. Empty on both sides.

The two-sided split is the duration-weighted training median of `(ask - bid) / (ask + bid)`, represented as an exact rational. Values equal to the median go to the low state. Only two-sided elapsed time contributes to this median. All states contribute to rates and full-window likelihood. No execution or interval is dropped to make spread defined.

## Fixed training rule

Let `N` be the total training cluster count and `T` the full training duration in seconds. The global baseline is `lambda0 = N / T`. For state `s`, let `Ns` and `Ts` be its training cluster count and elapsed seconds. The model uses:

```text
lambda_s = (Ns + 10 * lambda0) / (Ts + 10)
```

The 10-second pooling strength is fixed in the protocol. It shrinks sparse state estimates toward the global training rate. A state with zero training exposure uses that global rate, and the report discloses the absence of training exposure. This is a regularized descriptive estimate; no posterior probability, uncertainty calibration or true Poisson data-generating process is claimed.

Training requires at least one cluster and some two-sided spread exposure. A zero-event evaluation window remains valid and contributes its complete negative compensator. Model parameters are checked against their recorded training counts and durations; parameter corruption and nonfinite rates cause abstention.

## Evaluation and identity

Both models are frozen before the contrast. For either intensity, log likelihood is the sum of log intensity at every event cluster minus the integral of intensity over the **entire** interval. M1 integrates each known state, including one-sided and empty periods. The evaluation cannot change the training median, rates, pooling strength, interval or lag.

Training/evaluation overlap is rejected using three separate bindings: source-world key, full public content SHA-256 and model-feature SHA-256. Relabelling a replay does not create a new observation. Changing only size/price/side marks can change the full capture digest while leaving timing/book-state features identical; the feature binding still rejects that replay. Same-seed cross-cohort comparisons can have distinct captures but remain statistically dependent. The wrapper reports that limitation explicitly.

`model_parameter_sha256` is the digest of the exact canonical `trained-model.json` bytes. A report retains per-state training and evaluation counts/durations, original execution rows/quantity, exact cluster counts, both full compensators, both likelihoods and their difference. It exports no raw tape or private IDs.

## Registered development command

From the project root, with the existing locally captured files:

```sh
python -m unittest discover -s tests -p 'test_public_abides_state*.py' -v
python -m tools.public_abides_state_development \
  --capture-root data/raw/capture-replay-20261130 \
  --output-root data/raw/state-intensity-development-20261130
```

The output directory must be new. The runner validates the committed source-aggregate hash and every full capture hash, records an intent, fits case 01 and persists the model before evaluating the three specified contrasts. Case 02 must abstain as the identical training-world replay. Cases 03/04 are dependent descriptive contrasts. All outcomes, including training or evaluation abstentions, are retained. This command starts no simulator and allocates no additional seed.

The tests cover a hand-calculated full-window likelihood, training-only parameters, complete one-sided exposure, empty-state freshness, unknown initial state, crossed-book rejection, zero-event compensators, exact nanoseconds, split-fill invariance, replay binding and failed-case accounting.

## Scientific limit

A gain in predictive likelihood measures a better description of these observed execution timings. It is not a robot alarm, a causal explanation or a physical owner count. The hard negatives may also gain likelihood. A useful detector still needs a separately specified candidate statistic, null calibration and disjoint evaluation with appropriate world-level uncertainty. Existing legacy-model failures and all negative results remain part of the evidence.
