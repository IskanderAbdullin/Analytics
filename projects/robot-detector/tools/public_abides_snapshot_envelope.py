"""Read-only #118 snapshot envelope. No authority or storage attestation."""
import hashlib
import json

from tools.public_abides_phase_receipts import PhaseError, ROLES, canonical_bytes
from tools.public_abides_phase_restart import verify_completed_artifacts
from tools.public_abides_calibration_verification import verify_seed_block_calibration
from tools.public_abides_world_allocation import validate_world_allocation

SCHEMA = "rd-phase-snapshot-envelope-v1"
REQUIRED = frozenset(("context", "spec", "allocation", "bindings"))
SLOTS = REQUIRED | {"model", "calibration"} | {
    f"{role}.{kind}" for role in ROLES for kind in ("intent", "receipt", "outcome")
}


def _require(condition, reason):
    if not condition:
        raise PhaseError(reason)


def _hex(value):
    return type(value) is str and len(value) == 64 and all(c in "0123456789abcdef" for c in value)


def _sha(raw):
    return hashlib.sha256(raw).hexdigest()


def _object(raw):
    _require(type(raw) is bytes, "INVALID_SNAPSHOT_OBJECT_BYTES")
    try:
        value = json.loads(raw.decode("ascii"))
        _require(type(value) is dict and canonical_bytes(value) == raw,
                 "NONCANONICAL_SNAPSHOT_OBJECT")
    except (UnicodeError, ValueError, RecursionError) as exc:
        raise PhaseError("INVALID_CANONICAL_SNAPSHOT_OBJECT") from exc
    return value


def verify_snapshot_envelope(manifest_bytes, observed_slots, *, expected_snapshot_sha256,
                             expected_context_sha256):
    """Verify one immutable byte bundle against independently anchored pins.

    Every slot is explicit, including None for *observed* absence. No file
    reads/writes, presence inference, trusted collector or execution authorization.
    Uncompleted payloads must be retained by the caller for reconciliation;
    this verifier refuses them rather than silently discarding evidence.
    """
    _require(type(manifest_bytes) is bytes and _hex(expected_snapshot_sha256) and
             _sha(manifest_bytes) == expected_snapshot_sha256, "SNAPSHOT_ENVELOPE_PIN_MISMATCH")
    manifest = _object(manifest_bytes)
    _require(set(manifest) == {"schema", "context_sha256", "slots"} and
             manifest["schema"] == SCHEMA and _hex(expected_context_sha256) and
             manifest["context_sha256"] == expected_context_sha256,
             "SNAPSHOT_ENVELOPE_CONTEXT_MISMATCH")
    pins = manifest["slots"]
    _require(type(pins) is dict and set(pins) == SLOTS and
             type(observed_slots) is dict, "INVALID_ENVELOPE_SLOT_SET")
    slots = observed_slots.copy()
    _require(set(slots) == SLOTS, "INVALID_ENVELOPE_SLOT_SET")
    for name in sorted(SLOTS):
        raw, pin = slots[name], pins[name]
        if raw is None or pin is None:
            _require(raw is None and pin is None and name not in REQUIRED,
                     "ENVELOPE_SLOT_PRESENCE_MISMATCH")
        else:
            _require(type(raw) is bytes and _hex(pin) and _sha(raw) == pin,
                     "ENVELOPE_SLOT_PIN_MISMATCH")
    _require(pins["context"] == expected_context_sha256, "ENVELOPE_CONTEXT_PIN_MISMATCH")
    context = _object(slots["context"])
    phase = {role: {kind: slots[f"{role}.{kind}"] for kind in ("intent", "receipt")}
             for role in ROLES}
    phase_pins = {role: {kind: pins[f"{role}.{kind}"] for kind in ("intent", "receipt")}
                  for role in ROLES}
    outcomes = {role: slots[f"{role}.outcome"] for role in ROLES
                if slots[f"{role}.outcome"] is not None}
    args = dict(context=context, expected_context_sha256=expected_context_sha256,
                phase_artifacts=phase, expected_pins=phase_pins, model_bytes=slots["model"],
                outcome_bytes=outcomes, calibration_bytes=slots["calibration"])
    observed = verify_completed_artifacts(**args)
    _object(slots["spec"])
    _require(pins["spec"] == context["spec_sha256"], "ENVELOPE_SPEC_PIN_MISMATCH")
    allocation, bindings = _object(slots["allocation"]), _object(slots["bindings"])
    validate_world_allocation(allocation, bindings,
                              expected_allocation_sha256=context["allocation_sha256"],
                              expected_bindings_sha256=context["bindings_sha256"])
    if observed["calibration_bytes_verified"]:
        observed = verify_seed_block_calibration(**args, spec_bytes=slots["spec"],
                                                allocation=allocation, bindings=bindings)
    else:
        observed = {**observed, "calibration_semantics_verified": False,
                    "calibration_score_generation_verified": False}
    return {**observed, "snapshot_envelope_bytes_verified": True,
            "snapshot_sha256": expected_snapshot_sha256,
            "storage_coherence_verified": False, "storage_absence_verified": False,
            "external_pin_authority_verified": False, "execution_authorized": False}
