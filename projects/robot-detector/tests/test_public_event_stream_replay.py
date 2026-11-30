from enum import IntFlag
from hashlib import sha256
import json
from pathlib import Path
from types import ModuleType, SimpleNamespace
import tempfile
import unittest
from unittest.mock import patch

from tools import public_event_stream_replay as replay
from tools.abides_capture_replay import write_once
from tools.public_event_stream_coverage import audit_runtime_public_stream
from test_public_event_stream_coverage import runtime


def fake_prior(path, capture, config):
    rows = []
    for case in replay.registered_cases("calibration"):
        rows.append({**case,"status":"SCORED","configuration_sha256":replay.digest(config),
                     "source_world_key":"f"*64,"capture":{"full_public_tape_sha256":capture.content_sha256}})
    data={"schema_version":"robot-detector-public-competing-recurrence-study-result-v1",
          "code_commit":replay.ORIGINAL_CODE,"all_registered_attempts_retained":True,
          "calibration_outcomes":rows,"evaluation_outcomes":[{}]*420,"dependent_repeat_outcomes":[{}]*4,
          "finished_utc":"2026-11-30T17:00:00+00:00"}
    write_once(path,data)
    return data


class PublicStreamReplayTests(unittest.TestCase):
    def test_original_study_must_be_complete_before_any_replay(self):
        capture,*_=runtime()
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/"prior.json"; data=fake_prior(path,capture,{})
            self.assertEqual(len(replay.verify_prior_study(path)[2]),4)
            data["evaluation_outcomes"].pop();path.write_text(json.dumps(data))
            with self.assertRaisesRegex(ValueError,"Completed original study"):
                replay.verify_prior_study(path)

    def test_worker_public_capture_and_source_audit_without_private_actor_access(self):
        capture, lowresult, exchange, snapshots, histories, auditkw=runtime()
        date="20210205"; origin=replay.midnight_ns(date)
        auditkw.update(session_start_ns=origin+34200*replay.NS,session_end_ns=origin+34680*replay.NS)
        exchange.kernel.start_time=auditkw["session_start_ns"];exchange.kernel.stop_time=auditkw["session_end_ns"]
        exchange.kernel.current_time=auditkw["session_end_ns"]+1;exchange.kernel.messages=[]
        audit=audit_runtime_public_stream(lowresult,exchange,snapshots,histories,**auditkw)
        original_plan,addendum=replay.read_source_plan()
        plan=json.loads(json.dumps(original_plan))
        plan["simulation"]["analysis_start_ns_since_midnight"]=34260*replay.NS
        plan["simulation"]["analysis_end_ns_since_midnight"]=34280*replay.NS
        public_trades=[SimpleNamespace(time_ns=t.epoch_ns,price_cents=t.price_cents,quantity=t.quantity,
                                      side="SELL" if t.aggressor_side=="BUY" else "BUY") for t in capture.executions]
        l2=SimpleNamespace(times_ns=[q.epoch_ns for q in capture.books],bids=[q.bids for q in capture.books],asks=[q.asks for q in capture.books])
        result=SimpleNamespace(markets={"ABM":SimpleNamespace(trades=public_trades,l2_series=l2)},
                               extensions={replay.PublicStreamAuditExtractor.key:audit})
        module=ModuleType("abides_markets.simulation")
        class Profile(IntFlag):SUMMARY=1;TRADE_ATTRIBUTION=2;L2_SERIES=4
        module.ResultProfile=Profile
        def run(config,**kwargs):
            self.assertEqual(len(kwargs["extractors"]),1)
            return result
        module.run_simulation=run
        with tempfile.TemporaryDirectory() as d:
            directory=Path(d);path=directory/"prior.json";fake_prior(path,capture,{"config":True})
            write_once(directory/"intent.json",{"code_commit":"f"*40,"coverage_protocol_sha256":replay.PLAN_SHA256,
                "original_report_path":str(path),"original_report_sha256":sha256(path.read_bytes()).hexdigest(),
                "case_index":0,"started_utc":"2026-11-30T17:01:00+00:00"})
            with patch.object(replay,"git",side_effect=lambda *a:"" if a[0]=="status" else "f"*40), \
                 patch.object(replay,"verify_engine"),patch.object(replay,"read_source_plan",return_value=(plan,addendum)), \
                 patch.object(replay,"build_source_config",return_value=SimpleNamespace(model_dump=lambda **k:{"config":True})), \
                 patch.dict("sys.modules",{"abides_markets.simulation":module}):
                row=replay.execute_worker("unused",directory,"f"*40)
            self.assertTrue(row["original_capture_identical"])
            self.assertEqual(row["additional_independent_trials"],0)
            self.assertFalse(row["private_actor_identifiers_accessed"])
            self.assertTrue((directory/"public-stream-audit.json").is_file())

    def test_existing_incomplete_intents_never_launch_engine_again(self):
        capture,*_=runtime()
        with tempfile.TemporaryDirectory() as d:
            root=Path(d); prior=root/"prior.json";fake_prior(prior,capture,{})
            original_sha=sha256(prior.read_bytes()).hexdigest();output=root/"data/raw/replay";output.mkdir(parents=True)
            write_once(output/"study-intent.json",{"code_commit":"f"*40,"coverage_protocol_sha256":replay.PLAN_SHA256,
                       "original_report_sha256":original_sha,"engine":{}})
            for case in replay.registered_cases("calibration")[:4]:
                directory=output/case["case_id"];directory.mkdir();write_once(directory/"intent.json",{})
            with patch.object(replay,"ROOT",root),patch.object(replay,"git",side_effect=lambda *a:"" if a[0]=="status" else "f"*40), \
                 patch.object(replay,"verify_engine",return_value={}),patch.object(replay.subprocess,"run") as engine:
                report=replay.run_replays("unused",prior,output)
            engine.assert_not_called()
            self.assertEqual([r["status"] for r in report["outcomes"]],["FAILED"]*4)
            self.assertTrue(report["all_four_attempts_retained"])
            self.assertFalse(report["all_captures_identical_and_source_audited"])


if __name__ == "__main__":unittest.main()
