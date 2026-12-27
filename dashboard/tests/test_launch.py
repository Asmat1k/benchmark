import json
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

import config_api
import launch


class LaunchTest(unittest.TestCase):
    # Keep snapshots, admission markers and certificates inside a private fixture.
    def setUp(self):
        self.source = config_api.path_for(config_api.TEMPLATE).read_text()
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve()
        self.series = self.root / "final-test"
        self.snapshot = self.series / "config/benchmark.yaml"
        self.snapshot.parent.mkdir(parents=True)
        self.snapshot.write_text(self.source)
        self.config = self.root / "custom.yaml"
        self.config.write_text(self.source)
        self.cert = self.root / "build/series-tls/final-test/server/good/cert.pem"
        self.cert.parent.mkdir(parents=True)
        self.cert.touch()
        self.query = dict(id=self.series.name, config="configs/custom.yaml")
        self.prepared = dict(id=self.series.name)
        replacement = patch.object(config_api, "CONFIGS", self.root)
        replacement.start()
        self.addCleanup(replacement.stop)

    # Warn about impossible timing targets without rejecting valid experiments.
    def test_warnings(self):
        self.assertEqual(config_api.plan_for(self.source)["warnings"], [])
        plan = config_api.plan_for(self.source.replace("deadline_ms: 100", "deadline_ms: 80")
                                  .replace("series_budget_seconds: 54000", "series_budget_seconds: 1000"))
        self.assertEqual(len(plan["warnings"]), 3)
        self.assertIn("r80p0", plan["warnings"][0])
        self.assertIn("бюджет", plan["warnings"][-1])

    # Require the entire budget before first start and a run horizon for resumption.
    def test_admission(self):
        end = datetime.now(timezone.utc) + timedelta(hours=2)
        admission = dict(series_end_utc=end.isoformat(), limits=dict(series_budget_seconds=54000, run_timeout_seconds=360))
        self.assertIn("blocked", launch.info(self.series, admission, self.root))
        (self.series / "outcomes.json").touch()
        info = launch.info(self.series, admission, self.root)
        self.assertNotIn("blocked", info)
        self.assertEqual(info["latest_start_utc"], (end - timedelta(seconds=360)).isoformat())
        self.cert.unlink()
        self.assertIn("Сертификат", launch.info(self.series, admission, self.root)["blocked"])

    # Reserve both cleanup windows but leave restoration possible for unfinished work.
    def test_resume_budget(self):
        admission = dict(limits=dict(run_timeout_seconds=360, cleanup_timeout_seconds=30))
        now = datetime.now(timezone.utc)
        saved = dict(runs=[dict(status="planned")], deadline_utc=(now + timedelta(seconds=400)).isoformat())
        (self.series / "outcomes.json").write_text(json.dumps(saved))
        (self.series / "admission.json").write_text(json.dumps(admission))
        data = launch.compare(self.root, self.prepared, self.query)
        self.assertIn("420", data["blocked"])
        saved["runs"].append(dict(status="running"))
        self.assertIsNone(launch.check_resume(saved, admission))
        saved["runs"].pop()
        saved["deadline_utc"] = (now + timedelta(seconds=450)).isoformat()
        self.assertIsNone(launch.check_resume(saved, admission))

    # Ignore comments while comparing the exact settings and resulting run count.
    def test_comparison(self):
        self.config.write_text("# comment\n" + self.source)
        self.assertEqual(launch.compare(self.root, self.prepared, self.query)["changes"], [])
        self.config.write_text(self.source.replace("blocks_per_profile: 20", "blocks_per_profile: 40"))
        data = launch.compare(self.root, self.prepared, self.query)
        self.assertEqual(data["plan"]["runs"], 240)
        self.assertEqual(data["changes"], [
            dict(key="experiment.blocks_per_profile", snapshot=20, selected=40),
            dict(key="runs", snapshot=240, selected=480),
        ])
        self.config.write_text("invalid: [")
        self.assertIn("warning", launch.compare(self.root, self.prepared, self.query))

    # Never follow a snapshot link or switch to a stale prepared series.
    def test_snapshot_guards(self):
        with self.assertRaises(ValueError):
            launch.compare(self.root, dict(id="changed"), self.query)
        self.snapshot.unlink()
        self.snapshot.symlink_to(self.config)
        with self.assertRaises(ValueError):
            launch.compare(self.root, self.prepared, self.query)
