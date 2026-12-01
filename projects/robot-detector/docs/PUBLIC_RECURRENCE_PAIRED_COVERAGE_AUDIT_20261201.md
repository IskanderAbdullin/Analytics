# Paired coverage audit of the frozen recurrence study — 2026-12-01

**Status:** retrospective, source-free statistical diagnostic on spent data; not a new validation or release. Parent [#97](https://github.com/IskanderAbdullin/Analytics/issues/97), master [#72](https://github.com/IskanderAbdullin/Analytics/issues/72). The declared-source binding repair [#108](https://github.com/IskanderAbdullin/Analytics/issues/108) remains the canonical active implementation task; this audit does not change it.

## Input and verification

Read the immutable [660-row case-proof manifest](https://github.com/IskanderAbdullin/Analytics/blob/7ef91012c9137d2b4bac3ac53eaebdcd8133f414/projects/robot-detector/fixtures/public_recurrence_source_study_20261130/case-proof-manifest.json) at commit `7ef91012c9137d2b4bac3ac53eaebdcd8133f414`, returned Git blob `f1b4bdd450b3f643a3d5944e1318d7d921c86b70`. The companion index declares manifest SHA-256 `e817aee33d928a5bdb7ec2749d4312d77f232ce65bcfaaf2cb52cee46970984f`; this audit did not independently hash raw bytes. Original full source aggregate SHA-256 `66386bbbb2acc9f686c33126249e4bb26b1a1fe2530f32bc83055b1856739643` and executable `eb4107b422f1286779ce0c1b60038f866bb45d53` are unchanged.

Actual JavaScript execution over the fetched parsed manifest checked 660 rows, unique case IDs, known statuses, complete unique within-seed cohort allocations (4 calibration, 7 evaluation), disjoint calibration/evaluation seeds, original phase counts 236/420/4, 516 scored and four fully scored calibration blocks. The first audit attempt assumed the repeat phase was named `dependent_repeat`; its phase-count assertion stopped execution. Readback established the actual schema label `repeat`, and the corrected audit passed. The four dependent repeat rows were excluded from the original block calculations. No fresh seed, simulator process, raw tape, order or private identity was used.

## Paired coverage, not independent case counts

| Cohort | Calibration scored / 59 | Evaluation scored / 60 | Minimum extra eligible evaluation cases to meet 95% coverage |
|---|---:|---:|---:|
| Poisson null | 59 | 59 | 0 |
| Fixed-20s hard negative | 6 | 7 | 50 |
| Momentum hard negative | 58 | 59 | 0 |
| Single large slice hard negative | 55 | 54 | 3 |
| TWAP BUY-1200 | — | 52 | 5 |
| TWAP SELL-1200 | — | 47 | 10 |
| TWAP BUY-400 | — | 57 | 0 |

Complete calibration blocks: **4/59** (4 with zero abstentions, 52 with one, 3 with two). Complete evaluation negative-family blocks: **7/60**. Complete positive-family blocks: **44/60**. Complete all-seven-cohort blocks: **6/60**. Evaluation block abstention histogram (number of abstentions : blocks): 0:6, 1:37, 2:11, 3:2, 4:2, 5:1, 6:0, 7:1. In 36 evaluation blocks only the fixed-20s cohort abstained.

## Necessary conditions, not a proposed relaxation

Under the original maximum-of-control-block-maxima rule, **every** one of the 58 abstaining calibration cases across 55 distinct blocks must be validly observed and scored to obtain a finite threshold, assuming the same allocation and all other finite scores unchanged. Even hypothetically resolving all 53 fixed-20s calibration abstentions leaves **five abstaining cases in five distinct blocks** (momentum / single slice); the threshold remains +infinity. No observed abstention is reclassified.

The original evaluation coverage gate requires at least 57 scored cases in each 60-case cohort. At current allocations, at least **68** additional evaluation case eligibilities (50+3+5+10) would be needed, assuming every presently scored case remains eligible. Fixing only fixed-20s is insufficient. These are arithmetic lower bounds on hypothetical coverage improvements, not predicted effect sizes, a mandate to recover stale intervals, or a reason to change the registered eligibility criteria.

Even if the threshold were finite, retaining the current coverage means the maximum possible unconditional sensitivity (every eligible intended positive flags) is 52/60 = 86.67% for primary BUY-1200; 47/60 = 78.33% for SELL-1200; 57/60 = 95% for BUY-400. Pooled descriptive cap 156/180 = 86.67% is not an independent-trial estimate. To attain the primary 80% observed-sensitivity gate, at least 48 of 60 intended positives would need flags, allowing only 4 missed among the 52 scored primary cases. This does not guarantee the additional confidence-bound gate. Actual flags remain zero in all cohorts.

## Reproduce the counting logic

Use the pinned manifest as the local input. Node.js standard library only; the same grouping and assertions were executed in the connector JavaScript environment, not a fresh repository Node/CI run. No test changes are claimed.

```js
// node - <path-to-case-proof-manifest.json> <<'JS' ... JS
const rows = JSON.parse(require("node:fs").readFileSync(process.argv[2], "utf8"));
const assert = require("node:assert/strict");
assert.equal(rows.length, 660);
assert.equal(new Set(rows.map(x => x.case_id)).size, 660);
assert(rows.every(x => ["SCORED", "ABSTAIN", "FAILED"].includes(x.status)));
const phases = {};
for (const phase of ["calibration", "evaluation", "repeat"]) {
  const rr = rows.filter(x => x.phase === phase);
  const groups = new Map();
  for (const x of rr) {
    if (!groups.has(x.seed)) groups.set(x.seed, []);
    groups.get(x.seed).push(x);
  }
  const gs = [...groups.values()];
  const hist = {};
  const cohorts = {};
  for (const g of gs) {
    assert.equal(new Set(g.map(x => x.cohort)).size, g.length);
    if (phase !== "repeat") assert.equal(g.length, phase === "calibration" ? 4 : 7);
    const n = g.filter(x => x.status === "ABSTAIN").length;
    hist[n] = (hist[n] ?? 0) + 1;
    for (const x of g) {
      const c = cohorts[x.cohort] ??= {SCORED:0, ABSTAIN:0, FAILED:0};
      c[x.status]++;
    }
  }
  phases[phase] = {n:rr.length, blocks:gs.length, hist, cohorts};
  if (phase === "evaluation") {
    const complete = predicate => gs.filter(g => g.filter(predicate)
      .every(x => x.status === "SCORED")).length;
    phases[phase].complete_negative_blocks = complete(x => !x.cohort.startsWith("twap_"));
    phases[phase].complete_positive_blocks = complete(x => x.cohort.startsWith("twap_"));
    phases[phase].complete_all_blocks = complete(() => true);
    phases[phase].fixed20_only_abstain = gs.filter(g =>
      g.filter(x => x.status === "ABSTAIN").length === 1 &&
      g.some(x => x.cohort === "fixed_20s_noise_hard_negative" &&
        x.status === "ABSTAIN")).length;
  }
}
assert.deepEqual([phases.calibration.n, phases.evaluation.n, phases.repeat.n], [236,420,4]);
assert.equal(phases.calibration.hist[0], 4);
assert.equal(rows.filter(x => x.status === "SCORED").length, 516);
const cal = new Set(rows.filter(x => x.phase === "calibration").map(x => x.seed));
assert(!rows.some(x => x.phase === "evaluation" && cal.has(x.seed)));
const remaining = rows.filter(x => x.phase === "calibration" &&
  x.status === "ABSTAIN" && x.cohort !== "fixed_20s_noise_hard_negative");
assert.equal(remaining.length, 5);
assert.equal(new Set(remaining.map(x => x.seed)).size, 5);
const deficits = Object.fromEntries(Object.entries(phases.evaluation.cohorts)
  .map(([k,v]) => [k, Math.max(0, 57-v.SCORED)]));
assert.equal(Object.values(deficits).reduce((a,b) => a+b,0), 68);
assert.equal(phases.evaluation.complete_all_blocks, 6);
console.log(JSON.stringify({phases, deficits}, null, 2));
```

## Decision and next action

Treat coverage as a first-order failure mechanism. The next scientific design should establish prospective, source-proven continuity/heartbeat semantics across **all** negative cohorts, not selectively rescue fixed-20s or condition evaluation on scored cases. Keep the frozen negative result and spent seeds intact. Prioritize existing #108 source-run binding and #103/#104 acceptance first, followed by any separately preregistered source integrity/coverage improvement. No real-market FDR, physical owner count, or algorithm detection accuracy is inferred.

Official pinned Lab Control record/validate for this audit is **pending**: the local execution environment had no GitHub DNS access (observed 2026-12-01T17:49:56Z), so a checked project/module checkout could not be obtained there. No event, full-suite result or current-head CI is fabricated. This is a published partial research checkpoint, not a completed Lab-gated stage. Active duration not separately measured.
