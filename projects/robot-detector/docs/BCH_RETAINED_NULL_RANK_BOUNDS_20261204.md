# BCH four-day retained null envelope and sharp rank bounds — 2026-12-04

## Scope and provenance

Independent retrospective science-audit work under master [#72](https://github.com/IskanderAbdullin/Analytics/issues/72), complementary to [#97](https://github.com/IskanderAbdullin/Analytics/issues/97). No alteration to current #118 engineering or frozen research outcomes. Read only the retained public aggregate fixture [binance_bch_four_day_public_panel_20261121.json](https://github.com/IskanderAbdullin/Analytics/blob/885a346faa70fceab6bb0d646ad98a67d5ad3929/projects/robot-detector/fixtures/binance_bch_four_day_public_panel_20261121.json), Git blob `97a1f7f4e1ddaf87f752fd62b0f4f45740229ec2`, original [source CI](https://github.com/IskanderAbdullin/Analytics/actions/runs/44921851326), 194,636 prints over four already inspected source days. No raw data, original archives, actor identities, new seeds, new data acquisition, or orders. This is a dependent retrospective calculation, not a new holdout. Only Nov18–19 were newly preregistered in the original panel.

## Question and exact method

For each of the 12 day/phase cells, recover sharp partial-identification bounds on the number C of eight integer-valued control counts at least as large as observed y, given only retained median m, maximum M and eligible-bin count N. This avoids inventing the original eight controls. Let sorted controls x1 <= ... <= x8 with x8=M, x4=a, x5=b and a+b=2m. For each feasible integer pair 0<=a<=b<=M<=N, the lower extremal vector (0,0,0,a,b,b,b,M) and upper vector (a,a,a,a,b,M,M,M) bound C by coordinatewise monotonicity. Both attain the respective extrema and satisfy the stated constraints. Enumerate feasible a, then take minimum and maximum over pairs. Additional unavailable original shuffle restrictions could narrow these bounds; they are sharp for the retained median/max/count constraints only.

Also calculate D=y-M and 100 D/N in percentage points. These are within-cell descriptive margins, not effects, market precision or probabilities.

| UTC day | Origin s | Eligible N | y | m | M | D | Margin pp | C range |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Nov17 | 0 | 2025 | 504 | 509.5 | 519 | -15 | -0.741 | 4–8 |
| Nov17 | 10 | 2012 | 495 | 503.5 | 537 | -42 | -2.087 | 4–8 |
| Nov17 | 20 | 2003 | 503 | 488.5 | 500 | +3 | +0.150 | 0 |
| Nov18 | 0 | 1885 | 610 | 620.5 | 626 | -16 | -0.849 | 5–8 |
| Nov18 | 10 | 1888 | 638 | 637 | 644 | -6 | -0.318 | 1–4 |
| Nov18 | 20 | 1889 | 637 | 619.5 | 635 | +2 | +0.106 | 0 |
| Nov19 | 0 | 2183 | 541 | 530.5 | 539 | +2 | +0.092 | 0 |
| Nov19 | 10 | 2219 | 557 | 552.5 | 562 | -5 | -0.225 | 1–4 |
| Nov19 | 20 | 2212 | 553 | 545.5 | 558 | -5 | -0.226 | 1–4 |
| Nov20 | 0 | 2562 | 334 | 323.5 | 343 | -9 | -0.351 | 1–4 |
| Nov20 | 10 | 2551 | 308 | 322 | 332 | -24 | -0.941 | 5–8 |
| Nov20 | 20 | 2557 | 322 | 319 | 340 | -18 | -0.704 | 1–4 |

Primary 0s strict exceedance = 1/4 (original new pair 1/2); retrospective any phase = 3/4 (new pair 2/2); all three phases = 0/4 (new pair 0/2). The three positive margins are only 2, 2, 3 bins (0.092–0.150 percentage points). Thus post hoc origin selection changes the apparent result. It does not rescue the preregistered failure. The three phases of each day share the same tape.

Even if all nine scores were exchangeable under a separately justified null, the smallest attainable conservative plus-one rank fraction with eight controls would be 1/9, not 0.05. Exchangeability is NOT established by these retained aggregates, and the original project explicitly did not claim p-values. Do not report this as a measured p-value, combine the phases as independent replicates, or interpret any threshold as real robot FDR. The rank bounds only describe what can be inferred about the missing individual control scores.

## Reproduction and evidence

From projects/robot-detector:
```sh
python research/bch_retained_rank_bounds_20261204.py fixtures/binance_bch_four_day_public_panel_20261121.json
```
The pure reference uses Python standard library only. During this run, direct connector calculation used the actual pinned fixture, independently enumerated all feasible small sorted control samples (80 median/max/threshold groups), and matched all 12 rows. Local Python 3.13.5 ran the reference on the 12 extracted aggregate rows, 80 exhaustive groups and all 12 rank ranges matched; 6 invalid-input checks rejected. Code Git blob `4be9ffecdc7c5aa54e0b2fd49dde9793e2628d4a`; SHA256 `08cf9eabf94f01acef71d52a422f632cf2b7e4cfebd28cd72f1050e5fd2f1b85`. Local checkout fetch failed GitHub DNS; the local Python input was a reconstruction of the selected public scalar fields, not a byte-identical original fixture. Full project CI not executed by this step; no source reproduction or independent scientific acceptance claimed. Official Lab event pending until pinned record/validate is available.

## Next action

Preserve original primary and negative results. Before any *future* significance-bearing null comparison, explicitly justify source-specific exchangeability, select a familywise phase rule before looking at new data, allocate sufficient controls and distinct source worlds, and test power/abstentions with a stronger causal null. No new sources/seeds before current integrity gate. This audit does not replace the active canonical controller NEXT_ACTION, and does not change release state.

## Exact Windows reproduction and official Lab Control — 2026-12-04 20:06 UTC

The new report/reference was published in executable commit `829b47eebee60fa9a8e403e914c2df19891e6694`. On a resource-checked isolated Windows checkout, Python 3.13.17 ran the command above on the original pinned public fixture, exit 0. The code Git blob and fixture Git blob both matched the stated pins; all 80 exhaustive groups and 12 real-aggregate rank ranges matched. This resolves the earlier local DNS limitation for exact fixture reproduction. No full-suite test or independent scientific acceptance claimed.

Official Lab module extracted from the actual pinned Robots Git commit `41479a1114a3a55670017dad33ff5bc6e72f2434` (raw CLI, schemas and requirements verified against Git blob pins). `validate` passed before recording 29 events, `record --type research` succeeded, and post-record `validate` passed 30 events at 20:06:08.753 UTC. [Event](../../../reports/osengine-lab/events/20261204T200607514092Z-7655a070-8836-4c8a-9f2f-daf4da8bce0d.json), blob `671e757f3484d3fe8319922d350c41edd0ccc489`. Existing CRLF working copy did not match raw pins; immutable archive extraction resolved that mismatch. Python 3.13 global lacked jsonschema; existing isolated Lab venv Python 3.9.7/jsonschema 4.25.1 used without modification. No new engine runs or sources. Approximate run start 19:59 UTC; elapsed wall clock through validation approximately 7 minutes; own active time not precisely measured. Active #118 controller next action unchanged; no phase threshold or detector changed.
