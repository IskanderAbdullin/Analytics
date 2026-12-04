# ABIDES full-capture allocation integrity audit — 2026-12-01

Status: verified engineering repair, independent acceptance pending. [Issue #109](https://github.com/IskanderAbdullin/Analytics/issues/109), related #108/#104/#103/#97/#72. No scientific release or source authorization.

## Independent reproduction on original HEAD

Exact original branch HEAD: `a45331b4caae1cf1f57658d59851d9ad6ee83bc4`. In a clean Windows 11 checkout with Python 3.13.17, the #108 focused suite passed 23/23 and the full source-free suite passed 515/515. The narrow declared-run-label repair is effective.

A separate constructed source-free capture contains six executions and seven books. Three four-second slices contain 3, 2 and 1 execution rows respectively, with complete causal coverage. Full validated capture SHA-256: `72a2866d385922aa2ce15dbbafc527578786e38232913ba7aa1f1b04b4b45b69`. The adapter calculated that identity but discarded it when constructing the likelihood case. Distinct matching outer/screen run labels allowed slices of the same capture to count as separate training and heldout sources. Observed training rates: M0 0.625, low 0.75, high 0.5. Heldout: one cluster, delta LL -0.1926784432060451. Same declared labels and exact slice replays were rejected. No original simulator was launched; all rows were constructed in memory. This finding does not establish that historical results were affected.

## Minimal repair

Published executable commit: [90bfded8](https://github.com/IskanderAbdullin/Analytics/commit/90bfded82bc9f11ad137489fb9b06f2328dd11cf).

- `tools/public_abides_capture_quality.py` — bind full validated capture digest to the typed case, using the same validated payload for projection and identity.
- `tools/public_abides_m0_m1v4_ll.py` — validate capture identity, reject repeated full-capture digests across train/heldout and mixed capture-bound/unbound allocations; retain declared-run and projection-replay guards. Existing unbound source-free toys remain available.
- `tests/test_public_abides_capture_allocation.py` — seven constructed regressions covering split capture aliases, distinct capture controls, digest validation and mixing, date/revision, non-export and zero-execution abstention.

## Checks

| Check | Result | Evidence |
|---|---|---|
| New regression against original code (test file added locally) | 7 methods: 2 failing assertions, 8 errors including subtests; exit 1 | Both split aliases scored instead of abstaining; missing new fields explain API errors |
| Exact clean published SHA, Windows Python 3.13.17 | 7/7, exit 0, 0.028 s | `py -3.13 -m unittest discover -s tests -p test_public_abides_capture_allocation.py` |
| Exact clean published SHA, full source-free suite | 522/522, exit 0, 8.117 s | `py -3.13 -m unittest discover -s tests -p test_*.py` |
| Exact published SHA CI | success, Python 3.11 and 3.13 | [run 46712357609](https://github.com/IskanderAbdullin/Analytics/actions/runs/46712357609) |
| Exact published SHA provenance | success | [run 46712357838](https://github.com/IskanderAbdullin/Analytics/actions/runs/46712357838) |
| Public intensity workflow | success | [run 46712345480](https://github.com/IskanderAbdullin/Analytics/actions/runs/46712345480) |
| Pinned official Lab Control validate, record, validate | exit 0; 16 → 17 validated events | [event](../../../reports/osengine-lab/events/20261201T181541259382Z-45227407-e517-49ed-a3f0-31e739c471a3.json) |

Exact clean-checkout verification observed 18:14:30.4468221–18:14:40.8945117 UTC. A subsequent optional jsonschema import in the same terminal command failed; the unittest exit checks had already succeeded. jsonschema 4.26.0 was subsequently installed into an isolated dependency target. Lab Control used the pinned official module with four verified Git blob identities, not an emulated validator. Event source commit is the executable SHA above; record/validate finished at 18:15:42.3627953 UTC. Earlier direct cloud clone failed DNS; the authorized isolated Windows checkout provided real execution and provenance. No global Python setup or active working copy changed.

## Limits and continuation

The full digest prevents reallocation of known identical complete payloads, not forged or partial captures or proof of independent sources. The adapter remains fail-closed for empty execution slices without an independently represented complete capture declaration; the explicit lower-level zero-window contract is unchanged. No new seeds, raw market acquisitions, trading, or reruns of the frozen 660-attempt study. Scientific usefulness remains FAIL (516 scored, 144 abstentions; no positive calls); physical-owner identification and real FDR remain unidentifiable. Independent acceptance of #109 and reconciliation of #108/#104 are required before any new source runs. Keep #72/#97/#104/#108/#109 open. Formal ticket-stage registration/dispatch identity has not been established; GitHub issue is the durable handoff, not a claimed agent delivery.
