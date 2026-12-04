"""Orchestration controls use mocks, not the saved actual-source phase scores."""
import copy
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from tools import public_phase_development as runner
from tools.public_abides_state_intensity import fit_public_state_intensity
from tools.public_intensity_rescaling import Abstain
from test_public_abides_state_intensity import source_case


class PhaseDevelopmentTests(unittest.TestCase):
    def test_registered_family_matches_existing_period_family_and_fixed_widths(self):
        plan = runner.read_phase_plan()
        self.assertEqual(plan["periods_seconds"], [5, 10, 15, 20, 30, 45, 60])
        self.assertEqual(plan["pulse_widths_milliseconds"], [1, 10, 100, 250, 500])
        self.assertEqual(plan["new_engine_executions"], 0)

    def test_all_roles_and_overlap_abstention_are_retained(self):
        model = fit_public_state_intensity([source_case()])
        cases = {k: source_case(key=k) for k in ("case-01", "case-02", "case-03", "case-04")}
        effects = [Abstain("TRAIN_EVALUATION_SOURCE_OR_REPLAY_OVERLAP"), {"mock": "fixed"}, {"mock": "twap"}]
        with tempfile.TemporaryDirectory() as d:
            with patch.object(runner, "read_registered_inputs", return_value=({}, cases)), \
                    patch.object(runner, "load_frozen_state_model", return_value=model), \
                    patch.object(runner, "scan_public_phase_concentration", side_effect=effects) as scan:
                report = runner.run("unused-mock", Path(d) / "result")
            self.assertEqual([r["status"] for r in report["all_outcomes"]],
                             ["TRAINING_SOURCE_NOT_EVALUATED", "ABSTAIN", "SCANNED", "SCANNED"])
            self.assertEqual(scan.call_count, 3)
            for call in scan.call_args_list:
                self.assertEqual(call.kwargs, {"periods_ns": runner.PERIODS_NS, "widths_ns": runner.WIDTHS_NS})
            self.assertTrue(report["expected_replay_overlap_rejected"])
            self.assertTrue(report["all_registered_source_cases_retained"])
            self.assertFalse(report["score_is_calibrated_probability_or_alarm"])

    def test_changed_search_family_rejected_before_source_analysis(self):
        plan = runner.read_phase_plan()
        for key, value in (("periods_seconds", [45]), ("pulse_widths_milliseconds", [1]), ("new_engine_executions", 1)):
            changed = copy.deepcopy(plan); changed[key] = value
            with tempfile.TemporaryDirectory() as d:
                path = Path(d) / "plan.json"; path.write_text(json.dumps(changed))
                with patch.object(runner, "PLAN", path):
                    with self.assertRaisesRegex(ValueError, "drift"):
                        runner.read_phase_plan()


if __name__ == "__main__":
    unittest.main()
