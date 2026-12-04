# Prospective ABIDES snapshot envelope — #118, 2026-12-04 UTC

[Preregistered change plan](https://github.com/IskanderAbdullin/Analytics/issues/118#issuecomment-7412744562). Base [25f653f6](https://github.com/IskanderAbdullin/Analytics/commit/25f653f66b973391052dee9e45d66b4d80965513); executable [81eb5a28](https://github.com/IskanderAbdullin/Analytics/commit/81eb5a283f2dfefce46b8957fae4d8293f7fb064). Continue the existing #118 integrity work, not the frozen source runner.

## Implemented

New `tools/public_abides_snapshot_envelope.py` validates one canonical byte envelope against an independently supplied snapshot hash and a separate context hash. Exactly 15 fixed slots bind context, specification, allocation, parent binding declarations, each role's intent/receipt/outcome, frozen model and calibration artifact. Missing keys are not equivalent to explicit observed absence. Every present byte sequence must match its pin; required declarations cannot be absent. The existing receipt-chain and payload verifier receives all observed outcome slots, so orphan payloads for incomplete phases are refused rather than silently removed. The specification and allocation/bindings remain context-bound even before calibration completion. On a completed calibration it invokes the existing semantic recomputation on the same bytes, including risk bound and block maxima. No change to existing source runners, prior protocols or historical results.

An envelope is not a filesystem snapshot collector, a trusted external authority or proof of absence. Incomplete payloads must be kept by the caller for reconciliation; no restart, evaluation or retry is authorized. The model and scores are not regenerated, source worlds and parent completeness are not independently attested, and role-specific storage/process isolation remains absent. No source acquisition or simulation.

## Executed evidence

Local Python 3.13.5: `python -m unittest discover -s tests -p 'test_public_abides_snapshot_envelope.py' -v` **7/7 PASS**, 0.063 s, exit 0 at 13:23:45 UTC; compileall PASS. Isolated reconstructed dependency blobs verified against GitHub:
- receipts f8adb629000713401e6c58fdfa6710fd9c9ed521
- restart 92a087be4dcf9454b162a68a35cb46abee53df73
- allocation ef3ce3ba9e30f580038f0150cb4bad7390c33494
- calibration verifier 89e01490ba5b8da92e29ed1c9e9e57dbaf6d7612
- finite calibration d11d93d8e2151db8822d56eed32c959a1b13c601

The local intensity rescaling module was a stand-in containing only the identical Abstain class definition; existing calibration fixture helpers were manually copied, not a full checkout. New source/test Git blobs matched local and remote readback: 9b9bdb426668fca12c9e9866965436ce0ed1b0a1 / 235a2880f315bde1baca11ade9c79e5b10e6a570. Verified seven valid ordered prefixes/in-doubt states, wrong context/snapshot pins, noncanonical envelope, missing/extra/required-null or mutable slots, changed/unpinned bytes, re-pinned orphan payloads, re-pinned wrong calibration and declaration drift before calibration. No genuine source cases involved.

Exact executable public CI, completed/success:
- [Python matrix 47343479972](https://github.com/IskanderAbdullin/Analytics/actions/runs/47343479972): Python 3.13 job 145077030976, **592/592**, 3.700s; Python 3.11 job 145077031456, **592/592**, 4.311s.
- [Intensity CI 47343479887](https://github.com/IskanderAbdullin/Analytics/actions/runs/47343479887): job 145077030301, **591/591**, 3.491s, including all seven new tests.
- Job logs explicitly show checkout of 81eb5a283f2dfefce46b8957fae4d8293f7fb064. Counts not pooled. GitHub emitted Node 20 deprecation warnings; no failed job. Official pinned Lab Control record/validate not run; no new event or fake provenance. Local direct Git DNS failed at 13:19:48 UTC, genuine checkout unavailable; connector and exact public CI used instead. No paired machine workload or browser actions performed.

## Chronology and next action

Request marker ~13:18 UTC (minute precision); first local measurement 13:19:48 UTC; local test 13:23:45 UTC; exact candidate CI finished about 13:24:50 UTC; checkpoint preparation 13:25:47 UTC. Separately measured active duration unavailable. No new sources, seeds, orders or market data; frozen 660 attempts / 516 scored / 144 abstain / zero flags, scientific usefulness FAIL unchanged. No owner identity/count or real-market FDR established.

Next: implement trusted coherent collector/controller with external anchor and role isolation, preserve in-doubt/orphan evidence, verify real parent attestation and official pinned Lab; independent acceptance required before new source use. #118/#97/#72 stay open.
