import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from runtime_config import config_path
from benchmark_config import load, CONFIGS

from admission.admission import validate_freeze
from measurement.raw import digest, read, validate_raw, write
from tests.test_measurement_integration import fixture, rehash


class ThresholdContractTest(unittest.TestCase):
    # Compare emitted thresholds with the validated YAML.
    def test_compiled_thresholds(self):
        self.assertEqual(read(config_path("thresholds")), load(CONFIGS / "benchmark.yaml")["thresholds"])

    # Check raw accepts both states with matching config and hashes.
    def test_raw_accepts_both_states_with_matching_config_and_hashes(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            fixture(directory)
            config_root = directory / "configs"
            config_root.mkdir()
            folder = directory / "raw/b0-a0-m0"
            for state in (True, False):
                config = read(folder / "config.json")
                config["thresholds"]["preliminary"] = state
                for name, value in config.items():
                    write(config_root / f"{name}.json", value)
                write(folder / "config.json", config)
                manifest = read(folder / "manifest.json")
                manifest["config_sha256"] = digest(folder / "config.json")
                write(folder / "manifest.json", manifest)
                rehash(folder)
                validate_raw(folder, directory / "schedule.json", config_root)

    # Check freeze still requires final thresholds.
    def test_freeze_still_requires_final_thresholds(self):
        bindings = {
            k: dict(path=k, sha256="a" * 64)
            for k in (
                "protocol",
                "plan",
                "profiles",
                "thresholds",
                "analysis",
                "locks",
                "environment",
                "leaf_der",
                "schedule",
                "verify",
                "pilot",
                "power",
            )
        }
        value = dict(
            schema_version=1,
            protocol_version=1,
            frozen_utc="2026-11-13T00:00:00Z",
            release_commit="a" * 40,
            dirty=False,
            bindings=bindings,
            blocks_per_profile=20,
            include_wt_d=False,
            repeat_effect_ms=2,
            repeat_fullness_pp=1,
            kind="real",
            source_hashes={},
            leaf_pem="leaf.pem",
            series_end_utc="2026-11-14T00:00:00Z",
            rationale="offline contract test",
            aa_shift_algorithm="paired side2-side1; linear p95 absolute shifts",
        )
        actual_read = read
        for state, error in (
            (True, "final thresholds required"),
            (False, "canonical config/protocol bindings"),
        ):
            # Compute fixture read.
            def fixture_read(path):
                if path == config_path("thresholds"):
                    return dict(actual_read(path), preliminary=state)
                if path == Path("schedule"):
                    return dict(series_id="offline", runs=[])
                return actual_read(path)

            # Supply the inline callback for this operation.
            with (
                patch("admission.admission.read", side_effect=fixture_read),
                patch(
                    "admission.admission.checked", side_effect=lambda r: Path(r["path"])
                ),
                patch("admission.admission.verify"),
                patch("admission.admission.sources", return_value={}),
                patch("admission.admission.release", return_value="a" * 40),
                patch("admission.admission.separate_frozen_schedule"),
                patch("admission.admission.leaf_covers", return_value="a" * 64),
                patch("admission.admission.digest", return_value="a" * 64),
                patch("admission.admission.ref", return_value={}),
            ):
                with self.assertRaisesRegex(ValueError, error):
                    validate_freeze(value)


if __name__ == "__main__":
    unittest.main()
