"""Unit tests for Demiurg Bridge SerialDemuxer and TelemetryStats."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from demux import MARK_BEGIN, MARK_CLOSE, PCAP_MAGIC_LE, SerialDemuxer, TelemetryStats


class TestSerialDemuxer(unittest.TestCase):
    def test_mixed_text_and_split_binary_frames(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            lines: list[str] = []
            events: list[tuple[str, dict]] = []
            demux = SerialDemuxer(
                captures_dir=Path(tmp),
                on_line=lines.append,
                on_capture_event=lambda k, m: events.append((k, m)),
            )

            pcap_hdr = PCAP_MAGIC_LE + bytes(range(20))
            pkt1 = b"\x01\x02\x03\x04PAYLOAD_ONE"
            pkt2 = b"\xaa\xbb\xcc[BUF/FAKE]PAYLOAD_TWO\x00\xff"

            stream = (
                b"Boot OK\r\n"
                b"[BUF/FILE]raw.pcap\r\n"
                + MARK_BEGIN
                + pcap_hdr
                + MARK_CLOSE
                + b"RSSI: -48 Ch: 36 ESSID: Test5G\n"
                + MARK_BEGIN
                + pkt1
                + MARK_CLOSE
                + MARK_BEGIN
                + pkt2
                + MARK_CLOSE
                + b"[BUF/EOF]\r\n"
                + b"Scan stopped\n"
            )

            # Feed 1 byte at a time to stress every possible split boundary.
            for i in range(len(stream)):
                demux.feed(stream[i : i + 1])
            demux.flush()

            self.assertEqual(lines, ["Boot OK", "RSSI: -48 Ch: 36 ESSID: Test5G", "Scan stopped"])
            files = list(Path(tmp).glob("*.pcap"))
            self.assertEqual(len(files), 1)
            self.assertEqual(files[0].read_bytes(), pcap_hdr + pkt1 + pkt2)
            self.assertIsNone(demux.active_session)
            self.assertTrue(any(k == "capture_opened" for k, _ in events))
            self.assertTrue(any(k == "capture_closed" for k, _ in events))

    def test_auto_detect_pcap_without_file_marker(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            demux = SerialDemuxer(captures_dir=Path(tmp))
            payload = PCAP_MAGIC_LE + b"\x02\x00\x04\x00" + b"\x00" * 16
            demux.feed(MARK_BEGIN + payload + MARK_CLOSE)
            demux.close_capture()

            files = list(Path(tmp).glob("*.pcap"))
            self.assertEqual(len(files), 1)
            self.assertEqual(files[0].read_bytes(), payload)

    def test_telemetry_parsing(self) -> None:
        stats = TelemetryStats()
        stats.update_from_line("-74 Ch: 1 ee:43:f6:d2:65:c0 ESSID: Keenetic-2014")
        stats.update_from_line("RSSI: -52 Ch: 6 ESSID: HomeWiFi")
        stats.update_from_line("EAPOL handshake captured!")
        stats.update_from_line("GPS Lat: 55.75 Lon: 37.61 Sats: 7")
        self.assertEqual(stats.aps, 2)
        self.assertEqual(stats.eapol, 1)
        self.assertEqual(stats.gps_fix, "OK")


if __name__ == "__main__":
    unittest.main()
