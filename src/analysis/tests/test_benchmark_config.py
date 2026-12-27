import hashlib
import json
import tempfile
import unittest
from pathlib import Path

import yaml
from jsonschema import Draft202012Validator

from admission.exploratory import settings
from benchmark_config import CONFIGS, compile_config, load

DEFAULT = CONFIGS / "benchmark.yaml"


class BenchmarkConfigTests(unittest.TestCase):
    # Isolate all generated files from the repository.
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.path = Path(work.name) / "input.yaml"

    # Check every generated document against its original contract.
    def test_defaults(self):
        schema = json.loads((CONFIGS / "schemas/benchmark.schema.json").read_text())
        Draft202012Validator.check_schema(schema)
        output = self.path.parent / "config"
        compiled = load(DEFAULT)
        compile_config(compiled, output)
        for key in ("plan", "profiles", "thresholds", "policy"):
            self.assertEqual(json.loads((output / f"{key}.json").read_text()), compiled[key])
        self.assertEqual(compiled["plan"]["frame_bytes"], 256)
        self.assertEqual(compiled["thresholds"]["frequency_hz"], 20)
        self.assertEqual(compiled["policy"]["design"]["runs"], 240)
        with self.assertRaises(ValueError):
            compile_config(compiled, output)

    # Reproduce all assignments and seeds from the original develop schedule.
    def test_default_schedule(self):
        root = self.path.parent / "config"
        compile_config(load(DEFAULT), root)
        _, _, schedule = settings(Path("default"), root)
        encoded = json.dumps(schedule, sort_keys=True).encode()
        self.assertEqual(len(schedule["runs"]), 240)
        self.assertEqual(
            hashlib.sha256(encoded).hexdigest(),
            "3cdc7d3ffb23aff5d100e8e282c35ee3b27ff68d20f9cdfabb04e0292cb746b0",
        )

    # Exercise derived values for a smaller custom series.
    def test_custom(self):
        data = yaml.safe_load(DEFAULT.read_text())
        data["experiment"].update(
            sessions=1, blocks_per_profile=3, modes=["WS", "WT-S"]
        )
        data["network"]["profiles"] = [dict(id="r40p2", delay_ms=20, loss_pct=2)]
        data["traffic"].update(interval_ms=25, frame_bytes=512)
        data["network"].update(jitter_ms=2, correlation_pct=33)
        data["thresholds"].update(deadline_ms=80, aa_q_margin_ms=3)
        data["calibration"].update(probe_slots=8000, max_bandwidth_fraction_exclusive=0.2)
        data["generator"]["reserve_hz"] = 50
        self.path.write_text(yaml.safe_dump(data))
        config = load(self.path)
        self.assertEqual(config["policy"]["design"]["runs"], 6)
        self.assertEqual(config["plan"]["frame_bytes"], 512)
        self.assertFalse(config["plan"]["include_wt_d"])
        self.assertEqual(config["thresholds"]["frequency_hz"], 40)
        self.assertEqual(config["plan"]["calibration"]["deadline_ms"], 80)
        self.assertEqual(config["plan"]["calibration"]["probe_slots"], 8000)
        self.assertEqual(config["profiles"]["correlation_pct"], 33)
        self.assertEqual(config["thresholds"]["aa_q_margin_ms"], 3)
        self.assertEqual(config["thresholds"]["reserve_hz"], 50)
        self.assertEqual(config["thresholds"]["max_bandwidth_fraction_exclusive"], 0.2)

    # Reject ambiguous, unsupported and inconsistent settings before measurement.
    def test_invalid(self):
        original = DEFAULT.read_text()
        for before, after in (
            ("version: 1", "version: 1\nversion: 1"),
            ("version: 1", "version: 1\nunknown: true"),
            ("sessions: 4", "sessions: 21"),
            ("pilot_min_blocks_per_profile: 5", "pilot_min_blocks_per_profile: 4"),
            ("correlation_pct: 0", "correlation_pct: 1"),
            ("jitter_ms: 0", "jitter_ms: 11"),
            ("calibration:", "calibration:\n  method: unknown"),
            ("probe_slots: 10000", "probe_slots: 9999"),
            ("reserve_hz: 100", "reserve_hz: 20"),
            ("max_bandwidth_fraction_exclusive: 0.1", "max_bandwidth_fraction_exclusive: 0"),
            ("interval_ms: 50", "interval_ms: 0"),
            ("frame_bytes: 256", "frame_bytes: 1201"),
            ("frame_bytes: 256", "frame_bytes: 31"),
            ("queue_limit_bytes: 1048576", "queue_limit_bytes: 128"),
            ("deadline_ms: 100", "deadline_ms: 6000"),
            ("r20p1", "r20p0"),
            ("run_timeout_seconds: 360", "run_timeout_seconds: 20"),
            ("series_budget_seconds: 54000", "series_budget_seconds: 420"),
            ("retries: false", "retries: true"),
        ):
            with self.subTest(after=after), self.assertRaises(ValueError):
                self.path.write_text(original.replace(before, after))
                load(self.path)
