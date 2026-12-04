"""Prospective #118 phase linkage; not authorization or scientific validation."""
import hashlib
import json
import os
import tempfile
from pathlib import Path

ROLES = ("train", "calibration", "evaluation")


class PhaseError(ValueError):
    pass


def _hex(value, n=64):
    return type(value) is str and len(value) == n and all(c in "0123456789abcdef" for c in value)


def _require(condition, reason):
    if not condition:
        raise PhaseError(reason)


def canonical_bytes(value):
    try:
        return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True,
                          allow_nan=False).encode("ascii")
    except (TypeError, ValueError, OverflowError) as exc:
        raise PhaseError("INVALID_CANONICAL_JSON") from exc


def digest(value):
    return hashlib.sha256(canonical_bytes(value)).hexdigest()


def _context(context, pin):
    _require(type(context) is dict and set(context) == {
        "schema", "run_id", "code_commit", "spec_sha256", "allocation_sha256",
        "bindings_sha256", "grant_sha256"}, "INVALID_CONTEXT")
    _require(context["schema"] == "rd-phase-context-v1" and
             type(context["run_id"]) is str and bool(context["run_id"].strip()) and
             _hex(context["code_commit"], 40) and
             all(_hex(context[k]) for k in ("spec_sha256", "allocation_sha256", "bindings_sha256")),
             "INVALID_CONTEXT_IDENTITY")
    grants = context["grant_sha256"]
    _require(type(grants) is dict and set(grants) == set(ROLES) and
             all(_hex(v) for v in grants.values()) and len(set(grants.values())) == len(ROLES),
             "INVALID_ROLE_GRANT_PINS")
    _require(_hex(pin) and digest(context) == pin, "CONTEXT_PIN_MISMATCH")


def _intent(context, pin, role, receipts, pins):
    return {"schema": "rd-phase-intent-v1", "role": role, "context_sha256": pin,
            "grant_sha256": context["grant_sha256"][role],
            "predecessor_sha256": pins[-1] if pins else None,
            "model_sha256": receipts[0]["model_sha256"] if receipts else None,
            "calibration_sha256": receipts[1]["calibration_sha256"] if len(receipts) == 2 else None}


def _receipt(intent, receipt, pin):
    _require(type(receipt) is dict and set(receipt) == {
        "schema", "intent_sha256", "role", "model_sha256", "outcomes_sha256",
        "calibration_sha256"}, "INVALID_RECEIPT")
    _require(_hex(pin) and digest(receipt) == pin, "RECEIPT_PIN_MISMATCH")
    role = intent["role"]
    _require(receipt["schema"] == "rd-phase-receipt-v1" and receipt["role"] == role and
             receipt["intent_sha256"] == digest(intent), "RECEIPT_INTENT_MISMATCH")
    _require(_hex(receipt["model_sha256"]) and _hex(receipt["outcomes_sha256"]),
             "INVALID_RECEIPT_ARTIFACT_PIN")
    if role != "train":
        _require(receipt["model_sha256"] == intent["model_sha256"], "MODEL_FREEZE_MISMATCH")
    if role == "train":
        _require(receipt["calibration_sha256"] is None, "PREMATURE_CALIBRATION")
    elif role == "calibration":
        _require(_hex(receipt["calibration_sha256"]), "MISSING_CALIBRATION_ARTIFACT")
    else:
        _require(receipt["calibration_sha256"] == intent["calibration_sha256"],
                 "CALIBRATION_FREEZE_MISMATCH")


def derive_intent(context, *, expected_context_sha256, role, prior_receipts, expected_prior_pins):
    """Validate exact ordered predecessor receipts against independently supplied pins."""
    _context(context, expected_context_sha256)
    _require(type(role) is str and role in ROLES, "INVALID_PHASE")
    n = ROLES.index(role)
    _require(type(prior_receipts) in (tuple, list) and type(expected_prior_pins) in (tuple, list)
             and len(prior_receipts) == len(expected_prior_pins) == n, "WRONG_PREDECESSOR_COUNT")
    for i in range(n):
        intent = _intent(context, expected_context_sha256, ROLES[i], prior_receipts[:i],
                         expected_prior_pins[:i])
        _receipt(intent, prior_receipts[i], expected_prior_pins[i])
    return _intent(context, expected_context_sha256, role, prior_receipts, expected_prior_pins)


def verify_outcome(context, *, expected_context_sha256, role, prior_receipts,
                   expected_prior_pins, intent, expected_intent_sha256, receipt,
                   expected_receipt_sha256):
    """Verify supplied outcome against a previously pinned intent; no artifact semantics."""
    derived = derive_intent(context, expected_context_sha256=expected_context_sha256,
                            role=role, prior_receipts=prior_receipts,
                            expected_prior_pins=expected_prior_pins)
    _require(type(intent) is dict and canonical_bytes(intent) == canonical_bytes(derived) and
             _hex(expected_intent_sha256) and digest(intent) == expected_intent_sha256,
             "INTENT_PIN_MISMATCH")
    _receipt(derived, receipt, expected_receipt_sha256)
    return expected_receipt_sha256


def publish_once(path, value):
    """Atomic no-replace publication on a filesystem supporting hard links.

    No automatic restart/retry or durability guarantee across power loss. The
    controller must reconcile existing intent/outcome and external pins first.
    """
    path = Path(path)
    payload = canonical_bytes(value)
    fd, temp = tempfile.mkstemp(prefix=".phase-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as out:
            out.write(payload)
            out.flush()
            os.fsync(out.fileno())
        os.link(temp, path)  # fails if destination already exists
    finally:
        os.unlink(temp)
    return hashlib.sha256(payload).hexdigest()
