"""Pure #118 restart observation over an externally collected phase snapshot."""
import hashlib
import json

from tools.public_abides_phase_receipts import (
    PhaseError, ROLES, canonical_bytes, derive_intent, verify_outcome,
)

_FIELDS = {"intent", "receipt"}


def _require(condition, reason):
    if not condition:
        raise PhaseError(reason)


def _shape(mapping):
    _require(type(mapping) is dict and set(mapping) == set(ROLES), "INVALID_SNAPSHOT_ROLES")
    for role in ROLES:
        row = mapping[role]
        _require(type(row) is dict and set(row) == _FIELDS, "INVALID_SNAPSHOT_FIELDS")


def _read(raw, pin):
    if raw is None or pin is None:
        _require(raw is None and pin is None, "SNAPSHOT_PRESENCE_MISMATCH")
        return None
    _require(type(raw) is bytes and type(pin) is str and len(pin) == 64 and
             all(c in "0123456789abcdef" for c in pin), "INVALID_SNAPSHOT_ARTIFACT")
    _require(hashlib.sha256(raw).hexdigest() == pin, "SNAPSHOT_PIN_MISMATCH")
    try:
        value = json.loads(raw.decode("ascii"))
    except (UnicodeError, ValueError, RecursionError) as exc:
        raise PhaseError("INVALID_SNAPSHOT_JSON") from exc
    try:
        canonical = canonical_bytes(value)
    except RecursionError as exc:
        raise PhaseError("INVALID_SNAPSHOT_JSON") from exc
    _require(type(value) is dict and raw == canonical, "NONCANONICAL_SNAPSHOT_JSON")
    return value


def reconcile_snapshot(context, *, expected_context_sha256, phase_artifacts, expected_pins):
    """Observe a complete three-role snapshot; never authorize or perform a restart.

    Each role has exactly two keys, intent and receipt. Values are canonical bytes
    (or None for observed absence); the separate trusted pins have corresponding
    SHA-256 strings or None. The caller must collect a coherent snapshot, establish
    pin trust and verify actual model/outcome/calibration artifacts separately.
    No filesystem reads, writes, phase execution or automatic retries occur here.
    A missing observed intent is not proof a phase has never run.
    """
    _shape(phase_artifacts)
    _shape(expected_pins)
    # Validate context even if no phase artifacts have been observed.
    derive_intent(context, expected_context_sha256=expected_context_sha256,
                  role=ROLES[0], prior_receipts=[], expected_prior_pins=[])
    parsed = {
        role: {kind: _read(phase_artifacts[role][kind], expected_pins[role][kind])
               for kind in ("intent", "receipt")}
        for role in ROLES
    }
    receipts, pins, verified_roles = [], [], []
    observed_role, status = None, "COMPLETE_RECEIPT_CHAIN"
    for role in ROLES:
        intent, receipt = parsed[role]["intent"], parsed[role]["receipt"]
        if observed_role is not None:
            _require(intent is None and receipt is None, "ARTIFACT_AFTER_PHASE_GAP")
            continue
        if intent is None:
            _require(receipt is None, "RECEIPT_WITHOUT_INTENT")
            observed_role, status = role, "NO_INTENT_OBSERVED"
            continue
        derived = derive_intent(context, expected_context_sha256=expected_context_sha256,
                                role=role, prior_receipts=receipts, expected_prior_pins=pins)
        _require(canonical_bytes(intent) == canonical_bytes(derived), "RESTART_INTENT_MISMATCH")
        if receipt is None:
            observed_role, status = role, "INTENT_IN_DOUBT"
            continue
        pin = verify_outcome(context, expected_context_sha256=expected_context_sha256,
                             role=role, prior_receipts=receipts, expected_prior_pins=pins,
                             intent=intent, expected_intent_sha256=expected_pins[role]["intent"],
                             receipt=receipt, expected_receipt_sha256=expected_pins[role]["receipt"])
        receipts.append(receipt)
        pins.append(pin)
        verified_roles.append(role)
    return {"status": status, "observed_role": observed_role,
            "verified_receipt_roles": verified_roles, "execution_authorized": False,
            "artifact_semantics_verified": False}
