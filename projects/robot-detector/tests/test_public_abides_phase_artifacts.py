"""Constructed artifact bytes; no original source, model fitting or execution."""
import hashlib
import unittest

from tools.public_abides_phase_receipts import PhaseError, ROLES, canonical_bytes, derive_intent, digest
from tools.public_abides_phase_restart import verify_completed_artifacts


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


class CompletedArtifactTests(unittest.TestCase):
    def setUp(self):
        self.context = dict(schema="rd-phase-context-v1", run_id="artifact-toy", code_commit="a"*40,
                            spec_sha256="b"*64, allocation_sha256="c"*64, bindings_sha256="d"*64,
                            grant_sha256=dict(zip(ROLES, ("1"*64, "2"*64, "3"*64))))
        self.pin = digest(self.context)
        self.model = b"model bytes"
        self.calibration = b"calibration bytes"
        self.outcomes = {role: role.encode() + b" outcomes" for role in ROLES}
        self.full, prior = {}, []
        for role in ROLES:
            intent = derive_intent(self.context, expected_context_sha256=self.pin, role=role,
                                   prior_receipts=prior, expected_prior_pins=[digest(r) for r in prior])
            receipt = dict(schema="rd-phase-receipt-v1", role=role, intent_sha256=digest(intent),
                           model_sha256=sha(self.model), outcomes_sha256=sha(self.outcomes[role]),
                           calibration_sha256=None if role == "train" else sha(self.calibration))
            self.full[role] = dict(intent=canonical_bytes(intent), receipt=canonical_bytes(receipt))
            prior.append(receipt)

    def verify(self, n=3, in_doubt=False, **overrides):
        artifacts = {role: dict(intent=self.full[role]["intent"] if i < n or (i == n and in_doubt) else None,
                                receipt=self.full[role]["receipt"] if i < n else None)
                     for i, role in enumerate(ROLES)}
        pins = {role: {kind: None if raw is None else sha(raw) for kind, raw in row.items()}
                for role, row in artifacts.items()}
        args = dict(expected_context_sha256=self.pin, phase_artifacts=artifacts, expected_pins=pins,
                    model_bytes=self.model if n else None,
                    outcome_bytes={role: self.outcomes[role] for role in ROLES[:n]},
                    calibration_bytes=self.calibration if n >= 2 else None)
        args.update(overrides)
        return verify_completed_artifacts(self.context, **args)

    def test_each_completed_prefix_and_in_doubt(self):
        for n in range(4):
            for in_doubt in (False, True) if n < 3 else (False,):
                with self.subTest(n=n, in_doubt=in_doubt):
                    result = self.verify(n, in_doubt)
                    self.assertEqual(result["verified_outcome_byte_roles"], list(ROLES[:n]))
                    self.assertIs(result["frozen_model_bytes_verified"], n > 0)
                    self.assertIs(result["calibration_bytes_verified"], n >= 2)
                    self.assertIs(result["execution_authorized"], False)
                    self.assertIs(result["artifact_semantics_verified"], False)
                    self.assertEqual(result["status"], "COMPLETE_RECEIPT_CHAIN" if n == 3 else
                                     "INTENT_IN_DOUBT" if in_doubt else "NO_INTENT_OBSERVED")

    def test_model_and_calibration_wrong_bytes(self):
        for field in ("model_bytes", "calibration_bytes"):
            with self.subTest(field=field), self.assertRaisesRegex(PhaseError, "COMPLETED_ARTIFACT_PIN_MISMATCH"):
                self.verify(**{field: b"changed"})

    def test_outcome_byte_substitution_all_roles(self):
        for role in ROLES:
            with self.subTest(role=role), self.assertRaisesRegex(PhaseError, "COMPLETED_ARTIFACT_PIN_MISMATCH"):
                self.verify(outcome_bytes={**self.outcomes, role: b"changed"})

    def test_missing_extra_and_future_outcomes(self):
        for values in ({"train": self.outcomes["train"]}, {**self.outcomes, "extra": b"x"}, None):
            with self.subTest(values=values), self.assertRaisesRegex(PhaseError, "COMPLETED_OUTCOME_SET_MISMATCH"):
                self.verify(outcome_bytes=values)
        with self.assertRaisesRegex(PhaseError, "COMPLETED_OUTCOME_SET_MISMATCH"):
            self.verify(1, True, outcome_bytes=self.outcomes)

    def test_payload_without_completed_receipt(self):
        with self.assertRaisesRegex(PhaseError, "MODEL_WITHOUT_COMPLETED_TRAIN"):
            self.verify(0, True, model_bytes=self.model)
        with self.assertRaisesRegex(PhaseError, "CALIBRATION_WITHOUT_COMPLETED_RECEIPT"):
            self.verify(1, True, calibration_bytes=self.calibration)

    def test_missing_or_wrong_artifact_type(self):
        for field in ("model_bytes", "calibration_bytes"):
            for value in (None, "text", bytearray(b"x")):
                with self.subTest(field=field, value=value), self.assertRaisesRegex(PhaseError, "INVALID_COMPLETED_ARTIFACT_BYTES"):
                    self.verify(**{field: value})
        with self.assertRaisesRegex(PhaseError, "INVALID_COMPLETED_ARTIFACT_BYTES"):
            self.verify(outcome_bytes={**self.outcomes, "train": None})


if __name__ == "__main__":
    unittest.main()
