# Original-world / parent-capture allocation boundary — 2026-12-03

Task [#118](https://github.com/IskanderAbdullin/Analytics/issues/118), frozen before implementation; child of #110 / #97 / #72. Base `cbeb726339ef4158b2702d71c34ad1ae3f294aa0`. No new simulations, source data, model tuning or trading. The earlier [partial overlap audit](ABIDES_PARTIAL_CAPTURE_OVERLAP_AUDIT_20261203.md) retained a dependent heldout result with 2/2 shared timestamps and delta LL +0.3822169643436162; old guards are effective for exact equality, not arbitrary derived aliases. Frozen 660-attempt scientific result remains negative.

## Narrow design and usage

`tools/public_abides_world_allocation.py` separates two freezes:
1. Before original source execution: allocation manifest (schema `rd-abides-original-world-allocation-v1`, list of worlds). Each world has synthetic public label, seed block, cohort, role, simulated date, declared parent capture bounds and one preselected analysis window, all times integer nanoseconds since simulated UTC midnight. One case per world; same seed block cannot cross roles; same seed/cohort may not be counted twice. Different cohorts of one block may share the same role, but are not independent seed blocks.
2. After source capture and before scoring: binding manifest (schema `rd-abides-original-world-parent-binding-v1`, allocation SHA and exact world-to-canonical-parent SHA map). Both expected manifest hashes must come from separately trusted immutable records. Canonical digest uses sorted JSON keys, compact separators, ASCII and trailing LF. Callers must not compute the trusted pins from the untrusted incoming documents.

`build_abides_cases(allocation, bindings, parent_paths, expected_allocation_sha256=..., expected_bindings_sha256=...)` accepts only complete parent files matching the registered hashes. The existing strict `read_capture` decoder authenticates byte equality to that pin; all declared rows are checked against the simulation day and half-open capture interval. Equal full ordered public rows are rejected even when requested depth differs. Existing adapter constructs the strictly-inside execution window and exact previous-only book context from that parent; callers cannot inject their own cropped rows. All parents are checked before projecting; adapter's empty/stale abstention stays in force. The result has in-memory role cases and a non-identifying safe aggregate. No parent IDs, seed values, or row digests in that summary.

A coincident timestamp by itself is not grounds to reject distinct declared worlds. Conversely, different hashes or trusted-looking labels alone are not evidence of independent original simulations. This design relies on externally verified original-world-to-parent binding; it cannot detect a dishonest or mistaken trusted manifest that registers a cropped artifact as a full original. It does not certify completeness, source rights, independent seeds, power, real-market FDR or owners. No actual source runner was migrated; the existing legacy toy helpers remain available. The guard is a separate candidate entrypoint, not a scientific release or source execution authorization. Formal acceptance requires source runner integration and independent attestation/review.

## Actual checks in this session

At 2026-12-03T22:12:06Z, Python 3.13.5 in an isolated local directory:
- `PYTHONPATH=.:tests python -m unittest -v test_public_abides_world_allocation.WorldManifestTests`: 8 tests, OK, 0.003 s, exit 0 (cross-role blocks, overlapping/disjoint same-world aliases, repeated parents, mutation of role/window pins, malformed/missing bindings and types, valid coincident clocks).
- `python -m compileall -q tools tests`: exit 0.
- Local and connector-created Git blobs match exactly: module `ef3ce3ba9e30f580038f0150cb4bad7390c33494`; test `4086cd000407800121ff81bba3083d3ecc8a3dbb`.

Five actual-adapter tests added for distinct parent rows at the same times, cropped parent replacement, depth-only aliases, date/bounds/path mismatches, and zero-event abstention. These are **not yet executed at this checkpoint**: local direct Git DNS failed; exact public CI and official pinned Lab record/validate pending. No false test claim, no fake Lab event. First observed local UTC 22:10:10; exact start and active duration not measured.

NEXT_ACTION: verify actual adapter and full source-free/provenance CI at executable commit, independent review and official Lab. Keep source-backed model runner blocked until an explicitly verified original-world/parent freeze and the guard are integrated; preserve all earlier outcomes. Keep #118, #103/#104/#108/#109/#110, #97 and #72 open.
