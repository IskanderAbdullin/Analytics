"""Inspect quote age and reconcile pinned simulator telemetry with public capture.

These diagnostics do not change the frozen ten-second freshness gate. A clean
event-stream audit is conditional on the pinned publisher's semantics, not an
independent proof that every possible book mutation was published.
"""
from __future__ import annotations

from bisect import bisect_right
from collections import Counter
from dataclasses import dataclass
from hashlib import sha256
import json
from types import SimpleNamespace

from tools.public_abides_capture import (
    CaptureError, PINNED_REVISION, PublicCapture, NS, capture_from_engine,
    capture_from_payload, integer, midnight_ns,
)
from tools.public_abides_capture_quality import _last_at_each_time
from tools.public_abides_sparse_l2_screen import LAG_NS, MAX_QUOTE_AGE_NS
from tools.public_abides_state_intensity import PublicStateCase, project_state_case
from tools.public_intensity_rescaling import Abstain

AUDIT_SCHEMA = "robot-detector-pinned-public-stream-audit-v1"
AUDIT_STATUS = "RECONCILED_UNDER_PINNED_EVENT_PUBLICATION_ASSUMPTION"
AUDIT_FIELDS = frozenset({
    "schema_version", "status", "source_revision", "simulation_date", "session_start_ns",
    "session_end_ns", "kernel_current_time_ns", "pending_message_count", "earliest_pending_message_ns",
    "requested_depth_per_side", "public_capture_sha256", "public_book_rows", "public_execution_rows",
    "source_telemetry_failure_count", "source_buffers_drained", "final_public_book_matches_last_snapshot",
    "independent_book_mutation_completeness_attested", "raw_rows_or_private_identifiers_exported",
})


def digest(value):
    return sha256((json.dumps(value, sort_keys=True, separators=(",", ":"),
                              allow_nan=False) + "\n").encode()).hexdigest()


def _state(quote):
    if quote is None:
        return "UNKNOWN"
    if quote.bids and quote.asks:
        return "TWO_SIDED" if quote.bids[0][0] < quote.asks[0][0] else "LOCKED_OR_CROSSED"
    return "BID_ONLY" if quote.bids else "ASK_ONLY" if quote.asks else "EMPTY"


def inspect_quote_age(case):
    """Exact full-window age/state accounting, including all rejected exposure."""
    if type(case) is not PublicStateCase or type(case.capture) is not PublicCapture:
        raise CaptureError("TYPED_PUBLIC_STATE_CASE_REQUIRED")
    capture = capture_from_payload(case.capture.payload())
    start, end = case.start_ns, case.end_ns
    if type(start) is not int or type(end) is not int or not 34200 * NS <= start < end <= 57600 * NS:
        raise CaptureError("INVALID_FIXED_ANALYSIS_WINDOW")
    origin = midnight_ns(capture.simulation_date)
    quotes = _last_at_each_time(capture.books)
    available = [q.epoch_ns - origin + LAG_NS for q in quotes]
    breaks = [start] + [t for t in available if start < t < end] + [end]
    durations, rows, clusters = Counter(), Counter(), Counter()
    maximum_age = None
    for left, right in zip(breaks, breaks[1:]):
        i = bisect_right(available, left) - 1
        quote = quotes[i] if i >= 0 else None
        state = _state(quote)
        if quote is None:
            durations[(state, "UNKNOWN")] += right - left
            continue
        quote_time = quote.epoch_ns - origin
        maximum_age = max(maximum_age or 0, right - quote_time)
        fresh_end = min(right, max(left, quote_time + MAX_QUOTE_AGE_NS))
        durations[(state, "FRESH")] += fresh_end - left
        durations[(state, "STALE")] += right - fresh_end
    seen = set()
    for trade in capture.executions:
        t = trade.epoch_ns - origin
        if not start < t < end:
            continue
        i = bisect_right(available, t) - 1
        quote = quotes[i] if i >= 0 else None
        age = ("UNKNOWN" if quote is None else
               "STALE" if t - (quote.epoch_ns - origin) > MAX_QUOTE_AGE_NS else "FRESH")
        key = (_state(quote), age)
        rows[key] += 1
        if t not in seen:
            clusters[key] += 1
            seen.add(t)
    if sum(durations.values()) != end - start:
        raise CaptureError("COVERAGE_DURATION_RECONCILIATION_FAILED")
    try:
        project_state_case(case)
        previous = {"status": "ELIGIBLE", "reason": None}
    except Abstain as exc:
        previous = {"status": "ABSTAIN", "reason": str(exc)}
    keys = sorted(set(durations) | set(rows) | set(clusters))
    return {
        "schema_version": "robot-detector-public-quote-age-diagnostic-v1",
        "capture_sha256": capture.content_sha256,
        "analysis_duration_ns": end - start,
        "quote_lag_ns": LAG_NS, "maximum_quote_age_ns": MAX_QUOTE_AGE_NS,
        "largest_age_supremum_ns": maximum_age,
        "age_state_accounting": [
            {"state": s, "age": a, "duration_ns": durations[s, a],
             "execution_rows": rows[s, a], "execution_clusters": clusters[s, a]}
            for s, a in keys if durations[s, a] or rows[s, a] or clusters[s, a]
        ],
        "stale_duration_ns": sum(v for (_, a), v in durations.items() if a == "STALE"),
        "unknown_duration_ns": sum(v for (_, a), v in durations.items() if a == "UNKNOWN"),
        "execution_rows": sum(rows.values()), "execution_clusters": len(seen),
        "frozen_state_projection": previous,
        "all_elapsed_time_retained": True,
        "silence_proves_source_completeness": False,
        "old_model_eligibility_changed": False,
        "private_identifiers_or_raw_rows_in_report": False,
    }


def audit_runtime_public_stream(result, exchange, snapshot_sinks, history_sinks, *,
                                simulation_date, session_start_ns, session_end_ns, depth=5):
    """Read public sink fields only; the production extractor verifies their types.

    This helper also accepts constructed runtime doubles for source-free fault
    tests. Such tests are never an actual simulator capture or independent audit.
    """
    origin = midnight_ns(simulation_date)
    start = integer(session_start_ns)
    end = integer(session_end_ns)
    depth = integer(depth, minimum=1, maximum=100)
    if not origin <= start < end < origin + 86400 * NS:
        raise CaptureError("INVALID_SOURCE_SESSION_WINDOW")
    kernel = exchange.kernel
    bus = kernel.event_bus
    if (result.sink_failures or bus._failed_sinks or bus._sink_failures):
        raise CaptureError("SOURCE_TELEMETRY_SINK_FAILURE")
    if bus._started or any(getattr(bus, name) for name in (
            "_event_buf", "_metric_buf", "_book_snapshot_buf", "_pre_start_event_buf",
            "_pre_start_metric_buf", "_pre_start_book_snapshot_buf")):
        raise CaptureError("SOURCE_TELEMETRY_NOT_FINALIZED_OR_DRAINED")
    if (kernel._state.name != "TERMINATED" or kernel._runner_hook is not None or
            integer(kernel.start_time) != start or integer(kernel.stop_time) != end):
        raise CaptureError("SOURCE_SESSION_OR_LIFECYCLE_MISMATCH")
    current = integer(kernel.current_time)
    pending_times = [integer(entry.deliver_at) for entry in kernel.messages]
    if (pending_times and (current < end or min(pending_times) < end)):
        raise CaptureError("SOURCE_HORIZON_INCOMPLETE")
    if exchange.book_capture != "l2" or integer(exchange.book_log_depth) != depth:
        raise CaptureError("SOURCE_PUBLIC_CAPTURE_MODE_MISMATCH")
    if len(snapshot_sinks) != 1 or len(history_sinks) != 1:
        raise CaptureError("MISSING_OR_DUPLICATE_REQUIRED_SOURCE_SINK")
    snapshots, history = snapshot_sinks[0], history_sinks[0]
    if snapshots.symbol != "ABM" or history.symbol != "ABM" or "EXEC" not in history.event_types:
        raise CaptureError("SOURCE_SINK_SYMBOL_OR_EVENT_FILTER_MISMATCH")
    book_rows = snapshots.as_book_log2()
    if len(book_rows) != len(snapshots):
        raise CaptureError("SOURCE_SNAPSHOT_MATERIALIZATION_COUNT_MISMATCH")
    events = history.entries()
    if len(events) != len(history):
        raise CaptureError("SOURCE_HISTORY_MATERIALIZATION_COUNT_MISMATCH")
    public_trades = []
    for event in events:
        # Do not unpack emitter IDs or private order/actor payload fields.
        if event[3] == "EXEC":
            payload = event[4]
            if payload.symbol != "ABM":
                raise CaptureError("SOURCE_EXECUTION_SYMBOL_MISMATCH")
            public_trades.append(SimpleNamespace(time_ns=event[2], side=payload.side,
                                                  price_cents=payload.price, quantity=payload.quantity))
    public_l2 = SimpleNamespace(times_ns=[q["QuoteTime"] for q in book_rows],
                               bids=[q["bids"].tolist() if hasattr(q["bids"], "tolist") else q["bids"] for q in book_rows],
                               asks=[q["asks"].tolist() if hasattr(q["asks"], "tolist") else q["asks"] for q in book_rows])
    capture = capture_from_engine(public_trades, public_l2, simulation_date=simulation_date,
                                  requested_depth=depth)
    if current < max(q.epoch_ns for q in (*capture.books, *capture.executions)):
        raise CaptureError("SOURCE_PUBLIC_RECORD_AFTER_KERNEL_TIME")
    book = exchange.order_books["ABM"]
    final_bids = tuple(tuple(map(int, x)) for x in book.get_l2_bid_data(depth=depth))
    final_asks = tuple(tuple(map(int, x)) for x in book.get_l2_ask_data(depth=depth))
    if capture.books[-1].bids != final_bids or capture.books[-1].asks != final_asks:
        raise CaptureError("SOURCE_FINAL_BOOK_NOT_RECONCILED")
    return {
        "schema_version": AUDIT_SCHEMA, "status": AUDIT_STATUS,
        "source_revision": PINNED_REVISION, "simulation_date": simulation_date,
        "session_start_ns": start, "session_end_ns": end,
        "kernel_current_time_ns": current,
        "pending_message_count": len(pending_times),
        "earliest_pending_message_ns": min(pending_times) if pending_times else None,
        "requested_depth_per_side": depth,
        "public_capture_sha256": capture.content_sha256,
        "public_book_rows": len(capture.books), "public_execution_rows": len(capture.executions),
        "source_telemetry_failure_count": 0, "source_buffers_drained": True,
        "final_public_book_matches_last_snapshot": True,
        "independent_book_mutation_completeness_attested": False,
        "raw_rows_or_private_identifiers_exported": False,
    }


@dataclass(frozen=True)
class PublicStreamAuditExtractor:
    simulation_date: str
    session_start_ns: int
    session_end_ns: int
    depth: int = 5
    key = "robot_detector_public_stream_audit_v1"

    def extract(self, result, agents):
        # Imported only when an actual, separately verified pinned engine runs.
        from abides_core.sinks.event_sinks import OrderBookSnapshotMemorySink, OrderBookHistoryMemorySink
        from abides_markets.agents.exchange_agent import ExchangeAgent
        if not agents or type(agents[0]) is not ExchangeAgent:
            raise CaptureError("PINNED_EXCHANGE_TYPE_REQUIRED")
        exchange = agents[0]
        sinks = exchange.kernel.event_bus._sinks
        snapshots = [s for s in sinks if type(s) is OrderBookSnapshotMemorySink and s.symbol == "ABM"]
        histories = [s for s in sinks if type(s) is OrderBookHistoryMemorySink and s.symbol == "ABM"]
        return audit_runtime_public_stream(result, exchange, snapshots, histories,
                                          simulation_date=self.simulation_date,
                                          session_start_ns=self.session_start_ns,
                                          session_end_ns=self.session_end_ns, depth=self.depth)


def verify_public_stream_audit(capture, audit, *, expected_audit_sha256):
    """Bind a retained audit to the exact public bytes, not just a feature hash."""
    if type(capture) is not PublicCapture or type(audit) is not dict or set(audit) != AUDIT_FIELDS:
        raise CaptureError("TYPED_CAPTURE_AND_AUDIT_REQUIRED")
    capture = capture_from_payload(capture.payload())
    if digest(audit) != expected_audit_sha256:
        raise CaptureError("PUBLIC_STREAM_AUDIT_CHECKSUM_MISMATCH")
    if (audit.get("schema_version") != AUDIT_SCHEMA or audit.get("status") != AUDIT_STATUS or
            audit.get("source_revision") != PINNED_REVISION or
            audit.get("public_capture_sha256") != capture.content_sha256 or
            audit.get("simulation_date") != capture.simulation_date or
            any(type(audit.get(k)) is not int for k in
                ("requested_depth_per_side", "public_book_rows", "public_execution_rows")) or
            audit.get("requested_depth_per_side") != capture.requested_depth or
            audit.get("public_book_rows") != len(capture.books) or
            audit.get("public_execution_rows") != len(capture.executions) or
            type(audit.get("source_telemetry_failure_count")) is not int or
            audit.get("source_telemetry_failure_count") != 0 or
            audit.get("source_buffers_drained") is not True or
            audit.get("final_public_book_matches_last_snapshot") is not True or
            audit.get("independent_book_mutation_completeness_attested") is not False or
            audit.get("raw_rows_or_private_identifiers_exported") is not False):
        raise CaptureError("PUBLIC_STREAM_AUDIT_CAPTURE_BINDING_MISMATCH")
    origin = midnight_ns(capture.simulation_date)
    start, end = audit.get("session_start_ns"), audit.get("session_end_ns")
    current, count, pending = (audit.get("kernel_current_time_ns"), audit.get("pending_message_count"),
                               audit.get("earliest_pending_message_ns"))
    if (any(type(v) is not int for v in (start, end, current, count)) or
            not origin <= start < end < origin + 86400 * NS or count < 0 or current < start or
            (count == 0 and pending is not None) or
            (count > 0 and (type(pending) is not int or pending < end or current < end))):
        raise CaptureError("PUBLIC_STREAM_AUDIT_INVALID_COMPLETION")
    if current < max(q.epoch_ns for q in (*capture.books, *capture.executions)):
        raise CaptureError("SOURCE_PUBLIC_RECORD_AFTER_KERNEL_TIME")
    return audit
