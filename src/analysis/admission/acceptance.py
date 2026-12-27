import math

import numpy as np
from scipy.stats import beta, binom

from reporting.inference import bootstrap, nearest_rank, rank_interval
from measurement.raw import require
from runtime_config import config
from calibration.sender_quality import evaluate, policy
from execution.schedule import (
    ACTIVE_MODES,
    MODES,
    PROFILES,
    block_runs,
    make_schedule,
    seeds,
)


MIN_INDEPENDENT_UNITS = 5


# Compute exact binomial.
def exact_binomial(drops, count, confidence=0.99):
    require(
        isinstance(count, int)
        and isinstance(drops, int)
        and 0 <= drops <= count
        and count > 0,
        "invalid binomial counts",
    )
    tail = (1 - confidence) / 2
    return [
        0.0 if drops == 0 else float(beta.ppf(tail, drops, count - drops + 1)),
        1.0 if drops == count else float(beta.ppf(1 - tail, drops + 1, count - drops)),
    ]


# Compute dependence.
def dependence(values):
    values = np.asarray(values, dtype=float)
    require(
        len(values) >= MIN_INDEPENDENT_UNITS and np.isfinite(values).all(),
        "insufficient/nonfinite independent units",
    )
    centered = values - np.mean(values)
    variance = float(centered @ centered) if np.ptp(values) > 0 else 0.0
    lag1 = float(centered[:-1] @ centered[1:] / variance) if variance else 0.0
    trend = float(np.polyfit(np.arange(len(values)), values, 1)[0])
    return dict(
        lag1=lag1,
        linear_trend_per_unit=trend,
        suspect=abs(lag1) > 2 / math.sqrt(len(values)),
        limitation="diagnostic cannot establish independence; inspect traces and independent units",
    )


# Compute timer gate.
def timer_gate(timer):
    limits = config("thresholds")
    require(timer["count"] == 100000, "timer requires 100000 calls")
    return bool(
        timer["monotonic"]
        and timer["step_ms"] is not None
        and 0 < timer["step_ms"] <= limits["max_timer_step_ms"]
        and 0 <= timer["p99_overhead_ms"] <= limits["max_timer_p99_ms"]
    )


# Compute probe records.
def probe_records(probe, enforce_timing=True):
    count = config("plan")["calibration"]["probe_slots"]
    sent, reply = probe["sent_records"], probe["reply_records"]
    require(
        len(sent) == count and len({r["id"] for r in sent}) == count,
        f"complete {count} probe IDs required",
    )
    quality = evaluate(sent, count)
    if enforce_timing:
        require(
            quality["status"] == "passed",
            "UDP sender v2: " + "; ".join(quality["reasons"]),
        )
    require(
        len({r["id"] for r in reply}) == len(reply)
        and {r["id"] for r in reply} <= {r["id"] for r in sent},
        "probe reply IDs",
    )
    require(
        all(math.isfinite(r["rtt_ms"]) and r["rtt_ms"] >= 0 for r in reply), "probe RTT"
    )
    return {r["id"] for r in sent}, {r["id"] for r in reply}


# Compute calibration.
def calibration(data):
    from calibration.calibration_observed import (
        METHOD as OBSERVED_METHOD,
        observed_intervals,
        sender_check,
        loss_fidelity,
    )

    observed = data.get("method") == OBSERVED_METHOD
    plan = config("plan")
    count = plan["calibration"]["probe_slots"]
    network = config("profiles")
    profiles = {p["id"]: p for p in network["profiles"]}
    losses = {name: p["egress_loss_pct"] / 100 for name, p in profiles.items()}
    thresholds = config("thresholds")
    margin = thresholds["calibration_margin_ms"]
    frequency = thresholds["reserve_hz"]
    require(
        set(data["echo"]) == {"before", "after", *profiles}, "calibration membership"
    )
    intervals, diagnostics, sender = {}, {}, {}
    for key, probe in data["echo"].items():
        require(
            probe["sent"] == count
            and probe["frame_bytes"] == plan["frame_bytes"]
            and probe["frequency_hz"] == frequency,
            "calibration probe contract",
        )
        probe_records(probe, enforce_timing=False)
        sender[key] = (
            sender_check(probe, losses.get(key, 0) > 0)
            if observed
            else evaluate(probe["sent_records"], count)
        )
        require(
            probe["rtt_ms"] == [r["rtt_ms"] for r in probe["reply_records"]],
            "survivor RTT correspondence",
        )
        require(0 < len(probe["rtt_ms"]) <= probe["sent"], "echo survivor count")
        require(
            all(v >= 0 and math.isfinite(v) for v in probe["rtt_ms"]), "invalid RTT"
        )
        if not observed:
            ordered = sorted(probe["rtt_ms"])
            n = len(ordered)
            candidates = np.arange((n + 1) // 2 + 1)
            k = int(candidates[2 * binom.cdf(candidates - 1, n, 0.5) <= 0.025][-1])
            intervals[key] = (
                [ordered[k - 1], ordered[n - k]] if k else [-math.inf, math.inf]
            )
            diagnostics[key] = dependence(probe["rtt_ms"])
    block_result = None
    block_uncertain = False
    if observed:
        intervals, diagnostics, observed_result = observed_intervals(
            data["echo"], data["trace_review"]
        )
    elif data.get("method") is not None:
        from calibration.calibration_blocks import METHOD, intervals as block_intervals

        require(data["method"] == METHOD, "unknown calibration method")
        intervals, block_diagnostics, block_result, block_uncertain = block_intervals(
            data["echo"], data["trace_review"]
        )
        block_result["dependence"] = block_diagnostics
    require(
        data.get("kind") != "real" or block_result is not None or observed,
        "real calibration requires approved block method",
    )
    shifts = {}
    passed = True
    for profile in profiles:
        target = 2 * profiles[profile]["egress_delay_ms"]
        shifts[profile] = {}
        for base in ("before", "after"):
            if observed and None in intervals[profile] + intervals[base]:
                shifts[profile][base] = [None, None]
                passed = False
                continue
            low, high = (
                intervals[profile][0] - intervals[base][1],
                intervals[profile][1] - intervals[base][0],
            )
            shifts[profile][base] = [low, high]
            passed &= target - margin <= low <= high <= target + margin
    loss = []
    require(
        len(data["egress"]) == len(profiles) * 4,
        "two egresses before/after per profile required",
    )
    identities = set()
    for egress in data["egress"]:
        identity = (egress["profile"], egress["when"], egress["direction"])
        require(
            identity not in identities
            and identity[0] in profiles
            and identity[1] in ("before", "after")
            and identity[2] in ("forward", "reverse"),
            "egress membership",
        )
        identities.add(identity)
        entered, dropped = egress["entered_ids"], egress["dropped_ids"]
        require(
            len(entered) == len(set(entered))
            and len(dropped) == len(set(dropped))
            and set(dropped) <= set(entered),
            "egress ID denominator",
        )
        require(len(entered) > 0, "empty egress denominator")
        interval = (
            None
            if observed
            else exact_binomial(
                len(dropped), len(entered), 1 - 0.01 / 8 if block_result else 0.99
            )
        )
        p = losses[egress["profile"]]
        okay = (
            (len(dropped) == 0)
            if p == 0
            else (
                loss_fidelity(len(dropped), len(entered), p)
                if observed
                else interval[0] <= p <= interval[1]
            )
        )
        loss.append(
            dict(
                identity=list(identity),
                **(
                    dict(
                        observed_fraction=len(dropped) / len(entered),
                        tolerance_pp=plan["calibration"]["loss_tolerance_pp"],
                    )
                    if observed
                    else dict(interval=interval, confidence=1 - 0.01 / 8)
                    if block_result
                    else dict(CI99=interval, confidence=0.99)
                ),
                count=len(entered),
                drops=len(dropped),
                dropped_ids=dropped,
                passed=okay,
            )
        )
        passed &= okay
    for profile in profiles:
        for when in ("before", "after"):
            forward = next(
                e
                for e in data["egress"]
                if (e["profile"], e["when"], e["direction"])
                == (profile, when, "forward")
            )
            reverse = next(
                e
                for e in data["egress"]
                if (e["profile"], e["when"], e["direction"])
                == (profile, when, "reverse")
            )
            require(
                forward["collection_id"] == reverse["collection_id"],
                "egress paired collection",
            )
            if observed:
                require(
                    (
                        forward["probe"]["sent"],
                        forward["probe"]["frame_bytes"],
                        forward["probe"]["frequency_hz"],
                    )
                    == (count, plan["frame_bytes"], frequency),
                    "calibration loss probe contract",
                )
            sent, returned = probe_records(forward["probe"], enforce_timing=False)
            sender[f"{profile}-{when}"] = (
                sender_check(forward["probe"], losses[profile] > 0)
                if observed
                else evaluate(forward["probe"]["sent_records"], count)
            )
            require(
                set(forward["entered_ids"]) == sent,
                "forward ingress probe completeness",
            )
            require(
                set(reverse["entered_ids"]) == sent - set(forward["dropped_ids"]),
                "reverse denominator must be actually delivered forward IDs",
            )
            require(
                returned == set(reverse["entered_ids"]) - set(reverse["dropped_ids"]),
                "impossible echo survivors/counters",
            )
    require(
        len(data["saturation"]) == 2 * len(set(losses.values())),
        "saturation in both directions required",
    )
    require(
        {(r["loss"], r["direction"]) for r in data["saturation"]}
        == {(p, d) for p in losses.values() for d in ("forward", "reverse")},
        "saturation membership",
    )
    for sample in data["saturation"]:
        require(
            sample["duration_s"] >= 60
            and sample["accounting_level"]
            and sample["offered_bytes"] >= sample["forwarded_bytes"] > 0,
            "saturation accounting",
        )
        rate = sample["forwarded_bytes"] * 8 / sample["duration_s"] / 1e6
        sample["mbit_s"] = rate
        passed &= thresholds["rate_min_mbit_s"] <= rate <= thresholds["rate_max_mbit_s"]
    require(
        data["trace_review"]["independent_units"] in (True, False),
        "independence assessment required",
    )
    passed &= all(
        data["trace_review"][key] is True
        for key in (
            f"mtu_{network['mtu']}",
            "no_fragmentation",
            "no_unexpected_overflow",
            "headers_accounted",
            "survivor_bias_reviewed",
            "reverse_denominator_reviewed",
            "independent_direction_seeds",
            "backlog_reviewed",
        )
    )
    require(
        0 <= data["trace_review"]["main_bandwidth_fraction"],
        "negative bandwidth fraction",
    )
    passed &= (
        data["trace_review"]["main_bandwidth_fraction"]
        < thresholds["max_bandwidth_fraction_exclusive"]
    )
    uncertain = not data["trace_review"]["independent_units"] or any(
        d["suspect"] for d in diagnostics.values()
    )
    if block_result is not None:
        uncertain = block_uncertain
    if observed:
        uncertain = False
        passed &= observed_result["complete_windows"]
    sender_passed = all(v["status"] == "passed" for v in sender.values())
    return dict(
        status="failed"
        if not sender_passed
        else "inconclusive"
        if uncertain
        else "passed"
        if passed
        else "failed",
        sender_criteria_version=OBSERVED_METHOD if observed else policy()["version"],
        sender_quality=sender,
        block_inference=block_result,
        observed_profile=observed_result if observed else None,
        intervals=intervals,
        shifts=shifts,
        dependence=diagnostics,
        loss=loss,
        saturation=data["saturation"],
        expected_echo_loss=round(1 - (1 - max(losses.values())) ** 2, 12),
        survivor_bias="RTT intervals condition on returned echoes; loss0 and traces required",
    )


# Compute generator gate.
def generator_gate(data, include_wt_d=False):
    limits = config("thresholds")
    frequencies = (limits["frequency_hz"], limits["reserve_hz"])
    if any("mode" in r for r in data):
        require(
            sorted((r.get("mode", ""), r["frequency_hz"]) for r in data)
            == sorted(
                (mode, hz)
                for mode in (MODES if include_wt_d else MODES[:2])
                for hz in frequencies
            ),
            "both modes and approved WT-D at configured frequency required",
        )
    else:
        require(
            {r["frequency_hz"] for r in data} == set(frequencies) and len(data) == 2,
            "configured frequency runs required",
        )
    require(
        not include_wt_d or all("mode" in r for r in data),
        "approved WT-D mode attribution required",
    )
    passed = True
    for run in data:
        slots = run["slots"]
        require(
            len(slots) == run["measurement_slots"]
            and all(
                math.isclose(
                    s["t_plan_ms"] - slots[0]["t_plan_ms"],
                    i * 1000 / run["frequency_hz"],
                    rel_tol=0,
                    abs_tol=1e-8,
                )
                for i, s in enumerate(slots)
            ),
            "generator frequency grid",
        )
        require(
            run["miss"] == sum(s["send_state"] == "scheduler_miss" for s in slots),
            "generator miss count",
        )
        require(
            all(
                (s["t_send_ms"] is not None)
                == (s["send_state"] in ("sent", "local_api_error"))
                for s in slots
            ),
            "generator slot/send state",
        )
        sent = [s for s in slots if s["t_send_ms"] is not None]
        passed &= all(s["send_state"] in ("sent", "scheduler_miss") for s in slots)
        require(
            len(sent) >= 2 and sent[-1]["t_send_ms"] > sent[0]["t_send_ms"],
            "generator send coverage",
        )
        observed = (
            (len(sent) - 1) * 1000 / (sent[-1]["t_send_ms"] - sent[0]["t_send_ms"])
        )
        require(
            abs(observed - run["observed_hz"]) <= 1e-10
            and all(
                s["t_send_ms"] is None
                or s["t_plan_ms"]
                <= s["t_send_ms"]
                < s["t_plan_ms"] + 1000 / run["frequency_hz"]
                for s in slots
            ),
            "observed generator frequency",
        )
        for key in (
            "lag_p99_ms",
            "browser_cpu_pct_limit",
            "server_cpu_pct_limit",
            "browser_throttling_pct",
            "server_throttling_pct",
            "oom",
        ):
            require(
                math.isfinite(run[key]) and run[key] >= 0,
                "negative/nonfinite generator observation",
            )
        lags = [s["t_send_ms"] - s["t_plan_ms"] for s in sent]
        require(
            run["lag_p99_ms"] == nearest_rank(lags, 0.99),
            "generator lag primary correspondence",
        )
        samples = run["resource_samples"]
        from measurement.resources import validate_resources

        require(
            run["resource_window"]["end_usec"] - run["resource_window"]["start_usec"]
            >= len(slots) * 1000000 / run["frequency_hz"],
            "generator load resource coverage",
        )
        validate_resources(samples, run["resource_window"])
        require(
            run["oom"] == sum(r["oom"] for r in samples), "generator OOM correspondence"
        )
        for role in ("browser", "server"):
            role_samples = [r for r in samples if r["role"] == role]
            require(
                all(
                    r["cpu_limit"] > 0
                    and r["cpu_usage_usec"] >= 0
                    and r["throttled_usec"] >= 0
                    for r in role_samples
                ),
                "invalid CPU primary sample",
            )
            cpu = max(
                100 * r["cpu_usage_usec"] / r["interval_usec"] / r["cpu_limit"]
                for r in role_samples
            )
            throttle = (
                100
                * sum(r["throttled_usec"] for r in role_samples)
                / sum(r["interval_usec"] for r in role_samples)
            )
            require(
                abs(cpu - run[f"{role}_cpu_pct_limit"]) < 1e-10
                and abs(throttle - run[f"{role}_throttling_pct"]) < 1e-10,
                "generator resource correspondence",
            )
        require(
            run["profile"] == "baseline"
            and run["measurement_slots"] >= config("plan")["measurement_slots"],
            "loss0 generator contract",
        )
        require(
            run["resources_complete"] and run["router_backlog_reviewed"],
            "generator coverage",
        )
        passed &= run["oom"] == 0
        passed &= all(
            run[f"{role}_cpu_pct_limit"] < limits["max_cpu_pct_exclusive"]
            and run[f"{role}_throttling_pct"] < limits["max_throttling_pct_exclusive"]
            for role in ("browser", "server")
        )
    return dict(
        status="passed" if passed else "failed",
        runs=data,
        frequency_within_margin=[
            abs(run["observed_hz"] - run["frequency_hz"])
            <= limits["frequency_margin_hz"]
            for run in data
        ],
    )


# Compute paired schedule.
def paired_schedule(kind, identity, datagrams=False, blocks=None, smoke=False):
    plan = config("plan")
    minimum = max(MIN_INDEPENDENT_UNITS, plan["preliminary_blocks_per_profile"])
    if blocks is None:
        blocks = minimum
    require(
        kind in ("aa", "monitoring") and (blocks == 1 if smoke else blocks >= minimum),
        "fixed control sample",
    )
    sessions = 1 if smoke else plan["sessions"]
    schedule = make_schedule("verify", identity, blocks, sessions, datagrams)
    rng = seeds("verify", identity, 8 if kind == "aa" else 9)
    old = schedule["blocks"]
    schedule["blocks"], schedule["runs"] = [], []
    for original in old:
        for mode in MODES if datagrams else MODES[:2]:
            index = len(schedule["blocks"])
            block = dict(
                original,
                block_id=f"b{index}",
                attempt_id=f"b{index}-a0",
                order_index=index,
                modes=[mode, mode],
                design=kind,
            )
            if kind == "monitoring":
                block["monitoring_order"] = [
                    str(v) for v in rng.permutation(["on", "off"])
                ]
            schedule["blocks"].append(block)
    schedule["blocks"] = [
        block
        for session in range(sessions)
        for block in rng.permutation(
            [b for b in schedule["blocks"] if b["session_id"] == f"s{session}"]
        )
    ]
    for index, block in enumerate(schedule["blocks"]):
        block["order_index"] = index
        schedule["runs"].extend(block_runs(schedule, block, index))
    return schedule


# Compute equivalence.
def equivalence(pairs, kind, identity, datagrams=False):
    require(kind in ("aa", "monitoring"), "unknown equivalence design")
    groups, shifts = [], []
    plan = config("plan")
    limits = config("thresholds")
    q_margin = limits["aa_q_margin_ms"]
    s_margin = limits["aa_s_margin_pp"]
    expected = {(m, p) for m in (MODES if datagrams else MODES[:2]) for p in PROFILES}
    require(
        {(p["mode"], p["profile"]) for p in pairs} == expected,
        "equivalence group membership",
    )
    require(len({p["attempt_id"] for p in pairs}) == len(pairs), "duplicate pair")
    for index, (mode, profile) in enumerate(sorted(expected)):
        members = [p for p in pairs if (p["mode"], p["profile"]) == (mode, profile)]
        require(
            len(members) >= max(MIN_INDEPENDENT_UNITS, plan["preliminary_blocks_per_profile"]),
            "minimum independent pairs",
        )
        require(
            all(p["fresh_processes"] and p["independence_reviewed"] for p in members),
            "pair independence/freshness",
        )
        effects, fullness = [], []
        complete = True
        for pair in members:
            a, b = pair["sides"]
            require(
                a["run_id"] != b["run_id"] and a["mode"] == b["mode"] == mode,
                "pair sides",
            )
            require(
                a["seeds"] == b["seeds"]
                if kind == "monitoring"
                else a["seeds"] != b["seeds"],
                "pair seeds",
            )
            if kind == "monitoring":
                require(
                    {a["monitoring"], b["monitoring"]} == {True, False}, "on/off order"
                )
                if a["monitoring"]:
                    a, b = b, a
            effects.append(
                None
                if a["Q_ms"] is None or b["Q_ms"] is None
                else b["Q_ms"] - a["Q_ms"]
            )
            fullness.append(b["S_pct"] - a["S_pct"])
            complete &= all(
                s["U_pct"] <= limits["max_uncompleted_pct"] and s["disconnects"] == 0
                for s in (a, b)
            )
        rng = seeds("verify", identity, 10, index)
        indices = rng.integers(
            0, len(members), size=(plan["bootstrap_replicates"], len(members))
        )
        q = rank_interval(effects)["bounds"] if None not in effects else None
        s = bootstrap(fullness, indices, 0.95)
        okay = (
            q is not None
            and -q_margin <= q[0] <= q[1] <= q_margin
            and -s_margin <= s["bounds"][0] <= s["bounds"][1] <= s_margin
        )
        drift = dependence(fullness)
        q_drift = dependence(effects) if None not in effects else None
        okay &= not drift["suspect"] and q_drift is not None and not q_drift["suspect"]
        status = "failed" if not complete else "passed" if okay else "inconclusive"
        groups.append(
            dict(
                mode=mode,
                profile=profile,
                n=len(members),
                status=status,
                Q_CI95=q,
                S_CI95=s,
                U_and_disconnects=[
                    [(v["U_pct"], v["disconnects"]) for v in p["sides"]]
                    for p in members
                ],
                bootstrap_indices=indices.tolist(),
                drift=drift,
                latency_dependence=q_drift,
            )
        )
        shifts.extend([qv, sv] for qv, sv in zip(effects, fullness) if qv is not None)
    status = (
        "failed"
        if any(g["status"] == "failed" for g in groups)
        else "inconclusive"
        if any(g["status"] != "passed" for g in groups)
        else "passed"
    )
    return dict(
        status=status,
        groups=groups,
        shifts=shifts,
        repeat_effect_ms=max(q_margin, float(np.percentile([abs(v[0]) for v in shifts], 95)))
        if shifts
        else None,
        repeat_fullness_pp=max(s_margin, float(np.percentile([abs(v[1]) for v in shifts], 95)))
        if shifts
        else None,
    )


# Compute control smoke.
def control_smoke(pairs, kind):
    require(kind in ("aa", "monitoring"), "unknown smoke control")
    expected = {(mode, profile) for mode in ACTIVE_MODES for profile in PROFILES}
    require(
        len(pairs) == len(expected)
        and {(p["mode"], p["profile"]) for p in pairs} == expected,
        "one smoke pair per mode/profile required",
    )
    require(len({p["attempt_id"] for p in pairs}) == len(pairs), "duplicate smoke pair")
    groups = []
    for pair in pairs:
        require(pair["fresh_processes"], "smoke fresh processes required")
        a, b = pair["sides"]
        require(
            a["run_id"] != b["run_id"] and a["mode"] == b["mode"] == pair["mode"],
            "smoke pair sides",
        )
        require(
            a["seeds"] == b["seeds"]
            if kind == "monitoring"
            else a["seeds"] != b["seeds"],
            "smoke pair seeds",
        )
        if kind == "monitoring":
            require(
                {a["monitoring"], b["monitoring"]} == {True, False},
                "smoke on/off coverage",
            )
            if a["monitoring"]:
                a, b = b, a
        groups.append(
            dict(
                mode=pair["mode"],
                profile=pair["profile"],
                n=1,
                status="inconclusive",
                Q_shift_ms=None
                if a["Q_ms"] is None or b["Q_ms"] is None
                else b["Q_ms"] - a["Q_ms"],
                S_shift_pp=b["S_pct"] - a["S_pct"],
                U_and_disconnects=[(v["U_pct"], v["disconnects"]) for v in (a, b)],
            )
        )
    return dict(
        status="inconclusive",
        design="control-smoke-v1",
        groups=groups,
        repeat_effect_ms=config("thresholds")["aa_q_margin_ms"],
        repeat_fullness_pp=config("thresholds")["aa_s_margin_pp"],
        limitations=[
            "One pair per cell checks collection behavior; does not establish equivalence or estimate drift."
        ],
    )
