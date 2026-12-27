import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import data_api


class DashboardDataTest(unittest.TestCase):
    # Build a synthetic schedule without touching existing series.
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name).resolve()
        replacement = patch.object(data_api, "MAIN", root)
        replacement.start()
        self.addCleanup(replacement.stop)
        self.directory = root / "synthetic"
        self.directory.mkdir()
        schedule = [dict(run_id=str(index), profile="p", mode="WS") for index in range(3)]
        (self.directory / "schedule.json").write_text(json.dumps(dict(runs=schedule)))

    # Keep valid series accessible while another schedule is incomplete.
    def test_incomplete_archive(self):
        broken = self.directory.parent / "broken"
        broken.mkdir()
        (broken / "schedule.json").write_text("{")
        self.assertEqual([row["id"] for row in data_api.get("/api/history", {})], ["synthetic"])

    # Verify progress when only a subset of assignments has an outcome.
    def test_partial(self):
        self.assertEqual(data_api.get("/api/history", {})[0]["finished"], 0)
        runs = [dict(run_id="1", status="interrupted"), dict(run_id="2", status="running")]
        (self.directory / "outcomes.json").write_text(json.dumps(dict(runs=runs)))
        state = data_api.get("/api/progress", {})
        self.assertEqual(state["failed"], 1)
        self.assertEqual(state["running"], 1)
        self.assertEqual(state["runs"][0]["status"], "planned")

    # Preserve missing estimates and allow original report downloads.
    def test_summary(self):
        derived = self.directory / "derived"
        derived.mkdir()
        (derived / "analysis.json").write_text('{"runs":[{"status":"failed","S_pct":0}]}')
        (derived / "report.md").write_text("Отчёт")
        result = data_api.get("/api/results", {})
        self.assertIsNone(result["runs"][0]["Q_ms"])
        self.assertEqual(result["runs"][0]["S_pct"], 0)
        self.assertEqual(data_api.get("/api/file", dict(name="report.md"))[0].decode(), "Отчёт")

    # Resume at the first unread byte of a split multibyte character.
    def test_log_cursor(self):
        (self.directory / "overnight.log").write_text("aя")
        with patch.object(data_api, "CHUNK", 2):
            first = data_api.get("/api/log", dict(offset=0))
            second = data_api.get("/api/log", dict(offset=first["offset"]))
            self.assertEqual(first["text"] + second["text"], "aя")

    # Reject arbitrary paths and links to non-report files.
    def test_paths(self):
        derived = self.directory / "derived"
        derived.mkdir()
        (derived / "report.md").symlink_to(self.directory / "schedule.json")
        for path, query in [
            ("/api/file", dict(name="../schedule.json")),
            ("/api/file", dict(name="report.md")),
            ("/api/log", dict(name="schedule.json")),
            ("/api/progress", dict(id="..")),
        ]:
            with self.assertRaises(ValueError):
                data_api.get(path, query)
