"""Causal full-time quality audit for a lossless public ABIDES capture.

Does not infer exchange completeness from a silent tape or drop invalid book
states to obtain a usable window. Thresholds match the earlier M0/M1v4 contract.
"""
from bisect import bisect_right
from collections import Counter

from tools.public_abides_capture import (
    PublicCapture, CaptureError, capture_from_payload, midnight_ns, NS,
)
from tools.public_abides_sparse_l2_screen import LAG_NS, MAX_QUOTE_AGE_NS


def _last_at_each_time(books):
    grouped = []
    for quote in books:
        if grouped and quote.epoch_ns == grouped[-1].epoch_ns:
            grouped[-1] = quote
        else:
            grouped.append(quote)
    return grouped


def _reason(quote, time):
    if quote is None:
        return "NO_PRIOR_LAGGED_BOOK"
    if not quote.bids or not quote.asks:
        return "ONE_SIDED_BOOK"
    if quote.bids[0][0] >= quote.asks[0][0]:
        return "LOCKED_OR_CROSSED_BOOK"
    if time - quote.epoch_ns > MAX_QUOTE_AGE_NS:
        return "STALE_BOOK"
    return "ELIGIBLE"


def audit_capture_window(capture, *, start_ns, end_ns):
    if type(capture) is not PublicCapture:
        raise CaptureError("TYPED_PUBLIC_CAPTURE_REQUIRED")
    # A frozen dataclass can still be constructed directly with invalid values.
    # Revalidate at the model boundary rather than trusting its Python type.
    capture = capture_from_payload(capture.payload())
    if (type(start_ns) is not int or type(end_ns) is not int or
            not 34_200 * NS <= start_ns < end_ns <= 57_600 * NS):
        raise CaptureError("INVALID_FIXED_ANALYSIS_WINDOW")
    origin = midnight_ns(capture.simulation_date)
    start, end = origin + start_ns, origin + end_ns
    quotes = _last_at_each_time(capture.books)
    effective = [q.epoch_ns + LAG_NS for q in quotes]
    breaks = {start, end}
    for q, available in zip(quotes, effective):
        if start < available < end:
            breaks.add(available)
        expires = q.epoch_ns + MAX_QUOTE_AGE_NS
        if start < expires < end:
            breaks.add(expires)
    breaks = sorted(breaks)
    duration = Counter()
    for left, right in zip(breaks, breaks[1:]):
        idx = bisect_right(effective, left) - 1
        quote = quotes[idx] if idx >= 0 else None
        reason = _reason(quote, left)
        # Quote age at the right endpoint bounds every open-time point inside.
        if reason == "ELIGIBLE" and right - quote.epoch_ns > MAX_QUOTE_AGE_NS:
            reason = "STALE_BOOK"
        duration[reason] += right - left
    events = Counter()
    selected = []
    for trade in capture.executions:
        if start < trade.epoch_ns < end:
            idx = bisect_right(effective, trade.epoch_ns) - 1
            events[_reason(quotes[idx] if idx >= 0 else None, trade.epoch_ns)] += 1
            selected.append(trade)
    if sum(duration.values()) != end - start or sum(events.values()) != len(selected):
        raise CaptureError("PUBLIC_CAPTURE_WINDOW_NOT_RECONCILED")
    missing_duration = sum(v for k, v in duration.items() if k != "ELIGIBLE")
    missing_events = sum(v for k, v in events.items() if k != "ELIGIBLE")
    eligible = missing_duration == 0 and missing_events == 0
    return {
        "status": "QUALIFIED_UNDER_OBSERVED_CAPTURE" if eligible else "ABSTAIN",
        "full_public_tape_sha256": capture.content_sha256,
        "analysis_start_ns_since_simulated_utc_midnight": start_ns,
        "analysis_end_ns_since_simulated_utc_midnight": end_ns,
        "execution_window_boundary_policy": "strictly_inside_fixed_window",
        "duration_ns_by_status": dict(sorted(duration.items())),
        "execution_rows_by_status": dict(sorted(events.items())),
        "analysis_execution_rows": len(selected),
        "analysis_execution_quantity": sum(t.quantity for t in selected),
        "execution_rows_outside_fixed_window": len(capture.executions) - len(selected),
        "analysis_unique_execution_ns": len({t.epoch_ns for t in selected}),
        "same_time_book_projection": "last_returned_snapshot_at_time_available_only_after_1s_lag",
        "original_book_rows_retained_in_capture": len(capture.books),
        "projected_distinct_book_times": len(quotes),
        "quote_lag_ns": LAG_NS,
        "max_quote_age_ns": MAX_QUOTE_AGE_NS,
        "full_time_coverage_qualified": eligible,
        "model_has_execution_sample": bool(selected),
        "independent_source_completeness_attested": False,
        "physical_owner_identity_known": False,
        "real_market_fdr_known": False,
    }


def as_intensity_case(capture, *, source_run_label, start_ns, end_ns):
    """Use earlier tested arithmetic without silently weakening its input gate."""
    from tools.public_intensity_rescaling import Abstain
    from tools.public_abides_sparse_l2_screen import screen_abides_public_execution_sparse_l2
    from tools.public_abides_full_window_exposure import qualify_abides_full_window_l2_exposure
    from tools.public_abides_m0_m1v4_ll import ABIDESPublicOriginalCase

    if type(capture) is not PublicCapture:
        raise CaptureError("TYPED_PUBLIC_CAPTURE_REQUIRED")
    # Use the same validated full payload for identity and projected rows.
    capture = capture_from_payload(capture.payload())
    audit = audit_capture_window(capture, start_ns=start_ns, end_ns=end_ns)
    if not audit["full_time_coverage_qualified"] or not audit["model_has_execution_sample"]:
        raise Abstain("CAPTURE_WINDOW_HAS_MISSING_EXPOSURE_OR_NO_EXECUTION_SAMPLE")
    origin = midnight_ns(capture.simulation_date)
    start, end = origin + start_ns, origin + end_ns
    quotes = _last_at_each_time(capture.books)
    active = [q for q in quotes if q.epoch_ns + LAG_NS < end]
    anchor = bisect_right([q.epoch_ns + LAG_NS for q in active], start) - 1
    if anchor < 0:
        raise Abstain("NO_CAPTURE_BOOK_AT_FIXED_WINDOW_START")
    # Warmup and future rows remain in the full artifact. This explicit model
    # slice retains the exact predecessor and every later relevant book state.
    rows = [{"epoch_ns": q.epoch_ns, "bid_cents": q.bids[0][0],
             "ask_cents": q.asks[0][0], "depth_complete": True}
            for q in active[anchor:]]
    trades = [{"epoch_ns": t.epoch_ns, "price_cents": t.price_cents,
               "quantity": t.quantity, "aggressor_side": t.aggressor_side}
              for t in capture.executions if start < t.epoch_ns < end]
    screen = screen_abides_public_execution_sparse_l2(
        trades, rows, source_run_id=source_run_label,
        simulation_date=capture.simulation_date,
        window_start_ns=start_ns, window_end_ns=end_ns)
    exposure = qualify_abides_full_window_l2_exposure(screen, start_ns=start_ns, end_ns=end_ns)
    # Carry the original full-capture digest, not the per-window feature hash.
    # A matching digest rejects known reuse; a different digest is not proof of
    # independent original worlds, authentication, or actual source completeness.
    return ABIDESPublicOriginalCase(
        source_run_label, start_ns, end_ns, screen, exposure,
        full_public_capture_sha256=audit["full_public_tape_sha256"],
        public_rows_sha256=capture.public_rows_sha256,
    )
