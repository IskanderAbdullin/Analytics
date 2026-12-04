# Evidence index — границы подтверждённого (2026-12-01)

## 2026-12-01 — calibration availability sensitivity

[Diagnostic](docs/PUBLIC_RECURRENCE_CALIBRATION_AVAILABILITY_20261201.md): exact BigInt arithmetic and seven published assertions reproduced on Windows Node v24.21.0 at commit 43133e2; [official pinned Lab event](https://github.com/IskanderAbdullin/Analytics/blob/f141a8f5cf6464af48d776e0e67501263e92d82b/reports/osengine-lab/events/20261201T184433451253Z-aa1ee15e-4396-4b24-ba72-bbff1a720c09.json) (record/validate exit 0, 19 events). Hypothetical design sensitivity only; no new sources, production change or scientific release.


Это **индекс**, а не копия исходных результатов. Канонические численные факты и неизменяемые протоколы — в [MASTER_RESEARCH_PLAN.md](docs/MASTER_RESEARCH_PLAN.md), `research/` и оригинальных GitHub Actions.


## 2026-12-01 — exact-head independent engineering verification and Lab Control

The implementation at [b4332dc](https://github.com/IskanderAbdullin/Analytics/commit/b4332dc9a9c3566c8ca9bb90bc372ee31afbfb11) remains unchanged. Actual clean checkout [3a8fb82](https://github.com/IskanderAbdullin/Analytics/commit/3a8fb82ffa47c97d2d6db1f2ed0e11412c30a8ca) is two documentation-only commits ahead. On Windows 11/Python 3.13.17, `py -3.13 -m unittest discover -s tests -p test_*.py` returned **508/508 PASS**, exit 0 (7.352s unittest runtime), UTC 17:22:33–17:22:42. GitHub [run 46500055771](https://github.com/IskanderAbdullin/Analytics/actions/runs/46500055771) independently confirmed both Python 3.11 and 3.13 matrix jobs successful at b4332dc; [46500055796](https://github.com/IskanderAbdullin/Analytics/actions/runs/46500055796) is the separate successful source-free intensity workflow. No new GitHub CI is claimed at 3a8fb82.

The pinned Robots/osengine-lab@41479a1114a3a55670017dad33ff5bc6e72f2434 module and schemas were verified against their exact Git blob hashes. Official `record` and `validate` succeeded (15 existing events, then 16 including new event). [Detailed test report](docs/ABIDES_PUBLIC_INPUT_INTEGRITY_VALIDATION_20261201.md) and [Lab event](https://github.com/IskanderAbdullin/Analytics/blob/agent/robot-detector-l2-binphase-20261121/reports/osengine-lab/events/20261201T172340168026Z-18adf9d1-d37f-42c7-9980-ba4d82ec9853.json). The engineering evidence gate for #103/#104 is now available; independent acceptance remains to be reconciled. No new source runs, no modified frozen study, no owner/FDR inference. #72 and #97 stay open. Canonical next action: [autonomy_state.json](research/autonomy_state.json).

## 2026-11-30 — public-input integrity review on current source baseline

- Live source baseline `7ef91012c9137d2b4bac3ac53eaebdcd8133f414` still rejects complete zero-execution windows and does not bind downstream likelihood exposure to the exact captured interval. The two independent findings were reconciled against the current source and recorded under parent issue [#97](https://github.com/IskanderAbdullin/Analytics/issues/97).
- Separate actionable tickets: [#103 exact capture-window binding](https://github.com/IskanderAbdullin/Analytics/issues/103) and [#104 fail-closed zero-execution support](https://github.com/IskanderAbdullin/Analytics/issues/104).
- These are source-free implementation defects, not evidence of missing market data. No code/test changes or new source runs were made during this review. The current source-free CI status is not verified on the reviewed baseline; do not reuse historical test counts as current-head evidence.
- Canonical next action: [autonomy_state.json](research/autonomy_state.json), stage `RD-ABIDES-PUBLIC-INPUT-INTEGRITY-17`.


- Windows portability remediation is verified: [#105](https://github.com/IskanderAbdullin/Analytics/issues/105) adds standard-library POSIX/Windows nonblocking locks (commit [a75b506](https://github.com/IskanderAbdullin/Analytics/commit/a75b5060e4f9c0137f2422b650309c75433548e8)); [#106](https://github.com/IskanderAbdullin/Analytics/issues/106) adds LF checkout attributes (commit [98e6881](https://github.com/IskanderAbdullin/Analytics/commit/98e6881)). Fresh Windows checkout with `core.autocrlf=true` confirms `i/lf w/lf` for frozen source inputs.
- Windows 11 / Python 3.13 source-free test suite: **498/498 PASS**; focused cross-process lock test PASS. .NET CLI build: **0 warnings, 0 errors**; .NET SelfTests: **134/134 PASS**.
- Exact Linux Python 3.11/3.13 workflow is [run 46497682962](https://github.com/IskanderAbdullin/Analytics/actions/runs/46497682962); verify final conclusion before closing portability tickets.
- The original source-study result remains unchanged; the next scientific work is #103/#104. No new source seeds or private/live-market data used.

- Public-input integrity implementation [b4332dc](https://github.com/IskanderAbdullin/Analytics/commit/b4332dc9a9c3566c8ca9bb90bc372ee31afbfb11) addresses #103/#104: exact original capture-window bounds are retained and enforced; complete zero-execution intervals are opt-in and require explicit trade/book coverage assertions plus full fresh causal L2 tiling; default empty/missing/stale inputs still ABSTAIN.
- New adversarial tests cover capture start/end extension, contained narrowing, forged metadata, explicit empty-clock opt-in, zero-count heldout likelihood, exposure-only zero-event training, all-zero training abstention, stale/missing L2 and replay aliases.
- Exact Windows 11/Python 3.13 results on the implementation: focused ABIDES suite **60/60 PASS**, full source-free suite **508/508 PASS**. GitHub Actions Python 3.11 and 3.13 both pass on the implementation SHA: [run 46500055771](https://github.com/IskanderAbdullin/Analytics/actions/runs/46500055771), [run 46500055796](https://github.com/IskanderAbdullin/Analytics/actions/runs/46500055796).
- .NET Release builds pass and SelfTests are **134/134 PASS**; synthetic CLI detect/fusion/rolling/diagnostic smoke checks pass. #103/#104 remain open only pending genuine Lab Control record/validate evidence; no event is fabricated.

## 2026-11-30 — actual full public capture and explicit-state development

- [Actual capture report](docs/ABIDES_PUBLIC_CAPTURE_RESULT_20261130.md): four pinned-engine attempts on spent seed 3301, all public captures round-trip, identical Poisson repetition bytes, **zero new independent worlds**. All four legacy spread-only fixed windows abstain on observed one-sided book states. Full public-content hashes and all outcomes are in the [original aggregate](fixtures/abides_public_capture_replay_20261130.json), SHA-256 `aa31ae971352cd9749e10d6f190b11bbcbf67790bb281aa6263c02f1cbb08510`.
- Capture code `8717b1393737aa86ff6c2099dff10eca13c0ae9b`: 396 local Python tests, [exact source CI](https://github.com/IskanderAbdullin/Analytics/actions/runs/46464293480) and [exact provenance CI](https://github.com/IskanderAbdullin/Analytics/actions/runs/46464305609) succeeded. Baseline C# 134/0; older 27-suite offline reproducer 204/0. These are implementation checks, not market accuracy.
- [New state-intensity contract](docs/PUBLIC_STATE_INTENSITY.md) represents fresh one-sided/empty states explicitly while retaining full elapsed time. [Development preregistration](research/abides_state_intensity_development_precommit_20261130.json), published in `cfc7759ab41aeb2394774ec8a6b55b2056e688f3`, precedes fitting. That implementation checkpoint was source-free; the subsequent actual-source result is linked below.

- [Actual complete-time state result](docs/ABIDES_PUBLIC_STATE_RESULT_20261130.md): source overlap rejected, fixed-20s negative +8.744381585 LL gain versus TWAP +2.713230763, no new simulations or independent trials. Every elapsed segment and cluster retained. 421 local source tests; [exact public CI](https://github.com/IskanderAbdullin/Analytics/actions/runs/46466561365) and [corrected provenance CI](https://github.com/IskanderAbdullin/Analytics/actions/runs/46466575641) passed at `3caad055...`. Positive LL is directly shown not to be an algorithm classifier. [Actual phase-concentration result](docs/ABIDES_PUBLIC_PHASE_RESULT_20261130.md) now preserves all outcomes: the fixed-cadence negative again exceeds TWAP at 45s. Exact code 72717a29 has 437 source tests and two successful CI workflows. The separately registered marked-recurrence development is next; no new source worlds allocated.

- [Actual marked result](docs/ABIDES_PUBLIC_MARKED_RESULT_20261130.md): all840 outcomes retained, fixed20 still exceeds TWAP at45s. [New source protocol and finite-population argument](docs/PUBLIC_RECURRENCE_SOURCE_STUDY.md) reserve59 calibration plus60 evaluation seed blocks; reservation is not execution.

- [Separate source-coverage audit](docs/PUBLIC_EVENT_STREAM_COVERAGE.md): exact age accounting and failure-aware telemetry reconciliation, 492 public tests; no relaxation of the running frozen method. [Verification](reports/20261130-source-study/coverage-implementation-verification.json).

- [Complete 660-attempt registered source result](docs/PUBLIC_RECURRENCE_SOURCE_RESULT_20261130.md): preserved negative usefulness gate, 144 abstentions, infinity threshold, all outcomes and exact aggregate reconstruction in the [public bundle](fixtures/public_recurrence_source_study_20261130/index.json). Independent scientific review remains pending.

## Earlier immutable research evidence

- **160 genuine ABIDES source cases, seeds 3301–3340:** [source run #44944144915](https://github.com/IskanderAbdullin/Analytics/actions/runs/44944144915), [один и тот же source replay #44944168231](https://github.com/IskanderAbdullin/Analytics/actions/runs/44944168231), [аудит](docs/ABIDES_160_ORIGINAL_SOURCE_AUDIT_20261121.md). Poisson/momentum false positives сохраняются; сгруппированные timestamp ухудшили чувствительность. ДВА workflow на одном источнике — не два независимых эксперимента.
- **Рынок без истинной owner-разметки:** 8 Binance spot архивов / 776 007 исполнений — [negative cross-market](docs/BCH_FOUR_DAY_OCCUPANCY_PANEL_20261121.md); LOBSTER AMZN 269 748 event/book rows — [формат](docs/LOBSTER_AMZN_PUBLIC_SAMPLE_FORMAT_AUDIT_20261121.md). Никакой физической owner идентификации.
- **Source-free M0:** [пререгистрация](docs/CONDITIONAL_M0_TRAIN_ONLY_PREREG_20261122.md), [код](tools/public_m0_train_only.py), [тесты](tests/test_public_m0_train_only.py). Точный GitHub Python workflow [#45020856671](https://github.com/IskanderAbdullin/Analytics/actions/runs/45020856671) на SHA `4f812ecc` завершился SUCCESS, лог показывает **39 PASS** (включая 9 M0). Между SHA `4f812ecc` и `8bd5a83b` изменились **только** план/M1-документ/state, а не Python-код и тесты. Это техническая проверка, **не** статистическая калибровка.
- **HEAD 8bd5a83b CI:** [ABIDES integration #45020935082](https://github.com/IskanderAbdullin/Analytics/actions/runs/45020935082), [seed provenance #45020935078](https://github.com/IskanderAbdullin/Analytics/actions/runs/45020935078), [.NET #45020935086](https://github.com/IskanderAbdullin/Analytics/actions/runs/45020935086), все SUCCESS. Это не независимая проверка новой M1, которую ещё не реализовали.
- **Открытая работа:** [M1 causal L2 pre-registration](docs/CONDITIONAL_M1_LAGGED_L2_PREREG_20261122.md) — **DESIGN ONLY** на исходном HEAD; M2 и независимый run-disjoint holdout ещё не готовы; после исходного SHA M1 добавлен **узкий source-free prototype** по [предкодовой prereg](docs/CONDITIONAL_M1_SOURCE_FREE_IMPLEMENTATION_GATE_20261122.md) с 12 локально проверенными тестами на source-equivalent stub. Точный GitHub M1 Python CI [#45024195498](https://github.com/IskanderAbdullin/Analytics/actions/runs/45024195498) на SHA `0f3728e1` **PASS: 51/51**, включая все 12 M1. Реальные данные не использованы. Ни одного нового source seed не выделено.
- **Контроли и ограничения:** [нулевая гармоника](docs/PERIOD_ZERO_HARMONIC_V2_NEGATIVE_20261122.md), [публичная owner неидентифицируемость](docs/SYNTHETIC_L2_OWNER_NONIDENTIFIABILITY_20261121.md), [условная 500ms неразличимость](docs/INTENSITY_CONDITIONAL_EQUIVALENCE_CLASS_NEGATIVE_20261122.md). Исторические неудачи не скрывать.

**Не подтверждено:** real-market FDR, число физических роботов, обменность кандидатных timing nulls, статистическая значимость M0/M1/M2, фактическое качество конкретного коммерческого источника L2. Нельзя распространять raw vendor archives/секреты.

**Further verified repair:** [provenance CI #45024279130](https://github.com/IskanderAbdullin/Analytics/actions/runs/45024279130) on SHA `24f2e8ff` SUCCESS after restoring living-plan/decision-log markers in concise AGENTS. [M2 preregistration](docs/CONDITIONAL_M2_PREDICTABLE_HISTORY_PREREG_20261122.md) remains DESIGN-ONLY: no tests or source results.


**M2 engineering (not yet independently verified):** preregistration commit `167d9174` precedes source-free scorer `tools/public_m2_train_only.py` and 12 authored tests. Local stand-alone equivalent passed 12/12; exact GitHub Python CI pending. Model fit is NOT market calibration or an actor detector.


**M2 exact CI and later negative:** Python run [#45024579897](https://github.com/IskanderAbdullin/Analytics/actions/runs/45024579897) PASS **63/63** on `8a28d374`, including 12 new M2 tests. Later `10**500` malformed timestamp/rate found uncontrolled OverflowError, added explicit safe-exact-range ABSTAIN and 2 tests; local equivalent 14/14 pass, new GitHub CI pending. Original M2 source data/calibration still absent.


**Original-run allocation integrity (pre-source, no holdout created):** [prereg](docs/CONDITIONAL_SOURCE_RUN_ALLOCATION_INTEGRITY_PREREG_20261122.md) committed before implementation (`fe591340`); source-free checker/tests reject split leakage, replay phases, spent local seeds, missing hard-negative cohorts, oracle fields and malformed registry. Local minimal-ledger 10/10 PASS; exact GitHub full-ledger CI pending. No globally fresh seed claim.


**Verified final source-free branch CI:** [#45025008917](https://github.com/IskanderAbdullin/Analytics/actions/runs/45025008917) exact SHA `32caf2c1` **75/75 Python PASS**, including the two fail-closed M2 overflow tests and all ten allocation-integrity tests with full project ledger. [Provenance #45025008831](https://github.com/IskanderAbdullin/Analytics/actions/runs/45025008831) SUCCESS. Other workflows may remain in progress; no source experiments, independent holdout, market p-values, true actors or real FDR established.


**Hypothetical source-free power negative:** [CI #45038045732](https://github.com/IskanderAbdullin/Analytics/actions/runs/45038045732) exact SHA `e085fac5` PASS 100/100; full 6×3×4 grid code plus [audited selected outcomes](docs/INDEPENDENT_POWER_FEASIBILITY_AUDIT_20261122.md). At n=100, assumed p_pos=.90/p_neg=.02, simultaneous gate power is bounded above by .1326 under any cohort dependence. NOT a measured market/source rate; no new seeds or ABIDES cases. Existing synthetic background false positives remain a larger science risk.


**New negative predictive result (constructed, source-free):** [Exact Python CI #45039673176](https://github.com/IskanderAbdullin/Analytics/actions/runs/45039673176) PASS 149/149 and complete aggregate-only output. [Full report](docs/CROSSMODEL_HELDOUT_LL_NEGATIVE_20261122.md): all 3 non-target tapes M0 LL −3, M2 identical (training chose amplitude 0), M1-v2 worse than M0 in all 3 (ΔLL −0.62266, −0.95913, −0.62266). This is a negative toy result, not independently validated FDR or actor signal.


**Real-source capability audit:** [2026-11-22 source rights/causal L2 report](docs/SOURCE_CAPABILITY_AND_CAUSAL_GATES_20261122.md), based on official LOBSTER output/sample docs, previous source QA and ABIDES evidence. Unverified 1ms event clock/full L2 continuity prevents treating a source-only M1-v2 toy as real-market validated; LOBSTER's book row i is POST-event i. No data/raw source export or new independent model validation.


**Major real historical source-quality negative:** [LOBSTER clock/lag run #45040590585](https://github.com/IskanderAbdullin/Analytics/actions/runs/45040590585), exact original pinned sample, aggregate-only artifact `14761716634`. [Complete report](docs/LOBSTER_PUBLIC_CLOCK_LAG_NEGATIVE_20261122.md): 269747/269748 sub-ms timestamps; 110818 distinct exact source timestamps would merge by floor-to-ms (42.4% groups); 8927/8974 visible executions locally eligible after fixed 1s post-event L2 lag, 43 no prior,4 stale; no labels/FDR. Source workflow manual-only after one run; no raw data export.


**2026-11-22 exact-ns visible type4 source pipeline:** GitHub [public Python CI #45056270305](https://github.com/IskanderAbdullin/Analytics/actions/runs/45056270305) PASS 257/257, post-event-only lagged M1-v3, source-bound original training with consistent visible type4 process, all mathematical tests synthetic. [Scientific independent-source NO-GO audit](docs/NS_VISIBLE_TYPE4_SOURCE_READINESS_AUDIT_20261122.md) lists unresolved real original type4 clock precision, market completeness, rights and power. No true actor labels, real market FDR or new original seeds.


**Model-specific exact-time observability limit:** [source readiness scientific audit](docs/NS_VISIBLE_TYPE4_SOURCE_READINESS_AUDIT_20261122.md) now states that multiple simultaneous visible type4 executions can map to one unique-nanosecond event cluster. The cluster-intensity likelihood is invariant to exact duplicate print timestamps with fixed causal book exposure; raw public visible execution count is reported separately, physical number of parent orders/owners unknown. This is a source-free mathematical limit, not market FDR.


**Final measured active-run checkpoint:** 2026-11-22 18:20:59.267 UTC to 2026-11-22T18:51:15.899Z (30.277 min), no original vendor/simulator source data. [Exact Python source-free CI 267/267 + one-command CLI #45057011095](https://github.com/IskanderAbdullin/Analytics/actions/runs/45057011095); all external-source NO-GO and issue #72/#97 open. Additional retrospective constructed toy check: M0 LL=-2.970004, M1v3 LL=-3.162682, delta=-0.192678 (negative predictive gain, not a market result). Source-clock all-message vs visible type4 distinction and no physical owner/FDR assertion retained.


**ABIDES public source-family scientific NO-GO (2026-11-22):** [CI #45061407632](https://github.com/IskanderAbdullin/Analytics/actions/runs/45061407632) PASS 335/335 source-free tests with two aggregate-only CLI results; [pinned source-family readiness report](docs/ABIDES_SOURCE_FAMILY_CAUSAL_READINESS_AUDIT_20261122.md). Pinned ABIDES Unix-ns EXEC/sparse L2 differs from LOBSTER local-ns visible type4; event-only prior book success can fail full time-window quote age. Source-free non-target regular background has M1v4 LL gain +0.171965 over M0 despite no bot classification. Old 160 genuine original source compact file lacks aligned event/quote vectors so new model original LL cannot be reconstructed. No seed/owner/FDR claims.


**ABIDES lossy CSV exact-ns LL partial identifiability (2026-11-22):** [exact Python source-free CI 364/364 #45062183157](https://github.com/IskanderAbdullin/Analytics/actions/runs/45062183157). [Pinned ABIDES scientific NO-GO audit](docs/ABIDES_SOURCE_FAMILY_CAUSAL_READINESS_AUDIT_20261122.md) now integrates public original capture-profile hard-stop, constructed 1ns-vs-CSV source-time LL bias +0.18232156 and sharp microsecond-bucket LL identification set [-0.192678,-0.010357]. This is NOT a CI or new original source case; real market FDR/owners and original 160-case M1v4 replay remain unknown/unreconstructable.


**Further public trade mark projection many-to-one result:** [exact source-free 366/366 CI #45062443266](https://github.com/IskanderAbdullin/Analytics/actions/runs/45062443266). [ABIDES source-family NO-GO scientific report](docs/ABIDES_SOURCE_FAMILY_CAUSAL_READINESS_AUDIT_20261122.md): two public trade tapes can differ in visible price/quantity/aggressor side while sharing exact event times and sparse book; timing-only M1v4 produces identical projected-feature source hash and heldout LL. Private agent fields are rejected. This is NOT full public source authentication or physical-owner identity. No new market source/seed/FDR.


**SECOND measured source-free continuation complete:** UTC 2026-11-22T19:17:10.421Z to 2026-11-22T19:47:24.649Z (30.237min); [exact Python CI #45062443266](https://github.com/IskanderAbdullin/Analytics/actions/runs/45062443266) PASS 366/366 (code SHA 46ced41f). [Pinned ABIDES source-family NO-GO science report](docs/ABIDES_SOURCE_FAMILY_CAUSAL_READINESS_AUDIT_20261122.md), new non-target LL positive despite no bot, coarse-microsecond partial-identification set (NOT CI), public mark feature-hash omission, original 160 compact not re-scored. No original simulation world, market owner/FDR, new seeds or vendor raw data; master #72 remains open.


- #118 original-world allocation boundary: [design and verified result](docs/ABIDES_WORLD_ALLOCATION_20261203.md), [exact executable](https://github.com/IskanderAbdullin/Analytics/commit/ab64bb6548517d2bbf75e8bbbe12b67daadce9cf), [public CI 541/541 on each Python version](https://github.com/IskanderAbdullin/Analytics/actions/runs/47215088469), [official Lab event](https://github.com/IskanderAbdullin/Analytics/blob/agent/robot-detector-l2-binphase-20261121/reports/osengine-lab/events/20261203T221729948928Z-cc5dd1cf-b435-4174-ae1f-18cb40c5ee7c.json). Source-free structural engineering only; independent acceptance and role-isolated runner migration pending.

- [Role-scoped parent projection candidate, #118](docs/ABIDES_ROLE_PROJECTION_20261203.md): 8 local mocked controls; exact candidate full CI 551/551 each Python 3.11/3.13, provenance/intensity PASS; official Lab pending.


- [Phase receipt linkage, #118](docs/ABIDES_PHASE_RECEIPTS_20261203.md): prior exact candidate 87b145fa, 11/11 local and 562/562 each Python 3.11/3.13, intensity PASS; Lab pending.

- [Phase restart reconciliation, #118](docs/ABIDES_PHASE_RESTART_20261203.md): 8/8 local, exhaustive 64 presence patterns; [exact candidate](https://github.com/IskanderAbdullin/Analytics/commit/6839cbf3457acde90577539753ed1fa45e6c345b) [570/570 each Python 3.11/3.13](https://github.com/IskanderAbdullin/Analytics/actions/runs/47223307168), intensity PASS. No execution authorization or semantic validation; Lab and independent acceptance pending.

- [Completed phase artifact bytes, #118](docs/ABIDES_PHASE_RESTART_20261203.md#follow-up-actual-completed-artifact-byte-verification): [exact code](https://github.com/IskanderAbdullin/Analytics/commit/c6b012cbe473b53518dddd5f672e5c0726f6da12), local 14/14, [Python 576/576 each](https://github.com/IskanderAbdullin/Analytics/actions/runs/47224013160), intensity PASS. Byte verification only; semantics, controller integration, Lab and independent acceptance pending.

- [Independent evaluation acceptance vectors, #118](docs/ABIDES_EVALUATION_ACCEPTANCE_VECTORS_20261204.md): exact finite population joint/primary endpoints; independent toy reference Linux 10/10 and clean Windows 10/10, official Lab 25 events validated. No production verifier, full-suite rerun or new source; scientific gate unchanged. [Exact executable](https://github.com/IskanderAbdullin/Analytics/commit/7285b2e31ac02dc52a6b34433a8e47b2c27a740d), [Lab event](https://github.com/IskanderAbdullin/Analytics/blob/ab5c72cc405063776644b47bbd473c94a222b54d/reports/osengine-lab/events/20261204T162605588526Z-125dad4b-0904-45b2-88c7-b246c9f05cee.json).

- [Independent strict-repeat acceptance reference, #118](docs/ABIDES_STRICT_REPEAT_GATE_REFERENCE_20261204.md): exact SHA-256 checks of nine pinned source/aggregate files, complete 236 calibration and four repeat rows, 24/24 connector assertion groups. Four capture/configuration matches, three strict scored pairs, original strict repeat gate FAIL on identical fixed-20s abstention, zero new trials. [Published evidence](https://github.com/IskanderAbdullin/Analytics/commit/da192fddecd860997954b785cae6e6bb87fafccc); [issue readback](https://github.com/IskanderAbdullin/Analytics/issues/118#issuecomment-7418126927). No production change or new full-suite CI; official Lab pending (remote device and cloud DNS errors). Canonical controller continuation and scientific gate unchanged.

- [Successive snapshot/receipt fork reference, #118](docs/ABIDES_SNAPSHOT_TRANSITION_REFERENCE_20261204.md): 6/6 local, all 49 ordered prefix pairs and 104 rewrites; exact existing receipt cross-check PASS, no real CAS, payload semantics, new sources or release. Official Lab pending; see report for tested blobs and boundaries.
