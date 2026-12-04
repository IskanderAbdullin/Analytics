"""Constructed #118 receipt-level cross-check; no source runs or real anchor."""
from tools.public_abides_phase_receipts import PhaseError, derive_intent, digest, verify_outcome
from snapshot_transition_reference_20261204 import SLOTS, SCHEMA, canonical, compare, sha


def main():
    declarations = {key: sha(canonical({"toy": key}))
                    for key in ("spec", "allocation", "bindings")}
    context = {"schema": "rd-phase-context-v1", "run_id": "constructed-reference",
               "code_commit": "1" * 40,
               **{key + "_sha256": value for key, value in declarations.items()},
               "grant_sha256": {r: sha(r.encode()) for r in ("train", "calibration", "evaluation")}}
    context_pin = digest(context)
    args = dict(expected_context_sha256=context_pin, role="train", prior_receipts=[],
                expected_prior_pins=[])
    intent = derive_intent(context, **args)
    intent_pin = digest(intent)
    slots = dict.fromkeys(SLOTS)
    slots.update(declarations, context=context_pin, **{"train.intent": intent_pin})

    def envelope(s):
        return canonical({"schema": SCHEMA, "context_sha256": context_pin, "slots": s})

    before = envelope(slots)
    forks = []
    for label in ("A", "B"):
        model = sha(("toy-model-" + label).encode())
        outcomes = sha(("toy-outcomes-" + label).encode())
        receipt = {"schema": "rd-phase-receipt-v1", "intent_sha256": intent_pin, "role": "train",
                   "model_sha256": model, "outcomes_sha256": outcomes, "calibration_sha256": None}
        pin = digest(receipt)
        assert verify_outcome(context, **args, intent=intent, expected_intent_sha256=intent_pin,
                              receipt=receipt, expected_receipt_sha256=pin) == pin
        forks.append((receipt, pin, envelope({**slots, "model": model, "train.outcome": outcomes,
                                             "train.receipt": pin})))
    a, b = forks
    assert a[1] != b[1]
    try:
        verify_outcome(context, **args, intent=intent, expected_intent_sha256=intent_pin,
                       receipt=b[0], expected_receipt_sha256=a[1])
    except PhaseError:
        pass
    else:
        raise AssertionError("wrong receipt pin accepted")

    def verdict(old, new, predecessor):
        result = compare(old, new, current_pin=sha(old), candidate_pin=sha(new),
                         expected_predecessor=sha(predecessor))
        assert result["execution_authorized"] is False
        return result["status"]

    for item in forks:
        assert verdict(before, item[2], before) == "ADJACENT_STRUCTURAL_ONLY"
    assert verdict(a[2], b[2], before) == "QUARANTINE_STALE_PREDECESSOR"
    assert verdict(a[2], b[2], a[2]) == "QUARANTINE_SLOT_REWRITE"
    assert verdict(a[2], a[2], before) == "EXACT_REREAD"
    print("PASS: two individually valid toy receipts; wrong pin rejected; both adjacent to the same prior")
    print("PASS: stale successor and changed receipt rejected; exact reread distinguished; no authorization")


if __name__ == "__main__":
    main()
