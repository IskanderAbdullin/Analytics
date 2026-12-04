import json
import unittest
from copy import deepcopy

from tools.public_abides_evaluation_verification import (
    SCHEMA, SCOPE, _canonical, _decision, _verify_rows, verify_evaluation_snapshot,
)


def fixture(infinite=False):
    blocks = [{"positive_infinity": False, "score": 0.0},
              {"positive_infinity": False, "score": 6.0},
              {"positive_infinity": infinite, "score": None if infinite else 2.0}]
    calibration = {"block_maxima": blocks, "threshold_positive_infinity": infinite,
                   "threshold": None if infinite else 6.0}
    worlds = [{"world_id": f"e{i}", "seed_block": i, "cohort": "test", "role": "evaluation"}
              for i in range(1, 6)]
    worlds.append({"world_id": "train", "seed_block": 9, "cohort": "train", "role": "train"})
    args = dict(context_pin="a"*64, model_pin="b"*64, calibration_pin="c"*64,
                allocation={"worlds": worlds}, calibration=calibration)
    rows = []
    # Independent expected values: strict threshold, inclusive ranks, zero, unscored.
    for i, (score, rank, flag) in enumerate(((7, 2 if infinite else 1, not infinite),
                                             (6, 3 if infinite else 2, False), (0, 4, False)), 1):
        rows.append(dict(world_id=f"e{i}", seed=i, cohort="test", phase="evaluation",
                         status="SCORED", candidate_score=score,
                         decision=dict(candidate_score=float(score), target_pattern_flagged=flag,
                                       upper_rank_numerator=rank, upper_rank_denominator=4,
                                       upper_rank_value=rank/4, decision_scope=SCOPE,
                                       rank_is_real_market_probability=False)))
    for i, status in ((4, "ABSTAIN"), (5, "FAILED")):
        rows.append(dict(world_id=f"e{i}", seed=i, cohort="test", phase="evaluation",
                         status=status, candidate_score=None, decision=None))
    return dict(schema=SCHEMA, context_sha256=args["context_pin"], model_sha256=args["model_pin"],
                calibration_sha256=args["calibration_pin"], rows=rows), args


def check(value, args):
    return _verify_rows(_canonical(value), **args)


class EvaluationRowTests(unittest.TestCase):
    def test_finite_and_infinity(self):
        for infinite in (False, True):
            value, args = fixture(infinite)
            observed = check(value, args)
            self.assertEqual((observed["evaluation_scored"], observed["evaluation_abstained"],
                              observed["evaluation_failed"], observed["evaluation_flagged"]),
                             (3, 1, 1, 0 if infinite else 1))
            self.assertTrue(observed["evaluation_decisions_verified"])
            self.assertFalse(observed["evaluation_score_generation_verified"])
            self.assertFalse(observed["evaluation_study_gate_verified"])

    def test_missing_duplicate_and_wrong_role(self):
        for mutate in (lambda r: r.pop(), lambda r: r.__setitem__(0, deepcopy(r[1])),
                       lambda r: r[0].update(world_id="train", seed=9, cohort="train"),
                       lambda r: r[0].update(phase="calibration"),
                       lambda r: r[0].update(seed=True), lambda r: r[0].update(cohort="other")):
            value, args = fixture()
            mutate(value["rows"])
            with self.assertRaises(ValueError):
                check(value, args)

    def test_decision_types_and_arithmetic(self):
        for field, bad in (("target_pattern_flagged", 1), ("upper_rank_numerator", True),
                           ("upper_rank_denominator", 4.0), ("upper_rank_value", 0.5),
                           ("candidate_score", 7), ("rank_is_real_market_probability", True),
                           ("decision_scope", "MARKET")):
            value, args = fixture()
            value["rows"][0]["decision"][field] = bad
            with self.subTest(field=field), self.assertRaises(ValueError):
                check(value, args)

    def test_score_and_unscored(self):
        for bad in (True, -1, "7", 10**100):
            value, args = fixture()
            value["rows"][0]["candidate_score"] = bad
            with self.assertRaises(ValueError):
                check(value, args)
        for i in (3, 4):
            for field, bad in (("candidate_score", 0), ("decision", {}), ("status", "UNKNOWN")):
                value, args = fixture()
                value["rows"][i][field] = bad
                with self.assertRaises(ValueError):
                    check(value, args)

    def test_pins_and_canonical_bytes(self):
        for key in ("context_sha256", "model_sha256", "calibration_sha256"):
            value, args = fixture()
            value[key] = "d"*64
            with self.assertRaises(ValueError):
                check(value, args)
        value, args = fixture()
        raw = _canonical(value)
        for bad in (raw+b" ", b'{"schema":"duplicate",'+raw[1:], b'[]', b'\xff'):
            with self.assertRaises(ValueError):
                _verify_rows(bad, **args)


class EvaluationSnapshotIntegrationTests(unittest.TestCase):
    def test_decision_matches_existing_calibration_function(self):
        from tools.public_finite_population_calibration import apply_seed_block_calibration
        for infinite in (False, True):
            _, args = fixture(infinite)
            cal = args["calibration"]
            cal.update(schema_version="robot-detector-finite-population-seed-block-calibration-v1",
                       strict_greater_than_threshold=True, calibration_seed_blocks=3)
            for score in (0, 2, 6, 7, 1e9):
                self.assertEqual(_canonical(_decision(cal, score)),
                                 _canonical(apply_seed_block_calibration(cal, score)))

    def test_actual_snapshot_binding(self):
        from test_public_abides_calibration_verification import fixture as cal_fixture, inputs, sha
        from test_public_abides_snapshot_envelope import envelope, slots_from
        def run(slots):
            raw, pin = envelope(slots)
            return verify_evaluation_snapshot(raw, slots, expected_snapshot_sha256=pin,
                                              expected_context_sha256=sha(slots["context"]))
        slots = slots_from(inputs(cal_fixture(), completed=3))
        # Arbitrary old fixture evaluation bytes remain valid v1 envelope bytes,
        # but are not a valid prospective evaluation outcome object.
        with self.assertRaises(ValueError):
            run(slots)
        cal = json.loads(slots["calibration"])["calibration"]
        value = dict(schema=SCHEMA, context_sha256=sha(slots["context"]),
                     model_sha256=sha(slots["model"]), calibration_sha256=sha(slots["calibration"]),
                     rows=[dict(world_id="evaluation-901-test", seed=901, cohort="test", phase="evaluation",
                                status="SCORED", candidate_score=7, decision=_decision(cal, 7))])
        def repin(obj):
            current = slots.copy()
            current["evaluation.outcome"] = _canonical(obj)
            receipt = json.loads(current["evaluation.receipt"])
            receipt["outcomes_sha256"] = sha(current["evaluation.outcome"])
            current["evaluation.receipt"] = _canonical(receipt)
            return current
        checked = run(repin(value))
        self.assertEqual(checked["evaluation_flagged"], 1)
        self.assertFalse(checked["execution_authorized"])
        value["rows"][0]["decision"]["target_pattern_flagged"] = False
        with self.assertRaises(ValueError):
            run(repin(value))
        with self.assertRaises(ValueError):
            run(slots_from(inputs(cal_fixture(), completed=2)))


if __name__ == "__main__":
    unittest.main()
