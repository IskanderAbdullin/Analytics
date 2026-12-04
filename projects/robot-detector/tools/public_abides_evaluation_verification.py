"""Prospective #118 evaluation row semantics; no source or execution authority."""
import hashlib
import json
from math import isfinite

SCHEMA = "rd-seed-block-evaluation-outcomes-v1"
SCOPE = "REGISTERED_TARGET45S_SIMULATOR_ASSAY"


class EvaluationError(ValueError):
    pass


def _require(condition, reason):
    if not condition:
        raise EvaluationError(reason)


def _canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True,
                      allow_nan=False).encode("ascii")


def _sha(raw):
    return hashlib.sha256(raw).hexdigest()


def _decision(calibration, score):
    # Only called with semantically verified calibration and a checked score.
    blocks = calibration["block_maxima"]
    n = len(blocks)
    above = sum(b["positive_infinity"] or b["score"] >= score for b in blocks)
    infinite = calibration["threshold_positive_infinity"]
    return {"candidate_score": float(score),
            "target_pattern_flagged": not infinite and score > 0 and score > calibration["threshold"],
            "upper_rank_numerator": 1 + above, "upper_rank_denominator": n + 1,
            "upper_rank_value": (1 + above) / (n + 1), "decision_scope": SCOPE,
            "rank_is_real_market_probability": False}


def _verify_rows(raw, *, context_pin, model_pin, calibration_pin, allocation, calibration):
    """Internal: inputs other than raw must come from the verified envelope."""
    _require(type(raw) is bytes, "INVALID_EVALUATION_BYTES")
    try:
        value = json.loads(raw.decode("ascii"))
        _require(type(value) is dict and _canonical(value) == raw,
                 "NONCANONICAL_EVALUATION_OBJECT")
    except (UnicodeError, ValueError, RecursionError, OverflowError) as exc:
        raise EvaluationError("INVALID_CANONICAL_EVALUATION_OBJECT") from exc
    _require(set(value) == {"schema", "context_sha256", "model_sha256", "calibration_sha256", "rows"}
             and value["schema"] == SCHEMA, "INVALID_EVALUATION_SCHEMA")
    _require((value["context_sha256"], value["model_sha256"], value["calibration_sha256"])
             == (context_pin, model_pin, calibration_pin), "EVALUATION_IDENTITY_MISMATCH")
    expected = {w["world_id"]: (w["seed_block"], w["cohort"]) for w in allocation["worlds"]
                if w["role"] == "evaluation"}
    rows = value["rows"]
    _require(bool(expected) and type(rows) is list and len(rows) == len(expected),
             "EVALUATION_OUTCOME_MATRIX_INCOMPLETE")
    seen, counts, flags = set(), {"SCORED": 0, "ABSTAIN": 0, "FAILED": 0}, 0
    for row in rows:
        _require(type(row) is dict and set(row) == {"world_id", "phase", "seed", "cohort",
                 "status", "candidate_score", "decision"}, "INVALID_EVALUATION_ROW")
        wid, seed, cohort = row["world_id"], row["seed"], row["cohort"]
        _require(type(wid) is str and wid in expected and wid not in seen and
                 type(seed) is int and type(cohort) is str and (seed, cohort) == expected[wid] and
                 row["phase"] == "evaluation", "EVALUATION_ALLOCATION_MISMATCH")
        seen.add(wid)
        status, score, decision = row["status"], row["candidate_score"], row["decision"]
        _require(type(status) is str and status in counts, "INVALID_EVALUATION_STATUS")
        if status == "SCORED":
            _require(type(score) in (int, float) and 0 <= score <= 1e9 and isfinite(score),
                     "INVALID_EVALUATION_SCORE")
            computed = _decision(calibration, score)
            # Canonical bytes, not Python equality: True must not equal 1.
            _require(type(decision) is dict and _canonical(decision) == _canonical(computed),
                     "EVALUATION_DECISION_RECOMPUTATION_MISMATCH")
            flags += int(computed["target_pattern_flagged"])
        else:
            _require(score is None and decision is None, "INVALID_UNSCORED_EVALUATION_OUTCOME")
        counts[status] += 1
    return {"evaluation_allocated_worlds": len(expected), "evaluation_scored": counts["SCORED"],
            "evaluation_abstained": counts["ABSTAIN"], "evaluation_failed": counts["FAILED"],
            "evaluation_flagged": flags, "evaluation_declared_allocation_verified": True,
            "evaluation_decisions_verified": True, "evaluation_score_generation_verified": False,
            "evaluation_study_gate_verified": False}


def verify_evaluation_snapshot(manifest_bytes, observed_slots, *, expected_snapshot_sha256,
                               expected_context_sha256):
    """Opt-in v1 outcome check; never launches or authorizes any phase.

    Copy the input mapping once and use those same immutable bytes for envelope,
    calibration, and evaluation checks. External trust/coherence are not proven.
    This checks declared evaluation rows and the fixed decision/rank arithmetic,
    not parent/source attestation, score generation, repeat or release gates.
    """
    from tools.public_abides_snapshot_envelope import verify_snapshot_envelope

    _require(type(observed_slots) is dict, "INVALID_EVALUATION_SLOTS")
    slots = observed_slots.copy()
    verified = verify_snapshot_envelope(manifest_bytes, slots,
                                       expected_snapshot_sha256=expected_snapshot_sha256,
                                       expected_context_sha256=expected_context_sha256)
    _require(verified["status"] == "COMPLETE_RECEIPT_CHAIN" and
             verified["calibration_semantics_verified"] is True and
             "evaluation" in verified["verified_outcome_byte_roles"], "EVALUATION_NOT_COMPLETED")
    allocation = json.loads(slots["allocation"])
    calibration = json.loads(slots["calibration"])["calibration"]
    result = _verify_rows(slots["evaluation.outcome"], context_pin=expected_context_sha256,
                          model_pin=_sha(slots["model"]), calibration_pin=_sha(slots["calibration"]),
                          allocation=allocation, calibration=calibration)
    return {**verified, **result, "execution_authorized": False}
