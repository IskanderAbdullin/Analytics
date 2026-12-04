# Independent exact-HEAD Windows validation — #118, 2026-12-04 UTC

Source [`ada3cbd948f5735a6fbff6b07cd5367da80aede4`](https://github.com/IskanderAbdullin/Analytics/commit/ada3cbd948f5735a6fbff6b07cd5367da80aede4), existing research branch `agent/robot-detector-l2-binphase-20261121`. Independent clean checkout on Windows 11, Python 3.13.17. No changes to detector code, registered protocol, source runs, or seeds.

## Executed result

From `projects/robot-detector`: `py -3.13 -m unittest discover -s tests -p test_*.py`

- Start 2026-12-04 14:42:16.3926262 UTC; finish 14:42:26.5556775 UTC.
- Unittest: Ran 592 tests in 8.798s; OK; process exit 0.
- Previous invocation used a PowerShell stderr pipeline with terminating native-command error; not accepted as a test result. Retried using a separate stdout/stderr capture and exit status.
- Clean source checkout at the stated commit. Prior CI at 81eb5a28 remains historical evidence, not this execution.

## Pinned Lab Control

Canonical Robots commit `41479a1114a3a55670017dad33ff5bc6e72f2434`, `osengine-lab/`. Separate copy extracted byte-for-byte from 37 tracked Git blobs, each verified by Git object SHA. Four canonical blob pins verified: universal_lab.py cc16748ac7c9eb0f19f39ed9d6656bb465b4d4a4; event schema c950cb21526b7328b381904778d26322272191c5; project schema d0b825229fa2596080a7fa1dc524a7b13cbd3a18; requirements d1cfec3aeefd5dc8c157e12c27cc2468bc925b6e. Initial ZIP extraction did not match the raw blob hashes (line-ending conversion suspected); that copy was not used for validation. Official pre-record validation: 20 events, one repository, exit 0. Official record and post-record validation are separate operations; see linked generated event and issue confirmation.

## Remaining boundary

This is an engineering validation and documentation stage, not independent scientific acceptance or a trusted collector implementation. No evidence of process/role isolation, externally authenticated fresh pins, parent/source attestation or evaluation artifact semantics is added by this test rerun. Existing 660-attempt frozen negative study remains unchanged: 516 scored, 144 stale-book abstentions, zero flags, usefulness gate failed. No new simulation, source download, order, or claim of physical owner count or market FDR. #118/#97/#72 remain open. Next: trusted coherent collector/controller and evaluation artifact semantic verification before new source use.

## Official event

Official record and post-record validation succeeded at 2026-12-04 14:44:39.6261687 UTC (21 events, exit 0). [Event](../../../reports/osengine-lab/events/20261204T144438912996Z-994a6bb4-b28e-4c21-be35-4c944e2d9ff0.json). Exact event blob: `120b0d2b85f7c9464bd7899d184c8bda99a68a38`. No historical events changed.
