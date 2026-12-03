# ABIDES prospective phase receipt linkage — #118, 2026-12-03 UTC

Predeclared [change plan](https://github.com/IskanderAbdullin/Analytics/issues/118#issuecomment-7394741647), base [cd06ed78](https://github.com/IskanderAbdullin/Analytics/commit/cd06ed78479632274e3db6d3d1c23c74e0eb2a7f). Candidate [87b145fa](https://github.com/IskanderAbdullin/Analytics/commit/87b145fa235323e05f13b29b81e41f440036d63f). Previous role projection report: [ABIDES_ROLE_PROJECTION_20261203.md](ABIDES_ROLE_PROJECTION_20261203.md).

## What changed

A standalone standard-library module `tools/public_abides_phase_receipts.py` implements a strictly pinned context (run ID, executable commit, spec, allocation, bindings and three distinct role-grant hashes). Exact ordered receipt predecessors derive train, calibration and evaluation intents. An outcome receipt binds its exact intent, model and outcome digests, and the calibration digest as appropriate. Calibration/evaluation cannot silently change the declared frozen model; evaluation cannot change calibration. No phase is advanced automatically. Local publication writes a temporary file, flushes and fsyncs it, then atomically links to a destination without replacing it; an existing destination is an error even for identical content. Unsupported hard links fail closed. The controller must reconcile existing intent/outcome and trusted pins before restart; no power-loss directory durability or filesystem tamper resistance is claimed.

**Scope:** these are structural linkage primitives, not an integrated runner, phase authority, verified artifact semantics, independent source attestation, trusted storage, OS isolation, or evidence of completed learning. A caller who generates all its own pins does not establish external trust. Actual artifact bytes, exact complete outcome matrix, calibration recomputation and validation of source, phase authority and restart decisions remain separate required gates. Existing role projection, historical runner and frozen source result are unchanged.

## Reproduction and evidence

`PYTHONPATH=. python -m unittest discover -s tests -v` in an isolated directory containing only the two new files: Python 3.13.5, **11/11 PASS**, exit 0, 0.012s unittest duration, observed 22:50:03 UTC. Local Git blob IDs exactly match both created and read-back GitHub blobs:
- source `f8adb629000713401e6c58fdfa6710fd9c9ed521`
- tests `e00f75083bfe977cb4bad7be4663316d1eeda197`

Constructed tests cover valid chain; missing/reversed predecessors; wrong predecessor pins; run/spec/code/allocation/binding drift; duplicate role-grant digests; re-pinned model substitution; missing or changed calibration digest; intent/outcome identity; invalid artifact pin; no replacement including identical content; link failure leaves no destination or temporary file. No actual sources, trading or engine calls. The candidate was published as an atomic non-force update of the existing research branch, after verifying the base and local blob IDs. Both files were read back at the exact candidate.

Exact public [Python matrix CI 47221568608](https://github.com/IskanderAbdullin/Analytics/actions/runs/47221568608) reports completed/success: job 144664868154 Python 3.11 **562/562** (4.176s) and job 144664868547 Python 3.13 **562/562** (3.308s), actual log at 22:50:49 UTC. [Intensity CI 47221568604](https://github.com/IskanderAbdullin/Analytics/actions/runs/47221568604) completed/success at the same candidate. The prior 551/551 and provenance CI are separate earlier evidence. No new scientific simulation or independent market test.

## Chronology and remaining gates

Available request marker 22:48 UTC; first observed environment clock 22:49:16 UTC (git ls-remote failed DNS); local test readout 22:50:03; exact CI logs 22:50:49. Active agent duration not separately measured. Direct GitHub DNS inaccessible. Read-only paired Windows discovery/health showed online device but GUI_HELPER_NOT_RUNNING, no display/capture/input, and no CPU/RAM reserve evidence. No remote commands, settings or personal browser changes. Official pinned Lab record/validate not executed; do not replace it with a fabricated event. No formal independent acceptance.

Next: integrate controller-side verified intent/outcome persistence and trusted pins with role-local projections, check actual model/artifact identities and recompute calibration on exact preregistered retained outcome matrix before evaluation; add restart and conflicting-receipt tests, independently attest parents and process/storage access. Obtain approved genuine checkout for official Lab. #118/#97/#72 stay open. Original 660 attempts: 516 scored, 144 abstained, zero flags; scientific usefulness gate FAIL. Real-market FDR and physical-owner count remain unknown.
