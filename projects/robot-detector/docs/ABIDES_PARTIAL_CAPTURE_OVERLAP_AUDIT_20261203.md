# Partial-capture overlap boundary and exact-HEAD evidence — 2026-12-03

Scope: existing RD-ABIDES-PUBLIC-INPUT-INTEGRITY-17 / #97 / #110; no new source, seed, model configuration, trading or independent scientific acceptance. Source reviewed: [72b22bd341f0d996fd2d4e17dc54c43b26a7a883](https://github.com/IskanderAbdullin/Analytics/commit/72b22bd341f0d996fd2d4e17dc54c43b26a7a883).

## Evidence reconciliation

| Issue | Narrow engineering evidence | Still required |
| --- | --- | --- |
| #103 | b4332dc and dc9e138; interval containment and stale/missing/forged exposure controls, 508/508, official Lab event | Formal acceptance; declared bounds do not establish external source completeness |
| #104 | Same code/CI/Lab; explicit zero-event clock, both coverage assertions, zero-count LL, default-empty and all-zero training abstention | Formal acceptance; unverified empty capture adapter still abstains |
| #108 | a45331b4, focused 23/23 and full 515/515, exact successful CI/provenance; source label binding retained | Formal acceptance; label is not authenticated source identity |
| #109 | 90bfded8, focused 7/7 and full 522/522, exact CI and official Lab event | Formal acceptance; a distinct artifact hash is not independence |
| #110 | ba06d33f, full 528/528 on each Python matrix job; independent a3f9eca6 13/13 focused and 528/528 full; pinned Lab event 18 events | Formal acceptance; equality of complete rows only, no external source attestation |

Newly verified from GitHub Actions logs, not newly executed in this session: at exact remote HEAD `72b22bd341f0d996fd2d4e17dc54c43b26a7a883`, [Python CI 46718552634](https://github.com/IskanderAbdullin/Analytics/actions/runs/46718552634), job 142897294746 Python 3.11 ran 528 tests in 4.257 s, job 142897293948 Python 3.13 ran 528 tests in 3.261 s, both OK. Both logs explicitly checked out this SHA. [Provenance CI 46718552462](https://github.com/IskanderAbdullin/Analytics/actions/runs/46718552462) completed/success. Compared to ba06d33f, HEAD was five commits ahead, zero behind; seven changed paths were docs, EVIDENCE, checkpoint and two Lab events (no executable/test/workflow changes). The #110 [independent report](ABIDES_CAPTURE_ROWS_INDEPENDENT_VERIFICATION_20261201.md) and [official event](https://github.com/IskanderAbdullin/Analytics/blob/72b22bd341f0d996fd2d4e17dc54c43b26a7a883/reports/osengine-lab/events/20261201T183116289295Z-99badad6-3f34-4e13-86a7-55d60d5314a7.json) bind the prior independent test to a3f9eca6, not the current session. Previous #108 provenance CI [46710887571](https://github.com/IskanderAbdullin/Analytics/actions/runs/46710887571) and #109 [46712357609](https://github.com/IskanderAbdullin/Analytics/actions/runs/46712357609) were also read back successful.

## Narrow source-free boundary check

The capture digest and ordered-row digest reject exact equality; the per-window projection fingerprint rejects exact projection replay. Different partially overlapping captures from one known constructed parent are outside these narrow guarantees (already explicitly acknowledged by #110). Neither a new defect outside the stated scope nor independent scientific evidence is claimed.

Use the existing fixture in `tests/test_public_abides_capture_allocation.py`. Construct A from the first three executions and first two books; B from executions [1:4] and books [:3]. Both come from the same constructed parent. Train A on (34202,34206) s since simulated UTC midnight; evaluate B on (34203,34207) s. The one-second-lagged book changes from low to high relative spread at 34204 s. Both windows are covered by fresh two-sided quotes in the toy.

An independently written Python 3.13.5 standard-library calculation actually ran (exit 0). It reproduced the repository fixture's canonical SHA-256 `72a2866d385922aa2ce15dbbafc527578786e38232913ba7aa1f1b04b4b45b69`, verified both distinct capture and row digests, different projection tuples, and two exact shared clusters. Train has 3 clusters, heldout has 2, both already in train. Train exposure low/high = 2/2 s, counts 2/1; heldout exposure 1/3 s, counts 1/1. Rates (M0, low, high) = (3/4, 1, 1/2) events/s. Independent reference arithmetic gives LL0=-3.5753641449035616, LL1=-3.1931471805599454, delta=+0.3822169643436162. Positive descriptive LL on dependent data is not heldout evidence.

### Reproduce reference arithmetic (executed equivalent)

```python
from fractions import Fraction as F
from math import log, isclose
train = {F("34202.5"), F("34203.5"), F("34204.25")}
held = {F("34203.5"), F("34204.25")}
assert len(train & held) == len(held) == 2
r0, low, high = F(3, 4), F(2, 2), F(1, 2)
ll0 = 2*log(float(r0)) - float(r0*4)
ll1 = log(float(low)) + log(float(high)) - float(low*1 + high*3)
assert isclose(ll1-ll0, 0.3822169643436162, abs_tol=1e-12)
```

### Exact production-path reproducer (NOT executed in this session)

From `projects/robot-detector`, with `tests/` added to sys.path:

```python
from dataclasses import replace
from math import isclose
from test_public_abides_capture_allocation import fixture, case, fit, evaluate
p = fixture()
a = replace(p, executions=p.executions[:3], books=p.books[:2])
b = replace(p, executions=p.executions[1:4], books=p.books[:3])
assert a.content_sha256 != b.content_sha256
assert a.public_rows_sha256 != b.public_rows_sha256
x = case(a, "partial-a", 34202, 34206)
y = case(b, "partial-b", 34203, 34207)
assert len(set(x.public_execution_quote_screen.public_trade_times_ns)
           & set(y.public_execution_quote_screen.public_trade_times_ns)) == 2
# Prediction from the reviewed exact implementation; requires real execution.
m = fit((x,))
r = evaluate(m, y)
assert isclose(r["m1_minus_m0_LL"], 0.3822169643436162, abs_tol=1e-12)
assert not r["independent_original_source_worlds_verified"]
```

## Decision and next acceptance check

Keep #103/#104/#108/#109/#110 open for the authorized formal acceptance; their narrow regression evidence is available. Before a further source-backed study, run the precise reproducer above on a genuine exact checkout; bind partition allocation to a preregistered original-world manifest (source identity/seed block, role, parent artifact digest, captured interval and externally documented completeness/rights); every derived slice inherits that original identity regardless of depth or crop, never moves into another role, and its projection is reconciled with the parent. A claimed source label or different digest alone cannot confer independence. Coincident timestamps across legitimately independent worlds are not sufficient grounds for rejection. Complete zero-event windows require explicit coverage; the unverified empty capture adapter must stay fail-closed. Existing structural preflight and run-allocation helpers explicitly do not authenticate source worlds; do not make their self-asserted metadata an authorization. No new original source or seeds until this reconciliation and applicable acceptance.

Frozen result remains 660 attempts, 516 scored, 144 abstained, infinite threshold, zero flags including all 180 positives; scientific usefulness FAIL; owner count and market FDR unknown. No prior outcome changed. Local `git ls-remote` at 21:20:35 UTC failed DNS, so no actual repository-production rerun or new official Lab record/validate is claimed. The previously published official event was read back; a new event for this diagnostic is pending genuine checkout/official validator. Start time supplied to minute 21:19 UTC; active time not separately measured.


## Follow-up — exact production-path execution, 2026-12-03 21:55 UTC

The previously pending reproducer above was **actually executed**, on the exact seven public production modules plus the original focused test file fetched from immutable HEAD [8fc4aa8aca0cfaad538a6f0334e6f05e046a8f80](https://github.com/IskanderAbdullin/Analytics/commit/8fc4aa8aca0cfaad538a6f0334e6f05e046a8f80). Direct Git checkout and public raw download were unavailable (DNS/access); each file was reconstructed in an isolated local Python 3.13.5 environment, and every `git hash-object` was matched to its GitHub blob SHA before execution:

| File (relative to project) | Verified Git blob |
| --- | --- |
| tools/public_intensity_rescaling.py | 899ed4aa9795ccdee0e7f646c53c514e162d4b60 |
| tools/public_abides_epoch_ns_clock.py | c8d169d9e7a5dc842ee192e60bded03ecb32ae25 |
| tools/public_abides_full_window_exposure.py | 9da9566fbe635aeafa955e62902d00853b300d48 |
| tools/public_abides_sparse_l2_screen.py | f98b5467f68f0f0b599809920d34a6b1f761510e |
| tools/public_abides_m0_m1v4_ll.py | 03a5e9bfe1e633161c69940a062f4faff63126e2 |
| tools/public_abides_capture.py | 14b5404f0397b0ebd0fa710fd9993778c9887781 |
| tools/public_abides_capture_quality.py | c52459d6075a9f2ebb8569efa8b9e93cccd0bda5 |
| tests/test_public_abides_capture_allocation.py | 924c77ff17f3640b1a5fecacdf31ce37e231cbdb |

`python -m unittest discover -s tests -p test_public_abides_capture_allocation.py -q`: **7/7 PASS**, 0.006 s on final run, exit 0. `python -m compileall -q tools tests`: PASS. This is the seven-test file returned for this precise reference, **not** a new claim of the historical 13-test or 528-test integrated results.

Exact production reproduction: both independently decoded public captures have distinct full and ordered-row digests and distinct per-window fingerprints; both heldout clusters already occur in training. Production output rates M0=.75, low=1, high=.5; LL0=-3.5753641449035616, LL1=-3.1931471805599454, delta=+0.3822169643436162. `independent_original_source_worlds_verified=false` remains correct. No simulation or source acquisition.

Additional source-free controls on the same fixture, final script exit 0 at 21:55:37.821241 UTC:

| Check | Observed |
| --- | --- |
| Partial-overlap heldout (above) | SCORED; 2/2 already observed |
| Put the original pair together in train | ABSTAIN: M1V4_ABIDES_TRAINING_SPREAD_STRATUM_UNOBSERVED (not an identity check) |
| Balanced train windows (34201,34205) and (34203,34207) | SCORED; 5 counted clusters, only 3 unique in union; low/high exposures each 4 s |
| Disjoint windows from known same constructed parent | SCORED as 2 distinct labels; 0 shared timestamps |
| Same full artifact under new heldout label | ABSTAIN: TRAIN_EVALUATION_FULL_PUBLIC_CAPTURE_OVERLAP |
| Same rows, depth-only change | ABSTAIN: TRAIN_EVALUATION_FULL_PUBLIC_CAPTURE_ROWS_OVERLAP |
| Matching declared run label, different partial capture | ABSTAIN: TRAIN_EVALUATION_SOURCE_OR_REPLAY_OVERLAP |
| Unverified empty capture adapter | ABSTAIN: CAPTURE_WINDOW_HAS_MISSING_EXPOSURE_OR_NO_EXECUTION_SAMPLE |

The first exploratory extra assertion incorrectly expected the original pair to fit; the weighted median leaves an unobserved high stratum. The final script explicitly verified that reason, and tested a balanced window variant without editing production code. This is a fixture adjustment, not a changed frozen study.

Reproduce the two additional positive controls (with `PYTHONPATH=.:tests`, after the exact production reproducer above):

```python
from test_public_abides_capture_allocation import fixtures
x2 = case(a, "partial-a", 34201, 34205)
m2 = fit((x2, y))
assert m2.train_low_unique_clusters + m2.train_high_unique_clusters == 5
tx = set(x2.public_execution_quote_screen.public_trade_times_ns)
ty = set(y.public_execution_quote_screen.public_trade_times_ns)
assert len(tx | ty) == 3 and len(tx & ty) == 2
_, q, _ = fixtures()
w = case(q, "same-parent-disjoint", 34212, 34216)
assert not set(x.public_execution_quote_screen.public_trade_times_ns) & set(w.public_execution_quote_screen.public_trade_times_ns)
assert fit((x, w)).train_original_run_labels == ("partial-a", "same-parent-disjoint")
```

**Decision:** existing exact-equality guards are effective within their documented scope; arbitrary slices from a known single parent require world-level allocation rather than merely checking equal timestamps/digests. Same timestamps in independent worlds must not be automatically rejected. Next: bind original-world/parent identity, preregistered roles, intervals and row reconciliation in the source-allocation boundary; test overlapping and disjoint same-parent slices, coincident independent worlds and unverifiable declarations. Keep #103/#104/#108/#109/#110/#97/#72 open pending applicable acceptance. No new seed/source studies, no changed frozen 660-attempt study, no market accuracy or owner claims. Full repository CI and new official pinned Lab record/validate **not run** in this isolated partial reconstruction; genuine checkout/official validation is a pending operational blocker, not a substitute event. Start supplied to minute 21:49 UTC, final test time observed above; active work duration not separately measured. Evidence publication prepared at 2026-12-03T21:56:50.060Z.
