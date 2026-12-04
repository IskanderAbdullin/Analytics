# All-event phase concentration against fixed conditional exposure

The [development protocol](../research/public_phase_concentration_development_precommit_20261130.json) was published at `43001ac98ff43a5b0984b3efe470106526f6de3f` before implementing or scoring this method. The method searches a sparse periodic component among interleaved public executions. Its output is a candidate concentration statistic, with explicit cycle diagnostics. It is not a calibrated probability or an algorithm alarm.

## Why a new statistic

The [actual state-model contrast](ABIDES_PUBLIC_STATE_RESULT_20261130.md) gives a larger predictive likelihood gain to fixed-20 s background than to the TWAP-45 s case. That gain cannot classify the target. Existing adjacent-gap scans also require the periodic events to be adjacent in the complete tape. A sparse regular component can be separated by many unrelated executions, so all exact event times must contribute to the new search.

The period family remains 5, 10, 15, 20, 30, 45 and 60 seconds from the existing project. Pulse widths are fixed at 1, 10, 100, 250 and 500 milliseconds. Source timestamps are never rounded to these widths. The baseline uses the frozen training model's relative state intensities, including fresh one-sided/empty states, over the complete fixed 360-second interval.

## Working score and selection

For a period `P`, integer-nanosecond phase `phi` and width `w`, pulses occupy the half-open circular interval `[phi, phi+w)` modulo `P`. Let `N` be the full-window number of exact execution clusters, `k` the number inside pulses, and `q` the fraction of integrated baseline intensity inside pulses. The one-sided working deviance is:

```text
2 * [k*log(k/(N*q)) + (N-k)*log((N-k)/(N*(1-q)))]
```

It is zero when `k/N <= q`, with `0*log(0)=0`. The total event count is conditioned/profiled out; the trained relative state intensities remain unchanged. This is the profile likelihood contrast for different inside/outside multipliers under a working point-process model. No chi-square significance, exchangeability or true Poisson source is assumed by the report.

Every phase and the entire fixed width family participate in selection. The report preserves the best phase for **every width and period**, then the selected width per period. A future empirical calibration must repeat that complete selection on every null world. Selecting a favorable width only on the observed case would be invalid.

## Exact phase optimization

Baseline exposure is folded onto `[0,P)`. Each constant-rate time segment contributes its complete cycles to every phase and its residual interval to one or two circular pieces. The stored floating-point rates are converted to their exact binary integer ratios; all folded prefix masses are then integers on a common scale. This avoids cancellation when a one-nanosecond pulse is subtracted from a large cumulative integral. Folding conserves total baseline mass exactly relative to the frozen stored rates.

An exhaustive loop over billions of nanosecond phases is unnecessary. Event counts change only at the integer positions on either side of a pulse boundary crossing an event residue. Pulse exposure is linear between folded-exposure breakpoints and those breakpoints shifted by the width. When the count is fixed and exceeds its baseline expectation, the score increases as pulse exposure decreases. The global integer-phase maximum therefore occurs among those endpoints/kinks and the circular cut. The implementation evaluates that complete finite set, not a coarse selected phase grid.

Transcendental log scores use ordinary floating-point arithmetic. Numerical ties within an absolute score tolerance of `1e-12` choose the smaller width and then the smaller phase. The report keeps the actual maximum score and the selected phase's score separately. Integer counts and exposure masses are exact; the tie tolerance is fixed before source scoring.

Verification compares the optimizer with every integer phase on 70 deterministic small clocks, including varying intensities, partial cycles, wrapping, half-open boundaries and zero events. A separate direct time-domain sum checks every folded pulse mass. Hand-calculated likelihood and scale-invariance tests cover the working statistic.

## Concentration is not sufficient recurrence evidence

A single transient burst can concentrate strongly at some phase of several periods. The report therefore retains occupied pulse-cycle count, largest cycle's cluster count/share, and the number of pulse cycles intersecting the observed interval. A constructed single-burst control deliberately produces a large score with only one occupied cycle. Its existence is a limitation, not a test to hide or a detector success.

No recurrence verdict is created from the cycle diagnostics in this development protocol. A future alarm rule must specify its recurrence requirement and evaluate burst, fixed-cadence and momentum alternatives. The current target-specific next hypothesis is a 45-second component against stated non-target backgrounds; a claim to identify every algorithm or physical owner is unsupported.

## Source binding and reproduction

The frozen model is read only with its expected digest, canonical bytes, exact field allowlist and validated training-count binding. Training replay exclusion checks world key, full marked capture digest and projected-feature digest. Original public print/quantity totals remain separate from exact cluster count; splitting an identical-time fill does not increase the statistic.

From the project root:

```sh
python -m unittest discover -s tests -p 'test_public_phase*.py' -v
python -m tools.public_phase_development \
  --capture-root data/raw/capture-replay-20261130 \
  --output-root data/raw/phase-concentration-development-20261130
```

The command uses the four already registered captures. Case 01 is training and is not scored; case 02 must be rejected as its identical replay; cases 03/04 remain dependent descriptive contrasts. A new output directory is required, all outcomes are retained, and no simulator or source seed is allocated. Full scans and any abstentions are reported separately after execution. Real-market FDR and physical owner identity remain unknown.
