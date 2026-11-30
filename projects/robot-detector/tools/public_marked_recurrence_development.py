"""Run only the preregistered dependent marked-recurrence contrast."""
from __future__ import annotations

import argparse
from dataclasses import asdict
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import subprocess

from tools.abides_capture_replay import write_once
from tools.public_abides_state_development import read_registered_inputs
from tools.public_intensity_rescaling import Abstain
from tools.public_phase_concentration import PERIODS_NS, WIDTHS_NS, load_frozen_state_model
from tools.public_marked_recurrence import (
    VOLUME_FILTERS, SIDE_FILTERS, fit_public_mark_model, scan_public_marked_recurrence,
)

ROOT = Path(__file__).resolve().parents[1]
PLAN = ROOT / "research/public_marked_recurrence_development_precommit_20261130.json"


def read_marked_plan():
    plan = json.loads(PLAN.read_text())
    if (tuple(p * 1_000_000_000 for p in plan["periods_seconds"]) != PERIODS_NS or
            tuple(w * 1_000_000 for w in plan["pulse_widths_milliseconds"]) != WIDTHS_NS or
            tuple(plan["volume_filters"]) != VOLUME_FILTERS or tuple(plan["side_filters"]) != SIDE_FILTERS or
            plan["family_size"] != 12 or plan["minimum_occupied_pulse_cycles"] != 4 or
            plan["maximum_largest_pulse_cycle_fraction"] != {"numerator": 1, "denominator": 2} or
            plan["source_cases"] != ["case-01", "case-02", "case-03", "case-04"] or
            plan["fit_case"] != "case-01" or plan["replay_overlap_negative_control"] != "case-02" or
            plan["dependent_descriptive_contrast_cases"] != ["case-03", "case-04"] or
            plan["new_engine_executions"] != 0 or plan["new_independent_source_worlds"] != 0):
        raise ValueError("Registered marked recurrence development protocol drift")
    return plan


def run(capture_root, output_root):
    plan = read_marked_plan()
    _, cases = read_registered_inputs(capture_root)
    state_model = load_frozen_state_model(ROOT / plan["frozen_state_model_path"],
                                         expected_sha256=plan["frozen_state_model_sha256"])
    output_root = Path(output_root)
    output_root.mkdir(parents=True, exist_ok=False)
    metadata = {
        "classification": plan["classification"],
        "code_commit": subprocess.check_output(["git", "-C", str(ROOT), "rev-parse", "HEAD"], text=True).strip(),
        "plan_sha256": sha256(PLAN.read_bytes()).hexdigest(),
        "frozen_state_model_sha256": state_model.parameter_sha256,
        "started_utc": datetime.now(timezone.utc).isoformat(),
        "new_engine_executions": 0, "new_independent_source_worlds": 0,
    }
    write_once(output_root / "analysis-intent.json", metadata)
    marks = None
    try:
        marks = fit_public_mark_model(state_model, [cases[plan["fit_case"]]])
        write_once(output_root / "trained-mark-model.json", asdict(marks))
        training = {"case_id": "case-01", "status": "MARKS_FITTED_TRAINING_NOT_EVALUATED",
                    "mark_model_parameter_sha256": marks.parameter_sha256}
    except Abstain as exc:
        training = {"case_id": "case-01", "status": "ABSTAIN", "reason": str(exc)}
    rows = [training]
    for label in [plan["replay_overlap_negative_control"], *plan["dependent_descriptive_contrast_cases"]]:
        if marks is None:
            row = {"case_id": label, "status": "NOT_SCORED_TRAINING_ABSTAINED"}
        else:
            try:
                score = scan_public_marked_recurrence(state_model, marks, cases[label],
                                                      periods_ns=PERIODS_NS, widths_ns=WIDTHS_NS)
                row = {"case_id": label, "status": "SCANNED", "score": score}
            except Abstain as exc:
                row = {"case_id": label, "status": "ABSTAIN", "reason": str(exc)}
        rows.append(row)
        write_once(output_root / (label + "-result.json"), row)
    report = {
        **metadata, "schema_version": "robot-detector-public-marked-recurrence-development-result-v1",
        "finished_utc": datetime.now(timezone.utc).isoformat(), "all_outcomes": rows,
        "mark_model_parameter_sha256": marks.parameter_sha256 if marks else None,
        "all_registered_source_cases_retained": [r["case_id"] for r in rows] == plan["source_cases"],
        "expected_replay_overlap_rejected": rows[1].get("reason") == "TRAIN_EVALUATION_SOURCE_OR_REPLAY_OVERLAP",
        "score_is_calibrated_probability_or_alarm": False,
        "physical_owner_identity_known": False, "real_market_fdr_known": False,
        "scientific_release_achieved": False, "raw_rows_or_private_ids_exported": False,
    }
    write_once(output_root / "aggregate-report.json", report)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--capture-root", type=Path, required=True)
    parser.add_argument("--output-root", type=Path, required=True)
    args = parser.parse_args()
    report = run(args.capture_root, args.output_root)
    print(json.dumps({"report": str(args.output_root / "aggregate-report.json"),
                      "statuses": [r["status"] for r in report["all_outcomes"]],
                      "expected_replay_rejected": report["expected_replay_overlap_rejected"]}))


if __name__ == "__main__":
    main()
