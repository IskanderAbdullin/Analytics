from dataclasses import asdict, replace
from hashlib import sha256
import json
from math import isclose, log
from pathlib import Path
from random import Random
import tempfile
import unittest

from tools.abides_capture_replay import canonical
from tools.public_abides_capture import NS
from tools.public_abides_state_intensity import fit_public_state_intensity
from tools.public_intensity_rescaling import Abstain
from tools.public_phase_concentration import (
    concentration_score, exact_phase_search, fold_exposure,
    load_frozen_state_model, scan_public_phase_concentration,
)
from test_public_abides_state_intensity import source_case


def direct_mass(segments, period, phase, width):
    return sum(rate for left, right, rate in segments for t in range(left, right)
               if (t - phase) % period < width)


def independent_score(k, n, q):
    if not n or k / n <= q:
        return 0.0
    return 2 * (k * log((k / n) / q) + ((n - k) * log(((n - k) / n) / (1 - q)) if k < n else 0))


class CircularExposureTests(unittest.TestCase):
    def test_exact_fold_matches_direct_time_domain_integration_every_phase(self):
        segments = [(3, 17, .5), (17, 39, 1.25), (39, 81, 3.5)]
        for period in (7, 11, 20):
            exposure = fold_exposure(segments, period_ns=period)
            self.assertEqual(exposure.total_mass / exposure.weight_denominator,
                             sum((b - a) * r for a, b, r in segments))
            for width in (1, 2, 5):
                for phase in range(period):
                    self.assertEqual(exposure.pulse_mass(phase, width) / exposure.weight_denominator,
                                     direct_mass(segments, period, phase, width))

    def test_one_ns_pulse_does_not_lose_mass_by_large_prefix_subtraction(self):
        exposure = fold_exposure([(10**15, 10**15 + 100_000_000_000, 2.286111111111111)], period_ns=45_000_000_000)
        mass = exposure.pulse_mass(44_999_999_999, 1)
        self.assertGreater(mass, 0)
        self.assertEqual(mass, exposure.weights[-1])

    def test_invalid_and_noncontiguous_exposure_rejected(self):
        for segments in ([(0, 10, 1), (11, 30, 1)], [(0, 20, 0)], [(0, 20, True)],
                         [(0, 20, float("inf"))], [(0, 20, 10**1000)], [(0, 10, 1), (9, 30, 1)]):
            with self.assertRaises(ValueError):
                fold_exposure(segments, period_ns=5)


class ExactSearchTests(unittest.TestCase):
    def test_breakpoint_maximum_matches_all_integer_phases_on_random_small_clocks(self):
        rng = Random(717)
        for trial in range(70):
            period = rng.choice((7, 11, 20))
            width = rng.randrange(1, period)
            end = 4 * period + 3
            cuts = [2] + sorted(rng.sample(range(3, end), 5)) + [end]
            segments = [(a, b, rng.choice((.5, 1.25, 3.5))) for a, b in zip(cuts, cuts[1:])]
            times = sorted(rng.sample(range(3, end), rng.randrange(0, 20)))
            exposure = fold_exposure(segments, period_ns=period)
            result = exact_phase_search(exposure, times, width_ns=width)
            scores = []
            total = sum((b - a) * r for a, b, r in segments)
            for phase in range(period):
                q = direct_mass(segments, period, phase, width) / total
                k = sum((t - phase) % period < width for t in times)
                scores.append(independent_score(k, len(times), q))
            maximum = max(scores)
            first = next(i for i, score in enumerate(scores) if isclose(score, maximum, rel_tol=0, abs_tol=1e-12))
            with self.subTest(trial=trial):
                self.assertAlmostEqual(result["working_concentration_score"], maximum, places=10)
                self.assertEqual(result["phase_ns"], first)

    def test_circular_wrap_and_half_open_edges(self):
        exposure = fold_exposure([(0, 40, 1)], period_ns=10)
        result = exact_phase_search(exposure, [9, 10, 11, 19, 20, 21], width_ns=2)
        self.assertEqual(result["pulse_cluster_count"], 4)
        # Earliest maximizing phase is 0; [0,2) contains residues 0,1.
        self.assertEqual(result["phase_ns"], 0)
        wrapped = exposure.pulse_mass(9, 2)
        self.assertEqual(wrapped / exposure.weight_denominator, 8)

    def test_working_score_matches_hand_calculated_profile_likelihood(self):
        self.assertAlmostEqual(concentration_score(3, 4, 1, 10),
                               2 * (3 * log(7.5) + log(1 / 3.6)))
        self.assertEqual(concentration_score(0, 4, 1, 10), 0)
        self.assertEqual(concentration_score(0, 0, 1, 10), 0)
        self.assertAlmostEqual(concentration_score(4, 4, 1, 10), 8 * log(10))

    def test_interleaved_periodic_subset_does_not_need_periodic_adjacent_gaps(self):
        exposure = fold_exposure([(0, 100, 1)], period_ns=20)
        periodic = [5, 25, 45, 65, 85]
        background = [8, 17, 32, 48, 57, 73, 90]
        times = sorted(periodic + background)
        self.assertTrue(all(b - a != 20 for a, b in zip(times, times[1:])))
        result = exact_phase_search(exposure, times, width_ns=1)
        self.assertEqual(result["phase_ns"], 5)
        self.assertEqual(result["pulse_cluster_count"], 5)
        self.assertEqual(result["occupied_pulse_cycle_count"], 5)

    def test_one_burst_is_exposed_as_one_cycle_even_with_large_concentration(self):
        exposure = fold_exposure([(0, 200, 1)], period_ns=40)
        result = exact_phase_search(exposure, [81, 82, 83, 84, 85], width_ns=5)
        self.assertGreater(result["working_concentration_score"], 10)
        self.assertEqual(result["occupied_pulse_cycle_count"], 1)
        self.assertEqual(result["largest_pulse_cycle_cluster_share"], 1)
        self.assertFalse(result["concentration_alone_proves_recurrence"])

    def test_scale_of_baseline_intensity_cancels_in_score(self):
        a = fold_exposure([(0, 30, 1), (30, 80, 2)], period_ns=20)
        b = fold_exposure([(0, 30, 128), (30, 80, 256)], period_ns=20)
        ra = exact_phase_search(a, [5, 8, 25, 45, 65], width_ns=2)
        rb = exact_phase_search(b, [5, 8, 25, 45, 65], width_ns=2)
        self.assertEqual(ra, rb)

    def test_duplicate_unsorted_or_boundary_cluster_inputs_rejected(self):
        exposure = fold_exposure([(0, 40, 1)], period_ns=10)
        for times in ([1, 1], [2, 1], [0, 2], [1, 40], [True, 2]):
            with self.assertRaises(ValueError):
                exact_phase_search(exposure, times, width_ns=1)


class FrozenPublicScanTests(unittest.TestCase):
    def test_model_file_digest_canonical_bytes_and_parameter_binding(self):
        model = fit_public_state_intensity([source_case()])
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "model.json"; path.write_bytes(canonical(asdict(model)))
            self.assertEqual(load_frozen_state_model(path, expected_sha256=model.parameter_sha256), model)
            data = asdict(model); data["actor_id"] = 17; raw = canonical(data); path.write_bytes(raw)
            with self.assertRaisesRegex(Abstain, "FIELDS"):
                load_frozen_state_model(path, expected_sha256=sha256(raw).hexdigest())
            path.write_bytes(canonical(asdict(model)).replace(b'"shrinkage_seconds":10', b'"shrinkage_seconds":1'))
            with self.assertRaisesRegex(Abstain, "CHECKSUM"):
                load_frozen_state_model(path, expected_sha256=model.parameter_sha256)

    def test_all_period_width_results_preserved_and_split_fill_invariant(self):
        model = fit_public_state_intensity([source_case()])
        case = source_case(times=(1, 2, 6, 11), key="evaluation-world")
        kwargs = {"periods_ns": (5 * NS, 10 * NS), "widths_ns": (1_000_000, 100_000_000)}
        result = scan_public_phase_concentration(model, case, **kwargs)
        self.assertEqual(len(result["period_results"]), 2)
        self.assertTrue(all(len(p["width_results"]) == 2 for p in result["period_results"]))
        self.assertEqual(result["analysis_duration_ns"], 20 * NS)
        trades = case.capture.executions
        split = replace(case, capture=replace(case.capture, executions=(trades[0], trades[0], *trades[1:])))
        repeated = scan_public_phase_concentration(model, split, **kwargs)
        self.assertEqual(result["period_results"], repeated["period_results"])
        self.assertEqual(repeated["analysis_execution_rows"], result["analysis_execution_rows"] + 1)
        self.assertFalse(result["calibrated_p_value_or_alarm_available"])

    def test_training_capture_replay_rejected_before_scan(self):
        train = source_case(); model = fit_public_state_intensity([train])
        with self.assertRaisesRegex(Abstain, "OVERLAP"):
            scan_public_phase_concentration(model, replace(train, source_world_key="new-label"))


if __name__ == "__main__":
    unittest.main()
