"""Source-free checks for binding original full capture, not source authentication."""
from dataclasses import replace
import json
import unittest

from tools.public_abides_capture import (
    CaptureError, PublicCapture, PublicExecution, PublicBook, midnight_ns, NS,
    capture_from_payload,
)
from tools.public_abides_capture_quality import as_intensity_case, audit_capture_window
from tools.public_abides_m0_m1v4_ll import (
    fit_abides_public_m0_m1v4_train_only as fit,
    evaluate_abides_public_fixed_m0_m1v4 as evaluate,
)
from tools.public_intensity_rescaling import Abstain


def fixture():
    origin = midnight_ns("20210205")
    def tick(sec):
        return origin + int(sec * NS)
    def trade(sec):
        return PublicExecution(tick(sec), 101, 1, "BUY")
    def book(sec, ask=102):
        return PublicBook(tick(sec), ((100, 5),), ((ask, 5),))
    return PublicCapture(
        "20210205", 5,
        tuple(map(trade, (34202.5, 34203.5, 34204.25, 34212.5, 34214.25, 34222.5))),
        (book(34200), book(34203, 104), book(34210, 104), book(34213),
         book(34220), book(34222.5, 104), book(34223)),
    )


def case(capture, label, start, end):
    return as_intensity_case(capture, source_run_label=label,
                             start_ns=start * NS, end_ns=end * NS)


def fixtures():
    # Three separately constructed capture payloads, not independent real worlds.
    c = fixture()
    return (
        replace(c, executions=c.executions[:3], books=c.books[:2]),
        replace(c, executions=c.executions[3:5], books=c.books[2:4]),
        replace(c, executions=c.executions[5:], books=c.books[4:]),
    )


class FullCaptureAllocationTests(unittest.TestCase):
    def test_split_capture_alias_train_abstains(self):
        c = fixture()
        for start, end in ((34202, 34206), (34212, 34216)):
            self.assertTrue(audit_capture_window(c, start_ns=start*NS, end_ns=end*NS)
                            ["full_time_coverage_qualified"])
        with self.assertRaisesRegex(Abstain, "FULL_PUBLIC_CAPTURE"):
            fit((case(c, "a", 34202, 34206), case(c, "b", 34212, 34216)))

    def test_split_capture_alias_heldout_abstains(self):
        c = fixture()
        _, b, _ = fixtures()
        model = fit((case(c, "a", 34202, 34206), case(b, "b", 34212, 34216)))
        with self.assertRaisesRegex(Abstain, "FULL_PUBLIC_CAPTURE"):
            evaluate(model, case(c, "e", 34222, 34226))

    def test_distinct_captures_keep_frozen_toy_rates_and_no_export(self):
        a, b, e = fixtures()
        aa, bb = case(a, "a", 34202, 34206), case(b, "b", 34212, 34216)
        ee = case(e, "e", 34222, 34226)
        self.assertEqual(aa.full_public_capture_sha256, a.content_sha256)
        model = fit((aa, bb))
        self.assertEqual(set(model.train_full_public_capture_sha256s),
                         {a.content_sha256, b.content_sha256})
        result = evaluate(model, ee)
        self.assertEqual((model.m0_rate_per_second, model.m1_low_rate_per_second,
                          model.m1_high_rate_per_second), (.625, .75, .5))
        self.assertAlmostEqual(result["m1_minus_m0_LL"], -.1926784432060451)
        self.assertFalse(result["independent_original_source_worlds_verified"])
        for aggregate in (aa.public_execution_quote_screen.safe_aggregate,
                          aa.full_window_exposure.safe_aggregate, result):
            out = json.dumps(aggregate)
            for digest in (a.content_sha256, b.content_sha256, e.content_sha256):
                self.assertNotIn(digest, out)
            self.assertNotIn("full_public_capture_sha256", out)

    def test_invalid_or_mixed_capture_provenance_abstains(self):
        a, b, e = fixtures()
        aa, bb = case(a, "a", 34202, 34206), case(b, "b", 34212, 34216)
        ee = case(e, "e", 34222, 34226)
        for invalid in ("", "0"*63, "G"*64, True, []):
            with self.subTest(invalid=invalid), self.assertRaisesRegex(Abstain, "FULL_PUBLIC_CAPTURE"):
                fit((replace(aa, full_public_capture_sha256=invalid), bb))
        with self.assertRaisesRegex(Abstain, "FULL_PUBLIC_CAPTURE"):
            fit((aa, replace(bb, full_public_capture_sha256=None)))
        bound = fit((aa, bb))
        with self.assertRaisesRegex(Abstain, "FULL_PUBLIC_CAPTURE"):
            evaluate(bound, replace(ee, full_public_capture_sha256=None))
        unbound = fit((replace(aa, full_public_capture_sha256=None, public_rows_sha256=None),
                       replace(bb, full_public_capture_sha256=None, public_rows_sha256=None)))
        with self.assertRaisesRegex(Abstain, "FULL_PUBLIC_CAPTURE"):
            evaluate(unbound, ee)
        for invalid in ((a.content_sha256,), (a.content_sha256, a.content_sha256),
                        (a.content_sha256, "invalid")):
            with self.assertRaisesRegex(Abstain, "FULL_PUBLIC_CAPTURE"):
                evaluate(replace(bound, train_full_public_capture_sha256s=invalid), ee)

    def test_exact_slice_replay_and_label_checks_remain(self):
        a, b, _ = fixtures()
        aa, bb = case(a, "a", 34202, 34206), case(b, "b", 34212, 34216)
        with self.assertRaises(Abstain):
            fit((aa, case(a, "a-replay", 34202, 34206)))
        model = fit((aa, bb))
        with self.assertRaises(Abstain):
            evaluate(model, case(a, "fresh-label", 34202, 34206))

    def test_capture_digest_binds_validated_date_and_revision(self):
        a, _, _ = fixtures()
        p = a.payload()
        p["source_revision"] = "0"*40
        with self.assertRaises(CaptureError):
            capture_from_payload(p)
        p = a.payload()
        p["simulation_date"] = "20210206"
        with self.assertRaises(CaptureError):
            capture_from_payload(p)
        shifted = replace(a, simulation_date="20210206",
                          executions=tuple(replace(t, epoch_ns=t.epoch_ns+86400*NS) for t in a.executions),
                          books=tuple(replace(q, epoch_ns=q.epoch_ns+86400*NS) for q in a.books))
        self.assertNotEqual(a.content_sha256, shifted.content_sha256)
        self.assertEqual(case(shifted, "shift", 34202, 34206).full_public_capture_sha256,
                         shifted.content_sha256)

    def test_zero_capture_without_complete_capture_declaration_still_abstains(self):
        c = fixture()
        with self.assertRaisesRegex(Abstain, "NO_EXECUTION_SAMPLE"):
            case(c, "zero", 34224, 34226)


if __name__ == "__main__":
    unittest.main()
