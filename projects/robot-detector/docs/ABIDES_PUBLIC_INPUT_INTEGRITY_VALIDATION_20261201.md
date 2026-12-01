# ABIDES public-input integrity — exact-head engineering verification, 2026-12-01

## Scope and provenance

Working branch `agent/robot-detector-l2-binphase-20261121`, clean isolated checkout `3a8fb82ffa47c97d2d6db1f2ed0e11412c30a8ca`. The previous implementation commit is `b4332dc9a9c3566c8ca9bb90bc372ee31afbfb11`. GitHub comparison confirms that the two subsequent commits changed only `projects/robot-detector/EVIDENCE.md` and `docs/MASTER_RESEARCH_PLAN.md`; no detector source or frozen-study result was changed by this verification. This is an independently repeated source-free engineering check, not scientific acceptance or implementation authorship.

## Observed test execution

Windows 11, Python 3.13.17. Working directory: `projects/robot-detector`.

```text
Command: py -3.13 -m unittest discover -s tests -p test_*.py
START_UTC=2026-12-01T17:22:33.3061841Z
HEAD=3a8fb82ffa47c97d2d6db1f2ed0e11412c30a8ca
Ran 508 tests in 7.352s
OK
EXIT_CODE=0
END_UTC=2026-12-01T17:22:42.5547571Z
```

The first capture attempt was interrupted by PowerShell treating normal unittest stderr progress as NativeCommandError under Stop policy; this was a shell capture issue, not a proven test failure. The retry redirected stdout and stderr separately, waited for the actual process exit, and obtained the successful complete run above. The source-free suite includes deterministic fixture negatives; no new external source simulation was run. Previous CI evidence was queried directly: [46500055771](https://github.com/IskanderAbdullin/Analytics/actions/runs/46500055771) has both Python 3.11 and 3.13 jobs successful at `b4332dc9a9c3566c8ca9bb90bc372ee31afbfb11`; [46500055796](https://github.com/IskanderAbdullin/Analytics/actions/runs/46500055796) is a separate successful source-free intensity workflow at the same SHA. No current-head GitHub CI result is asserted.

## Official Lab Control record/validate

Canonical module: `IskanderAbdullin/Robots@41479a1114a3a55670017dad33ff5bc6e72f2434/osengine-lab`. Isolated copied files were normalized from transfer CRLF to LF and checked with `git hash-object --no-filters` against the canonical Git blobs:

| File | Verified blob SHA |
|---|---|
| universal_lab.py | cc16748ac7c9eb0f19f39ed9d6656bb465b4d4a4 |
| requirements.txt | d1cfec3aeefd5dc8c157e12c27cc2468bc925b6e |
| schema/event-v2.schema.json | c950cb21526b7328b381904778d26322272191c5 |
| schema/project-v2.schema.json | d0b825229fa2596080a7fa1dc524a7b13cbd3a18 |

Installed jsonschema 4.26.0 and dependencies in an isolated target directory; no working Python installation changed. Executed official `universal_lab.py validate --repo-root <checkout>` (15 events), `record --repo-root <checkout> --type testing --title ... --summary ... --payload <payload>`, then `validate --repo-root <checkout>` again. Observed exit code 0, output `IskanderAbdullin/Analytics 2.0.0 16 events; Validated 1 repositories`. Event generated at 2026-12-01T17:23:40.110173Z, source commit `3a8fb82ffa47c97d2d6db1f2ed0e11412c30a8ca`. Event file: [20261201T172340168026Z-18adf9d1-d37f-42c7-9980-ba4d82ec9853.json](https://github.com/IskanderAbdullin/Analytics/blob/agent/robot-detector-l2-binphase-20261121/reports/osengine-lab/events/20261201T172340168026Z-18adf9d1-d37f-42c7-9980-ba4d82ec9853.json), Git blob `e3e93efc38c4bab8427d0d72c98158307d2c2725`.

## Scientific boundaries and continuation

The earlier frozen 660-attempt study is unchanged: 516 scored, 144 stale-book abstentions, calibration threshold infinity, zero evaluation flags including all 180 intended positives. The scientific usefulness gate still fails. Typed capture-window binding does not authenticate a source; zero executions are valid only under explicit complete trade/book capture assertions and fresh causal L2 exposure. This run used zero new original source simulations or seeds, no market-data acquisition, no trading, and established no physical owner count or real-market FDR. #72/#97 remain open. #103/#104 have engineering evidence for applicable acceptance; use the canonical checkpoint for the next source-free assessment.
