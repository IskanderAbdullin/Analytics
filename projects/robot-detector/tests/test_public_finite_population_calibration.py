from fractions import Fraction
from itertools import combinations
from math import comb
import unittest

from tools.public_finite_population_calibration import (
    apply_seed_block_calibration, calibrate_seed_block_maximum, finite_population_interval,
    hypergeometric_cdf, maximum_calibration_violation_bound,
)
from tools.public_intensity_rescaling import Abstain


def controls():
    return [{"seed": s, "cohort": c, "phase": "calibration", "status": "SCORED", "candidate_score": s/10}
            for s in range(1, 60) for c in ("null-a", "null-b")]


class ExactPopulationTests(unittest.TestCase):
    def test_hypergeometric_cdf_matches_enumeration(self):
        for m, n in ((7, 3), (9, 4)):
            for k in range(m+1):
                counts = [sum(i < k for i in chosen) for chosen in combinations(range(m), n)]
                for x in range(-1, n+2):
                    self.assertEqual(hypergeometric_cdf(m, k, n, x), Fraction(sum(v <= x for v in counts), len(counts)))

    def test_maximum_tolerance_bound_is_exact_for_distinct_finite_scores(self):
        for m, n, alpha in ((9, 3, Fraction(1, 3)), (10, 4, Fraction(1, 4))):
            failed = 0
            for chosen in combinations(range(m), n):
                threshold = max(chosen)
                remaining_above = m-1-threshold
                failed += Fraction(remaining_above, m-n) > alpha
            self.assertEqual(maximum_calibration_violation_bound(m, n, alpha), Fraction(failed, comb(m, n)))

    def test_registered_population_59_meets_delta_but_58_does_not(self):
        m = 2147483549
        self.assertLessEqual(maximum_calibration_violation_bound(m, 59), Fraction(1, 20))
        self.assertGreater(maximum_calibration_violation_bound(m, 58), Fraction(1, 20))
        self.assertAlmostEqual(float(maximum_calibration_violation_bound(m, 59)), .04849452665188582)

    def test_interval_has_exact_finite_population_coverage_for_every_truth(self):
        m, n, tail = 12, 5, Fraction(1, 10)
        intervals = {x: finite_population_interval(x, n, m, tail=tail) for x in range(n+1)}
        for k in range(m+1):
            coverage = Fraction(0)
            for x in range(n+1):
                probability = hypergeometric_cdf(m, k, n, x)-hypergeometric_cdf(m, k, n, x-1)
                interval = intervals[x]
                if interval["lower_success_population"] <= k <= interval["upper_success_population"]:
                    coverage += probability
            self.assertGreaterEqual(coverage, 1-2*tail)

    def test_census_and_zero_or_all_successes_are_exact(self):
        for x in (0, 3, 10):
            result = finite_population_interval(x, 10, 10)
            self.assertEqual((result["lower_success_population"], result["upper_success_population"]), (x, x))
        zero = finite_population_interval(0, 60, 2147483490, tail=Fraction(1, 20))
        self.assertLess(zero["upper_fraction"], .05)
        self.assertGreater(zero["upper_fraction"], .048)
        self.assertEqual(zero["lower_fraction"], 0)

    def test_invalid_sizes_probabilities_and_boolean_counts_rejected(self):
        for args in ((True, 3, 10), (4, 3, 10), (0, 0, 10), (1, 11, 10)):
            with self.assertRaises(ValueError):
                finite_population_interval(*args)
        with self.assertRaises(ValueError):
            maximum_calibration_violation_bound(100, 59, .05)


class BlockCalibrationTests(unittest.TestCase):
    def fit(self, rows):
        return calibrate_seed_block_maximum(rows, seeds=tuple(range(1, 60)),
                                            cohorts=("null-a", "null-b"), population_size=2147483549)

    def test_strict_threshold_and_inclusive_rank_ties(self):
        calibration = self.fit(controls())
        self.assertEqual(calibration["threshold"], 5.9)
        same = apply_seed_block_calibration(calibration, 5.9)
        larger = apply_seed_block_calibration(calibration, 6)
        self.assertFalse(same["target_pattern_flagged"])
        self.assertEqual((same["upper_rank_numerator"], same["upper_rank_denominator"]), (2, 60))
        self.assertTrue(larger["target_pattern_flagged"])
        self.assertEqual(larger["upper_rank_numerator"], 1)

    def test_one_failed_control_makes_its_block_and_threshold_infinite(self):
        rows = controls(); rows[0] = {**rows[0], "status": "ABSTAIN"}; rows[0].pop("candidate_score")
        calibration = self.fit(rows)
        self.assertTrue(calibration["threshold_positive_infinity"])
        self.assertIsNone(calibration["threshold"])
        self.assertEqual(len(calibration["block_maxima"]), 59)
        self.assertFalse(apply_seed_block_calibration(calibration, 1e8)["target_pattern_flagged"])

    def test_incomplete_duplicate_or_evaluation_rows_cannot_calibrate(self):
        rows = controls()
        for changed in (rows[:-1], rows[:-1]+[rows[0]], [{**rows[0], "phase": "evaluation"}]+rows[1:]):
            with self.assertRaises(Abstain):
                self.fit(changed)

    def test_invalid_scores_are_not_silently_dropped(self):
        for bad in (True, float("inf"), float("nan"), -1, None):
            rows = controls(); rows[0]["candidate_score"] = bad
            with self.assertRaises(Abstain):
                self.fit(rows)

    def test_changed_threshold_is_rejected_against_retained_blocks(self):
        calibration = self.fit(controls()); calibration["threshold"] = 1
        with self.assertRaisesRegex(Abstain, "INCONSISTENT"):
            apply_seed_block_calibration(calibration, 2)


if __name__ == "__main__":
    unittest.main()
