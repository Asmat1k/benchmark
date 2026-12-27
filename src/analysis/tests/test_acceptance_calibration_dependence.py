import unittest

from admission.acceptance import calibration
from admission import test_acceptance


class CalibrationDependenceTest(unittest.TestCase):
    # Keep ordered RTT dependence descriptive when observed windows pass.
    def test_dependence_is_descriptive(self):
        data = test_acceptance.AcceptanceTests().calibration_fixture()
        for probe in data["echo"].values():
            for index, reply in enumerate(probe["reply_records"]):
                reply["rtt_ms"] += index / 100000
            probe["rtt_ms"] = [r["rtt_ms"] for r in probe["reply_records"]]
        original = list(data["echo"]["before"]["rtt_ms"])
        result = calibration(data)
        self.assertEqual(result["status"], "passed")
        self.assertTrue(all(d["suspect"] for d in result["dependence"].values()))
        self.assertEqual(data["echo"]["before"]["rtt_ms"], original)


if __name__ == "__main__":
    unittest.main()
