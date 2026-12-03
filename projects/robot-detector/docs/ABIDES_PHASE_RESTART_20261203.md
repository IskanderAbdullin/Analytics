# ABIDES prospective phase restart snapshot reconciliation — #118, 2026-12-03 UTC

Predeclared [change plan](https://github.com/IskanderAbdullin/Analytics/issues/118#issuecomment-7394959124), base [8706f81d](https://github.com/IskanderAbdullin/Analytics/commit/8706f81d29bc1476f434f336d52994b03fa054e0); executable candidate [6839cbf3](https://github.com/IskanderAbdullin/Analytics/commit/6839cbf3457acde90577539753ed1fa45e6c345b). Builds on [phase receipts](ABIDES_PHASE_RECEIPTS_20261203.md).

## Implemented

Pure read-only `tools/public_abides_phase_restart.py::reconcile_snapshot` checks all three roles' exact intent/receipt presence and independently supplied pins; hashes raw bytes, rejects noncanonical JSON/duplicate keys, derives exact intents from the ordered verified predecessors and verifies each complete receipt. After a missing or intent-only phase, no later-phase artifacts are permitted. Returns one of NO_INTENT_OBSERVED, INTENT_IN_DOUBT, COMPLETE_RECEIPT_CHAIN; malformed/inconsistent snapshots raise PhaseError. The returned execution_authorized and artifact_semantics_verified are always false. Missing intent does not prove no execution. The helper performs no filesystem reads/writes, runs no phases, and never automatically repeats a phase.

The caller still needs a trusted coherent snapshot collector (including durable absence evidence and detection of unexpected files), independently anchored pins, actual model/outcome/calibration bytes and semantic verification, complete matrix recomputation, role isolation, parent/source attestation, and a separately authorized controller. It is not a concurrency, OS isolation, storage durability or external authentication guarantee. The frozen source runner is untouched.

## Actual evidence

Local Python 3.13.5: isolated dependency reconstructed byte-for-byte from immutable GitHub HEAD, verified Git blob `f8adb629000713401e6c58fdfa6710fd9c9ed521`. Command `PYTHONPATH=. python -m unittest discover -s tests -v` **8/8 PASS**, 0.017 s, exit 0; `python -m compileall -q tools tests` PASS. Observed 23:00:26 UTC. These eight methods include exhaustive 64 presence patterns (3 roles × 4 presence states, i.e. 4^3), exactly seven valid ordered prefixes and 57 rejected, plus explicit missing/unpinned, wrong hash/type, exact keys, noncanonical/duplicate-key JSON, re-pinned wrong intent/receipt, frozen model drift, and invalid context on empty snapshot. All accepted outcomes explicitly disallow execution. Constructed fixtures only.

Source Git blob `79e10240d4f7ad76c80e8b0f513e50900aff63af`; test Git blob `c321520c48dd6e87db44d188f03a02c27242b41f`. Both locally tested bytes matched connector-created and read-back blobs; atomic non-force branch update and remote HEAD readback confirmed.

Exact candidate [public source-free CI 47223307168](https://github.com/IskanderAbdullin/Analytics/actions/runs/47223307168) completed/success: Python 3.13 job 144670930448, **570/570**, 2.557 s; Python 3.11 job 144670931037, **570/570**, 5.133 s. [Public intensity workflow 47223307227](https://github.com/IskanderAbdullin/Analytics/actions/runs/47223307227) completed/success, job 144670930479 logs 569 tests, including all eight restart methods. Its suite is not the same count as the matrix; no inferred equivalence. Latest CI logs 23:01:20 UTC. No fresh provenance run observed on the executable candidate; earlier provenance evidence remains distinct.

## Chronology and limitations

Available request marker 22:58 UTC (minute precision), first observed local clock 22:59:53 UTC. Direct local git ls-remote failed DNS (exit 128). Read-only paired Windows resource check showed available RAM below the required 20% reserve (19.2%) and unknown CPU; no remote test or Lab load started. The pinned Lab module is private and was not copied to public Actions. Official Lab record/validate not executed; no event or formal acceptance claimed. Last local clock observed before publication of this report: 23:02:20 UTC; actual agent active time not separately measured. No new sources, seeds, original worlds, trades or changed historical negative study. #118, #97 and #72 remain open.

Next: implement/verify trusted snapshot collection and controller integration with actual pinned artifacts and complete calibration recomputation, then official Lab and independent acceptance; canonical checkpoint remains the single NEXT_ACTION. The prior 660-attempt scientific usefulness FAIL is unchanged.
