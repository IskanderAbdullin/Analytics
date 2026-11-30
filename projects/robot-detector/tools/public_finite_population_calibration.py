"""Exact finite-seed-population bounds; no IID cohort pooling or market FDR."""
from __future__ import annotations

from fractions import Fraction
from math import comb, isfinite

from tools.public_intensity_rescaling import Abstain


def _size(value, *, lower=1, upper=2**63-1):
    if type(value) is not int or not lower <= value <= upper:
        raise ValueError("Invalid finite-population integer")
    return value


def _probability(value):
    if type(value) is not Fraction or not 0 < value < 1:
        raise ValueError("An exact probability strictly between zero and one is required")
    return value


def maximum_calibration_violation_bound(population_size, calibration_size, alpha=Fraction(1, 20)):
    m = _size(population_size, lower=2)
    n = _size(calibration_size, upper=m-1)
    alpha = _probability(alpha)
    k = (alpha.numerator * (m-n)) // alpha.denominator + 1
    return Fraction(comb(m-k, n), comb(m, n)) if m-k >= n else Fraction(0)


def hypergeometric_cdf(population_size, success_population, sample_size, observed):
    m = _size(population_size)
    k = _size(success_population, lower=0, upper=m)
    n = _size(sample_size, upper=m)
    if type(observed) is not int:
        raise ValueError("Integral observed count required")
    low, high = max(0, n-(m-k)), min(n, k)
    if observed < low:
        return Fraction(0)
    if observed >= high:
        return Fraction(1)
    numerator = sum(comb(k, x) * comb(m-k, n-x) for x in range(low, observed+1))
    return Fraction(numerator, comb(m, n))


def finite_population_interval(successes, sample_size, population_size, *, tail=Fraction(1, 40)):
    """Invert exact tails. tail=1/40 gives a central at-least-95% interval.

    The returned lower/upper endpoints with tail=1/20 are individually
    at-least-95% one-sided bounds, not a joint 95% interval.
    """
    m = _size(population_size)
    n = _size(sample_size, upper=m)
    x = _size(successes, lower=0, upper=n)
    tail = _probability(tail)
    if tail >= Fraction(1, 2):
        raise ValueError("Tail probability must be below one half")
    feasible_low, feasible_high = x, m-n+x
    if x == 0:
        lower = 0
    else:
        left, right = feasible_low, feasible_high
        while left < right:
            mid = (left+right)//2
            survival = 1-hypergeometric_cdf(m, mid, n, x-1)
            if survival >= tail:
                right = mid
            else:
                left = mid+1
        lower = left
    if x == n:
        upper = m
    else:
        left, right = feasible_low, feasible_high
        while left < right:
            mid = (left+right+1)//2
            if hypergeometric_cdf(m, mid, n, x) >= tail:
                left = mid
            else:
                right = mid-1
        upper = left
    return {"successes": x, "sample_size": n, "population_size": m,
            "lower_success_population": lower, "upper_success_population": upper,
            "lower_fraction": lower/m, "upper_fraction": upper/m,
            "tail_probability_numerator": tail.numerator, "tail_probability_denominator": tail.denominator,
            "method": "EXACT_HYPERGEOMETRIC_TAIL_INVERSION_WITHOUT_REPLACEMENT"}


def _finite_score(value):
    if type(value) not in (int, float) or not isfinite(value) or not 0 <= value <= 1e9:
        raise Abstain("INVALID_FINITE_CALIBRATION_SCORE")
    return float(value)


def calibrate_seed_block_maximum(rows, *, seeds, cohorts, population_size,
                                  alpha=Fraction(1, 20), delta=Fraction(1, 20)):
    if (type(seeds) not in (list, tuple) or not seeds or len(seeds) != len(set(seeds)) or
            any(type(s) is not int or s <= 0 for s in seeds) or
            type(cohorts) not in (list, tuple) or not cohorts or len(cohorts) != len(set(cohorts))):
        raise ValueError("Distinct registered seeds and cohorts required")
    if type(rows) is not list or len(rows) != len(seeds)*len(cohorts):
        raise Abstain("CALIBRATION_OUTCOME_MATRIX_INCOMPLETE")
    expected = {(s, c) for s in seeds for c in cohorts}
    actual = [(r.get("seed"), r.get("cohort")) for r in rows]
    if len(set(actual)) != len(actual) or set(actual) != expected:
        raise Abstain("CALIBRATION_OUTCOME_MATRIX_DRIFT")
    if any(r.get("phase") != "calibration" for r in rows):
        raise Abstain("CALIBRATION_EVALUATION_ROLE_LEAK")
    by_key = dict(zip(actual, rows))
    blocks = []
    for seed in seeds:
        values, failed = [], []
        for cohort in cohorts:
            row = by_key[seed, cohort]
            if row.get("status") == "SCORED":
                values.append(_finite_score(row.get("candidate_score")))
            elif row.get("status") in ("ABSTAIN", "FAILED"):
                failed.append(cohort)
            else:
                raise Abstain("UNKNOWN_CALIBRATION_OUTCOME_STATUS")
        blocks.append({"seed": seed, "positive_infinity": bool(failed),
                       "score": None if failed else max(values), "unscored_control_cohorts": failed})
    bound = maximum_calibration_violation_bound(population_size, len(seeds), alpha)
    delta = _probability(delta)
    if bound > delta:
        raise Abstain("CALIBRATION_SAMPLE_INSUFFICIENT_FOR_REGISTERED_BOUND")
    infinite = any(b["positive_infinity"] for b in blocks)
    return {
        "schema_version": "robot-detector-finite-population-seed-block-calibration-v1",
        "calibration_seed_blocks": len(seeds), "negative_cohorts_per_seed": list(cohorts),
        "population_size_before_calibration": population_size,
        "population_size_after_calibration": population_size-len(seeds),
        "threshold_positive_infinity": infinite,
        "threshold": None if infinite else max(b["score"] for b in blocks),
        "block_maxima": blocks,
        "strict_greater_than_threshold": True,
        "alpha": {"numerator": alpha.numerator, "denominator": alpha.denominator},
        "delta": {"numerator": delta.numerator, "denominator": delta.denominator},
        "exact_violation_bound": {"numerator": str(bound.numerator), "denominator": str(bound.denominator),
                                   "display_float": float(bound)},
        "scope": "FIXED_SIMULATOR_FINITE_SEED_POPULATION_NEGATIVE_BLOCK_RISK_ONLY",
        "real_market_fdr_known": False,
    }


def apply_seed_block_calibration(calibration, score):
    score = _finite_score(score)
    if (type(calibration) is not dict or calibration.get("schema_version") !=
            "robot-detector-finite-population-seed-block-calibration-v1" or
            calibration.get("strict_greater_than_threshold") is not True or
            type(calibration.get("threshold_positive_infinity")) is not bool):
        raise Abstain("INVALID_FROZEN_CALIBRATION")
    blocks = calibration.get("block_maxima")
    n = calibration.get("calibration_seed_blocks")
    if type(blocks) is not list or type(n) is not int or n != len(blocks) or n < 1:
        raise Abstain("INVALID_CALIBRATION_BLOCKS")
    finite, infinite = [], False
    for block in blocks:
        if type(block.get("positive_infinity")) is not bool:
            raise Abstain("INVALID_CALIBRATION_BLOCK")
        if block["positive_infinity"]:
            if block.get("score") is not None:
                raise Abstain("INVALID_CALIBRATION_INFINITY")
            infinite = True
        else:
            finite.append(_finite_score(block.get("score")))
    threshold = None if infinite else max(finite)
    if (calibration["threshold_positive_infinity"] != infinite or calibration.get("threshold") != threshold):
        raise Abstain("CALIBRATION_THRESHOLD_INCONSISTENT_WITH_BLOCKS")
    exceedances = sum(b["positive_infinity"] or b["score"] >= score for b in blocks)
    return {"candidate_score": score, "target_pattern_flagged": not infinite and score > threshold and score > 0,
            "upper_rank_numerator": 1+exceedances, "upper_rank_denominator": n+1,
            "upper_rank_value": (1+exceedances)/(n+1),
            "decision_scope": "REGISTERED_TARGET45S_SIMULATOR_ASSAY",
            "rank_is_real_market_probability": False}
