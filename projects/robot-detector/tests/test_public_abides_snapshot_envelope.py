import hashlib
import unittest

from tools.public_abides_phase_receipts import ROLES, canonical_bytes
from tools.public_abides_snapshot_envelope import SCHEMA, verify_snapshot_envelope
from test_public_abides_calibration_verification import artifact, fixture, inputs


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def slots_from(args):
    slots = {name: canonical_bytes(args[name]) for name in ("context", "allocation", "bindings")}
    slots.update(spec=args["spec_bytes"], model=args["model_bytes"],
                 calibration=args["calibration_bytes"])
    for role in ROLES:
        for kind in ("intent", "receipt"):
            slots[f"{role}.{kind}"] = args["phase_artifacts"][role][kind]
        slots[f"{role}.outcome"] = args["outcome_bytes"].get(role)
    return slots


def envelope(slots, context_pin=None):
    raw = canonical_bytes({"schema": SCHEMA,
                           "context_sha256": context_pin or sha(slots["context"]),
                           "slots": {k: None if v is None else sha(v) for k, v in slots.items()}})
    return raw, sha(raw)


def check(slots, *, original=None, context_pin=None):
    raw, pin = original or envelope(slots, context_pin)
    return verify_snapshot_envelope(raw, slots, expected_snapshot_sha256=pin,
                                    expected_context_sha256=context_pin or sha(slots["context"]))


class SnapshotEnvelopeTests(unittest.TestCase):
    def test_all_ordered_prefixes_and_in_doubt(self):
        for n in range(4):
            for pending in (False, True) if n < 3 else (False,):
                with self.subTest(completed=n, pending=pending):
                    result = check(slots_from(inputs(fixture(), completed=n, in_doubt=pending)))
                    self.assertEqual(result["verified_receipt_roles"], list(ROLES[:n]))
                    self.assertEqual(result["calibration_semantics_verified"], n >= 2)
                    self.assertEqual(result["status"], "INTENT_IN_DOUBT" if pending else
                                     "COMPLETE_RECEIPT_CHAIN" if n == 3 else "NO_INTENT_OBSERVED")
                    for field in ("execution_authorized", "storage_coherence_verified",
                                  "storage_absence_verified", "external_pin_authority_verified",
                                  "calibration_score_generation_verified"):
                        self.assertFalse(result[field])
                    self.assertTrue(result["snapshot_envelope_bytes_verified"])

    def test_external_manifest_and_context_pins(self):
        slots = slots_from(inputs(fixture()))
        raw, pin = envelope(slots)
        for m, p, c in ((raw, "0"*64, sha(slots["context"])),
                        (raw, pin, "0"*64), (raw+b" ", sha(raw+b" "), sha(slots["context"]))):
            with self.subTest(pin=p), self.assertRaises(ValueError):
                verify_snapshot_envelope(m, slots, expected_snapshot_sha256=p,
                                         expected_context_sha256=c)

    def test_missing_extra_and_malformed_slots(self):
        slots = slots_from(inputs(fixture()))
        original = envelope(slots)
        for changed in ({k: v for k, v in slots.items() if k != "evaluation.receipt"},
                        {**slots, "extra": None}, {**slots, "model": bytearray(slots["model"])},
                        {**slots, "allocation": None}):
            with self.subTest(keys=len(changed)), self.assertRaises(ValueError):
                check(changed, original=original)
        for name in ("context", "spec", "allocation", "bindings"):
            changed = {**slots, name: None}
            raw, pin = envelope(changed, sha(slots["context"]))
            with self.subTest(name=name), self.assertRaises(ValueError):
                check(changed, original=(raw, pin), context_pin=sha(slots["context"]))

    def test_changed_or_unpinned_bytes(self):
        slots = slots_from(inputs(fixture()))
        original = envelope(slots)
        for name in ("model", "calibration", "train.intent", "train.outcome", "evaluation.intent"):
            changed = {**slots, name: (slots[name] or b"") + b"changed"}
            with self.subTest(name=name), self.assertRaises(ValueError):
                check(changed, original=original)

    def test_repinned_orphan_payloads_not_discarded(self):
        for n, name in ((0, "model"), (0, "train.outcome"), (1, "calibration"),
                        (1, "calibration.outcome"), (2, "evaluation.outcome")):
            slots = slots_from(inputs(fixture(), completed=n, in_doubt=True))
            slots[name] = b"partial evidence"
            with self.subTest(n=n, name=name), self.assertRaises(ValueError):
                check(slots)

    def test_repinned_wrong_semantic_calibration(self):
        f = fixture()
        wrong = artifact(f)
        wrong["calibration"]["threshold"] = 5.0
        with self.assertRaisesRegex(ValueError, "CALIBRATION_RECOMPUTATION_MISMATCH"):
            check(slots_from(inputs(f, wrong)))

    def test_repinned_spec_and_allocation_mismatch_before_calibration(self):
        slots = slots_from(inputs(fixture(), completed=0))
        for name in ("spec", "allocation", "bindings"):
            with self.subTest(name=name), self.assertRaises(ValueError):
                check({**slots, name: b"{}"})


if __name__ == "__main__":
    unittest.main()
