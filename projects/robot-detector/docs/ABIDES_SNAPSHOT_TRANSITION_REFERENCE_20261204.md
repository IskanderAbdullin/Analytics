# Independent snapshot transition and receipt-fork reference — 2026-12-04 UTC (#118)

## Scope

Predeclared [transition controls](https://github.com/IskanderAbdullin/Analytics/issues/118#issuecomment-7422216741) and [exact receipt cross-check](https://github.com/IskanderAbdullin/Analytics/issues/118#issuecomment-7422285404), immutable inspected input [872676e6](https://github.com/IskanderAbdullin/Analytics/commit/872676e6ec499fb55f7b536af75f3d0014b7e2ef). This is a source-free reference for the prospective collector/controller, not production integration. The existing envelope verifies one byte bundle and explicitly disclaims external pin authority, storage coherence and absence; this is a separate temporal requirement, not a newly claimed defect in that verifier.

## Reference rule

Assume an independently authenticated external head and a complete sequence of seven legal presence prefixes (initial, train intent, train receipt with model/outcome, calibration intent, calibration receipt with artifact/outcome, evaluation intent, evaluation receipt with outcome). In the reference each intent must be anchored before execution and each completed receipt/payload group before the next intent. Every previously present slot pin remains immutable; the context and exact 15-slot schema are fixed. Compare the expected predecessor against the actual external head atomically in a future trusted store. A missing intermediate anchor is a quarantine requiring reconciliation, not proof that the skipped boundary never occurred. Exact current bytes are a reread, never new progress. Unanchored absence and orphan/in-doubt payloads do not authorize launch/retry, and must be retained. The code is a pure structural comparator; it does not authenticate a pin, implement a durable CAS, verify payload contents or execute phases.

| Constructed ordered prefix pairs | Count |
| --- | ---: |
| Exact reread | 7 |
| Adjacent structural-only step | 6 |
| Quarantine rollback | 21 |
| Quarantine skipped boundary | 15 |
| Total | 49 |

All **104** attempted rewrites of previously present non-context slot pins were refused. Additional tests cover context drift, malformed/noncanonical/duplicate-key manifests, mismatched digest, missing/required-null slots, orphan observation, stale predecessor and two competing adjacent successors. All returned authorization, external anchor, storage coherence and payload verification flags remain false.

## Exact existing receipt cross-check

The existing `tools/public_abides_phase_receipts.py` was reconstructed in an isolated local directory, Git blob exactly `f8adb629000713401e6c58fdfa6710fd9c9ed521` (first manual reconstruction differed by one wrapped line, rejected before execution; corrected and verified the exact blob). Two constructed train receipts share the same valid intent but bind distinct toy model/outcome digests. Actual `derive_intent` and `verify_outcome` accept both individually with their corresponding supplied receipt pins; the wrong pin is rejected. Against the same prior head, both new envelope manifests are structurally adjacent. Once the first is modeled as the current external head, the reference rejects the other as a stale predecessor; even with the new predecessor it rejects rewriting anchored slots. Exact readback of the first is a reread, not progress. This does **not** validate full snapshot envelopes or model/outcome payload semantics, implement actual concurrent writers, or demonstrate a durable external anchor. It confirms the documented need for temporal anchoring and single-winner publication.

## Executed checks and provenance

Linux Python 3.13.5; isolated local reference:

```
cd projects/robot-detector
python research/snapshot_transition_reference_20261204.py
PYTHONPATH=. python research/snapshot_receipt_fork_reference_20261204.py
```

On Windows set process-local PYTHONPATH to project root for the second command. Actual tests: first script 6/6 groups PASS, 49 pairs/104 rewrites, 0.024 s at 19:40:57 UTC; rerun 0.020 s, exit 0 at 19:42:29 UTC. `py_compile` PASS. Second script all assertions PASS, exit 0 at 19:43:53 UTC, with the exact existing receipt module. No full checkout or full-suite/CI claim.

- [First executable](../research/snapshot_transition_reference_20261204.py), [commit 34f90560](https://github.com/IskanderAbdullin/Analytics/commit/34f90560f84944d62a83718f02e7bfb1bb801415), local and published Git blob `12a8cb410bf07be52b4b2a8c86f96ae44e6b999c`; SHA256 `3e8c18253d7d6cd757f95ba910e62c95dec325b33f949b92e6d3d42066c58120`.
- [Receipt-level cross-check](../research/snapshot_receipt_fork_reference_20261204.py), exact local/connector-created Git blob `847446a538bd03ced2ae3ea157048233083f0588`; SHA256 `3c3e0183e09ffa4c88308a97785c6422c3543287e40b9a2dbba8154458c277e4`.

## Limits and next step

Request marker ~19:38 UTC (minute precision), first local clock 19:40:18 UTC, last actual test 19:43:53 UTC. Agent active duration not separately measured. Cloud direct Git failed DNS (exit 128); connector exact blobs and local reference used instead. Paired Windows discovery/health showed unavailable display/capture/input/browser (GUI_HELPER_NOT_RUNNING); CPU/RAM reserve unverified, no remote workload or GUI action. Official pinned Lab Control record/validate remains pending; no event fabricated. Prior frozen study is unchanged: 660 attempts, 516 SCORED, 144 ABSTAIN, zero alarms, usefulness FAIL; no new seeds, simulations, source downloads, orders, owner identity/count or real-market FDR claim. The canonical #118 next action remains trusted coherent collector/controller, externally anchored and durably monotone receipts, role isolation, source/parent attestation and evaluation semantics. This reference is a regression aid; the strict no-skip policy is a proposed prospective acceptance requirement, not a retrospective rewrite or deployment decision. #118/#97/#72 remain open.
