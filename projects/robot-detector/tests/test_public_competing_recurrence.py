import copy
import unittest

from tools.public_competing_recurrence import STRATA, summarize_competing_periods
from tools.public_phase_concentration import PERIODS_NS, WIDTHS_NS
from tools.public_intensity_rescaling import Abstain


def mock_scan(values):
    periods = []
    for p in PERIODS_NS:
        strata = []
        for index, label in enumerate(STRATA):
            score = values.get((p//10**9, index), 0)
            strata.append({"stratum_index": index, "stratum": label,
                           "width_results": [{"width_ns": w, "working_recurrence_score": score,
                                              "selected_phase_working_score": score, "phase_ns": 7,
                                              "occupied_pulse_cycle_count": 4} for w in WIDTHS_NS]})
        periods.append({"period_ns": p, "stratum_results": strata})
    return {"status": "DESCRIPTIVE_MARKED_RECURRENCE_NOT_CALIBRATED_ALARM",
            "all_registered_mark_period_width_results_retained": True,
            "period_results": periods, "state_model_parameter_sha256": "a"*64,
            "mark_model_parameter_sha256": "b"*64, "full_public_capture_sha256": "c"*64,
            "marked_feature_sha256": "d"*64, "source_world_key": "mock-world",
            "analysis_duration_ns": 360*10**9, "analysis_execution_rows": 100,
            "analysis_unique_execution_ns": 90}


class CompetingScoreTests(unittest.TestCase):
    def test_fixed_background_dominance_blocks_target_alias(self):
        result = summarize_competing_periods(mock_scan({(20, 0): 3000, (45, 0): 200}))
        self.assertEqual(result["candidate_score"], 0)

    def test_competition_is_within_each_stratum_not_across_different_marks(self):
        result = summarize_competing_periods(mock_scan({(20, 0): 3000, (45, 0): 200,
                                                        (45, 4): 38, (15, 4): 25}))
        self.assertEqual(result["candidate_score"], 13)
        self.assertEqual(result["selected_stratum_index"], 4)
        self.assertEqual(len(result["all_stratum_contrasts"]), 12)
        self.assertTrue(all(len(s["period_score_vector"]) == 7 for s in result["all_stratum_contrasts"]))

    def test_stronger_coexisting_competing_rhythm_remains_a_disclosed_limit(self):
        result = summarize_competing_periods(mock_scan({(45, 4): 38, (20, 4): 40}))
        self.assertEqual(result["candidate_score"], 0)
        self.assertTrue(result["stronger_competing_rhythm_can_hide_target"])

    def test_all_selection_ties_have_predeclared_order(self):
        result = summarize_competing_periods(mock_scan({(45, 2): 12, (45, 4): 12}))
        self.assertEqual(result["selected_stratum_index"], 2)
        self.assertEqual(result["selected_target_pulse"]["width_ns"], WIDTHS_NS[0])

    def test_missing_period_stratum_width_and_nonfinite_values_rejected(self):
        base = mock_scan({})
        changed = copy.deepcopy(base); changed["period_results"].pop()
        missing = copy.deepcopy(base); missing["period_results"][0]["stratum_results"].pop()
        width = copy.deepcopy(base); width["period_results"][0]["stratum_results"][0]["width_results"].pop()
        invalid = mock_scan({(45, 0): float("nan")})
        for value in (changed, missing, width, invalid):
            with self.assertRaises(Abstain):
                summarize_competing_periods(value)


if __name__ == "__main__":
    unittest.main()
