from dataclasses import replace
from enum import IntFlag
from hashlib import sha256
import json
from pathlib import Path
from types import SimpleNamespace, ModuleType
import tempfile
import unittest
from unittest.mock import patch

from tools import public_recurrence_source_study as runner
from tools.abides_capture_replay import canonical, write_once
from tools.public_abides_state_intensity import fit_public_state_intensity
from tools.public_marked_recurrence import fit_public_mark_model
from test_public_abides_state_intensity import source_case


def fake_outcome(case):
    return {**case, "status": "SCORED", "candidate_score": 3 if case["cohort"] in runner.POSITIVE_COHORTS else 1,
            "capture": {"full_public_tape_sha256": "a"*64}, "configuration_sha256": "b"*64,
            "public_score_sha256": "c"*64,
            "posthoc_source_accounting": {"controlled_execution_clusters_analysis_window": 1}}


class SourceStudyTests(unittest.TestCase):
    def test_exact_frozen_allocation_and_prospective_single_slice_addendum(self):
        plan, addendum = runner.read_source_plan()
        self.assertEqual([len(runner.registered_cases(p)) for p in ("calibration", "evaluation", "repeat")], [236,420,4])
        self.assertFalse(set(runner.CALIBRATION_SEEDS) & set(runner.EVALUATION_SEEDS))
        self.assertEqual(addendum["new_source_attempts_before_addendum"], 0)
        override = addendum["only_configuration_override"]
        self.assertEqual((override["slice_frequency"], override["execution_start_offset"],
                          override["execution_end_offset"], override["intended_total_slices"]),
                         ("45s", "00:01:00", "00:06:30", 1))

    def test_case_role_seed_and_cohort_cannot_be_changed(self):
        case = runner.registered_cases("calibration")[0]
        for changed in ({**case,"seed":3301}, {**case,"phase":"evaluation"}, {**case,"cohort":"twap_45s_buy_1200"}):
            with self.assertRaises(ValueError):
                runner.check_case(changed)

    def test_existing_incomplete_attempt_is_failed_without_subprocess_retry(self):
        case = runner.registered_cases("calibration")[0]
        with tempfile.TemporaryDirectory() as d:
            directory = Path(d)/"cases"/case["case_id"];directory.mkdir(parents=True)
            write_once(directory/"intent.json", {"case":case})
            with patch.object(runner.subprocess,"run") as execute:
                row = runner.run_case_subprocess(case,Path(d),"unused","f"*40)
            execute.assert_not_called()
            self.assertEqual(row["status"],"FAILED")
            self.assertEqual(row["error_type"],"PRIOR_ATTEMPT_INCOMPLETE_NO_RETRY")

    def test_partial_outcome_is_preserved_as_failed_without_retry(self):
        case=runner.registered_cases("calibration")[0]
        with tempfile.TemporaryDirectory() as d:
            directory=Path(d)/"cases"/case["case_id"];directory.mkdir(parents=True)
            (directory/"outcome.json").write_text('{"partial":')
            with patch.object(runner.subprocess,"run") as execute:
                row=runner.run_case_subprocess(case,Path(d),"unused","f"*40)
                repeated=runner.run_case_subprocess(case,Path(d),"unused","f"*40)
            execute.assert_not_called()
            self.assertEqual(row,repeated)
            self.assertEqual(row["status"],"FAILED")
            self.assertEqual((directory/"outcome.json").read_text(),'{"partial":')

    def test_calibration_is_written_and_hashed_before_evaluation_phase(self):
        plan, addendum = runner.read_source_plan(); phases=[]
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);output=root/"data/raw/study"
            def phase(name, *args, **kwargs):
                phases.append(name)
                if name=="evaluation":
                    raw=Path(kwargs["calibration_path"]).read_bytes()
                    self.assertEqual(sha256(raw).hexdigest(),kwargs["calibration_sha256"])
                    self.assertEqual(json.loads(raw)["threshold"],1)
                return [fake_outcome(c) for c in runner.registered_cases(name)]
            with patch.object(runner,"ROOT",root), patch.object(runner,"read_source_plan",return_value=(plan,addendum)), \
                    patch.object(runner,"git",side_effect=lambda *a: "" if a[0]=="status" else "f"*40), \
                    patch.object(runner,"verify_engine",return_value={"mock":True}), \
                    patch.object(runner,"load_models"), patch.object(runner,"build_source_config"), \
                    patch.object(runner,"run_phase",side_effect=phase):
                report=runner.run_study("unused",output)
                again=runner.run_study("unused",output)
            self.assertEqual(phases,["calibration","evaluation","repeat"])
            self.assertTrue(report["all_registered_attempts_retained"])
            self.assertTrue(report["useful_candidate_numerical_gate_passed"])
            self.assertEqual(again,report)
            self.assertFalse(report["scientific_release_achieved"])

    def test_real_capture_roundtrip_and_private_ids_only_after_public_checkpoint_with_fake_engine(self):
        plan,addendum=runner.read_source_plan(); plan=json.loads(json.dumps(plan))
        original=source_case(); plan["simulation"]["analysis_start_ns_since_midnight"]=original.start_ns
        plan["simulation"]["analysis_end_ns_since_midnight"]=original.end_ns
        state=fit_public_state_intensity([original]); marks=fit_public_mark_model(state,[original])
        case=next(c for c in runner.registered_cases("calibration") if c["cohort"]=="single_large_slice_hard_negative")
        with tempfile.TemporaryDirectory() as d:
            directory=Path(d); checkpoint=directory/"public-inference-before-oracle.json"
            class GuardTrade:
                def __init__(self,t):
                    self.time_ns=t.epoch_ns;self.price_cents=t.price_cents;self.quantity=t.quantity;self.side="SELL"
                @property
                def passive_agent_id(self):
                    if not checkpoint.exists(): raise AssertionError("Private ID before public inference")
                    return 999
                @property
                def aggressive_agent_id(self):
                    if not checkpoint.exists(): raise AssertionError("Private ID before public inference")
                    return 111
            class GuardAgent:
                agent_name="TWAP_EXECUTION_AGENT_TEST"
                @property
                def agent_id(self):
                    if not checkpoint.exists(): raise AssertionError("Private ID before public inference")
                    return 111
            books=original.capture.books
            l2=SimpleNamespace(times_ns=[b.epoch_ns for b in books],bids=[list(b.bids) for b in books],asks=[list(b.asks) for b in books])
            result=SimpleNamespace(markets={"ABM":SimpleNamespace(trades=[GuardTrade(t) for t in original.capture.executions],l2_series=l2)},agents=[GuardAgent()])
            module=ModuleType("abides_markets.simulation")
            class Profile(IntFlag): SUMMARY=1;TRADE_ATTRIBUTION=2;L2_SERIES=4
            module.ResultProfile=Profile;module.run_simulation=lambda *a,**k:result
            summary={"candidate_score":0,"selected_stratum":"ALL:ANY","selected_target_pulse":{"phase_ns":0,"width_ns":1000000}}
            write_once(directory/"intent.json",{"case":case,"code_commit":"f"*40,"source_plan_sha256":runner.PLAN_SHA256,
                       "execution_addendum_sha256":runner.ADDENDUM_SHA256,"started_utc":"mock-time"})
            with patch.dict("sys.modules",{"abides_markets.simulation":module}), \
                    patch.object(runner,"git",side_effect=lambda *a:"" if a[0]=="status" else "f"*40), \
                    patch.object(runner,"read_source_plan",return_value=(plan,addendum)), \
                    patch.object(runner,"verify_engine"),patch.object(runner,"load_models",return_value=(state,marks)), \
                    patch.object(runner,"build_source_config",return_value=SimpleNamespace(model_dump=lambda **k:{"fake":True})), \
                    patch.object(runner,"score_public_competing_recurrence",return_value=(summary,{"fake_scan":True})):
                row=runner.execute_worker("unused",directory,expected_commit="f"*40)
            self.assertEqual(row["status"],"SCORED")
            self.assertEqual(row["posthoc_source_accounting"]["controlled_execution_rows_analysis_window"],5)
            self.assertTrue((directory/"public-capture.json").exists())
            raw=(directory/"outcome.json").read_text()
            self.assertNotIn('"passive_agent_id"',raw)
            self.assertNotIn('"aggressive_agent_id"',raw)


if __name__=="__main__":
    unittest.main()
