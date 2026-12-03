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
