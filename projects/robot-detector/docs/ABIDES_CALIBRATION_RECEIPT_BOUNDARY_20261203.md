# ABIDES calibration receipt boundary — independent source-free audit, 2026-12-03

Task [#118](https://github.com/IskanderAbdullin/Analytics/issues/118), parent [#97](https://github.com/IskanderAbdullin/Analytics/issues/97) / [#72](https://github.com/IskanderAbdullin/Analytics/issues/72). Reviewed immutable HEAD [249a5ada](https://github.com/IskanderAbdullin/Analytics/commit/249a5ada396c2ee03289426886987b9e335f9f9a). This is a narrower follow-up to the already reported all-role projection boundary. Do not modify the original frozen 660-attempt source study or interpret this audit as a failure of its completed outcome reconciliation. No engine execution, no original scores, no fresh seeds, no source acquisition or trading.

## Observed boundary and rationale

The legacy [read_calibration](https://github.com/IskanderAbdullin/Analytics/blob/249a5ada396c2ee03289426886987b9e335f9f9a/projects/robot-detector/tools/public_recurrence_source_study.py#L152-L161) validates the supplied exact file pin, frozen plan/addendum and internal maximum via [apply_seed_block_calibration](https://github.com/IskanderAbdullin/Analytics/blob/249a5ada396c2ee03289426886987b9e335f9f9a/projects/robot-detector/tools/public_finite_population_calibration.py). The main orchestrator itself computes calibration from its registered outcome matrix, retains it and supplies its hash; the helper is not a general receipt/provenance verifier. The worker does not directly compare the calibration identity to the intent's calibration_sha256, expected executable and loaded model identities. A prospective role-isolated runner must independently validate those bindings and the complete calibration matrix before evaluation. The current #118 world allocation guard is not changed here.

## Actual source-free checks

Python 3.13.5 in isolated temporary directory; direct GitHub git ls-remote failed DNS at 22:30:01 UTC, so only source functions, not complete imported modules or a real checkout, were executed. Seven function excerpts copied from pinned GitHub contents are byte-identical by independent SHA-256 comparison (see pins in [reproduction script](repro/calibration_receipt_boundary.py)); original source blobs: runner 4813194d88e1c6842d6f132bef3c04584ea05061, calibration d11d93d8e2151db8822d56eed32c959a1b13c601. Standard-library dependencies and an Abstain stand-in; no simulator, source worker or private oracle imported. All pins for mutated toy receipts are intentionally recomputed from the toy solely to test *semantic validation beyond byte equality*. Not a claim that the hash check can be bypassed, nor a valid substitute for trusted pins.

Initial manually isolated 12 tests: 12/12, 0.010s, exit 0 at 22:30:48 UTC. Harness SHA-256 a4b23e12a836e7130e495e49c13730e11162b05a2542f8c158178d0c014b6cd8. Hash/protocol/addendum/threshold mismatch rejects; infinity prevents flag. The first extended test run failed setup (15 errors from a missing underscore-prefixed import in the harness, not production). Corrected import only; 15/15 extended tests, 0.061s, exit 0 at 22:32:43 UTC; harness SHA-256 07aae88814e41c1ba8cf3f219ad22f39716c8f48fd356ce7df0cdbe44e18ac09.

The exact published reproduction script was then run against the seven verified extracted functions: **15/15**, 0.041s, exit 0 at 22:33:58 UTC. SHA-256 db10cdfc4d11552a26162e122d87a3de58a7c8f65ec3a4d74591c79324ba5ab9, Git blob 5006c23f8dd006f3a818b48eb30a828eeaa4a8f6. This repeats the extended scenarios; do not count it as additional independent experiments. In a checkout at the reviewed source revision or later with identical excerpt pins, run from projects/robot-detector:

    python docs/repro/calibration_receipt_boundary.py

The script constructs 236 fake scored outcomes (scores 1,2,3,4) over the already-spent public registered 59 seed blocks and four negative cohorts; population and model pins taken from the frozen source plan. No actual archived scores are used. The narrow reference function checks separately provided receipt/outcome pins, regenerates the registered calibration with the exact original function and compares the canonical result, including model/code/outcome identity. It is a test reference, not a production receipt format, security boundary, signature, trusted attestation or phase scheduler.

| Constructed check | Legacy reader | Narrow reference |
|---|---|---|
| Correct generated matrix, threshold=4 | accepted | accepted |
| Wrong code identity | accepted | rejected |
| Wrong state model identity | accepted | rejected |
| Wrong outcomes identity | accepted | rejected |
| Missing mark model identity | accepted | rejected |
| One block instead of 59 | accepted | rejected |
| 59 copies of one block | accepted | rejected |
| Empty cohort metadata | accepted | rejected |
| Unscored cohort with finite block | accepted | rejected |
| Missing row or evaluation role among calibration outcomes | not a reader input | rejected by exact generator |
| Changed outcome while receipt unchanged | not a reader input | rejected |
| Wrong receipt/outcome pin | receipt pin rejected in initial test | rejected |
| Valid abstention in calibration | infinity blocks flag (initial test) | infinity blocks flag |

## Acceptance additions within existing #118 (not a duplicate issue)

- Bind a trusted training/model-freeze receipt to executable, spec, allocation, exact state/mark model digests and training outcomes. Do not permit evaluation worker to provide its own freeze pins.
- Have the independent calibration controller verify the complete preregistered role matrix; persist every abstention/failure and bind canonical outcomes to the receipt. Recompute deterministic calibration, compare exact identities, exact block/role/cohort accounting, threshold, risk-bound fields and expected calibration intent. Reject a nonmatching receipt before starting evaluation. A verified abstention remains an abstention/infinity, not an invitation to refit.
- Test isolated train/calibration/evaluation worker access, write-once receipt chronology, failed/incomplete intent and restart, substituted receipts, complete cohort counts and independent source/parent attestation. Preserve the old study runner and all frozen negative results. A role filter or matching digest alone is not independent attestation.

## Status / limits

No production code changed; independent role-runner integration and formal acceptance remain pending. Existing 541/541 CI and Lab 20 events refer to ab64bb65/249a5ada, not this new audit. Full checkout, full suite and a new official pinned Lab Control record/validate not executed here: local Git DNS failed and a permitted Windows workspace with required 20% CPU/RAM reserve was not confirmed; no remote shell or personal browser used. Do not manufacture Lab provenance. Checkpoint and task retain these blockers. First confirmed local UTC observation 22:30:01; last reproduction 22:33:58. Elapsed observation span 3m57s; exact active duration not measured. Source study remains 660 attempts, 516 scored, 144 abstain, 0 evaluation flags including 180 intended positives; scientific gate FAIL, real-market FDR and physical owner count unknown.
