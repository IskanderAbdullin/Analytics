# Independent evaluation-summary sufficiency audit — 2026-12-04 (#118)

[Preregistered scope](https://github.com/IskanderAbdullin/Analytics/issues/118#issuecomment-7424111875); [executed results and minimal reproduction](https://github.com/IskanderAbdullin/Analytics/issues/118#issuecomment-7424137465). Exact input HEAD `a88bbb22b05fe926bc5e5d8befbe5871e33e2c51`, row verifier Git blob `b70bc11bfa09c07cf233bd1224467c4a9acacc24`, SHA-256 `6d9c718c21e6d5273408b6b41984872dc7b3c45856184727147b9ffd3f76694c`.

The exact existing `_verify_rows` accepted all six constructed 60×7 evaluation matrices. Returned global counters and verification flags were equal within each pair, but independently recomputed study endpoints differed.

| Pair | Same summary: scored/abstained/flagged | A | B |
|---|---|---|---|
| Relocate one primary flag to a negative world | 420/0/48 | 0 negative blocks, 48 primary, numeric PASS | 1 negative block, 47 primary, numeric FAIL |
| Relocate four abstentions | 416/4/48 | min cohort scored 59/60, numeric PASS | min cohort scored 56/60, numeric FAIL |
| Relocate second negative flag to another block | 420/0/50 | 1 negative block | 2 negative blocks; same per-cohort flag totals |

Exact finite-population tails at the 5% and 65% boundaries independently corroborate the frozen numerical thresholds: zero negative blocks, ≥48 primary flags and ≥57 scored per cohort. Separate repeat gate not evaluated. Global counters are mathematically insufficient for study acceptance; even per-cohort flags alone lose the paired negative OR. This is a documented scope limitation, **not a discovered bug in the stated row verifier contract**. It properly returns `evaluation_study_gate_verified=False` and `evaluation_score_generation_verified=False`.

## Verification

[Standalone audit script](../research/evaluation_summary_sufficiency_audit_20261204.py), exact tested Git blob `867f656a1b678d1b0a0ab53e4ae8e2735371afae`, SHA-256 `e748cacef89773870ff7cbf09f8b2e4b5b9b92dc45c1b6334e810b654f1f9ecf`. From project root on Linux:
```sh
PYTHONPATH=tools python research/evaluation_summary_sufficiency_audit_20261204.py
```
Linux Python 3.13.5, **8/8 PASS**, 0.090 seconds, exit 0 at 21:01:29 UTC. Direct container Git DNS failed at 21:00:21 UTC, so the exact public verifier module was reconstructed from connector content and its Git blob verified before execution. Controls: exact blob, finite-population gate reduction, three summary collisions, permutation/zero/tie, missing row and tampered decision rejection. No full repository suite, end-to-end collector test or new scientific release is claimed. Test labels are constructed, not simulator seeds.

## Next action

Downstream study-gate verification must recompute on the same verified canonical rows and trusted pinned cohort/seed allocation: paired OR across four negative cohorts, primary intention-to-inject denominator, per-cohort scored coverage, exact bounds and independently bound strict-repeat evidence. Preserve explicit separation from model/score generation, source/parent attestation, external pin authority, and execution authorization. Integrate with the trusted coherent snapshot/collector only after review. No new source runs, seeds, market data or orders. The frozen 660-attempt negative result (516 scored/144 abstain/0 flags, scientific usefulness FAIL) remains unchanged. #118/#97/#72 stay open. Official Lab Control event will be linked only after actual record/validate.

## Subsequent exact Windows checkout and official Lab Control

At published commit `b1ae31d515955f634175c42db9f42d9e68b7f678`, clean Windows 11 / Python 3.13.17 checkout verified both original Git blobs: audit `867f656a1b678d1b0a0ab53e4ae8e2735371afae` and verifier `b70bc11bfa09c07cf233bd1224467c4a9acacc24`. **8/8 PASS** in 0.214 s, exit 0 at 21:05:54 UTC. Full deterministic `py -3.13 -m unittest discover -s tests -p 'test_*.py'` from project root: **599/599 PASS**, 13.544 s. A subsequent independent import of jsonschema failed, not the suite. Exact canonical Lab Control tree `d41cdd303095a59d592762bdfcd007c14959a8e4` at Robots@41479a1114a3a55670017dad33ff5bc6e72f2434: all 37 Git blobs verified via cat-file into a dedicated copy (archive extraction initially changed line endings). Isolated venv with jsonschema 4.26.0 installed from canonical requirements; official pre-validate 31 events, record and post-validate **32 events PASS**, exit 0 at 21:07:22 UTC. [Official event](../../../reports/osengine-lab/events/20261204T210721675474Z-fa37d22d-751d-4412-be8b-5650b837834f.json) (raw Git blob `1296d253cd04755f5b0adc5bffd77b89617a59a9`). No system configuration or existing project copy changed.

Initial first Windows host had only the Store Python alias and no launcher; second host initially returned an unavailable device / PATH error, recovered via read-only discovery and absolute PowerShell path. Chosen second host CPU 13%, free RAM 47.23% before work; isolated Workspace. Request marker 20:59 UTC (minute precision); actual local test 21:01:29, Windows tests 21:05:54, official record/validation 21:07:22 UTC. Active duration separately unmeasured. No independent scientific acceptance, no new original source use; previous separate evaluation-verifier Lab event still pending.
