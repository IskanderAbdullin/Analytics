# Actual-engine public capture: preserved source, legacy model abstains

The frozen four-attempt replay completed on 2026-11-30 from code `8717b1393737aa86ff6c2099dff10eca13c0ae9b` and clean ABIDES revision `ac7a2a7bf6e406cd2bbed887e22c5a5a790bb242`. All four public captures round-tripped. The two Poisson repetitions produced identical configuration and public-content hashes. **All four fixed six-minute windows abstain under the unchanged legacy spread-only model input gate.** These are dependent engineering replays of spent seed 3301, not new independent evaluation trials.

## Evidence

- [Frozen capture protocol](../research/abides_capture_replay_precommit_20261130.json), published before code and simulation.
- [Original aggregate bytes](../fixtures/abides_public_capture_replay_20261130.json), SHA-256 `aa31ae971352cd9749e10d6f190b11bbcbf67790bb281aa6263c02f1cbb08510`.
- [Legacy model input audit](../reports/20261130-public-capture/legacy-model-input-audit.json), obtained by reading the checksummed captures without another engine run.
- [Implementation and tests](LOSSLESS_PUBLIC_CAPTURE.md): 396 Python tests before engine execution, including 30 new capture/runner tests; [exact-head source CI](https://github.com/IskanderAbdullin/Analytics/actions/runs/46464293480) and [seed audit CI](https://github.com/IskanderAbdullin/Analytics/actions/runs/46464305609) both passed.

The run started at 16:39:18.871238 UTC and finished at 16:39:22.926764 UTC. The aggregate includes the exact Python and dependency versions, configuration digests, engine tree/license hashes and every attempted outcome. Full public tapes remain in ignored local storage; private simulation actor IDs were excluded before persistence.

## All attempted outcomes

The analysis interval was fixed at 09:31–09:37 simulated UTC, with 1 s causal lag and maximum quote age 10 s. It was not moved after inspecting data.

| Case | Cohort / repetition | Full-session prints / unique exact times | Full-session L2 rows | Analysis prints | One-sided exposure, seconds | Analysis prints with one-sided lagged book | Legacy input |
|---|---|---:|---:|---:|---:|---:|---|
| 01 | Poisson null / 1 | 1,120 / 1,066 | 1,868 | 853 | 4.455038115 | 9 | ABSTAIN |
| 02 | Same Poisson world / 2 | 1,120 / 1,066 | 1,868 | 853 | 4.455038115 | 9 | ABSTAIN |
| 03 | Fixed 20 s hard negative | 1,124 / 934 | 1,833 | 894 | 1.029195933 | 28 | ABSTAIN |
| 04 | TWAP 45 s positive | 1,127 / 1,069 | 1,867 | 869 | 4.455037915 | 9 | ABSTAIN |

These counts must not be summed into four independent worlds: cases 01/02 are identical, and all cohorts share the spent seed. Post-projection scenario accounting found 17 controlled execution rows in the TWAP case and zero in the negatives. These accounting counts were not detector inputs.

The Poisson public content digest is `80d820d3f670e8dba770ba315e3dea741e56933101746002b4ad3563877b6e46`; fixed-20 s is `5544238d61033dbb92f459782ef3ccefb0fee304a98c924ffd7515d6a7c0df96`; TWAP is `c76420e91603d09843301fa22cfaead3576f340587cbec9e0ec75eae7ddd73bf`.

Almost every execution has a nonzero submicrosecond component: 1,119/1,120 Poisson, 1,124/1,124 fixed and 1,126/1,127 TWAP. Flooring did not merge distinct execution clusters in these particular captures. That observation does not undo the earlier one-nanosecond counterexample or justify lossy export.

## Interpretation and next development decision

The full marked capture obstacle is now resolved for this bounded actual-engine replay. The next obstacle is a model-domain restriction: spread is undefined when one side of an observed book is empty. The public source contains these states; deleting them or replacing them with an earlier two-sided book would change the observation interval and sample.

The old gate correctly rejects its unsupported input. Its thresholds and all four failures remain unchanged. A new model can instead represent **fresh observed one-sided states as explicit categories**, while continuing to abstain on missing initial exposure, stale observations or crossed books. This is a model extension, not evidence that feed gaps have disappeared.

The [next development protocol](../research/abides_state_intensity_development_precommit_20261130.json) is registered after observing coverage but before computing any new model likelihood. It keeps the full fixed interval, clusters exact simultaneous executions, learns the two-sided spread split from training only, and uses a fixed 10-second pooled-rate shrinkage per state. It fits case 01, must reject case 02 as a replay, and reports cases 03/04 only as dependent descriptive contrasts. No further source simulations are allocated by that protocol.

Positive predictive likelihood would still not establish a robot detector. An empirical alarm rule, genuinely separate calibration/evaluation worlds, difficult non-target controls and independent scientific review remain later tasks. Physical owners, market completeness and real-market FDR remain unknown; master #72 stays open.

## Provenance correction

The seed ledger previously allowed only a replay of an entire canonical study. A bounded replay of a nonempty subset of already spent seeds is also dependent. The validator now accepts only subsets of the named parent study, continues rejecting unknown seeds and independent relabelling, and has explicit negative tests. The four-attempt seed-3301 subset is recorded as a replay, without modifying any historical source study.
