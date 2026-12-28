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

    # Leave retries accessible when the analyzer published an incomplete file.
    def test_failed_analysis(self):
        derived = self.directory / "derived"
        derived.mkdir()
        (derived / "analysis.json").write_text('{"runs":[')
        (self.directory / "analysis-exit.json").write_text('{"exit_code":1}')
        result = data_api.get("/api/results", {})
        self.assertEqual(result["exit_code"], 1)
        self.assertEqual(result["runs"], [])

    # Keep missing metrics separate from zeros and exclude unsuccessful runs.
    def test_comparison(self):
        config = self.directory / "config"
        config.mkdir()
        profiles = config / "profiles.json"
        profiles.write_text('{"profiles":[{"id":"p","egress_delay_ms":10}]}')
        (config / "plan.json").write_text('{"frame_bytes":512}')
        derived = self.directory / "derived"
        derived.mkdir()
        runs = [dict(mode="WS", profile="p", status=status, Q_ms=q, S_pct=s)
                for status, q, s in (("complete", None, 0), ("complete", 9, 20), ("failed", 70, 5))]
        (derived / "analysis.json").write_text(json.dumps(dict(runs=runs)))
        result = data_api.get("/api/comparison", dict(id="synthetic"))
        self.assertEqual(result["settings"]["Кадр, байт"], 512)
        self.assertTrue(result["incomplete"])
        row, = result["metrics"]
        self.assertEqual(row["Q_ms"], dict(value=9, n=1))
        self.assertEqual(row["S_pct"], dict(value=10, n=2))
        self.assertEqual(row["U_pct"], dict(value=None, n=0))
        profiles.write_text('{"profiles":[{"id":"p","egress_delay_ms":25}]}')
        updated = data_api.get("/api/comparison", dict(id="synthetic"))
        self.assertNotEqual(updated["metrics"][0]["network"], row["network"])
        (self.directory / "analysis-exit.json").write_text('{"exit_code":1}')
        self.assertEqual(data_api.get("/api/comparison", {})["metrics"], [])

    # Read pre-YAML archives without writing a configuration into the original series.
    def test_legacy_config(self):
        folder = self.directory / "snapshot/source/configs"
        folder.mkdir(parents=True)
        (folder / "policies").mkdir()
        (folder / "policies/exploratory.json").write_text('{"design":{"sessions":4}}')
        (folder / "plan.json").write_text('{"master_seed":123,"interval_ms":40}')
        (folder / "thresholds.json").write_text('{"deadline_ms":120}')
        profile = dict(id="r20p1", egress_delay_ms=10, egress_loss_pct=1)
        (folder / "profiles.json").write_text(json.dumps(dict(profiles=[profile])))
        derived = self.directory / "derived"
        derived.mkdir()
        (derived / "analysis.json").write_text('{"runs":[{"profile":"r20p1","mode":"WS","status":"complete","Q_ms":28}]}')
        result = data_api.comparison(self.directory)
        self.assertEqual(result["metrics"][0]["Q_ms"]["value"], 28)
        source, _ = data_api.get("/api/file", {"id":"synthetic", "name":"benchmark.yaml"})
        self.assertIn("seed: 123", source.decode())
        self.assertIn("deadline_ms: 120", source.decode())
        self.assertFalse((self.directory / "config").exists())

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
