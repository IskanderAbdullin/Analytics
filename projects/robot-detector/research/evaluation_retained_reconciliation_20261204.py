"""Independent read-only reconciliation of the retained 2026-11-30 study.

No source simulator, broker access, score-generation verification, or release claim.
Run with Python 3.11+ from any working directory.
"""
import hashlib
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BUNDLE = ROOT / "fixtures/public_recurrence_source_study_20261130"
PLAN = ROOT / "research/public_recurrence_source_study_precommit_20261130.json"
ADDENDUM = ROOT / "research/public_recurrence_source_study_execution_addendum_20261130.json"
INDEX_SHA = "0aeeaca791d52bf6146d3df6d370ea52a5d3fa14718df5ff1466492efc61613d"
PLAN_SHA = "85b8a6f035efe1f1d5484c320ef74b7708574a7e6cd2a26d95b5bc63bc2bcee1"
ADDENDUM_SHA = "fb7d90f01c7e2e5b2ca09644b4e02396c9d4cc371328235ef24e14d41d96bb0c"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def load(path, digest, size=None):
    raw = path.read_bytes()
    require(size is None or len(raw) == size, "size mismatch: " + path.name)
    require(hashlib.sha256(raw).hexdigest() == digest, "hash mismatch: " + path.name)
    return json.loads(raw)


def finite(x):
    return type(x) in (int, float) and 0 <= x <= 1e9 and math.isfinite(x)


def matrix(rows, seeds, cohorts, phase, prefix, source_commit):
    expected = {(s, c): f"{prefix}-{i:03d}-{c}"
                for i, s in enumerate(seeds, 1) for c in cohorts}
    require(len(rows) == len(expected), "matrix cardinality")
    found = {}
    for row in rows:
        key = (row["seed"], row["cohort"])
        require(type(row["seed"]) is int and key in expected and key not in found
                and row["case_id"] == expected[key] and row["phase"] == phase,
                "matrix allocation")
        require(row["code_commit"] == source_commit and row["source_plan_sha256"] == PLAN_SHA
                and row["execution_addendum_sha256"] == ADDENDUM_SHA, "source binding")
        require(row["status"] in ("SCORED", "ABSTAIN", "FAILED"), "unknown status")
        if row["status"] == "SCORED":
            require(finite(row["candidate_score"]) and
                    row["score"]["candidate_score"] == row["candidate_score"], "score binding")
        else:
            require("candidate_score" not in row and "decision" not in row,
                    "unscored row has score/decision")
        found[key] = row
    return found


def decision(score, blocks):
    require(finite(score), "invalid score")
    infinite = any(b["positive_infinity"] for b in blocks)
    threshold = None if infinite else max(b["score"] for b in blocks)
    rank = 1 + sum(b["positive_infinity"] or b["score"] >= score for b in blocks)
    return not infinite and score > threshold and score > 0, rank, len(blocks) + 1


def zero_upper(population, n, tail_den):
    """Exact inversion only for the observed zero-count endpoints."""
    denominator = math.comb(population, n)
    left, right = 0, population - n
    def accepted(k):
        return tail_den * math.comb(population - k, n) >= denominator
    while left < right:
        mid = (left + right + 1) // 2
        if accepted(mid):
            left = mid
        else:
            right = mid - 1
    require(accepted(left) and not accepted(left + 1), "integer boundary")
    return left


def verify():
    idx = load(BUNDLE / "index.json", INDEX_SHA)
    p = load(PLAN, PLAN_SHA)
    load(ADDENDUM, ADDENDUM_SHA)
    files = {f["path"]: load(BUNDLE / f["path"], f["sha256"], f["bytes"])
             for f in idx["files"]
             if f["path"] == "summary.json" or
             f["path"].startswith(("calibration_outcomes-", "evaluation_outcomes-"))}
    require(len(files) == 15, "member count")
    summary = files["summary.json"]
    cal = [r for k, v in sorted(files.items()) if k.startswith("calibration") for r in v]
    ev = [r for k, v in sorted(files.items()) if k.startswith("evaluation") for r in v]
    neg, pos = p["negative_cohorts"], p["positive_cohorts"]
    cohorts = neg + pos
    cs, es = p["allocation"]["calibration_seeds"], p["allocation"]["evaluation_seeds"]
    require((len(cs), len(es), len(neg), len(pos), len(set(cs + es))) ==
            (59, 60, 4, 3, 119), "protocol counts")
    code = idx["source_code_commit"]
    cm = matrix(cal, cs, neg, "calibration", "cal", code)
    em = matrix(ev, es, cohorts, "evaluation", "eval", code)
    blocks = []
    for s in cs:
        rows = [cm[s, c] for c in neg]
        bad = [r["cohort"] for r in rows if r["status"] != "SCORED"]
        blocks.append(dict(seed=s, positive_infinity=bool(bad),
                           score=None if bad else max(r["candidate_score"] for r in rows),
                           unscored_control_cohorts=bad))
    calibration = summary["calibration"]
    require(blocks == calibration["block_maxima"], "calibration maxima")
    infinite = any(b["positive_infinity"] for b in blocks)
    threshold = None if infinite else max(b["score"] for b in blocks)
    require(calibration["threshold_positive_infinity"] is infinite and
            calibration["threshold"] == threshold, "threshold")
    ranks, flags = {}, {}
    for row in ev:
        flag = False
        if row["status"] == "SCORED":
            flag, rank, denom = decision(row["candidate_score"], blocks)
            require(row["calibration_sha256"] == summary["calibration_sha256"], "calibration reference")
            require(row["decision"] == dict(
                candidate_score=row["candidate_score"], target_pattern_flagged=flag,
                upper_rank_numerator=rank, upper_rank_denominator=denom,
                upper_rank_value=rank/denom, rank_is_real_market_probability=False,
                decision_scope="REGISTERED_TARGET45S_SIMULATOR_ASSAY"), "decision/rank")
            ranks[rank] = ranks.get(rank, 0) + 1
        flags[row["seed"], row["cohort"]] = flag
    pop = p["allocation"]["population_size"] - len(cs)
    n = len(es)
    central, one = zero_upper(pop, n, 40), zero_upper(pop, n, 20)

    def endpoint(item, count):
        require(count == 0 and item["count"] == 0 and
                item["denominator_seed_blocks"] == n and item["fraction"] == 0, "incidence")
        for name, d, u in (("central_95_percent", 40, central),
                           ("individual_one_sided_95_percent_bounds", 20, one)):
            require(item[name] == dict(
                successes=0, sample_size=n, population_size=pop,
                lower_success_population=0, upper_success_population=u,
                lower_fraction=0, upper_fraction=u/pop, tail_probability_numerator=1,
                tail_probability_denominator=d,
                method="EXACT_HYPERGEOMETRIC_TAIL_INVERSION_WITHOUT_REPLACEMENT"), "bounds")

    counts = []
    for c, stored in zip(cohorts, summary["evaluation"]["cohort_outcomes"], strict=True):
        rows = [em[s, c] for s in es]
        scored, abstained, failed = (sum(r["status"] == status for r in rows)
                                    for status in ("SCORED", "ABSTAIN", "FAILED"))
        visible = sum(r.get("posthoc_source_accounting", {}).get(
            "controlled_execution_clusters_analysis_window", 0) > 0 for r in rows)
        alarms = sum(flags[s, c] for s in es)
        require((stored["cohort"], stored["scored"], stored["abstained"], stored["failed"],
                 stored["cases_with_observed_controlled_executions"], stored["scored_coverage"])
                == (c, scored, abstained, failed, visible, scored/n), "cohort counts")
        endpoint(stored["alarm_incidence"], alarms)
        counts.append(dict(cohort=c, scored=scored, abstained=abstained, failed=failed,
                           alarms=alarms, visible=visible))
    joint = sum(any(flags[s, c] for c in neg) for s in es)
    endpoint(summary["evaluation"]["primary_any_negative_alarm_per_seed"], joint)
    gate = dict(primary_sensitivity_at_least_0_8=False,
                primary_sensitivity_one_sided_95_lower_at_least_0_65=False,
                null_family_one_sided_95_upper_at_most_0_05=20*one <= pop,
                every_cohort_scored_coverage_at_least_0_95=all(c["scored"] >= 57 for c in counts))
    require(summary["evaluation"]["numerical_gates_before_repeat_check"] == gate and
            summary["useful_candidate_numerical_gate_passed"] is False and
            summary["scientific_release_achieved"] is False, "gates")

    def block(x):
        return dict(score=x, positive_infinity=x is None)
    require(decision(6, [block(5), block(2)]) == (True, 1, 3), "strict above")
    require(decision(5, [block(5), block(5), block(3)]) == (False, 3, 4), "inclusive tie")
    require(decision(8, [block(None), block(7)]) == (False, 2, 3), "infinite block rank")
    require(decision(0, [block(0)])[0] is False, "zero score")
    require(decision(0, blocks)[1] == 60, "zero rank")
    i = next(i for i, r in enumerate(ev) if r["status"] == "ABSTAIN")
    adversarial = (ev[1:], ev[1:] + [ev[1]], [dict(ev[0], phase="calibration")] + ev[1:],
                   ev[:i] + [dict(ev[i], decision={"target_pattern_flagged": False})] + ev[i+1:])
    for rows in adversarial:
        try:
            matrix(rows, es, cohorts, "evaluation", "eval", code)
        except ValueError:
            continue
        raise ValueError("invalid matrix accepted")
    return dict(verified_files=18, calibration_rows=len(cal), evaluation_rows=len(ev),
                infinite_blocks=sum(b["positive_infinity"] for b in blocks),
                finite_block_scores=[b["score"] for b in blocks if not b["positive_infinity"]],
                threshold=threshold, threshold_positive_infinity=infinite,
                scored_decisions_checked=sum(ranks.values()),
                unscored_rows=len(ev)-sum(ranks.values()), rank_histogram=ranks,
                counts=counts, joint=joint, population=pop, central_upper_integer=central,
                one_sided_upper_integer=one, gate=gate, control_groups_passed=9,
                new_simulations=0, score_generation_verified=False)


if __name__ == "__main__":
    print(json.dumps(verify(), sort_keys=True, indent=2))
