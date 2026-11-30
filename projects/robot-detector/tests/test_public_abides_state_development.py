"""Source-free orchestration tests; no actual study likelihood is computed."""
import copy
from hashlib import sha256
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from tools import public_abides_state_development as runner
from tools.public_intensity_rescaling import Abstain
from test_public_abides_state_intensity import source_case


class StateDevelopmentTests(unittest.TestCase):
    def plan(self):
        return json.loads(runner.PLAN.read_text())

    def cases(self):
        train = source_case()
        return {"case-01": train, "case-02": train,
                "case-03": source_case(times=(1, 2, 6, 11), key="other-world"),
                "case-04": source_case(times=(1, 2, 3, 6, 11), key="third-world")}

    def test_all_outcomes_and_expected_replay_are_retained(self):
        with tempfile.TemporaryDirectory() as d:
            with patch.object(runner, "read_registered_inputs", return_value=(self.plan(), self.cases())):
                report = runner.run("unused-mock", Path(d) / "result")
            self.assertEqual([r["status"] for r in report["all_outcomes"]],
                             ["FITTED_TRAINING_ONLY", "ABSTAIN", "SCORED", "SCORED"])
            self.assertTrue(report["expected_replay_overlap_rejected"])
            self.assertTrue(report["all_source_cases_retained"])
            self.assertEqual(report["new_engine_executions"], 0)
            self.assertFalse(report["independent_validation_or_algorithm_alarm_claimed"])
            self.assertTrue((Path(d) / "result/trained-model.json").is_file())
            self.assertEqual(sha256((Path(d) / "result/trained-model.json").read_bytes()).hexdigest(),
                             report["model_parameter_sha256"])

    def test_training_abstention_does_not_discard_contrast_cases(self):
        with tempfile.TemporaryDirectory() as d:
            with patch.object(runner, "read_registered_inputs", return_value=(self.plan(), self.cases())), \
                    patch.object(runner, "fit_public_state_intensity", side_effect=Abstain("UNUSABLE_TRAINING")):
                report = runner.run("unused-mock", Path(d) / "result")
            self.assertEqual(len(report["all_outcomes"]), 4)
            self.assertEqual(report["all_outcomes"][0]["reason"], "UNUSABLE_TRAINING")
            self.assertTrue(all(r["status"] == "NOT_SCORED_TRAINING_ABSTAINED" for r in report["all_outcomes"][1:]))

    def test_changed_window_or_shrinkage_rejected_before_capture_read(self):
        for key, value in (("shrinkage_seconds", 1), ("analysis_start_ns_since_simulated_utc_midnight", 34261_000_000_000)):
            plan = copy.deepcopy(self.plan()); plan[key] = value
            with tempfile.TemporaryDirectory() as d:
                path = Path(d) / "plan.json"; path.write_text(json.dumps(plan))
                with patch.object(runner, "PLAN", path):
                    with self.assertRaisesRegex(ValueError, "plan drift"):
                        runner.read_registered_inputs("unused-capture-root")

    def test_existing_result_directory_cannot_be_overwritten(self):
        with tempfile.TemporaryDirectory() as d:
            with patch.object(runner, "read_registered_inputs", return_value=(self.plan(), self.cases())), \
                    patch.object(runner, "fit_public_state_intensity") as fit:
                with self.assertRaises(FileExistsError):
                    runner.run("unused-mock", Path(d))
                fit.assert_not_called()


if __name__ == "__main__":
    unittest.main()
