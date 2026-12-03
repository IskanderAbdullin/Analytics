"""Prospective #118 role-scoped projection; not an authorization boundary.

The controller checks all parents without projecting any windows. Each worker
receives only its role grant, independently pinned by that controller, and its
role's parent paths. This does not authenticate sources or isolate processes.
"""
from dataclasses import asdict, dataclass, fields
from tools.public_abides_world_allocation import (
    AllocationError, BoundWorld, ROLES, manifest_sha256, validate_world_allocation,
)

GRANT_SCHEMA = "rd-abides-role-projection-grant-v1"
WORLD_FIELDS = {f.name for f in fields(BoundWorld)} | {"public_rows_sha256"}


def _hex(value):
    return type(value) is str and len(value) == 64 and all(c in "0123456789abcdef" for c in value)


def _read_parent(world, path):
    from tools.public_abides_capture import read_capture, midnight_ns

    try:
        capture = read_capture(path, expected_sha256=world.parent_sha256)
    except (OSError, ValueError, TypeError, OverflowError) as exc:
        raise AllocationError("PARENT_CAPTURE_NOT_VERIFIED") from exc
    if capture.simulation_date != world.simulation_date:
        raise AllocationError("PARENT_CAPTURE_DATE_MISMATCH")
    origin = midnight_ns(world.simulation_date)
    if any(not origin + world.capture_start_ns <= row.epoch_ns < origin + world.capture_end_ns
           for rows in (capture.executions, capture.books) for row in rows):
        raise AllocationError("PARENT_ROWS_OUTSIDE_DECLARED_CAPTURE")
    if not _hex(capture.public_rows_sha256):
        raise AllocationError("INVALID_PARENT_ROW_DIGEST")
    return capture


def preflight_role_grants(allocation, bindings, parent_paths, *,
                         expected_allocation_sha256, expected_bindings_sha256):
    """Controller only: verify all parents, return unprojected per-role grants.

    The controller must separately attest source provenance and persist trusted
    grant pins. A caller-supplied digest alone is not authorization.
    """
    worlds = validate_world_allocation(
        allocation, bindings, expected_allocation_sha256=expected_allocation_sha256,
        expected_bindings_sha256=expected_bindings_sha256)
    if type(parent_paths) is not dict or set(parent_paths) != {w.world_id for w in worlds}:
        raise AllocationError("PARENT_PATHS_DO_NOT_MATCH_FROZEN_WORLDS")
    grants = {role: {"schema": GRANT_SCHEMA, "role": role,
                     "allocation_sha256": expected_allocation_sha256,
                     "bindings_sha256": expected_bindings_sha256, "worlds": []}
              for role in ROLES}
    seen = set()
    for world in worlds:
        capture = _read_parent(world, parent_paths[world.world_id])
        row_digest = capture.public_rows_sha256
        if row_digest in seen:
            raise AllocationError("REPEATED_PARENT_PUBLIC_ROWS")
        seen.add(row_digest)
        grants[world.role]["worlds"].append({**asdict(world), "public_rows_sha256": row_digest})
    for grant in grants.values():
        grant["worlds"].sort(key=lambda w: w["world_id"])
    return grants


@dataclass(frozen=True)
class RoleProjection:
    world_id: str
    status: str
    case: object = None
    reason: str | None = None


def project_role_cases(grant, parent_paths, *, expected_role, expected_grant_sha256):
    """Worker input contract; no filesystem sandbox or phase authority implied."""
    from tools.public_abides_capture_quality import as_intensity_case
    from tools.public_intensity_rescaling import Abstain

    if (type(grant) is not dict or set(grant) != {
            "schema", "role", "allocation_sha256", "bindings_sha256", "worlds"}
            or grant["schema"] != GRANT_SCHEMA or type(expected_role) is not str
            or expected_role not in ROLES or grant["role"] != expected_role
            or not _hex(grant["allocation_sha256"]) or not _hex(grant["bindings_sha256"])
            or not _hex(expected_grant_sha256) or manifest_sha256(grant) != expected_grant_sha256):
        raise AllocationError("ROLE_GRANT_MISMATCH")
    entries = grant["worlds"]
    if type(entries) is not list or not entries:
        raise AllocationError("EMPTY_ROLE_GRANT")
    worlds = []
    seen_ids, seen_parents, seen_rows = set(), set(), set()
    for entry in entries:
        if (type(entry) is not dict or set(entry) != WORLD_FIELDS
                or entry["role"] != expected_role or type(entry["world_id"]) is not str
                or not entry["world_id"] or not _hex(entry["parent_sha256"])
                or not _hex(entry["public_rows_sha256"])):
            raise AllocationError("INVALID_ROLE_GRANT_WORLD")
        world = BoundWorld(**{k: v for k, v in entry.items() if k != "public_rows_sha256"})
        rows = entry["public_rows_sha256"]
        if world.world_id in seen_ids or world.parent_sha256 in seen_parents or rows in seen_rows:
            raise AllocationError("REPEATED_ROLE_GRANT_WORLD")
        seen_ids.add(world.world_id)
        seen_parents.add(world.parent_sha256)
        seen_rows.add(rows)
        worlds.append((world, rows))
    if type(parent_paths) is not dict or set(parent_paths) != seen_ids:
        raise AllocationError("ROLE_PARENT_PATHS_DO_NOT_MATCH_GRANT")
    # Validate all role-local parents before any projection; no other role paths.
    validated = []
    for world, rows in worlds:
        capture = _read_parent(world, parent_paths[world.world_id])
        if capture.public_rows_sha256 != rows:
            raise AllocationError("ROLE_PARENT_ROWS_MISMATCH")
        validated.append((world, capture))
    result = []
    for world, capture in validated:
        try:
            case = as_intensity_case(capture, source_run_label=world.world_id,
                                     start_ns=world.window_start_ns, end_ns=world.window_end_ns)
        except Abstain as exc:
            result.append(RoleProjection(world.world_id, "ABSTAIN", reason=str(exc)))
        else:
            result.append(RoleProjection(world.world_id, "ELIGIBLE", case))
    return tuple(result)
