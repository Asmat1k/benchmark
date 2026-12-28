import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import config_api as api


class ConfigTest(unittest.TestCase):
    # Work only on private copies of the reference YAML.
    def setUp(self):
        self.source = api.path_for(api.TEMPLATE).read_text()
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        replacement = patch.object(api, "CONFIGS", self.root)
        replacement.start()
        self.addCleanup(replacement.stop)
        (self.root / "benchmark.yaml").write_text(self.source)
        self.body = dict(source=self.source, config="configs/test.yaml")

    # Preview uses the actual benchmark parser without writing drafts.
    def test_preview(self):
        plan = api.save(dict(self.body, preview=True))["plan"]
        self.assertEqual(plan["runs"], len(plan["profiles"]) * len(plan["modes"]) * plan["blocks_per_profile"])
        self.assertEqual(plan["estimated_run_seconds"], 10 + 60 + 5 + 5 + 1)
        shorter = self.source.replace("min_pause_ms: 5000", "min_pause_ms: 4000")
        self.assertEqual(api.plan_for(shorter)["estimated_run_seconds"], 80)
        for source in (self.source + "version: 1", "invalid: [", self.source.replace("sessions: 4", "sessions: 200")):
            with self.assertRaises(ValueError):
                api.save(dict(self.body, source=source))
        self.assertFalse((self.root / "test.yaml").exists())

    # Preserve text, reject stale writes and prevent accidental replacement.
    def test_copy(self):
        response = api.save(self.body)
        self.assertEqual(response["source"], self.source)
        with self.assertRaises(ValueError):
            api.save(self.body)
        edited = dict(self.body, source="# notes\n" + self.source, original=self.source)
        self.assertEqual(api.save(edited)["source"], edited["source"])
        with self.assertRaises(ValueError):
            api.save(edited)

    # Prevent writes through template aliases and paths outside configs.
    def test_protection(self):
        (self.root / "link.yaml").symlink_to(self.root / "benchmark.yaml")
        for path in (api.TEMPLATE, "configs/Benchmark.yaml", "configs/../test.yaml", "configs/link.yaml"):
            with self.assertRaises(ValueError):
                api.save(dict(self.body, config=path, original=self.source))
