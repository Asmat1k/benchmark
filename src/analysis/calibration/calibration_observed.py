import math

import numpy as np

from measurement.raw import require
from runtime_config import config
from calibration.sender_quality import evaluate, percentile


METHOD = "observed-profile-check-v1"


# Compute loss fidelity.
def loss_fidelity(drops, count, target):
    tolerance = config("plan")["calibration"]["loss_tolerance_pp"]
    target_pct = round(100 * target)
    return (
        drops == 0
        if target == 0
        else abs(100 * drops / count - target_pct) <= tolerance
    )


# Compute rolling counts.
def rolling_counts(values, width):
    prefix = [0]
    for value in values:
        prefix.append(prefix[-1] + int(value))
    return [prefix[i + width] - prefix[i] for i in range(len(values) - width + 1)]


# Compute tail summary.
def tail_summary(probe):
    replies = probe["reply_records"]
    threshold = percentile([r["rtt_ms"] for r in replies], 0.99)
    tail = [r for r in replies if r["rtt_ms"] > threshold]

    # Compute summary.
    def summary(rows):
        values = [r["rtt_ms"] for r in rows]
        return dict(
            n=len(values),
            median_ms=float(np.median(values)) if values else None,
            mean_ms=float(np.mean(values)) if values else None,
            p95_ms=percentile(values, 0.95) if values else None,
            p99_ms=percentile(values, 0.99) if values else None,
            max_ms=max(values) if values else None,
        )

    count = len(probe["sent_records"])
    returned = {r["id"] for r in replies}
    return dict(
        p99_threshold_ms=threshold,
        all=summary(replies),
        body=summary([r for r in replies if r["rtt_ms"] <= threshold]),
        tail=summary(tail),
        tail_records=tail,
        tail_pct_returned=100 * len(tail) / len(replies),
        tail_pct_planned=100 * len(tail) / count,
        missing_ids=[i for i in range(count) if i not in returned],
    )


# Compute sender check.
def sender_check(probe, lossy):
    settings = config("plan")["calibration"]
    count = settings["probe_slots"]
    phase_count = settings["shadow_phases"]
    width = settings["shadow_window_slots"]
    limit = settings["shadow_max_marked"]
    result = evaluate(probe["sent_records"], count, enforce_max_lag=False)
    spacing = (
        result["limits"]["burst_window_ms"] / result["limits"]["max_burst_packets"]
    )
    result.update(criteria_version=METHOD, preliminary=False)
    result["limits"] = dict(result["limits"])
    result["limits"].pop("max_lag_ms")
    result["limits"].update(
        version=METHOD,
        min_spacing_ms=spacing,
        shadow_window_slots=width,
        shadow_max_marked=limit,
    )
    phases = []
    replies = {r["id"]: r["rtt_ms"] for r in probe["reply_records"]}
    for phase in range(phase_count):
        sends = probe["sent_records"][phase::phase_count]
        overdue = [
            r["t_send_ms"] - r["t_plan_ms"] >= settings["sender_overdue_ms"]
            for r in sends
        ]
        known = [
            late
            or (
                r["id"] in replies
                and r["t_send_ms"] + replies[r["id"]]
                > r["t_plan_ms"] + settings["deadline_ms"]
            )
            for late, r in zip(overdue, sends)
        ]
        unknown = [
            not late and r["id"] not in replies for late, r in zip(overdue, sends)
        ]
        counts = dict(
            sender_overdue=rolling_counts(overdue, width),
            known_timing_bad=rolling_counts(known, width),
            unknown_reply=rolling_counts(unknown, width),
            bad_if_all_unknown_bad=rolling_counts(
                [a or b for a, b in zip(known, unknown)], width
            ),
        )
        violations = [
            dict(
                start_phase_slot=i,
                start_id=sends[i]["id"],
                sender_overdue=counts["sender_overdue"][i],
                known_timing_bad=counts["known_timing_bad"][i],
                unknown_reply=counts["unknown_reply"][i],
            )
            for i in range(len(counts["sender_overdue"]))
            if counts["sender_overdue"][i] > limit
            or (
                not lossy
                and (
                    counts["known_timing_bad"][i] > limit
                    or counts["unknown_reply"][i] > 0
                )
            )
        ]
        phases.append(
            dict(
                phase=phase,
                denominator=width,
                count_limit=limit,
                counts=counts,
                violations=violations,
            )
        )
    if any(p["violations"] for p in phases):
        result["reasons"].append(
            "observed shadow window budget or loss0 completeness violated"
        )
    if result["metrics"]["gap_ms"]["min"] < spacing - 1e-8:
        result["reasons"].append(f"UDP sender minimum spacing < {spacing:g} ms")
    result.update(
        status="failed" if result["reasons"] else "passed",
        shadow_phases=phases,
        joint_deadline_complete=not lossy and len(replies) == count,
        missing_reply_count=count - len(replies),
        tail=tail_summary(probe),
        limitation="Observed UDP proxy; lossy joint counts are lower bounds, not complete deadline checks; no causal browser guarantee or maximum pause guarantee",
    )
    return result


# Compute process diagnostics.
def process_diagnostics(values):
    values = np.asarray(values, dtype=float)
    available = np.isfinite(values)
    require(available.any(), "no returned RTT")
    series = dict(
        survival=available.astype(float),
        rtt=np.where(available, values, np.nanmedian(values)),
    )
    result = {}
    width = config("plan")["calibration"]["window_slots"]
    suspect = False
    for label, ordered in series.items():
        centered = ordered - np.mean(ordered)
        variance = float(centered @ centered)
        correlations = {
            str(lag): float(centered[:-lag] @ centered[lag:] / variance)
            if variance
            else 0.0
            for lag in (width, 2 * width, 4 * width)
            if lag < len(values)
        }
        flagged = any(
            abs(value) > 3.5 / math.sqrt(len(values) - int(lag))
            for lag, value in correlations.items()
        )
        result[label] = dict(long_lag=correlations, suspect=flagged)
        suspect |= flagged
    chunks = [
        float(np.nanmedian(v)) if np.isfinite(v).any() else None
        for v in np.array_split(values, math.ceil(len(values) / width))
    ]
    complete = all(v is not None for v in chunks)
    drift = (
        float(np.polyfit(np.arange(len(chunks)), chunks, 1)[0] * (len(chunks) - 1))
        if complete and len(chunks) > 1
        else None
    )
    return dict(
        **result,
        chunk_medians_ms=chunks,
        fitted_drift_ms=drift,
        suspect=bool(
            suspect
            or drift is None
            or abs(drift) > config("thresholds")["calibration_margin_ms"]
        ),
        limitation="Correlation and drift describe the observed period only",
    )


# Compute observed intervals.
def observed_intervals(echo, review):
    settings = config("plan")["calibration"]
    count = settings["probe_slots"]
    width = settings["window_slots"]
    require(
        review.get("observed_period_reviewed") is True,
        "explicit observed-period review required",
    )
    bounds, diagnostics, windows = {}, {}, {}
    for label, probe in echo.items():
        values = np.full(count, np.nan)
        for reply in probe["reply_records"]:
            values[reply["id"]] = reply["rtt_ms"]
        diagnostics[label] = process_diagnostics(values)
        windows[label] = [
            dict(
                start_id=i,
                planned_count=width,
                returned_count=int(np.isfinite(values[i : i + width]).sum()),
                median_ms=float(np.nanmedian(values[i : i + width]))
                if np.isfinite(values[i : i + width]).any()
                else None,
            )
            for i in range(0, count, width)
        ]
        medians = [w["median_ms"] for w in windows[label]]
        bounds[label] = (
            [min(medians), max(medians)] if None not in medians else [None, None]
        )
    return (
        bounds,
        diagnostics,
        dict(
            method=METHOD,
            window_medians=windows,
            complete_windows=all(
                w["returned_count"] > 0 for rows in windows.values() for w in rows
            ),
            limitation="Observed returned-RTT window range only; no confidence interval or future-process guarantee; ACF and drift are descriptive",
        ),
    )
