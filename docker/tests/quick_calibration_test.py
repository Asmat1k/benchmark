import json
import tempfile
import unittest
from pathlib import Path

from quick_calibration import SAMPLE_SIZE, report


# Write an artificial sample with known round-trip delay and loss.
def sample(directory, profile, rtt, missing):
    data = dict(
        collection_id=profile,
        sent=SAMPLE_SIZE,
        reply_records=[dict(id=i, rtt_ms=rtt) for i in range(SAMPLE_SIZE - missing)],
    )
    (directory / (profile + ".json")).write_text(json.dumps(data))


class QuickCalibrationTest(unittest.TestCase):
    # Reproduce all four profiles with a nonzero reference delay.
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.directory = Path(work.name)
        sample(self.directory, "baseline", 4, 0)
        for delay in (20, 80):
            for loss in (0, 1):
                sample(self.directory, f"r{delay}p{loss}", delay + 4, 20 * loss)

    # Deduct baseline overhead and combine loss across the two directions.
    def test_reference(self):
        result = report(self.directory)
        self.assertTrue(result["passed"])
        self.assertEqual(len(result["profiles"]), 4)
        self.assertEqual(result["profiles"][-1]["expected_loss_pct"], 1.99)

    # Reject an unshaped route and unexpected loss on a clean profile.
    def test_wrong_profile(self):
        sample(self.directory, "r20p0", 24, 1)
        sample(self.directory, "r80p0", 4, 0)
        sample(self.directory, "r20p1", 24, 0)
        sample(self.directory, "r80p1", 84, SAMPLE_SIZE)
        result = report(self.directory)
        self.assertFalse(result["passed"])
        self.assertFalse(any(row["passed"] for row in result["profiles"]))

    # Do not silently normalize against an incomplete reference.
    def test_missing_reference(self):
        sample(self.directory, "baseline", 4, 1)
        with self.assertRaisesRegex(ValueError, "baseline"):
            report(self.directory)
