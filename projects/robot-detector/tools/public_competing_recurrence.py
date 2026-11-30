"""Frozen target-45s dominance score over the complete public search family."""
from __future__ import annotations

from hashlib import sha256
from math import isfinite

from tools.abides_capture_replay import canonical
from tools.public_intensity_rescaling import Abstain
from tools.public_marked_recurrence import VOLUME_FILTERS, SIDE_FILTERS, scan_public_marked_recurrence
from tools.public_phase_concentration import PERIODS_NS, WIDTHS_NS, SCORE_TIE_ABSOLUTE

TARGET_PERIOD_NS = 45_000_000_000
STRATA = tuple(v + ":" + s for v in VOLUME_FILTERS for s in SIDE_FILTERS)


def _score(value):
    if type(value) not in (float, int) or not isfinite(value) or not 0 <= value <= 1e9:
        raise Abstain("INVALID_COMPETING_PERIOD_SCORE")
    return float(value)


def summarize_competing_periods(scan):
    """Use every declared period/stratum/width; never select a new family."""
    if (type(scan) is not dict or scan.get("status") != "DESCRIPTIVE_MARKED_RECURRENCE_NOT_CALIBRATED_ALARM" or
            scan.get("all_registered_mark_period_width_results_retained") is not True):
        raise Abstain("COMPLETE_REGISTERED_MARKED_SCAN_REQUIRED")
    periods = scan.get("period_results")
    if type(periods) is not list or [p.get("period_ns") for p in periods] != list(PERIODS_NS):
        raise Abstain("COMPETING_PERIOD_FAMILY_DRIFT")
    maxima, selected = {}, {}
    for period in periods:
        p = period["period_ns"]
        rows = period.get("stratum_results")
        if type(rows) is not list or [r.get("stratum") for r in rows] != list(STRATA):
            raise Abstain("COMPETING_MARK_STRATA_DRIFT")
        for index, row in enumerate(rows):
            if type(row.get("stratum_index")) is not int or row["stratum_index"] != index:
                raise Abstain("COMPETING_MARK_INDEX_DRIFT")
            widths = row.get("width_results")
            if type(widths) is not list or [w.get("width_ns") for w in widths] != list(WIDTHS_NS):
                raise Abstain("COMPETING_WIDTH_FAMILY_DRIFT")
            values = [_score(w.get("working_recurrence_score")) for w in widths]
            maximum = max(values)
            chosen = next(w for w, value in zip(widths, values) if maximum - value <= SCORE_TIE_ABSOLUTE)
            maxima[p, index] = maximum
            selected[p, index] = chosen
    rows = []
    for index, label in enumerate(STRATA):
        target = maxima[TARGET_PERIOD_NS, index]
        competitor = max(maxima[p, index] for p in PERIODS_NS if p != TARGET_PERIOD_NS)
        competing_period = next(p for p in PERIODS_NS if p != TARGET_PERIOD_NS and
                                competitor - maxima[p, index] <= SCORE_TIE_ABSOLUTE)
        rows.append({"stratum_index": index, "stratum": label,
                     "period_score_vector": [maxima[p, index] for p in PERIODS_NS],
                     "target_score": target, "largest_competing_score": competitor,
                     "selected_competing_period_ns": competing_period,
                     "positive_target_contrast": max(0.0, target - competitor)})
    maximum = max(r["positive_target_contrast"] for r in rows)
    chosen = next(r for r in rows if maximum - r["positive_target_contrast"] <= SCORE_TIE_ABSOLUTE)
    index = chosen["stratum_index"]
    return {
        "schema_version": "robot-detector-public-competing-recurrence-score-v1",
        "candidate_score": maximum,
        "selected_stratum": chosen["stratum"], "selected_stratum_index": index,
        "selected_stratum_actual_contrast": chosen["positive_target_contrast"],
        "target_period_ns": TARGET_PERIOD_NS,
        "periods_ns": list(PERIODS_NS),
        "selected_target_pulse": selected[TARGET_PERIOD_NS, index],
        "selected_competing_period_ns": chosen["selected_competing_period_ns"],
        "all_stratum_contrasts": rows,
        "full_marked_scan_sha256": sha256(canonical(scan)).hexdigest(),
        "state_model_parameter_sha256": scan["state_model_parameter_sha256"],
        "mark_model_parameter_sha256": scan["mark_model_parameter_sha256"],
        "full_public_capture_sha256": scan["full_public_capture_sha256"],
        "marked_feature_sha256": scan["marked_feature_sha256"],
        "source_world_key": scan["source_world_key"],
        "analysis_duration_ns": scan["analysis_duration_ns"],
        "analysis_execution_rows": scan["analysis_execution_rows"],
        "analysis_unique_execution_ns": scan["analysis_unique_execution_ns"],
        "calibrated_p_value_or_alarm_available": False,
        "stronger_competing_rhythm_can_hide_target": True,
        "physical_owner_identity_known": False, "real_market_fdr_known": False,
    }


def score_public_competing_recurrence(state_model, mark_model, case):
    scan = scan_public_marked_recurrence(state_model, mark_model, case,
                                        periods_ns=PERIODS_NS, widths_ns=WIDTHS_NS)
    return summarize_competing_periods(scan), scan
