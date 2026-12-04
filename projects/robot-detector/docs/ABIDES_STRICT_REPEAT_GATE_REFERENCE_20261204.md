# Independent strict-repeat acceptance reference — #118, 2026-12-04 UTC

## Scope

[Prospective plan](https://github.com/IskanderAbdullin/Analytics/issues/118#issuecomment-7418027648). Immutable inspected research head [4d3589029720e03a0e96f2658cbdfe7acb709b12](https://github.com/IskanderAbdullin/Analytics/commit/4d3589029720e03a0e96f2658cbdfe7acb709b12); original frozen source executable eb4107b422f1286779ce0c1b60038f866bb45d53. This is an independent source-free reference on already published aggregate outcomes, not a new study, production controller change, or formal scientific acceptance. The existing evaluation acceptance vectors take a supplied repeat Boolean; this audit derives it from the actual registered repeat rows. The existing full source validator already checks the registered allocation; no defect in it is asserted.

## Executed evidence

Via GitHub connector at the immutable base, independently checked SHA-256 and sizes for all five calibration outcome shards and the one repeat outcome shard against the pinned index; also verified exact SHA-256 of protocol, execution addendum and index (9 files total). The SHA-256 implementation was checked against known empty-string and abc vectors before reading source hashes. All 236 calibration rows were matched one-to-one to the expected 59 seed blocks × four negative cohorts, and the repeat matrix exactly to the four registered cases at the first calibration seed. Raw row cardinality/duplicate, phase, case ID, code, plan and addendum bindings were checked before dictionary conversion. Per repeat, original world key, configuration and capture digest syntax, status and scored digest were checked.

| Registered negative cohort | Capture/configuration equality | Original / repeat | Score digest equality (both scored) | Strict gate |
|---|---|---|---|---|
| Poisson | yes / yes | SCORED / SCORED | yes | PASS |
| Fixed-20s | yes / yes | ABSTAIN / ABSTAIN | no scored digest | FAIL |
| Momentum | yes / yes | SCORED / SCORED | yes | PASS |
| Single-large-slice | yes / yes | SCORED / SCORED | yes | PASS |

**4/4 capture/configuration digest matches; 3/4 strict pairs pass. Overall strict repeat gate FAIL.** Fixed-20s repeats the same STALE_BOOK_EXPOSURE abstention. Repeatability of an abstention is not a scored repeat success. The four repeats add zero independent worlds or trials. This reproduces, rather than revises, the original negative conclusion. The original 660-attempt study stays unchanged (516 scored, 144 abstained, infinity calibration, zero flags, scientific usefulness FAIL).

### Source evidence pins

- Protocol SHA256 `85b8a6f035efe1f1d5484c320ef74b7708574a7e6cd2a26d95b5bc63bc2bcee1`; addendum `fb7d90f01c7e2e5b2ca09644b4e02396c9d4cc371328235ef24e14d41d96bb0c`; index `0aeeaca791d52bf6146d3df6d370ea52a5d3fa14718df5ff1466492efc61613d`.
- [Exact index and member hashes](https://github.com/IskanderAbdullin/Analytics/blob/4d3589029720e03a0e96f2658cbdfe7acb709b12/projects/robot-detector/fixtures/public_recurrence_source_study_20261130/index.json); original aggregate SHA256 `66386bbbb2acc9f686c33126249e4bb26b1a1fe2530f32bc83055b1856739643`.
- Git blobs: calibration shards 01–05 `177627d5b7426dcb5cbebdc2b3a9cddb59594869`, `d5bf60b4dfd21fb2ed3d3ac62080d21e5e76df41`, `329b2c8d92d099726efefd6f4e88bbae829d6b8c`, `9e131ad771034764d3a22462689c9f5f66a5bdbb`, `f6bab0c22305c43dc11f9b677c1734cab906619b`; repeat blob `16bb2776f7a663be33ce003e4dcb0480bdc49549`.

## Negative and positive acceptance vectors

Executed 24/24 deterministic assertion groups in the connector JavaScript runtime, including the original outcome. The hypothetical control is a copy with an equal synthetic score digest supplied to the abstaining pair; it is not source evidence. Positive controls: complete all-scored and reordered matrices pass. Structural rejection: empty, missing, duplicate, extra, missing original, wrong seed/phase/cohort/case/world/protocol, missing score on one or both rows, malformed digest, missing capture, score attached to abstention. Valid matrix but gate FAIL: changed configuration, capture or score digest; identical abstention; retained failed repeat. No new source or simulator attempts, no raw tape reads, no private identifiers.

### Independent reference algorithm (implemented and exercised in JavaScript)

1. From the frozen plan build the exact expected (seed, cohort) -> case_id matrix for calibration and repeat. Compare raw rows for uniqueness, membership, phase, case_id and exact code/protocol/addendum pins; require complete coverage. Select first calibration seed only.
2. For each expected cohort validate both original/repeat status, world/configuration digest and capture/score digest where required. Scored rows must carry a valid SHA256 score digest, unscored rows must not. Require same world key; missing/duplicated/foreign rows fail closed before computing any conjunction.
3. Evaluate the original strict rule without adjustment:
```js
const strict = x.status === "SCORED" && y.status === "SCORED"
  && x.capture.full_public_tape_sha256 === y.capture.full_public_tape_sha256
  && x.configuration_sha256 === y.configuration_sha256
  && x.public_score_sha256 === y.public_score_sha256;
```
4. Return exactly four cohort results; overall gate is their conjunction, additional_independent_trials=0. Capture equality, status/reason equality and strict score equality are separate outputs. Never accept a vacuous conjunction over missing rows. Keep independent evaluation coverage, sensitivity and joint-negative gates separate.

The reference checks the published digests and bindings, not independent reconstruction of score contents from raw tapes or authentication of original source-world identity. A future trusted controller should recompute this gate from exact retained outcomes instead of accepting a caller-supplied Boolean. For historical full-source validation see `tools/public_source_study_validation.py`. No claim of production regression, new full-suite CI, source independence, physical owner identity or market FDR.

## Operational limits and next action

Cloud Git DNS failed. Windows mypc had 52.34% free RAM and 12% CPU load and a separate Workspace shallow checkout was verified at exact base, Python 3.13.17. Subsequent write/read-only terminal requests returned UNKNOWN_OR_REMOVED_DEVICE even after device discovery; no repeated write, no verified Windows test. Other device had only 21.35% free RAM at check, too close to the required reserve for additional workload. The connector assertion run succeeded as an alternative. Official pinned Lab Control record/validate remains pending until a supported environment is available; no fabricated event. No existing controller source, frozen protocol, state JSON or original evidence modified. Canonical #118/#97/#72 remain open. Next: integrate the independently recomputed repeat gate with trusted evaluation artifact semantics, retain all statuses and exact allocations; then official Lab and independent review. Start marker ~16:48 UTC, active time separately unmeasured.
