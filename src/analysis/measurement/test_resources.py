import unittest

from measurement.resources import monitoring_summary


class MonitoringTests(unittest.TestCase):
    # Check peak CPU against quota and weighted throttling against exclusive limits.
    def test_limit_boundaries(self):
        records = [
            dict(
                role="browser", interval_usec=100, cpu_usage_usec=80, throttled_usec=8
            ),
            dict(role="browser", interval_usec=300, cpu_usage_usec=0, throttled_usec=0),
            dict(role="server", interval_usec=100, cpu_usage_usec=5, throttled_usec=0),
        ]
        thresholds = dict(max_cpu_pct_exclusive=40, max_throttling_pct_exclusive=2)
        context = dict(
            config=dict(thresholds=thresholds),
            services=[
                dict(role="browser", cpu=2000000000),
                dict(role="server", cpu=0),
            ],
        )
        result = monitoring_summary(records, context)["roles"]
        self.assertEqual(result["browser"]["peak_cpu_pct_limit"], 40)
        self.assertEqual(result["browser"]["throttling_pct"], 2)
        self.assertFalse(result["browser"]["cpu_within_limit"])
        self.assertFalse(result["browser"]["throttling_within_limit"])
        self.assertIsNone(result["server"]["cpu_within_limit"])
        thresholds.update(max_cpu_pct_exclusive=41, max_throttling_pct_exclusive=3)
        updated = monitoring_summary(records, context)["roles"]
        self.assertTrue(updated["browser"]["cpu_within_limit"])
        self.assertTrue(updated["browser"]["throttling_within_limit"])
