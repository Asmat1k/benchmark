import json
import subprocess
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import readiness

INFO = dict(OSType="linux", Architecture="aarch64", NCPU=2, MemTotal=4109484032)


class ReadinessTest(unittest.TestCase):
    # Simulate the read-only CLI and expose each result by display name.
    def inspect(self, output, free=readiness.MIN_DISK):
        with patch("readiness.shutil.disk_usage", return_value=SimpleNamespace(free=free)), \
                patch("readiness.subprocess.run", side_effect=output) as run:
            report = readiness.inspect_environment()
        for call in run.call_args_list:
            self.assertIn(call.args[0][1], ("compose", "info", "network"))
            self.assertIn("timeout", call.kwargs)
        return {row["name"]: row for row in report["checks"]}

    # Leave Docker disk unknown even when all metadata passes.
    def test_available(self):
        rows = self.inspect([
            SimpleNamespace(stdout="2.0"), SimpleNamespace(stdout=json.dumps(INFO)),
            SimpleNamespace(stdout=""),
        ])
        self.assertIsNone(rows.pop("Диск внутри Docker")["ok"])
        self.assertTrue(all(row["ok"] for row in rows.values()))

    # Report conflicts with a larger Docker subnet and exact resource mismatches.
    def test_conflicts(self):
        networks = [dict(Name="other", IPAM=dict(Config=[dict(Subnet="172.28.0.0/16")]))]
        rows = self.inspect([
            SimpleNamespace(stdout="2.0"),
            SimpleNamespace(stdout=json.dumps(dict(INFO, NCPU=4, MemTotal=1, Architecture="x86_64"))),
            SimpleNamespace(stdout="123"), SimpleNamespace(stdout=json.dumps(networks)),
        ], free=readiness.MIN_DISK - 1)
        for key in ("Диск хоста", "Подсети Docker", "Память Docker", "Процессоры", "Платформа Docker"):
            self.assertIs(rows[key]["ok"], False)
        self.assertEqual(rows["Подсети Docker"]["value"], "other")

    # Preserve the independent host check when Docker cannot respond.
    def test_unavailable(self):
        rows = self.inspect([FileNotFoundError(), subprocess.TimeoutExpired("docker", 5)])
        self.assertTrue(rows["Диск хоста"]["ok"])
        self.assertFalse(rows["Docker Engine"]["ok"])
        self.assertFalse(rows["Docker Compose"]["ok"])

    # Do not interpret failed network inspection as a free subnet.
    def test_missing_networks(self):
        rows = self.inspect([
            SimpleNamespace(stdout="2.0"), SimpleNamespace(stdout=json.dumps(INFO)),
            SimpleNamespace(stdout="123"), subprocess.CalledProcessError(1, "docker"),
        ])
        self.assertIsNone(rows["Подсети Docker"]["ok"])
