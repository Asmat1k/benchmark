import contextlib
import copy
import io
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import yaml

from benchmark_config import CONFIGS, compile_config, load
from execution.record import run_spec
from admission import exploratory
from admission.admission import admit, ref
from measurement.raw import read, write
from execution.schedule import make_schedule


class ExploratoryAdmissionTests(unittest.TestCase):
    # Prepare the test state.
    def setUp(self):
        self.work = tempfile.TemporaryDirectory()
        self.previous = Path.cwd()
        os.chdir(self.work.name)
        self.addCleanup(os.chdir, self.previous)
        self.addCleanup(self.work.cleanup)
        self.directory = Path("results/main/fixed-main")
        self.directory.mkdir(parents=True)
        self.schedule = make_schedule("main", self.directory.name, 20, 4, True)
        write(self.directory / "schedule.json", self.schedule)
        write(self.directory / "frozen-schedule.json", self.schedule)
        write(
            self.directory / "ledger.json",
            dict(
                schema_version=1,
                series_id=self.directory.name,
                attempts=self.schedule["blocks"],
            ),
        )
        write(
            self.directory / "policy.md",
            dict(
                historical=dict(calibration="failed", generator="failed", aa="partial")
            ),
        )
        write(
            self.directory / "policy.json",
            dict(
                execution_policy=exploratory.VERSION,
                document=ref(self.directory / "policy.md"),
            ),
        )
        write(self.directory / "env.json", {})
        (self.directory / "leaf.pem").write_text("actual-leaf")
        history = dict(calibration="failed", generator="failed", aa="partial")
        self.value = dict(
            schema_version=1,
            kind="real",
            phase="main",
            execution_policy=exploratory.VERSION,
            source_hashes={"actual.py": "actual-sha"},
            schedule=ref(self.directory / "frozen-schedule.json"),
            policy=ref(self.directory / "policy.json"),
            limits=exploratory.LIMITS,
            environment=ref(self.directory / "env.json"),
            history=history,
            unperformed=["monitoring", "pilot", "power", "reproduction"],
            limitations="exploratory-observed-system-no-confirmatory-readiness-or-power-claim",
            leaf_pem=str(self.directory / "leaf.pem"),
            series_end_utc="2099-01-01T00:00:00+00:00",
        )
        write(self.directory / "admission.json", self.value)
        self.sources = patch(
            "admission.exploratory.sources", return_value={"actual.py": "actual-sha"}
        ).start()
        patch(
            "admission.exploratory.current_environment",
            return_value={"leaf": "actual-leaf"},
        ).start()
        patch("admission.exploratory.leaf_covers", return_value="leaf-sha").start()
        self.addCleanup(patch.stopall)

    # Check failed history and unperformed stages allow explicit exploratory scope.
    def test_failed_history_and_unperformed_stages_allow_explicit_exploratory_scope(
        self,
    ):
        result = admit(self.directory)
        self.assertEqual(result["execution_policy"], exploratory.VERSION)
        self.assertEqual(len(read(self.directory / "schedule.json")["runs"]), 240)
        self.assertEqual(result["history"], self.value["history"])

    # Check source tamper rejected before run.
    def test_source_tamper_rejected_before_run(self):
        self.sources.return_value = {"actual.py": "changed-sha"}
        with self.assertRaisesRegex(ValueError, "source changed"):
            admit(self.directory)

    # Check schedule shortening rejected.
    def test_schedule_shortening_rejected(self):
        changed = copy.deepcopy(self.schedule)
        changed["runs"].pop()
        write(self.directory / "schedule.json", changed)
        with self.assertRaisesRegex(ValueError, "fixed schedule changed"):
            admit(self.directory)

    # Check historical status tamper rejected.
    def test_historical_status_tamper_rejected(self):
        self.value["history"]["calibration"] = "passed"
        write(self.directory / "admission.json", self.value)
        with self.assertRaisesRegex(ValueError, "historical disclosure changed"):
            admit(self.directory)

    # Check prepare without historical results.
    def test_prepare_without_historical_results(self):
        directory = Path("results/main/clean-main")
        policy = Path("configs/policies/exploratory.json")
        policy.parent.mkdir(parents=True)
        write(
            policy,
            dict(
                execution_policy=exploratory.VERSION,
                historical=dict(calibration="failed", generator="failed", aa="partial"),
            ),
        )
        leaf = Path("build/tls/server/good/cert.pem")
        leaf.parent.mkdir(parents=True)
        leaf.write_text("actual-leaf")
        self.sources.return_value = {str(policy): ref(policy)["sha256"]}
        with patch.dict(os.environ, BENCH_RELEASE_COMMIT="a" * 40):
            exploratory.prepare(
                directory, self.directory / "env.json", Path("build/tls")
            )
        self.assertEqual(
            read(directory / "admission.json")["history"], self.value["history"]
        )
        self.assertFalse(Path("results/verify").exists())

    # Carry non-default settings through admission, resumption and the browser input.
    def test_configured_series(self):
        check = Path("results/verify/measurement/check")
        check.mkdir(parents=True)
        write(
            check / "schedule.json",
            make_schedule("smoke", "check", 1, 1, baseline=True),
        )
        write(
            check / "ledger.json",
            dict(attempts=read(check / "schedule.json")["blocks"]),
        )
        write(check / "context.json", {})
        data = yaml.safe_load((CONFIGS / "benchmark.yaml").read_text())
        data["experiment"].update(
            seed=17, blocks_per_profile=3, sessions=2, modes=["WS", "WT-S"]
        )
        data["traffic"].update(interval_ms=25, warmup_slots=20, measurement_slots=100)
        data["network"]["profiles"] = [dict(id="r40p2", delay_ms=20, loss_pct=2)]
        data["execution"].update(run_timeout_seconds=200, checkpoint_interval_ms=500)
        data["thresholds"].update(horizon_ms=40000, deadline_ms=80)
        source = check / "benchmark.yaml"
        source.write_text(yaml.safe_dump(data))
        root = check / "config"
        compile_config(load(source), root)
        source.rename(root / "benchmark.yaml")
        smoke = check / "smoke.partial"
        smoke.mkdir()
        with contextlib.redirect_stdout(io.StringIO()) as selection:
            run_spec(check, 0, smoke)
        self.assertEqual(selection.getvalue().split()[4], "56")
        leaf = Path("build/tls/server/good/cert.pem")
        leaf.parent.mkdir(parents=True)
        leaf.write_text("actual-leaf")
        directory = Path("results/main/custom")
        self.sources.return_value = {str(leaf): ref(leaf)["sha256"]}
        with patch.dict(os.environ, BENCH_RELEASE_COMMIT="a" * 40):
            exploratory.prepare(directory, check / "context.json", Path("build/tls"))
        (root / "benchmark.yaml").write_text("changed")
        self.assertEqual(
            admit(directory, initial=True)["limits"]["run_timeout_seconds"], 200
        )
        schedule = read(directory / "schedule.json")
        self.assertEqual(
            schedule,
            make_schedule("main", "custom", 3, 2, master_seed=17, profiles=["r40p2"]),
        )
        self.assertEqual(len(schedule["runs"]), 6)
        partial = directory / "test.partial"
        partial.mkdir()
        with contextlib.redirect_stdout(io.StringIO()):
            run_spec(directory, 0, partial)
        spec = read(partial / "run.json")
        self.assertEqual(spec["checkpoint_interval_ms"], 500)
        self.assertEqual(spec["interval_ms"], 25)
        self.assertEqual(spec["measurement_slots"], 100)
        self.assertEqual(spec["deadline_ms"], 80)
        (directory / "config/thresholds.json").write_text("{}")
        with self.assertRaisesRegex(ValueError, "configuration changed"):
            admit(directory)

    # Check measured environment leaf must match mounted leaf.
    def test_measured_environment_leaf_must_match_mounted_leaf(self):
        (self.directory / "leaf.pem").write_text("other-leaf")
        with self.assertRaisesRegex(ValueError, "TLS differs"):
            admit(self.directory)

    # Check synthetic marker cannot use real exploratory admission.
    def test_synthetic_marker_cannot_use_real_exploratory_admission(self):
        (self.directory / "SYNTHETIC.json").write_text("{}")
        with self.assertRaisesRegex(ValueError, "synthetic main forbidden"):
            admit(self.directory)


if __name__ == "__main__":
    unittest.main()
