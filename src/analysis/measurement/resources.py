from measurement.raw import require


# Describe resource pressure without filtering measured outcomes.
def monitoring_summary(records, context):
    thresholds = context["config"]["thresholds"]
    cpu_limit = thresholds["max_cpu_pct_exclusive"]
    throttle_limit = thresholds["max_throttling_pct_exclusive"]
    roles = {}
    for service in context["services"]:
        role = service["role"]
        if role not in ("browser", "server"):
            continue
        samples = [r for r in records if r["role"] == role]
        cores = service["cpu"] / 1e9
        peak = max(100 * r["cpu_usage_usec"] / r["interval_usec"] for r in samples)
        cpu = peak / cores if cores > 0 else None
        throttle = (
            100
            * sum(r["throttled_usec"] for r in samples)
            / sum(r["interval_usec"] for r in samples)
        )
        roles[role] = dict(
            peak_cpu_pct_limit=cpu,
            throttling_pct=throttle,
            cpu_within_limit=cpu < cpu_limit if cpu is not None else None,
            throttling_within_limit=throttle < throttle_limit,
        )
    return dict(
        max_cpu_pct_exclusive=cpu_limit,
        max_throttling_pct_exclusive=throttle_limit,
        roles=roles,
    )


# Validate resources.
def validate_resources(records, window):
    require(
        {r["role"] for r in records} == {"server", "browser", "router"},
        "incomplete resource roles",
    )
    for role in ("browser", "server", "router"):
        samples = [r for r in records if r["role"] == role]
        previous = None
        for index, sample in enumerate(samples):
            require(
                sample["sample_index"] == index
                and 0 < sample["interval_usec"] <= 1500000,
                "incomplete resource interval",
            )
            if previous is not None:
                require(
                    sample["end_usec"] - previous == sample["interval_usec"],
                    "incomplete resource gap",
                )
            require(sample["oom"] == 0, "resources OOM")
            if "cpu_start_lower_usec" in sample or "cpu_end_upper_usec" in sample:
                require(
                    0
                    <= sample["cpu_start_lower_usec"]
                    <= sample["end_usec"] - sample["interval_usec"]
                    and sample["cpu_end_upper_usec"] >= sample["end_usec"] + 10000,
                    "invalid CPU snapshot brackets",
                )
            previous = sample["end_usec"]
        require(
            samples[0]["end_usec"] - samples[0]["interval_usec"] <= window["start_usec"]
            and samples[-1]["end_usec"] >= window["end_usec"],
            "incomplete resource coverage",
        )
