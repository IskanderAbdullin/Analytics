"""Exact integer-phase concentration search against fixed public-state exposure.

The working likelihood is a descriptive score. Phase/width optimization must
also be performed on calibration controls; this module emits no p-values.
"""
from __future__ import annotations

from bisect import bisect_left, bisect_right
from collections import Counter, defaultdict
from dataclasses import dataclass, fields
from fractions import Fraction
from hashlib import sha256
import json
from math import fsum, isfinite, log1p
from pathlib import Path
import re

from tools.public_abides_capture import NS, _unique_json_keys
from tools.public_abides_state_intensity import (
    PublicStateIntensity, _state_index, project_state_case, validate_state_model,
)
from tools.public_intensity_rescaling import Abstain

PERIODS_NS = tuple(p * NS for p in (5, 10, 15, 20, 30, 45, 60))
WIDTHS_NS = tuple(w * 1_000_000 for w in (1, 10, 100, 250, 500))
SCORE_TIE_ABSOLUTE = 1e-12


def load_frozen_state_model(path, *, expected_sha256):
    if type(expected_sha256) is not str or re.fullmatch(r"[0-9a-f]{64}", expected_sha256) is None:
        raise Abstain("EXPECTED_MODEL_DIGEST_REQUIRED")
    path = Path(path)
    if path.stat().st_size > 1_000_000:
        raise Abstain("MODEL_FILE_TOO_LARGE")
    raw = path.read_bytes()
    if sha256(raw).hexdigest() != expected_sha256:
        raise Abstain("FROZEN_MODEL_CHECKSUM_MISMATCH")
    data = json.loads(raw, object_pairs_hook=_unique_json_keys)
    if type(data) is not dict or set(data) != {f.name for f in fields(PublicStateIntensity)}:
        raise Abstain("UNKNOWN_OR_MISSING_MODEL_FIELDS")
    arrays = ("states", "state_rates_per_second", "train_state_cluster_counts", "train_state_durations_ns",
              "train_source_world_keys", "train_capture_sha256", "train_feature_sha256")
    for name in arrays:
        if type(data[name]) is not list or len(data[name]) > 1000:
            raise Abstain("INVALID_FROZEN_MODEL_ARRAY")
        data[name] = tuple(data[name])
    model = PublicStateIntensity(**data)
    validate_state_model(model)
    if model.parameter_sha256 != expected_sha256:
        raise Abstain("MODEL_BYTES_NOT_CANONICAL")
    return model


@dataclass(frozen=True)
class CircularExposure:
    period_ns: int
    observation_start_ns: int
    observation_end_ns: int
    breaks: tuple[int, ...]
    weights: tuple[int, ...]
    prefix_mass: tuple[int, ...]
    weight_denominator: int

    @property
    def total_mass(self):
        return self.prefix_mass[-1]

    def prefix_at(self, phase):
        if phase == self.period_ns:
            return self.total_mass
        index = bisect_right(self.breaks, phase) - 1
        return self.prefix_mass[index] + self.weights[index] * (phase - self.breaks[index])

    def pulse_mass(self, phase, width):
        if (type(phase) is not int or not 0 <= phase < self.period_ns or
                type(width) is not int or not 0 < width < self.period_ns):
            raise ValueError("Invalid circular phase or width")
        stop = phase + width
        if stop <= self.period_ns:
            return self.prefix_at(stop) - self.prefix_at(phase)
        return self.total_mass - self.prefix_at(phase) + self.prefix_at(stop - self.period_ns)


def fold_exposure(segments, *, period_ns):
    """Fold contiguous (start_ns, end_ns, fixed_rate) segments without rounding.

    Binary floating-point rates are converted to their exact integer ratios.
    Their denominators are powers of two, so a common integer scale gives exact
    prefix mass and avoids subtracting large floating-point cumulative values.
    """
    if (type(period_ns) is not int or period_ns <= 1 or type(segments) not in (list, tuple)
            or not 1 <= len(segments) <= 100_000):
        raise ValueError("Invalid period or source exposure segments")
    checked, denominator, previous = [], 1, None
    for segment in segments:
        if type(segment) not in (list, tuple) or len(segment) != 3:
            raise ValueError("Malformed source exposure segment")
        left, right, rate = segment
        if (type(left) is not int or type(right) is not int or left < 0 or left >= right or
                (previous is not None and left != previous) or type(rate) not in (int, float)):
            raise ValueError("Source exposure must be contiguous with valid fixed rates")
        try:
            rate = float(rate)
        except (OverflowError, ValueError) as exc:
            raise ValueError("Nonfinite source exposure rate") from exc
        if not isfinite(rate) or rate <= 0:
            raise ValueError("Nonpositive or nonfinite source exposure rate")
        numerator, den = rate.as_integer_ratio()
        denominator = max(denominator, den)
        checked.append((left, right, numerator, den))
        previous = right
    start, end = checked[0][0], checked[-1][1]
    if period_ns > end - start:
        raise ValueError("At least one complete observation period is required")
    deltas = defaultdict(int)
    deltas[0] = deltas[period_ns] = 0
    base = total_direct = 0
    for left, right, numerator, den in checked:
        weight = numerator * (denominator // den)
        complete, remaining = divmod(right - left, period_ns)
        base += complete * weight
        total_direct += (right - left) * weight
        if remaining:
            a = left % period_ns
            b = a + remaining
            deltas[a] += weight
            if b <= period_ns:
                deltas[b] -= weight
            else:
                deltas[period_ns] -= weight
                deltas[0] += weight
                deltas[b - period_ns] -= weight
    breaks = tuple(sorted(deltas))
    level, weights, prefix = base, [], [0]
    for a, b in zip(breaks, breaks[1:]):
        level += deltas[a]
        if level <= 0:
            raise ValueError("Folded full-period exposure unexpectedly has a gap")
        weights.append(level)
        prefix.append(prefix[-1] + level * (b - a))
    if prefix[-1] != total_direct:
        raise ValueError("Folded exposure does not conserve source-time mass")
    return CircularExposure(period_ns, start, end, breaks, tuple(weights), tuple(prefix), denominator)


def concentration_score(event_count, total_count, pulse_mass, total_mass):
    """One-sided profiled Poisson working deviance; no significance mapping."""
    if (any(type(x) is not int for x in (event_count, total_count, pulse_mass, total_mass)) or
            not 0 <= event_count <= total_count <= 100_000 or not 0 < pulse_mass < total_mass):
        raise ValueError("Invalid bounded concentration counts or exposure")
    delta = event_count * total_mass - total_count * pulse_mass
    if total_count == 0 or delta <= 0:
        return 0.0
    # log1p keeps the small positive deviance stable close to the null fraction.
    try:
        first = event_count * log1p(delta / (total_count * pulse_mass))
        second = ((total_count - event_count) * log1p(
            -delta / (total_count * (total_mass - pulse_mass)))) if event_count < total_count else 0.0
        value = 2 * fsum((first, second))
    except (OverflowError, ValueError, ZeroDivisionError) as exc:
        raise Abstain("NONFINITE_PHASE_CONCENTRATION_SCORE") from exc
    if not isfinite(value) or value < -SCORE_TIE_ABSOLUTE:
        raise Abstain("INVALID_PHASE_CONCENTRATION_SCORE")
    return max(0.0, value)


def exact_phase_search(exposure, event_times_ns, *, width_ns):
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
                (previous is not None and t <= previous)):
            raise ValueError("Execution clusters must be unique, ordered and strictly inside the interval")
        previous = t
    residues = sorted(t % p for t in event_times_ns)
    circular = residues + [t + p for t in residues]
    phases = {0, p - 1}
    # Count changes occur at the integer positions immediately after an event
    # crosses either half-open boundary; include both sides of every jump.
    for r in residues:
        phases.update((r, (r + 1) % p, (r - width_ns) % p, (r - width_ns + 1) % p))
    # Between these exposure kinks, pulse mass is linear in phase. With the
    # event count fixed, upper-tail deviance is maximized at minimum mass.
    for b in exposure.breaks[:-1]:
        phases.update((b, (b - width_ns) % p))
    evaluated = []
    for phase in sorted(phases):
        count = bisect_left(circular, phase + width_ns) - bisect_left(circular, phase)
        mass = exposure.pulse_mass(phase, width_ns)
        score = concentration_score(count, len(residues), mass, exposure.total_mass)
        evaluated.append((score, phase, count, mass))
    score = max(x[0] for x in evaluated)
    selected_score, phase, count, mass = next(
        x for x in evaluated if score - x[0] <= SCORE_TIE_ABSOLUTE)
    occupied = Counter((t - phase) // p for t in event_times_ns if (t - phase) % p < width_ns)
    first_cycle = (exposure.observation_start_ns - width_ns - phase) // p + 1
    last_cycle = (exposure.observation_end_ns - 1 - phase) // p
    return {
        "period_ns": p, "width_ns": width_ns, "phase_ns": phase,
        "working_concentration_score": score,
        "selected_phase_working_score": selected_score,
        "pulse_cluster_count": count, "total_cluster_count": len(residues),
        "baseline_exposure_fraction": mass / exposure.total_mass,
        "conditional_expected_pulse_clusters": len(residues) * mass / exposure.total_mass,
        "distinct_integer_candidate_phases_evaluated": len(phases),
        "phase_domain_integer_nanoseconds": p,
        "optimized_by_exact_count_and_exposure_breakpoints": True,
        "pulse_cycles_with_observed_exposure": last_cycle - first_cycle + 1,
        "occupied_pulse_cycle_count": len(occupied),
        "largest_pulse_cycle_cluster_count": max(occupied.values(), default=0),
        "largest_pulse_cycle_cluster_share": max(occupied.values()) / count if count else None,
        "concentration_alone_proves_recurrence": False,
        "score_tie_absolute_tolerance": SCORE_TIE_ABSOLUTE,
    }


def scan_public_phase_concentration(model, case, *, periods_ns=PERIODS_NS, widths_ns=WIDTHS_NS):
    validate_state_model(model)
    projected = project_state_case(case)
    if (projected.source_world_key in model.train_source_world_keys or
            projected.capture_sha256 in model.train_capture_sha256 or
            projected.feature_sha256 in model.train_feature_sha256):
        raise Abstain("TRAIN_EVALUATION_SOURCE_OR_REPLAY_OVERLAP")
    for values in (periods_ns, widths_ns):
        if (type(values) not in (list, tuple) or not values or len(values) > 100 or
                any(type(x) is not int or x <= 0 for x in values) or
                list(values) != sorted(set(values))):
            raise ValueError("Distinct ordered bounded period/width family required")
    if max(widths_ns) >= min(periods_ns):
        raise ValueError("Every pulse width must be smaller than every period")
    median = Fraction(model.median_spread_numerator, model.median_spread_denominator)
    segments = [(s.start_ns, s.end_ns, model.state_rates_per_second[_state_index(s, median)])
                for s in projected.segments]
    results = []
    for period in periods_ns:
        exposure = fold_exposure(segments, period_ns=period)
        widths = [exact_phase_search(exposure, projected.execution_times_ns, width_ns=width)
                  for width in widths_ns]
        maximum = max(x["working_concentration_score"] for x in widths)
        best = next(x for x in widths if maximum - x["working_concentration_score"] <= SCORE_TIE_ABSOLUTE)
        results.append({"period_ns": period, "best_width_ns": best["width_ns"],
                        "best_phase_ns": best["phase_ns"],
                        "working_concentration_score": maximum,
                        "occupied_pulse_cycle_count_at_selected_phase": best["occupied_pulse_cycle_count"],
                        "width_results": widths})
    return {
        "status": "DESCRIPTIVE_PHASE_CONCENTRATION_NOT_CALIBRATED_ALARM",
        "model_parameter_sha256": model.parameter_sha256,
        "full_public_capture_sha256": projected.capture_sha256,
        "model_feature_sha256": projected.feature_sha256,
        "source_world_key": projected.source_world_key,
        "source_label": projected.source_label,
        "analysis_duration_ns": projected.end_ns - projected.start_ns,
        "analysis_execution_rows": projected.execution_rows,
        "analysis_execution_quantity": projected.execution_quantity,
        "analysis_unique_execution_ns": len(projected.execution_times_ns),
        "period_results": results,
        "all_registered_period_width_results_retained": True,
        "frozen_relative_state_intensities_refitted": False,
        "total_event_count_conditioned_out": True,
        "phase_and_width_selection_must_be_repeated_in_null_calibration": True,
        "one_burst_can_also_concentrate_phase": True,
        "independent_source_worlds_verified": False,
        "calibrated_p_value_or_alarm_available": False,
        "real_market_fdr_known": False, "physical_owner_identity_known": False,
        "raw_rows_or_private_ids_exported": False,
    }
