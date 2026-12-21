import argparse
import json
from pathlib import Path

from execution.schedule import MODES
from measurement.metrics import run_metrics
from measurement.raw import read, require, write

PROFILES = {"integration": "r80p1", "aa": "r20p0"}
FIELDS = (
    "Q_ms",
    "S_pct",
    "U_pct",
    "completed",
    "scheduler_miss",
    "unanswered_sent_pct",
    "p99_lag_ms",
)


# Validate the page and checkpoint identities before measuring steady-state slots.
def summarize(directory, run_id, mode, profile, limits):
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
        "lag_warning": metrics["p99_lag_ms"] > limits["max_lag_p99_ms"],
        **{key: metrics[key] for key in FIELDS},
    }


# Compare paired observations descriptively without granting statistical acceptance.
def report(directory, kind):
    limits = read(Path("configs/thresholds.json"))
    profile = PROFILES[kind]
    runs = {}
    result = dict(kind=kind, profile=profile, diagnostic_only=True, runs=runs)
    if kind == "aa":
        result["pairs"] = {}
    for mode in MODES:
        if kind == "integration":
            runs[mode] = summarize(directory, mode, mode, profile, limits)
            continue
        first, second = f"{mode}-1", f"{mode}-2"
        for run_id in (first, second):
            runs[run_id] = summarize(directory, run_id, mode, profile, limits)
        a, b = runs[first], runs[second]
        delta_q = b["Q_ms"] - a["Q_ms"]
        delta_s = b["S_pct"] - a["S_pct"]
        result["pairs"][mode] = dict(
            delta_Q_ms=delta_q,
            delta_S_pp=delta_s,
            delta_U_pp=b["U_pct"] - a["U_pct"],
            warning=(
                abs(delta_q) > limits["aa_q_margin_ms"]
                or abs(delta_s) > limits["aa_s_margin_pp"]
                or max(a["U_pct"], b["U_pct"]) > limits["max_uncompleted_pct"]
            ),
        )
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("kind", choices=PROFILES)
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    summary = report(args.directory, args.kind)
    write(args.directory / "report.json", summary)
    print(json.dumps(summary, indent=2))
