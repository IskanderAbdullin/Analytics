import copy
from dataclasses import replace
from hashlib import sha256
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest

from tools.public_abides_capture import (
    CaptureError, NS, capture_from_engine, capture_from_payload,
    midnight_ns, read_capture, write_capture,
)
from tools.public_abides_capture_quality import audit_capture_window, as_intensity_case
from tools.public_intensity_rescaling import Abstain

START = 34_260 * NS
END = START + 20 * NS
ORIGIN = midnight_ns("20210205")


def source():
    def trade(offset, price=101, quantity=3, side="SELL"):
        return SimpleNamespace(time_ns=ORIGIN + START + offset, price_cents=price,
                               quantity=quantity, side=side,
                               passive_agent_id=991, aggressive_agent_id=992)
    trades = [trade(2 * NS), trade(2 * NS + 1), trade(2 * NS + 1, quantity=7)]
    times = [ORIGIN + START + i * NS for i in range(-2, 21, 3)]
    book = SimpleNamespace(times_ns=times,
                           bids=[[(99, 10)] for _ in times],
                           asks=[[(101, 20)] for _ in times])
    return trades, book


def capture():
    trades, book = source()
    return capture_from_engine(trades, book, simulation_date="20210205")


class CaptureTests(unittest.TestCase):
    def test_roundtrip_preserves_every_print_lot_and_book(self):
        c = capture()
        decoded = capture_from_payload(json.loads(c.canonical_bytes()))
        self.assertEqual(decoded, c)
        self.assertEqual(len(c.executions), 3)
        self.assertEqual(sum(t.quantity for t in c.executions), 13)
        self.assertEqual(len(c.books), 8)
        self.assertEqual(c.summary()["unique_execution_ns"], 2)

    def test_one_ns_difference_survives_epoch_above_float_exactness(self):
        c = capture()
        self.assertGreater(c.executions[0].epoch_ns, 1 << 53)
        self.assertEqual(c.executions[1].epoch_ns - c.executions[0].epoch_ns, 1)
        self.assertEqual(c.summary()["ns_clusters_lost_by_microsecond_floor"], 1)

    def test_passive_side_is_inverted_and_oracle_is_not_serialized(self):
        c = capture()
        self.assertEqual(c.executions[0].aggressor_side, "BUY")
        self.assertNotIn(b"agent", c.canonical_bytes())
        self.assertNotIn(b"order_id", c.canonical_bytes())
        trades, book = source()
        for t in trades:
            t.passive_agent_id, t.aggressive_agent_id = 10001, 20002
        self.assertEqual(c.content_sha256, capture_from_engine(
            trades, book, simulation_date="20210205").content_sha256)

    def test_full_digest_covers_every_public_execution_mark(self):
        original = capture().payload()
        for field, value in (("price_cents", 102), ("quantity", 4), ("aggressor_side", "SELL")):
            changed = copy.deepcopy(original)
            changed["executions"][0][field] = value
            self.assertNotEqual(capture_from_payload(changed).content_sha256,
                                capture_from_payload(original).content_sha256)

    def test_full_digest_covers_depth_and_source_order(self):
        c = capture()
        p = json.loads(c.canonical_bytes())
        p["books"][0]["bids"][0][1] += 1
        self.assertNotEqual(c.content_sha256, capture_from_payload(p).content_sha256)
        p = json.loads(c.canonical_bytes())
        q = copy.deepcopy(p["books"][0]); q["asks"][0][0] = 102
        p["books"].insert(1, q)
        first = capture_from_payload(p).content_sha256
        p["books"][0], p["books"][1] = p["books"][1], p["books"][0]
        self.assertNotEqual(first, capture_from_payload(p).content_sha256)

    def test_source_row_order_is_checked_instead_of_silently_sorted(self):
        trades, book = source()
        trades[0], trades[-1] = trades[-1], trades[0]
        with self.assertRaisesRegex(CaptureError, "REGRESSION"):
            capture_from_engine(trades, book, simulation_date="20210205")

    def test_lossy_numeric_and_bool_inputs_are_rejected(self):
        for value in (True, 3.0, "3", float("nan"), -1, 1 << 64):
            trades, book = source()
            trades[0].quantity = value
            with self.assertRaises(CaptureError):
                capture_from_engine(trades, book, simulation_date="20210205")
        trades, book = source(); trades[0].time_ns = float(trades[0].time_ns)
        with self.assertRaises(CaptureError):
            capture_from_engine(trades, book, simulation_date="20210205")

    def test_mismatched_book_arrays_are_not_zip_truncated(self):
        trades, book = source(); book.asks.pop()
        with self.assertRaisesRegex(CaptureError, "ARRAY_LENGTHS"):
            capture_from_engine(trades, book, simulation_date="20210205")

    def test_one_sided_and_crossed_states_are_retained(self):
        trades, book = source()
        book.bids[2] = []
        book.bids[3] = [(102, 5)]
        c = capture_from_engine(trades, book, simulation_date="20210205")
        self.assertEqual(len(c.books), 8)
        self.assertEqual(c.summary()["one_sided_book_rows"], 1)
        self.assertEqual(c.summary()["locked_or_crossed_book_rows"], 1)

    def test_duplicate_levels_and_nonpositive_quantity_rejected(self):
        for levels in ([(99, 3), (99, 2)], [(98, 3), (99, 2)], [(99, 0)]):
            trades, book = source(); book.bids[1] = levels
            with self.assertRaises(CaptureError):
                capture_from_engine(trades, book, simulation_date="20210205")

    def test_private_unknown_and_wrong_version_fields_rejected(self):
        for where, field, value in (("top", "agent_id", 1), ("trade", "passive_agent_id", 1),
                                    ("book", "owner", 1)):
            p = capture().payload()
            target = p if where == "top" else p["executions" if where == "trade" else "books"][0]
            target[field] = value
            with self.assertRaises(CaptureError):
                capture_from_payload(p)
        p = capture().payload(); p["time_unit"] = "microseconds"
        with self.assertRaises(CaptureError):
            capture_from_payload(p)

    def test_checked_file_roundtrip_and_no_overwrite(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "capture.json"
            c = capture(); digest = write_capture(path, c)
            self.assertEqual(read_capture(path, expected_sha256=digest), c)
            with self.assertRaises(FileExistsError):
                write_capture(path, c)
            path.write_bytes(path.read_bytes().replace(b'"quantity":3', b'"quantity":4', 1))
            with self.assertRaisesRegex(CaptureError, "CHECKSUM"):
                read_capture(path, expected_sha256=digest)

    def test_noncanonical_and_duplicate_keys_rejected_even_with_matching_hash(self):
        c = capture()
        raw = c.canonical_bytes().replace(b'"instrument":"ABM"', b'"instrument":"ABM","instrument":"ABM"')
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "capture.json"
            path.write_bytes(raw)
            with self.assertRaisesRegex(CaptureError, "DUPLICATE"):
                read_capture(path, expected_sha256=sha256(raw).hexdigest())
            raw = json.dumps(c.payload(), indent=2).encode()
            path.write_bytes(raw)
            with self.assertRaisesRegex(CaptureError, "CANONICAL"):
                read_capture(path, expected_sha256=sha256(raw).hexdigest())


class CaptureQualityTests(unittest.TestCase):
    def test_dataclass_type_does_not_bypass_source_validation(self):
        c = capture()
        invalid = replace(c, executions=(replace(c.executions[0], quantity=0),))
        with self.assertRaisesRegex(CaptureError, "OUT_OF_RANGE"):
            audit_capture_window(invalid, start_ns=START, end_ns=END)
        invalid = replace(c, books=tuple(reversed(c.books)))
        with self.assertRaisesRegex(CaptureError, "REGRESSION"):
            audit_capture_window(invalid, start_ns=START, end_ns=END)

    def test_full_window_and_legacy_model_projection(self):
        c = capture(); q = audit_capture_window(c, start_ns=START, end_ns=END)
        self.assertEqual(q["duration_ns_by_status"], {"ELIGIBLE": 20 * NS})
        self.assertEqual(q["execution_rows_by_status"], {"ELIGIBLE": 3})
        case = as_intensity_case(c, source_run_label="public-world-a", start_ns=START, end_ns=END)
        self.assertEqual(case.full_window_exposure.safe_aggregate["public_exposure_duration_ns"], 20 * NS)

    def test_quiet_time_gap_causes_abstention_even_if_all_trades_eligible(self):
        c = capture(); c = replace(c, books=(c.books[0],))
        q = audit_capture_window(c, start_ns=START, end_ns=END)
        self.assertEqual(q["execution_rows_by_status"], {"ELIGIBLE": 3})
        self.assertEqual(q["duration_ns_by_status"]["STALE_BOOK"], 12 * NS)
        self.assertEqual(q["status"], "ABSTAIN")
        with self.assertRaises(Abstain):
            as_intensity_case(c, source_run_label="gap-world", start_ns=START, end_ns=END)

    def test_one_sided_time_is_not_deleted_to_borrow_an_older_good_quote(self):
        trades, book = source(); book.bids[2] = []
        c = capture_from_engine(trades, book, simulation_date="20210205")
        q = audit_capture_window(c, start_ns=START, end_ns=END)
        self.assertEqual(q["duration_ns_by_status"]["ONE_SIDED_BOOK"], 3 * NS)
        self.assertEqual(q["original_book_rows_retained_in_capture"], 8)
        self.assertFalse(q["full_time_coverage_qualified"])

    def test_same_time_book_uses_final_state_only_after_causal_lag(self):
        c = capture(); p = json.loads(c.canonical_bytes())
        q = copy.deepcopy(p["books"][0]); q["bids"] = []
        p["books"].insert(0, q)
        out = audit_capture_window(capture_from_payload(p), start_ns=START, end_ns=END)
        self.assertTrue(out["full_time_coverage_qualified"])
        self.assertEqual(out["original_book_rows_retained_in_capture"], 9)
        self.assertEqual(out["projected_distinct_book_times"], 8)

    def test_no_future_quote_can_fill_missing_initial_exposure(self):
        c = capture(); c = replace(c, books=c.books[1:])
        q = audit_capture_window(c, start_ns=START, end_ns=END)
        self.assertEqual(q["duration_ns_by_status"]["NO_PRIOR_LAGGED_BOOK"], 2 * NS)
        self.assertFalse(q["full_time_coverage_qualified"])

    def test_empty_execution_sample_has_coverage_without_claiming_detector_success(self):
        c = replace(capture(), executions=())
        q = audit_capture_window(c, start_ns=START, end_ns=END)
        self.assertTrue(q["full_time_coverage_qualified"])
        self.assertFalse(q["model_has_execution_sample"])
        self.assertFalse(q["real_market_fdr_known"])
        with self.assertRaises(Abstain):
            as_intensity_case(c, source_run_label="empty-world", start_ns=START, end_ns=END)

    def test_output_has_no_owner_claim_or_raw_rows(self):
        c = capture(); text = json.dumps(audit_capture_window(c, start_ns=START, end_ns=END))
        self.assertNotIn('"bids"', text)
        self.assertNotIn('"price_cents"', text)
        self.assertNotIn('"quantity"', text)
        self.assertFalse(c.summary()["source_completeness_independently_attested"])


if __name__ == "__main__":
    unittest.main()
