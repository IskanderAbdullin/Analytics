"""Prospective #118: recompute the registered nonnegative seed-block calibration.

Pure verification of supplied bytes, not source attestation, model or score
recomputation, execution authority, or a modification of the frozen study.
"""
import hashlib
import json
from fractions import Fraction
from math import isfinite

from tools.public_abides_phase_receipts import PhaseError, canonical_bytes
from tools.public_abides_phase_restart import verify_completed_artifacts
from tools.public_abides_world_allocation import validate_world_allocation
from tools.public_finite_population_calibration import calibrate_seed_block_maximum

SPEC = "rd-seed-block-calibration-spec-v1"
OUTCOMES = "rd-seed-block-calibration-outcomes-v1"
ARTIFACT = "rd-seed-block-calibration-artifact-v1"


def _require(condition, reason):
    if not condition:
        raise PhaseError(reason)


def _sha(raw):
    _require(type(raw) is bytes, "INVALID_CALIBRATION_BYTES")
    return hashlib.sha256(raw).hexdigest()


def _object(raw, fields, schema):
    _require(type(raw) is bytes, "INVALID_CALIBRATION_BYTES")
    try:
        value = json.loads(raw.decode("ascii"))
        _require(type(value) is dict and set(value) == fields and
                 value["schema"] == schema and canonical_bytes(value) == raw,
                 "INVALID_CANONICAL_CALIBRATION_OBJECT")
    except (UnicodeError, ValueError, RecursionError) as exc:
        raise PhaseError("INVALID_CANONICAL_CALIBRATION_OBJECT") from exc
    return value


def _fraction(value):
    _require(type(value) is dict and set(value) == {"numerator", "denominator"} and
             all(type(v) is int for v in value.values()) and
             0 < value["numerator"] < value["denominator"], "INVALID_RISK_FRACTION")
    return Fraction(value["numerator"], value["denominator"])


def verify_seed_block_calibration(context, *, expected_context_sha256, phase_artifacts,
                                  expected_pins, model_bytes, outcome_bytes,
                                  calibration_bytes, spec_bytes, allocation, bindings):
    """Check receipt linkage, exact allocation and full semantic calibration.

    This format is specifically for the nonnegative recurrence maximum method;
    signed likelihood scores require a different preregistered method. A trusted
    controller must supply independently anchored pins and a coherent snapshot.
    Scores themselves and the frozen model contents are not recomputed here.
    """
    observed = verify_completed_artifacts(
        context, expected_context_sha256=expected_context_sha256,
        phase_artifacts=phase_artifacts, expected_pins=expected_pins,
        model_bytes=model_bytes, outcome_bytes=outcome_bytes,
        calibration_bytes=calibration_bytes)
    _require(observed["calibration_bytes_verified"], "CALIBRATION_NOT_COMPLETED")
    _require(_sha(spec_bytes) == context["spec_sha256"], "CALIBRATION_SPEC_PIN_MISMATCH")
    spec = _object(spec_bytes, {"schema", "population_size", "seeds", "negative_cohorts",
                                "alpha", "delta"}, SPEC)
    seeds, cohorts, population = spec["seeds"], spec["negative_cohorts"], spec["population_size"]
    _require(type(seeds) is list and seeds and all(type(s) is int and 0 < s < 2**31 for s in seeds)
             and len(set(seeds)) == len(seeds) and type(cohorts) is list and cohorts
             and all(type(c) is str and c for c in cohorts) and len(set(cohorts)) == len(cohorts)
             and type(population) is int and len(seeds) < population <= 2**31-1,
             "INVALID_CALIBRATION_SPEC_MATRIX")
    alpha, delta = _fraction(spec["alpha"]), _fraction(spec["delta"])
    worlds = validate_world_allocation(
        allocation, bindings, expected_allocation_sha256=context["allocation_sha256"],
        expected_bindings_sha256=context["bindings_sha256"])
    expected = {w.world_id: (w.seed_block, w.cohort) for w in worlds if w.role == "calibration"}
    _require(len(expected) == len(seeds)*len(cohorts) and
             set(expected.values()) == {(s, c) for s in seeds for c in cohorts},
             "CALIBRATION_ALLOCATION_MATRIX_MISMATCH")
    model_pin = _sha(model_bytes)
    raw = outcome_bytes["calibration"]
    outcomes = _object(raw, {"schema", "context_sha256", "model_sha256", "rows"}, OUTCOMES)
    _require(outcomes["context_sha256"] == expected_context_sha256 and
             outcomes["model_sha256"] == model_pin, "CALIBRATION_OUTCOME_IDENTITY_MISMATCH")
    rows = outcomes["rows"]
    _require(type(rows) is list and len(rows) == len(expected), "CALIBRATION_OUTCOME_MATRIX_INCOMPLETE")
    seen = set()
    for row in rows:
        _require(type(row) is dict and set(row) == {"world_id", "phase", "seed", "cohort",
                     "status", "candidate_score"}, "INVALID_CALIBRATION_OUTCOME_ROW")
        wid, seed, cohort = row["world_id"], row["seed"], row["cohort"]
        _require(type(wid) is str and wid in expected and wid not in seen and
                 type(seed) is int and type(cohort) is str and
                 (seed, cohort) == expected[wid] and row["phase"] == "calibration",
                 "CALIBRATION_OUTCOME_ALLOCATION_MISMATCH")
        seen.add(wid)
        status, score = row["status"], row["candidate_score"]
        if status == "SCORED":
            _require(type(score) in (int, float) and 0 <= score <= 1e9 and isfinite(score),
                     "INVALID_CALIBRATION_SCORE")
        else:
            _require(status in ("ABSTAIN", "FAILED") and score is None,
                     "INVALID_UNSCORED_CALIBRATION_OUTCOME")
    result = calibrate_seed_block_maximum(rows, seeds=seeds, cohorts=cohorts,
                                         population_size=population, alpha=alpha, delta=delta)
    expected_artifact = canonical_bytes({"schema": ARTIFACT, "context_sha256": expected_context_sha256,
                                         "model_sha256": model_pin, "outcomes_sha256": _sha(raw),
                                         "calibration": result})
    _require(calibration_bytes == expected_artifact, "CALIBRATION_RECOMPUTATION_MISMATCH")
    return {**observed, "calibration_semantics_verified": True,
            "calibration_score_generation_verified": False,
            "calibration_seed_blocks": len(seeds), "calibration_worlds": len(expected),
            "threshold_positive_infinity": result["threshold_positive_infinity"]}
