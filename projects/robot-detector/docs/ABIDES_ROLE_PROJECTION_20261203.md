# ABIDES role-scoped projection candidate — #118, 2026-12-03 UTC

Predeclared [change plan](https://github.com/IskanderAbdullin/Analytics/issues/118#issuecomment-7394548060); base [12be4b68](https://github.com/IskanderAbdullin/Analytics/commit/12be4b68b44472180ca52ec6207f6aa5f1c2afc5). No change to the historical 660-attempt runner or study. No engine executions, fresh seeds, data acquisition, orders, scientific acceptance or release.

## Implementation

New `tools/public_abides_role_projection.py`: structural controller preflight validates both existing manifests, every exact parent, capture date/bounds and distinct public row digest; it performs no window projection. The controller returns separate role grants, each with the original allocation/binding pins and only the selected worlds. A worker must be supplied an independently trusted expected role and grant digest, and exactly its own parent paths. Re-read exact parent bytes, recheck row identity and validate all role-local parents before projecting. Typed eligibility abstentions retain world identity, status and reason; structural errors abort. The old all-role function is unchanged.

These APIs do not implement OS access isolation, independent external source/parent attestation, trusted receipt storage, chronological phase authorization, training freeze, calibration recomputation or restart handling. Grants are internal, not exported safe aggregates. A caller-created pin does not establish trust. No claim of protection from a malicious process.

## Verification

Python 3.13.5, isolated local reproduction; original world allocation module reconstructed byte-identically (Git blob ef3ce3ba9e30f580038f0150cb4bad7390c33494). Candidate source blob 55fca77b4ae12574c1d106f16582e06061483f8d, test blob e601a459290c008422b043761b578e97e497c0a2.

`PYTHONPATH=.:tests python -m unittest -v test_public_abides_role_projection.RoleBoundaryTests`: **8/8 PASS**, exit 0, 0.005 seconds unittest runtime, observed UTC 22:42:11. Capture reader, adapter and Abstain mocked; manifest validation actual. Tests: no projection during preflight, role subset with evaluation first in manifest, duplicate rows/date/bounds rejection, wrong role/pin/path set before reads, mixed role rejection, own-role-only reads and projection, retained abstention, modified parent/row digest rejection before any projection. Two additional actual-adapter fixture integration tests included; full checkout and CI pending at writing.

Direct local git ls-remote failed DNS at 22:39:43 UTC. Read-only paired device discovery/health did not establish required CPU/RAM reserve or approved RDC test path; no remote commands. Official pinned Lab Control record/validate pending a genuine permitted checkout. First observed UTC 22:39:43; test readout 22:42:11; actual active duration not measured.

## Next

Verify exact published-head full Python CI and official Lab. Integrate the role-local interface into a separate prospective runner with independently pinned write-once phase receipts and external parent attestation. Preserve all prior scientific and formal acceptance blockers. #118/#72 remain open.

## Published exact-head verification — 2026-12-03

Candidate [d3f9ea96](https://github.com/IskanderAbdullin/Analytics/commit/d3f9ea96258090b1de3cee13fd5805a9ffb19b26) was atomically fast-forward published and both candidate blobs read back with the local tested hashes. [Push Python CI 47220368051](https://github.com/IskanderAbdullin/Analytics/actions/runs/47220368051) completed successfully: job 144660703454 Python 3.11, **551/551**, 4.292s; job 144660704167 Python 3.13, **551/551**, 4.153s; actual test log at 22:43:49 UTC. Includes all ten new tests (eight mock boundary plus two actual fixture/adapter). [Provenance 47220368038](https://github.com/IskanderAbdullin/Analytics/actions/runs/47220368038) and [intensity 47220368076](https://github.com/IskanderAbdullin/Analytics/actions/runs/47220368076) completed success at the same exact SHA. Checkpoint below 30,000 bytes. No new official Lab event or formal acceptance; code-level role boundary does not establish process isolation or trusted phase chronology. Prior frozen scientific FAIL unchanged.
