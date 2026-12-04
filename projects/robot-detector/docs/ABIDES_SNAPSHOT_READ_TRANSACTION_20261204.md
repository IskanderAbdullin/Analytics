# Coherent local snapshot read transaction reference — #118, 2026-12-04 UTC

## Scope and preregistration

[Predeclared plan](https://github.com/IskanderAbdullin/Analytics/issues/118#issuecomment-7423639273); inspected branch HEAD [9766608d](https://github.com/IskanderAbdullin/Analytics/commit/9766608d63da71e52aad60f885dc912025ed4be5), envelope source blob `9b9bdb426668fca12c9e9866965436ce0ed1b0a1`. This complements the prior transactional **anchor append** reference: it tests **reading** head and 15 explicit slots together from one local SQLite WAL database. No production collector, frozen protocol, or source runner changed.

A test-only atomic writer updates the head and all slot rows in one transaction. The reader begins one read-only transaction, reads the head, permits a deliberately interleaved writer commit on a second connection, then reads all slots. The structural verifier checks exact manifest and independent expected context/pin, canonical bytes, exact explicit slot set, slot presence/digests, and seven legal phase prefixes. An explicit null row is distinct from an absent row; rejected orphan payloads remain in the observation/storage. This is a reference fixture, not a claim that SQLite alone is sufficient for external authority.

| Constructed control | Result |
|---|---|
| Seven legal ordered phase prefixes | all accepted structurally |
| Six interleaved commits, transactional reader | 6/6 coherent old snapshots; subsequent reads new snapshot |
| Same six commits, two autocommit reads | 6/6 mixed snapshots rejected |
| Old expected pin after writer advanced before read; old bundle against new pin | rejected |
| Missing/extra slots, wrong type, altered bytes, invalid manifest/context | rejected |
| Four re-pinned orphan/incomplete states | refused; raw observations retained |
| Three incomplete-intent states | structurally observable, never execution-authorized |

A coherent old snapshot **does not imply latest head**, an independently authorized anchor, or semantic validity of scores. The local writer is deliberately test-only; no production storage/absence, source/parent attestation, phase authority, role isolation, actual score generation or scientific acceptance is claimed. All such flags remain false. Do not rerun or alter the frozen study.

## Exact executed evidence

```text
python projects/robot-detector/research/snapshot_read_transaction_reference_20261204.py
```

- Linux Python 3.13.5 / SQLite 3.46.1: compile and **10/10**, 0.111 s, exit 0, 2026-12-04 20:40:23–20:40:25 UTC. Source Git blob `42c0edecbd98dbcbb4acefa6a2bdf15800acbc64`, SHA-256 `e5599dac869500621d98dadf7367b0d282976524b3df85f672dbc1c030a79ed6`.
- Published executable [07c89cbf](https://github.com/IskanderAbdullin/Analytics/commit/07c89cbf4456c2ce88df2ae3c795192450869f2c), exact blob read back.
- Independent clean Windows 11 checkout of that exact commit; raw source blob confirmed. Python 3.13.17 / SQLite 3.50.4: **10/10**, 0.585 s unittest, exit 0, 20:43:24.9621962–20:43:25.8660586 UTC. Counts are not pooled. Full project suite/CI not rerun by this stage.

## Official Lab Control and operational boundaries

Separate exact copy of canonical Robots@41479a1114a3a55670017dad33ff5bc6e72f2434/osengine-lab: all 37 tracked file byte lengths and Git object hashes matched the pinned tree after CRLF-to-LF normalization of the existing separate copy. Original installation unchanged. Existing isolated venv supplied jsonschema. Official pre-record validation 30 events, exit 0; record at 20:44:40.829200 UTC; official post-record validation **31 events, exit 0**. [Generated event](../../../reports/osengine-lab/events/20261204T204440921673Z-6645bb90-c5fe-469c-8bfa-ed252690b4bb.json), raw Git blob `72d145581e248be3e7860923f8cf09c7887b3343`. No historical event changed.

Cloud direct Git DNS failed; alternative connector and authorized isolated Windows checkout worked. First default PowerShell path on the selected device failed; exact executable path resolved it. Global Python lacked jsonschema; verified existing separate venv used. First long terminal command exceeded shell length; separate checked script succeeded. Start marker ~20:38 UTC; active duration not separately measured.

The frozen 660-attempt result remains 516 scored, 144 abstained, zero flags, scientific usefulness FAIL. Zero new simulations, seeds, data acquisitions or orders. Physical owner count and real-market FDR remain unknown. Next: use this reference to inform trusted coherent collector integration with external monotone pins and semantic/role/source attestation; keep orphan/in-doubt evidence and independent acceptance gates. #118/#97/#72 remain open. The separate prior evaluation-verifier Lab status is not retroactively changed by this reference event.
