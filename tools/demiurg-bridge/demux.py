"""Real-time Serial stream demultiplexer for DEMIURG_MARAUDER.

Separates ESP32Marauder text console output from binary capture frames:
  - [BUF/FILE]<name>.<ext>\n  -> opens a new timestamped capture file on disk
  - [BUF/BEGIN]<raw>[BUF/CLOSE] -> writes raw binary chunk directly to disk
  - [BUF/EOF]\n               -> flushes and closes the active capture file
"""

from __future__ import annotations

import datetime as _dt
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Optional

MARK_BEGIN = b"[BUF/BEGIN]"
MARK_CLOSE = b"[BUF/CLOSE]"
MARK_FILE = b"[BUF/FILE]"
MARK_EOF = b"[BUF/EOF]"
PCAP_MAGIC_LE = b"\xd4\xc3\xb2\xa1"

_SAFE_NAME_RE = re.compile(r"[^A-Za-z0-9._-]+")


def sanitize_filename(raw: str) -> str:
    cleaned = _SAFE_NAME_RE.sub("_", raw.strip()).strip("._")
    return cleaned or "capture.bin"


@dataclass
class CaptureSession:
    name: str
    path: Path
    started_at: str
    bytes_written: int = 0
    chunks: int = 0
    active: bool = True

    def to_dict(self) -> dict:
        return {
            "name": self.name,
            "filename": self.path.name,
            "path": str(self.path),
            "started_at": self.started_at,
            "bytes": self.bytes_written,
            "chunks": self.chunks,
            "active": self.active,
        }


class SerialDemuxer:
    """Incremental byte-stream demultiplexer resilient to arbitrary chunk splits."""

    def __init__(
        self,
        captures_dir: Path,
        on_line: Optional[Callable[[str], None]] = None,
        on_capture_event: Optional[Callable[[str, dict], None]] = None,
        on_protocol_line: Optional[Callable[[str], None]] = None,
    ) -> None:
        self.captures_dir = Path(captures_dir)
        self.captures_dir.mkdir(parents=True, exist_ok=True)
        self.on_line = on_line
        self.on_capture_event = on_capture_event
        self.on_protocol_line = on_protocol_line

        self._in_binary = False
        self._buf = bytearray()
        self._text_line_buf = bytearray()
        self._file = None
        self.active_session: Optional[CaptureSession] = None
        self.total_bytes_captured = 0
        self._seq = 0

    def feed(self, data: bytes) -> None:
        if not data:
            return
        self._buf.extend(data)
        self._process()

    def flush(self) -> None:
        """Flush any remaining buffered text (e.g. on disconnect)."""
        if not self._in_binary and self._buf:
            self._append_text(bytes(self._buf))
            self._buf.clear()
        if self._text_line_buf:
            self._emit_text_line(bytes(self._text_line_buf))
            self._text_line_buf.clear()

    def close_capture(self) -> None:
        if self._file is not None:
            try:
                self._file.flush()
                self._file.close()
            finally:
                self._file = None
        if self.active_session is not None:
            self.active_session.active = False
            meta = self.active_session.to_dict()
            self.active_session = None
            if self.on_capture_event:
                self.on_capture_event("capture_closed", meta)

    def _open_capture(self, requested_name: str) -> None:
        self.close_capture()
        safe = sanitize_filename(requested_name)
        now = _dt.datetime.now()
        self._seq += 1
        stamp = now.strftime("%Y%m%d_%H%M%S")
        candidate = self.captures_dir / f"{stamp}_{safe}"
        if candidate.exists():
            candidate = self.captures_dir / f"{stamp}_{self._seq:02d}_{safe}"
        self._file = open(candidate, "wb")
        self.active_session = CaptureSession(
            name=safe,
            path=candidate,
            started_at=now.isoformat(timespec="seconds"),
        )
        if self.on_capture_event:
            self.on_capture_event("capture_opened", self.active_session.to_dict())

    def _ensure_capture_open(self, first_bytes: bytes) -> None:
        if self._file is not None:
            return
        ext = "pcap" if first_bytes.startswith(PCAP_MAGIC_LE) else "log"
        self._open_capture(f"stream.{ext}")

    def _write_binary(self, payload: bytes, *, chunk_done: bool = False) -> None:
        if payload:
            self._ensure_capture_open(payload)
            assert self._file is not None
            assert self.active_session is not None
            self._file.write(payload)
            self._file.flush()
            n = len(payload)
            self.active_session.bytes_written += n
            self.total_bytes_captured += n
        if chunk_done and self.active_session is not None:
            self.active_session.chunks += 1
            if self.on_capture_event:
                self.on_capture_event("capture_progress", self.active_session.to_dict())

    def _append_text(self, raw: bytes) -> None:
        self._text_line_buf.extend(raw)
        while True:
            nl = self._text_line_buf.find(b"\n")
            if nl == -1:
                break
            line_bytes = bytes(self._text_line_buf[:nl])
            del self._text_line_buf[: nl + 1]
            self._emit_text_line(line_bytes)

    def _emit_text_line(self, line_bytes: bytes) -> None:
        text = line_bytes.rstrip(b"\r").decode("utf-8", errors="replace")
        if text == "":
            return
        if text.startswith("[BUF/FILE]"):
            fname = text[len("[BUF/FILE]") :].strip()
            if fname:
                self._open_capture(fname)
            return
        if text.strip() == "[BUF/EOF]":
            self.close_capture()
            return
        if text.startswith("@MARAUDER:"):
            if self.on_protocol_line:
                self.on_protocol_line(text)
            return
        if self.on_line:
            self.on_line(text)

    def _process(self) -> None:
        while True:
            if self._in_binary:
                idx = self._buf.find(MARK_CLOSE)
                if idx != -1:
                    chunk = bytes(self._buf[:idx])
                    del self._buf[: idx + len(MARK_CLOSE)]
                    self._write_binary(chunk, chunk_done=True)
                    self._in_binary = False
                    continue
                # Stream everything except a tail that could hold a partial MARK_CLOSE
                keep = len(MARK_CLOSE) - 1
                if len(self._buf) > keep:
                    chunk = bytes(self._buf[:-keep])
                    del self._buf[:-keep]
                    self._write_binary(chunk, chunk_done=False)
                break
            else:
                idx = self._buf.find(MARK_BEGIN)
                if idx != -1:
                    if idx > 0:
                        self._append_text(bytes(self._buf[:idx]))
                    del self._buf[: idx + len(MARK_BEGIN)]
                    self._in_binary = True
                    continue
                max_keep = min(len(self._buf), len(MARK_BEGIN) - 1)
                keep = 0
                for k in range(max_keep, 0, -1):
                    if MARK_BEGIN.startswith(self._buf[-k:]):
                        keep = k
                        break
                emit_len = len(self._buf) - keep
                if emit_len > 0:
                    text_part = bytes(self._buf[:emit_len])
                    del self._buf[:emit_len]
                    self._append_text(text_part)
                break


@dataclass
class TelemetryStats:
    lines: int = 0
    aps: int = 0
    ble: int = 0
    eapol: int = 0
    gps_fix: str = "—"
    last_gps: str = ""
    recent_events: list[str] = field(default_factory=list)

    def update_from_line(self, line: str) -> bool:
        self.lines += 1
        lower = line.lower()
        changed = False

        if "eapol" in lower or "pmkid" in lower or "handshake" in lower:
            self.eapol += 1
            self._push_event(f"[SEC] {line}")
            changed = True
        elif ("ch:" in lower and "essid:" in lower) or (
            "rssi:" in lower and ("ch:" in lower or "bssid" in lower or "essid" in lower)
        ):
            self.aps += 1
            self._push_event(f"[AP] {line}")
            changed = True
        elif "ble" in lower and ("rssi" in lower or "mac" in lower or "addr" in lower):
            self.ble += 1
            self._push_event(f"[BLE] {line}")
            changed = True
        elif "lat:" in lower or "lon:" in lower or "sats:" in lower or "gps" in lower:
            self.last_gps = line
            if "fix: yes" in lower or "lat:" in lower:
                self.gps_fix = "OK"
            self._push_event(f"[GPS] {line}")
            changed = True

        return changed

    def _push_event(self, text: str) -> None:
        self.recent_events.append(text)
        if len(self.recent_events) > 80:
            del self.recent_events[:-80]

    def to_dict(self) -> dict:
        return {
            "lines": self.lines,
            "aps": self.aps,
            "ble": self.ble,
            "eapol": self.eapol,
            "gps_fix": self.gps_fix,
            "last_gps": self.last_gps,
            "recent_events": self.recent_events[-25:],
        }
