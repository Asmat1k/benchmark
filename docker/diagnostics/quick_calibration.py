import json
import sys
from pathlib import Path
from statistics import median

from calibration_probe import COUNT, THRESHOLDS, send, settings

QUICK_PROBE_LIMIT = 1000
SAMPLE_SIZE = min(COUNT, QUICK_PROBE_LIMIT)
LOSS_COVERAGE = 0.99


# Compare the observed round trip with the two netem egress settings.
def assess(profile, probe, baseline_ms, margin_ms):
    from scipy.stats import binom

    replies = probe["reply_records"]
    if probe["collection_id"] != profile["id"] or probe["sent"] != SAMPLE_SIZE:
        raise ValueError("unexpected calibration probe")
    if len({r["id"] for r in replies}) != len(replies):
        raise ValueError("duplicate UDP echo")
    missing = SAMPLE_SIZE - len(replies)
    expected_loss = 1 - (1 - profile["egress_loss_pct"] / 100) ** 2
    low, high = map(int, binom.interval(LOSS_COVERAGE, SAMPLE_SIZE, expected_loss))
    expected_ms = 2 * profile["egress_delay_ms"]
    observed_ms = median(r["rtt_ms"] for r in replies) - baseline_ms if replies else None
    return dict(
        profile=profile["id"],
        expected_added_ms=expected_ms,
        observed_added_ms=observed_ms,
        expected_loss_pct=round(100 * expected_loss, 6),
        observed_loss_pct=100 * missing / SAMPLE_SIZE,
        missing=missing,
        expected_missing_range=[low, high],
        passed=observed_ms is not None
        and abs(observed_ms - expected_ms) <= margin_ms
        and low <= missing <= high,
    )


# Summarize all profiles against a lossless reference on the same route.
def report(directory):
    profiles = settings("profiles")["profiles"]
    margin = THRESHOLDS["calibration_margin_ms"]
    baseline = json.loads((directory / "baseline.json").read_text())
    reference = baseline["reply_records"]
    if len(reference) != SAMPLE_SIZE or len({r["id"] for r in reference}) != SAMPLE_SIZE:
        raise ValueError("incomplete UDP baseline")
    baseline_ms = median(r["rtt_ms"] for r in reference)
    results = [
        assess(
            profile,
            json.loads((directory / (profile["id"] + ".json")).read_text()),
            baseline_ms,
            margin,
        )
        for profile in profiles
    ]
    return dict(
        sample_size=SAMPLE_SIZE,
        baseline_ms=baseline_ms,
        margin_ms=margin,
        loss_coverage=LOSS_COVERAGE,
        profiles=results,
        passed=all(result["passed"] for result in results),
    )


if __name__ == "__main__":
    action, value = sys.argv[1:]
    if action == "probe":
        send("172.28.20.10", False, value, echo_count=SAMPLE_SIZE)
    elif action == "report":
        summary = report(Path(value))
        print(json.dumps(summary, indent=2))
        sys.exit(0 if summary["passed"] else 1)
    else:
        sys.exit(2)
