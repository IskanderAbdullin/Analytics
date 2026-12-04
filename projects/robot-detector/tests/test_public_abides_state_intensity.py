from dataclasses import asdict, replace
import math
from types import SimpleNamespace
import unittest

from tools.public_abides_capture import capture_from_engine, midnight_ns, NS
from tools.public_abides_state_intensity import (
    PublicStateCase, STATES, project_state_case, fit_public_state_intensity,
    evaluate_public_state_intensity,
)
from tools.public_intensity_rescaling import Abstain

START = 34260 * NS
END = START + 20 * NS
ORIGIN = midnight_ns("20210205")


def source_case(*, times=(1, 6, 11, 16, 17), key="training-world", middle="ASK_ONLY"):
    qt = [-1, 4, 9, 14]
    bids = [[(99, 10)], [(99, 10)], [(99, 10)], [(99, 10)]]
    asks = [[(101, 10)], [(101, 10)], [(103, 10)], [(101, 10)]]
    if middle in ("ASK_ONLY", "EMPTY"): bids[1] = []
    if middle in ("BID_ONLY", "EMPTY"): asks[1] = []
    book = SimpleNamespace(times_ns=[ORIGIN + START + t * NS for t in qt], bids=bids, asks=asks)
    trades = [SimpleNamespace(time_ns=ORIGIN + START + t * NS, price_cents=101,
                              quantity=7, side="SELL") for t in times]
    capture = capture_from_engine(trades, book, simulation_date="20210205")
    return PublicStateCase(capture, key, key, START, END)


class StateIntensityTests(unittest.TestCase):
    def test_hand_calculated_training_rates_include_known_one_sided_time(self):
        model = fit_public_state_intensity([source_case()])
        self.assertEqual(model.train_state_cluster_counts, (3, 1, 0, 1, 0))
        self.assertEqual(model.train_state_durations_ns, (10 * NS, 5 * NS, 0, 5 * NS, 0))
        self.assertEqual((model.median_spread_numerator, model.median_spread_denominator), (1, 100))
        self.assertEqual(model.m0_rate_per_second, .25)
        self.assertAlmostEqual(model.state_rates_per_second[0], .275)
        self.assertAlmostEqual(model.state_rates_per_second[1], 3.5 / 15)
        self.assertEqual(model.state_rates_per_second[2], .25)

    def test_full_time_likelihood_matches_hand_calculation(self):
        model = fit_public_state_intensity([source_case()])
        score = evaluate_public_state_intensity(model, source_case(times=(1, 2, 6, 11), key="evaluation-world"))
        expected_integral = .275 * 10 + (3.5 / 15) * 10
        self.assertAlmostEqual(score["m0_full_window_LL"], 4 * math.log(.25) - 5)
        self.assertAlmostEqual(score["m1_full_window_integral"], expected_integral)
        self.assertAlmostEqual(score["m1_full_window_LL"], 2 * math.log(.275) + 2 * math.log(3.5 / 15) - expected_integral)
        self.assertEqual(sum(x["evaluation_duration_ns"] for x in score["per_state"]), 20 * NS)
        self.assertEqual(score["per_state"][3]["evaluation_cluster_count"], 1)

    def test_empty_and_one_sided_observed_states_are_not_missing_quotes(self):
        for state in ("BID_ONLY", "ASK_ONLY", "EMPTY"):
            case = source_case(middle=state)
            projected = project_state_case(case)
            self.assertEqual(sum(s.end_ns - s.start_ns for s in projected.segments), 20 * NS)
            self.assertEqual(sum(s.end_ns - s.start_ns for s in projected.segments if s.state == state), 5 * NS)
            model = fit_public_state_intensity([case])
            self.assertEqual(model.train_state_cluster_counts[STATES.index(state)], 1)

    def test_stale_empty_state_still_abstains(self):
        case = source_case(middle="EMPTY")
        # The first available empty state is already too old by interval end.
        book = replace(case.capture.books[1], epoch_ns=ORIGIN + START - NS)
        case = replace(case, capture=replace(case.capture, books=(book,)))
        with self.assertRaisesRegex(Abstain, "STALE"):
            project_state_case(case)

    def test_future_quote_cannot_fill_initial_gap(self):
        case = source_case()
        case = replace(case, capture=replace(case.capture, books=case.capture.books[1:]))
        with self.assertRaisesRegex(Abstain, "NO_PRIOR"):
            project_state_case(case)

    def test_crossed_observation_abstains_without_older_quote_borrowing(self):
        case = source_case(); books = list(case.capture.books)
        books[1] = replace(books[1], bids=((102, 4),))
        case = replace(case, capture=replace(case.capture, books=tuple(books)))
        with self.assertRaisesRegex(Abstain, "CROSSED"):
            project_state_case(case)

    def test_unseen_training_state_uses_fixed_global_training_rate(self):
        model = fit_public_state_intensity([source_case(middle="TWO_SIDED")])
        score = evaluate_public_state_intensity(model, source_case(times=(1, 6, 7), middle="EMPTY", key="evaluation-world"))
        empty = score["per_state"][4]
        self.assertTrue(empty["unobserved_in_training"])
        self.assertEqual(empty["fixed_rate_per_second"], model.m0_rate_per_second)
        self.assertEqual(empty["evaluation_cluster_count"], 2)

    def test_evaluation_never_refits_parameters_or_training_median(self):
        model = fit_public_state_intensity([source_case()]); before = asdict(model)
        case = source_case(times=(1, 2, 3), key="evaluation-world")
        books = tuple(replace(b, asks=((500, 2),)) for b in case.capture.books)
        evaluate_public_state_intensity(model, replace(case, capture=replace(case.capture, books=books)))
        self.assertEqual(before, asdict(model))

    def test_identical_capture_under_new_label_is_rejected(self):
        train = source_case(); model = fit_public_state_intensity([train])
        replay = replace(train, source_world_key="other-key", source_label="other-label")
        with self.assertRaisesRegex(Abstain, "OVERLAP"):
            evaluate_public_state_intensity(model, replay)
        with self.assertRaisesRegex(Abstain, "DUPLICATE"):
            fit_public_state_intensity([train, replay])

    def test_same_world_key_is_rejected_even_when_public_capture_changes(self):
        model = fit_public_state_intensity([source_case()])
        with self.assertRaisesRegex(Abstain, "OVERLAP"):
            evaluate_public_state_intensity(model, source_case(times=(1, 2, 6, 11)))

    def test_feature_replay_is_rejected_even_if_marks_change_full_digest(self):
        train = source_case(); model = fit_public_state_intensity([train])
        trades = tuple(replace(t, quantity=t.quantity + 1) for t in train.capture.executions)
        replay = replace(train, source_world_key="other-key", source_label="other-label",
                         capture=replace(train.capture, executions=trades))
        self.assertNotEqual(replay.capture.content_sha256, train.capture.content_sha256)
        with self.assertRaisesRegex(Abstain, "OVERLAP"):
            evaluate_public_state_intensity(model, replay)

    def test_split_fills_preserve_cluster_likelihood_and_report_original_counts(self):
        model = fit_public_state_intensity([source_case()])
        case = source_case(times=(1, 2, 6, 11), key="evaluation-world")
        base = evaluate_public_state_intensity(model, case)
        trades = case.capture.executions
        split = (trades[0], replace(trades[0], quantity=1), *trades[1:])
        second = evaluate_public_state_intensity(model, replace(case, capture=replace(case.capture, executions=split)))
        self.assertEqual(base["m1_full_window_LL"], second["m1_full_window_LL"])
        self.assertEqual(second["analysis_execution_rows"], base["analysis_execution_rows"] + 1)
        self.assertEqual(second["analysis_execution_quantity"], base["analysis_execution_quantity"] + 1)

    def test_one_ns_apart_is_not_merged_into_same_cluster(self):
        case = source_case(times=(1, 6), key="nanosecond-world")
        t = case.capture.executions[0]
        case = replace(case, capture=replace(case.capture, executions=(t, replace(t, epoch_ns=t.epoch_ns + 1), case.capture.executions[1])))
        projected = project_state_case(case)
        self.assertEqual(len(projected.execution_times_ns), 3)
        self.assertEqual(projected.execution_times_ns[1] - projected.execution_times_ns[0], 1)

    def test_model_parameter_corruption_fails_closed(self):
        model = fit_public_state_intensity([source_case()])
        for bad in (replace(model, m0_rate_per_second=float("nan")),
                    replace(model, state_rates_per_second=(1, 2, 3, 4, 5)),
                    replace(model, shrinkage_seconds=1),
                    replace(model, median_spread_denominator=0)):
            with self.assertRaises(Abstain):
                evaluate_public_state_intensity(bad, source_case(times=(1, 2, 6), key="evaluation-world"))

    def test_zero_execution_evaluation_keeps_negative_compensator(self):
        model = fit_public_state_intensity([source_case()])
        result = evaluate_public_state_intensity(model, source_case(times=(), key="empty-evaluation"))
        self.assertEqual(result["m0_full_window_LL"], -result["m0_full_window_integral"])
        self.assertEqual(result["m1_full_window_LL"], -result["m1_full_window_integral"])
        with self.assertRaisesRegex(Abstain, "NO_TRAINING_EXECUTION"):
            fit_public_state_intensity([source_case(times=())])

    def test_no_raw_book_or_owner_claim_in_score(self):
        model = fit_public_state_intensity([source_case()])
        score = evaluate_public_state_intensity(model, source_case(times=(1, 2, 6), key="evaluation-world"))
        self.assertFalse(score["physical_owner_identity_known"])
        self.assertFalse(score["real_market_fdr_known"])
        self.assertFalse(score["raw_rows_or_private_ids_in_report"])
        self.assertFalse(score["independent_source_worlds_verified"])


if __name__ == "__main__":
    unittest.main()
