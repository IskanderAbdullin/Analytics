# Lossless public ABIDES capture and bounded engineering replay

This path captures the anonymous public output of the pinned matching engine before projecting it into a detector's features. It is an engineering input contract. It does not identify physical owners, certify an external feed, or establish real-market false discovery rates.

## What is preserved

`tools/public_abides_capture.py` retains every returned execution row with integer Unix-epoch nanoseconds, integer price in cents, integer quantity and aggressor side. The pinned engine reports the **passive** side, so the adapter inverts BUY/SELL. Private actor and order identities are outside the public schema. Equal-time fills remain separate; their quantities are conserved.

Every returned sparse L2 row is retained in source order, with ordered price/quantity levels on both sides. Empty, locked or crossed states remain observable states. The adapter rejects unequal source-array lengths, time regressions, invalid scalar types, duplicate or unordered levels and excess rows instead of repairing them silently. The canonical versioned JSON and SHA-256 cover all public marks, depth and same-time order. A timing-only model-feature fingerprint is a different object.

The decoder requires an expected SHA-256, exact field allowlists, canonical bytes and unique JSON keys. Writes are exclusive: an existing capture cannot be replaced accidentally. Directly constructed Python dataclasses are revalidated at the quality/model boundary.

## Coverage and causal projection

`tools/public_abides_capture_quality.py` audits a fixed interval, both at execution times and over its complete elapsed duration. The existing 1-second lag and 10-second maximum book age are unchanged. An invalid most-recent book state prevents eligibility; the audit never borrows an older valid quote past it. Missing initial exposure, stale quiet time and one-sided/crossed book periods cause explicit abstention.

All same-time book snapshots remain in the capture. Only the final returned state at a given time is projected into the delayed BBO model, becoming available after the lag. This is a declared projection, not a claim to know intermediate exchange sequencing. A wholly covered interval with no executions has coverage but no sample on which to fit an execution model.

The quality output reports exact duration by status, execution rows by status, quantity, excluded boundary/outside-window rows and the full capture digest. `as_intensity_case` connects a qualified capture to the previously tested M0/M1v4 arithmetic. Coverage under the observed simulator capture remains distinct from independent source-completeness attestation.

## Frozen replay

The [precommit](../research/abides_capture_replay_precommit_20261130.json) was published in commit `c5c604f9f6be220e1e6e34eea0800205daf26df9` before engine execution. It specifies four attempts: two identical Poisson-null repetitions, one fixed-20-second hard negative and one TWAP-45-second positive, all on previously spent seed 3301. They allocate **zero new independent worlds**. The interval is fixed at 09:31–09:37 within a 09:30–09:38 session on simulated date 2021-02-05; depth is five levels per side.

Use a separate clean checkout of [ABIDES at the pinned revision](https://github.com/GabrieleDiCorato/abides-ng/tree/ac7a2a7bf6e406cd2bbed887e22c5a5a790bb242), with its BSD-3-Clause notices, and an isolated environment containing the `abides-core` and `abides-markets` projects. The market package distribution is named `abides-ng`. Its build configuration bundles a core copy even for an editable install. The runner therefore selects the verified checkout paths before first engine import and rejects a foreign module that was already loaded. Both revision and imported paths are checked; this is not a version-string-only check.

From `projects/robot-detector`:

```sh
python -m unittest discover -s tests -p 'test_public_abides_capture*.py' -v
python -m tools.abides_capture_replay \
  --engine-root /absolute/path/to/abides-ng \
  --output-root data/raw/capture-replay-20261130
```

The output directory must not exist. The runner records an intent before each attempt, saves the full public capture locally, checks its readback and records all successes, coverage abstentions and failures. It makes no automatic engine retry. Local diagnostic text may contain simulator internals and stays with ignored raw data; the aggregate contains only the error type. Controlled scenario execution counts are read only after constructing the public projection. No identities enter the public artifact or model.

Only reviewed aggregate reports, code, protocol, dependency versions and tests belong in GitHub. Do not commit raw tapes or local diagnostic text. Preserve failed attempts when designing a subsequent corrected protocol. Replaying the same seeded world is a reproducibility check, not another statistical observation.

## Verification scope

The source-free capture and runner tests exercise one-nanosecond distinctions above the floating-point exactness range, print/lot conservation, all-mark and depth digests, causal coverage, invalid inputs, hidden-ID exclusion, no-overwrite behavior and complete failed-attempt accounting. Runner tests use a mock engine and cannot establish that a real simulation succeeded. Actual engine results are recorded separately after execution.

The [consolidated research route](RESEARCH_SYNTHESIS_20261130.md), [GOAL](../GOAL.md) and master [#72](https://github.com/IskanderAbdullin/Analytics/issues/72) remain authoritative for scientific acceptance. Capturing exact source bytes is necessary input work; it is not a completed scientific release.
