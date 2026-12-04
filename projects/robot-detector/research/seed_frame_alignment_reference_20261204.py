"""Source-free #118 exact preregistered seed-frame alignment reference.

The verifier consumes an independently expected raw plan SHA256 and the spec
and world rows from the already verified *same* snapshot. It does not prove
authority, random sampling, source identity, complete parent bytes, or score
generation. Historical plan and all outcomes are unchanged; no source runs.
"""
import copy
import hashlib
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PLAN_PATH = ROOT / "research/public_recurrence_source_study_precommit_20261130.json"
# Known historical plan, used only by the source-free regression tests.
TEST_PLAN_PIN = "85b8a6f035efe1f1d5484c320ef74b7708574a7e6cd2a26d95b5bc63bc2bcee1"


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def strict_pairs(pairs):
    result = {}
    for k, v in pairs:
        require(k not in result, "DUPLICATE_PLAN_KEY")
        result[k] = v
    return result


def verify_alignment(plan_raw, spec, allocation, *, expected_plan_sha256):
    """Supplement, NOT a replacement for the validated snapshot/receipt gates.

    Training/development worlds are deliberately outside the prospective
    calibration/evaluation matrix. Their provenance remains a separate gate.
    """
    require(type(plan_raw) is bytes and type(expected_plan_sha256) is str
            and sha(plan_raw) == expected_plan_sha256, "PLAN_PIN_MISMATCH")
    plan = json.loads(plan_raw, object_pairs_hook=strict_pairs)
    require(plan["schema_version"] ==
            "robot-detector-public-competing-recurrence-source-study-v1",
            "WRONG_PLAN_SCHEMA")
    a, sim = plan["allocation"], plan["simulation"]
    lo, hi, M = (a[k] for k in ("population_lower_inclusive",
                               "population_upper_inclusive", "population_size"))
    require(all(type(x) is int for x in (lo, hi, M))
            and 1 <= lo <= hi <= 2**31-1 and M > 0, "INVALID_FRAME")
    excluded, cal, ev = (a[k] for k in ("excluded_previous_seeds",
                                        "calibration_seeds", "evaluation_seeds"))
    for xs in (excluded, cal, ev):
        require(type(xs) is list and all(type(x) is int and lo <= x <= hi for x in xs)
                and len(xs) == len(set(xs)), "INVALID_FRAME_SEED_LIST")
    require(M == hi-lo+1-len(excluded), "FRAME_CARDINALITY_MISMATCH")
    require(not (set(cal) & set(ev) or set(cal+ev) & set(excluded)),
            "REGISTERED_ROLE_OR_EXCLUSION_OVERLAP")
    require(type(a["calibration_seed_blocks"]) is int
            and type(a["evaluation_seed_blocks"]) is int
            and len(cal) == a["calibration_seed_blocks"] > 0
            and len(ev) == a["evaluation_seed_blocks"] > 0
            and len(cal)+len(ev) <= M, "REGISTERED_COUNT_MISMATCH")
    neg, pos = plan["negative_cohorts"], plan["positive_cohorts"]
    require(all(type(xs) is list and xs and all(type(x) is str and x for x in xs)
                and len(xs) == len(set(xs)) for xs in (neg, pos))
            and not set(neg) & set(pos), "INVALID_REGISTERED_COHORTS")
    # Strict ordered equality: the first seed identifies the dependent repeat.
    require(type(spec["population_size"]) is int and spec["population_size"] == M
            and type(spec["seeds"]) is list
            and all(type(s) is int for s in spec["seeds"])
            and spec["seeds"] == cal and spec["negative_cohorts"] == neg,
            "CALIBRATION_SPEC_NOT_REGISTERED")
    expected = ({("calibration", s, c) for s in cal for c in neg}
                | {("evaluation", s, c) for s in ev for c in neg+pos})
    actual = set()
    ws, we = sim["analysis_start_ns_since_midnight"], sim["analysis_end_ns_since_midnight"]
    require(type(ws) is int and type(we) is int and 0 <= ws < we <= 86400*10**9
            and type(sim["date"]) is str, "INVALID_REGISTERED_GEOMETRY")
    train_count = 0
    for w in allocation["worlds"]:
        role = w["role"]
        if role == "train":
            train_count += 1
            continue
        s, c = w["seed_block"], w["cohort"]
        require(type(s) is int and type(c) is str and role in ("calibration", "evaluation"),
                "INVALID_WORLD_ROLE_OR_TYPE")
        key = (role, s, c)
        require(key in expected and key not in actual, "UNREGISTERED_OR_DUPLICATE_WORLD")
        require(w["simulation_date"] == sim["date"]
                and type(w["window_start_ns"]) is int and w["window_start_ns"] == ws
                and type(w["window_end_ns"]) is int and w["window_end_ns"] == we,
                "UNREGISTERED_ANALYSIS_GEOMETRY")
        actual.add(key)
    require(actual == expected, "MISSING_REGISTERED_WORLD")
    return {
        "declared_plan_alignment_verified": True,
        "registered_frame_size": M, "excluded_seed_count": len(excluded),
        "calibration_seed_blocks": len(cal), "evaluation_seed_blocks": len(ev),
        "original_calibration_evaluation_worlds": len(actual),
        "train_worlds_outside_this_check": train_count,
        "sampling_authority_verified": False,
        "random_sampling_verified": False,
        "source_attestation_verified": False,
        "scientific_release_authorized": False,
        "execution_authorized": False,
        "real_market_fdr_known": False,
    }


def fixture():
    raw = PLAN_PATH.read_bytes()
    require(sha(raw) == TEST_PLAN_PIN, "TEST_PLAN_BYTES_CHANGED")
    p = json.loads(raw)
    a, sim = p["allocation"], p["simulation"]
    cal, ev = a["calibration_seeds"], a["evaluation_seeds"]
    neg, pos = p["negative_cohorts"], p["positive_cohorts"]
    spec = {"population_size": a["population_size"], "seeds": list(cal),
            "negative_cohorts": list(neg)}
    # Construct declarations only; no historical capture rows are read.
    worlds = [
        dict(role=role, seed_block=s, cohort=c, simulation_date=sim["date"],
             window_start_ns=sim["analysis_start_ns_since_midnight"],
             window_end_ns=sim["analysis_end_ns_since_midnight"])
        for role, seeds, cohorts in (("calibration", cal, neg),
                                     ("evaluation", ev, neg+pos))
        for s in seeds for c in cohorts]
    return raw, p, spec, {"worlds": worlds}


class Vectors(unittest.TestCase):
    def setUp(self):
        self.raw, self.p, self.spec, self.alloc = fixture()
        self.a = self.p["allocation"]

    def check(self, raw=None, pin=TEST_PLAN_PIN):
        return verify_alignment(self.raw if raw is None else raw,
                                self.spec, self.alloc, expected_plan_sha256=pin)

    def replace_block(self, role, old, new):
        for w in self.alloc["worlds"]:
            if w["role"] == role and w["seed_block"] == old:
                w["seed_block"] = new

    def test_exact_registered_matrix(self):
        o = self.check()
        self.assertEqual((o["registered_frame_size"], o["excluded_seed_count"],
                          o["calibration_seed_blocks"], o["evaluation_seed_blocks"],
                          o["original_calibration_evaluation_worlds"]),
                         (2147483549, 98, 59, 60, 656))
        for k in ("sampling_authority_verified", "random_sampling_verified",
                  "source_attestation_verified", "scientific_release_authorized",
                  "execution_authorized", "real_market_fdr_known"):
            self.assertIs(o[k], False)

    def test_world_row_order_and_training_scope(self):
        self.alloc["worlds"].reverse()
        self.alloc["worlds"].append({"role": "train"})
        self.assertEqual(self.check()["train_worlds_outside_this_check"], 1)

    def test_calibration_order_anchor(self):
        self.spec["seeds"][:2] = reversed(self.spec["seeds"][:2])
        with self.assertRaisesRegex(ValueError, "CALIBRATION_SPEC_NOT_REGISTERED"):
            self.check()

    def test_cross_role_swap_same_shape(self):
        c, e = self.a["calibration_seeds"][0], self.a["evaluation_seeds"][0]
        self.spec["seeds"][0] = e
        self.replace_block("calibration", c, e)
        self.replace_block("evaluation", e, c)
        with self.assertRaisesRegex(ValueError, "CALIBRATION_SPEC_NOT_REGISTERED"):
            self.check()

    def test_evaluation_replacement_same_shape(self):
        used = set(self.a["calibration_seeds"]+self.a["evaluation_seeds"]+
                   self.a["excluded_previous_seeds"])
        replacement = next(s for s in range(1, 1000) if s not in used)
        self.replace_block("evaluation", self.a["evaluation_seeds"][0], replacement)
        with self.assertRaisesRegex(ValueError, "UNREGISTERED_OR_DUPLICATE_WORLD"):
            self.check()

    def test_spent_seed_and_out_of_frame(self):
        original = copy.deepcopy(self.alloc)
        for s in (self.a["excluded_previous_seeds"][0], 0, 2**31, True):
            with self.subTest(s=s):
                self.alloc = copy.deepcopy(original)
                self.replace_block("evaluation", self.a["evaluation_seeds"][0], s)
                with self.assertRaises(ValueError):
                    self.check()

    def test_missing_world(self):
        self.alloc["worlds"].pop()
        with self.assertRaisesRegex(ValueError, "MISSING_REGISTERED_WORLD"):
            self.check()

    def test_duplicate_world(self):
        self.alloc["worlds"].append(dict(self.alloc["worlds"][0]))
        with self.assertRaisesRegex(ValueError, "UNREGISTERED_OR_DUPLICATE_WORLD"):
            self.check()

    def test_foreign_cohort(self):
        self.alloc["worlds"][0]["cohort"] = "other"
        with self.assertRaisesRegex(ValueError, "UNREGISTERED_OR_DUPLICATE_WORLD"):
            self.check()

    def test_geometry(self):
        original = copy.deepcopy(self.alloc)
        for field, value in (("simulation_date", "20261122"),
                             ("window_start_ns", self.p["simulation"]["analysis_start_ns_since_midnight"]+1),
                             ("window_end_ns", self.p["simulation"]["analysis_end_ns_since_midnight"]-1)):
            with self.subTest(field=field):
                self.alloc = copy.deepcopy(original)
                self.alloc["worlds"][0][field] = value
                with self.assertRaisesRegex(ValueError, "UNREGISTERED_ANALYSIS_GEOMETRY"):
                    self.check()

    def test_pin_is_external(self):
        with self.assertRaisesRegex(ValueError, "PLAN_PIN_MISMATCH"):
            self.check(self.raw+b" ")
        with self.assertRaisesRegex(ValueError, "PLAN_PIN_MISMATCH"):
            self.check(pin="0"*64)

    def test_self_consistent_repin_does_not_prove_authority(self):
        # Deliberately hypothetical altered freeze; no new simulator seed drawn.
        p = copy.deepcopy(self.p)
        p["allocation"]["calibration_seeds"][:2] = reversed(
            p["allocation"]["calibration_seeds"][:2])
        self.spec["seeds"] = p["allocation"]["calibration_seeds"]
        raw = json.dumps(p).encode()
        with self.assertRaisesRegex(ValueError, "PLAN_PIN_MISMATCH"):
            self.check(raw)
        self.assertFalse(self.check(raw, pin=sha(raw))["sampling_authority_verified"])

    def test_frame_arithmetic_and_role_constraints(self):
        for mutate, reason in (
            (lambda a: a.update(population_size=a["population_size"]+1),
             "FRAME_CARDINALITY_MISMATCH"),
            (lambda a: a["excluded_previous_seeds"].append(a["excluded_previous_seeds"][0]),
             "INVALID_FRAME_SEED_LIST"),
            (lambda a: a["evaluation_seeds"].__setitem__(0, a["calibration_seeds"][0]),
             "REGISTERED_ROLE_OR_EXCLUSION_OVERLAP"),
            (lambda a: a["calibration_seeds"].__setitem__(0, a["excluded_previous_seeds"][0]),
             "REGISTERED_ROLE_OR_EXCLUSION_OVERLAP"),
            (lambda a: a.update(evaluation_seed_blocks=59), "REGISTERED_COUNT_MISMATCH")):
            with self.subTest(reason=reason):
                p = copy.deepcopy(self.p)
                mutate(p["allocation"])
                raw = json.dumps(p).encode()
                with self.assertRaisesRegex(ValueError, reason):
                    self.check(raw, pin=sha(raw))

    def test_actual_generic_composition_is_not_registered_frame_verifier(self):
        from research.coherent_declared_study_gate_reference_20261204 import fixture as toy, check
        f = toy()
        self.assertTrue(check(f)["declared_numeric_and_repeat_gate_passed"])
        spec = json.loads(f[1]["spec"])
        allocation = json.loads(f[1]["allocation"])
        with self.assertRaisesRegex(ValueError, "CALIBRATION_SPEC_NOT_REGISTERED"):
            verify_alignment(self.raw, spec, allocation, expected_plan_sha256=TEST_PLAN_PIN)


if __name__ == "__main__":
    sys.path.insert(0, str(ROOT / "tests"))
    print(json.dumps(verify_alignment(fixture()[0], fixture()[2], fixture()[3],
                                     expected_plan_sha256=TEST_PLAN_PIN), sort_keys=True), flush=True)
    unittest.main(verbosity=2)
