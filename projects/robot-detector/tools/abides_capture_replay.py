"""Execute the frozen four-case public-capture engineering replay locally.

All cases use already-spent seed 3301. These are dependent engineering replays,
not new independent statistical trials. No broker or market-data connection.
"""
from __future__ import annotations

import argparse
from contextlib import redirect_stdout, redirect_stderr
from datetime import datetime, timezone
from hashlib import sha256
import importlib.metadata
import io
import json
import logging
from pathlib import Path
import platform
import subprocess
import sys
import time
import traceback

from tools.public_abides_capture import (
    PINNED_REVISION, NS, capture_from_engine, read_capture, write_capture,
)
from tools.public_abides_capture_quality import audit_capture_window

ROOT = Path(__file__).resolve().parents[1]
PLAN = ROOT / "research/abides_capture_replay_precommit_20261130.json"
CASES = ((3301, "poisson_noise_null", 1), (3301, "poisson_noise_null", 2),
         (3301, "fixed_20s_noise_hard_negative", 1), (3301, "twap_45s_positive", 1))


def canonical(value):
    return (json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False) + "\n").encode()


def frozen_plan():
    p = json.loads(PLAN.read_text())
    actual = tuple((r["seed"], r["cohort"], r["repetition"]) for r in p["planned_cases"])
    if (actual != CASES or p["max_engine_executions"] != 4 or
            p["upstream_revision"] != PINNED_REVISION or p["simulation_date"] != "20210205" or
            p["simulation_start"] != "09:30:00" or p["simulation_end"] != "09:38:00" or
            p["analysis_start"] != "09:31:00" or p["analysis_end"] != "09:37:00" or
            p["profiles"] != ["SUMMARY", "TRADE_ATTRIBUTION", "L2_SERIES"] or
            p["book_depth_per_side"] != 5 or p["new_evaluation_seeds_allocated"] is not False):
        raise ValueError("Frozen engineering replay plan drift")
    ledger = json.loads((ROOT / "research/seed_registry.json").read_text())
    studies = [s for s in ledger["studies"] if s.get("id") == "genuine_abides_public_grid_replicate_40seeds"]
    if len(studies) != 1 or 3301 not in studies[0]["seeds"]:
        raise ValueError("Replay seed does not belong to the existing spent source study")
    return p


def verify_engine(root):
    root = Path(root).resolve()
    def git(*args):
        return subprocess.check_output(["git", "-C", str(root), *args], text=True).strip()
    if git("rev-parse", "HEAD") != PINNED_REVISION:
        raise ValueError("Wrong ABIDES revision")
    if git("status", "--porcelain", "--untracked-files=no"):
        raise ValueError("Modified pinned engine source")
    # The upstream markets wheel force-includes abides_core, even in editable
    # installations. Select the verified checkout explicitly before first import
    # so that a bundled site-packages copy cannot silently shadow that checkout.
    for name in ("abides_core", "abides_markets"):
        loaded = sys.modules.get(name)
        if loaded is not None and not Path(loaded.__file__).resolve().is_relative_to(root):
            raise ValueError("A different engine source was already imported")
    for folder in (root / "abides-core", root / "abides-markets"):
        if not folder.is_dir():
            raise ValueError("Pinned engine package directory missing")
        sys.path.insert(0, str(folder))
    import abides_core
    import abides_markets
    for module in (abides_core, abides_markets):
        if not Path(module.__file__).resolve().is_relative_to(root):
            raise ValueError("Imported engine is not the checked pinned source")
    return {
        "revision": PINNED_REVISION,
        "git_tree": git("rev-parse", "HEAD^{tree}"),
        "tracked_worktree_clean": True,
        "import_resolution": "explicit_verified_checkout_paths_before_site_packages",
        "license_sha256": sha256((root / "LICENSE").read_bytes()).hexdigest(),
        "python_version": platform.python_version(),
        "dependencies": dict(sorted((d.metadata["Name"], d.version)
                                    for d in importlib.metadata.distributions())),
    }


def build_config(seed, cohort):
    if (seed, cohort) not in {(s, c) for s, c, _ in CASES}:
        raise ValueError("Case not preregistered")
    from abides_markets.config_system import SimulationBuilder
    from abides_markets.config_system.agent_configs import NoiseAgentConfig, TWAPExecutionAgentConfig
    from abides_markets.config_system.models import ExchangeConfig
    parent = json.loads((ROOT / "research/abides_public_grid_160case_precommit_20261121.json").read_text())
    setting = parent["unchanged_original_cohort_config"][cohort]
    builder = (SimulationBuilder().apply_template("liquid_market")
               .ticker("ABM").date("20210205").start_time("09:30:00").end_time("09:38:00")
               .exchange(ExchangeConfig(book_capture="l2", book_log_depth=5)).seed(seed))
    builder.enable_agent(NoiseAgentConfig(
        multi_wake=True, wake_up_freq="20s", poisson_arrival=setting["poisson_arrival"],
        noise_mkt_close_time="09:38:00"), count=setting["noise_agents"])
    if cohort == "twap_45s_positive":
        builder.enable_agent(TWAPExecutionAgentConfig(
            start_time_offset="00:01:00", end_time_offset="00:01:00", freq="45s",
            direction="BID", quantity=1200, trade=True, order_style="market"), count=1)
    return builder.build()


def execute_one(seed, cohort):
    from abides_markets.simulation import ResultProfile, run_simulation
    config = build_config(seed, cohort)
    config_digest = sha256(canonical(config.model_dump(mode="json"))).hexdigest()
    old_disable = logging.root.manager.disable
    logging.disable(logging.CRITICAL)
    try:
        # The public report never includes engine logs with private actor IDs.
        with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            result = run_simulation(config, profile=(ResultProfile.SUMMARY |
                                    ResultProfile.TRADE_ATTRIBUTION | ResultProfile.L2_SERIES))
    finally:
        logging.disable(old_disable)
    market = result.markets["ABM"]
    if market.trades is None or market.l2_series is None:
        raise ValueError("Required execution and L2 profiles were not captured")
    public = capture_from_engine(list(market.trades), market.l2_series,
                                 simulation_date="20210205", requested_depth=5)
    # Post-public-projection source accounting only; identities never leave here.
    controlled = {a.agent_id for a in result.agents
                  if str(a.agent_name).startswith("TWAP_EXECUTION_AGENT_")}
    controlled_fills = sum(t.passive_agent_id in controlled or t.aggressive_agent_id in controlled
                           for t in market.trades)
    if len(controlled) != (1 if cohort == "twap_45s_positive" else 0):
        raise ValueError("Configured scenario attribution count differs")
    if cohort != "twap_45s_positive" and controlled_fills:
        raise ValueError("Negative scenario contains controlled executions")
    return public, config_digest, {
        "postprojection_controlled_execution_rows": controlled_fills,
        "configured_controlled_agent_count": len(controlled),
        "private_actor_ids_in_public_projection": False,
    }


def write_once(path, data):
    with Path(path).open("xb") as file:
        file.write(canonical(data))


def run(engine_root, output_root):
    plan = frozen_plan()
    engine = verify_engine(engine_root)
    output_root = Path(output_root).resolve()
    output_root.mkdir(parents=True, exist_ok=False)
    started = datetime.now(timezone.utc).isoformat()
    source_commit = subprocess.check_output(["git", "-C", str(ROOT), "rev-parse", "HEAD"], text=True).strip()
    write_once(output_root / "run-intent.json", {
        "started_utc": started, "code_commit": source_commit,
        "plan_sha256": sha256(PLAN.read_bytes()).hexdigest(),
        "classification": plan["classification"], "engine": engine,
        "case_count": len(CASES), "new_independent_worlds": 0,
    })
    rows = []
    for index, (seed, cohort, repetition) in enumerate(CASES, 1):
        case_id = f"case-{index:02d}"
        write_once(output_root / f"{case_id}-intent.json", {
            "seed": seed, "cohort": cohort, "repetition": repetition,
            "status": "INTENT_RECORDED_OUTCOME_NOT_YET_KNOWN",
        })
        began = time.monotonic()
        row = {"case_id": case_id, "seed": seed, "cohort": cohort, "repetition": repetition}
        try:
            public, config_sha, truth_count = execute_one(seed, cohort)
            path = output_root / f"{case_id}-public.json"
            digest = write_capture(path, public)
            if read_capture(path, expected_sha256=digest) != public:
                raise ValueError("Capture readback differs")
            row.update(status="CAPTURED", configuration_sha256=config_sha,
                       capture=public.summary(),
                       quality=audit_capture_window(public, start_ns=34_260 * NS, end_ns=34_620 * NS),
                       postprojection_scenario_accounting=truth_count)
        except Exception as exc:
            # Local diagnostics remain alongside the ignored raw capture. Their
            # content is never included in the public aggregate or console log.
            with (output_root / f"{case_id}-local-error.txt").open("x") as diagnostic:
                diagnostic.write(traceback.format_exc())
            row.update(status="FAILED", error_type=type(exc).__name__,
                       error_detail="Local diagnostic retained; no automatic retry and no private exception content exported")
        row["elapsed_seconds"] = round(time.monotonic() - began, 6)
        write_once(output_root / f"{case_id}-result.json", row)
        rows.append(row)
        print(json.dumps({"case": case_id, "status": row["status"]}), flush=True)
    successful = rows[0]["status"] == rows[1]["status"] == "CAPTURED"
    deterministic = successful and (rows[0]["capture"]["full_public_tape_sha256"] ==
                                    rows[1]["capture"]["full_public_tape_sha256"] and
                                    rows[0]["configuration_sha256"] == rows[1]["configuration_sha256"])
    report = {
        "schema_version": "robot-detector-public-capture-replay-result-v1",
        "started_utc": started, "finished_utc": datetime.now(timezone.utc).isoformat(),
        "code_commit": source_commit, "plan_sha256": sha256(PLAN.read_bytes()).hexdigest(),
        "engine": engine, "classification": plan["classification"],
        "attempted_engine_executions": len(rows), "new_independent_worlds": 0,
        "same_world_replay_public_bytes_identical": deterministic,
        "all_attempted_outcomes": rows,
        "raw_rows_or_private_ids_exported_in_report": False,
        "independent_source_completeness_attested": False,
        "scientific_release_achieved": False,
        "real_market_fdr_known": False,
    }
    write_once(output_root / "aggregate-report.json", report)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--engine-root", type=Path, required=True)
    parser.add_argument("--output-root", type=Path, required=True)
    args = parser.parse_args()
    report = run(args.engine_root, args.output_root)
    print(json.dumps({"report": str(args.output_root / "aggregate-report.json"),
                      "attempts": report["attempted_engine_executions"],
                      "replay_identical": report["same_world_replay_public_bytes_identical"]}))
    if any(r["status"] != "CAPTURED" for r in report["all_attempted_outcomes"]):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
