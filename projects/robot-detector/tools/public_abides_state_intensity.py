"""Train-only public state intensity over complete, causally observed time.

Fresh one-sided books are explicit market states, not deleted observations.
Unknown, stale and crossed exposure still causes abstention. This descriptive
point-process score is not a calibrated algorithm detector or owner inference.
"""
from __future__ import annotations

from bisect import bisect_right
from dataclasses import asdict, dataclass
from fractions import Fraction
from hashlib import sha256
import json
from math import fsum, isclose, isfinite, log
import re

from tools.public_abides_capture import (
    NS, PublicCapture, capture_from_payload, midnight_ns,
)
from tools.public_abides_capture_quality import _last_at_each_time
from tools.public_abides_sparse_l2_screen import LAG_NS, MAX_QUOTE_AGE_NS
from tools.public_intensity_rescaling import Abstain

STATES = ("TWO_SIDED_LOW_SPREAD", "TWO_SIDED_HIGH_SPREAD", "BID_ONLY", "ASK_ONLY", "EMPTY")
SHRINKAGE_SECONDS = 10
UNIT = "ABIDES_PUBLIC_EXACT_NS_EXECUTION_CLUSTER_PER_SECOND"


def _digest(value):
    return sha256((json.dumps(value, sort_keys=True, separators=(",", ":"),
                              allow_nan=False) + "\n").encode()).hexdigest()


@dataclass(frozen=True)
class PublicStateCase:
    capture: PublicCapture
    source_world_key: str
    source_label: str
    start_ns: int
    end_ns: int


@dataclass(frozen=True)
class StateSegment:
    start_ns: int
    end_ns: int
    state: str
    spread_numerator: int = 0
    spread_denominator: int = 1


@dataclass(frozen=True)
class ProjectedStateCase:
    source_world_key: str
    source_label: str
    capture_sha256: str
    feature_sha256: str
    start_ns: int
    end_ns: int
    segments: tuple[StateSegment, ...]
    execution_times_ns: tuple[int, ...]
    execution_rows: int
    execution_quantity: int


@dataclass(frozen=True)
class PublicStateIntensity:
    unit: str
    states: tuple[str, ...]
    shrinkage_seconds: int
    median_spread_numerator: int
    median_spread_denominator: int
    m0_rate_per_second: float
    state_rates_per_second: tuple[float, ...]
    train_state_cluster_counts: tuple[int, ...]
    train_state_durations_ns: tuple[int, ...]
    train_source_world_keys: tuple[str, ...]
    train_capture_sha256: tuple[str, ...]
    train_feature_sha256: tuple[str, ...]

    @property
    def parameter_sha256(self):
        return _digest(asdict(self))


def project_state_case(case):
    if type(case) is not PublicStateCase or type(case.capture) is not PublicCapture:
        raise Abstain("TYPED_PUBLIC_STATE_CASE_REQUIRED")
    for label in (case.source_world_key, case.source_label):
        if type(label) is not str or re.fullmatch(r"[A-Za-z0-9_.:-]{1,128}", label) is None:
            raise Abstain("INVALID_PUBLIC_SOURCE_WORLD_KEY_OR_LABEL")
    start, end = case.start_ns, case.end_ns
    if type(start) is not int or type(end) is not int or not 34200 * NS <= start < end <= 57600 * NS:
        raise Abstain("INVALID_PUBLIC_STATE_FIXED_WINDOW")
    capture = capture_from_payload(case.capture.payload())
    origin = midnight_ns(capture.simulation_date)
    quotes = _last_at_each_time(capture.books)
    effective = [q.epoch_ns - origin + LAG_NS for q in quotes]
    breaks = [start] + [t for t in effective if start < t < end] + [end]
    segments = []
    for left, right in zip(breaks, breaks[1:]):
        idx = bisect_right(effective, left) - 1
        if idx < 0:
            raise Abstain("NO_PRIOR_LAGGED_BOOK")
        quote = quotes[idx]
        # Apply freshness before state classification, including empty books.
        if right - (quote.epoch_ns - origin) > MAX_QUOTE_AGE_NS:
            raise Abstain("STALE_BOOK_EXPOSURE")
        if quote.bids and quote.asks:
            bid, ask = quote.bids[0][0], quote.asks[0][0]
            if bid >= ask:
                raise Abstain("LOCKED_OR_CROSSED_BOOK_EXPOSURE")
            seg = StateSegment(left, right, "TWO_SIDED", ask - bid, ask + bid)
        else:
            state = "BID_ONLY" if quote.bids else "ASK_ONLY" if quote.asks else "EMPTY"
            seg = StateSegment(left, right, state)
        segments.append(seg)
    if sum(s.end_ns - s.start_ns for s in segments) != end - start:
        raise Abstain("PUBLIC_STATE_TIME_NOT_RECONCILED")
    trades = [t for t in capture.executions if start < t.epoch_ns - origin < end]
    times = tuple(dict.fromkeys(t.epoch_ns - origin for t in trades))
    feature_sha = _digest({"start_ns": start, "end_ns": end,
                           "segments": [asdict(s) for s in segments], "execution_times_ns": times})
    return ProjectedStateCase(case.source_world_key, case.source_label, capture.content_sha256,
                              feature_sha, start, end, tuple(segments), times,
                              len(trades), sum(t.quantity for t in trades))


def _state_index(segment, median):
    if segment.state == "TWO_SIDED":
        return 0 if Fraction(segment.spread_numerator, segment.spread_denominator) <= median else 1
    return STATES.index(segment.state)


def _counts_and_durations(projected, median):
    counts, duration = [0] * len(STATES), [0] * len(STATES)
    starts = tuple(s.start_ns for s in projected.segments)
    for seg in projected.segments:
        duration[_state_index(seg, median)] += seg.end_ns - seg.start_ns
    for t in projected.execution_times_ns:
        idx = bisect_right(starts, t) - 1
        if idx < 0 or t >= projected.segments[idx].end_ns:
            raise Abstain("EXECUTION_CLUSTER_OUTSIDE_PUBLIC_STATE_EXPOSURE")
        counts[_state_index(projected.segments[idx], median)] += 1
    if sum(duration) != projected.end_ns - projected.start_ns or sum(counts) != len(projected.execution_times_ns):
        raise Abstain("PUBLIC_STATE_COUNTS_OR_TIME_NOT_RECONCILED")
    return tuple(counts), tuple(duration)


def fit_public_state_intensity(cases):
    if type(cases) not in (list, tuple) or not 1 <= len(cases) <= 1000:
        raise Abstain("MISSING_OR_EXCESSIVE_PUBLIC_STATE_TRAINING_CASES")
    projected = [project_state_case(c) for c in cases]
    for field in ("source_world_key", "capture_sha256", "feature_sha256"):
        values = [getattr(p, field) for p in projected]
        if len(values) != len(set(values)):
            raise Abstain("REPLAY_OR_DUPLICATE_PUBLIC_STATE_TRAINING_SOURCE")
    weighted = sorted((Fraction(s.spread_numerator, s.spread_denominator), s.end_ns - s.start_ns)
                      for p in projected for s in p.segments if s.state == "TWO_SIDED")
    if not weighted:
        raise Abstain("NO_TRAINING_TWO_SIDED_SPREAD_EXPOSURE")
    total = sum(weight for _, weight in weighted)
    cumulative = 0
    for value, weight in weighted:
        cumulative += weight
        if 2 * cumulative >= total:
            median = value
            break
    counts, duration = [0] * len(STATES), [0] * len(STATES)
    for p in projected:
        pc, pd = _counts_and_durations(p, median)
        counts = [a + b for a, b in zip(counts, pc)]
        duration = [a + b for a, b in zip(duration, pd)]
    if sum(counts) == 0:
        raise Abstain("NO_TRAINING_EXECUTION_CLUSTERS")
    baseline = sum(counts) * NS / sum(duration)
    rates = tuple((c + SHRINKAGE_SECONDS * baseline) / (d / NS + SHRINKAGE_SECONDS)
                  for c, d in zip(counts, duration))
    model = PublicStateIntensity(
        UNIT, STATES, SHRINKAGE_SECONDS, median.numerator, median.denominator,
        baseline, rates, tuple(counts), tuple(duration),
        tuple(sorted(p.source_world_key for p in projected)),
        tuple(sorted(p.capture_sha256 for p in projected)),
        tuple(sorted(p.feature_sha256 for p in projected)),
    )
    validate_state_model(model)
    return model


def validate_state_model(model):
    if (type(model) is not PublicStateIntensity or model.unit != UNIT or
            model.states != STATES or type(model.shrinkage_seconds) is not int or
            model.shrinkage_seconds != SHRINKAGE_SECONDS):
        raise Abstain("INVALID_PUBLIC_STATE_MODEL_CONTRACT")
    counts, durations, rates = (model.train_state_cluster_counts, model.train_state_durations_ns,
                                model.state_rates_per_second)
    if any(type(v) is not tuple or len(v) != len(STATES) for v in (counts, durations, rates)):
        raise Abstain("INVALID_PUBLIC_STATE_PARAMETER_DIMENSIONS")
    if (any(type(v) is not int or v < 0 for v in (*counts, *durations)) or
            sum(counts) <= 0 or sum(durations) <= 0 or
            any(n and not d for n, d in zip(counts, durations))):
        raise Abstain("INVALID_PUBLIC_STATE_TRAINING_COUNTS_OR_DURATIONS")
    if (type(model.median_spread_numerator) is not int or
            type(model.median_spread_denominator) is not int or
            not 0 < model.median_spread_numerator < model.median_spread_denominator):
        raise Abstain("INVALID_PUBLIC_TRAINING_SPREAD_MEDIAN")
    expected_m0 = sum(counts) * NS / sum(durations)
    expected_rates = tuple((c + SHRINKAGE_SECONDS * expected_m0) / (d / NS + SHRINKAGE_SECONDS)
                           for c, d in zip(counts, durations))
    for actual, expected in zip((model.m0_rate_per_second, *rates), (expected_m0, *expected_rates)):
        if (type(actual) not in (int, float) or not isfinite(actual) or actual <= 0 or
                not isclose(actual, expected, rel_tol=1e-12, abs_tol=1e-15)):
            raise Abstain("PUBLIC_STATE_RATE_NOT_BOUND_TO_TRAINING_COUNTS")
    lengths = []
    for index, field in enumerate((model.train_source_world_keys, model.train_capture_sha256,
                                   model.train_feature_sha256)):
        pattern = r"[A-Za-z0-9_.:-]{1,128}" if index == 0 else r"[0-9a-f]{64}"
        if (type(field) is not tuple or not 1 <= len(field) <= 1000 or
                any(type(v) is not str or re.fullmatch(pattern, v) is None for v in field) or
                len(field) != len(set(field))):
            raise Abstain("INVALID_PUBLIC_STATE_TRAINING_SOURCE_BINDING")
        lengths.append(len(field))
    if len(set(lengths)) != 1:
        raise Abstain("UNRECONCILED_PUBLIC_STATE_TRAINING_SOURCE_BINDING")


def evaluate_public_state_intensity(model, case):
    validate_state_model(model)
    projected = project_state_case(case)
    if (projected.source_world_key in model.train_source_world_keys or
            projected.capture_sha256 in model.train_capture_sha256 or
            projected.feature_sha256 in model.train_feature_sha256):
        raise Abstain("TRAIN_EVALUATION_SOURCE_OR_REPLAY_OVERLAP")
    median = Fraction(model.median_spread_numerator, model.median_spread_denominator)
    counts, duration = _counts_and_durations(projected, median)
    m0 = model.m0_rate_per_second
    integral0 = m0 * (projected.end_ns - projected.start_ns) / NS
    integral1 = fsum(r * d / NS for r, d in zip(model.state_rates_per_second, duration))
    ll0 = len(projected.execution_times_ns) * log(m0) - integral0
    ll1 = fsum(n * log(r) for n, r in zip(counts, model.state_rates_per_second)) - integral1
    if any(not isfinite(x) for x in (integral0, integral1, ll0, ll1)):
        raise Abstain("NONFINITE_PUBLIC_STATE_LIKELIHOOD")
    return {
        "status": "DESCRIPTIVE_PUBLIC_STATE_INTENSITY_NOT_ROBOT_CALIBRATION",
        "unit": UNIT, "model_parameter_sha256": model.parameter_sha256,
        "full_public_capture_sha256": projected.capture_sha256,
        "model_feature_sha256": projected.feature_sha256,
        "source_world_key": projected.source_world_key,
        "source_label": projected.source_label,
        "analysis_execution_rows": projected.execution_rows,
        "analysis_execution_quantity": projected.execution_quantity,
        "analysis_unique_execution_ns": len(projected.execution_times_ns),
        "analysis_duration_ns": projected.end_ns - projected.start_ns,
        "source_coverage": "COMPLETE_CAUSAL_TIME_UNDER_OBSERVED_CAPTURE_NOT_EXTERNAL_ATTESTATION",
        "quote_lag_ns": LAG_NS, "maximum_quote_age_ns": MAX_QUOTE_AGE_NS,
        "per_state": [{"state": state, "train_cluster_count": nc, "train_duration_ns": nd,
                       "unobserved_in_training": nd == 0, "fixed_rate_per_second": rate,
                       "evaluation_cluster_count": ec, "evaluation_duration_ns": ed}
                      for state, nc, nd, rate, ec, ed in zip(
                          STATES, model.train_state_cluster_counts, model.train_state_durations_ns,
                          model.state_rates_per_second, counts, duration)],
        "m0_rate_per_second": m0,
        "m0_full_window_integral": integral0, "m1_full_window_integral": integral1,
        "m0_full_window_LL": ll0, "m1_full_window_LL": ll1, "m1_minus_m0_LL": ll1 - ll0,
        "full_elapsed_time_retained": True, "all_execution_clusters_retained": True,
        "independent_source_worlds_verified": False,
        "physical_owner_identity_known": False, "real_market_fdr_known": False,
        "raw_rows_or_private_ids_in_report": False,
    }
