"""Equality across depth-only metadata, not proof of independent source worlds."""
from dataclasses import replace
import json
import unittest

from test_public_abides_capture_allocation import fixture, fixtures, case, fit, evaluate
from tools.public_abides_capture import capture_from_payload
from tools.public_intensity_rescaling import Abstain


class CaptureRowsAllocationTests(unittest.TestCase):
    def test_metadata_only_change_preserves_row_digest_not_artifact(self):
        c = fixture()
        for depth in (1, 6, 100):
            with self.subTest(depth=depth):
                other = capture_from_payload(replace(c, requested_depth=depth).payload())
                self.assertEqual(c.executions, other.executions)
                self.assertEqual(c.books, other.books)
                self.assertNotEqual(c.content_sha256, other.content_sha256)
                self.assertEqual(c.public_rows_sha256, other.public_rows_sha256)
                self.assertEqual(case(other, "depth", 34202, 34206).public_rows_sha256,
                                 c.public_rows_sha256)
        self.assertEqual(c.content_sha256, "72a2866d385922aa2ce15dbbafc527578786e38232913ba7aa1f1b04b4b45b69")

    def test_metadata_only_split_training_abstains(self):
        c = fixture()
        with self.assertRaisesRegex(Abstain, "ROWS_IN_TRAINING"):
            fit((case(c, "a", 34202, 34206),
                 case(replace(c, requested_depth=6), "b", 34212, 34216)))

    def test_metadata_only_split_heldout_abstains(self):
        c = fixture()
        _, b, _ = fixtures()
        m = fit((case(c, "a", 34202, 34206), case(b, "b", 34212, 34216)))
        with self.assertRaisesRegex(Abstain, "ROWS_OVERLAP"):
            evaluate(m, case(replace(c, requested_depth=7), "e", 34222, 34226))

    def test_distinct_observed_rows_still_score_without_independence_claim(self):
        a, b, e = fixtures()
        aa, bb, ee = case(a, "a", 34202, 34206), case(b, "b", 34212, 34216), case(e, "e", 34222, 34226)
        self.assertEqual(len({x.public_rows_sha256 for x in (a,b,e)}), 3)
        model=fit((aa,bb))
        result=evaluate(model,ee)
        self.assertAlmostEqual(result["m1_minus_m0_LL"], -.1926784432060451)
        self.assertFalse(result["independent_original_source_worlds_verified"])
        out=json.dumps([aa.public_execution_quote_screen.safe_aggregate, aa.full_window_exposure.safe_aggregate, result])
        for digest in (a.public_rows_sha256,b.public_rows_sha256,e.public_rows_sha256):
            self.assertNotIn(digest,out)
        self.assertNotIn("public_rows_sha256",out)

    def test_invalid_or_one_sided_provenance_rejected(self):
        a, b, e = fixtures()
        aa, bb, ee = case(a, "a", 34202, 34206), case(b, "b", 34212, 34216), case(e, "e", 34222, 34226)
        for invalid in (None,"", "0"*63, "G"*64, True, []):
            with self.subTest(invalid=invalid), self.assertRaisesRegex(Abstain,"FULL_PUBLIC_CAPTURE"):
                fit((replace(aa,public_rows_sha256=invalid),bb))
        m=fit((aa,bb))
        with self.assertRaisesRegex(Abstain,"FULL_PUBLIC_CAPTURE"):
            evaluate(m,replace(ee,public_rows_sha256=None))
        with self.assertRaisesRegex(Abstain,"FULL_PUBLIC_CAPTURE"):
            fit((replace(aa,full_public_capture_sha256=None),bb))
        for invalid in ((), (a.public_rows_sha256,), (a.public_rows_sha256,)*2, (a.public_rows_sha256,"invalid")):
            with self.assertRaisesRegex(Abstain,"FULL_PUBLIC_CAPTURE"):
                evaluate(replace(m,train_public_rows_sha256s=invalid),ee)

    def test_row_digest_retains_all_ordered_rows_and_depth_levels(self):
        c=fixture()
        new_trade=replace(c.executions[-1], quantity=2)
        changed=replace(c,executions=(*c.executions[:-1],new_trade))
        self.assertNotEqual(c.public_rows_sha256,changed.public_rows_sha256)
        extra_level=replace(c.books[-1], bids=((100,5),(99,2)))
        changed=replace(c,books=(*c.books[:-1],extra_level))
        self.assertNotEqual(c.public_rows_sha256,changed.public_rows_sha256)

if __name__ == "__main__":
    unittest.main()
