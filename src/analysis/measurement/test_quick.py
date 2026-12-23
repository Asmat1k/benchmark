import tempfile
import unittest
from pathlib import Path

from execution.schedule import MODES
from measurement.quick import report
from measurement.raw import read, write


class QuickReportTests(unittest.TestCase):
    # Keep smoke reports isolated from measured series.
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.directory = Path(work.name)

    # Model one slow warmup slot and one measured echo.
    def fixture(self, mode, latency=25):
        run_id = mode
        spec = dict(
            run_id=run_id,
            nonce="42",
            mode=mode,
            profile="r80p1",
            warmup_slots=1,
            measurement_slots=1,
            deadline_ms=100,
            horizon_ms=5000,
        )
        slots = [
            dict(
                run_id=run_id,
                nonce="42",
                seq="0",
                phase=phase,
                t_plan_ms=0,
                t_send_ms=1,
                send_lag_ms=1,
                send_state="sent",
                queue_before_bytes=0,
                first_correct_echo_ms=latency + 1 if phase else 999,
            )
            for phase in (0, 1)
        ]
        write(self.directory / f"{run_id}.run.json", spec)
        write(self.directory / f"{run_id}.json", dict(slots=slots, events=[]))
        write(
            self.directory / f"{run_id}.partial.json",
            dict(run_id=run_id, status="partial", slots=slots),
        )

    # Reject stale snapshots and missing responses while excluding warmup from Q.
    def test_integration(self):
        for mode in MODES:
            self.fixture(mode)
        result = report(self.directory)
        self.assertTrue(result["diagnostic_only"])
        self.assertNotIn("lag", str(result))
        self.assertNotIn("scheduler_miss", str(result))
        self.assertEqual(set(result["runs"]), set(MODES))
        self.assertEqual(result["runs"]["WT-D"]["Q_ms"], 25)
        self.assertEqual(result["runs"]["WT-D"]["S_pct"], 100)
        self.assertEqual(result["runs"]["WT-D"]["U_pct"], 0)
        self.fixture("WT-D", latency=6000)
        with self.assertRaisesRegex(ValueError, "no valid measurement echoes"):
            report(self.directory)
        path = self.directory / "WT-D.partial.json"
        stale = read(path)
        stale["slots"][0]["nonce"] = "43"
        write(path, stale)
        with self.assertRaisesRegex(ValueError, "checkpoint"):
            report(self.directory)
        write(path, dict(read(path), run_id="WS"))
        with self.assertRaisesRegex(ValueError, "checkpoint"):
            report(self.directory)
