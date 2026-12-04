"""Apply the registered phase/width family to saved dependent public captures."""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import subprocess

from tools.abides_capture_replay import write_once
from tools.public_abides_state_development import read_registered_inputs
from tools.public_intensity_rescaling import Abstain
from tools.public_phase_concentration import (
    PERIODS_NS, WIDTHS_NS, SCORE_TIE_ABSOLUTE, load_frozen_state_model,
    scan_public_phase_concentration,
)

ROOT = Path(__file__).resolve().parents[1]
PLAN = ROOT / "research/public_phase_concentration_development_precommit_20261130.json"


def read_phase_plan():
    plan = json.loads(PLAN.read_text())
    if (tuple(p * 1_000_000_000 for p in plan["periods_seconds"]) != PERIODS_NS or
            tuple(w * 1_000_000 for w in plan["pulse_widths_milliseconds"]) != WIDTHS_NS or
            plan["source_cases"] != ["case-01", "case-02", "case-03", "case-04"] or
            plan["training_case_not_scored"] != "case-01" or
            plan["replay_overlap_negative_control"] != "case-02" or
            plan["dependent_descriptive_contrast_cases"] != ["case-03", "case-04"] or
            plan["new_engine_executions"] != 0 or plan["new_independent_source_worlds"] != 0):
        raise ValueError("Registered phase development protocol drift")
    return plan


def run(capture_root, output_root):
    plan = read_phase_plan()
    _, cases = read_registered_inputs(capture_root)
    model = load_frozen_state_model(ROOT / plan["frozen_state_model_path"],
                                    expected_sha256=plan["frozen_state_model_sha256"])
    output_root = Path(output_root)
    output_root.mkdir(parents=True, exist_ok=False)
    metadata = {
        "classification": plan["classification"],
        "code_commit": subprocess.check_output(["git", "-C", str(ROOT), "rev-parse", "HEAD"], text=True).strip(),
        "plan_sha256": sha256(PLAN.read_bytes()).hexdigest(),
        "frozen_state_model_sha256": model.parameter_sha256,
        "started_utc": datetime.now(timezone.utc).isoformat(),
        "new_engine_executions": 0, "new_independent_source_worlds": 0,
        "score_tie_absolute_tolerance": SCORE_TIE_ABSOLUTE,
    }
    write_once(output_root / "analysis-intent.json", metadata)
    rows = [{"case_id": "case-01", "status": "TRAINING_SOURCE_NOT_EVALUATED"}]
    for label in [plan["replay_overlap_negative_control"], *plan["dependent_descriptive_contrast_cases"]]:
        try:
            score = scan_public_phase_concentration(model, cases[label],
                                                    periods_ns=PERIODS_NS, widths_ns=WIDTHS_NS)
            row = {"case_id": label, "status": "SCANNED", "score": score}
        except Abstain as exc:
            row = {"case_id": label, "status": "ABSTAIN", "reason": str(exc)}
        rows.append(row)
        write_once(output_root / (label + "-result.json"), row)
    report = {
        **metadata, "schema_version": "robot-detector-public-phase-development-result-v1",
        "finished_utc": datetime.now(timezone.utc).isoformat(), "all_outcomes": rows,
        "all_registered_source_cases_retained": [r["case_id"] for r in rows] == plan["source_cases"],
        "expected_replay_overlap_rejected": rows[1].get("reason") == "TRAIN_EVALUATION_SOURCE_OR_REPLAY_OVERLAP",
        "score_is_calibrated_probability_or_alarm": False,
        "one_burst_can_also_concentrate_phase": True,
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
