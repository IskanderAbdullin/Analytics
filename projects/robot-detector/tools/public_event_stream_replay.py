"""Four dependent, observation-only engineering replays after the source study.

No private actor identifiers are needed. Each attempt has an exclusive intent,
a fresh process and no hidden retry. Public capture bytes must match the prior
completed calibration case; these replays add no independent statistical data.
"""
from __future__ import annotations

import argparse
from contextlib import redirect_stdout, redirect_stderr
from datetime import datetime, timezone
from tools.file_lock import acquire_exclusive_nonblocking
from hashlib import sha256
import io
import json
import logging
import os
from pathlib import Path
import subprocess
import sys
import traceback

from tools.abides_capture_replay import canonical, verify_engine, write_once
from tools.public_abides_capture import CaptureError, capture_from_engine, read_capture, write_capture, midnight_ns, NS
from tools.public_abides_state_intensity import PublicStateCase
from tools.public_event_stream_coverage import (
    PublicStreamAuditExtractor, digest, inspect_quote_age, verify_public_stream_audit,
)
from tools.public_recurrence_source_study import (
    ROOT, build_source_config, read_source_plan, registered_cases, git,
)

PLAN = ROOT / "research/public_event_stream_coverage_audit_precommit_20261130.json"
PLAN_SHA256 = "674955f3005b33753af63f50682efa53ad657b3b06c3260d3cf27352494e9400"
ORIGINAL_CODE = "eb4107b422f1286779ce0c1b60038f866bb45d53"


def now():
    return datetime.now(timezone.utc).isoformat()


def verify_prior_study(path):
    raw = Path(path).read_bytes()
    prior = json.loads(raw)
    if (sha256(PLAN.read_bytes()).hexdigest() != PLAN_SHA256 or
            prior.get("code_commit") != ORIGINAL_CODE or
            prior.get("schema_version") != "robot-detector-public-competing-recurrence-study-result-v1" or
            prior.get("all_registered_attempts_retained") is not True or
            [len(prior.get(k, [])) for k in ("calibration_outcomes", "evaluation_outcomes", "dependent_repeat_outcomes")]
            != [236, 420, 4]):
        raise ValueError("Completed original study and frozen separate replay protocol required")
    cases = registered_cases("calibration")[:4]
    prior_by_id = {r["case_id"]: r for r in prior["calibration_outcomes"]}
    originals = [prior_by_id[c["case_id"]] for c in cases]
    if any(r.get("status") not in ("SCORED", "ABSTAIN") for r in originals):
        raise ValueError("Planned original public captures unavailable; no replacement seed allowed")
    return prior, sha256(raw).hexdigest(), cases, originals


def execute_worker(engine_root, directory, expected_commit):
    directory = Path(directory)
    intent = json.loads((directory / "intent.json").read_text())
    if (git("rev-parse", "HEAD") != expected_commit or git("status", "--porcelain", "--untracked-files=no") or
            intent["code_commit"] != expected_commit or intent["coverage_protocol_sha256"] != PLAN_SHA256):
        raise ValueError("Replay worker must use clean committed code bound to its intent")
    _, original_sha, cases, originals = verify_prior_study(intent["original_report_path"])
    index = intent["case_index"]
    if type(index) is not int or not 0 <= index < 4 or original_sha != intent["original_report_sha256"]:
        raise ValueError("Replay original source binding differs")
    case, original = cases[index], originals[index]
    verify_engine(engine_root)
    plan, addendum = read_source_plan()
    config = build_source_config(plan, addendum, case)
    config_sha = digest(config.model_dump(mode="json"))
    if config_sha != original["configuration_sha256"]:
        raise ValueError("Replay configuration differs from the original case")
    origin = midnight_ns(plan["simulation"]["date"])
    extractor = PublicStreamAuditExtractor(plan["simulation"]["date"], origin + 34200*NS, origin + 34680*NS)
    from abides_markets.simulation import ResultProfile, run_simulation
    write_once(directory / "engine-start.json", {"at_utc": now(), "configuration_sha256": config_sha})
    before = logging.root.manager.disable
    logging.disable(logging.CRITICAL)
    try:
        with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            result = run_simulation(config, profile=ResultProfile.SUMMARY | ResultProfile.TRADE_ATTRIBUTION |
                                    ResultProfile.L2_SERIES, extractors=[extractor])
    finally:
        logging.disable(before)
    market = result.markets["ABM"]
    capture = capture_from_engine(list(market.trades), market.l2_series,
                                  simulation_date=plan["simulation"]["date"], requested_depth=5)
    write_capture(directory / "public-capture.json", capture)
    capture = read_capture(directory / "public-capture.json", expected_sha256=capture.content_sha256)
    audit = result.extensions[extractor.key]
    verify_public_stream_audit(capture, audit, expected_audit_sha256=digest(audit))
    if (audit["session_start_ns"] != extractor.session_start_ns or
            audit["session_end_ns"] != extractor.session_end_ns):
        raise CaptureError("SOURCE_AUDIT_SESSION_DIFFERS_FROM_REPLAY_CONFIGURATION")
    write_once(directory / "public-stream-audit.json", audit)
    public_case = PublicStateCase(capture, original["source_world_key"], case["case_id"],
                                  plan["simulation"]["analysis_start_ns_since_midnight"],
                                  plan["simulation"]["analysis_end_ns_since_midnight"])
    diagnostic = inspect_quote_age(public_case)
    write_once(directory / "quote-age-diagnostic.json", diagnostic)
    row = {"case_id": "coverage-replay-" + case["case_id"], "seed": case["seed"], "cohort": case["cohort"],
           "status": "SOURCE_AUDITED", "code_commit": expected_commit,
           "coverage_protocol_sha256": PLAN_SHA256, "configuration_sha256": config_sha,
           "original_report_sha256": original_sha, "original_capture_sha256": original["capture"]["full_public_tape_sha256"],
           "public_capture_sha256": capture.content_sha256,
           "original_capture_identical": capture.content_sha256 == original["capture"]["full_public_tape_sha256"],
           "public_stream_audit": audit, "public_stream_audit_sha256": digest(audit),
           "quote_age_diagnostic": diagnostic, "started_utc": intent["started_utc"], "finished_utc": now(),
           "additional_independent_trials": 0, "private_actor_identifiers_accessed": False}
    write_once(directory / "outcome.json", row)
    return row


def run_replays(engine_root, original_report, output_root):
    if git("status", "--porcelain", "--untracked-files=no"):
        raise ValueError("Replay parent requires clean committed code")
    code = git("rev-parse", "HEAD")
    prior, original_sha, cases, _ = verify_prior_study(original_report)
    engine = verify_engine(engine_root)
    root = Path(output_root).resolve()
    if not root.is_relative_to((ROOT / "data/raw").resolve()) or root == (ROOT / "data/raw").resolve():
        raise ValueError("Replay raw artifacts require a distinct ignored local directory")
    root.parent.mkdir(parents=True, exist_ok=True)
    lock_path = root.parent / ("coverage-replay-" + sha256(str(root).encode()).hexdigest()[:24] + ".lock")
    with lock_path.open("a+b") as lock:
        acquire_exclusive_nonblocking(lock)
        binding = {"code_commit": code, "coverage_protocol_sha256": PLAN_SHA256,
                   "original_report_sha256": original_sha, "engine": engine}
        if root.exists():
            saved = json.loads((root / "study-intent.json").read_text())
            if any(saved.get(k) != v for k, v in binding.items()):
                raise ValueError("Existing coverage replay has a different binding")
        else:
            root.mkdir(exist_ok=False)
            write_once(root / "study-intent.json", {**binding, "started_utc": now(), "planned_attempts": 4})
        rows = []
        for index, case in enumerate(cases):
            directory = root / case["case_id"]
            if directory.exists():
                if not (directory / "outcome.json").exists():
                    write_once(directory / "outcome.json", {"case_id": case["case_id"], "status": "FAILED",
                               "reason": "PRIOR_INCOMPLETE_ATTEMPT_NO_RETRY", "finished_utc": now()})
            else:
                directory.mkdir(exist_ok=False)
                write_once(directory / "intent.json", {**binding, "case_index": index, "started_utc": now(),
                           "original_report_path": str(Path(original_report).resolve())})
                command = [sys.executable, "-m", "tools.public_event_stream_replay", "--worker-directory", str(directory),
                           "--engine-root", str(engine_root), "--expected-commit", code]
                environment = dict(os.environ, OPENBLAS_NUM_THREADS="1", OMP_NUM_THREADS="1", MKL_NUM_THREADS="1")
                with (directory / "worker-private.log").open("wb") as log:
                    try:
                        process = subprocess.run(command, cwd=ROOT, env=environment, stdout=log,
                                                 stderr=subprocess.STDOUT, timeout=120)
                        reason = "WORKER_EXIT_" + str(process.returncode)
                    except subprocess.TimeoutExpired:
                        reason = "WORKER_TIMEOUT_NO_RETRY"
                if not (directory / "outcome.json").exists():
                    write_once(directory / "outcome.json", {"case_id": case["case_id"], "status": "FAILED",
                               "reason": reason, "finished_utc": now()})
            row = json.loads((directory / "outcome.json").read_text())
            if row.get("status") == "SOURCE_AUDITED" and (row.get("code_commit") != code or
                    row.get("coverage_protocol_sha256") != PLAN_SHA256 or row.get("original_report_sha256") != original_sha):
                raise ValueError("Existing replay outcome binding differs")
            rows.append(row)
            print(json.dumps({"case": case["case_id"], "status": row["status"]}), flush=True)
        report = {**binding, "schema_version": "robot-detector-public-stream-dependent-replay-v1",
                  "original_study_finished_utc": prior["finished_utc"], "finished_utc": now(), "outcomes": rows,
                  "all_four_attempts_retained": len(rows) == 4, "additional_independent_trials": 0,
                  "all_captures_identical_and_source_audited": all(r.get("status") == "SOURCE_AUDITED" and
                      r.get("original_capture_identical") is True for r in rows),
                  "independent_completeness_attestation": False, "old_model_or_source_study_changed": False}
        target = root / "aggregate-report.json"
        if not target.exists(): write_once(target, report)
        return json.loads(target.read_text())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--engine-root", type=Path, required=True)
    parser.add_argument("--original-report", type=Path)
    parser.add_argument("--output-root", type=Path)
    parser.add_argument("--worker-directory", type=Path)
    parser.add_argument("--expected-commit")
    args = parser.parse_args()
    if args.worker_directory:
        try:
            execute_worker(args.engine_root, args.worker_directory, args.expected_commit)
        except Exception as exc:
            traceback.print_exc()
            if not (args.worker_directory / "outcome.json").exists():
                intent = json.loads((args.worker_directory / "intent.json").read_text())
                write_once(args.worker_directory / "outcome.json", {
                    "case_index": intent["case_index"], "status": "FAILED", "finished_utc": now(),
                    "code_commit": args.expected_commit,
                    "reason": str(exc) if isinstance(exc, CaptureError) else type(exc).__name__,
                    "engine_start_record_present": (args.worker_directory / "engine-start.json").exists()})
            raise SystemExit(1)
    else:
        if not args.original_report or not args.output_root:
            parser.error("--original-report and --output-root required")
        result = run_replays(args.engine_root, args.original_report, args.output_root)
        print(json.dumps({"all_attempts_retained": result["all_four_attempts_retained"],
                          "all_identical_and_audited": result["all_captures_identical_and_source_audited"]}))


if __name__ == "__main__":
    main()
