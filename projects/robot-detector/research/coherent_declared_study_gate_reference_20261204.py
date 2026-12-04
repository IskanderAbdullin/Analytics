"""Source-free #118 composition reference; not a collector or authorization.

All tests use constructed labels, not simulator seeds or market observations.
The external caller must supply trusted, coherent pins and immutable bytes.
"""
import hashlib
import json
import sys
import unittest
from copy import deepcopy
from fractions import Fraction
from pathlib import Path

from tools.public_abides_evaluation_verification import verify_evaluation_snapshot
from tools.public_finite_population_calibration import (
    apply_seed_block_calibration, finite_population_interval,
)
from research.repeat_evidence_reference_20261204 import compare_repeats

NEG = ("poisson_noise_null", "fixed_20s_noise_hard_negative",
       "momentum_noise_hard_negative", "single_large_slice_hard_negative")
POS = ("twap_45s_buy_1200", "twap_45s_sell_1200", "twap_45s_buy_400")
COHORTS = NEG + POS
M = 2147483549
NCAL, NEVAL = 59, 60
TAIL = Fraction(1, 20)


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"),
                      ensure_ascii=True, allow_nan=False).encode("ascii")


def verify_declared_gate(manifest, observed_slots, original_repeat_evidence,
                         dependent_repeat_evidence, *,
                         expected_snapshot_sha256, expected_context_sha256,
                         expected_original_evidence_sha256,
                         expected_dependent_evidence_sha256):
    """Compose same-bundle verification and the frozen-shape numerical gates.

    Does not verify trusted collection, external authority, genuine independent
    worlds, actual repeat execution or capture/model/score generation. In
    particular the supplied sidecar digests are declarations, not attestation.
    No Boolean gate can authorize source runs or scientific release.
    """
    require(type(observed_slots) is dict, "INVALID_STUDY_SLOTS")
    slots = observed_slots.copy()
    verified = verify_evaluation_snapshot(
        manifest, slots, expected_snapshot_sha256=expected_snapshot_sha256,
        expected_context_sha256=expected_context_sha256)
    spec = json.loads(slots["spec"])
    require(type(spec["population_size"]) is int and spec["population_size"] == M
            and len(spec["seeds"]) == NCAL
            and tuple(spec["negative_cohorts"]) == NEG
            and canonical(spec["alpha"]) == canonical({"numerator": 1, "denominator": 20})
            and canonical(spec["delta"]) == canonical({"numerator": 1, "denominator": 20}),
            "FROZEN_STUDY_SHAPE_MISMATCH")
    rows = json.loads(slots["evaluation.outcome"])["rows"]
    pairs = {(r["seed"], r["cohort"]): r for r in rows}
    eval_seeds = {r["seed"] for r in rows}
    require(len(rows) == len(pairs) == NEVAL * len(COHORTS)
            and len(eval_seeds) == NEVAL
            and not eval_seeds.intersection(spec["seeds"])
            and set(pairs) == {(s, c) for s in eval_seeds for c in COHORTS},
            "FROZEN_EVALUATION_MATRIX_MISMATCH")
    # These rows have already passed exact allocation and decision recomputation.
    # Preserve the assigned denominator, including FAILED and ABSTAIN.
    def flag(row):
        return row["status"] == "SCORED" and row["decision"]["target_pattern_flagged"]

    counts = {}
    for cohort in COHORTS:
        cohort_rows = [pairs[s, cohort] for s in eval_seeds]
        counts[cohort] = {
            "allocated": NEVAL,
            "scored": sum(r["status"] == "SCORED" for r in cohort_rows),
            "abstained": sum(r["status"] == "ABSTAIN" for r in cohort_rows),
            "failed": sum(r["status"] == "FAILED" for r in cohort_rows),
            "flagged": sum(flag(r) for r in cohort_rows),
        }
    joint = sum(any(flag(pairs[s, c]) for c in NEG) for s in eval_seeds)
    primary = counts[POS[0]]["flagged"]
    remaining = M - NCAL
    null_interval = finite_population_interval(joint, NEVAL, remaining, tail=TAIL)
    primary_interval = finite_population_interval(primary, NEVAL, remaining, tail=TAIL)
    # Pins to the base snapshot are derived only from the already checked same
    # bundle. The two sidecar pins are independent external arguments.
    repeats = compare_repeats(
        slots["spec"], slots["calibration.outcome"], original_repeat_evidence,
        dependent_repeat_evidence, pins={
            "context_sha256": expected_context_sha256,
            "snapshot_sha256": expected_snapshot_sha256,
            "model_sha256": sha(slots["model"]),
            "spec_sha256": sha(slots["spec"]),
            "calibration_outcome_sha256": sha(slots["calibration.outcome"]),
            "original_evidence_sha256": expected_original_evidence_sha256,
            "repeat_evidence_sha256": expected_dependent_evidence_sha256,
        })
    gates = {
        "primary_observed": 5 * primary >= 4 * NEVAL,
        "primary_one_sided_lower": 20 * primary_interval["lower_success_population"] >= 13 * remaining,
        "joint_negative_one_sided_upper": 20 * null_interval["upper_success_population"] <= remaining,
        "coverage_each_cohort": all(20 * v["scored"] >= 19 * NEVAL for v in counts.values()),
        "strict_declared_repeats": repeats["strict_declared_repeat_gate_passed"],
    }
    return {
        **verified,
        "declared_study_gate_computed": True,
        "declared_numeric_and_repeat_gate_passed": all(gates.values()),
        "gates": gates, "cohort_counts": counts,
        "evaluation_seed_blocks": NEVAL, "calibration_seed_blocks": NCAL,
        "negative_joint_flagged_seed_blocks": joint,
        "primary_flagged_seed_blocks": primary,
        "remaining_population_size": remaining,
        "primary_one_sided_lower_success_population": primary_interval["lower_success_population"],
        "negative_one_sided_upper_success_population": null_interval["upper_success_population"],
        "repeat_evidence": repeats,
        "bounds_joint_simultaneous_95_percent": False,
        "evaluation_study_gate_verified": False,
        "source_attestation_verified": False, "scientific_release_authorized": False,
        "execution_authorized": False, "real_market_fdr_known": False,
    }


# Tests deliberately use the existing real envelope and receipt verifier,
# not mocks of verification. Helpers construct only toy bytes.
def fixture(*, negative=NEG, positive=POS, population=M,
            calibration_missing=False, evaluation_drop=None, mutations=None):
    from test_public_abides_calibration_verification import inputs, artifact
    from test_public_abides_snapshot_envelope import slots_from, envelope
    from tools.public_abides_calibration_verification import OUTCOMES, SPEC
    from tools.public_abides_phase_receipts import ROLES, digest
    from tools.public_abides_world_allocation import (
        ALLOCATION_SCHEMA, BINDING_SCHEMA, manifest_sha256,
    )
    cal_seeds = [59] + list(range(1, 59))
    evaluation_seeds = list(range(100, 160))
    spec = dict(schema=SPEC, population_size=population, seeds=cal_seeds,
                negative_cohorts=list(negative),
                alpha={"numerator": 1, "denominator": 20},
                delta={"numerator": 1, "denominator": 20})
    worlds = []
    for role, seed, cohort in (
        [("train", 900, "train")] +
        [("calibration", s, c) for s in cal_seeds for c in negative] +
        [("evaluation", s, c) for s in evaluation_seeds for c in negative + positive
         if (s, c) != evaluation_drop]
    ):
        worlds.append(dict(world_id=f"{role}-{seed}-{cohort}", seed_block=seed,
                           cohort=cohort, role=role, simulation_date="20261122",
                           capture_start_ns=34200*10**9, capture_end_ns=34210*10**9,
                           window_start_ns=34201*10**9, window_end_ns=34209*10**9))
    allocation = dict(schema=ALLOCATION_SCHEMA, worlds=worlds)
    bindings = dict(schema=BINDING_SCHEMA, allocation_sha256=manifest_sha256(allocation),
                    parents={w["world_id"]: sha(w["world_id"].encode()) for w in worlds})
    context = dict(schema="rd-phase-context-v1", run_id="constructed-only",
                   code_commit="a"*40, spec_sha256=digest(spec),
                   allocation_sha256=manifest_sha256(allocation),
                   bindings_sha256=manifest_sha256(bindings),
                   grant_sha256={r: sha(r.encode()) for r in ROLES})
    model = b"constructed frozen model"
    cal = dict(schema=OUTCOMES, context_sha256=digest(context),
               model_sha256=sha(model), rows=[
        dict(world_id=w["world_id"], phase="calibration", seed=w["seed_block"],
             cohort=w["cohort"], status="SCORED", candidate_score=5.0)
        for w in worlds if w["role"] == "calibration"])
    if calibration_missing:
        cal["rows"][1].update(status="ABSTAIN", candidate_score=None)
    f = (spec, allocation, bindings, context, model, cal)
    slots = slots_from(inputs(f, completed=3))
    calibration = json.loads(slots["calibration"])["calibration"]
    ev = dict(schema="rd-seed-block-evaluation-outcomes-v1",
              context_sha256=sha(slots["context"]), model_sha256=sha(model),
              calibration_sha256=sha(slots["calibration"]), rows=[])
    for w in worlds:
        if w["role"] != "evaluation":
            continue
        s, c = w["seed_block"], w["cohort"]
        default = ("SCORED", 6.0 if c == positive[0] and s < 148 else 5.0)
        status, score = (mutations or {}).get((s, c), default)
        ev["rows"].append(dict(world_id=w["world_id"], phase="evaluation", seed=s,
                               cohort=c, status=status, candidate_score=score,
                               decision=apply_seed_block_calibration(calibration, score)
                               if status == "SCORED" else None))
    slots["evaluation.outcome"] = canonical(ev)
    receipt = json.loads(slots["evaluation.receipt"])
    receipt["outcomes_sha256"] = sha(slots["evaluation.outcome"])
    slots["evaluation.receipt"] = canonical(receipt)
    manifest, pin = envelope(slots)
    anchors = dict(context_sha256=sha(slots["context"]), snapshot_sha256=pin,
                   model_sha256=sha(model), spec_sha256=sha(slots["spec"]),
                   calibration_outcome_sha256=sha(slots["calibration.outcome"]))
    original = dict(schema="rd-repeat-original-evidence-reference-v1", **anchors, rows=[])
    for row in cal["rows"]:
        if row["seed"] == cal_seeds[0]:
            original["rows"].append(dict(
                original_world_id=row["world_id"], attempt_id="orig-"+row["cohort"],
                seed=row["seed"], cohort=row["cohort"], status=row["status"],
                candidate_score=row["candidate_score"],
                capture_sha256=sha(row["world_id"].encode()),
                configuration_sha256="d"*64,
                public_score_sha256="e"*64 if row["status"] == "SCORED" else None))
    repeat = dict(schema="rd-repeat-dependent-evidence-reference-v1", **anchors,
                  original_evidence_sha256=sha(canonical(original)),
                  rows=deepcopy(original["rows"]))
    for row in repeat["rows"]:
        row["attempt_id"] = "repeat-"+row["cohort"]
    return manifest, slots, original, repeat, pin


def check(f, **overrides):
    manifest, slots, original, repeat, pin = f
    options = dict(expected_snapshot_sha256=pin,
                   expected_context_sha256=sha(slots["context"]),
                   expected_original_evidence_sha256=sha(canonical(original)),
                   expected_dependent_evidence_sha256=sha(canonical(repeat)))
    options.update(overrides)
    return verify_declared_gate(manifest, slots, canonical(original), canonical(repeat), **options)


class Vectors(unittest.TestCase):
    def test_complete_actual_envelope(self):
        out = check(fixture())
        self.assertTrue(out["declared_numeric_and_repeat_gate_passed"])
        self.assertEqual((out["negative_joint_flagged_seed_blocks"],
                          out["primary_flagged_seed_blocks"]), (0, 48))
        self.assertEqual(out["evaluation_seed_blocks"], 60)
        self.assertEqual(out["repeat_evidence"]["additional_independent_trials"], 0)
        for k in ("evaluation_study_gate_verified", "source_attestation_verified",
                  "scientific_release_authorized", "execution_authorized",
                  "storage_coherence_verified", "external_pin_authority_verified",
                  "real_market_fdr_known"):
            self.assertIs(out[k], False)

    def test_paired_or(self):
        out = check(fixture(mutations={(100, NEG[0]): ("SCORED", 6.0),
                                       (100, NEG[1]): ("SCORED", 6.0)}))
        self.assertEqual(out["negative_joint_flagged_seed_blocks"], 1)
        self.assertEqual(sum(out["cohort_counts"][c]["flagged"] for c in NEG), 2)
        self.assertFalse(out["gates"]["joint_negative_one_sided_upper"])
        self.assertFalse(out["declared_numeric_and_repeat_gate_passed"])

    def test_intention_to_inject(self):
        out = check(fixture(mutations={(100, POS[0]): ("ABSTAIN", None)}))
        self.assertEqual(out["primary_flagged_seed_blocks"], 47)
        self.assertEqual(out["cohort_counts"][POS[0]]["allocated"], 60)
        self.assertTrue(out["gates"]["coverage_each_cohort"])
        self.assertFalse(out["gates"]["primary_observed"])

    def test_coverage_exact_boundary(self):
        m = {(s, NEG[0]): ("ABSTAIN", None) for s in (157, 158, 159)}
        self.assertTrue(check(fixture(mutations=m))["gates"]["coverage_each_cohort"])
        m[156, NEG[0]] = ("FAILED", None)
        out = check(fixture(mutations=m))
        self.assertFalse(out["gates"]["coverage_each_cohort"])
        self.assertEqual(out["cohort_counts"][NEG[0]]["failed"], 1)

    def test_infinite_calibration_and_matching_abstention(self):
        out = check(fixture(calibration_missing=True))
        self.assertTrue(out["threshold_positive_infinity"])
        self.assertEqual(out["primary_flagged_seed_blocks"], 0)
        self.assertFalse(out["gates"]["strict_declared_repeats"])
        self.assertFalse(out["declared_numeric_and_repeat_gate_passed"])

    def test_repeat_digest_mismatch_is_negative(self):
        f = fixture()
        f[3]["rows"][0]["capture_sha256"] = "f"*64
        out = check(f)
        self.assertFalse(out["gates"]["strict_declared_repeats"])
        self.assertTrue(all(v for k, v in out["gates"].items()
                            if k != "strict_declared_repeats"))

    def test_pins_not_minted_by_verifier(self):
        for key in ("expected_original_evidence_sha256",
                    "expected_dependent_evidence_sha256", "expected_snapshot_sha256",
                    "expected_context_sha256"):
            with self.subTest(key=key), self.assertRaises(ValueError):
                check(fixture(), **{key: "0"*64})

    def test_mixed_snapshot_sidecars(self):
        a, b = fixture(), fixture(mutations={(100, POS[0]): ("ABSTAIN", None)})
        with self.assertRaisesRegex(ValueError, "EVIDENCE_ANCHOR_MISMATCH"):
            check((b[0], b[1], a[2], a[3], b[4]))

    def test_valid_generic_spec_not_frozen_study(self):
        for args in ({"population": 10000}, {"negative": NEG[:3]+("other",)}):
            with self.subTest(args=args), self.assertRaisesRegex(ValueError, "FROZEN_STUDY_SHAPE_MISMATCH"):
                check(fixture(**args))

    def test_valid_generic_evaluation_not_frozen_matrix(self):
        for args in ({"evaluation_drop": (159, NEG[0])}, {"positive": POS[:2]+("other",)}):
            with self.subTest(args=args), self.assertRaisesRegex(ValueError, "FROZEN_EVALUATION_MATRIX_MISMATCH"):
                check(fixture(**args))

    def test_manifest_slot_change_rejected(self):
        f = fixture()
        f[1]["evaluation.outcome"] += b" "
        with self.assertRaises(ValueError):
            check(f)

    def test_repeat_labels_and_first_seed(self):
        for field, value in (("seed", 1), ("attempt_id", "orig-"+NEG[0])):
            f = fixture()
            f[3]["rows"][0][field] = value
            with self.subTest(field=field), self.assertRaises(ValueError):
                check(f)

    def test_standalone_repeat_is_not_semantic_spec_verification(self):
        from research.repeat_evidence_reference_20261204 import Vectors as RepeatVectors
        v = RepeatVectors()
        v.setUp()
        v.spec.update(population_size=0, alpha=None, delta="not a probability")
        # Self-consistent constructed pins prove bytes, not semantic validity.
        self.assertTrue(v.verify()["strict_declared_repeat_gate_passed"])
        self.assertFalse(v.verify()["execution_authorized"])


if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tests"))
    unittest.main(verbosity=2)
