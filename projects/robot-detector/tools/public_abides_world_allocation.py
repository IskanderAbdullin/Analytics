"""Structural original-world allocation and full-parent projection (issue #118).

No source acquisition or experiment authorization. The two expected digests
must come from a separately trusted freeze record, not from the input claimant.
"""
from dataclasses import dataclass
from datetime import date
from hashlib import sha256
import json
import re

NS = 1_000_000_000
ROLES = ("train", "calibration", "evaluation")
ALLOCATION_SCHEMA = "rd-abides-original-world-allocation-v1"
BINDING_SCHEMA = "rd-abides-original-world-parent-binding-v1"
FIELDS = frozenset(("world_id", "seed_block", "cohort", "role", "simulation_date",
                    "capture_start_ns", "capture_end_ns", "window_start_ns", "window_end_ns"))


class AllocationError(ValueError):
    """Fail closed before source-backed model input is produced."""


def _hex(value):
    return type(value) is str and re.fullmatch(r"[0-9a-f]{64}", value) is not None


def _label(value):
    return type(value) is str and re.fullmatch(r"[A-Za-z0-9_.-]{1,128}", value) is not None


def manifest_sha256(manifest):
    try:
        raw = (json.dumps(manifest, sort_keys=True, separators=(",", ":"),
                          ensure_ascii=True, allow_nan=False) + "\n").encode("ascii")
    except (TypeError, ValueError, OverflowError) as exc:
        raise AllocationError("INVALID_MANIFEST_ENCODING") from exc
    return sha256(raw).hexdigest()


def _pinned(manifest, expected, schema, fields):
    if type(manifest) is not dict or set(manifest) != fields or manifest["schema"] != schema:
        raise AllocationError("INVALID_MANIFEST_SCHEMA_OR_FIELDS")
    if not _hex(expected) or manifest_sha256(manifest) != expected:
        raise AllocationError("MANIFEST_PIN_MISMATCH")


@dataclass(frozen=True)
class BoundWorld:
    world_id: str
    seed_block: int
    cohort: str
    role: str
    simulation_date: str
    capture_start_ns: int
    capture_end_ns: int
    window_start_ns: int
    window_end_ns: int
    parent_sha256: str


def validate_world_allocation(allocation, bindings, *, expected_allocation_sha256,
                              expected_bindings_sha256):
    """Validate both immutable declarations; no source or independence attestation."""
    _pinned(allocation, expected_allocation_sha256, ALLOCATION_SCHEMA, {"schema", "worlds"})
    _pinned(bindings, expected_bindings_sha256, BINDING_SCHEMA,
            {"schema", "allocation_sha256", "parents"})
    if bindings["allocation_sha256"] != expected_allocation_sha256:
        raise AllocationError("PARENT_BINDING_REFERENCES_DIFFERENT_ALLOCATION")
    worlds, parents = allocation["worlds"], bindings["parents"]
    if type(worlds) is not list or not worlds or type(parents) is not dict:
        raise AllocationError("INVALID_WORLD_OR_PARENT_COLLECTION")
    ids, groups, block_roles, digests, roles, result = set(), set(), {}, set(), set(), []
    for w in worlds:
        if type(w) is not dict or set(w) != FIELDS:
            raise AllocationError("INVALID_WORLD_FIELDS")
        wid, block, cohort, role = (w[k] for k in ("world_id", "seed_block", "cohort", "role"))
        if not _label(wid) or not _label(cohort) or type(role) is not str or role not in ROLES:
            raise AllocationError("INVALID_WORLD_LABEL_OR_ROLE")
        if type(block) is not int or not 0 < block < 2**31:
            raise AllocationError("INVALID_SEED_BLOCK")
        if wid in ids or (block, cohort) in groups:
            raise AllocationError("REPEATED_WORLD_OR_SEED_COHORT")
        if block in block_roles and block_roles[block] != role:
            raise AllocationError("SEED_BLOCK_CROSSES_ROLES")
        day = w["simulation_date"]
        try:
            if type(day) is not str or re.fullmatch(r"[0-9]{8}", day) is None:
                raise ValueError("date")
            d = date(int(day[:4]), int(day[4:6]), int(day[6:]))
            if not 1970 <= d.year <= 2261:
                raise ValueError("date range")
        except ValueError as exc:
            raise AllocationError("INVALID_SIMULATION_DATE") from exc
        cs, ce, ws, we = (w[k] for k in ("capture_start_ns", "capture_end_ns",
                                         "window_start_ns", "window_end_ns"))
        if (any(type(x) is not int for x in (cs, ce, ws, we)) or
                not 0 <= cs <= ws < we <= ce <= 86400*NS or
                not 34200*NS <= ws < we <= 57600*NS):
            raise AllocationError("ANALYSIS_WINDOW_OUTSIDE_DECLARED_CAPTURE")
        digest = parents.get(wid)
        if not _hex(digest) or digest in digests:
            raise AllocationError("MISSING_INVALID_OR_REUSED_PARENT_DIGEST")
        ids.add(wid)
        groups.add((block, cohort))
        block_roles[block] = role
        digests.add(digest)
        roles.add(role)
        result.append(BoundWorld(**w, parent_sha256=digest))
    if set(parents) != ids or roles != set(ROLES):
        raise AllocationError("MISSING_OR_EXTRA_PARENT_OR_ROLE")
    return tuple(result)


def build_abides_cases(allocation, bindings, parent_paths, *, expected_allocation_sha256,
                       expected_bindings_sha256):
    """Read exact parent bytes and project internally; never accept caller-supplied slices.

    One selected window per declared world. Legacy helpers remain unguarded;
    source-backed runners must use this boundary before scoring. A distinct
    digest and a declared interval do not prove external source completeness.
    """
    from tools.public_abides_capture import read_capture, midnight_ns
    from tools.public_abides_capture_quality import as_intensity_case

    worlds = validate_world_allocation(allocation, bindings,
        expected_allocation_sha256=expected_allocation_sha256,
        expected_bindings_sha256=expected_bindings_sha256)
    if type(parent_paths) is not dict or set(parent_paths) != {w.world_id for w in worlds}:
        raise AllocationError("PARENT_PATHS_DO_NOT_MATCH_FROZEN_WORLDS")
    validated, row_digests = [], set()
    for w in worlds:
        try:
            capture = read_capture(parent_paths[w.world_id], expected_sha256=w.parent_sha256)
        except (OSError, ValueError, TypeError, OverflowError) as exc:
            raise AllocationError("PARENT_CAPTURE_NOT_VERIFIED") from exc
        if capture.simulation_date != w.simulation_date:
            raise AllocationError("PARENT_CAPTURE_DATE_MISMATCH")
        origin = midnight_ns(w.simulation_date)
        if any(not origin+w.capture_start_ns <= row.epoch_ns < origin+w.capture_end_ns
               for rows in (capture.executions, capture.books) for row in rows):
            raise AllocationError("PARENT_ROWS_OUTSIDE_DECLARED_CAPTURE")
        if capture.public_rows_sha256 in row_digests:
            raise AllocationError("REPEATED_PARENT_PUBLIC_ROWS")
        row_digests.add(capture.public_rows_sha256)
        validated.append((w, capture))
    cases = {role: [] for role in ROLES}
    for w, capture in validated:
        # Original adapter retains the exact causal quote predecessor and all
        # eligible later states; it still abstains on missing/empty exposure.
        cases[w.role].append(as_intensity_case(capture, source_run_label=w.world_id,
                             start_ns=w.window_start_ns, end_ns=w.window_end_ns))
    return {"cases_by_role": {k: tuple(v) for k, v in cases.items()},
            "safe_aggregate": {
                "status": "STRUCTURAL_PARENT_BINDING_ONLY",
                "world_count_by_role": {k: len(v) for k, v in cases.items()},
                "independent_original_source_worlds_verified": False,
                "source_completeness_independently_attested": False,
                "source_experiment_authorized": False,
                "real_market_fdr_known": False,
                "physical_owner_identity_known": False,
                "raw_rows_in_this_summary": False}}
