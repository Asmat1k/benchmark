import fcntl
import json
import subprocess
import sys
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import Mock, patch

import backend


class DashboardTests(unittest.TestCase):
    # Recreate the minimum preparation contract in a temporary directory.
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name).resolve()
        primary = root / "results/main"
        latest = root / "build/latest-experiment"
        self.series = primary / "final-test"
        self.series.mkdir(parents=True)
        tls = root / "build/series-tls/final-test/server/good"
        tls.mkdir(parents=True)
        (tls / "cert.pem").touch()
        latest.write_text("results/main/final-test")
        self.admission = self.series / "admission.json"
        self.admission.write_text(json.dumps({"limits": {"series_budget_seconds": 54000}}))
        self.config = root / "configs/benchmark.yaml"
        self.config.parent.mkdir()
        self.config.touch()
        self.jobs = backend.Jobs()
        self.addCleanup(self.jobs.log.close)
        paths = patch.multiple(backend, ROOT=root, LATEST=latest, MAIN=primary)
        paths.start()
        self.addCleanup(paths.stop)

    # Delete a preparation while retaining the source config and other archive entries.
    def test_delete_preparation(self):
        (self.series / "schedule.json").write_text('{"runs":[]}')
        other = self.series.parent / "other"
        other.mkdir()
        (other / "schedule.json").write_text('{"runs":[]}')
        self.config.write_text("unchanged")
        self.jobs.job = dict(action="prepare", exit=0)
        self.assertNotIn("last_deleted", self.jobs.status())
        with patch("data_api.MAIN", self.series.parent):
            self.assertEqual(self.jobs.submit("/api/delete", {"id": self.series.name}), {"deleted": self.series.name})
            self.assertEqual([row["id"] for row in backend.data_api.get("/api/history", {})], ["other"])
        self.assertFalse(self.series.exists())
        self.assertFalse(backend.LATEST.exists())
        self.assertIsNone(self.jobs.status()["prepared"])
        self.assertIsNone(self.jobs.job)
        self.assertEqual(self.jobs.status()["last_deleted"], self.series.name)
        self.assertEqual(self.config.read_text(), "unchanged")

    # Report a deleted series even when its stale pointer cannot be removed.
    def test_delete_pointer_warning(self):
        (self.series / "schedule.json").write_text('{"runs":[]}')
        with patch.object(Path, "unlink", side_effect=PermissionError):
            result = self.jobs.submit("/api/delete", {"id": self.series.name})
        self.assertTrue(result["warning"])
        self.assertFalse(self.series.exists())
        self.assertEqual(self.jobs.status()["last_deleted"], self.series.name)
        self.assertIsNone(self.jobs.status()["prepared"])

    # Preserve the current preparation when removing an older result.
    def test_delete_result(self):
        other = self.series.parent / "old"
        other.mkdir()
        (other / "schedule.json").write_text('{"runs":[]}')
        (other / "outcomes.json").write_text('{"runs":[]}')
        (other / "source").symlink_to(self.config)
        self.jobs.job = dict(action="start", series="old", exit=0)
        self.jobs.log.write(b"old")
        self.jobs.submit("/api/delete", {"id": "old"})
        self.assertFalse(other.exists())
        self.assertTrue(self.config.is_file())
        self.assertIsNone(self.jobs.job)
        self.assertEqual(self.jobs.output(0)["text"], "")
        self.assertEqual(self.jobs.status()["prepared"]["id"], self.series.name)

    # Reject busy, malformed and symlinked targets before touching files.
    def test_delete_rejections(self):
        (self.series.parent / "alias").symlink_to(self.series)
        for name in (None, "", "..", "../configs", "alias", self.series.name):
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.jobs.submit("/api/delete", {"id": name})
        (self.series / "schedule.json").write_text('{"runs":[]}')
        for name in ("alias", self.series.name.upper()):
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.jobs.submit("/api/delete", {"id": name})
        with patch("backend.running", return_value=self.series.name), self.assertRaises(ValueError):
            self.jobs.submit("/api/delete", {"id": self.series.name})
        self.assertTrue(self.series.is_dir())
        self.assertTrue(backend.LATEST.is_file())

    # Refuse stale selections, arbitrary commands and expired deadlines before spawn.
    def test_rejections(self):
        with patch("backend.subprocess.Popen") as popen:
            for body in ({"action": "start", "series": "wrong"}, {"action": "build; ls"}):
                with self.assertRaises(ValueError):
                    self.jobs.submit("/api/run", body)
            (self.series / "outcomes.json").write_text(json.dumps({"deadline_utc": "2000-01-01T00:00:00+00:00"}))
            with self.assertRaises(ValueError):
                self.jobs.submit("/api/run", {"action": "start", "series": "final-test"})
            popen.assert_not_called()

    # Pass a long configuration to the preparation script without a dashboard timeout.
    def test_prepare_configured_budget(self):
        with patch("backend.config_api.path_for", return_value=self.config), patch(
            "backend.config_api.plan_for", return_value={"series_budget_seconds": 54000}
        ), patch("backend.subprocess.Popen") as spawn, patch(
            "backend.threading.Thread.start", lambda thread: thread.run()
        ):
            self.jobs.submit("/api/run", {"action": "prepare"})
            self.assertEqual(spawn.call_args.kwargs["env"]["CONFIG"], "configs/benchmark.yaml")
            spawn.return_value.wait.assert_called_once_with()

    # An existing lock file is harmless once the external process releases it.
    def test_busy(self):
        with (self.series / "execution.flock").open("w") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            self.assertTrue(self.jobs.status()["busy"])
            with self.assertRaises(ValueError):
                self.jobs.submit("/api/run", {"action": "build"})
        self.assertFalse(self.jobs.status()["busy"])

    # Prevent old browser tabs from requesting analysis during a run.
    def test_analysis_paused(self):
        handler = object.__new__(backend.Handler)
        handler.server = Mock(jobs=self.jobs)
        with patch("backend.running", return_value="final-test"), patch("backend.data_api.get") as read:
            for path in ("/api/results", "/api/file", "/api/comparison", "/api/launch"):
                with self.assertRaises(ValueError):
                    handler.read(path, {})
            read.assert_not_called()

    # Prevent diagnostics from racing a launch or running during measurements.
    def test_readiness(self):
        handler = object.__new__(backend.Handler)
        handler.server = Mock(jobs=self.jobs)
        with patch("backend.readiness.inspect_environment", return_value={"checks": []}) as inspect:
            with patch("backend.running", return_value="final-test"), self.assertRaises(ValueError):
                handler.read("/api/readiness", {})
            inspect.assert_not_called()
            self.assertEqual(handler.read("/api/readiness", {}), {"checks": []})
            inspect.assert_called_once()

    # Export the whole command without moving the writer's cursor.
    def test_command_download(self):
        handler = object.__new__(backend.Handler)
        handler.server = Mock(jobs=self.jobs)
        self.jobs.log.write(b"output")
        self.assertEqual(handler.read("/api/file", {"name": "command.log"}), (b"output", "text/plain"))
        self.assertEqual(self.jobs.log.tell(), 6)

    # Match Linux locks by both device and inode.
    def test_linux_lock(self):
        path = self.series / "execution.flock"
        path.touch()
        stat = path.stat()
        device = f"{backend.os.major(stat.st_dev):x}:{backend.os.minor(stat.st_dev):x}"
        row = f"1: FLOCK ADVISORY WRITE 123 {device}:{stat.st_ino} 0 EOF"
        with patch("backend.sys.platform", "linux"), patch.object(Path, "read_text", return_value=row):
            self.assertEqual(backend.running(), self.series.name)

    # Keep UTF-8 output intact if a transfer breaks in the middle of a letter.
    def test_log_cursor(self):
        self.jobs.log.write("АБ".encode())
        with patch("backend.LOG_CHUNK", 3):
            self.assertEqual(self.jobs.output(0), {"text": "А", "offset": 2})
            self.assertEqual(self.jobs.output(2), {"text": "Б", "offset": 4})

    # Resume a series whose saved deadline is several hours away.
    def test_long_resume(self):
        (self.series / "outcomes.json").write_text(json.dumps({
            "deadline_utc": "2099-01-01T00:00:00+00:00", "runs": [{"status": "planned"}]
        }))
        self.assertIn("experiment", backend.experiment("final-test", {}))

    # Run a harmless substitute to test actual output redirection and exit status.
    def test_log(self):
        spawn = subprocess.Popen

        # Substitute a local script for Make.
        def substitute(command, **kwargs):
            self.assertEqual(command, ["make", "show-plan"])
            return spawn([sys.executable, "-c", "print('план')"], **kwargs)

        with patch("backend.config_api.path_for", return_value=self.config), patch(
            "backend.subprocess.Popen", side_effect=substitute
        ), patch("backend.threading.Thread.start", lambda thread: thread.run()):
            result = self.jobs.submit("/api/run", {"action": "show-plan"})
        self.assertEqual(result["exit"], 0)
        chunk = self.jobs.output(0)
        self.assertIn("план", chunk["text"])
        self.assertEqual(self.jobs.output(chunk["offset"])["text"], "")

    # Retry only failed analysis and invalidate its local success marker on a new failure.
    def test_analysis_retry(self):
        body = {"action": "analyze", "series": self.series.name}
        (self.series / "config").mkdir()
        (self.series / "config/benchmark.yaml").touch()
        marker = self.series / "analysis-exit.json"
        with patch("backend.subprocess.Popen") as spawn, patch(
            "backend.threading.Thread.start", lambda thread: thread.run()
        ), patch("data_api.RETRIES", self.series.parent / ".retries"):
            for name in ("../bad", self.series.name):
                with self.assertRaises(ValueError):
                    self.jobs.submit("/api/run", {**body, "series": name})
            spawn.assert_not_called()
            marker.write_text('{"exit_code": 1}')
            (self.series / "derived").mkdir()
            (self.series / "derived/report.md").touch()
            (self.series / "derived/analysis.json").touch()
            spawn.return_value.wait.return_value = 0
            self.jobs.submit("/api/run", body)
            self.assertEqual(spawn.call_args.args[0], ["make", "analyze", "SERIES=results/main/final-test"])
            self.assertEqual(backend.data_api.analysis_code(self.series), 0)
            self.assertEqual(json.loads(marker.read_text())["exit_code"], 1)
            marker.write_text('{"exit_code": 2}')
            self.assertEqual(backend.data_api.analysis_code(self.series), 2)

    # Launch short and full series with the selected dashboard mode.
    def test_series_modes(self):
        for budget in (900, 54000):
            self.admission.write_text(json.dumps({"limits": {"series_budget_seconds": budget}}))
            for isolated in (False, True):
                with self.subTest(budget=budget, isolated=isolated), patch(
                    "backend.subprocess.Popen"
                ) as spawn, patch("backend.running", side_effect=[None, self.series.name]), patch(
                    "backend.threading.Thread.start"
                ) as watch:
                    jobs = backend.Jobs()
                    self.addCleanup(jobs.log.close)
                    spawn.return_value.poll.return_value = None
                    job = jobs.submit("/api/run", dict(action="start", series=self.series.name, isolated=isolated))
                    self.assertEqual(job["isolated"], isolated)
                    self.assertEqual(watch.called, not isolated)
                    self.assertIn("SERIES_DIR=results/main/final-test", spawn.call_args.args[0])

    # Preserve process tracking if the isolation probe fails after launch.
    def test_probe_failure(self):
        with patch("backend.running", side_effect=[None, OSError()]), patch(
            "backend.subprocess.Popen"
        ) as spawn, patch("backend.threading.Thread.start", lambda thread: thread.run()):
            spawn.return_value.poll.return_value = None
            spawn.return_value.wait.return_value = 2
            job = self.jobs.submit("/api/run", dict(action="start", series="final-test"))
            self.assertFalse(job["isolated"])
            self.assertEqual(job["exit"], 2)
            self.assertEqual(job["series"], "final-test")

    # Preserve managed checks while allowing a detached series to continue after exit.
    def test_exit(self):
        self.jobs.job = dict(action="prepare", exit=None)
        with self.assertRaises(ValueError):
            self.jobs.submit("/api/exit", {})
        self.jobs.job["action"] = "start"
        self.assertTrue(self.jobs.submit("/api/exit", {})["closing"])
        with self.assertRaises(ValueError):
            self.jobs.submit("/api/run", dict(action="build"))

    # Confirm isolated shutdown over HTTP only with a simulated executor lock.
    def test_http(self):
        server = backend.ThreadingHTTPServer(("127.0.0.1", 0), backend.Handler)
        self.addCleanup(server.server_close)
        server.jobs = self.jobs
        thread = threading.Thread(target=server.serve_forever)
        thread.start()
        self.addCleanup(server.shutdown)
        conn = HTTPConnection("127.0.0.1", server.server_port, timeout=5)
        self.addCleanup(conn.close)
        conn.request("GET", "/api/status", headers={"Host": "foreign.example"})
        self.assertEqual(conn.getresponse().status, 403)
        headers = {"Content-Type": "application/json"}
        body = json.dumps({"action": "start", "series": "final-test", "isolated": True})
        conn.request("POST", "/api/run", body, {**headers, "Origin": "https://foreign.example"})
        self.assertEqual(conn.getresponse().status, 403)
        with patch("backend.subprocess.Popen") as spawn, patch("backend.running", side_effect=[None, "final-test"]):
            spawn.return_value.poll.return_value = None
            conn.request("POST", "/api/run", body, headers)
            self.assertTrue(json.loads(conn.getresponse().read())["isolated"])
            self.assertTrue(spawn.call_args.kwargs["start_new_session"])
            self.assertIn("SERIES_DIR=results/main/final-test", spawn.call_args.args[0])
        thread.join(timeout=3)
        self.assertFalse(thread.is_alive())
