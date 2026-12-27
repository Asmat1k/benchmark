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

    # Allow downloads of recognized logs only inside the selected series.
    def test_log_download(self):
        path = self.directory / "overnight.log"
        path.write_text("test")
        query = {"id": self.directory.name, "name": path.name}
        self.assertEqual(data_api.get("/api/file", query), (b"test", "text/plain"))
        with self.assertRaises(ValueError):
            data_api.get("/api/file", {**query, "name": "../overnight.log"})
        path.unlink()
        path.symlink_to(self.directory / "schedule.json")
        with self.assertRaises(ValueError):
            data_api.get("/api/file", query)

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
        self.assertIsNone(state["remaining_seconds"])

    # Read schedule and controller metadata without inspecting measurement payloads.
    def test_monitoring(self):
        schedule = [dict(run_id=str(i), profile="p", mode="WS", block_id=f"b{i}", session_id="s0")
                    for i in range(3)]
        (self.directory / "schedule.json").write_text(json.dumps(dict(runs=schedule)))
        (self.directory / "admission.json").write_text('{"limits":{"run_timeout_seconds":360}}')
        runs = [
            dict(run_id="0", status="complete", started_utc="2026-01-01T10:00:00Z",
                 ended_utc="2026-01-01T10:02:00+00:00"),
            dict(run_id="1", status="interrupted", started_utc="2026-01-01T10:05:00Z",
                 ended_utc="2026-01-02T10:05:00Z", reason="interrupted"),
        ]
        (self.directory / "outcomes.json").write_text(json.dumps(dict(runs=runs)))
        state = data_api.get("/api/progress", {})
        self.assertEqual(state["runs"][2]["block"], "b2")
        self.assertEqual(state["runs"][2]["session"], "s0")
        self.assertEqual(state["run_timeout_seconds"], 360)
        self.assertEqual(state["remaining_seconds"], 120)
        self.assertNotIn("remaining_seconds", data_api.get("/api/history", {})[0])

    # Discount the active run once and avoid reporting completion while it overruns.
    def test_active_estimate(self):
        runs = [
            dict(status="complete", started_utc="2026-01-01T10:00:00Z",
                 ended_utc="2026-01-01T10:02:00Z", reason=None),
            dict(status="running", started_utc="2026-01-01T10:03:00Z"),
        ]
        now = data_api.timestamp("2026-01-01T10:03:30Z")
        self.assertEqual(data_api.remaining_seconds(runs, now), 90)
        self.assertEqual(data_api.remaining_seconds(runs[:1], now), 0)
        late = data_api.timestamp("2026-01-01T10:06:00Z")
        self.assertIsNone(data_api.remaining_seconds(runs, late))
        runs.append(dict(status="planned"))
        self.assertEqual(data_api.remaining_seconds(runs, late), 120)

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
