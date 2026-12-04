from dataclasses import replace
from types import SimpleNamespace
import unittest

from tools.public_abides_capture import CaptureError, NS, midnight_ns
from tools.public_abides_state_intensity import PublicStateCase
from tools.public_event_stream_coverage import (
    inspect_quote_age, audit_runtime_public_stream, verify_public_stream_audit, digest,
)
from test_public_abides_state_intensity import source_case, START, END, ORIGIN


class PrivateGuard:
    @property
    def agent_id(self): raise AssertionError("Private actor ID accessed")
    @property
    def order_id(self): raise AssertionError("Private order ID accessed")
    @property
    def oppos_agent_id(self): raise AssertionError("Private counterparty ID accessed")


class GuardPayload(PrivateGuard):
    def __init__(self, t):
        self.symbol = "ABM"; self.price = t.price_cents; self.quantity = t.quantity
        self.side = "SELL" if t.aggressor_side == "BUY" else "BUY"


class GuardEvent:
    def __init__(self, t): self.t = t; self.payload = GuardPayload(t)
    def __getitem__(self, index):
        if index == 2: return self.t.epoch_ns
        if index == 3: return "EXEC"
        if index == 4: return self.payload
        raise AssertionError("Non-public event tuple field accessed")


class Snapshots:
    symbol = "ABM"
    def __init__(self, capture):
        self.rows = [{"QuoteTime": q.epoch_ns, "bids": q.bids, "asks": q.asks} for q in capture.books]
    def __len__(self): return len(self.rows)
    def as_book_log2(self): return tuple(self.rows)


class History:
    symbol = "ABM"; event_types = frozenset({"EXEC", "LIMIT"})
    def __init__(self, capture): self.events = [GuardEvent(t) for t in capture.executions]
    def __len__(self): return len(self.events)
    def entries(self): return tuple(self.events)


def runtime():
    capture = source_case().capture
    snapshots, history = Snapshots(capture), History(capture)
    bus = SimpleNamespace(_failed_sinks=set(), _sink_failures=[], _started=False,
                          _event_buf=[], _metric_buf=[], _book_snapshot_buf=[],
                          _pre_start_event_buf=[], _pre_start_metric_buf=[], _pre_start_book_snapshot_buf=[])
    start, end = ORIGIN + START - 10 * NS, ORIGIN + END
    kernel = SimpleNamespace(event_bus=bus, _state=SimpleNamespace(name="TERMINATED"),
                             _runner_hook=None, start_time=start, stop_time=end,
                             current_time=end+1, messages=[SimpleNamespace(deliver_at=end+2)])
    final = capture.books[-1]
    book = SimpleNamespace(get_l2_bid_data=lambda **kw: final.bids, get_l2_ask_data=lambda **kw: final.asks)
    exchange = SimpleNamespace(kernel=kernel, book_capture="l2", book_log_depth=5, order_books={"ABM":book})
    result = SimpleNamespace(sink_failures=())
    kw = dict(simulation_date="20210205", session_start_ns=start, session_end_ns=end)
    return capture, result, exchange, [snapshots], [history], kw


class PublicEventStreamCoverageTests(unittest.TestCase):
    def test_existing_fresh_case_keeps_full_time_and_old_gate(self):
        case = source_case(); r = inspect_quote_age(case)
        self.assertEqual(r["stale_duration_ns"], 0)
        self.assertEqual(sum(x["duration_ns"] for x in r["age_state_accounting"]), END-START)
        self.assertEqual(r["execution_clusters"], 5)
        self.assertEqual(r["frozen_state_projection"]["status"], "ELIGIBLE")

    def test_quiet_book_is_measured_without_relaxing_stale_gate(self):
        case = source_case()
        case = replace(case, capture=replace(case.capture, books=case.capture.books[:1]))
        r = inspect_quote_age(case)
        self.assertEqual(r["stale_duration_ns"], 11 * NS)
        self.assertEqual(r["largest_age_supremum_ns"], 21 * NS)
        self.assertEqual(r["frozen_state_projection"]["reason"], "STALE_BOOK_EXPOSURE")
        self.assertFalse(r["silence_proves_source_completeness"])
        self.assertFalse(r["old_model_eligibility_changed"])

    def test_age_boundary_event_is_fresh_but_following_duration_is_stale(self):
        case = source_case(times=(9, 10, 11))
        case = replace(case, capture=replace(case.capture, books=case.capture.books[:1]))
        rows = inspect_quote_age(case)["age_state_accounting"]
        self.assertEqual(sum(x["execution_rows"] for x in rows if x["age"] == "FRESH"), 1)
        self.assertEqual(sum(x["execution_rows"] for x in rows if x["age"] == "STALE"), 2)

    def test_missing_anchor_and_stale_one_sided_exposure_are_separate(self):
        case = source_case(); quote = case.capture.books[1]
        case = replace(case, capture=replace(case.capture, books=(quote,)))
        r = inspect_quote_age(case)
        self.assertEqual(r["unknown_duration_ns"], 5*NS)
        self.assertEqual(r["stale_duration_ns"], 6*NS)
        self.assertEqual(r["frozen_state_projection"]["reason"], "NO_PRIOR_LAGGED_BOOK")
        self.assertEqual({x["state"] for x in r["age_state_accounting"]}, {"UNKNOWN", "ASK_ONLY"})

    def test_last_tied_snapshot_and_split_prints_are_counted_consistently(self):
        case = source_case(); q = replace(case.capture.books[0], bids=())
        t = case.capture.executions[0]
        case = replace(case, capture=replace(case.capture, books=(case.capture.books[0],q,*case.capture.books[1:]),
                                             executions=(t,t,*case.capture.executions[1:])))
        r = inspect_quote_age(case)
        self.assertEqual((r["execution_rows"],r["execution_clusters"]),(6,5))
        self.assertEqual(sum(x["execution_rows"] for x in r["age_state_accounting"] if x["state"] == "ASK_ONLY"),3)

    def test_public_runtime_projection_reconciles_without_reading_private_fields(self):
        capture, result, exchange, snapshots, histories, kw = runtime()
        audit = audit_runtime_public_stream(result, exchange, snapshots, histories, **kw)
        self.assertEqual(audit["public_capture_sha256"], capture.content_sha256)
        self.assertIs(verify_public_stream_audit(capture,audit,expected_audit_sha256=digest(audit)), audit)
        self.assertFalse(audit["independent_book_mutation_completeness_attested"])

    def test_any_sink_failure_is_a_rejection_even_with_complete_looking_rows(self):
        for location in ("result", "bus", "set"):
            capture, result, exchange, snapshots, histories, kw = runtime()
            if location == "result": result.sink_failures = (SimpleNamespace(),)
            elif location == "bus": exchange.kernel.event_bus._sink_failures = [(0,RuntimeError("private text"))]
            else: exchange.kernel.event_bus._failed_sinks.add(0)
            with self.assertRaisesRegex(CaptureError,"SOURCE_TELEMETRY_SINK_FAILURE"):
                audit_runtime_public_stream(result,exchange,snapshots,histories,**kw)

    def test_undrained_post_shutdown_or_prestart_buffers_are_rejected(self):
        for name in ("_event_buf","_book_snapshot_buf","_pre_start_book_snapshot_buf"):
            c,r,e,s,h,k = runtime(); getattr(e.kernel.event_bus,name).append(object())
            with self.assertRaisesRegex(CaptureError,"NOT_FINALIZED_OR_DRAINED"):
                audit_runtime_public_stream(r,e,s,h,**k)

    def test_early_halt_and_pending_pre_horizon_messages_are_rejected(self):
        for current,pending in ((ORIGIN+START,ORIGIN+END+1),(ORIGIN+END+1,ORIGIN+END-1)):
            c,r,e,s,h,k = runtime();e.kernel.current_time=current;e.kernel.messages=[SimpleNamespace(deliver_at=pending)]
            with self.assertRaisesRegex(CaptureError,"HORIZON_INCOMPLETE"):
                audit_runtime_public_stream(r,e,s,h,**k)

    def test_exhausted_queue_is_valid_even_when_no_event_occurs_at_session_end(self):
        c,r,e,s,h,k = runtime();e.kernel.current_time=max(c.books[-1].epoch_ns,c.executions[-1].epoch_ns);e.kernel.messages=[]
        a=audit_runtime_public_stream(r,e,s,h,**k)
        verify_public_stream_audit(c,a,expected_audit_sha256=digest(a))

    def test_records_after_reported_kernel_time_are_rejected_even_with_empty_queue(self):
        c,r,e,s,h,k=runtime();e.kernel.current_time=ORIGIN+START;e.kernel.messages=[]
        with self.assertRaisesRegex(CaptureError,"AFTER_KERNEL_TIME"):
            audit_runtime_public_stream(r,e,s,h,**k)
        c,r,e,s,h,k=runtime();a=audit_runtime_public_stream(r,e,s,h,**k)
        a.update(kernel_current_time_ns=ORIGIN+START,pending_message_count=0,earliest_pending_message_ns=None)
        with self.assertRaisesRegex(CaptureError,"AFTER_KERNEL_TIME"):
            verify_public_stream_audit(c,a,expected_audit_sha256=digest(a))

    def test_source_mode_lifecycle_missing_and_duplicate_sinks_rejected(self):
        for change in ("mode","depth","lifecycle","hook","missing","duplicate","history_filter"):
            c,r,e,s,h,k=runtime()
            if change=="mode":e.book_capture="l1"
            elif change=="depth":e.book_log_depth=1
            elif change=="lifecycle":e.kernel._state.name="RUNNING"
            elif change=="hook":e.kernel._runner_hook=object()
            elif change=="missing":s=[]
            elif change=="duplicate":h=h+h
            else:h[0].event_types=frozenset({"LIMIT"})
            with self.assertRaises(CaptureError):audit_runtime_public_stream(r,e,s,h,**k)

    def test_unrecorded_final_book_and_truncated_materialization_rejected(self):
        c,r,e,s,h,k=runtime();e.order_books["ABM"].get_l2_bid_data=lambda **kw: [(98,10)]
        with self.assertRaisesRegex(CaptureError,"FINAL_BOOK_NOT_RECONCILED"):
            audit_runtime_public_stream(r,e,s,h,**k)
        c,r,e,s,h,k=runtime();s[0].as_book_log2=lambda: tuple(s[0].rows[:-1])
        with self.assertRaisesRegex(CaptureError,"MATERIALIZATION_COUNT"):
            audit_runtime_public_stream(r,e,s,h,**k)

    def test_capture_drop_reorder_and_mark_change_cannot_pass_original_audit(self):
        c,r,e,s,h,k=runtime();a=audit_runtime_public_stream(r,e,s,h,**k)
        variants=(replace(c,books=c.books[:-1]), replace(c,executions=c.executions[1:]),
                  replace(c,books=tuple(reversed(c.books))),
                  replace(c,executions=(replace(c.executions[0],quantity=99),*c.executions[1:])))
        for modified in variants:
            with self.assertRaises(CaptureError):verify_public_stream_audit(modified,a,expected_audit_sha256=digest(a))

    def test_corrupt_or_extra_private_audit_fields_are_rejected(self):
        c,r,e,s,h,k=runtime();a=audit_runtime_public_stream(r,e,s,h,**k)
        with self.assertRaisesRegex(CaptureError,"CHECKSUM"):
            verify_public_stream_audit(c,a,expected_audit_sha256="0"*64)
        for field,value in (("public_execution_rows",False),("source_telemetry_failure_count",False),
                            ("source_buffers_drained",1),("independent_book_mutation_completeness_attested",True),
                            ("private_actor_id",123),("pending_message_count",-1)):
            bad={**a,field:value}
            with self.assertRaises(CaptureError):verify_public_stream_audit(c,bad,expected_audit_sha256=digest(bad))


if __name__ == "__main__":
    unittest.main()
