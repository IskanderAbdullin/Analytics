from collections import Counter
from dataclasses import asdict, replace
from hashlib import sha256
from math import isclose
from pathlib import Path
from random import Random
import tempfile
import unittest

from tools.abides_capture_replay import canonical
from tools.public_abides_capture import NS
from tools.public_abides_state_intensity import fit_public_state_intensity
from tools.public_intensity_rescaling import Abstain
from tools.public_phase_concentration import exact_phase_search, fold_exposure
from tools.public_marked_recurrence import (
    exact_recurrent_phase_search, fit_public_mark_model, load_frozen_mark_model,
    mark_strata, project_marked_case, scan_public_marked_recurrence,
)
from test_public_abides_state_intensity import source_case
from test_public_phase_concentration import direct_mass, independent_score


class RecurrentPhaseTests(unittest.TestCase):
    def test_complete_integer_enumeration_including_constraint_and_exposure(self):
        rng = Random(911)
        for trial in range(90):
            period = rng.choice((7, 11, 20))
            width = rng.randrange(1, period)
            end = 8 * period + 3
            cuts = [2] + sorted(rng.sample(range(3, end), 6)) + [end]
            segments = [(a, b, rng.choice((.5, 1.25, 3.5))) for a, b in zip(cuts, cuts[1:])]
            times = sorted(rng.sample(range(3, end), rng.randrange(0, 40)))
            folded = fold_exposure(segments, period_ns=period)
            result = exact_recurrent_phase_search(folded, times, width_ns=width)
            total = sum((b-a)*r for a, b, r in segments)
            scores = []
            for phase in range(period):
                cycles = Counter((t-phase)//period for t in times if (t-phase)%period < width)
                k = sum(cycles.values())
                eligible = len(cycles) >= 4 and max(cycles.values(), default=0) * 2 <= k
                q = direct_mass(segments, period, phase, width) / total
                scores.append(independent_score(k, len(times), q) if eligible else 0)
            maximum = max(scores)
            first = next(i for i, score in enumerate(scores) if isclose(score, maximum, rel_tol=0, abs_tol=1e-12))
            with self.subTest(trial=trial):
                self.assertAlmostEqual(result["working_recurrence_score"], maximum, places=10)
                self.assertEqual(result["phase_ns"], first)

    def test_single_burst_and_three_events_never_satisfy_cycle_support(self):
        folded = fold_exposure([(0, 240, 1)], period_ns=40)
        for times in ([81, 82, 83, 84, 85], [5, 45, 85], []):
            for width in (1, 5, 20):
                result = exact_recurrent_phase_search(folded, times, width_ns=width)
                self.assertEqual(result["working_recurrence_score"], 0)
                self.assertEqual(result["candidate_phases_with_recurrent_support"], 0)

    def test_strongest_burst_does_not_hide_weaker_eligible_recurrence(self):
        folded = fold_exposure([(0, 240, 1)], period_ns=40)
        times = sorted([10, 50, 90, 130, 170, 210] + list(range(81, 89)))
        result = exact_recurrent_phase_search(folded, times, width_ns=8)
        self.assertGreater(result["working_recurrence_score"], 0)
        self.assertTrue(result["selected_phase_satisfies_recurrence"])
        self.assertGreaterEqual(result["occupied_pulse_cycle_count"], 4)
        self.assertLessEqual(result["largest_pulse_cycle_cluster_share"], .5)

    def test_no_duplicate_unsorted_boundary_or_boolean_events(self):
        folded = fold_exposure([(0, 80, 1)], period_ns=10)
        for times in ([1, 1], [2, 1], [0, 2], [1, 80], [True, 2]):
            with self.assertRaises(ValueError):
                exact_recurrent_phase_search(folded, times, width_ns=1)

    def test_selected_phase_cannot_exceed_fixed_cycle_share_limit(self):
        folded = fold_exposure([(0, 240, 1)], period_ns=40)
        times = [5, 45, 85, *range(125, 134)]
        result = exact_recurrent_phase_search(folded, times, width_ns=10)
        unqualified = exact_phase_search(folded, times, width_ns=10)
        self.assertGreater(unqualified["largest_pulse_cycle_cluster_share"], .5)
        self.assertLess(result["working_recurrence_score"], unqualified["working_concentration_score"])
        self.assertLessEqual(result["largest_pulse_cycle_cluster_share"], .5)
        self.assertGreaterEqual(result["occupied_pulse_cycle_count"], 4)


class PublicMarkTests(unittest.TestCase):
    def test_train_only_nearest_rank_quantiles_and_state_binding(self):
        train = source_case(times=tuple(range(1, 20)))
        trades = tuple(replace(t, quantity=i) for i, t in enumerate(train.capture.executions, 1))
        train = replace(train, capture=replace(train.capture, executions=trades))
        state = fit_public_state_intensity([train]); marks = fit_public_mark_model(state, [train])
        self.assertEqual((marks.q90_quantity, marks.q99_quantity, marks.maximum_quantity), (18, 19, 19))
        self.assertEqual(marks.training_cluster_count, 19)
        with self.assertRaisesRegex(Abstain, "BINDING"):
            fit_public_mark_model(state, [source_case(key="other-world")])

    def test_split_prints_preserve_volume_side_feature_and_recurrence(self):
        train = source_case(); state = fit_public_state_intensity([train]); marks = fit_public_mark_model(state, [train])
        case = source_case(times=(1, 2, 6, 11, 16), key="evaluation-world")
        first, *rest = case.capture.executions
        split = replace(case, capture=replace(case.capture, executions=(replace(first, quantity=2),
                                        replace(first, quantity=5), *rest)))
        kwargs = {"periods_ns": (5*NS, 10*NS), "widths_ns": (1_000_000, 100_000_000)}
        a = scan_public_marked_recurrence(state, marks, case, **kwargs)
        b = scan_public_marked_recurrence(state, marks, split, **kwargs)
        self.assertEqual(a["period_results"], b["period_results"])
        self.assertEqual(a["marked_feature_sha256"], b["marked_feature_sha256"])
        self.assertNotEqual(a["full_public_capture_sha256"], b["full_public_capture_sha256"])
        self.assertEqual(b["analysis_execution_rows"], a["analysis_execution_rows"] + 1)
        self.assertEqual(a["analysis_execution_quantity"], b["analysis_execution_quantity"])

    def test_mixed_aggressor_cluster_cannot_enter_buy_or_sell(self):
        train = source_case(); state = fit_public_state_intensity([train]); model = fit_public_mark_model(state, [train])
        first, *rest = train.capture.executions
        mixed = replace(train, capture=replace(train.capture, executions=(first, replace(first, aggressor_side="SELL"), *rest)))
        _, marks = project_marked_case(mixed)
        self.assertEqual(marks[0].side, "MIXED")
        strata = dict(mark_strata(model, marks))
        self.assertIn(marks[0].time_ns, strata["ALL:ANY"])
        self.assertNotIn(marks[0].time_ns, strata["ALL:BUY"])
        self.assertNotIn(marks[0].time_ns, strata["ALL:SELL"])

    def test_mark_only_replay_changes_still_rejected(self):
        train = source_case(); state = fit_public_state_intensity([train]); marks = fit_public_mark_model(state, [train])
        replay = replace(train, source_world_key="new-label", capture=replace(train.capture,
                         executions=tuple(replace(t, quantity=t.quantity+1) for t in train.capture.executions)))
        with self.assertRaisesRegex(Abstain, "OVERLAP"):
            scan_public_marked_recurrence(state, marks, replay)

    def test_every_named_stratum_width_and_period_remains_in_report(self):
        train = source_case(); state = fit_public_state_intensity([train]); marks = fit_public_mark_model(state, [train])
        original = asdict(marks)
        case = source_case(times=(1, 2, 6, 11, 16), key="evaluation-world")
        result = scan_public_marked_recurrence(state, marks, case,
                                              periods_ns=(5*NS,10*NS), widths_ns=(1_000_000,100_000_000))
        self.assertEqual(len(result["period_results"]), 2)
        for period in result["period_results"]:
            self.assertEqual(len(period["stratum_results"]), 12)
            self.assertTrue(all(len(s["width_results"]) == 2 for s in period["stratum_results"]))
            self.assertLessEqual(period["working_recurrence_score"] - period["selected_result"]["selected_phase_working_score"], 1e-12)
        self.assertEqual(asdict(marks), original)
        self.assertFalse(result["calibrated_p_value_or_alarm_available"])
        self.assertEqual(result["analysis_duration_ns"], 20*NS)

    def test_model_roundtrip_unknown_fields_and_changed_state_rejected(self):
        train = source_case(); state = fit_public_state_intensity([train]); marks = fit_public_mark_model(state, [train])
        with tempfile.TemporaryDirectory() as d:
            path = Path(d)/"marks.json"; path.write_bytes(canonical(asdict(marks)))
            self.assertEqual(load_frozen_mark_model(path, expected_sha256=marks.parameter_sha256, state_model=state), marks)
            data = asdict(marks); data["actor_id"] = 1; raw = canonical(data); path.write_bytes(raw)
            with self.assertRaisesRegex(Abstain, "FIELDS"):
                load_frozen_mark_model(path, expected_sha256=sha256(raw).hexdigest(), state_model=state)
            path.write_bytes(canonical(asdict(marks)))
            changed = fit_public_state_intensity([source_case(times=(1, 2, 6), key="other")])
            with self.assertRaisesRegex(Abstain, "BINDING"):
                load_frozen_mark_model(path, expected_sha256=marks.parameter_sha256, state_model=changed)


if __name__ == "__main__":
    unittest.main()
