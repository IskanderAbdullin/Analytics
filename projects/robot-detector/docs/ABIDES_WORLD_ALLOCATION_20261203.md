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

## Exact integrated verification and Lab Control — 2026-12-03

Executed and verified candidate commit [`ab64bb6548517d2bbf75e8bbbe12b67daadce9cf`](https://github.com/IskanderAbdullin/Analytics/commit/ab64bb6548517d2bbf75e8bbbe12b67daadce9cf). The earlier pending lines describe the previous checkpoint, not the final status.

| Actual check | Result |
| --- | --- |
| [Public CI](https://github.com/IskanderAbdullin/Analytics/actions/runs/47215088469), Python 3.13 job 144642379552 | 541/541, 4.096s, OK; checkout log explicitly names candidate SHA |
| Same CI, Python 3.11 job 144642380252 | 541/541, 3.191s, OK; same exact checkout |
| [Seed provenance CI](https://github.com/IskanderAbdullin/Analytics/actions/runs/47215088968) | completed/success |
| [Public intensity source tests](https://github.com/IskanderAbdullin/Analytics/actions/runs/47215088569) | completed/success |
| Isolated Windows 11 exact Git checkout, Python 3.13.17 | new focused 13/13, 0.230s, OK |
| First Windows full suite | 541 tests, 7 Git subprocess WinError 2 errors (Git missing from process PATH); exit 1 |
| Windows full rerun after adding existing MinGit directory to process-local PATH only | 541/541, 5.017s, exit 0; clean exact checkout; 2026-12-03T22:16:10.8376514Z |
| Official Lab Control | pinned Robots commit 41479a1114a3a55670017dad33ff5bc6e72f2434, clean Lab directory, actual record and validate, exit 0; 20 events; 2026-12-03T22:17:30.8590603Z |

Official [immutable event](https://github.com/IskanderAbdullin/Analytics/blob/agent/robot-detector-l2-binphase-20261121/reports/osengine-lab/events/20261203T221729948928Z-cc5dd1cf-b435-4174-ae1f-18cb40c5ee7c.json) records original candidate source commit and actual branch, all checks including failed first Windows attempt, and pending acceptance. Event generated by the pinned tool on a genuine exact checkout; raw file SHA-256 7228eea65241d67b59f8fa2968cd4c825f9650a2a3ddce38cf9784da179657e7, raw Git blob b164467f761e80ef8f3a9e824a88cb6c022cbf88. Windows CRLF bytes preserved; ordinary Git hash-object normalized line endings, whereas hash-object --no-filters matched the published blob. The first record command exceeded Windows command-line length before execution; verified payload absent and checkout still detached, then used a separate payload file and ran exactly one successful record. No synthetic Lab event or duplicate event.

The new boundary checks known registered allocations; it cannot infer trusted provenance from bytes alone. Also, it currently returns all role-specific in-memory cases together; a scientific runner must enforce temporal access/selection isolation and must not train using evaluation cases. Exact coincident clocks in distinct registered captures pass the new boundary, while legacy downstream feature-replay guards remain conservative. No actual source runner was migrated. No new source acquisition, original simulations or fresh seeds. All earlier frozen negative outcomes remain. Independent review, trusted external source-world binding, role-isolated runner integration and formal task-v3 identity remain pending; the master gate and child issues stay open. First confirmed UTC observation 22:10:10, last Lab confirmation 22:17:30; this is elapsed observation span, not measured active duration.
