import runpy
import unittest
from unittest.mock import patch
from pathlib import Path

import sonos_playback as playback

health = runpy.run_path(str(Path(__file__).with_name("sonos-health.py")))


class MonitorTests(unittest.TestCase):
    def test_context_omits_metadata(self):
        data = playback.context({"coordinator": {"roomName": "Living", "state": {
            "playbackState": "PLAYING", "currentTrack": {"uri": "x-sonos-spotify:private"}}}})
        self.assertEqual(data["source_scheme"], "x-sonos-spotify")
        self.assertNotIn("private", repr(data))

    def test_only_idle_solo_bridge_excluded(self):
        mac = playback.BRIDGE
        state = dict(kernel={}, networks=[], wlans=[], devices=[],
                     sta=[dict(mac=mac, tx_packets=50, tx_retries=50)])
        for mode, size, excluded in [("STOPPED", 1, True), ("PAUSED_PLAYBACK", 1, True),
                                     ("PLAYING", 1, False), ("STOPPED", 2, False), (None, 1, False)]:
            zone = {mac: dict(group_size=size, playback=mode)}
            result = health["evaluate"](state, zone, False, prev_counters={mac: dict(tx_packets=0)})
            self.assertEqual(result["speakers"][0]["retry_pct_interval"], 50)
            self.assertEqual(result["max_retry_pct"], None if excluded else 50)

    def test_phy_after_missing_probe(self):
        mac = playback.BRIDGE
        state = dict(kernel={}, networks=[], wlans=[], devices=[], sta=[dict(mac=mac, ip="test")])
        evaluate = health["evaluate"]
        with patch.dict(evaluate.__globals__, probe_speaker=lambda ip: dict(phy_errors=9000000)):
            for last, window in [(False, True), (True, False), (True, True)]:
                result = evaluate(state, {}, True, window, {mac: dict(phy_read=last)})
                self.assertEqual(any("PHY" in v for v in result["violations"]), last and window)

    def test_stall_and_discontinuities(self):
        row = dict(playback="PLAYING", track="1", seconds=8, duration="0:03:18",
                   source_scheme="x-sonos-spotify", rooms=["Living", "Dining"])
        prior = None
        for now in [0, 5, 10, 15]:
            sample = row.copy()
            prior = playback.progress(sample, prior, now)
            self.assertEqual("possible_stall_seconds" in sample, now == 15)
        for change in [dict(seconds=9), dict(track="2"), dict(rooms=["Living"]),
                       dict(duration="NOT_IMPLEMENTED"), dict(playback="PAUSED_PLAYBACK")]:
            sample = dict(row, **change)
            playback.progress(sample, prior, 20)
            self.assertNotIn("possible_stall_seconds", sample)
        playback.progress(row, prior, 32)
        self.assertNotIn("possible_stall_seconds", row)


if __name__ == "__main__":
    unittest.main()
