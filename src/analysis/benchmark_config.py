import argparse
import json
from pathlib import Path

import yaml
from jsonschema import Draft202012Validator

from series_config import BROWSER_START_MS

CONFIGS = Path(__file__).resolve().parents[2] / "configs"
CPU_RECOVERY_MS = 10000


class ConfigLoader(yaml.SafeLoader):
    # Reject repeated keys instead of silently overriding earlier settings.
    def construct_mapping(self, node, deep=False):
        mapping = {}
        for key_node, value_node in node.value:
            key = self.construct_object(key_node)
            if not isinstance(key, str) or key in mapping:
                raise ValueError(
                    f"invalid or duplicate key {key!r} at {key_node.start_mark}"
                )
            value = self.construct_object(value_node, deep=deep)
            # JSON Schema accepts whole floats for integer slots, but range() cannot.
            mapping[key] = (
                int(value) if isinstance(value, float) and value.is_integer() else value
            )
        return mapping


# Check the constraints that depend on several fields.
def validate_settings(config):
    experiment = config["experiment"]
    traffic = config["traffic"]
    execution = config["execution"]
    thresholds = config["thresholds"]
    if traffic["queue_limit_bytes"] < traffic["frame_bytes"]:
        raise ValueError("traffic.queue_limit_bytes must hold one frame")
    if experiment["sessions"] > experiment["blocks_per_profile"]:
        raise ValueError("experiment.sessions exceeds blocks_per_profile")
    network = config["network"]
    if network["correlation_pct"] and not network["jitter_ms"]:
        raise ValueError("network.correlation_pct requires jitter_ms")
    calibration = config["calibration"]
    count = calibration["probe_slots"]
    width = calibration["shadow_window_slots"]
    if count % calibration["window_slots"] or count < width * calibration["shadow_phases"]:
        raise ValueError("calibration.probe_slots must cover complete calibration and shadow windows")
    if calibration["shadow_max_marked"] > width:
        raise ValueError("calibration.shadow_max_marked exceeds shadow_window_slots")
    if calibration["rate_min_mbit_s"] > calibration["rate_max_mbit_s"]:
        raise ValueError("calibration.rate_min_mbit_s exceeds rate_max_mbit_s")
    reserve = config["generator"]["reserve_hz"]
    if 1000 % reserve or reserve == 1000 / traffic["interval_ms"]:
        raise ValueError("generator.reserve_hz must give a distinct whole millisecond interval")
    sender = config["generator"]["udp_sender"]
    if sender["burst_window_ms"] * reserve > 1000 * sender["max_burst_packets"]:
        raise ValueError("generator.udp_sender burst limit cannot sustain reserve_hz")
    for profile in network["profiles"]:
        if network["jitter_ms"] > profile["delay_ms"]:
            raise ValueError("network.jitter_ms exceeds profile delay_ms")
        expected = f"r{2 * profile['delay_ms']}p{profile['loss_pct']}"
        if profile["id"] != expected:
            raise ValueError(f"network.profiles id {profile['id']} must be {expected}")
    if thresholds["deadline_ms"] > thresholds["horizon_ms"]:
        raise ValueError("thresholds.deadline_ms exceeds horizon_ms")
    first_run = (
        execution["run_timeout_seconds"] + 2 * execution["cleanup_timeout_seconds"]
    )
    if execution["series_budget_seconds"] <= first_run:
        raise ValueError(
            "execution.series_budget_seconds cannot cover a run and cleanup"
        )
    if (
        execution["stabilization_timeout_ms"]
        < execution["empty_queue_ms"] + CPU_RECOVERY_MS
    ):
        raise ValueError("execution.stabilization_timeout_ms cannot cover CPU recovery")
    slots = traffic["warmup_slots"] + traffic["measurement_slots"]
    minimum_ms = (
        slots * traffic["interval_ms"]
        + thresholds["horizon_ms"]
        + BROWSER_START_MS
        + execution["min_pause_ms"]
        + execution["stabilization_timeout_ms"]
    )
    if execution["run_timeout_seconds"] * 1000 < minimum_ms:
        raise ValueError(f"execution.run_timeout_seconds must cover {minimum_ms} ms")


# Validate a YAML file and derive the documents consumed by the benchmark.
def load(path):
    return parse(Path(path).read_bytes())


# Validate the exact input bytes that will be archived with the series.
def parse(source):
    config = yaml.load(source, Loader=ConfigLoader)
    json.dumps(config, allow_nan=False)
    schema = json.loads((CONFIGS / "schemas/benchmark.schema.json").read_text())
    error = next(Draft202012Validator(schema).iter_errors(config), None)
    if error:
        raise ValueError(f"{error.json_path}: {error.message}")
    validate_settings(config)
    experiment = config["experiment"]
    traffic = config["traffic"]
    execution = config["execution"]
    modes = experiment["modes"]
    blocks = experiment["blocks_per_profile"]
    policy = json.loads((CONFIGS / "policies/exploratory.json").read_text())
    profile_ids = [profile["id"] for profile in config["network"]["profiles"]]
    policy["design"].update(
        blocks_per_profile=blocks,
        sessions=experiment["sessions"],
        runs=len(profile_ids) * blocks * len(modes),
        modes=modes,
        profiles=profile_ids,
    )
    policy["limits"] = {key: execution[key] for key in ("run_timeout_seconds", "cleanup_timeout_seconds", "series_budget_seconds", "checkpoint_interval_ms")}
    profiles = dict(schema_version=1, **config["network"])
    profiles["profiles"] = [
        dict(id=p["id"], egress_delay_ms=p["delay_ms"], egress_loss_pct=p["loss_pct"])
        for p in profiles["profiles"]
    ]
    calibration = config["calibration"]
    frequency = 1000 / traffic["interval_ms"]
    thresholds = dict(
        schema_version=1,
        preliminary=False,
        **config["thresholds"],
        **config["monitoring"],
        calibration_margin_ms=calibration.pop("margin_ms"),
        max_bandwidth_fraction_exclusive=calibration.pop("max_bandwidth_fraction_exclusive"),
        rate_min_mbit_s=calibration.pop("rate_min_mbit_s"),
        rate_max_mbit_s=calibration.pop("rate_max_mbit_s"),
        frequency_hz=int(frequency) if frequency.is_integer() else frequency,
        **config["generator"],
    )
    thresholds["udp_sender"]["version"] = "udp-sender-v2"
    plan = dict(
        schema_version=1,
        protocol_version=1,
        execution_policy="finite-browser-study-v1",
        master_seed=experiment["seed"],
        required_modes=modes[:2],
        optional_mode="WT-D",
        include_wt_d="WT-D" in modes,
        **traffic,
        min_pause_ms=execution["min_pause_ms"],
        empty_queue_ms=execution["empty_queue_ms"],
        stabilization_timeout_ms=execution["stabilization_timeout_ms"],
        preliminary_blocks_per_profile=blocks,
        sessions=experiment["sessions"],
        pilot_min_blocks_per_profile=experiment["pilot_min_blocks_per_profile"],
        **config["analysis"],
        calibration=dict(calibration, deadline_ms=thresholds["deadline_ms"]),
        main_budget_seconds=execution["series_budget_seconds"],
    )
    return dict(plan=plan, profiles=profiles, thresholds=thresholds, policy=policy)


# Summarize derived run counts and timing without starting a series.
def show(config):
    plan = config["plan"]
    design = config["policy"]["design"]
    print(f"Runs: {design['runs']}, sessions: {design['sessions']}")
    base, extra = divmod(design["blocks_per_profile"], design["sessions"])
    if extra:
        print(f"Blocks per profile: {base + 1} in first {extra} sessions, then {base}")
    else:
        print(f"Blocks per profile per session: {base}")
    print("Modes:", ", ".join(design["modes"]))
    print("Profiles:", ", ".join(design["profiles"]))
    print(f"Frequency: {config['thresholds']['frequency_hz']} Hz")
    print(f"Warmup: {plan['warmup_slots'] * plan['interval_ms'] / 1000:g} s")
    print(f"Measurement: {plan['measurement_slots'] * plan['interval_ms'] / 1000:g} s")


# Write compiled documents only to a new or empty directory.
def compile_config(config, directory):
    directory.mkdir(parents=True, exist_ok=True)
    if any(directory.iterdir()):
        raise ValueError(f"output directory must be empty: {directory}")
    for name, value in config.items():
        with (directory / f"{name}.json").open("x") as output:
            json.dump(value, output, indent=2, allow_nan=False)
            output.write("\n")


# Validate, preview or compile the supplied benchmark settings.
def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["validate", "show", "compile"])
    parser.add_argument("input", type=Path)
    parser.add_argument("output", nargs="?", type=Path)
    args = parser.parse_args()
    if (args.command == "compile") != (args.output is not None):
        parser.error("only compile requires an output directory")
    try:
        source = args.input.read_bytes()
        config = parse(source)
        if args.command == "compile":
            compile_config(config, args.output)
            (args.output / "benchmark.yaml").write_bytes(source)
        elif args.command == "show":
            show(config)
        else:
            print(f"Valid configuration: {args.input}")
    except (OSError, ValueError, TypeError, yaml.YAMLError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
