# Independent evaluation acceptance vectors — 2026-12-04 UTC (#118)

## Scope and result

This is an independent source-free numerical and semantic reference for future evaluation artifact verification, not a production verifier or a new scientific study. It uses the frozen 2026-11-30 protocol (blob f47659c38d4f88b1f2a7ff8b4d06495cc60b6008) at research HEAD fcf73fa4ea024931fd33f36fb0e8c15399024695. [Predeclared task comment](https://github.com/IskanderAbdullin/Analytics/issues/118#issuecomment-7417306166). Existing [#118](https://github.com/IskanderAbdullin/Analytics/issues/118), [#97](https://github.com/IskanderAbdullin/Analytics/issues/97) and [#72](https://github.com/IskanderAbdullin/Analytics/issues/72) remain open. No duplicate collector implementation, no frozen rule change, no new seed draw, simulator or market source run.

At M = 2,147,483,549 - 59 = 2,147,483,490, n = 60 and one-sided exact hypergeometric tail 1/20, the independently computed integer endpoints (using rational sums and checking adjacent integer inequalities) are:

| Endpoint | Count / 60 | Population endpoint | Fraction | Original criterion |
|---|---:|---:|---:|---|
| Joint negative any-alarm upper | 0 | 104588700 | 0.04870291226313456 | PASS <= 0.05 |
| Joint negative any-alarm upper | 1 | 164583122 | 0.07663999409839467 | FAIL |
| Joint negative any-alarm upper | 2 | 217402410 | 0.10123589355278349 | FAIL |
| Primary sensitivity lower | 45 | 1377525205 | 0.6414602074542608 | FAIL >= 0.65 |
| Primary sensitivity lower | 46 | 1416304913 | 0.6595184175315825 | PASS bound, FAIL observed 0.8 |
| Primary sensitivity lower | 47 | 1455472410 | 0.677757205947134 | PASS bound, FAIL observed 0.8 |
| Primary sensitivity lower | 48 | 1495057114 | 0.696190271525673 | PASS both |
| Primary sensitivity lower | 52 | 1658415720 | 0.772260055885226 | PASS both |

Consequently the frozen numerical decision requires **zero flagged negative seed blocks, at least 48 flagged primary intended positives, at least 57 SCORED cases in each of seven cohorts, and the separate repeat gate**. All 60 allocated positive blocks remain in the sensitivity denominator. Multiple negative flags within the same seed block count once by logical OR, not as independent trials or 240 independent observations. No threshold tie or zero score triggers a flag. A valid infinity calibration suppresses every flag, but cannot pass primary sensitivity. An unscored row is a non-alarm decision, not evidence of absence; coverage remains a separate gate. The observed primary 52 eligible cases in the frozen study would allow at most four misses among eligible cases for a 48/60 sensitivity result, but its actual infinity threshold produces zero flags. No counterfactual result or relaxation is claimed.

## Reproduce and integrate

[Exact standalone reference](../research/evaluation_acceptance_vectors_20261204.py), executable commit [7285b2e31ac02dc52a6b34433a8e47b2c27a740d](https://github.com/IskanderAbdullin/Analytics/commit/7285b2e31ac02dc52a6b34433a8e47b2c27a740d). Git blob 5115c9af3f761a7b41cfbbe936091949dd08ea64; SHA-256 8f0424e3463d77f169bd958480e4927f997660d57855fed8985c533676a6f317.

From project root:
```
python research/evaluation_acceptance_vectors_20261204.py
```

Ten reference tests exercise strict ties, zero, infinity, paired OR, missing/foreign allocation, abstain/failed coverage 57 versus 56, intention-to-inject denominator 48 versus 47, invalid scores/status, separate repeat failure, exact adjacent integer bounds. Reference fixture labels 1..60 are not sampled seeds. Exact reference results: Linux Python 3.13.5 10/10 PASS, 0.123s, exit 0; Windows 11 Python 3.13.17 clean checkout at 7285b2e3, exact blob confirmed, 10/10 PASS, 0.207s, exit 0. Counts are not pooled. No new full-suite or CI result is asserted.

Production acceptance should additionally verify raw duplicate rows before dictionary conversion, exact world identity and phase, canonical bytes, external pins, source/parent attestation, model/score generation and independent review. This toy uses an in-memory mapping and an already supplied repeat Boolean and threshold; it is not an authorization or source of trusted pins. The original 660-attempt negative result (516 scored, 144 abstain, zero flags; scientific usefulness FAIL) is unchanged. Real-market FDR and physical owners/count unknown.

## Lab Control and chronology

Local container Git DNS failed at 16:20:59 UTC; connector and separate clean Windows Workspace checkout used. Resource observations before remote work: selected computer 51.59% free RAM, CPU load 28%; other computer 26.32% free RAM. All 37 tracked module blobs matched Robots@41479a1114a3a55670017dad33ff5bc6e72f2434. Initial global Python Lab validation failed due to missing jsonschema; created a separate venv, installed pinned requirements (jsonschema 4.26.0), and reran successfully. No system environment or existing trading installation changed.

Official Lab pre-record validation 24 events PASS, record and post-record validation 25 events PASS (exit 0), observed at 16:26:06 UTC. [Published event](https://github.com/IskanderAbdullin/Analytics/blob/ab5c72cc405063776644b47bbd473c94a222b54d/reports/osengine-lab/events/20261204T162605588526Z-125dad4b-0904-45b2-88c7-b246c9f05cee.json). Raw event Git blob 273636affee70e9ef9b6d4710e23385e66a83832 (4,295 bytes, raw exact connector readback); local attribute-filtered hash 570e59d2922835d0921a04c6d67dc538f2e99ffa. The difference was verified as filtered versus unfiltered hashing, not a semantic change. No historical event edited.

Request marker 16:19 UTC (minute precision); local test finished 16:22:48 UTC; Windows exact source tested before official Lab event; end checkpoint ~16:27 UTC. Active duration separately unmeasured. Next: continue canonical #118 trusted collector/controller and evaluation artifact semantic verification, using this reference as an independent check without changing the frozen study.
