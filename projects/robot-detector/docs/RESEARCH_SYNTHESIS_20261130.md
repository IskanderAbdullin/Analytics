# Robot Detector: consolidated research and the route to a usable result

Date: 2026-11-30. Baseline: `bf2610a0632422f47a2eeff9c87c42b1b241dad6`, existing branch `agent/robot-detector-l2-binphase-20261121`. This is the existing project and master [#72](https://github.com/IskanderAbdullin/Analytics/issues/72), not a replacement project. The owner requested continued autonomous implementation and permits revision of the route; the scientific release gate remains in force.

## Deliverable and acceptance

Turn anonymous prints and causally aligned public book observations into a reproducible research report containing observable algorithmic-pattern candidates, their evidence, competing explanations, data coverage, negative controls and out-of-sample performance where genuine evaluation labels exist. The result must be usable from a clean checkout. Physical owners and real-market FDR remain unknown without suitable independent labels. An honest non-identifiability result is part of this deliverable, but repeated toy counterexamples alone do not complete the usable pipeline.

The existing GOAL is retained. The next useful milestone is a complete, runnable public-source-to-evaluation path with preserved nanosecond time, price/size/side marks, explicit book gaps and a source digest covering the actual input. It must distinguish constructed fixtures, repeated simulator worlds, independent simulator trials and real descriptive datasets in the report.

## Recovered work and what it establishes

The GitHub map's Analytics card lists 43 Robot Detector PRs, 35 Issues and all original research refs. A fresh repository read recovered the existing 18-PR stacked research branch. Main's C# detector modules are preserved; the branch adds the ABIDES evaluator, clock null, volume response and directional-shift research. The many unmerged PRs are a delivery/integration issue, not evidence that their work is absent. Full source review is routed through PROJECT_MAP, EVIDENCE, MASTER_RESEARCH_PLAN and the code/tests named there.

| Research family | Reusable result | Remaining limitation / resulting decision |
|---|---|---|
| Fixed/variable cadence, FFT and phase controls | Candidate search; correct clock-time bins; exclusive print attribution; replay and reports | Regularity is not an owner ID; fit and selection must also run on nulls |
| Historical SBER/MOEX and Binance descriptive work | Actual source counts, provenance and negative transfer evidence | Prior inspected days are spent; no real truth-labelled accuracy |
| Genuine ABIDES TWAP/VWAP/POV and four-background studies | Matching-engine fills and truth used only after public inference | Larger 160-case study retains null alarms and missed TWAP cases; do not tune it into a new holdout |
| Public L2, dual feed coverage and metamorphic tests | Source isolation, past-only joins, independent trade/book coverage, exact scalar checks | Event eligibility alone does not establish coverage of quiet time |
| Conditional M0/M1/M2 and exact-ns likelihood | Train-only fits, whole-window compensators and explicit failure cases | Predictive gain is not robot discrimination; most recent evaluations are constructed |
| Clock and mark projection audits | Legacy microsecond export can erase 1 ns differences; timing-only hashes omit public marks | Implement a full marked source artifact and separate its digest from model feature digests |
| Cross-project source/recorder/quote research | Coverage, causality, matching rules and execution context are distinct evidence requirements | Reuse the engineering principles; do not import unrelated trading functionality or private records |

The full earlier literature, including TWAP implementations, clustered/null models, ABIDES, LOBSTER, order-flow imbalance and quote oscillation, remains indexed in RESEARCH.md and both RESEARCH_EXPANSION documents. No fresh external method is claimed to be validated simply because it has a public repository.

## Reproduction observed in this run

- Python 3.12.14: `python3 -m unittest discover -s tests -p 'test_*.py'` — **366 tests, 0 failures**, 2.577 s, exact baseline source above.
- Isolated .NET SDK 10.0.404: `dotnet run --project tests/RobotDetector.SelfTests/RobotDetector.SelfTests.csproj --configuration Release` — **134 passed, 0 failed**. [Captured output](../reports/20261130-baseline/csharp-selftests.log).
- Canonical Lab Control CLI and schemas from `Robots@41479a1114a3a55670017dad33ff5bc6e72f2434` match their four published Git blob hashes. Official `validate --repo-root` passed on the baseline (2 historical events).
- Broader source-free research reproduction completed: 27 suites / 204 tests and 16 pinned aggregate fixtures, [report](../reports/20261130-baseline/offline-reproducer.json). None of these counts is a market-quality claim.

## Route, in order of current value

1. **Recover actual simulator capture.** Pinned ABIDES has a BSD-3-Clause license, exact Unix-ns TradeAttribution and sparse L2Snapshots. Capture public marks and every returned book row without silent filtering; preserve one-sided/crossed states as coverage failures. Reproduce already-spent worlds as an explicitly dependent engineering replay. No new evaluation seeds or broker/data subscription are needed for that task.
2. **Run the existing model on its real input type.** An aggregate counter from an old run cannot reconstruct point-process likelihood. Use the full local public projection, fixed windows, measured coverage, the unchanged M0/M1 model and clearly report all abstentions. Fix demonstrated implementation defects before inventing more detector features.
3. **Build an end-to-end evaluation protocol.** Only after capture is checked, freeze genuinely disjoint train/calibration/evaluation source worlds and configuration hashes. Evaluate false alerts, detection power, abstentions and paired uncertainty at the world level. Do not turn a positive likelihood difference into a robot alarm without a separately justified rule.
4. **Deliver a coherent CLI/report and independent review packet.** Preserve all positive and negative source outcomes, integrate useful code without losing prior results, and make the report reproducible. Streaming and UI consume this contract after offline validity is demonstrated.

### Why this route

Another constructed counterexample would add little to the already extensive non-identifiability evidence. A live connector would add data-access and feed-semantics uncertainty before resolving capture. A small pinned engineering replay directly tests the latest concrete obstacle and supplies the missing implementation feedback. The scientific release and independent review remain separate from permission to perform an already authorized local simulator experiment.

## Source evidence checked before execution

- [Pinned ABIDES license](https://github.com/GabrieleDiCorato/abides-ng/blob/ac7a2a7bf6e406cd2bbed887e22c5a5a790bb242/LICENSE), original notices and dependency manifests inspected on 2026-11-30. Preserve notices in any source redistribution; this project uses a separate checkout, not vendored source.
- [Typed source result](https://github.com/GabrieleDiCorato/abides-ng/blob/ac7a2a7bf6e406cd2bbed887e22c5a5a790bb242/abides-markets/abides_markets/simulation/result.py): TradeAttribution.side is the passive side; public aggressor side must be inverted. L2Snapshots has exact epoch-ns and variable-length sides; an empty side is a market state, not a missing array to pad.
- [Book capture](https://github.com/GabrieleDiCorato/abides-ng/blob/ac7a2a7bf6e406cd2bbed887e22c5a5a790bb242/abides-markets/abides_markets/order_book.py): L2 snapshots are published through the event bus at book changes. A local content checksum establishes reproducible bytes, not an external signature or certification of exchange completeness.

Detailed private repository navigation stays in the authorized private work archive. No private source text, raw vendor records, account data or private simulation actor IDs are added to this public project.

## Actual source checkpoint — 2026-11-30

The [four-attempt capture result](ABIDES_PUBLIC_CAPTURE_RESULT_20261130.md) resolves exact public persistence for the bounded spent-world replay. All legacy spread-only inputs abstain on observed one-sided states. The next [registered development](../research/abides_state_intensity_development_precommit_20261130.json) models those fresh observed states explicitly, with no new engine runs or confirmatory accuracy claim.
