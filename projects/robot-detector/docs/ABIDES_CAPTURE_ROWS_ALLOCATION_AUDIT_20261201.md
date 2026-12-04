# Full public row allocation audit — 2026-12-01 (#110)

**Status:** independently reproduced source-free limitation; locally tested candidate, exact full-repository CI and independent acceptance pending. Parent [#109](https://github.com/IskanderAbdullin/Analytics/issues/109); [#110](https://github.com/IskanderAbdullin/Analytics/issues/110).

## Evidence

Exact input commit [5617891d](https://github.com/IskanderAbdullin/Analytics/commit/5617891d75ee12cd36f481143aac24504605bf91). The prior narrow #109 engineering repair and its CI/provenance success at 90bfded8 were verified from GitHub, not relabeled as a new full-suite run. Isolated Python 3.13.5 workspace reconstructed seven production files and one original test from the connector; every original Git blob checked with git hash-object:

| Path (relative to project) | Exact original blob |
|---|---|
| tools/public_abides_capture.py | 5740330a289735d7a3f971181d64109e30466305 |
| tools/public_abides_capture_quality.py | 6ee94ae9ce2c55ed350c11278b7de87ec6aebec4 |
| tools/public_abides_m0_m1v4_ll.py | 6b1cfab195699e0d8dcc8f5acfb5c4f74a85f2c2 |
| tools/public_abides_sparse_l2_screen.py | f98b5467f68f0f0b599809920d34a6b1f761510e |
| tools/public_abides_full_window_exposure.py | 9da9566fbe635aeafa955e62902d00853b300d48 |
| tools/public_abides_epoch_ns_clock.py | c8d169d9e7a5dc842ee192e60bded03ecb32ae25 |
| tools/public_intensity_rescaling.py | 899ed4aa9795ccdee0e7f646c53c514e162d4b60 |
| tests/test_public_abides_capture_allocation.py | eee45f999ca690d9236c0ad49ed734785d875a20 |

Original seven regressions: **7/7 PASS**, 0.011 s, exit 0. Six newly constructed audit expectations: 6/6 verified at 18:23:22 UTC. The exact same six execution rows and seven books (actual max depth one) validate at requested depth 5, 6, 7; only the acquisition setting differs. Artifact hashes:
- depth 5: 72a2866d385922aa2ce15dbbafc527578786e38232913ba7aa1f1b04b4b45b69
- depth 6: db14a0561abb2c7d65fea6f02fd5240102f85df136945582a3f96db97b8d9de3
- depth 7: dca3578512cc2ff808ee3ed53d7c5e556dca3698629a669104b84d27eaaddc88

| Control | Original observed result |
|---|---|
| Same artifact, different training windows | ABSTAIN REUSED_FULL_PUBLIC_CAPTURE_IN_TRAINING |
| Same rows, depth-only variant, different training windows | SCORED: M0 .625, low .75, high .5; two apparent labels |
| Same artifact across train/eval with different window | ABSTAIN TRAIN_EVALUATION_FULL_PUBLIC_CAPTURE_OVERLAP |
| Same rows, depth-only variant in a new eval window | SCORED: 1 cluster, delta LL -0.1926784432060451 |
| Depth-only variant, exact projected window replay | ABSTAIN TRAIN_EVALUATION_SOURCE_OR_REPLAY_OVERLAP |
| Three depth-only variants across train/eval | SCORED: same delta LL |

The validated artifact digest is deliberately byte-sensitive; #109 works as originally scoped. This result is an additional identifiable equality guard on the observed rows, not evidence of prior historical study impact or authenticated source identity.

## Candidate

Preserve original canonical bytes and artifact SHA. Compute a separate SHA over the validated ordered public payload excluding only requested depth; retain date/revision/instrument/semantics and every row. Bind both digests from the adapter and enforce paired presence and distinct row equality across training/heldout, fail closed on malformed or mixed provenance, preserve unbound toy constructors only when both are absent. Export neither internal digest from safe aggregate. No raw external data.

Focused command: `python -m unittest discover -s tests -p 'test_public_abides_capture*allocation.py' -v`. Python 3.13.5 **13/13 PASS**, 0.016 s, exit 0 at 18:24:19 UTC (7 original methods with the toy unbound test explicitly clearing both fields; 6 new). Candidate exact tested blob hashes:

| Path | Candidate Git blob |
|---|---|
| tools/public_abides_capture.py | 14b5404f0397b0ebd0fa710fd9993778c9887781 |
| tools/public_abides_capture_quality.py | c52459d6075a9f2ebb8569efa8b9e93cccd0bda5 |
| tools/public_abides_m0_m1v4_ll.py | 03a5e9bfe1e633161c69940a062f4faff63126e2 |
| tests/test_public_abides_capture_allocation.py | 924c77ff17f3640b1a5fecacdf31ce37e231cbdb |
| tests/test_public_abides_capture_rows_allocation.py | e1335e196e200d22eddf98649c9c7c6c46ac3de2 |

Controls cover same rows at differing depths, train/eval abstentions, changed rows and depth levels, distinct synthetic controls, malformed/one-sided provenance, non-export, unchanged artifact SHA and frozen toy rates. This is not the full project suite or a genuine Git checkout (direct Git DNS unavailable). Pinned official Lab Control record/validate pending genuine checkout; don't fabricate event. Source-free full CI/provenance and independent review required before acceptance. No new simulator seeds, source data, real orders, owner/FDR claims or changes to frozen 660-attempt negative study. Distinct digest or partial/altered capture is not source independence. Keep #110/#109/#108/#104/#97/#72 open.
