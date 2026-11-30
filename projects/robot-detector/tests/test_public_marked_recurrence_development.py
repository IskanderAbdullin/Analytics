import copy
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from tools import public_marked_recurrence_development as runner
from tools.public_abides_state_intensity import fit_public_state_intensity
from tools.public_intensity_rescaling import Abstain
from test_public_abides_state_intensity import source_case


class MarkedDevelopmentTests(unittest.TestCase):
    def test_registered_family_has_train_only_marks_and_no_new_sources(self):
        plan = runner.read_marked_plan()
        self.assertEqual(plan["family_size"], 12)
        self.assertEqual(plan["new_engine_executions"], 0)

    def test_report_retains_every_source_role_and_fits_only_training_case(self):
        train = source_case(key="case-01"); state = fit_public_state_intensity([train])
        cases = {k: source_case(key=k) for k in ("case-01", "case-02", "case-03", "case-04")}
        effects = [Abstain("TRAIN_EVALUATION_SOURCE_OR_REPLAY_OVERLAP"), {"mock": "fixed"}, {"mock": "twap"}]
        with tempfile.TemporaryDirectory() as d:
            with patch.object(runner, "read_registered_inputs", return_value=({}, cases)), \
                    patch.object(runner, "load_frozen_state_model", return_value=state), \
                    patch.object(runner, "scan_public_marked_recurrence", side_effect=effects) as scan:
                report = runner.run("unused", Path(d)/"result")
            self.assertEqual([r["status"] for r in report["all_outcomes"]],
                             ["MARKS_FITTED_TRAINING_NOT_EVALUATED", "ABSTAIN", "SCANNED", "SCANNED"])
            self.assertEqual(scan.call_count, 3)
            self.assertTrue(report["expected_replay_overlap_rejected"])
            self.assertTrue(report["all_registered_source_cases_retained"])
            self.assertTrue((Path(d)/"result/trained-mark-model.json").is_file())

    def test_changed_constraints_rejected_before_capture_scoring(self):
        plan = runner.read_marked_plan()
        for key, value in (("volume_filters", ["ALL"]), ("minimum_occupied_pulse_cycles", 3),
                           ("new_engine_executions", 1), ("fit_case", "case-04")):
            changed = copy.deepcopy(plan); changed[key] = value
            with tempfile.TemporaryDirectory() as d:
                path = Path(d)/"plan.json"; path.write_text(json.dumps(changed))
                with patch.object(runner, "PLAN", path):
                    with self.assertRaisesRegex(ValueError, "drift"):
                        runner.read_marked_plan()


if __name__ == "__main__":
    unittest.main()
