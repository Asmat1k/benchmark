import copy
import unittest
from unittest.mock import patch

import numpy as np

from admission.acceptance import calibration
from calibration.calibration_observed import process_diagnostics, sender_check
from calibration.sender_quality import evaluate
from admission import test_acceptance
from runtime_config import config


class ObservedCalibrationTests(unittest.TestCase):
    # Create the test fixture.
    def fixture(self):
        data = test_acceptance.AcceptanceTests().calibration_fixture()
        data["kind"] = "real"
        return data

    # Distinguish random variation from ordered drift and missing windows.
    def test_ordered_diagnostics(self):
        values = np.random.Generator(np.random.PCG64(123)).normal(size=10000)
        self.assertFalse(process_diagnostics(values)["suspect"])
        self.assertTrue(
            process_diagnostics(np.arange(10000, dtype=float) / 1000)["suspect"]
        )
        self.assertTrue(
            process_diagnostics(np.r_[np.full(500, np.nan), np.ones(9500)])["suspect"]
        )

    # Apply the configured timer and CPU limits without changing measured data.
    def test_custom_resource_limits(self):
        from admission.acceptance import generator_gate, timer_gate

        timer = dict(count=100000, monotonic=True, step_ms=0.1, p99_overhead_ms=0.1)
        runs = test_acceptance.AcceptanceTests().generator_fixture()
        self.assertTrue(timer_gate(timer))
        self.assertEqual(generator_gate(runs)["status"], "passed")
        with patch.dict(
            config("thresholds"), max_timer_step_ms=0.05, max_cpu_pct_exclusive=10
        ):
            self.assertFalse(timer_gate(timer))
            self.assertEqual(generator_gate(runs)["status"], "failed")

    # Verify a short probe with custom rate, phase count, deadlines and loss target.
    def test_custom_probe(self):
        from calibration.calibration_observed import loss_fidelity, observed_intervals

        settings = config("plan")["calibration"]
        with (
            patch.dict(
                settings,
                probe_slots=24,
                shadow_phases=2,
                shadow_window_slots=8,
                shadow_max_marked=1,
                window_slots=6,
                deadline_ms=10,
                loss_tolerance_pp=0.25,
            ),
            patch.dict(config("thresholds"), reserve_hz=50),
        ):
            probe = dict(
                sent_records=[
                    dict(id=i, t_plan_ms=i * 20, t_send_ms=i * 20) for i in range(24)
                ],
                reply_records=[
                    dict(id=i, rtt_ms=11 if i == 2 else 1) for i in range(24)
                ],
            )
            result = sender_check(probe, False)
            self.assertEqual(result["status"], "passed")
            self.assertEqual(len(result["shadow_phases"]), 2)
            counts = result["shadow_phases"][0]["counts"]["known_timing_bad"]
            self.assertEqual(counts, [1, 1, 0, 0, 0])
            _, _, observed = observed_intervals(
                {"before": probe}, dict(observed_period_reviewed=True)
            )
            self.assertEqual(len(observed["window_medians"]["before"]), 4)
            self.assertTrue(loss_fidelity(9, 400, 0.02))
            self.assertFalse(loss_fidelity(10, 400, 0.02))

    # Check contract all windows and no mutation.
    def test_contract_all_windows_and_no_mutation(self):
        self.assertNotIn("method", config("plan")["calibration"])
        data = self.fixture()
        before = copy.deepcopy(data)
        result = calibration(data)
        self.assertEqual(result["status"], "passed")
        self.assertEqual(data["echo"], before["echo"])
        self.assertEqual(data["egress"], before["egress"])
        self.assertEqual(len(result["sender_quality"]), 14)
        for row in result["sender_quality"].values():
            self.assertEqual(
                sum(len(p["counts"]["sender_overdue"]) for p in row["shadow_phases"]),
                4005,
            )
        self.assertTrue(
            all(
                len(w) == 20
                for w in result["observed_profile"]["window_medians"].values()
            )
        )
        self.assertTrue(
            all("confidence" not in row and "CI99" not in row for row in result["loss"])
        )

    # Check small drift is described and three ms regime fails.
    def test_small_drift_is_described_and_three_ms_regime_fails(self):
        data = self.fixture()
        probe = data["echo"]["r80p1"]
        for r in probe["reply_records"]:
            r["rtt_ms"] += 0.134 if r["id"] >= 5000 else 0
        probe["rtt_ms"] = [r["rtt_ms"] for r in probe["reply_records"]]
        result = calibration(data)
        self.assertEqual(result["status"], "passed")
        self.assertTrue(result["dependence"]["r80p1"]["suspect"])
        for r in probe["reply_records"]:
            r["rtt_ms"] += 3 if 500 <= r["id"] < 1000 else 0
        probe["rtt_ms"] = [r["rtt_ms"] for r in probe["reply_records"]]
        self.assertEqual(calibration(data)["status"], "failed")

    # Compute pause.
    def pause(self, duration):
        probe = self.fixture()["echo"]["before"]
        last = -10
        for r in probe["sent_records"]:
            r["t_send_ms"] = max(
                r["t_plan_ms"] + (duration if r["id"] == 5000 else 0), last + 2.5
            )
            last = r["t_send_ms"]
        return probe

    # Check single lag kept and 500ms catchup fails.
    def test_single_lag_kept_and_500ms_catchup_fails(self):
        probe = self.pause(70)
        self.assertEqual(evaluate(probe["sent_records"], 10000)["status"], "failed")
        result = sender_check(probe, False)
        self.assertEqual(result["status"], "passed")
        self.assertEqual(result["metrics"]["lag_ms"]["max"], 70)
        probe = self.pause(500)
        result = sender_check(probe, False)
        self.assertEqual(result["status"], "failed")
        self.assertEqual(
            [max(p["counts"]["known_timing_bad"]) for p in result["shadow_phases"]],
            [13, 12, 12, 12, 12],
        )
        self.assertTrue(result["shadow_phases"][0]["violations"])
        self.assertEqual(sender_check(self.pause(499), False)["status"], "passed")

    # Check deadline unknown and tail preserved.
    def test_deadline_unknown_and_tail_preserved(self):
        probe = self.fixture()["echo"]["before"]
        probe["reply_records"][0]["rtt_ms"] = 100
        self.assertEqual(
            max(
                sender_check(probe, False)["shadow_phases"][0]["counts"][
                    "known_timing_bad"
                ]
            ),
            0,
        )
        probe["reply_records"][0]["rtt_ms"] = 101
        result = sender_check(probe, False)
        self.assertEqual(result["tail"]["tail_records"], [dict(id=0, rtt_ms=101)])
        probe["reply_records"].pop(0)
        self.assertEqual(sender_check(probe, False)["status"], "failed")
        lossy = sender_check(probe, True)
        self.assertEqual(lossy["status"], "passed")
        self.assertFalse(lossy["joint_deadline_complete"])
        self.assertEqual(lossy["tail"]["missing_ids"], [0])
        self.assertEqual(max(lossy["shadow_phases"][0]["counts"]["unknown_reply"]), 1)

    # Check loss boundaries and empty window json.
    def test_loss_boundaries_and_empty_window_json(self):
        import json
        from calibration.calibration_observed import loss_fidelity

        for count in (9900, 10000):
            for drops in (0, 49, 50, 149, 150, 151):
                self.assertEqual(
                    loss_fidelity(drops, count, 0.01), 0.005 <= drops / count <= 0.015
                )
        self.assertTrue(loss_fidelity(0, 10000, 0))
        self.assertFalse(loss_fidelity(1, 10000, 0))
        data = self.fixture()
        probe = data["echo"]["r20p1"]
        probe["reply_records"] = [r for r in probe["reply_records"] if r["id"] >= 500]
        probe["rtt_ms"] = [r["rtt_ms"] for r in probe["reply_records"]]
        result = calibration(data)
        self.assertEqual(result["status"], "failed")
        self.assertEqual(result["intervals"]["r20p1"], [None, None])
        json.dumps(result, allow_nan=False)

    # Check late burst spacing and repeated deadlines.
    def test_late_burst_spacing_and_repeated_deadlines(self):
        probe = self.fixture()["echo"]["before"]
        for r in probe["sent_records"][:101]:
            r["t_send_ms"] += 10
        self.assertEqual(sender_check(probe, False)["status"], "failed")
        probe = self.fixture()["echo"]["before"]
        probe["sent_records"][0]["t_send_ms"] = 8
        self.assertEqual(sender_check(probe, False)["status"], "failed")
        probe = self.fixture()["echo"]["before"]
        for r in probe["reply_records"][:65]:
            r["rtt_ms"] = 101
        result = sender_check(probe, False)
        self.assertEqual(result["status"], "failed")
        self.assertTrue(any(p["violations"] for p in result["shadow_phases"]))
        probe = self.fixture()["echo"]["before"]
        for i in range(5):
            probe["sent_records"][i]["t_send_ms"] = 40 + i
        self.assertEqual(sender_check(probe, False)["status"], "failed")

    # Reject a silent probe before computing RTT percentiles.
    def test_no_replies(self):
        data = self.fixture()
        data["echo"]["before"].update(reply_records=[], rtt_ms=[])
        with self.assertRaisesRegex(ValueError, "no probe replies"):
            calibration(data)

    # Check integrity and explicit review.
    def test_integrity_and_explicit_review(self):
        data = self.fixture()
        with self.assertRaises(ValueError):
            calibration(dict(data, method="unknown"))
        del data["trace_review"]["observed_period_reviewed"]
        with self.assertRaisesRegex(ValueError, "explicit observed"):
            calibration(data)
        data = self.fixture()
        data["egress"][0]["entered_ids"].pop()
        with self.assertRaises(ValueError):
            calibration(data)
        data = self.fixture()
        data["echo"]["before"]["sent_records"][1]["id"] = 0
        with self.assertRaises(ValueError):
            calibration(data)


if __name__ == "__main__":
    unittest.main()
