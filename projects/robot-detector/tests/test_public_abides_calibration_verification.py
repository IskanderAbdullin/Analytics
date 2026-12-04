import hashlib
import unittest
from copy import deepcopy

from tools.public_abides_calibration_verification import (
    ARTIFACT, OUTCOMES, SPEC, verify_seed_block_calibration,
)
from tools.public_abides_phase_receipts import ROLES, canonical_bytes, derive_intent, digest
from tools.public_abides_world_allocation import ALLOCATION_SCHEMA, BINDING_SCHEMA, manifest_sha256
from tools.public_finite_population_calibration import calibrate_seed_block_maximum


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def fixture():
    seeds, cohorts = list(range(1, 60)), ["null-a", "null-b"]
    spec = {"schema": SPEC, "population_size": 10000, "seeds": seeds,
            "negative_cohorts": cohorts, "alpha": {"numerator": 1, "denominator": 20},
            "delta": {"numerator": 1, "denominator": 20}}
    worlds = []
    for role, block, cohort in [("train", 900, "train"), ("evaluation", 901, "test")] + [
            ("calibration", s, c) for s in seeds for c in cohorts]:
        worlds.append({"world_id": f"{role}-{block}-{cohort}", "seed_block": block,
                       "cohort": cohort, "role": role, "simulation_date": "20261122",
                       "capture_start_ns": 34200*10**9, "capture_end_ns": 34210*10**9,
                       "window_start_ns": 34201*10**9, "window_end_ns": 34209*10**9})
    allocation = {"schema": ALLOCATION_SCHEMA, "worlds": worlds}
    bindings = {"schema": BINDING_SCHEMA, "allocation_sha256": manifest_sha256(allocation),
                "parents": {w["world_id"]: sha(w["world_id"].encode()) for w in worlds}}
    context = {"schema": "rd-phase-context-v1", "run_id": "constructed-only", "code_commit": "a"*40,
               "spec_sha256": digest(spec), "allocation_sha256": manifest_sha256(allocation),
               "bindings_sha256": manifest_sha256(bindings),
               "grant_sha256": {r: sha(r.encode()) for r in ROLES}}
    model = b"constructed frozen model"
    outcomes = {"schema": OUTCOMES, "context_sha256": digest(context), "model_sha256": sha(model),
                "rows": [{"world_id": w["world_id"], "phase": "calibration", "seed": w["seed_block"],
                          "cohort": w["cohort"], "status": "SCORED", "candidate_score": i % 7}
                         for i, w in enumerate(worlds) if w["role"] == "calibration"]}
    return spec, allocation, bindings, context, model, outcomes


def artifact(f):
    spec, _, _, context, model, outcomes = f
    return {"schema": ARTIFACT, "context_sha256": digest(context), "model_sha256": sha(model),
            "outcomes_sha256": digest(outcomes), "calibration": calibrate_seed_block_maximum(
                outcomes["rows"], seeds=spec["seeds"], cohorts=spec["negative_cohorts"],
                population_size=spec["population_size"])}


def inputs(f, result=None, *, completed=2, in_doubt=False):
    spec, allocation, bindings, context, model, outcomes = f
    raw = canonical_bytes(result if result is not None else artifact(f)) if completed >= 2 else None
    outcome_bytes = {"train": b"constructed train outcomes", "calibration": canonical_bytes(outcomes),
                     "evaluation": b"constructed evaluation outcomes"}
    outcome_bytes = {r: outcome_bytes[r] for r in ROLES[:completed]}
    phase = {r: {"intent": None, "receipt": None} for r in ROLES}
    pins = deepcopy(phase)
    receipts, receipt_pins = [], []
    for i, role in enumerate(ROLES[:completed + int(in_doubt)]):
        intent = derive_intent(context, expected_context_sha256=digest(context), role=role,
                               prior_receipts=receipts, expected_prior_pins=receipt_pins)
        phase[role]["intent"] = canonical_bytes(intent)
        pins[role]["intent"] = digest(intent)
        if i == completed:
            break
        receipt = {"schema": "rd-phase-receipt-v1", "role": role, "intent_sha256": digest(intent),
                   "model_sha256": sha(model), "outcomes_sha256": sha(outcome_bytes[role]),
                   "calibration_sha256": None if i == 0 else sha(raw)}
        phase[role]["receipt"] = canonical_bytes(receipt)
        pins[role]["receipt"] = digest(receipt)
        receipts.append(receipt)
        receipt_pins.append(digest(receipt))
    return {"context": context, "expected_context_sha256": digest(context), "phase_artifacts": phase,
            "expected_pins": pins, "model_bytes": model if completed else None,
            "outcome_bytes": outcome_bytes, "calibration_bytes": raw, "spec_bytes": canonical_bytes(spec),
            "allocation": allocation, "bindings": bindings}


class CalibrationVerificationTests(unittest.TestCase):
    def test_finite_complete_matrix(self):
        f = fixture()
        result = artifact(f)
        self.assertEqual(result["calibration"]["threshold"], 6.0)
        checked = verify_seed_block_calibration(**inputs(f, result))
        self.assertTrue(checked["calibration_semantics_verified"])
        self.assertFalse(checked["threshold_positive_infinity"])
        self.assertEqual(checked["calibration_seed_blocks"], 59)
        self.assertEqual(checked["calibration_worlds"], 118)
        self.assertFalse(checked["execution_authorized"])
        self.assertFalse(checked["artifact_semantics_verified"])
        self.assertFalse(checked["calibration_score_generation_verified"])

    def test_abstentions_and_failures_preserved(self):
        for status in ("ABSTAIN", "FAILED"):
            with self.subTest(status=status):
                f = fixture()
                f[-1]["rows"][0].update(status=status, candidate_score=None)
                result = artifact(f)
                self.assertIsNone(result["calibration"]["threshold"])
                self.assertTrue(verify_seed_block_calibration(**inputs(f, result))["threshold_positive_infinity"])

    def test_repinned_semantic_mismatches(self):
        f = fixture()
        for field, value in (("threshold", 5.0), ("calibration_seed_blocks", 58),
                             ("negative_cohorts_per_seed", []), ("block_maxima", []),
                             ("exact_violation_bound", {}), ("real_market_fdr_known", True)):
            with self.subTest(field=field):
                a = artifact(f)
                a["calibration"][field] = value
                with self.assertRaisesRegex(ValueError, "CALIBRATION_RECOMPUTATION_MISMATCH"):
                    verify_seed_block_calibration(**inputs(f, a))
        for field in ("context_sha256", "model_sha256", "outcomes_sha256"):
            a = artifact(f)
            a[field] = "b"*64
            with self.assertRaisesRegex(ValueError, "CALIBRATION_RECOMPUTATION_MISMATCH"):
                verify_seed_block_calibration(**inputs(f, a))

    def test_wrong_missing_duplicate_or_role_rows(self):
        baseline = fixture()
        a = artifact(baseline)
        for field, value in (("world_id", "evaluation-901-test"), ("seed", True),
                             ("cohort", "other"), ("phase", "evaluation"), ("extra", 1)):
            f = fixture()
            f[-1]["rows"][0][field] = value
            with self.subTest(field=field), self.assertRaises(ValueError):
                verify_seed_block_calibration(**inputs(f, a))
        for duplicate in (True, False):
            f = fixture()
            if duplicate:
                f[-1]["rows"][0] = deepcopy(f[-1]["rows"][1])
            else:
                f[-1]["rows"].pop()
            with self.assertRaises(ValueError):
                verify_seed_block_calibration(**inputs(f, a))

    def test_outcome_type_and_score(self):
        a = artifact(fixture())
        for status, score in (("SCORED", True), ("SCORED", -1), ("SCORED", "6"),
                              ("SCORED", 10**100), ("ABSTAIN", 0), ("FAILED", 0), ("UNKNOWN", None)):
            f = fixture()
            f[-1]["rows"][0].update(status=status, candidate_score=score)
            with self.subTest(status=status, score=score), self.assertRaises(ValueError):
                verify_seed_block_calibration(**inputs(f, a))

    def test_pins_and_identities(self):
        f = fixture()
        for field in ("spec_bytes", "model_bytes", "calibration_bytes"):
            args = inputs(f)
            args[field] += b" "
            with self.subTest(field=field), self.assertRaises(ValueError):
                verify_seed_block_calibration(**args)
        for field in ("context_sha256", "model_sha256"):
            f = fixture()
            a = artifact(f)
            f[-1][field] = "b"*64
            with self.assertRaisesRegex(ValueError, "CALIBRATION_OUTCOME_IDENTITY_MISMATCH"):
                verify_seed_block_calibration(**inputs(f, a))
        args = inputs(fixture())
        args["bindings"]["parents"].pop(next(iter(args["bindings"]["parents"])))
        with self.assertRaises(ValueError):
            verify_seed_block_calibration(**args)

    def test_pinned_spec_matrix_disagrees_with_allocation(self):
        f = fixture()
        a = artifact(f)
        f[0]["seeds"][-1] = 100
        f[3]["spec_sha256"] = digest(f[0])
        f[-1]["context_sha256"] = digest(f[3])
        with self.assertRaisesRegex(ValueError, "CALIBRATION_ALLOCATION_MATRIX_MISMATCH"):
            verify_seed_block_calibration(**inputs(f, a))

    def test_insufficient_registered_bound(self):
        f = fixture()
        a = artifact(f)
        f[0]["population_size"] = 1000
        f[3]["spec_sha256"] = digest(f[0])
        f[-1]["context_sha256"] = digest(f[3])
        with self.assertRaisesRegex(ValueError, "CALIBRATION_SAMPLE_INSUFFICIENT_FOR_REGISTERED_BOUND"):
            verify_seed_block_calibration(**inputs(f, a))

    def test_prefix_and_in_doubt_status(self):
        with self.assertRaisesRegex(ValueError, "CALIBRATION_NOT_COMPLETED"):
            verify_seed_block_calibration(**inputs(fixture(), completed=1, in_doubt=True))
        check = verify_seed_block_calibration(**inputs(fixture(), in_doubt=True))
        self.assertEqual(check["status"], "INTENT_IN_DOUBT")
        self.assertFalse(check["execution_authorized"])
        check = verify_seed_block_calibration(**inputs(fixture(), completed=3))
        self.assertEqual(check["status"], "COMPLETE_RECEIPT_CHAIN")
        self.assertTrue(check["calibration_semantics_verified"])


if __name__ == "__main__":
    unittest.main()
