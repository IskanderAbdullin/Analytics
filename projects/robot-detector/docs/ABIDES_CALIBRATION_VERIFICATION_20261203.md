# Prospective ABIDES seed-block calibration semantic verification — #118, 2026-12-03 UTC

[Predeclared change plan](https://github.com/IskanderAbdullin/Analytics/issues/118#issuecomment-7395191299). Base [eaa009d2](https://github.com/IskanderAbdullin/Analytics/commit/eaa009d2b9f77577da08de0954b356c34a69e47d); executable [64526e6f](https://github.com/IskanderAbdullin/Analytics/commit/64526e6f2b812864eaf863ccc633da083896c382). Continuation of the [receipt boundary audit](ABIDES_CALIBRATION_RECEIPT_BOUNDARY_20261203.md) and [restart/artifact verification](ABIDES_PHASE_RESTART_20261203.md), not a change to the frozen source runner.

## Implemented contract

New tools/public_abides_calibration_verification.py checks the exact completed receipt chain and raw artifact bytes first. It checks canonical spec bytes against context.spec_sha256, validates the context-bound allocation and binding declarations, requires the exact preregistered calibration world/seed/cohort Cartesian matrix, verifies model/context identity in the canonical outcome object, and rejects missing/duplicate/wrong-role rows, invalid scores and contradictory unscored rows. It recomputes the entire registered finite-population seed-block maximum result (including every block, risk bound, infinity and strict decision fields) with the existing calibration function, and compares exact canonical artifact bytes including model/context/outcome identities. ABSTAIN/FAILED remain unscored and force infinity. The observed restart state and false execution authorization are retained.

This new format is restricted to nonnegative recurrence scores; it is not a generic signed likelihood calibrator. It checks the supplied model and outcome byte identities, not whether the scores or trained model were correctly generated. It does not authenticate source worlds, grant authority, storage/snapshot coherence, original parent coverage, model content semantics, or statistical independence. A controller with externally anchored pins, role isolation, and verified parent attestation still must integrate it before any new source use. No source runner or prior results modified.

## Executed evidence

Local isolated Python 3.13.5, 2026-12-03 23:12:27 UTC: `python -m unittest discover -s tests -v` **9/9 PASS** (0.090 s, exit 0), `python -m compileall -q tools tests` PASS. Four immutable production dependencies copied byte-for-byte and checked with git hash-object:

- public_abides_phase_receipts.py: f8adb629000713401e6c58fdfa6710fd9c9ed521
- public_abides_phase_restart.py: 92a087be4dcf9454b162a68a35cb46abee53df73
- public_abides_world_allocation.py: ef3ce3ba9e30f580038f0150cb4bad7390c33494
- public_finite_population_calibration.py: d11d93d8e2151db8822d56eed32c959a1b13c601

The isolated rescaling dependency was an exact class-definition stand-in for Abstain, not a full checkout. Candidate source blob 89e01490ba5b8da92e29ed1c9e9e57dbaf6d7612 and test blob acfd155221bf95a84d584d200ce80d5666b09aa6 matched local and remote readback; non-force publication and exact remote HEAD verified.

The initial fixture (59 toy blocks, population 1000) legitimately failed the registered risk bound (0.05018166114727385 > 0.05), causing 15 fixture errors across 8 test methods. Corrected the artificial population to 10000 (bound 0.04866048233594549), retained 1000 as an explicit negative regression. No production formula or historical study was changed. Tests use 118 constructed score rows with 59 toy blocks and two control cohorts, not new engine seeds or actual simulation results. Baseline maximum 6; valid abstention/failure produces infinity. Re-pinned inconsistent artifacts, missing/duplicate/foreign rows, boolean/negative/string/huge scores, unscored score values, changed spec/model/parent identity and incomplete calibration reject. In-doubt evaluation remains in doubt and does not authorize restart. Recomputed risk-bound fields and all identities are compared, not just threshold.

Exact published candidate CI, both runs completed/success:
- [Python source-free matrix 47225266535](https://github.com/IskanderAbdullin/Analytics/actions/runs/47225266535), Python 3.13 job 144677787559: 585/585, 3.458 s; Python 3.11 job 144677787969: 585/585, 4.429 s.
- [Public intensity 47225266602](https://github.com/IskanderAbdullin/Analytics/actions/runs/47225266602), job 144677787838: 584/584, 2.436 s, all nine new methods logged. Each job log explicitly checks out 64526e6f2b812864eaf863ccc633da083896c382. Matrix and intensity counts are not pooled.

## Chronology and unresolved gates

Request marker 2026-12-03 23:08 UTC (minute precision); first measured local clock 23:09:33 UTC, direct Git failed DNS (exit 128). Last measured local clock before this report 23:14:19 UTC. Active agent duration not independently measured. A read-only paired Windows check found one online device with 20.06% available RAM (mandatory minimum after additional load 20%) and OSENGINE_LAB_HOME unset; CPU snapshot 0%. Safe additional memory reserve was not demonstrated, so no remote checkout/test/Lab workload started. Official pinned Lab Control record/validate not performed; no event or provenance fabricated. No new provenance run claimed for the executable commit. No source acquisition, simulator execution, fresh seeds or trading. Original 660 attempts / 516 scored / 144 abstained / 0 flags and scientific FAIL unchanged.

Next: integrate trusted coherent snapshot collector/controller and this verifier before any evaluation authorization; independently anchored pins, source/parent attestation, phase isolation, official pinned Lab record/validate and independent acceptance remain mandatory. #118/#97/#72 remain open. Real-market FDR and physical owners/count unknown.
