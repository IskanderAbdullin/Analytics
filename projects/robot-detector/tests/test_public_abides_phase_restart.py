"""Source-free restart controls over constructed phase receipts only."""
from copy import deepcopy
import hashlib
from itertools import product
import unittest

from tools.public_abides_phase_receipts import (
    PhaseError, ROLES, canonical_bytes, derive_intent, digest,
)
from tools.public_abides_phase_restart import reconcile_snapshot


class PhaseRestartTests(unittest.TestCase):
    def setUp(self):
        self.context = dict(schema="rd-phase-context-v1", run_id="restart-toy", code_commit="a"*40,
                            spec_sha256="b"*64, allocation_sha256="c"*64, bindings_sha256="d"*64,
                            grant_sha256=dict(zip(ROLES, ("1"*64, "2"*64, "3"*64))))
        self.context_pin = digest(self.context)
        self.full = {}
        prior = []
        for role in ROLES:
            intent = derive_intent(self.context, expected_context_sha256=self.context_pin, role=role,
                                   prior_receipts=prior, expected_prior_pins=[digest(r) for r in prior])
            receipt = dict(schema="rd-phase-receipt-v1", role=role, intent_sha256=digest(intent),
                           model_sha256="e"*64, outcomes_sha256="f"*64,
                           calibration_sha256=None if role == "train" else "0"*64)
            self.full[role] = dict(intent=canonical_bytes(intent), receipt=canonical_bytes(receipt))
            prior.append(receipt)

    @staticmethod
    def pins(snapshot):
        return {role: {kind: None if raw is None else hashlib.sha256(raw).hexdigest()
                       for kind, raw in row.items()} for role, row in snapshot.items()}

    def observe(self, snapshot, *, pins=None, context=None):
        return reconcile_snapshot(self.context if context is None else context,
                                  expected_context_sha256=self.context_pin, phase_artifacts=snapshot,
                                  expected_pins=self.pins(snapshot) if pins is None else pins)

    def test_all_64_presence_patterns(self):
        # 0 absent, 1 intent only, 2 receipt only, 3 both. Only 7 valid prefixes.
        expected = {(3,)*n + (end,) + (0,)*(2-n):
                    ("NO_INTENT_OBSERVED" if end == 0 else "INTENT_IN_DOUBT", ROLES[n], list(ROLES[:n]))
                    for n in range(3) for end in (0, 1)}
        expected[(3, 3, 3)] = ("COMPLETE_RECEIPT_CHAIN", None, list(ROLES))
        for pattern in product(range(4), repeat=3):
            with self.subTest(pattern=pattern):
                snapshot = {role: {"intent": self.full[role]["intent"] if state & 1 else None,
                                   "receipt": self.full[role]["receipt"] if state & 2 else None}
                            for role, state in zip(ROLES, pattern)}
                before = deepcopy(snapshot)
                if pattern not in expected:
                    with self.assertRaises(PhaseError):
                        self.observe(snapshot)
                else:
                    result = self.observe(snapshot)
                    self.assertEqual((result["status"], result["observed_role"],
                                      result["verified_receipt_roles"]), expected[pattern])
                    self.assertIs(result["execution_authorized"], False)
                    self.assertIs(result["artifact_semantics_verified"], False)
                self.assertEqual(snapshot, before)

    def test_no_unpinned_or_missing_artifact(self):
        for role, kind in product(ROLES, ("intent", "receipt")):
            with self.subTest(role=role, kind=kind):
                pins = self.pins(self.full)
                pins[role][kind] = None
                with self.assertRaisesRegex(PhaseError, "SNAPSHOT_PRESENCE_MISMATCH"):
                    self.observe(self.full, pins=pins)
                snapshot = deepcopy(self.full)
                snapshot[role][kind] = None
                with self.assertRaisesRegex(PhaseError, "SNAPSHOT_PRESENCE_MISMATCH"):
                    self.observe(snapshot, pins=self.pins(self.full))

    def test_wrong_pin_and_type(self):
        for invalid in ("0"*64, "x"*64, b"a"*64, False):
            pins = self.pins(self.full)
            pins["train"]["receipt"] = invalid
            with self.subTest(invalid=invalid), self.assertRaises(PhaseError):
                self.observe(self.full, pins=pins)
        snapshot = deepcopy(self.full)
        snapshot["train"]["intent"] = "not bytes"
        with self.assertRaisesRegex(PhaseError, "INVALID_SNAPSHOT_ARTIFACT"):
            self.observe(snapshot, pins=self.pins(self.full))

    def test_exact_keys_required(self):
        for target in ("snapshot", "pins"):
            for mutation in ("missing_role", "extra_role", "missing_field", "extra_field"):
                snapshot, pins = deepcopy(self.full), self.pins(self.full)
                mapping = snapshot if target == "snapshot" else pins
                if mutation == "missing_role":
                    del mapping["evaluation"]
                elif mutation == "extra_role":
                    mapping["extra"] = mapping["train"]
                elif mutation == "missing_field":
                    del mapping["train"]["receipt"]
                else:
                    mapping["train"]["extra"] = None
                with self.subTest(target=target, mutation=mutation), self.assertRaises(PhaseError):
                    self.observe(snapshot, pins=pins)

    def test_canonical_bytes_and_json(self):
        raw = self.full["train"]["intent"]
        for invalid in (raw + b"\n", b'{"role":"train",' + raw[1:], b"not json", b"\xff", b"[]",
                        b'{"n":NaN}', b'{"n":Infinity}'):
            snapshot = deepcopy(self.full)
            snapshot["train"]["intent"] = invalid
            with self.subTest(invalid=invalid), self.assertRaises(PhaseError):
                self.observe(snapshot)

    def test_repinned_wrong_intent_even_without_receipt(self):
        snapshot = deepcopy(self.full)
        snapshot["train"]["intent"] = self.full["calibration"]["intent"]
        for role in ROLES:
            snapshot[role]["receipt"] = None
            if role != "train":
                snapshot[role]["intent"] = None
        with self.assertRaisesRegex(PhaseError, "RESTART_INTENT_MISMATCH"):
            self.observe(snapshot)

    def test_repinned_wrong_receipt_and_frozen_model(self):
        import json
        snapshot = deepcopy(self.full)
        snapshot["calibration"]["receipt"] = self.full["evaluation"]["receipt"]
        with self.assertRaisesRegex(PhaseError, "RECEIPT_INTENT_MISMATCH"):
            self.observe(snapshot)
        for role in ("calibration", "evaluation"):
            snapshot = deepcopy(self.full)
            receipt = json.loads(snapshot[role]["receipt"])
            receipt["model_sha256"] = "0"*64
            snapshot[role]["receipt"] = canonical_bytes(receipt)
            with self.subTest(role=role), self.assertRaisesRegex(PhaseError, "MODEL_FREEZE_MISMATCH"):
                self.observe(snapshot)

    def test_empty_snapshot_still_requires_context_pin(self):
        snapshot = {role: dict(intent=None, receipt=None) for role in ROLES}
        with self.assertRaisesRegex(PhaseError, "CONTEXT_PIN_MISMATCH"):
            self.observe(snapshot, context={**self.context, "run_id": "other"})


if __name__ == "__main__":
    unittest.main()
