"""Retrospective arithmetic diagnostic; never re-label or impute frozen cases."""
import hashlib
import json
from collections import Counter
from fractions import Fraction
from math import comb
from pathlib import Path

SUMMARY = Path(__file__).resolve().parents[1] / "fixtures/public_recurrence_source_study_20261130/summary.json"
SUMMARY_SHA256 = "0a6ed4f435673c8ed1d562b5d4c90d645e63dc6d35c2e1e74717b3781d84fd3f"


def risk_bound(m, n):
    k = (m - n) // 20 + 1
    return Fraction(comb(m - k, n), comb(m, n))


def main():
    raw = SUMMARY.read_bytes()
    if hashlib.sha256(raw).hexdigest() != SUMMARY_SHA256:
        raise ValueError("Frozen summary hash mismatch")
    summary = json.loads(raw)
    c = summary["calibration"]
    e = summary["evaluation"]["cohort_outcomes"]
    blocks = c["block_maxima"]
    m = c["population_size_before_calibration"]
    missing = Counter(cohort for b in blocks for cohort in b["unscored_control_cohorts"])
    hist = Counter(len(b["unscored_control_cohorts"]) for b in blocks)
    deficits = {r["cohort"]: max(0, 57 - r["scored"]) for r in e}
    n_missing = sum(missing.values())
    fixed = "fixed_20s_noise_hard_negative"
    residual = sum(any(cohort != fixed for cohort in b["unscored_control_cohorts"]) for b in blocks)
    results = {n: risk_bound(m, n) for n in (4, 54, 58, 59)}
    checks = [
        len(blocks) == 59,
        sum(b["positive_infinity"] for b in blocks) == 55,
        all(b["positive_infinity"] == bool(b["unscored_control_cohorts"]) for b in blocks),
        n_missing == 58,
        hist == {0: 4, 1: 52, 2: 3},
        sum(r["abstained"] for r in e) == 85,
        sum(deficits.values()) == 68,
        results[4] > Fraction(1, 20) and results[58] > Fraction(1, 20) >= results[59],
        n_missing + sum(r["abstained"] for r in e) == 143,
        missing[fixed] == 53 and residual == 5,
    ]
    if not all(checks):
        raise ValueError("Frozen diagnostic checks failed: " + repr(checks))
    result = dict(
        checks_passed=len(checks),
        summary_sha256=SUMMARY_SHA256,
        calibration_missing_rows=n_missing,
        calibration_missing_by_cohort=dict(missing),
        calibration_block_missingness_histogram=dict(hist),
        residual_incomplete_blocks_after_hypothetical_fixed20_coverage=residual,
        evaluation_coverage_deficits=deficits,
        minimum_necessary_status_improvements=n_missing+sum(deficits.values()),
        exact_risk_bounds={n: {"value": float(b), "passes": b <= Fraction(1, 20)}
                           for n, b in results.items()},
        original_study_changed=False,
        new_source_runs=0,
        real_market_fdr_known=False,
    )
    print(json.dumps(result, sort_keys=True, indent=2))


if __name__ == "__main__":
    main()
