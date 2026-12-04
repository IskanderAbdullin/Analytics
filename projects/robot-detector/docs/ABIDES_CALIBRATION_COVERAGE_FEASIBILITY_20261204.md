# Retained-study calibration coverage feasibility — 2026-12-04

Scope: [#97 diagnostic](https://github.com/IskanderAbdullin/Analytics/issues/97#issuecomment-7421783208), support for #118 / #72. Pinned input commit `77b8d7ef1dfc7f5c82396b1fd8bf5b34530e43f0`, original frozen November 30 summary Git blob `ea708270902058c04112301820bd9fbeec9e9b16`, SHA-256 `0a6ed4f435673c8ed1d562b5d4c90d645e63dc6d35c2e1e74717b3781d84fd3f`. No score generation or fresh source execution.

## Exact observed missingness and feasibility

Calibration 178/236 SCORED. 59 seed blocks: 4 complete, 52 with one unscored row, 3 with two. Missing by cohort: fixed-20s hard negative 53, single-large-slice 4, momentum 1. Even hypothetically correcting all fixed-20s coverage leaves 5 incomplete seed blocks and the maximum threshold infinite.

Evaluation coverage (original 57/60 per-cohort requirement):

| Cohort | Scored | Minimum additional scored |
|---|---:|---:|
| Poisson null | 59 | 0 |
| Fixed 20s | 7 | 50 |
| Momentum | 59 | 0 |
| Single large slice | 54 | 3 |
| TWAP buy 1200 | 52 | 5 |
| TWAP sell 1200 | 47 | 10 |
| TWAP buy 400 | 57 | 0 |

335/420 scored; 85 abstained. The arithmetic lower bound is **58 + 68 = 126** additional scored cases needed for a finite threshold and coverage under this allocation and unchanged gates. This is necessary, not sufficient, and not a proposal to alter the spent experiment. Sensitivity, risk, independent source allocation, score validity, and strict repeat gate are separate. Original 660 attempts, 516 scored, 144 abstained, zero flags, usefulness FAIL remain unchanged.

For population M=2147483549 and n calibration blocks, alpha=delta=1/20, set K=floor((M-n)/20)+1 and B=C(M-K,n)/C(M,n). Exact integer comparisons: n=4 B=0.8145062490018841; n=54 B=0.06267216513521863; n=58 B=0.05104687017113954 (FAIL); n=59 B=0.04849452665188582 (PASS). Thus deleting even one block would already invalidate the numerical bound; dropping observed incomplete blocks is also selection-biased. Do not use complete-case calibration as a post-hoc repair.

## Reproduce

```
python projects/robot-detector/research/calibration_coverage_feasibility_20261204.py
```

Connector JS exact BigInt product and binomial arithmetic, 10 assertions PASS. Separate Windows 11 / Python 3.13.17 clean checkout of the pinned input plus the new standalone reference: SHA-256 input pin verified, 10/10 checks passed, exit 0 at 2026-12-04 19:23:59.9967561 UTC. New reference raw Git blob `aa1740461f238e15c18614b56d40b533e56796df`. No full-suite or new CI result claimed. No new seeds, simulator runs, market-data acquisition, physical actor identification or market FDR claims. No frozen code or results changed.

## Next step

Preserve the complete matrix and explicit abstentions, carry the feasibility diagnostic into the prospective controller/score verification acceptance criteria of #118. Do not change registered gates or inspect new seeds before integrity and independent acceptance. Project #72 remains active, not released.

Request marker ~19:19 UTC. Initial container Git DNS failure; paired Windows separate workspace used. Initial Windows global Python lacked jsonschema; separate venv used for the official pinned Lab module. Initial module extraction timed out after 26 files; readback confirmed exact FETCH_HEAD and resumed missing immutable blobs, all 37 verified. Official pre-record validation: 28 existing events PASS. Official event and publication status to be recorded only after actual record/validate and readback.

## Official Lab Control

Record and post-record validate succeeded (29 events, exit 0) at 2026-12-04 19:27:00 UTC. [Official event](../../../reports/osengine-lab/events/20261204T192659049899Z-6783a87e-45c9-46a3-8be1-0e1236a24867.json). All prior events unchanged.
Git checkout normalization changed CRLF to LF (raw staged blob 3b6d04a48ae0a97889f4147bacb7bce33c7f1e01). Normalized source rerun at 19:27:37 UTC: same 10/10, exit 0; exact published byte fingerprint. Official event records the earlier observed CRLF fingerprint.
