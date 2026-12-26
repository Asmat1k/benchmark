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
            source = "policies/exploratory" if key == "policy" else key
            self.assertEqual(
                json.loads((output / f"{key}.json").read_text()),
                json.loads((CONFIGS / f"{source}.json").read_text()),
            )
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
        data["thresholds"]["deadline_ms"] = 80
        self.path.write_text(yaml.safe_dump(data))
        config = load(self.path)
        self.assertEqual(config["policy"]["design"]["runs"], 6)
        self.assertEqual(config["plan"]["frame_bytes"], 512)
        self.assertFalse(config["plan"]["include_wt_d"])
        self.assertEqual(config["thresholds"]["frequency_hz"], 40)
        self.assertEqual(config["plan"]["calibration"]["deadline_ms"], 80)

    # Reject ambiguous, unsupported and inconsistent settings before measurement.
    def test_invalid(self):
        original = DEFAULT.read_text()
        for before, after in (
            ("version: 1", "version: 1\nversion: 1"),
            ("version: 1", "version: 1\nunknown: true"),
            ("sessions: 4", "sessions: 21"),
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
