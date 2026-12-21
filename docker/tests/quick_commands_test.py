import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]


class QuickCommandsTest(unittest.TestCase):
    # Exercise process timeouts and lock cleanup without contacting Docker.
    def invoke(self, status, command):
        with tempfile.TemporaryDirectory() as work:
            folder = Path(work)
            script = folder / "bin"
            script.mkdir()
            docker = script / "docker"
            docker.write_text(
                '#!/bin/sh\necho "$@" >> calls\n'
                'if [ "$1" = run ]; then echo "$LOCK"; cat >/dev/null; fi\n'
            )
            docker.chmod(0o755)
            commands = folder / "docker/commands"
            commands.mkdir(parents=True)
            (commands / "quick-calibration.sh").write_text(command)
            result = subprocess.run(
                [
                    sys.executable,
                    "-B",
                    "-c",
                    "import quick; quick.BUDGET['calibration']=quick.CLEANUP_SECONDS+0.5; "
                    "raise SystemExit(quick.main())",
                    "calibration",
                ],
                cwd=work,
                timeout=5,
                capture_output=True,
                env=dict(
                    os.environ,
                    LOCK=status,
                    PATH=f"{script}:{os.environ['PATH']}",
                    PYTHONPATH=str(ROOT / "docker/commands"),
                ),
            )
            return result.returncode, (folder / "calls").read_text()

    # Never start a second measurement when the shared lock is busy.
    def test_busy(self):
        code, calls = self.invoke("busy", "docker unexpected")
        self.assertNotEqual(code, 0)
        self.assertNotIn("unexpected", calls)
        self.assertNotIn("down", calls)

    # A stalled check must release its probes and isolated Compose project.
    def test_timeout(self):
        code, calls = self.invoke("locked", "sleep 30")
        self.assertEqual(code, 124)
        self.assertIn("-probe-server", calls)
        self.assertIn("-probe-browser", calls)
        self.assertIn("down --timeout 2", calls)
