# Prospective evaluation outcome semantic verifier — 2026-12-04 UTC (#118)

## Scope and frozen contract

[Predeclared change plan](https://github.com/IskanderAbdullin/Analytics/issues/118#issuecomment-7422458872), input [30770689](https://github.com/IskanderAbdullin/Analytics/commit/307706898255b026eea926b6e1372d7d08460690), executable [080dc462](https://github.com/IskanderAbdullin/Analytics/commit/080dc462d051afb9da56081cbeddd778393d6797). No change to v1 envelope, frozen study, score generation or any source runner.

The new opt-in `tools/public_abides_evaluation_verification.py` first calls the existing snapshot-envelope/calibration verifier on a single copied mapping of immutable bytes. It requires completed evaluation and verified calibration, then checks a canonical prospective evaluation object with schema `rd-seed-block-evaluation-outcomes-v1`, context/model/calibration pins, and one exact row per allocated evaluation world. Missing, duplicate, wrong role/seed/cohort and malformed rows are refused. SCORED uses a finite nonnegative bounded score and a byte-exact recomputed decision, with strict positive/above-threshold flag, inclusive rank and explicit non-market scope; ABSTAIN and FAILED retain null score and decision. Infinity suppresses flags, not rank variation. Canonical-byte comparison also refuses Boolean/integer and integer/float substitution in the decision. Aggregate counts expose no individual world labels.

The existing envelope intentionally verifies evaluation bytes only. The new verifier rejects its arbitrary evaluation-byte test fixture without changing the old envelope; a correctly rebound canonical object passes, and a rebound wrong decision fails. This is a new prospective contract, not a claim of historical misclassification. It verifies declared allocation and decision/rank arithmetic only, not independently generated scores, model training, repeat/joint-risk/coverage release gates, external pin authority, source authenticity, storage coherence or execution authorization.

## Executed tests

- Linux Python 3.13.5 in isolated local directory, `PYTHONPATH=.:tests python -m unittest -v test_public_abides_evaluation_verification.EvaluationRowTests`: **5/5 PASS**, 0.004s, exit 0, 19:51:37 UTC. Compileall PASS. The local isolated run did not run the two integration tests.
- Both LF local Git blobs match connector-created and exact commit readback: implementation `b70bc11bfa09c07cf233bd1224467c4a9acacc24`; test `1efc51260da69659a4c92b796aee120bb0a0adf1`.
- Exact executable [source-free Python matrix #47412805104](https://github.com/IskanderAbdullin/Analytics/actions/runs/47412805104): Python 3.11 job 145320542818 **599/599** (3.551s), Python 3.13 job 145320543078 **599/599** (4.397s); both success. Checkout logs explicitly identify 080dc462d051afb9da56081cbeddd778393d6797.
- Exact executable [public intensity CI #47412804852](https://github.com/IskanderAbdullin/Analytics/actions/runs/47412804852): job 145320540893 **598/598** (3.780s), success. Verbose logs name both new integration tests, including ten score comparisons against existing apply_seed_block_calibration and the actual snapshot-binding test. Seven new tests; counts across environments are not pooled.

Reproduce from project root with `python -m unittest discover -s tests -p 'test_public_abides_evaluation_verification.py' -v`. Constructed fixtures only.

## Chronology and outstanding gates

Request marker ~19:48 UTC (minute precision). Cloud direct Git DNS failed exit 128 at 19:50:11 UTC. Local tests completed 19:51:37; exact public CI logs show test completion 19:52:46 UTC. Paired Windows read-only health returned GUI_HELPER_NOT_RUNNING, capture/input/browser unavailable and CPU/RAM reserve unverified; no remote workload or GUI action. Official pinned Lab Control record/validate remains pending (no fabricated event or checkout provenance). Active agent duration separately unmeasured.

Frozen study unchanged: 660 attempts / 516 scored / 144 abstained / zero flags, scientific usefulness FAIL. No new seed, simulator, market source, orders, owner identity/count or real-market FDR claim. #118/#97/#72 remain open. Next: independently review and integrate the opt-in semantic verifier into a trusted coherent collector/controller with external monotone pins and role isolation; separately verify model/score generation, parent/source attestation, repeat and study-level gates. No new source use before independent acceptance.
