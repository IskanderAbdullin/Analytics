# Strict dependent-repeat evidence reference — #118, 2026-12-04 UTC

[Preregistered scope](https://github.com/IskanderAbdullin/Analytics/issues/118#issuecomment-7424565009). Pinned base [e9e628fd](https://github.com/IskanderAbdullin/Analytics/commit/e9e628fd8b1ed7c549bba8c5edab8d8ea3ca1634), executable [232a9322](https://github.com/IskanderAbdullin/Analytics/commit/232a932263f321e2bf38de6d577abc4848cfd978). Independent source-free reference; not production integration.

## Finding and proposed binding

The original frozen source runner (Git blob `4813194d88e1c6842d6f132bef3c04584ea05061`, lines 432–442) replays the **first registered calibration seed** in each of the four negative cohorts. A strict pair requires both statuses SCORED, equal full public capture SHA-256, equal configuration SHA-256 and equal public score SHA-256. Same-capture abstention is not a pass. The published original result has three strict passes and one fixed20 abstention failure, despite all four capture hashes matching. It remains unchanged.

The current prospective v1 receipt and allocation roles are train/calibration/evaluation only (blobs `f8adb629000713401e6c58fdfa6710fd9c9ed521` and `ef3ce3ba9e30f580038f0150cb4bad7390c33494`). The v1 snapshot has 15 slots (blob `9b9bdb426668fca12c9e9866965436ce0ed1b0a1`), and the calibration-outcome row contains only world/phase/seed/cohort/status/scalar candidate score (blob `89e01490ba5b8da92e29ed1c9e9e57dbaf6d7612`). Neither the strict-repeat evidence nor the original full capture/configuration/score digests are present in this contract. This is a scope limitation, not evidence of a misclassified original result.

The [standalone executable reference](../research/repeat_evidence_reference_20261204.py) takes independently expected pins for the exact spec, original calibration outcome, snapshot/context/model and two prospective sidecars. It checks the entire 59×4 declared calibration matrix; selects the first seed by pinned list order, not numeric minimum; checks each of the four exact original world/seed/cohort/status/scalar rows; requires a separate dependent attempt label and one pair per cohort. It compares all three declared hashes and both SCORED statuses. It adds a conservative scalar-score consistency check (canonical equality) rather than assuming equal declared full-score hashes establish equal scalar values.

Missing/malformed evidence or wrong pins raise an integrity error; well-formed mismatched hashes or paired abstention produce a negative repeat gate. Identical declarations and fresh attempt IDs are **not** proof of an actual rerun, source completeness, independent worlds, external authority or score generation. Independent trial increment is zero. The reference deliberately leaves evaluation study gate and execution authorization false. Its new sidecars are candidate contracts, not a mutation of v1 or the historical experiment; a trusted coherent collector must bind their actual bytes and original attempt provenance.

## Executed verification

Source Git blob `8bf76381fa727c8083e05cc7fe30268ef00806c5`, SHA-256 `aa846c1ba33eedf0524bcc92cfb01ab3729500f7980326aae381634aaf4c9c14`; exact remote readback matched the locally tested file.

- Linux Python 3.13.5: `python repeat_evidence_reference.py`, **17/17 PASS**, 0.037s, exit 0, completed 21:21:49 UTC. Direct Git DNS failed 21:21:00 UTC; local standalone candidate then published through GitHub connector.
- Windows 11 / Python 3.13.17, isolated clean detached checkout of executable 232a9322 with exact Git blob and SHA-256 readback: `py -3.13 research/repeat_evidence_reference_20261204.py`, **17/17 PASS**, 0.091s; `py -3.13 -m unittest discover -s tests -p 'test_*.py'`, **599/599 PASS**, 13.221s, exit 0. Run window 21:23:45–21:24:01 UTC. Git status remained clean. Full suite is separate from the standalone 17 tests; not pooled.
- Constructed controls cover valid four-pair gate, permutation, same-capture abstention (3/4 strict passes), missing/duplicate/swapped pairs, wrong seed, wrong original scalar, reused attempt label, three changed digest values, inconsistent scalar under unchanged hash, malformed or missing scored digest, external pin and re-pinned context/origin mismatch, missing calibration row.
- No genuine engine run, fresh seed, real market tape or trading operation. No production collector or source runner changed. No new CI result claimed; official Lab record/validate follows separately.

## Next action

Review these sidecar semantics alongside the existing row-level scientific acceptance oracle. Integrate only through the coherent external-pin collector with immutable original score/capture/configuration evidence, authenticated attempt/source/parent/model provenance, role isolation, exact paired evaluation and strict repeat proof; independent review before source use. Preserve orphan/in-doubt evidence and canonical checkpoint. Original study 660 attempts, 516 scored, 144 abstain, zero flags, scientific usefulness FAIL; #118/#97/#72 remain open. Physical owner identity and real-market FDR unknown.
