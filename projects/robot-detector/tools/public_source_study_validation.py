"""Validate the complete frozen source study and export public aggregate shards.

Reads retained local artifacts; starts no engine, refits no model, changes no
threshold. Raw capture rows and private worker diagnostics are never exported.
"""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import re

from tools.abides_capture_replay import canonical, write_once
from tools.public_abides_capture import read_capture, PINNED_REVISION
from tools.public_abides_state_intensity import PublicStateCase
from tools.public_competing_recurrence import summarize_competing_periods
from tools.public_event_stream_coverage import inspect_quote_age
from tools.public_finite_population_calibration import apply_seed_block_calibration, calibrate_seed_block_maximum
from tools.public_recurrence_source_study import (
    CALIBRATION_SEEDS, NEGATIVE_COHORTS, PLAN_SHA256, ADDENDUM_SHA256,
    registered_cases, read_source_plan, load_models, summarize_evaluation, digest,
)

ORIGINAL_CODE = "eb4107b422f1286779ce0c1b60038f866bb45d53"
FORBIDDEN_FIELDS = frozenset({"executions", "books", "trades", "agents", "agent_id", "order_id",
    "passive_agent_id", "aggressive_agent_id", "submitter_id", "oppos_agent_id", "oppos_order_id",
    "worker_private_log", "raw_tape", "access_token", "token"})


def assert_public_aggregate(value):
    if isinstance(value, dict):
        if FORBIDDEN_FIELDS & set(value):
            raise ValueError("Raw rows or private identifiers cannot enter a public aggregate")
        for nested in value.values(): assert_public_aggregate(nested)
    elif isinstance(value, (tuple, list)):
        for nested in value: assert_public_aggregate(nested)


def check_chronology(*values):
    times = [datetime.fromisoformat(value) for value in values]
    if any(t.tzinfo is None for t in times) or any(a > b for a, b in zip(times, times[1:])):
        raise ValueError("Source lifecycle timestamps are unordered or lack a timezone")


def _load(path):
    return json.loads(Path(path).read_text())


def validate_complete_study(source_root):
    root = Path(source_root)
    raw = (root / "aggregate-report.json").read_bytes()
    report = json.loads(raw)
    plan, _ = read_source_plan()
    state_model, mark_model = load_models(plan)
    intent = _load(root / "study-intent.json")
    binding = {"code_commit": ORIGINAL_CODE, "source_plan_sha256": PLAN_SHA256,
               "execution_addendum_sha256": ADDENDUM_SHA256}
    if any(report.get(k) != v or intent.get(k) != v for k, v in binding.items()):
        raise ValueError("Completed source report has the wrong immutable binding")
    if (report["engine"] != intent["engine"] or report["engine"]["revision"] != PINNED_REVISION or
            report.get("all_registered_attempts_retained") is not True):
        raise ValueError("Engine or attempt-retention binding differs")
    calibration_raw = (root / "calibration.json").read_bytes()
    calibration_sha = sha256(calibration_raw).hexdigest()
    calibration = json.loads(calibration_raw)
    if report["calibration"] != calibration or report["calibration_sha256"] != calibration_sha:
        raise ValueError("Published calibration differs from retained pre-evaluation artifact")
    if (any(calibration.get(k) != v for k,v in binding.items()) or
            calibration.get("state_model_sha256") != plan["state_model_sha256"] or
            calibration.get("mark_model_sha256") != plan["mark_model_sha256"]):
        raise ValueError("Calibration model or source protocol binding differs")
    phases = (("calibration", "calibration_outcomes"), ("evaluation", "evaluation_outcomes"),
              ("repeat", "dependent_repeat_outcomes"))
    proofs, diagnostics = [], []
    status_counts, reasons = Counter(), Counter()
    total_prints, total_books, total_clusters = 0, 0, 0
    seen_directories = set()
    for phase, field in phases:
        expected = registered_cases(phase)
        rows = report[field]
        if len(rows) != len(expected): raise ValueError("Missing or excessive source outcomes")
        for case, row in zip(expected, rows):
            if any(row.get(k) != v for k, v in {**case, **binding}.items()):
                raise ValueError("Source case, role, order or executable binding differs")
            directory = root / "cases" / case["case_id"]
            seen_directories.add(case["case_id"])
            retained_name = "unverifiable-outcome-failure.json" if (directory / "unverifiable-outcome-failure.json").exists() else "outcome.json"
            if _load(directory / retained_name) != row or sha256((directory / retained_name).read_bytes()).hexdigest() != digest(row):
                raise ValueError("Aggregate outcome differs from original retained case")
            attempt = _load(directory / "intent.json")
            if attempt["case"] != case or any(attempt.get(k) != v for k, v in binding.items()):
                raise ValueError("Attempt intent differs from allocation")
            status = row["status"]
            if status not in ("SCORED", "ABSTAIN", "FAILED"): raise ValueError("Unknown source outcome")
            status_counts[phase, case["cohort"], status] += 1
            proof = {**case, "status": status, "outcome_sha256": digest(row), "intent_sha256": digest(attempt)}
            if phase == "evaluation":
                if attempt.get("calibration_sha256") != calibration_sha:
                    raise ValueError("Evaluation intent did not bind the frozen calibration")
                check_chronology(calibration["frozen_utc"], attempt["started_utc"])
            if status == "FAILED":
                reasons[row.get("error_type", "UNSPECIFIED_FAILURE")] += 1
                proofs.append(proof)
                continue
            start = _load(directory / "engine-start.json")
            inference = _load(directory / "public-inference-before-oracle.json")
            check_chronology(intent["started_utc"], attempt["started_utc"], start["at_utc"],
                             inference["public_inference_completed_utc"], row["finished_utc"], report["finished_utc"])
            if phase == "calibration": check_chronology(row["finished_utc"], calibration["frozen_utc"])
            if (start["configuration_sha256"] != row["configuration_sha256"] or
                    digest(inference) != row["public_inference_sha256"] or inference["status"] != status or
                    any(inference.get(k) != v for k, v in case.items())):
                raise ValueError("Source start or saved public inference differs")
            capture = read_capture(directory / "public-capture.json",
                                   expected_sha256=row["capture"]["full_public_tape_sha256"])
            if row["capture"] != capture.summary() or inference["full_public_capture_sha256"] != capture.content_sha256:
                raise ValueError("Source capture summary or inference binding differs")
            total_prints += len(capture.executions); total_books += len(capture.books)
            total_clusters += len({t.epoch_ns for t in capture.executions})
            public_case = PublicStateCase(capture, row["source_world_key"], case["case_id"],
                                         plan["simulation"]["analysis_start_ns_since_midnight"],
                                         plan["simulation"]["analysis_end_ns_since_midnight"])
            diagnostic = inspect_quote_age(public_case)
            diagnostics.append({**case, "original_status": status, **diagnostic})
            proof.update(public_capture_sha256=capture.content_sha256, engine_start_sha256=digest(start),
                         public_inference_sha256=digest(inference), configuration_sha256=row["configuration_sha256"])
            if status == "SCORED":
                scan = _load(directory / "full-marked-scan.json")
                score = _load(directory / "public-score.json")
                if (summarize_competing_periods(scan) != score or score != row["score"] or
                        score != inference["score"] or digest(score) != row["public_score_sha256"] or
                        row["candidate_score"] != score["candidate_score"] or
                        score["full_public_capture_sha256"] != capture.content_sha256 or
                        score["state_model_parameter_sha256"] != state_model.parameter_sha256 or
                        score["mark_model_parameter_sha256"] != mark_model.parameter_sha256 or
                        diagnostic["frozen_state_projection"]["status"] != "ELIGIBLE"):
                    raise ValueError("Stored full search, score or projection does not reconcile")
                if phase == "evaluation":
                    expected_decision = apply_seed_block_calibration(calibration, row["candidate_score"])
                    if row["decision"] != expected_decision or inference["decision"] != expected_decision:
                        raise ValueError("Evaluation decision differs from frozen calibration")
                proof.update(full_marked_scan_sha256=digest(scan), public_score_sha256=digest(score))
            else:
                reasons[row["reason"]] += 1
                if row["reason"] != inference["reason"]:
                    raise ValueError("Abstention reason differs from saved public inference")
            oracle = row["posthoc_source_accounting"]
            if oracle["assessed_after_public_inference_file"] is not True or oracle["private_actor_identifiers_exported"] is not False:
                raise ValueError("Post-public attribution contract differs")
            proofs.append(proof)
    if {p.name for p in (root / "cases").iterdir() if p.is_dir()} != seen_directories or len(proofs) != 660:
        raise ValueError("Unregistered, duplicated or omitted source attempt directory")
    controls = report["calibration_outcomes"]
    reconstructed = calibrate_seed_block_maximum(controls, seeds=CALIBRATION_SEEDS, cohorts=NEGATIVE_COHORTS,
                                                  population_size=plan["allocation"]["population_size"])
    if any(calibration.get(k) != v for k, v in reconstructed.items()) or calibration["calibration_outcomes_sha256"] != digest(controls):
        raise ValueError("Threshold or calibration blocks do not reproduce")
    if summarize_evaluation(plan, calibration, report["evaluation_outcomes"]) != report["evaluation"]:
        raise ValueError("Complete evaluation counts, bounds or gates do not reproduce")
    originals = {r["cohort"]: r for r in controls if r["seed"] == CALIBRATION_SEEDS[0]}
    repeat_observations = []
    expected_strict_checks = []
    for row in report["dependent_repeat_outcomes"]:
        first = originals[row["cohort"]]
        captured = row.get("capture", {}).get("full_public_tape_sha256")
        strict_equal = (row["status"] == first["status"] == "SCORED" and
                        captured == first["capture"]["full_public_tape_sha256"] and
                        row["configuration_sha256"] == first["configuration_sha256"] and
                        row["public_score_sha256"] == first["public_score_sha256"])
        expected_strict_checks.append({"cohort":row["cohort"],"seed":row["seed"],
                                      "public_capture_and_score_identical":strict_equal,"additional_independent_trials":0})
        repeat_observations.append({"cohort": row["cohort"], "status": row["status"],
            "same_status": row["status"] == first["status"],
            "same_capture": captured is not None and captured == first.get("capture", {}).get("full_public_tape_sha256"),
            "same_configuration": row.get("configuration_sha256") == first.get("configuration_sha256"),
            "same_abstention_reason": row.get("reason") == first.get("reason"),
            "original_strict_scored_repeat_gate_unchanged": True})
    expected_gate = (all(report["evaluation"]["numerical_gates_before_repeat_check"].values()) and
                     all(r["public_capture_and_score_identical"] for r in expected_strict_checks))
    if (report["dependent_repeat_checks"] != expected_strict_checks or
            report["useful_candidate_numerical_gate_passed"] is not expected_gate or
            report["scientific_release_achieved"] is not False):
        raise ValueError("Original strict repeat or overall scientific gate differs")
    coverage = defaultdict(lambda: {"cases":0,"stale_cases":0,"unknown_cases":0,"stale_duration_ns":0,
                                    "analysis_duration_ns":0,"maximum_stale_duration_ns":0})
    for row in diagnostics:
        group = coverage[row["phase"], row["cohort"]]
        group["cases"] += 1; group["stale_cases"] += row["stale_duration_ns"] > 0
        group["unknown_cases"] += row["unknown_duration_ns"] > 0
        group["stale_duration_ns"] += row["stale_duration_ns"]
        group["analysis_duration_ns"] += row["analysis_duration_ns"]
        group["maximum_stale_duration_ns"] = max(group["maximum_stale_duration_ns"], row["stale_duration_ns"])
    validation = {"schema_version":"robot-detector-complete-source-validation-v1", "validated_utc":datetime.now(timezone.utc).isoformat(),
        "original_report_sha256":sha256(raw).hexdigest(), "source_code_commit":ORIGINAL_CODE,
        "all_registered_attempts_validated":len(proofs), "calibration_sha256":calibration_sha,
        "all_search_summaries_reproduced_from_retained_width_results":True,
        "all_decisions_and_finite_population_bounds_reproduced":True,
        "public_inference_before_oracle_checkpoint_verified":True,
        "calibration_frozen_before_every_evaluation_intent":True,
        "total_public_execution_rows_including_dependent_repeats":total_prints,
        "total_public_book_rows_including_dependent_repeats":total_books,
        "total_public_execution_clusters_including_dependent_repeats":total_clusters,
        "status_counts":[{"phase":k[0],"cohort":k[1],"status":k[2],"count":v} for k,v in sorted(status_counts.items())],
        "reason_counts":dict(reasons),
        "coverage_groups":[{"phase":k[0],"cohort":k[1],**v} for k,v in sorted(coverage.items())],
        "dependent_repeat_observations":repeat_observations,
        "new_engine_attempts":0,"raw_rows_or_private_identifiers_exported":False,
        "source_telemetry_failures_retroactively_attested":False,
        "independent_scientific_review_completed":False}
    assert_public_aggregate(report); assert_public_aggregate(validation)
    return report, validation, proofs, diagnostics


def export_bundle(source_root, output_root):
    report, validation, proofs, diagnostics = validate_complete_study(source_root)
    target = Path(output_root); target.mkdir(parents=True, exist_ok=False)
    files = []
    def save(name, value):
        assert_public_aggregate(value);write_once(target/name,value)
        files.append({"path":name,"sha256":sha256((target/name).read_bytes()).hexdigest(),"bytes":(target/name).stat().st_size})
    fields=("calibration_outcomes","evaluation_outcomes","dependent_repeat_outcomes")
    save("summary.json",{k:v for k,v in report.items() if k not in fields})
    save("validation.json",validation);save("case-proof-manifest.json",proofs)
    for field in fields:
        for offset in range(0,len(report[field]),50):save(f"{field}-{offset//50+1:02d}.json",report[field][offset:offset+50])
    for offset in range(0,len(diagnostics),50):save(f"quote-age-diagnostics-{offset//50+1:02d}.json",diagnostics[offset:offset+50])
    index={"schema_version":"robot-detector-complete-source-bundle-v1","original_report_sha256":validation["original_report_sha256"],
           "source_code_commit":ORIGINAL_CODE,"original_source_root_is_local_only":True,"files":files,
           "original_case_outcome_count":660,"raw_tapes_or_private_identifiers_in_bundle":False}
    write_once(target/"index.json",index)
    # Immediate byte readback, not only successful writes.
    verify_bundle(target)
    return index


def verify_bundle(root):
    root=Path(root);index=_load(root/"index.json");seen=set();counts=Counter()
    if (index.get("schema_version")!="robot-detector-complete-source-bundle-v1" or
            index.get("source_code_commit")!=ORIGINAL_CODE or index.get("original_case_outcome_count")!=660 or
            index.get("raw_tapes_or_private_identifiers_in_bundle") is not False):
        raise ValueError("Public bundle index contract differs")
    for item in index["files"]:
        name=item["path"]
        if type(name) is not str or re.fullmatch(r"[a-z0-9_-]+\.json",name) is None or name in seen:
            raise ValueError("Unsafe or duplicate public bundle member")
        seen.add(name);raw=(root/name).read_bytes()
        if sha256(raw).hexdigest()!=item["sha256"] or len(raw)!=item["bytes"]:
            raise ValueError("Bundle readback differs")
        value=json.loads(raw);assert_public_aggregate(value)
        for field in ("calibration_outcomes","evaluation_outcomes","dependent_repeat_outcomes"):
            if name.startswith(field+"-"):counts[field]+=len(value)
    if [counts[k] for k in ("calibration_outcomes","evaluation_outcomes","dependent_repeat_outcomes")] != [236,420,4]:
        raise ValueError("Public outcome shards omit or duplicate source cases")
    reconstructed = _reconstruct_from_members(root,index)
    if digest(reconstructed) != index["original_report_sha256"]:
        raise ValueError("Public shards do not reconstruct the exact original report hash")
    return index


def _reconstruct_from_members(root,index):
    report=_load(root/"summary.json")
    for field in ("calibration_outcomes","evaluation_outcomes","dependent_repeat_outcomes"):
        names=sorted(item["path"] for item in index["files"] if item["path"].startswith(field+"-"))
        report[field]=[row for name in names for row in _load(root/name)]
    return report


def reconstruct_source_report(root):
    root=Path(root);index=verify_bundle(root)
    return _reconstruct_from_members(root,index)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-root",type=Path)
    parser.add_argument("--output-root",type=Path)
    parser.add_argument("--verify-bundle",type=Path)
    args=parser.parse_args()
    if args.verify_bundle:
        index=verify_bundle(args.verify_bundle)
    else:
        if not args.source_root or not args.output_root:parser.error("Source and output roots required for export")
        index=export_bundle(args.source_root,args.output_root)
    print(json.dumps({"source_cases_validated":660,"bundle_files":len(index["files"]),
                      "original_report_sha256":index["original_report_sha256"]}))


if __name__=="__main__":main()
