from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from tools import public_source_study_validation as validation


class SourceStudyValidationTests(unittest.TestCase):
    def test_published_bundle_reconstructs_frozen_negative_source_result(self):
        root = Path(__file__).resolve().parents[1] / "fixtures/public_recurrence_source_study_20261130"
        report = validation.reconstruct_source_report(root)
        self.assertEqual(validation.digest(report), "66386bbbb2acc9f686c33126249e4bb26b1a1fe2530f32bc83055b1856739643")
        self.assertFalse(report["useful_candidate_numerical_gate_passed"])
        self.assertFalse(report["scientific_release_achieved"])

    def test_chronology_requires_explicit_timezones_and_orders_calibration_first(self):
        validation.check_chronology("2026-11-30T17:00:00+00:00","2026-11-30T20:01:00+03:00")
        for values in (("2026-11-30T17:00:00","2026-11-30T17:01:00+00:00"),
                       ("2026-11-30T17:01:00+00:00","2026-11-30T17:00:00+00:00")):
            with self.assertRaises(ValueError):validation.check_chronology(*values)

    def test_public_export_rejects_raw_tapes_and_nested_private_identifiers(self):
        validation.assert_public_aggregate({"private_actor_identifiers_exported":False,"capture_sha256":"a"*64})
        for field in ("executions","books","agent_id","passive_agent_id","order_id","access_token"):
            with self.assertRaises(ValueError):validation.assert_public_aggregate({"rows":[{"nested":{field:[]}}]})

    def test_shards_round_trip_all_cases_and_detect_changed_bytes(self):
        fields={"calibration_outcomes":236,"evaluation_outcomes":420,"dependent_repeat_outcomes":4}
        report={k:[{"case_id":f"{k}-{i}"} for i in range(n)] for k,n in fields.items()}
        proof={"original_report_sha256":validation.digest(report)}
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)/"bundle"
            with patch.object(validation,"validate_complete_study",return_value=(report,proof,[],[])):
                index=validation.export_bundle("unused",root)
            self.assertEqual(validation.verify_bundle(root),index)
            self.assertEqual(validation.reconstruct_source_report(root),report)
            (root/"calibration_outcomes-01.json").write_text('[]\n')
            with self.assertRaisesRegex(ValueError,"readback"):
                validation.verify_bundle(root)


if __name__=="__main__":unittest.main()
