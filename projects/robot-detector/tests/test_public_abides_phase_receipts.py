"""Constructed phase controls only, no simulator or original source."""
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from tools.public_abides_phase_receipts import (
    PhaseError, ROLES, derive_intent, digest, publish_once, verify_outcome,
)


class PhaseReceiptTests(unittest.TestCase):
    def setUp(self):
        self.context = dict(schema="rd-phase-context-v1", run_id="toy-run", code_commit="a"*40,
                            spec_sha256="b"*64, allocation_sha256="c"*64, bindings_sha256="d"*64,
                            grant_sha256=dict(zip(ROLES, ("1"*64, "2"*64, "3"*64))))
        self.pin = digest(self.context)
        self.receipts = []
        self.intents = []
        for role in ROLES:
            intent = self.intent(role, self.receipts)
            self.intents.append(intent)
            self.receipts.append(dict(schema="rd-phase-receipt-v1", role=role,
                intent_sha256=digest(intent), model_sha256="e"*64, outcomes_sha256="f"*64,
                calibration_sha256=None if role == "train" else "0"*64))

    def intent(self, role, receipts, *, pins=None, context=None, pin=None):
        return derive_intent(self.context if context is None else context,
            expected_context_sha256=self.pin if pin is None else pin, role=role,
            prior_receipts=receipts, expected_prior_pins=[digest(r) for r in receipts] if pins is None else pins)

    def verify(self, i, *, intent=None, receipt=None, intent_pin=None, receipt_pin=None):
        intent = self.intents[i] if intent is None else intent
        receipt = self.receipts[i] if receipt is None else receipt
        return verify_outcome(self.context, expected_context_sha256=self.pin, role=ROLES[i],
            prior_receipts=self.receipts[:i], expected_prior_pins=[digest(r) for r in self.receipts[:i]],
            intent=intent, expected_intent_sha256=digest(intent) if intent_pin is None else intent_pin,
            receipt=receipt, expected_receipt_sha256=digest(receipt) if receipt_pin is None else receipt_pin)

    def test_valid_chain(self):
        for i, role in enumerate(ROLES):
            self.assertEqual(self.verify(i), digest(self.receipts[i]))
            self.assertEqual(self.intents[i]["grant_sha256"], self.context["grant_sha256"][role])
        self.assertEqual(self.intents[2]["calibration_sha256"], "0"*64)
        self.assertEqual(self.intents[2]["predecessor_sha256"], digest(self.receipts[1]))

    def test_no_skip_or_reorder(self):
        for role, prior in (("evaluation", []), ("evaluation", self.receipts[:1]),
                            ("evaluation", self.receipts[:2][::-1]), ("train", self.receipts[:1])):
            with self.subTest(role=role, prior=len(prior)), self.assertRaises(PhaseError):
                self.intent(role, prior)

    def test_substituted_prior_pin(self):
        with self.assertRaisesRegex(PhaseError, "RECEIPT_PIN_MISMATCH"):
            self.intent("calibration", self.receipts[:1], pins=["0"*64])

    def test_context_drift(self):
        for field, value in (("run_id", "other"), ("spec_sha256", "0"*64),
                             ("code_commit", "b"*40), ("allocation_sha256", "0"*64),
                             ("bindings_sha256", "0"*64)):
            c = {**self.context, field: value}
            with self.assertRaisesRegex(PhaseError, "CONTEXT_PIN_MISMATCH"):
                self.intent("train", [], context=c)
            with self.assertRaisesRegex(PhaseError, "RECEIPT_INTENT_MISMATCH"):
                self.intent("calibration", self.receipts[:1], context=c, pin=digest(c))

    def test_duplicate_grant_pins(self):
        c = deepcopy(self.context)
        c["grant_sha256"]["evaluation"] = c["grant_sha256"]["train"]
        with self.assertRaisesRegex(PhaseError, "INVALID_ROLE_GRANT_PINS"):
            self.intent("train", [], context=c, pin=digest(c))

    def test_model_substitution_even_repinned(self):
        for i in (1, 2):
            with self.assertRaisesRegex(PhaseError, "MODEL_FREEZE_MISMATCH"):
                self.verify(i, receipt={**self.receipts[i], "model_sha256": "0"*64})

    def test_calibration_artifact_binding(self):
        for i, value in ((0, "0"*64), (1, None), (2, "1"*64)):
            with self.assertRaises(PhaseError):
                self.verify(i, receipt={**self.receipts[i], "calibration_sha256": value})

    def test_intent_drift_and_outcome_link(self):
        with self.assertRaisesRegex(PhaseError, "INTENT_PIN_MISMATCH"):
            self.verify(2, intent={**self.intents[2], "predecessor_sha256": "0"*64})
        with self.assertRaisesRegex(PhaseError, "INTENT_PIN_MISMATCH"):
            self.verify(2, intent_pin="0"*64)
        with self.assertRaisesRegex(PhaseError, "RECEIPT_INTENT_MISMATCH"):
            self.verify(2, receipt={**self.receipts[2], "intent_sha256": "0"*64})
        with self.assertRaisesRegex(PhaseError, "RECEIPT_PIN_MISMATCH"):
            self.verify(2, receipt_pin="0"*64)

    def test_bad_artifact_identity(self):
        with self.assertRaisesRegex(PhaseError, "INVALID_RECEIPT_ARTIFACT_PIN"):
            self.verify(0, receipt={**self.receipts[0], "outcomes_sha256": None})

    def test_publish_no_replace_and_cleanup(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "train.intent.json"
            self.assertEqual(publish_once(path, self.intents[0]), digest(self.intents[0]))
            before = path.read_bytes()
            with self.assertRaises(FileExistsError):
                publish_once(path, self.intents[0])
            with self.assertRaises(FileExistsError):
                publish_once(path, self.intents[1])
            self.assertEqual(path.read_bytes(), before)
            self.assertEqual(list(Path(tmp).iterdir()), [path])

    def test_failed_link_no_outcome_or_temporary_file(self):
        with TemporaryDirectory() as tmp, patch("tools.public_abides_phase_receipts.os.link", side_effect=OSError):
            with self.assertRaises(OSError):
                publish_once(Path(tmp) / "receipt.json", self.receipts[0])
            self.assertEqual(list(Path(tmp).iterdir()), [])


if __name__ == "__main__":
    unittest.main()
