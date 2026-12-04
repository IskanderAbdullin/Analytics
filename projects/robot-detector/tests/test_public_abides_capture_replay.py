"""Runner accounting tests; no engine is imported or executed."""
from contextlib import redirect_stdout
import copy
import io
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from tools import abides_capture_replay as runner
from test_public_abides_capture import capture


class ReplayRunnerTests(unittest.TestCase):
    def test_wrong_engine_revision_fails_before_module_import(self):
        with patch.object(runner.subprocess, "check_output", return_value="0" * 40):
            with self.assertRaisesRegex(ValueError, "Wrong ABIDES revision"):
                runner.verify_engine("unused-mock-engine")

    def test_previously_loaded_shadow_package_cannot_be_relabelled_as_pinned(self):
        with tempfile.TemporaryDirectory() as d:
            foreign = SimpleNamespace(__file__=str(Path(d) / "site-packages/abides_core/__init__.py"))
            with patch.dict(runner.sys.modules, {"abides_core": foreign}), \
                    patch.object(runner.subprocess, "check_output", side_effect=[runner.PINNED_REVISION, ""]):
                with self.assertRaisesRegex(ValueError, "already imported"):
                    runner.verify_engine(Path(d) / "engine")

    def test_plan_is_four_dependent_replays_of_existing_seed(self):
        p = runner.frozen_plan()
        self.assertEqual(len(p["planned_cases"]), 4)
        self.assertEqual({x["seed"] for x in p["planned_cases"]}, {3301})
        self.assertFalse(p["new_evaluation_seeds_allocated"])
        self.assertIn("NOT_HOLDOUT", p["classification"])

    def test_plan_drift_rejected_before_engine_execution(self):
        for key, value in (("max_engine_executions", 5), ("book_depth_per_side", 1),
                           ("profiles", ["SUMMARY"]), ("analysis_start", "09:32:00")):
            p = copy.deepcopy(runner.frozen_plan()); p[key] = value
            with tempfile.TemporaryDirectory() as d:
                plan = Path(d) / "drift.json"; plan.write_text(json.dumps(p))
                with patch.object(runner, "PLAN", plan):
                    with self.assertRaisesRegex(ValueError, "drift"):
                        runner.frozen_plan()

    def test_unregistered_seed_and_cohort_rejected_without_importing_engine(self):
        for seed, cohort in ((3302, "poisson_noise_null"), (3301, "momentum_noise_hard_negative")):
            with self.assertRaisesRegex(ValueError, "preregistered"):
                runner.build_config(seed, cohort)

    def execute_mock(self, destination, effects):
        with patch.object(runner, "verify_engine", return_value={"revision": runner.PINNED_REVISION}), \
                patch.object(runner, "execute_one", side_effect=effects) as engine, \
                redirect_stdout(io.StringIO()) as console:
            report = runner.run("unused-mock-engine", destination)
        return report, engine.call_count, console.getvalue()

    def test_all_cases_retained_and_repeat_bytes_compared(self):
        c = capture()
        with tempfile.TemporaryDirectory() as d:
            destination = Path(d) / "run"
            report, calls, _ = self.execute_mock(destination, [(c, "a" * 64, {})] * 4)
            self.assertEqual(calls, 4)
            self.assertEqual(report["attempted_engine_executions"], 4)
            self.assertEqual(report["new_independent_worlds"], 0)
            self.assertTrue(report["same_world_replay_public_bytes_identical"])
            self.assertEqual(len(list(destination.glob("case-*-intent.json"))), 4)
            self.assertEqual(len(list(destination.glob("case-*-result.json"))), 4)
            self.assertEqual(json.loads((destination / "aggregate-report.json").read_text()), report)
            # The toy tape has poor coverage over the real six-minute window.
            self.assertTrue(all(r["quality"]["status"] == "ABSTAIN"
                                for r in report["all_attempted_outcomes"]))

    def test_failure_is_not_retried_or_omitted_and_diagnostic_stays_local(self):
        c = capture(); marker = "PRIVATE_ENGINE_DIAGNOSTIC_991"
        effects = [(c, "a" * 64, {}), RuntimeError(marker), (c, "b" * 64, {}), (c, "c" * 64, {})]
        with tempfile.TemporaryDirectory() as d:
            destination = Path(d) / "run"
            report, calls, console = self.execute_mock(destination, effects)
            self.assertEqual(calls, 4)
            self.assertEqual([r["status"] for r in report["all_attempted_outcomes"]],
                             ["CAPTURED", "FAILED", "CAPTURED", "CAPTURED"])
            self.assertFalse(report["same_world_replay_public_bytes_identical"])
            self.assertNotIn(marker, json.dumps(report))
            self.assertNotIn(marker, console)
            self.assertIn(marker, (destination / "case-02-local-error.txt").read_text())

    def test_no_overwrite_can_start_an_unrecorded_repeat(self):
        with tempfile.TemporaryDirectory() as d:
            with patch.object(runner, "verify_engine", return_value={}), \
                    patch.object(runner, "execute_one") as engine:
                with self.assertRaises(FileExistsError):
                    runner.run("unused-mock-engine", Path(d))
                engine.assert_not_called()

    def test_equal_public_bytes_with_different_config_are_not_reproducibility_pass(self):
        c = capture()
        with tempfile.TemporaryDirectory() as d:
            report, _, _ = self.execute_mock(Path(d) / "run",
                [(c, "a" * 64, {}), (c, "b" * 64, {}), (c, "c" * 64, {}), (c, "d" * 64, {})])
            self.assertFalse(report["same_world_replay_public_bytes_identical"])


if __name__ == "__main__":
    unittest.main()
