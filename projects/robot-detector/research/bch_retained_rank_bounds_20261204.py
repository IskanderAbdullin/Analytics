"""Retrospective rank bounds from eight-control median/max, no new source data."""
from itertools import combinations_with_replacement
import json
from pathlib import Path
import sys


def rank_bounds(y, median, maximum, eligible):
    """Sharp min/max number of controls >= y, given 8 integer controls."""
    if any(type(v) is not int for v in (y, maximum, eligible)):
        raise ValueError("counts must be integers")
    if type(median) not in (int, float) or not (0 <= median <= maximum <= eligible) or not (0 <= y <= eligible):
        raise ValueError("invalid count range")
    k = 2 * median
    if int(k) != k:
        raise ValueError("median must be an integer or half-integer")
    candidates = []
    for a in range(maximum + 1):
        b = int(k) - a
        if not a <= b <= maximum:
            continue
        lower = (0, 0, 0, a, b, b, b, maximum)
        upper = (a, a, a, a, b, maximum, maximum, maximum)
        candidates.append((sum(v >= y for v in lower), sum(v >= y for v in upper)))
    if not candidates:
        raise ValueError("inconsistent median/max")
    return min(x[0] for x in candidates), max(x[1] for x in candidates)


def exhaustive_check():
    n = 0
    for maximum in range(4):
        groups = {}
        for prefix in combinations_with_replacement(range(maximum + 1), 7):
            x = prefix + (maximum,)
            median = (x[3] + x[4]) / 2
            for y in range(5):
                groups.setdefault((median, y), []).append(sum(v >= y for v in x))
        for (median, y), counts in groups.items():
            assert rank_bounds(y, median, maximum, 4) == (min(counts), max(counts))
            n += 1
    return n


def audit(data):
    cases = data["cases"]
    if len(cases) != 4 or len({c["day"] for c in cases}) != 4:
        raise ValueError("expected four distinct dates")
    rows = []
    for case in cases:
        phases = case["clock_phases"]
        if sorted(p["origin_seconds"] for p in phases) != [0, 10, 20]:
            raise ValueError("expected exactly the frozen three origins")
        for p in phases:
            y, m, M, N = (p[k] for k in ("one_sided_ge5", "strong_null_ge5_median", "strong_null_ge5_max", "eligible_ge5"))
            if N <= 0:
                raise ValueError("empty eligible denominator")
            lo, hi = rank_bounds(y, m, M, N)
            if (y > M) != (lo == hi == 0):
                raise AssertionError("strict envelope/rank inconsistency")
            if p["above_all_eight_strong_controls"] is not (y > M):
                raise ValueError("retained envelope flag disagrees")
            rows.append(dict(day=case["day"], phase=p["origin_seconds"], eligible=N,
                             observed=y, median=m, maximum=M, margin=y-M,
                             rate_pp=round(100*(y-M)/N, 6), rank_count_min=lo, rank_count_max=hi))
    return rows


def main():
    rows = audit(json.loads(Path(sys.argv[1]).read_text(encoding="utf-8")))
    print(json.dumps({"exhaustive_groups": exhaustive_check(), "rows": rows}, indent=2))


if __name__ == "__main__":
    main()
