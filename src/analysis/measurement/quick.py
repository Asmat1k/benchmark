import argparse
import json
from pathlib import Path

from execution.schedule import MODES
from measurement.metrics import run_metrics
from measurement.raw import read, require, write

PROFILE = "r80p1"
FIELDS = (
    "Q_ms",
    "S_pct",
    "U_pct",
    "completed",
    "unanswered_sent_pct",
)


# Validate the page and checkpoint identities before measuring steady-state slots.
def summarize(directory, mode):
    run_id = mode
    spec = read(directory / f"{run_id}.run.json")
    page = read(directory / f"{run_id}.json")
    checkpoint = read(directory / f"{run_id}.partial.json")
    require(
        spec["run_id"] == checkpoint["run_id"] == run_id
        and spec["mode"] == mode
        and spec["profile"] == PROFILE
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
    return dict(
        kind="integration",
        profile=PROFILE,
        diagnostic_only=True,
        runs={mode: summarize(directory, mode) for mode in MODES},
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    summary = report(args.directory)
    write(args.directory / "report.json", summary)
    print(json.dumps(summary, indent=2))
