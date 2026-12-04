# #118 — exact registered seed-frame alignment, source-free reference (2026-12-04 UTC)

## Scope and conclusion

[Prospective audit scope](https://github.com/IskanderAbdullin/Analytics/issues/118#issuecomment-7425804468). Base `cff7deaf3ac1913232858aaab6055d8803097f16`. The existing same-snapshot gate explicitly verifies **shape and declared semantics**, not authentication of the historical allocation. This is a complementary reference, not a newly discovered historical misclassification or a replacement for that gate.

The original registered plan `research/public_recurrence_source_study_precommit_20261130.json` (Git blob `f47659c38d4f88b1f2a7ff8b4d06495cc60b6008`, raw SHA256 `85b8a6f035efe1f1d5484c320ef74b7708574a7e6cd2a26d95b5bc63bc2bcee1`) fixes the population 1..2147483647 excluding 98 previously used seeds, leaving **2147483549**. It prescribes 59 ordered calibration blocks x four negative cohorts = 236 original calibration worlds; 60 disjoint evaluation blocks x seven cohorts = 420 original evaluation worlds. Total 656 originals; the first calibration seed anchors four dependent repeats, not four additional independent worlds.

The supplementary reference takes an independently expected raw plan SHA256 plus spec and world rows from the already verified *same* snapshot. It checks exact ordered calibration seeds (not merely cardinality or set equality), exact role/cohort/seed membership, excluded-frame consistency, and registered simulation date and analysis start/end in each prospective calibration/evaluation declaration. World row order is irrelevant; prior trained model/development worlds remain outside this check. No source capture files are read.

| Constructed check | Observed |
|---|---|
| Exact registered frame and 656 declared case pairs | PASS |
| Reordered world rows | PASS |
| Actual existing generic composition toy, internally valid but different seeds/date | Existing declared numerical/repeat gate PASS; exact registered plan check refuses |
| Reorder calibration, changing the first repeat anchor | Refused |
| Swap one calibration/evaluation seed with same shape | Refused |
| Replace evaluation block with a different in-frame seed, spent seed, out-of-range or Boolean | Refused |
| Missing/duplicate/foreign cohort pair | Refused |
| Wrong date or 1ns window boundary mutation | Refused |
| Changed plan bytes under prior pin; cardinality/exclusion/role/count errors | Refused |
| Internally consistent hypothetical re-pinning of a different plan | Alignment may PASS; sampling authority remains FALSE |

The tests deliberately do not claim that the original historical experiment has suffered a role swap, or that the preregistered plan can authorize execution. A valid independently anchored declaration does not prove random sampling, original source identity, complete capture, score generation, training/model provenance or genuine independence. In particular this guard assumes the preceding structural snapshot verifier; it does not independently validate parent capture intervals or reproduce the model.

## Executed evidence

Executable [24963d1785e273e93ba0a887fa6464d5eb05b98b](https://github.com/IskanderAbdullin/Analytics/commit/24963d1785e273e93ba0a887fa6464d5eb05b98b), [reference](https://github.com/IskanderAbdullin/Analytics/blob/24963d1785e273e93ba0a887fa6464d5eb05b98b/projects/robot-detector/research/seed_frame_alignment_reference_20261204.py), exact raw Git blob `516717b49cbfb5e84374874030d072b3b781717c`, raw LF SHA256 `c588dc5c31216dc026f9b9cb1262fe25dd66a9a49519536b8a332f2e3b1426f9`, 13055 bytes.

| Check | Actual result |
|---|---|
| Initial isolated Windows candidate, CRLF | 14/14, 0.451 s, exit 0 at 22:21:27 UTC |
| LF-normalized candidate | 14/14 (0.232 s), full suite 599/599 (14.326 s), exit 0 at 22:22:13 UTC |
| Exact published SHA, clean isolated Windows checkout | 14/14 (0.258 s) + 599/599 (12.169 s), exit 0 at 22:23:06.833 UTC |
| [Exact public CI](https://github.com/IskanderAbdullin/Analytics/actions/runs/47437536512) | Python 3.11 599/599 (5.424 s), Python 3.13 599/599 (4.524 s); actual logs show exact SHA and OK |

Commands from project root: `py -3.13 -m research.seed_frame_alignment_reference_20261204` and `py -3.13 -m unittest discover -s tests -p 'test_*.py'`. Standalone reference tests are separate from the 599 tests discovered by CI. Windows 11, Python 3.13.17. No new source acquisitions or engine runs. Cloud Git DNS failed (22:19:46 UTC); isolated authorized Windows checkout used (CPU 9%, free RAM 49.6% at preflight; checkout at 22:20:46 UTC). Initial file reader returned no content; base64 readback and LF raw Git blob/SHA verification succeeded; no duplicate writes.

## Official Lab Control

The 37 canonical files of Robots@`41479a1114a3a55670017dad33ff5bc6e72f2434` / osengine-lab were checked against exact Git tree blob hashes and sizes. Initial raw 0/37 due CRLF, 37/37 after LF normalization into separate isolated copy. Global jsonschema unavailable; isolated venv installed canonical requirements (jsonschema 4.26.0). Official `validate` 36 events, `record --type research` against executable SHA, `validate` 37 events PASS, exit 0 at 22:24:36.680 UTC. [Event](https://github.com/IskanderAbdullin/Analytics/blob/44322d8fabe76ac4f7eb835de15e7a4061008fdd/reports/osengine-lab/events/20261204T222435543393Z-552aa9be-b3df-401b-ae3f-8a45e802474c.json), raw Git blob `bfdb554d95e6429d88311c82f4ca26fae3313bfe`, SHA256 `751201ec7142bc2a121c9972c673b3eba75e17ab2bddaf03ee1301c6dced24b6`; remote bytes matched. The earlier separate evaluator Lab event remains pending.

## Continuation and chronology

Request marker 22:18 UTC (minute precision); base restored, prospective scope before testing, cloud DNS blocker overcome, exact candidate tests, publication, exact Windows and CI tests, official record/validate as above. Agent active duration not separately measured; elapsed markers are not active-time measurements. The new supplemental reference is not integrated into the production collector. Next canonical action remains coherent collector with external monotone pins; after verifying the same snapshot, join exact trusted registered plan and frame alignment to the existing row-level paired OR, primary, coverage, strict repeats and parent binding. Keep train/model, actual source/score/repeat-attempt attestation, orphan/in-doubt retention, role isolation and independent acceptance separate.

Original 660 attempts, 516 scored, 144 abstentions, zero flags, usefulness FAIL unchanged. No new simulator seeds, market source acquisitions, orders or owner/FDR claims; #118/#97/#72 remain open. No production or scientific release authorization.
