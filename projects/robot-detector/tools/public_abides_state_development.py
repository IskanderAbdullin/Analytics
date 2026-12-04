"""Run the registered dependent state-intensity contrast on existing captures.

This command never starts an engine, selects a new interval or allocates a seed.
The identical-source contrast must abstain. Other scores remain descriptive.
"""
from __future__ import annotations

import argparse
from dataclasses import asdict
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import subprocess

from tools.abides_capture_replay import canonical, write_once
from tools.public_abides_capture import PINNED_REVISION, read_capture
from tools.public_abides_state_intensity import (
    PublicStateCase, STATES, SHRINKAGE_SECONDS, fit_public_state_intensity,
    evaluate_public_state_intensity,
)
from tools.public_intensity_rescaling import Abstain

ROOT = Path(__file__).resolve().parents[1]
PLAN = ROOT / "research/abides_state_intensity_development_precommit_20261130.json"
CAPTURE_AGGREGATE = ROOT / "fixtures/abides_public_capture_replay_20261130.json"


def read_registered_inputs(capture_root):
    plan = json.loads(PLAN.read_text())
    if (plan["source_cases"] != ["case-01", "case-02", "case-03", "case-04"] or
            plan["fit_case"] != "case-01" or plan["replay_overlap_negative_control"] != "case-02" or
            plan["dependent_descriptive_contrast_cases"] != ["case-03", "case-04"] or
            plan["analysis_start_ns_since_simulated_utc_midnight"] != 34260_000_000_000 or
            plan["analysis_end_ns_since_simulated_utc_midnight"] != 34620_000_000_000 or
            plan["quote_lag_ns"] != 1_000_000_000 or plan["maximum_quote_age_ns"] != 10_000_000_000 or
            plan["known_state_categories"] != list(STATES) or
            plan["shrinkage_seconds"] != SHRINKAGE_SECONDS or plan["new_engine_executions"] != 0):
        raise ValueError("Registered state development plan drift")
    aggregate_raw = CAPTURE_AGGREGATE.read_bytes()
    if sha256(aggregate_raw).hexdigest() != plan["capture_aggregate_sha256"]:
        raise ValueError("Registered capture aggregate digest differs")
    aggregate = json.loads(aggregate_raw)
    if aggregate["engine"]["revision"] != PINNED_REVISION:
        raise ValueError("Unexpected capture source revision")
    outcomes = aggregate["all_attempted_outcomes"]
    if [r["case_id"] for r in outcomes] != plan["source_cases"]:
        raise ValueError("Missing or reordered registered source outcomes")
    cases = {}
    for row in outcomes:
        if row["status"] != "CAPTURED" or row["seed"] != plan["shared_seed"]:
            raise ValueError("Registered dependent capture unavailable")
        public = read_capture(Path(capture_root) / (row["case_id"] + "-public.json"),
                              expected_sha256=row["capture"]["full_public_tape_sha256"])
        if public.summary() != row["capture"]:
            raise ValueError("Full public capture summary does not match source result")
        # This source identity is independent of user-chosen display labels.
        # Post-projection private scenario accounting is never passed to a model.
        world = sha256(canonical({"engine_revision": PINNED_REVISION, "seed": row["seed"],
                                  "configuration_sha256": row["configuration_sha256"]})).hexdigest()
        cases[row["case_id"]] = PublicStateCase(
            public, world, row["case_id"],
            plan["analysis_start_ns_since_simulated_utc_midnight"],
            plan["analysis_end_ns_since_simulated_utc_midnight"],
        )
    return plan, cases


def run(capture_root, output_root):
    plan, cases = read_registered_inputs(capture_root)
    output_root = Path(output_root)
    output_root.mkdir(parents=True, exist_ok=False)
    metadata = {
        "classification": plan["classification"],
        "code_commit": subprocess.check_output(["git", "-C", str(ROOT), "rev-parse", "HEAD"], text=True).strip(),
        "plan_sha256": sha256(PLAN.read_bytes()).hexdigest(),
        "capture_aggregate_sha256": plan["capture_aggregate_sha256"],
        "new_engine_executions": 0, "new_independent_evaluation_worlds": 0,
        "analysis_window_changed": False,
        "started_utc": datetime.now(timezone.utc).isoformat(),
    }
    write_once(output_root / "analysis-intent.json", metadata)
    model = None
    try:
        model = fit_public_state_intensity([cases[plan["fit_case"]]])
        training = {"case_id": plan["fit_case"], "status": "FITTED_TRAINING_ONLY",
                    "model_parameter_sha256": model.parameter_sha256}
        write_once(output_root / "trained-model.json", asdict(model))
    except Abstain as exc:
        training = {"case_id": plan["fit_case"], "status": "ABSTAIN", "reason": str(exc)}
    rows = [training]
    for label in [plan["replay_overlap_negative_control"], *plan["dependent_descriptive_contrast_cases"]]:
        if model is None:
            rows.append({"case_id": label, "status": "NOT_SCORED_TRAINING_ABSTAINED"})
            continue
        try:
            score = evaluate_public_state_intensity(model, cases[label])
            rows.append({"case_id": label, "status": "SCORED", "score": score})
        except Abstain as exc:
            rows.append({"case_id": label, "status": "ABSTAIN", "reason": str(exc)})
    report = {
        **metadata, "schema_version": "robot-detector-public-state-development-result-v1",
        "finished_utc": datetime.now(timezone.utc).isoformat(),
        "all_outcomes": rows,
        "expected_replay_overlap_rejected": rows[1].get("reason") == "TRAIN_EVALUATION_SOURCE_OR_REPLAY_OVERLAP",
        "all_source_cases_retained": [r["case_id"] for r in rows] == plan["source_cases"],
        "model_parameter_sha256": model.parameter_sha256 if model else None,
        "post_capture_development": True,
        "independent_validation_or_algorithm_alarm_claimed": False,
        "real_market_fdr_known": False, "physical_owner_identity_known": False,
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
