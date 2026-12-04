# Independent retained evaluation reconciliation — 2026-12-04 (#118)

## Scope and provenance

Independent source-free reconciliation of the **retained** November 30 experiment, not another simulation or an assertion that the stored score generation is correct. Prospective scope: [#118 comment](https://github.com/IskanderAbdullin/Analytics/issues/118#issuecomment-7418798211). Pinned research input commit [5980b0237b1e058fd02220ea4037aace65c3b9cc](https://github.com/IskanderAbdullin/Analytics/commit/5980b0237b1e058fd02220ea4037aace65c3b9cc), original source code eb4107b422f1286779ce0c1b60038f866bb45d53. Original frozen outcomes were not altered. Existing full validator, [toy numerical acceptance vectors](ABIDES_EVALUATION_ACCEPTANCE_VECTORS_20261204.md) and [strict-repeat reference](ABIDES_STRICT_REPEAT_GATE_REFERENCE_20261204.md) are separate. This step checks the actual evaluation decision/rank artifacts, not repeat semantics or a new production verifier.

The independent implementations checked 18 SHA-256-pinned files: protocol, addendum, index, summary, five calibration and nine evaluation shards. The 15 indexed members' byte counts matched. Protocol SHA 85b8a6f035efe1f1d5484c320ef74b7708574a7e6cd2a26d95b5bc63bc2bcee1; addendum fb7d90f01c7e2e5b2ca09644b4e02396c9d4cc371328235ef24e14d41d96bb0c; index 0aeeaca791d52bf6146d3df6d370ea52a5d3fa14718df5ff1466492efc61613d. The index binds the original aggregate SHA 66386bbbb2acc9f686c33126249e4bb26b1a1fe2530f32bc83055b1856739643.

## Executed result

All 236 calibration and 420 evaluation outcomes matched exact seed/cohort/phase/case allocation and original code/protocol/addendum pins. The 59 calibration and 60 evaluation seed labels are disjoint. Recomputed all 59 calibration maxima from the actual retained rows: **55 infinite** (one or more unscored negatives), four finite (12.129446126895154, 3.0594245118679453, 0, 5.437315268705056). The overall threshold is positive infinity.

Every one of **335 scored evaluation cases** matched its stored strict decision, inclusive rank numerator and denominator, rank fraction and decision scope. All 85 unscored evaluation cases lack a candidate score and decision; they are not classified as target absent. Zero flags. The rank numerator distribution (denominator 60) is:

| Numerator | Count |
|---:|---:|
| 56 | 57 |
| 57 | 69 |
| 58 | 39 |
| 59 | 67 |
| 60 | 103 |

This independently demonstrates that infinity suppresses alarms but does not make every scored rank identical. These ranks are marginal descriptive diagnostics, not real-market probabilities.

| Evaluation cohort | Scored / 60 | Abstained | Controlled executions observed | Flags |
|---|---:|---:|---:|---:|
| Poisson noise null | 59 | 1 | 0 | 0 |
| Fixed-20s hard negative | 7 | 53 | 0 | 0 |
| Momentum hard negative | 59 | 1 | 0 | 0 |
| Single-large-slice hard negative | 54 | 6 | 41 | 0 |
| TWAP 45s buy 1200 | 52 | 8 | 60 | 0 |
| TWAP 45s sell 1200 | 47 | 13 | 60 | 0 |
| TWAP 45s buy 400 | 57 | 3 | 60 | 0 |

No FAILED evaluation rows. All seven summaries and the joint negative endpoint agree exactly with the retained summary, including coverage and posthoc observed-controlled-execution counts. Joint negative incidence is the logical OR over four negatives per seed, 0/60, not 0/240. At remaining population M=2,147,483,490 and n=60, exact zero-count hypergeometric tail inversion with adjacent integer checks gives central 95% upper endpoint 128,053,348/M = 5.962949126%; one-sided 95% upper endpoint 104,588,700/M = 4.870291226%. They answer different questions; neither is a real-market FDR estimate.

Original gate reproduced: joint negative upper bound PASS, primary observed sensitivity FAIL (0/60), primary lower bound FAIL, coverage FAIL (four cohorts below 57/60). Existing separate strict repeat gate remains FAIL (3/4 strict scored repeats); original 660-attempt negative result and scientific usefulness FAIL unchanged.

## Reproduction and controls

Standalone Python reference [evaluation_retained_reconciliation_20261204.py](../research/evaluation_retained_reconciliation_20261204.py), [published code commit](https://github.com/IskanderAbdullin/Analytics/commit/eea186fb796107c426efc2e487bb47f990218dce). Exact LF code SHA-256 4e079bd4f20146abaa783844b70c8efd4a1192b38d68ac9d9e7174c7d5605964, Git blob c2ab637b5c5628e535600dc7b2be6e93e566dfcb.

```
python projects/robot-detector/research/evaluation_retained_reconciliation_20261204.py
```

- Connector JavaScript independent implementation: 18 file hashes, 2 SHA known-answer vectors, 9 deterministic control groups passed; all observed outputs above checked.
- Separate Windows 11 clean checkout at input commit 5980b0237b1e058fd02220ea4037aace65c3b9cc, Python 3.13.17: exact LF Python reference ran with exit 0 at 17:24:44.9376737 UTC; all 18 file checks, 335 scored decisions/ranks, and 9 controls passed. First CRLF source version also passed, then normalized to LF, reran and compared exact published Git blob to local blob. No pooling of the two runs as independent market trials.
- Controls: strict above, inclusive tie, infinity rank distinction, zero score, maximum zero rank, missing row, duplicate row, foreign phase, unscored row carrying decision. Exact adjacent integer bounds are independently verified for observed zero endpoints; the standalone reference intentionally rejects nonzero observed endpoints rather than pretending to implement general inversion.

## Boundaries / next action

No new simulator seeds, market-data reads, source attempts, orders, controller or frozen-study edits; no physical owner/count or market FDR claim. The checks establish consistency of stored decisions with stored scores and retained allocation, **not** independent generation of scores, authentication of world identity, external anchoring or OS isolation. No new full-suite/CI claim. Controller integration, score generation, source/parent attestation, trusted coherent snapshot, independent scientific acceptance remain open in #118/#97/#72. Use these independently recomputed results as a regression reference, do not promote the negative study into a released detector.

Execution marker ~17:19 UTC; actual paired-device clock 17:22–17:24 UTC; active time separately unmeasured. Official Lab Control record/validate will be separately reported only if actually completed.

## Official Lab Control and publication

Exact published code/report checkout at 60c91a4050ba2b81f8517242dc09d43a5ee10b9e ran the reference again, same SHA-256, same outputs and exit 0 (17:26:25 UTC). The pinned Robots/osengine-lab module at 41479a1114a3a55670017dad33ff5bc6e72f2434 was extracted from 37 verified Git blobs into an independent Workspace directory; no change to an existing installation. Pre-record official validation: 27 events PASS. First record attempt used JSON text instead of the required payload file path; exit 1, no event written (27 confirmed). Corrected to a payload file and successfully reran the official record and validate (28 events PASS, 17:27:05 UTC). [Published official event](https://github.com/IskanderAbdullin/Analytics/blob/3f3ad443afb8393231cbb49d3df6e2e51b98d6a9/reports/osengine-lab/events/20261204T172703901594Z-2363f772-847d-481c-bc13-a4d426940b8d.json), Git blob bfa8669232efc0c919130ea7c037ebb45eaff82b read back exactly. [Checkpoint](https://github.com/IskanderAbdullin/Analytics/commit/f4d515b28561a65e3b354b92118af2674c0f435f) retains canonical #118 next action. No broader full-suite or source execution is asserted.
