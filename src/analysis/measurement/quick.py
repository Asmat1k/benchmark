import argparse
import json
import secrets
from pathlib import Path

from measurement.metrics import run_metrics
from measurement.raw import read, require, write
from runtime_config import config
from series_config import BROWSER_START_MS

QUICK_WARMUP_LIMIT = 20
QUICK_MEASUREMENT_LIMIT = 200
QUICK_TIMEOUT_SECONDS = 45
FIELDS = (
    "Q_ms",
    "S_pct",
    "U_pct",
    "completed",
    "unanswered_sent_pct",
)


# Keep quick checks short and allow time for at least one checkpoint.
def prepare(directory):
    plan = config("plan")
    limits = config("thresholds")
    policy = config("policy")
    design = policy["design"]
    profile = design["profiles"][-1]
    warmup = min(plan["warmup_slots"], QUICK_WARMUP_LIMIT)
    measured = min(plan["measurement_slots"], QUICK_MEASUREMENT_LIMIT)
    duration = (warmup + measured - 1) * plan["interval_ms"] + limits["horizon_ms"]
    checkpoint = min(policy["limits"]["checkpoint_interval_ms"], duration // 2)
    for mode in design["modes"]:
        write(
            directory / f"{mode}.run.json",
            dict(
                mode=mode,
                run_id=mode,
                profile=profile,
                nonce=str(secrets.randbits(64)),
                frame_bytes=plan["frame_bytes"],
                checkpoint_interval_ms=checkpoint,
                warmup_slots=warmup,
                measurement_slots=measured,
                interval_ms=plan["interval_ms"],
                queue_limit_bytes=plan["queue_limit_bytes"],
                deadline_ms=limits["deadline_ms"],
                horizon_ms=limits["horizon_ms"],
            ),
        )
    timeout = max(QUICK_TIMEOUT_SECONDS, (duration + BROWSER_START_MS + 999) // 1000)
    return profile, timeout, *design["modes"]


# Validate the page and checkpoint identities before measuring steady-state slots.
def summarize(directory, mode, profile):
    run_id = mode
    spec = read(directory / f"{run_id}.run.json")
    page = read(directory / f"{run_id}.json")
    checkpoint = read(directory / f"{run_id}.partial.json")
    require(
        spec["run_id"] == checkpoint["run_id"] == run_id
        and spec["mode"] == mode
        and spec["profile"] == profile
        and checkpoint["status"] == "partial"
        and len(checkpoint["slots"]) == spec["warmup_slots"] + spec["measurement_slots"]
        and all(slot["nonce"] == spec["nonce"] for slot in checkpoint["slots"]),
        f"{run_id}: unexpected run or checkpoint",
    )
    warmup = spec["warmup_slots"]
    planned = spec["measurement_slots"]
    require(len(page["slots"]) == warmup + planned, f"{run_id}: incomplete page")
    for index, slot in enumerate(page["slots"]):
        phase = int(index >= warmup)
        require(
            slot["run_id"] == run_id
            and slot["nonce"] == spec["nonce"]
            and slot["phase"] == phase
            and slot["seq"] == str(index - phase * warmup),
            f"{run_id}: slot identity mismatch",
        )
    metrics, _ = run_metrics(
        page["slots"][warmup:],
        page["events"],
        [],
        spec["deadline_ms"],
        spec["horizon_ms"],
    )
    errors = (
        "invalid",
        "framing_errors",
        "disconnects",
        "api_errors",
        "write_rejections",
        "backpressure_errors",
    )
    require(metrics["completed"] > 0, f"{run_id}: no valid measurement echoes")
    for key in errors:
        require(metrics[key] == 0, f"{run_id}: {key}={metrics[key]}")
    return {
        "planned": planned,
        **{key: metrics[key] for key in FIELDS},
    }


# Summarize the integration check for each transport.
def report(directory):
    design = config("policy")["design"]
    profile = design["profiles"][-1]
    return dict(
        kind="integration",
        profile=profile,
        diagnostic_only=True,
        runs={mode: summarize(directory, mode, profile) for mode in design["modes"]},
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("directory", type=Path)
    parser.add_argument("--prepare", action="store_true")
    args = parser.parse_args()
    if args.prepare:
        print(*prepare(args.directory))
        raise SystemExit(0)
    summary = report(args.directory)
    write(args.directory / "report.json", summary)
    print(json.dumps(summary, indent=2))
