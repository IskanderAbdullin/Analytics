"""Execute the fixed simulator study locally, with fresh processes per case.

No network or trading connector. All source attempts have exclusive intent
records. A calibration artifact must exist before evaluation workers launch.
"""
from __future__ import annotations

import argparse
from tools.file_lock import acquire_exclusive_nonblocking
from concurrent.futures import ThreadPoolExecutor, as_completed
from contextlib import redirect_stdout, redirect_stderr
from datetime import datetime, timezone
from fractions import Fraction
from hashlib import sha256
import io
import json
import logging
import os
from pathlib import Path
import subprocess
import sys
import time
import traceback

from tools.abides_capture_replay import canonical, verify_engine, write_once
from tools.public_abides_capture import PINNED_REVISION, capture_from_engine, read_capture, write_capture, midnight_ns
from tools.public_abides_state_intensity import PublicStateCase
from tools.public_competing_recurrence import score_public_competing_recurrence, TARGET_PERIOD_NS
from tools.public_finite_population_calibration import (
    apply_seed_block_calibration, calibrate_seed_block_maximum,
    finite_population_interval, maximum_calibration_violation_bound,
)
from tools.public_intensity_rescaling import Abstain
from tools.public_marked_recurrence import load_frozen_mark_model, project_marked_case, mark_strata
from tools.public_phase_concentration import load_frozen_state_model
from tools.public_recurrence_source_allocation import CALIBRATION_SEEDS, EVALUATION_SEEDS
from tools.research_seed_registry import read_ledger, audit_sources

ROOT = Path(__file__).resolve().parents[1]
PLAN = ROOT / "research/public_recurrence_source_study_precommit_20261130.json"
PLAN_SHA256 = "85b8a6f035efe1f1d5484c320ef74b7708574a7e6cd2a26d95b5bc63bc2bcee1"
ADDENDUM = ROOT / "research/public_recurrence_source_study_execution_addendum_20261130.json"
ADDENDUM_SHA256 = "fb7d90f01c7e2e5b2ca09644b4e02396c9d4cc371328235ef24e14d41d96bb0c"
NEGATIVE_COHORTS = ("poisson_noise_null", "fixed_20s_noise_hard_negative",
                    "momentum_noise_hard_negative", "single_large_slice_hard_negative")
POSITIVE_COHORTS = ("twap_45s_buy_1200", "twap_45s_sell_1200", "twap_45s_buy_400")


def utc_now():
    return datetime.now(timezone.utc).isoformat()


def digest(value):
    return sha256(canonical(value)).hexdigest()


def git(*args):
    return subprocess.check_output(["git", "-C", str(ROOT), *args], text=True).strip()


def read_source_plan():
    raw, addraw = PLAN.read_bytes(), ADDENDUM.read_bytes()
    if sha256(raw).hexdigest() != PLAN_SHA256 or sha256(addraw).hexdigest() != ADDENDUM_SHA256:
        raise ValueError("Frozen source protocol or prospective addendum checksum differs")
    plan, addendum = json.loads(raw), json.loads(addraw)
    a = plan["allocation"]
    if (tuple(a["calibration_seeds"]) != CALIBRATION_SEEDS or tuple(a["evaluation_seeds"]) != EVALUATION_SEEDS or
            len(CALIBRATION_SEEDS) != 59 or len(EVALUATION_SEEDS) != 60 or
            len(set(CALIBRATION_SEEDS + EVALUATION_SEEDS)) != 119 or
            set(CALIBRATION_SEEDS + EVALUATION_SEEDS) & set(a["excluded_previous_seeds"]) or
            plan["source_revision"] != PINNED_REVISION or
            tuple(plan["negative_cohorts"]) != NEGATIVE_COHORTS or
            tuple(plan["positive_cohorts"]) != POSITIVE_COHORTS or
            plan["max_total_engine_attempts"] != 660 or
            addendum["parent_protocol_sha256"] != PLAN_SHA256):
        raise ValueError("Source allocation or configuration drift")
    bound = maximum_calibration_violation_bound(a["population_size"], 59)
    if bound > Fraction(1, 20):
        raise ValueError("Source calibration size does not meet frozen risk bound")
    ledger = read_ledger(); audit_sources(ledger)
    by_id = {s["id"]: s for s in ledger["studies"]}
    for suffix, values in (("calibration", CALIBRATION_SEEDS), ("evaluation", EVALUATION_SEEDS)):
        item = by_id["public_competing_recurrence_" + suffix + "_20261130"]
        if tuple(item["seeds"]) != values or item.get("role") != suffix:
            raise ValueError("Source role differs from canonical allocation")
    return plan, addendum


def registered_cases(phase):
    if phase == "calibration":
        seeds, cohorts, prefix = CALIBRATION_SEEDS, NEGATIVE_COHORTS, "cal"
    elif phase == "evaluation":
        seeds, cohorts, prefix = EVALUATION_SEEDS, NEGATIVE_COHORTS + POSITIVE_COHORTS, "eval"
    elif phase == "repeat":
        seeds, cohorts, prefix = CALIBRATION_SEEDS[:1], NEGATIVE_COHORTS, "repeat"
    else:
        raise ValueError("Unknown source phase")
    return [{"case_id": f"{prefix}-{index:03d}-{cohort}", "phase": phase,
             "seed": seed, "cohort": cohort}
            for index, seed in enumerate(seeds, 1) for cohort in cohorts]


def check_case(case):
    if type(case) is not dict or set(case) != {"case_id", "phase", "seed", "cohort"}:
        raise ValueError("Exact registered source case required")
    if case not in registered_cases(case["phase"]):
        raise ValueError("Source case not allocated by the frozen protocol")


def build_source_config(plan, addendum, case):
    check_case(case)
    from abides_markets.config_system import SimulationBuilder
    from abides_markets.config_system.agent_configs import NoiseAgentConfig, MomentumAgentConfig, TWAPExecutionAgentConfig
    from abides_markets.config_system.models import ExchangeConfig
    setting = plan["cohorts"][case["cohort"]]
    common = plan["common_agent_configuration"]; simulation = plan["simulation"]
    builder = (SimulationBuilder().apply_template(simulation["base_template"])
               .ticker(simulation["instrument"]).date(simulation["date"])
               .start_time(simulation["start"]).end_time(simulation["end"])
               .exchange(ExchangeConfig(book_capture="l2", book_log_depth=simulation["book_depth_per_side"]))
               .seed(case["seed"]))
    builder.enable_agent(NoiseAgentConfig(multi_wake=common["noise_multi_wake"],
                         wake_up_freq=common["noise_wake_frequency"], poisson_arrival=setting["poisson_arrival"],
                         noise_mkt_close_time=common["noise_close_time"]), count=setting["noise_agents"])
    if setting.get("momentum_agents"):
        builder.enable_agent(MomentumAgentConfig(min_size=setting["momentum_min_size"],
                             max_size=setting["momentum_max_size"], wake_up_freq=setting["momentum_wake"],
                             poisson_arrival=setting["momentum_poisson_arrival"],
                             short_window=setting["momentum_short_window"], long_window=setting["momentum_long_window"]),
                             count=setting["momentum_agents"])
    if setting.get("slicing_agent_count"):
        frequency = setting["slice_frequency"]
        start, end = common["execution_start_offset"], common["execution_end_offset"]
        override = addendum["only_configuration_override"]
        if case["cohort"] == override["cohort"]:
            frequency, start, end = (override["slice_frequency"], override["execution_start_offset"],
                                     override["execution_end_offset"])
        builder.enable_agent(TWAPExecutionAgentConfig(start_time_offset=start, end_time_offset=end,
                             freq=frequency, direction=setting["direction"], quantity=setting["quantity"],
                             trade=common["execution_trade"], order_style=common["execution_order_style"]),
                             count=setting["slicing_agent_count"])
    return builder.build()


def load_models(plan):
    state = load_frozen_state_model(ROOT / plan["state_model_path"], expected_sha256=plan["state_model_sha256"])
    marks = load_frozen_mark_model(ROOT / plan["mark_model_path"], expected_sha256=plan["mark_model_sha256"],
                                   state_model=state)
    return state, marks


def read_calibration(path, expected_sha256):
    raw = Path(path).read_bytes()
    if sha256(raw).hexdigest() != expected_sha256:
        raise ValueError("Calibration artifact checksum differs")
    data = json.loads(raw)
    if data.get("source_plan_sha256") != PLAN_SHA256 or data.get("execution_addendum_sha256") != ADDENDUM_SHA256:
        raise ValueError("Calibration belongs to another source protocol")
    # Also validate threshold against retained blocks before any application.
    apply_seed_block_calibration(data, 0)
    return data


def execute_worker(engine_root, directory, *, expected_commit, calibration_path=None, calibration_sha256=None):
    """One fresh process: public inference file exists before oracle access."""
    directory = Path(directory)
    intent = json.loads((directory / "intent.json").read_text())
    case = intent["case"]
    check_case(case)
    if (git("rev-parse", "HEAD") != expected_commit or git("status", "--porcelain", "--untracked-files=no") or
            intent["code_commit"] != expected_commit or intent["source_plan_sha256"] != PLAN_SHA256 or
            intent["execution_addendum_sha256"] != ADDENDUM_SHA256):
        raise ValueError("Worker code/source intent binding differs")
    plan, addendum = read_source_plan()
    verify_engine(engine_root)
    state, marks = load_models(plan)
    calibration = None
    if case["phase"] == "evaluation":
        if not calibration_path or not calibration_sha256:
            raise ValueError("Evaluation cannot start before frozen calibration")
        calibration = read_calibration(calibration_path, calibration_sha256)
    from abides_markets.simulation import ResultProfile, run_simulation
    config = build_source_config(plan, addendum, case)
    configuration_sha = digest(config.model_dump(mode="json"))
    start = time.monotonic()
    write_once(directory / "engine-start.json", {"at_utc": utc_now(), "configuration_sha256": configuration_sha})
    previous_disable = logging.root.manager.disable
    logging.disable(logging.CRITICAL)
    try:
        with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            result = run_simulation(config, profile=ResultProfile.SUMMARY | ResultProfile.TRADE_ATTRIBUTION | ResultProfile.L2_SERIES)
    finally:
        logging.disable(previous_disable)
    market = result.markets["ABM"]
    if market.trades is None or market.l2_series is None:
        raise ValueError("Required engine public source profiles missing")
    capture = capture_from_engine(list(market.trades), market.l2_series,
                                  simulation_date=plan["simulation"]["date"], requested_depth=5)
    write_capture(directory / "public-capture.json", capture)
    capture = read_capture(directory / "public-capture.json", expected_sha256=capture.content_sha256)
    world = digest({"engine_revision": PINNED_REVISION, "seed": case["seed"],
                    "configuration_sha256": configuration_sha})
    public_case = PublicStateCase(capture, world, f"source-{case['seed']}-{case['cohort']}",
                                  plan["simulation"]["analysis_start_ns_since_midnight"],
                                  plan["simulation"]["analysis_end_ns_since_midnight"])
    summary = None
    try:
        summary, full_scan = score_public_competing_recurrence(state, marks, public_case)
        write_once(directory / "full-marked-scan.json", full_scan)
        write_once(directory / "public-score.json", summary)
        outcome = {"status": "SCORED", "candidate_score": summary["candidate_score"],
                   "public_score_sha256": digest(summary), "score": summary}
        if calibration is not None:
            outcome["decision"] = apply_seed_block_calibration(calibration, summary["candidate_score"])
            outcome["calibration_sha256"] = calibration_sha256
    except Abstain as exc:
        outcome = {"status": "ABSTAIN", "reason": str(exc)}
    inference = {**case, **outcome, "public_inference_completed_utc": utc_now(),
                 "full_public_capture_sha256": capture.content_sha256}
    write_once(directory / "public-inference-before-oracle.json", inference)

    # This is the first access to private actor identifiers. They are never
    # written to a capture, score, public case report or feature model.
    controlled = {a.agent_id for a in result.agents if str(a.agent_name).startswith("TWAP_EXECUTION_AGENT_")}
    expected_controlled = plan["cohorts"][case["cohort"]].get("slicing_agent_count", 0)
    if len(controlled) != expected_controlled:
        raise ValueError("Configured slicing-agent count does not match posthoc source")
    fills = [t for t in market.trades if t.passive_agent_id in controlled or t.aggressive_agent_id in controlled]
    origin = midnight_ns(capture.simulation_date)
    window_fills = [t for t in fills if public_case.start_ns < int(t.time_ns)-origin < public_case.end_ns]
    controlled_times = {int(t.time_ns)-origin for t in window_fills}
    pulse_overlap = None
    if summary is not None:
        _, projected_marks = project_marked_case(public_case)
        selected_times = dict(mark_strata(marks, projected_marks))[summary["selected_stratum"]]
        pulse = summary["selected_target_pulse"]
        public_pulse = {t for t in selected_times if (t-pulse["phase_ns"]) % TARGET_PERIOD_NS < pulse["width_ns"]}
        pulse_overlap = len(controlled_times & public_pulse)
    oracle = {"configured_slicing_agents": len(controlled),
              "controlled_execution_rows_full_session": len(fills),
              "controlled_execution_rows_analysis_window": len(window_fills),
              "controlled_execution_clusters_analysis_window": len(controlled_times),
              "controlled_quantity_analysis_window": sum(int(t.quantity) for t in window_fills),
              "controlled_clusters_in_selected_public_pulse": pulse_overlap,
              "assessed_after_public_inference_file": True,
              "target45s_cohort_by_prior_assignment": case["cohort"] in POSITIVE_COHORTS,
              "private_actor_identifiers_exported": False}
    row = {**case, **outcome, "configuration_sha256": configuration_sha,
           "source_world_key": world, "capture": capture.summary(),
           "posthoc_source_accounting": oracle, "public_inference_sha256": digest(inference),
           "started_utc": intent["started_utc"], "finished_utc": utc_now(),
           "worker_elapsed_seconds": time.monotonic()-start,
           "code_commit": expected_commit, "source_plan_sha256": PLAN_SHA256,
           "execution_addendum_sha256": ADDENDUM_SHA256}
    write_once(directory / "outcome.json", row)
    return row


def _failed_outcome(directory, case, reason, code, *, filename="outcome.json"):
    directory = Path(directory)
    row = {**case, "status": "FAILED", "error_type": reason,
           "code_commit": code, "source_plan_sha256": PLAN_SHA256,
           "execution_addendum_sha256": ADDENDUM_SHA256, "finished_utc": utc_now(),
           "engine_start_record_present": (directory / "engine-start.json").exists()}
    write_once(directory / filename, row)
    return row


def _read_outcome(directory, case, code):
    row = json.loads((directory / "outcome.json").read_text())
    if (type(row) is not dict or any(row.get(k) != v for k, v in case.items()) or row.get("code_commit") != code or
            row.get("source_plan_sha256") != PLAN_SHA256 or row.get("execution_addendum_sha256") != ADDENDUM_SHA256 or
            row.get("status") not in ("SCORED", "ABSTAIN", "FAILED")):
        raise ValueError("Existing outcome does not match the registered source attempt")
    if row["status"] == "SCORED":
        if digest(row["score"]) != row["public_score_sha256"] or row["candidate_score"] != row["score"]["candidate_score"]:
            raise ValueError("Existing public source score digest differs")
    return row


def _existing_outcome_or_failure(directory, case, code):
    recovery = directory / "unverifiable-outcome-failure.json"
    if recovery.exists():
        row = json.loads(recovery.read_text())
        if any(row.get(k) != v for k, v in case.items()) or row.get("code_commit") != code or row.get("status") != "FAILED":
            raise ValueError("Failure recovery belongs to a different registered attempt")
        return row
    try:
        return _read_outcome(directory, case, code)
    except (ValueError, KeyError, TypeError) as exc:
        # Preserve the original unverifiable bytes; never silently rerun the
        # engine or promote a partial write to a successful source outcome.
        return _failed_outcome(directory, case, "UNVERIFIABLE_OUTCOME_" + type(exc).__name__, code,
                                filename="unverifiable-outcome-failure.json")


def run_case_subprocess(case, output_root, engine_root, code, *, calibration_path=None, calibration_sha256=None):
    check_case(case)
    directory = Path(output_root) / "cases" / case["case_id"]
    if directory.exists():
        if (directory / "outcome.json").is_file():
            return _existing_outcome_or_failure(directory, case, code)
        # A prior registered intent without a verifiable completed outcome is
        # spent as a failed attempt. It is not silently launched a second time.
        return _failed_outcome(directory, case, "PRIOR_ATTEMPT_INCOMPLETE_NO_RETRY", code)
    directory.mkdir(parents=True, exist_ok=False)
    write_once(directory / "intent.json", {"case": case, "code_commit": code,
               "source_plan_sha256": PLAN_SHA256, "execution_addendum_sha256": ADDENDUM_SHA256,
               "started_utc": utc_now(), "calibration_sha256": calibration_sha256})
    command = [sys.executable, "-m", "tools.public_recurrence_source_study", "--worker-directory", str(directory),
               "--engine-root", str(engine_root), "--expected-commit", code]
    if calibration_path:
        command.extend(["--calibration-path", str(calibration_path), "--calibration-sha256", calibration_sha256])
    environment = os.environ.copy()
    environment.update(OPENBLAS_NUM_THREADS="1", OMP_NUM_THREADS="1", MKL_NUM_THREADS="1")
    try:
        with (directory / "worker-private.log").open("wb") as log:
            process = subprocess.run(command, cwd=ROOT, env=environment, stdout=log, stderr=subprocess.STDOUT, timeout=120)
        if (directory / "outcome.json").exists():
            return _existing_outcome_or_failure(directory, case, code)
        return _failed_outcome(directory, case, f"WORKER_EXIT_{process.returncode}_WITHOUT_OUTCOME", code)
    except subprocess.TimeoutExpired:
        if (directory / "outcome.json").exists():
            return _existing_outcome_or_failure(directory, case, code)
        return _failed_outcome(directory, case, "WORKER_TIMEOUT_NO_RETRY", code)


def run_phase(phase, output_root, engine_root, code, **kwargs):
    cases = registered_cases(phase)
    rows = {}
    with ThreadPoolExecutor(max_workers=2) as executor:
        futures = {executor.submit(run_case_subprocess, case, output_root, engine_root, code, **kwargs): case for case in cases}
        for future in as_completed(futures):
            case = futures[future]
            rows[case["case_id"]] = future.result()
            print(json.dumps({"phase": phase, "completed": len(rows), "total": len(cases),
                              "case_id": case["case_id"], "status": rows[case["case_id"]]["status"]}), flush=True)
    return [rows[c["case_id"]] for c in cases]


def summarize_evaluation(plan, calibration, rows):
    expected = registered_cases("evaluation")
    if len(rows) != len(expected) or {(r["seed"], r["cohort"]) for r in rows} != {(r["seed"], r["cohort"]) for r in expected}:
        raise ValueError("Evaluation outcomes incomplete or duplicated")
    by_key = {(r["seed"], r["cohort"]): r for r in rows}
    m = calibration["population_size_after_calibration"]
    def endpoint(count):
        return {"count": count, "denominator_seed_blocks": len(EVALUATION_SEEDS),
                "fraction": count/len(EVALUATION_SEEDS),
                "central_95_percent": finite_population_interval(count, len(EVALUATION_SEEDS), m),
                "individual_one_sided_95_percent_bounds": finite_population_interval(
                    count, len(EVALUATION_SEEDS), m, tail=Fraction(1, 20))}
    metrics = []
    for cohort in NEGATIVE_COHORTS + POSITIVE_COHORTS:
        cohort_rows = [by_key[s, cohort] for s in EVALUATION_SEEDS]
        scored = [r for r in cohort_rows if r["status"] == "SCORED"]
        alarms = sum(apply_seed_block_calibration(calibration, r["candidate_score"])["target_pattern_flagged"] for r in scored)
        visible = sum(r.get("posthoc_source_accounting", {}).get("controlled_execution_clusters_analysis_window", 0) > 0
                      for r in cohort_rows)
        metrics.append({"cohort": cohort, "scored": len(scored), "abstained": sum(r["status"] == "ABSTAIN" for r in cohort_rows),
                        "failed": sum(r["status"] == "FAILED" for r in cohort_rows), "alarm_incidence": endpoint(alarms),
                        "cases_with_observed_controlled_executions": visible,
                        "scored_coverage": len(scored)/len(EVALUATION_SEEDS)})
    any_null = sum(any(by_key[s, c]["status"] == "SCORED" and
                      apply_seed_block_calibration(calibration, by_key[s, c]["candidate_score"])["target_pattern_flagged"]
                      for c in NEGATIVE_COHORTS) for s in EVALUATION_SEEDS)
    primary = next(r for r in metrics if r["cohort"] == plan["primary_sensitivity_cohort"])
    null = endpoint(any_null)
    gate = {"primary_sensitivity_at_least_0_8": primary["alarm_incidence"]["fraction"] >= .8,
            "primary_sensitivity_one_sided_95_lower_at_least_0_65":
                primary["alarm_incidence"]["individual_one_sided_95_percent_bounds"]["lower_fraction"] >= .65,
            "null_family_one_sided_95_upper_at_most_0_05":
                null["individual_one_sided_95_percent_bounds"]["upper_fraction"] <= .05,
            "every_cohort_scored_coverage_at_least_0_95": all(r["scored_coverage"] >= .95 for r in metrics)}
    return {"primary_any_negative_alarm_per_seed": null, "cohort_outcomes": metrics,
            "numerical_gates_before_repeat_check": gate,
            "cohorts_within_seed_are_paired_not_independent_trials": True,
            "bounds_are_individual_not_joint_simultaneous_95_percent": True,
            "real_market_fdr_known": False}


def _run_study_locked(engine_root, output_root):
    plan, addendum = read_source_plan()
    if git("status", "--porcelain", "--untracked-files=no"):
        raise ValueError("Source study requires a clean, committed, isolated checkout")
    code = git("rev-parse", "HEAD")
    engine = verify_engine(engine_root)
    load_models(plan)
    output_root = Path(output_root).resolve()
    if not output_root.is_relative_to((ROOT / "data/raw").resolve()):
        raise ValueError("Full source artifacts must remain under ignored data/raw")
    binding = {"code_commit": code, "source_plan_sha256": PLAN_SHA256,
               "execution_addendum_sha256": ADDENDUM_SHA256, "engine": engine}
    if output_root.exists():
        intent = json.loads((output_root / "study-intent.json").read_text())
        if any(intent.get(k) != v for k, v in binding.items()):
            raise ValueError("Existing study has a different frozen binding")
        if (output_root / "aggregate-report.json").exists():
            completed = json.loads((output_root / "aggregate-report.json").read_text())
            if any(completed.get(k) != v for k, v in binding.items()) or not completed.get("all_registered_attempts_retained"):
                raise ValueError("Existing final study report binding differs")
            return completed
    else:
        output_root.mkdir(parents=True, exist_ok=False)
        intent = {**binding, "started_utc": utc_now(), "planned_total_attempts": 660}
        write_once(output_root / "study-intent.json", intent)
    # Build every cohort without running an engine before the first intent.
    representative = [next(c for c in registered_cases("evaluation") if c["cohort"] == cohort)
                      for cohort in NEGATIVE_COHORTS + POSITIVE_COHORTS]
    for case in representative:
        build_source_config(plan, addendum, case)
    controls = run_phase("calibration", output_root, engine_root, code)
    calibration = calibrate_seed_block_maximum(controls, seeds=CALIBRATION_SEEDS, cohorts=NEGATIVE_COHORTS,
                                               population_size=plan["allocation"]["population_size"])
    calibration.update(source_plan_sha256=PLAN_SHA256, execution_addendum_sha256=ADDENDUM_SHA256,
                       code_commit=code, calibration_outcomes_sha256=digest(controls),
                       state_model_sha256=plan["state_model_sha256"], mark_model_sha256=plan["mark_model_sha256"])
    calibration_path = output_root / "calibration.json"
    if calibration_path.exists():
        previous = json.loads(calibration_path.read_text())
        if {k: v for k, v in previous.items() if k != "frozen_utc"} != calibration:
            raise ValueError("Previously frozen calibration differs; cannot replace it")
        calibration = previous
    else:
        calibration["frozen_utc"] = utc_now()
        write_once(calibration_path, calibration)
    calibration_sha = sha256(calibration_path.read_bytes()).hexdigest()
    print(json.dumps({"phase": "calibration_frozen", "sha256": calibration_sha,
                      "threshold": calibration["threshold"], "positive_infinity": calibration["threshold_positive_infinity"]}), flush=True)
    evaluation = run_phase("evaluation", output_root, engine_root, code,
                            calibration_path=calibration_path, calibration_sha256=calibration_sha)
    repeats = run_phase("repeat", output_root, engine_root, code)
    original = {r["cohort"]: r for r in controls if r["seed"] == CALIBRATION_SEEDS[0]}
    repeat_checks = []
    for row in repeats:
        first = original[row["cohort"]]
        equal = (row["status"] == first["status"] == "SCORED" and
                 row["capture"]["full_public_tape_sha256"] == first["capture"]["full_public_tape_sha256"] and
                 row["configuration_sha256"] == first["configuration_sha256"] and
                 row["public_score_sha256"] == first["public_score_sha256"])
        repeat_checks.append({"cohort": row["cohort"], "seed": row["seed"], "public_capture_and_score_identical": equal,
                              "additional_independent_trials": 0})
    result = {**intent, "schema_version": "robot-detector-public-competing-recurrence-study-result-v1",
              "finished_utc": utc_now(), "calibration_sha256": calibration_sha,
              "calibration": calibration, "calibration_outcomes": controls,
              "evaluation_outcomes": evaluation, "dependent_repeat_outcomes": repeats,
              "dependent_repeat_checks": repeat_checks,
              "evaluation": summarize_evaluation(plan, calibration, evaluation),
              "allocated_seed_blocks": 119, "original_seed_cohort_cases": len(controls)+len(evaluation),
              "all_registered_attempts_retained": len(controls)+len(evaluation)+len(repeats) == 660,
              "scientific_release_achieved": False, "independent_review_required": True,
              "physical_owner_identity_known": False, "real_market_fdr_known": False,
              "raw_tapes_or_private_identifiers_exported": False}
    result["useful_candidate_numerical_gate_passed"] = (
        all(result["evaluation"]["numerical_gates_before_repeat_check"].values()) and
        all(r["public_capture_and_score_identical"] for r in repeat_checks))
    write_once(output_root / "aggregate-report.json", result)
    return result


def run_study(engine_root, output_root):
    output_root = Path(output_root).resolve()
    raw_root = (ROOT / "data/raw").resolve()
    if not output_root.is_relative_to(raw_root) or output_root == raw_root:
        raise ValueError("A distinct ignored source-study output directory is required")
    raw_root.mkdir(parents=True, exist_ok=True)
    lock_path = raw_root / ("study-" + sha256(str(output_root).encode()).hexdigest()[:24] + ".lock")
    with lock_path.open("a+b") as lock:
        try:
            acquire_exclusive_nonblocking(lock)
        except BlockingIOError as exc:
            raise ValueError("This exact study already has an active parent process") from exc
        return _run_study_locked(engine_root, output_root)


def configuration_preflight(engine_root):
    plan, addendum = read_source_plan()
    engine = verify_engine(engine_root)
    state, marks = load_models(plan)
    rows = []
    for cohort in NEGATIVE_COHORTS + POSITIVE_COHORTS:
        case = next(c for c in registered_cases("evaluation") if c["cohort"] == cohort)
        config = build_source_config(plan, addendum, case).model_dump(mode="json")
        rows.append({"cohort": cohort, "configuration_sha256": digest(config),
                     "configuration_constructed_without_engine_execution": True})
    return {"schema_version": "robot-detector-prospective-source-config-preflight-v1",
            "at_utc": utc_now(), "engine": engine,
            "state_model_sha256": state.parameter_sha256, "mark_model_sha256": marks.parameter_sha256,
            "cohort_configurations": rows, "engine_execution_attempts": 0,
            "source_plan_sha256": PLAN_SHA256, "execution_addendum_sha256": ADDENDUM_SHA256,
            "new_source_outcomes_inspected": False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--engine-root", type=Path, required=True)
    parser.add_argument("--output-root", type=Path)
    parser.add_argument("--worker-directory", type=Path)
    parser.add_argument("--expected-commit")
    parser.add_argument("--calibration-path", type=Path)
    parser.add_argument("--calibration-sha256")
    parser.add_argument("--preflight-report", type=Path)
    args = parser.parse_args()
    if args.preflight_report:
        if args.worker_directory or args.output_root:
            parser.error("Preflight is a separate mode and starts no source study")
        report = configuration_preflight(args.engine_root)
        args.preflight_report.parent.mkdir(parents=True, exist_ok=True)
        args.preflight_report.write_text(json.dumps(report, indent=2) + "\n")
        print(json.dumps({"report": str(args.preflight_report), "configurations_built": 7, "engine_executions": 0}))
    elif args.worker_directory:
        try:
            execute_worker(args.engine_root, args.worker_directory, expected_commit=args.expected_commit,
                           calibration_path=args.calibration_path, calibration_sha256=args.calibration_sha256)
        except Exception as exc:
            # Full exception is retained only in ignored private diagnostics.
            traceback.print_exc()
            if not (args.worker_directory / "outcome.json").exists():
                intent = json.loads((args.worker_directory / "intent.json").read_text())
                _failed_outcome(args.worker_directory, intent["case"], type(exc).__name__, args.expected_commit)
            raise SystemExit(1)
    else:
        if not args.output_root:
            parser.error("--output-root is required for the complete registered study")
        result = run_study(args.engine_root, args.output_root)
        print(json.dumps({"report": str(args.output_root / "aggregate-report.json"),
                          "all_attempts_retained": result["all_registered_attempts_retained"],
                          "useful_candidate_numerical_gate_passed": result["useful_candidate_numerical_gate_passed"]}))


if __name__ == "__main__":
    main()
