"""Train-only public marks and exact multi-cycle recurrence candidates.

This working score is not a calibrated alarm. Every phase, width and mark
selection must also be performed in an independently registered null study.
"""
from __future__ import annotations

from bisect import bisect_left
from collections import Counter
from dataclasses import asdict, dataclass, fields
from fractions import Fraction
from hashlib import sha256
import json
from math import isfinite
from pathlib import Path
import re

from tools.public_abides_capture import NS, midnight_ns, _unique_json_keys
from tools.public_abides_state_intensity import (
    _digest, _state_index, project_state_case, validate_state_model,
)
from tools.public_intensity_rescaling import Abstain
from tools.public_phase_concentration import (
    CircularExposure, PERIODS_NS, WIDTHS_NS, SCORE_TIE_ABSOLUTE,
    concentration_score, fold_exposure,
)

VOLUME_FILTERS = ("ALL", "AT_LEAST_TRAIN_Q90", "AT_LEAST_TRAIN_Q99", "GREATER_THAN_TRAIN_MAX")
SIDE_FILTERS = ("ANY", "BUY", "SELL")
MINIMUM_OCCUPIED_CYCLES = 4
LARGEST_CYCLE_FRACTION = (1, 2)
MARK_UNIT = "PUBLIC_EXACT_NS_CLUSTER_TOTAL_VOLUME_AND_AGGRESSOR_SIDE"


@dataclass(frozen=True)
class PublicClusterMark:
    time_ns: int
    quantity: int
    side: str


@dataclass(frozen=True)
class PublicMarkModel:
    unit: str
    q90_quantity: int
    q99_quantity: int
    maximum_quantity: int
    training_cluster_count: int
    state_model_parameter_sha256: str
    train_source_world_keys: tuple[str, ...]
    train_capture_sha256: tuple[str, ...]
    train_feature_sha256: tuple[str, ...]

    @property
    def parameter_sha256(self):
        return _digest(asdict(self))


def project_marked_case(case):
    projected = project_state_case(case)
    origin = midnight_ns(case.capture.simulation_date)
    grouped = {}
    for row in case.capture.executions:
        t = row.epoch_ns - origin
        if not projected.start_ns < t < projected.end_ns:
            continue
        if t not in grouped:
            grouped[t] = [0, set()]
        grouped[t][0] += row.quantity
        grouped[t][1].add(row.aggressor_side)
    marks = tuple(PublicClusterMark(t, quantity, next(iter(sides)) if len(sides) == 1 else "MIXED")
                  for t, (quantity, sides) in grouped.items())
    if (tuple(m.time_ns for m in marks) != projected.execution_times_ns or
            sum(m.quantity for m in marks) != projected.execution_quantity):
        raise Abstain("PUBLIC_CLUSTER_MARKS_DO_NOT_RECONCILE")
    return projected, marks


def validate_mark_model(model, state_model):
    validate_state_model(state_model)
    if type(model) is not PublicMarkModel or model.unit != MARK_UNIT:
        raise Abstain("INVALID_PUBLIC_MARK_MODEL")
    numbers = (model.q90_quantity, model.q99_quantity, model.maximum_quantity, model.training_cluster_count)
    if (any(type(x) is not int or not 1 <= x <= 10**24 for x in numbers) or
            not model.q90_quantity <= model.q99_quantity <= model.maximum_quantity or
            model.training_cluster_count > 100_000):
        raise Abstain("INVALID_PUBLIC_MARK_THRESHOLDS")
    if model.state_model_parameter_sha256 != state_model.parameter_sha256:
        raise Abstain("PUBLIC_MARK_STATE_MODEL_BINDING_MISMATCH")
    for key in ("train_source_world_keys", "train_capture_sha256", "train_feature_sha256"):
        if getattr(model, key) != getattr(state_model, key):
            raise Abstain("PUBLIC_MARK_TRAINING_SOURCE_BINDING_MISMATCH")


def fit_public_mark_model(state_model, cases):
    validate_state_model(state_model)
    if type(cases) not in (list, tuple) or not 1 <= len(cases) <= 1000:
        raise Abstain("MISSING_PUBLIC_MARK_TRAINING_CASES")
    projections, quantities = [], []
    for case in cases:
        projected, marks = project_marked_case(case)
        projections.append(projected)
        quantities.extend(m.quantity for m in marks)
    for target, source in (("train_source_world_keys", "source_world_key"),
                           ("train_capture_sha256", "capture_sha256"),
                           ("train_feature_sha256", "feature_sha256")):
        if tuple(getattr(p, source) for p in projections) != getattr(state_model, target):
            raise Abstain("PUBLIC_MARK_TRAINING_SOURCE_BINDING_MISMATCH")
    if not 1 <= len(quantities) <= 100_000:
        raise Abstain("MISSING_OR_EXCESSIVE_PUBLIC_TRAINING_MARKS")
    quantities.sort()
    n = len(quantities)
    model = PublicMarkModel(MARK_UNIT, quantities[(90 * n + 99) // 100 - 1],
                            quantities[(99 * n + 99) // 100 - 1], quantities[-1], n,
                            state_model.parameter_sha256, state_model.train_source_world_keys,
                            state_model.train_capture_sha256, state_model.train_feature_sha256)
    validate_mark_model(model, state_model)
    return model


def load_frozen_mark_model(path, *, expected_sha256, state_model):
    if type(expected_sha256) is not str or re.fullmatch(r"[0-9a-f]{64}", expected_sha256) is None:
        raise Abstain("EXPECTED_MARK_MODEL_DIGEST_REQUIRED")
    path = Path(path)
    if path.stat().st_size > 1_000_000:
        raise Abstain("MARK_MODEL_FILE_TOO_LARGE")
    raw = path.read_bytes()
    if sha256(raw).hexdigest() != expected_sha256:
        raise Abstain("FROZEN_MARK_MODEL_CHECKSUM_MISMATCH")
    data = json.loads(raw, object_pairs_hook=_unique_json_keys)
    if type(data) is not dict or set(data) != {f.name for f in fields(PublicMarkModel)}:
        raise Abstain("UNKNOWN_OR_MISSING_MARK_MODEL_FIELDS")
    for key in ("train_source_world_keys", "train_capture_sha256", "train_feature_sha256"):
        if type(data[key]) is not list or not 1 <= len(data[key]) <= 1000:
            raise Abstain("INVALID_MARK_MODEL_TRAINING_ARRAY")
        data[key] = tuple(data[key])
    model = PublicMarkModel(**data)
    validate_mark_model(model, state_model)
    if model.parameter_sha256 != expected_sha256:
        raise Abstain("MARK_MODEL_BYTES_NOT_CANONICAL")
    return model


def mark_strata(model, marks):
    result = []
    for volume in VOLUME_FILTERS:
        for side in SIDE_FILTERS:
            chosen = tuple(m.time_ns for m in marks if
                           (side == "ANY" or m.side == side) and
                           (volume == "ALL" or
                            volume == "AT_LEAST_TRAIN_Q90" and m.quantity >= model.q90_quantity or
                            volume == "AT_LEAST_TRAIN_Q99" and m.quantity >= model.q99_quantity or
                            volume == "GREATER_THAN_TRAIN_MAX" and m.quantity > model.maximum_quantity))
            result.append((volume + ":" + side, chosen))
    return result


def exact_recurrent_phase_search(exposure, event_times_ns, *, width_ns, required_score=None):
    """Maximize only phases satisfying the predeclared cycle constraints.

    On intervals between event boundaries, the same clusters occupy the same
    pulse cycles. The constraint is constant and pulse mass is linear between
    exposure kinks, so the same finite endpoint set remains exact.
    """
    if type(exposure) is not CircularExposure:
        raise ValueError("Typed folded exposure required")
    p = exposure.period_ns
    if type(width_ns) is not int or not 0 < width_ns < p:
        raise ValueError("Pulse width must be strictly inside the period")
    if type(event_times_ns) not in (list, tuple) or len(event_times_ns) > 100_000:
        raise ValueError("Bounded exact execution cluster array required")
    previous = None
    for t in event_times_ns:
        if (type(t) is not int or not exposure.observation_start_ns < t < exposure.observation_end_ns or
                previous is not None and t <= previous):
            raise ValueError("Execution clusters must be unique, ordered and strictly inside the interval")
        previous = t
    if required_score is not None and (type(required_score) not in (float, int) or not isfinite(required_score)):
        raise ValueError("Invalid global score floor")
    ordered = sorted((t % p, t) for t in event_times_ns)
    circular = ordered + [(r + p, t) for r, t in ordered]
    residues = [r for r, _ in circular]
    phases = {0, p - 1}
    for r, _ in ordered:
        phases.update((r, (r + 1) % p, (r - width_ns) % p, (r - width_ns + 1) % p))
    for b in exposure.breaks[:-1]:
        phases.update((b, (b - width_ns) % p))
    evaluated = []
    eligible_count = 0
    for phase in sorted(phases):
        left, right = bisect_left(residues, phase), bisect_left(residues, phase + width_ns)
        count = right - left
        occupied = Counter((t - phase) // p for _, t in circular[left:right])
        largest = max(occupied.values(), default=0)
        eligible = len(occupied) >= MINIMUM_OCCUPIED_CYCLES and largest * 2 <= count
        eligible_count += eligible
        mass = exposure.pulse_mass(phase, width_ns)
        score = concentration_score(count, len(ordered), mass, exposure.total_mass) if eligible else 0.0
        evaluated.append((score, phase, count, mass, len(occupied), largest, eligible))
    maximum = max(r[0] for r in evaluated)
    floor = maximum - SCORE_TIE_ABSOLUTE if required_score is None else required_score
    if floor > maximum:
        raise ValueError("Requested global score floor exceeds this search maximum")
    score, phase, count, mass, occupied, largest, eligible = next(r for r in evaluated if r[0] >= floor)
    status = ("NO_MARKED_EVENTS" if not ordered else "INSUFFICIENT_RECURRENT_SUPPORT" if not eligible_count
              else "NO_POSITIVE_RECURRENT_CONCENTRATION" if maximum == 0 else "RECURRENT_PHASE_CANDIDATE")
    return {
        "period_ns": p, "width_ns": width_ns, "phase_ns": phase,
        "working_recurrence_score": maximum, "selected_phase_working_score": score,
        "status": status, "selected_phase_satisfies_recurrence": eligible,
        "pulse_cluster_count": count, "total_cluster_count": len(ordered),
        "baseline_exposure_fraction": mass / exposure.total_mass,
        "conditional_expected_pulse_clusters": len(ordered) * mass / exposure.total_mass,
        "occupied_pulse_cycle_count": occupied, "largest_pulse_cycle_cluster_count": largest,
        "largest_pulse_cycle_cluster_share": largest / count if count else None,
        "distinct_integer_candidate_phases_evaluated": len(phases),
        "candidate_phases_with_recurrent_support": eligible_count,
        "phase_domain_integer_nanoseconds": p,
        "optimized_by_exact_count_and_exposure_breakpoints": True,
    }


def scan_public_marked_recurrence(state_model, mark_model, case, *, periods_ns=PERIODS_NS, widths_ns=WIDTHS_NS):
    validate_mark_model(mark_model, state_model)
    projected, marks = project_marked_case(case)
    if (projected.source_world_key in state_model.train_source_world_keys or
            projected.capture_sha256 in state_model.train_capture_sha256 or
            projected.feature_sha256 in state_model.train_feature_sha256):
        raise Abstain("TRAIN_EVALUATION_SOURCE_OR_REPLAY_OVERLAP")
    for values in (periods_ns, widths_ns):
        if (type(values) not in (list, tuple) or not values or len(values) > 100 or
                any(type(x) is not int or x <= 0 for x in values) or list(values) != sorted(set(values))):
            raise ValueError("Distinct ordered bounded period/width family required")
    if max(widths_ns) >= min(periods_ns):
        raise ValueError("Every pulse width must be smaller than every period")
    median = Fraction(state_model.median_spread_numerator, state_model.median_spread_denominator)
    segments = [(s.start_ns, s.end_ns, state_model.state_rates_per_second[_state_index(s, median)])
                for s in projected.segments]
    strata = mark_strata(mark_model, marks)
    period_results = []
    for period in periods_ns:
        exposure = fold_exposure(segments, period_ns=period)
        # Identical selected timestamp tuples reuse the exact calculation, while
        # every named stratum is still retained in the report.
        cache, rows = {}, []
        for index, (label, times) in enumerate(strata):
            if times not in cache:
                cache[times] = [exact_recurrent_phase_search(exposure, times, width_ns=w) for w in widths_ns]
            rows.append({"stratum_index": index, "stratum": label, "selected_cluster_count": len(times),
                         "width_results": cache[times]})
        options = [(w["working_recurrence_score"], w["width_ns"], r["stratum_index"], w)
                   for r in rows for w in r["width_results"]]
        maximum = max(o[0] for o in options)
        selected = min((o for o in options if maximum - o[0] <= SCORE_TIE_ABSOLUTE), key=lambda o: (o[1], o[2]))
        _, width, index, result = selected
        # Select phase against the global maximum, preventing a doubled tie
        # tolerance across width/stratum and then phase selection.
        if maximum - result["selected_phase_working_score"] > SCORE_TIE_ABSOLUTE:
            result = exact_recurrent_phase_search(exposure, strata[index][1], width_ns=width,
                                                   required_score=maximum - SCORE_TIE_ABSOLUTE)
        period_results.append({"period_ns": period, "working_recurrence_score": maximum,
                               "selected_stratum": strata[index][0], "selected_stratum_index": index,
                               "selected_result": result, "stratum_results": rows})
    return {
        "status": "DESCRIPTIVE_MARKED_RECURRENCE_NOT_CALIBRATED_ALARM",
        "state_model_parameter_sha256": state_model.parameter_sha256,
        "mark_model_parameter_sha256": mark_model.parameter_sha256,
        "source_world_key": projected.source_world_key, "source_label": projected.source_label,
        "full_public_capture_sha256": projected.capture_sha256,
        "state_feature_sha256": projected.feature_sha256,
        "marked_feature_sha256": _digest({"state_feature_sha256": projected.feature_sha256,
                                            "cluster_marks": [asdict(m) for m in marks]}),
        "analysis_duration_ns": projected.end_ns - projected.start_ns,
        "analysis_execution_rows": projected.execution_rows,
        "analysis_execution_quantity": projected.execution_quantity,
        "analysis_unique_execution_ns": len(marks),
        "mixed_aggressor_side_clusters": sum(m.side == "MIXED" for m in marks),
        "period_results": period_results,
        "all_registered_mark_period_width_results_retained": True,
        "minimum_occupied_pulse_cycles": MINIMUM_OCCUPIED_CYCLES,
        "maximum_largest_pulse_cycle_fraction": {"numerator": 1, "denominator": 2},
        "score_tie_absolute_tolerance": SCORE_TIE_ABSOLUTE,
        "mark_cutoffs_or_state_model_refitted": False,
        "mark_strata_share_true_intensity_shape_established": False,
        "all_selection_requires_source_empirical_null_calibration": True,
        "calibrated_p_value_or_alarm_available": False,
        "physical_owner_identity_known": False, "real_market_fdr_known": False,
    }
