"""Demiurg Bridge: USB-Serial PCAP/log recorder + localhost Web UI for DEMIURG_MARAUDER."""

from __future__ import annotations

import argparse
import asyncio
import base64
import datetime as _dt
import http.server
import json
import mimetypes
import queue
import re
import socketserver
import threading
import time
import urllib.parse
import webbrowser
import zlib
from pathlib import Path
from typing import Any, Optional

import serial
import serial.tools.list_ports
import websockets

from demux import SerialDemuxer, TelemetryStats, sanitize_filename

BASE_DIR = Path(__file__).resolve().parent
WEB_DIR = BASE_DIR / "web"
DEFAULT_CAPTURES_DIR = BASE_DIR / "captures"


class BridgeState:
    def __init__(self, port: str, baud: int, captures_dir: Path, ws_port: int) -> None:
        self.requested_port = port
        self.port = port
        self.baud = baud
        self.captures_dir = captures_dir
        self.captures_dir.mkdir(parents=True, exist_ok=True)
        self.ws_port = ws_port

        self.connected = False
        self.serial_error = ""
        self.console_history: list[dict[str, str]] = []
        self.telemetry = TelemetryStats()
        self.active_capture: Optional[dict[str, Any]] = None
        self.total_bytes_captured = 0

        self.event_queue: queue.Queue[dict[str, Any]] = queue.Queue(maxsize=2000)
        self.tx_queue: queue.Queue[str] = queue.Queue(maxsize=200)
        self.ws_clients: set[Any] = set()
        self.stop_event = threading.Event()
        self.reconnect_event = threading.Event()
        self.fs_client = DeviceFsClient(self)

    def push_event(self, payload: dict[str, Any]) -> None:
        try:
            self.event_queue.put_nowait(payload)
        except queue.Full:
            try:
                self.event_queue.get_nowait()
                self.event_queue.put_nowait(payload)
            except queue.Empty:
                pass

    def list_captures(self) -> list[dict[str, Any]]:
        items = []
        active_name = self.active_capture["filename"] if self.active_capture else None
        for p in sorted(self.captures_dir.iterdir(), key=lambda x: x.stat().st_mtime, reverse=True):
            if not p.is_file():
                continue
            st = p.stat()
            items.append(
                {
                    "filename": p.name,
                    "bytes": st.st_size,
                    "modified": _dt.datetime.fromtimestamp(st.st_mtime).isoformat(timespec="seconds"),
                    "active": p.name == active_name,
                }
            )
        return items

    def status_snapshot(self) -> dict[str, Any]:
        ports = [
            {"device": p.device, "description": p.description}
            for p in serial.tools.list_ports.comports()
        ]
        return {
            "type": "status",
            "requested_port": self.requested_port,
            "port": self.port,
            "baud": self.baud,
            "ws_port": self.ws_port,
            "connected": self.connected,
            "serial_error": self.serial_error,
            "ports": ports,
            "active_capture": self.active_capture,
            "total_bytes_captured": self.total_bytes_captured,
            "telemetry": self.telemetry.to_dict(),
            "captures": self.list_captures(),
        }


class DeviceFsClient:
    """Thread-safe RPC client for Demiurg LittleFS (@MARAUDER: fs & sdstream)."""

    def __init__(self, state: BridgeState) -> None:
        self.state = state
        self._rpc_lock = threading.Lock()
        self._inner_lock = threading.Lock()
        self._event = threading.Event()
        self._mode: Optional[str] = None  # "fs" or "sdstream"
        self._expected_action: str = ""
        self._result: Optional[dict[str, Any]] = None
        self._stream_buf = bytearray()
        self._stream_expected = 0
        self._stream_path = ""
        self._last_progress_ts = 0.0
        self._report_cache: dict[str, dict[str, Any]] = {}

    def handle_protocol_line(self, line: str) -> None:
        if not line.startswith("@MARAUDER:"):
            return
        payload = line[len("@MARAUDER:") :]
        with self._inner_lock:
            mode = self._mode
            if mode is None:
                return
            if mode == "sdstream" and payload.startswith("DATA:"):
                b64 = payload[len("DATA:") :].strip()
                try:
                    chunk = base64.b64decode(b64)
                    self._stream_buf.extend(chunk)
                except Exception:
                    self._result = {"status": "error", "code": "BASE64_DECODE_FAILED"}
                    self._mode = None
                    self._event.set()
                    return
                now = time.monotonic()
                if now - self._last_progress_ts >= 0.15:
                    self._last_progress_ts = now
                    self.state.push_event(
                        {
                            "type": "fs_progress",
                            "op": "pull",
                            "path": self._stream_path,
                            "done": len(self._stream_buf),
                            "total": self._stream_expected,
                        }
                    )
                return

            try:
                obj = json.loads(payload)
            except json.JSONDecodeError:
                return

            if mode == "sdstream" and obj.get("command") == "sdstream":
                st = obj.get("status")
                if st == "begin":
                    self._stream_expected = int(obj.get("bytes", 0))
                    self.state.push_event(
                        {
                            "type": "fs_progress",
                            "op": "pull",
                            "path": self._stream_path,
                            "done": 0,
                            "total": self._stream_expected,
                        }
                    )
                elif st in ("success", "error"):
                    self._result = obj
                    self._mode = None
                    self._event.set()
            elif mode == "fs" and obj.get("command") == "fs":
                if not self._expected_action or obj.get("action") == self._expected_action:
                    self._result = obj
                    self._mode = None
                    self._event.set()
            elif mode == "time" and obj.get("command") == "time":
                if not self._expected_action or obj.get("action") == self._expected_action:
                    self._result = obj
                    self._mode = None
                    self._event.set()

    def _call_fs(self, cmd: str, action: str, timeout: float = 6.0) -> dict[str, Any]:
        if not self.state.connected:
            return {"ok": False, "code": "DISCONNECTED"}
        with self._inner_lock:
            self._event.clear()
            self._mode = "fs"
            self._expected_action = action
            self._result = None
        self.state.tx_queue.put(cmd)
        if not self._event.wait(timeout=timeout):
            with self._inner_lock:
                self._mode = None
            return {"ok": False, "code": "TIMEOUT"}
        with self._inner_lock:
            return dict(self._result or {"ok": False, "code": "EMPTY_REPLY"})

    def info(self) -> dict[str, Any]:
        with self._rpc_lock:
            res = self._call_fs("fs info", "info", timeout=5.0)
            if "mounted" in res:
                res["ok"] = bool(res.get("mounted"))
            return res

    def list_dir(self, dir_path: str = "/") -> dict[str, Any]:
        norm = "/" + dir_path.strip("/") if dir_path.strip("/") else "/"
        with self._rpc_lock:
            res = self._call_fs(f"fs list {norm}", "list", timeout=8.0)
            if res.get("ok") and isinstance(res.get("entries"), list):
                res["entries"].sort(key=lambda e: (not bool(e.get("dir")), str(e.get("name", "")).lower()))
            return res

    def delete_path(self, path: str) -> dict[str, Any]:
        norm = "/" + path.lstrip("/")
        if norm == "/" or ".." in norm:
            return {"ok": False, "code": "INVALID_PATH"}
        with self._rpc_lock:
            return self._call_fs(f"fs rm {norm}", "rm", timeout=10.0)

    def format_storage(self) -> dict[str, Any]:
        with self._rpc_lock:
            return self._call_fs("fs format", "format", timeout=30.0)

    def set_stream(self, enabled: bool) -> dict[str, Any]:
        with self._rpc_lock:
            return self._call_fs(f"fs stream {'on' if enabled else 'off'}", "stream", timeout=5.0)

    def _call_time(self, cmd: str, action: str, timeout: float = 4.0) -> dict[str, Any]:
        if not self.state.connected:
            return {"ok": False, "code": "DISCONNECTED"}
        with self._inner_lock:
            self._event.clear()
            self._mode = "time"
            self._expected_action = action
            self._result = None
        self.state.tx_queue.put(cmd)
        if not self._event.wait(timeout=timeout):
            with self._inner_lock:
                self._mode = None
            return {"ok": False, "code": "TIMEOUT"}
        with self._inner_lock:
            return dict(self._result or {"ok": False, "code": "EMPTY_REPLY"})

    def get_time(self) -> dict[str, Any]:
        with self._rpc_lock:
            return self._call_time("time get", "get")

    def sync_time(self) -> dict[str, Any]:
        now_local = _dt.datetime.now().astimezone()
        utc_offset = now_local.utcoffset()
        tz_min = int(utc_offset.total_seconds() // 60) if utc_offset is not None else 0
        epoch = int(time.time())
        with self._rpc_lock:
            return self._call_time(f"time set {epoch} {tz_min}", "set")

    def _read_bytes_unlocked(self, device_path: str, timeout: float = 30.0) -> tuple[bool, bytes, str]:
        if not self.state.connected:
            return False, b"", "DISCONNECTED"
        norm = "/" + device_path.lstrip("/")
        with self._inner_lock:
            self._event.clear()
            self._mode = "sdstream"
            self._expected_action = ""
            self._result = None
            self._stream_buf = bytearray()
            self._stream_expected = 0
            self._stream_path = norm
            self._last_progress_ts = 0.0
        self.state.tx_queue.put(f"sdstream {norm}")
        if not self._event.wait(timeout=timeout):
            with self._inner_lock:
                self._mode = None
            return False, b"", "TIMEOUT"
        with self._inner_lock:
            res = dict(self._result or {})
            data = bytes(self._stream_buf)
            self._stream_buf.clear()
        if res.get("status") != "success":
            return False, b"", str(res.get("code", "STREAM_FAILED"))
        return True, data, ""

    @staticmethod
    def _classify_kind(kind: str) -> str:
        k = kind.lower()
        if "subghz" in k:
            return "subghz"
        if "recon" in k:
            return "recon"
        if k.startswith("ble_") or "airtag" in k or "flipper" in k:
            return "ble"
        if "gps" in k or "wardrive" in k:
            return "gps"
        return "wifi"

    @staticmethod
    def _day_label(date_str: str) -> str:
        if date_str == "unsynced":
            return "Офлайн (без синхр. времени)"
        today = _dt.date.today()
        if date_str == today.isoformat():
            return f"Сегодня · {date_str}"
        if date_str == (today - _dt.timedelta(days=1)).isoformat():
            return f"Вчера · {date_str}"
        return date_str

    def list_sessions(self) -> dict[str, Any]:
        if not self.state.connected:
            return {"ok": False, "code": "DISCONNECTED", "days": []}
        with self._rpc_lock:
            clock = self._call_time("time get", "get", timeout=4.0)
            root_res = self._call_fs("fs list /sessions", "list", timeout=8.0)
            if not root_res.get("ok"):
                if root_res.get("code") == "DIR_NOT_FOUND":
                    return {"ok": True, "clock": clock, "days": []}
                return {"ok": False, "code": root_res.get("code", "LIST_FAILED"), "clock": clock, "days": []}

            day_dirs = [e for e in root_res.get("entries", []) if e.get("dir")]
            # Put real dates descending, unsynced at the bottom
            real_days = sorted([e for e in day_dirs if e.get("name") != "unsynced"], key=lambda e: str(e.get("name", "")), reverse=True)
            unsynced_days = [e for e in day_dirs if e.get("name") == "unsynced"]
            ordered_days = real_days + unsynced_days

            days_out: list[dict[str, Any]] = []
            for d in ordered_days:
                dname = str(d.get("name", ""))
                dpath = str(d.get("path", f"/sessions/{dname}"))
                dlist = self._call_fs(f"fs list {dpath}", "list", timeout=8.0)
                if not dlist.get("ok"):
                    continue
                sess_dirs = sorted(
                    [e for e in dlist.get("entries", []) if e.get("dir")],
                    key=lambda e: str(e.get("name", "")),
                    reverse=True,
                )
                sessions_out: list[dict[str, Any]] = []
                for s in sess_dirs:
                    sname = str(s.get("name", ""))
                    spath = str(s.get("path", f"{dpath}/{sname}"))
                    slist = self._call_fs(f"fs list {spath}", "list", timeout=8.0)
                    files = slist.get("entries", []) if slist.get("ok") else []

                    # Parse time & kind from folder name:
                    #   synced:   14-32-08_probe
                    #   unsynced: b0001_00-12-34_probe
                    m_unsync = re.match(r"^(b\d+)_(\d{2}-\d{2}-\d{2})_(.+)$", sname)
                    if m_unsync:
                        time_str = f"{m_unsync.group(1)} +{m_unsync.group(2).replace('-', ':')}"
                        kind_slug = m_unsync.group(3)
                    else:
                        parts = sname.split("_", 1)
                        time_str = parts[0].replace("-", ":") if len(parts) >= 1 else ""
                        kind_slug = parts[1] if len(parts) == 2 else sname
                    report_obj: Optional[dict[str, Any]] = None

                    for f in files:
                        if not f.get("dir") and f.get("name") == "report.json":
                            rpath = str(f.get("path", f"{spath}/report.json"))
                            cache_key = f"{rpath}:{f.get('size', 0)}"
                            if cache_key in self._report_cache:
                                report_obj = self._report_cache[cache_key]
                            else:
                                ok_r, raw_r, _ = self._read_bytes_unlocked(rpath, timeout=12.0)
                                if ok_r:
                                    try:
                                        report_obj = json.loads(raw_r.decode("utf-8", errors="replace"))
                                        self._report_cache[cache_key] = report_obj
                                    except Exception:
                                        report_obj = None
                            break

                    kind_final = str(report_obj.get("kind", kind_slug)) if isinstance(report_obj, dict) else kind_slug
                    total_size = sum(int(f.get("size", 0)) for f in files if not f.get("dir"))
                    sessions_out.append(
                        {
                            "id": sname,
                            "path": spath,
                            "date": dname,
                            "time": time_str,
                            "kind": kind_final,
                            "category": self._classify_kind(kind_final),
                            "total_bytes": total_size,
                            "files": files,
                            "report": report_obj,
                        }
                    )
                if sessions_out:
                    days_out.append({"date": dname, "label": self._day_label(dname), "sessions": sessions_out})

            return {"ok": True, "clock": clock, "days": days_out}

    def pull_session(self, session_path: str) -> dict[str, Any]:
        norm = "/" + session_path.strip("/")
        if not norm.startswith("/sessions/") or ".." in norm:
            return {"ok": False, "code": "INVALID_PATH"}
        with self._rpc_lock:
            slist = self._call_fs(f"fs list {norm}", "list", timeout=8.0)
            if not slist.get("ok"):
                return {"ok": False, "code": slist.get("code", "LIST_FAILED")}
            pulled = []
            errors = []
            for entry in slist.get("entries", []):
                if entry.get("dir"):
                    continue
                epath = str(entry.get("path", ""))
                res = self._pull_unlocked(epath, self.state.captures_dir)
                if res.get("ok"):
                    pulled.append(res)
                else:
                    errors.append({"path": epath, "code": res.get("code", "ERR")})
            return {"ok": len(errors) == 0, "path": norm, "pulled": pulled, "errors": errors}

    def _pull_unlocked(self, device_path: str, save_dir: Path, timeout: float = 240.0) -> dict[str, Any]:
        if not self.state.connected:
            return {"ok": False, "code": "DISCONNECTED"}
        norm = "/" + device_path.lstrip("/")
        if norm == "/" or ".." in norm:
            return {"ok": False, "code": "INVALID_PATH"}
        with self._inner_lock:
            self._event.clear()
            self._mode = "sdstream"
            self._expected_action = ""
            self._result = None
            self._stream_buf = bytearray()
            self._stream_expected = 0
            self._stream_path = norm
            self._last_progress_ts = 0.0

        self.state.tx_queue.put(f"sdstream {norm}")
        if not self._event.wait(timeout=timeout):
            with self._inner_lock:
                self._mode = None
            self.state.push_event({"type": "fs_progress", "op": "done"})
            return {"ok": False, "code": "TIMEOUT"}

        with self._inner_lock:
            res = dict(self._result or {})
            data = bytes(self._stream_buf)
            self._stream_buf.clear()

        self.state.push_event({"type": "fs_progress", "op": "done"})
        if res.get("status") != "success":
            return {"ok": False, "code": res.get("code", "STREAM_FAILED")}

        calc_crc = f"{zlib.crc32(data) & 0xFFFFFFFF:08x}"
        expected_crc = str(res.get("crc32", "")).lower()
        if expected_crc and calc_crc != expected_crc:
            return {"ok": False, "code": "CRC_MISMATCH", "expected": expected_crc, "actual": calc_crc}

        rel = norm.lstrip("/").replace("/", "_")
        fname = sanitize_filename(rel)
        save_dir.mkdir(parents=True, exist_ok=True)
        out_path = save_dir / fname
        out_path.write_bytes(data)
        self.state.push_event(self.state.status_snapshot())
        return {
            "ok": True,
            "device_path": norm,
            "filename": out_path.name,
            "bytes": len(data),
            "crc32": calc_crc,
            "download_url": f"/captures/{urllib.parse.quote(out_path.name)}",
        }

    def pull_file(self, device_path: str) -> dict[str, Any]:
        with self._rpc_lock:
            return self._pull_unlocked(device_path, self.state.captures_dir)

    def sync_all(self) -> dict[str, Any]:
        with self._rpc_lock:
            files_to_check: list[dict[str, Any]] = []
            dirs = ["/"]
            visited: set[str] = set()
            while dirs:
                cur = dirs.pop(0)
                if cur in visited:
                    continue
                visited.add(cur)
                res = self._call_fs(f"fs list {cur}", "list", timeout=8.0)
                if not res.get("ok"):
                    return {"ok": False, "code": res.get("code", "LIST_FAILED")}
                for entry in res.get("entries", []):
                    epath = str(entry.get("path", ""))
                    if entry.get("dir"):
                        if epath not in ("/spiffs", "/SCRIPTS"):
                            dirs.append(epath)
                    else:
                        files_to_check.append(entry)

            pulled = []
            skipped = []
            errors = []
            for entry in files_to_check:
                epath = str(entry.get("path", ""))
                esize = int(entry.get("size", 0))
                rel = epath.lstrip("/").replace("/", "_")
                fname = sanitize_filename(rel)
                existing = self.state.captures_dir / fname
                if existing.is_file() and existing.stat().st_size == esize:
                    skipped.append(epath)
                    continue
                r = self._pull_unlocked(epath, self.state.captures_dir)
                if r.get("ok"):
                    pulled.append(r["filename"])
                else:
                    errors.append({"path": epath, "code": r.get("code", "ERR")})

            return {
                "ok": len(errors) == 0,
                "pulled": pulled,
                "skipped": skipped,
                "errors": errors,
            }

    def upload_file(self, device_path: str, raw_bytes: bytes) -> dict[str, Any]:
        norm = "/" + device_path.lstrip("/")
        if norm == "/" or ".." in norm or len(norm) > 56:
            return {"ok": False, "code": "INVALID_PATH"}
        with self._rpc_lock:
            r = self._call_fs(f"fs putbegin {norm} {len(raw_bytes)}", "putbegin", timeout=8.0)
            if not r.get("ok"):
                return r
            chunk_size = 120
            total = len(raw_bytes)
            written = 0
            last_ts = 0.0
            for off in range(0, total, chunk_size):
                chunk = raw_bytes[off : off + chunk_size]
                b64 = base64.b64encode(chunk).decode("ascii")
                rc = self._call_fs(f"fs putdata {b64}", "putdata", timeout=8.0)
                if not rc.get("ok"):
                    self._call_fs("fs putabort", "putabort", timeout=3.0)
                    self.state.push_event({"type": "fs_progress", "op": "done"})
                    return rc
                written += len(chunk)
                now = time.monotonic()
                if now - last_ts >= 0.12 or written == total:
                    last_ts = now
                    self.state.push_event(
                        {
                            "type": "fs_progress",
                            "op": "upload",
                            "path": norm,
                            "done": written,
                            "total": total,
                        }
                    )
            crc_hex = f"{zlib.crc32(raw_bytes) & 0xFFFFFFFF:08x}"
            end_res = self._call_fs(f"fs putend {crc_hex}", "putend", timeout=10.0)
            self.state.push_event({"type": "fs_progress", "op": "done"})
            return end_res


def resolve_serial_port(requested: str) -> Optional[str]:
    ports = list(serial.tools.list_ports.comports())
    if requested.lower() != "auto":
        for p in ports:
            if p.device.upper() == requested.upper():
                return p.device
        return None
    # Prefer Waveshare ESP32-C5 CH343 UART or Espressif native USB-JTAG
    for p in ports:
        desc = f"{p.description} {p.hwid}".upper()
        if "1A86:55D3" in desc or "CH343" in desc or "303A:" in desc or "CP210" in desc or "CH340" in desc:
            return p.device
    for p in ports:
        if "BLUETOOTH" not in (p.description or "").upper():
            return p.device
    return None


def serial_worker(state: BridgeState, mock: bool = False) -> None:
    def on_line(line: str) -> None:
        ts = _dt.datetime.now().strftime("%H:%M:%S")
        entry = {"ts": ts, "text": line}
        state.console_history.append(entry)
        if len(state.console_history) > 500:
            del state.console_history[:-500]
        tel_changed = state.telemetry.update_from_line(line)
        state.push_event({"type": "line", "ts": ts, "text": line})
        if tel_changed:
            state.push_event({"type": "telemetry", "telemetry": state.telemetry.to_dict()})

    def on_capture_event(kind: str, meta: dict) -> None:
        state.active_capture = meta if meta.get("active") else None
        state.total_bytes_captured = demux.total_bytes_captured
        state.push_event(
            {
                "type": kind,
                "capture": meta,
                "total_bytes_captured": state.total_bytes_captured,
                "captures": state.list_captures(),
            }
        )

    demux = SerialDemuxer(
        captures_dir=state.captures_dir,
        on_line=on_line,
        on_capture_event=on_capture_event,
        on_protocol_line=state.fs_client.handle_protocol_line,
    )

    if mock:
        state.connected = True
        state.serial_error = "MOCK MODE (no COM port)"
        on_line("Demiurg Marauder mock stream ready.")
        while not state.stop_event.is_set():
            try:
                cmd = state.tx_queue.get(timeout=0.2)
                on_line(f"> {cmd}")
                on_line(f"[MOCK] Executed: {cmd}")
            except queue.Empty:
                pass
        demux.close_capture()
        return

    while not state.stop_event.is_set():
        state.reconnect_event.clear()
        ser: Optional[serial.Serial] = None
        try:
            target_port = resolve_serial_port(state.requested_port)
            if not target_port:
                state.port = state.requested_port
                if state.requested_port.lower() == "auto":
                    raise RuntimeError("Waiting for Demiurg USB (CH343 / ESP32-C5)...")
                raise RuntimeError(f"Port {state.requested_port} not found (unplugged or busy)")

            ser = serial.Serial()
            ser.port = target_port
            ser.baudrate = state.baud
            ser.timeout = 0.05
            ser.write_timeout = 1.0
            ser.dtr = False
            ser.rts = False
            ser.open()

            state.connected = True
            state.serial_error = ""
            state.port = target_port
            state.fs_client._report_cache.clear()
            state.push_event(state.status_snapshot())
            on_line(f"[BRIDGE] Connected to {target_port} @ {state.baud} baud")

            # Auto-sync Demiurg wall-clock RTC with PC local time + timezone
            try:
                now_local = _dt.datetime.now().astimezone()
                utc_offset = now_local.utcoffset()
                tz_min = int(utc_offset.total_seconds() // 60) if utc_offset is not None else 0
                epoch = int(time.time())
                ser.write(f"time set {epoch} {tz_min}\n".encode("utf-8"))
                ser.flush()
            except Exception:
                pass

            while not state.stop_event.is_set() and not state.reconnect_event.is_set():
                # Drain outgoing CLI commands
                while True:
                    try:
                        cmd = state.tx_queue.get_nowait()
                    except queue.Empty:
                        break
                    ser.write((cmd.strip() + "\n").encode("utf-8"))
                    ser.flush()

                waiting = ser.in_waiting
                chunk = ser.read(waiting if waiting > 0 else 1)
                if chunk:
                    demux.feed(chunk)
        except Exception as exc:
            msg = str(exc)
            if "PermissionError" in msg or "Access is denied" in msg or "Отказано в доступе" in msg:
                msg = f"Port {state.port} busy (close flasher/monitor)"
            elif "FileNotFoundError" in msg:
                msg = f"Port {state.port} disconnected (reconnecting...)"
            if state.connected or state.serial_error != msg:
                state.connected = False
                state.serial_error = msg
                state.push_event(state.status_snapshot())
            demux.flush()
            demux.close_capture()
            state.reconnect_event.wait(timeout=1.5)
        finally:
            if ser is not None:
                try:
                    ser.close()
                except Exception:
                    pass
    demux.flush()
    demux.close_capture()


def make_http_handler(state: BridgeState):
    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            return

        def _send_json(self, obj: Any, status: int = 200) -> None:
            body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path

            if path == "/" or path == "/index.html":
                html_path = WEB_DIR / "index.html"
                body = html_path.read_text(encoding="utf-8").replace(
                    "__WS_PORT__", str(state.ws_port)
                ).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(body)
                return

            if path == "/api/status":
                self._send_json(state.status_snapshot())
                return

            if path == "/api/captures":
                self._send_json({"captures": state.list_captures()})
                return

            if path == "/api/device/fs/info":
                self._send_json(state.fs_client.info())
                return

            if path == "/api/device/time":
                self._send_json(state.fs_client.get_time())
                return

            if path == "/api/device/sessions":
                self._send_json(state.fs_client.list_sessions())
                return

            if path == "/api/device/fs/list":
                qs = urllib.parse.parse_qs(parsed.query)
                dir_path = qs.get("dir", ["/"])[0]
                self._send_json(state.fs_client.list_dir(dir_path))
                return

            if path.startswith("/captures/"):
                name = urllib.parse.unquote(path[len("/captures/") :])
                if "/" in name or "\\" in name or ".." in name:
                    self.send_error(400, "Invalid filename")
                    return
                target = (state.captures_dir / name).resolve()
                if target.parent != state.captures_dir.resolve() or not target.is_file():
                    self.send_error(404, "Not found")
                    return
                data = target.read_bytes()
                ctype = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
                self.send_response(200)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Disposition", f'attachment; filename="{target.name}"')
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return

            self.send_error(404, "Not found")

        def _read_json_body(self) -> dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0") or "0")
            if length <= 0 or length > 8 * 1024 * 1024:
                return {}
            raw = self.rfile.read(length)
            try:
                return json.loads(raw.decode("utf-8"))
            except Exception:
                return {}

        def do_POST(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            body = self._read_json_body()

            if path == "/api/device/fs/pull":
                dev_path = str(body.get("path", "")).strip()
                self._send_json(state.fs_client.pull_file(dev_path))
                return

            if path == "/api/device/fs/sync":
                self._send_json(state.fs_client.sync_all())
                return

            if path == "/api/device/fs/delete":
                dev_path = str(body.get("path", "")).strip()
                self._send_json(state.fs_client.delete_path(dev_path))
                return

            if path == "/api/device/fs/format":
                if not body.get("confirm"):
                    self._send_json({"ok": False, "code": "CONFIRM_REQUIRED"}, status=400)
                    return
                self._send_json(state.fs_client.format_storage())
                return

            if path == "/api/device/fs/stream":
                self._send_json(state.fs_client.set_stream(bool(body.get("enabled"))))
                return

            if path == "/api/device/time/sync":
                self._send_json(state.fs_client.sync_time())
                return

            if path == "/api/device/sessions/pull":
                dev_path = str(body.get("path", "")).strip()
                self._send_json(state.fs_client.pull_session(dev_path))
                return

            if path == "/api/device/fs/upload":
                dev_path = str(body.get("path", "")).strip()
                data_b64 = str(body.get("data_b64", "")).strip()
                try:
                    raw_bytes = base64.b64decode(data_b64)
                except Exception:
                    self._send_json({"ok": False, "code": "BAD_BASE64"}, status=400)
                    return
                self._send_json(state.fs_client.upload_file(dev_path, raw_bytes))
                return

            self.send_error(404, "Not found")

    return Handler


class ReusableTCPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    allow_reuse_address = True
    daemon_threads = True


async def run_ws_server(state: BridgeState, host: str, ws_port: int) -> None:
    async def handler(websocket: Any) -> None:
        state.ws_clients.add(websocket)
        try:
            await websocket.send(
                json.dumps(
                    {
                        "type": "init",
                        "status": state.status_snapshot(),
                        "history": state.console_history[-200:],
                    },
                    ensure_ascii=False,
                )
            )
            async for raw in websocket:
                try:
                    msg = json.loads(raw)
                except json.JSONDecodeError:
                    continue
                if msg.get("type") == "cmd":
                    cmd = str(msg.get("command", "")).strip()
                    if cmd:
                        state.tx_queue.put(cmd)
                elif msg.get("type") == "set_port":
                    new_port = str(msg.get("port", "auto")).strip() or "auto"
                    state.requested_port = new_port
                    state.reconnect_event.set()
                    await websocket.send(json.dumps(state.status_snapshot(), ensure_ascii=False))
                elif msg.get("type") == "refresh":
                    await websocket.send(json.dumps(state.status_snapshot(), ensure_ascii=False))
        except Exception:
            pass
        finally:
            state.ws_clients.discard(websocket)

    async def broadcaster() -> None:
        while not state.stop_event.is_set():
            drained = []
            while True:
                try:
                    drained.append(state.event_queue.get_nowait())
                except queue.Empty:
                    break
            if drained and state.ws_clients:
                clients = list(state.ws_clients)
                for ev in drained:
                    text = json.dumps(ev, ensure_ascii=False)
                    await asyncio.gather(
                        *(c.send(text) for c in clients), return_exceptions=True
                    )
            await asyncio.sleep(0.03)

    async with websockets.serve(handler, host, ws_port):
        await broadcaster()


def main() -> None:
    parser = argparse.ArgumentParser(description="Demiurg Bridge (Serial -> Disk + localhost UI)")
    parser.add_argument("--port", default="auto", help="Serial port or 'auto' (default: auto)")
    parser.add_argument("--baud", type=int, default=921600, help="Serial baud rate (default: 921600)")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host (default: 127.0.0.1)")
    parser.add_argument("--http-port", type=int, default=8080, help="HTTP port (default: 8080)")
    parser.add_argument("--ws-port", type=int, default=8081, help="WebSocket port (default: 8081)")
    parser.add_argument("--captures-dir", default=str(DEFAULT_CAPTURES_DIR), help="Directory for PCAP/log files")
    parser.add_argument("--mock", action="store_true", help="Run without physical COM port for testing")
    parser.add_argument("--no-browser", action="store_true", help="Do not open browser automatically")
    args = parser.parse_args()

    state = BridgeState(
        port=args.port,
        baud=args.baud,
        captures_dir=Path(args.captures_dir),
        ws_port=args.ws_port,
    )

    httpd = ReusableTCPServer((args.host, args.http_port), make_http_handler(state))
    http_thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    http_thread.start()

    ser_thread = threading.Thread(target=serial_worker, args=(state, args.mock), daemon=True)
    ser_thread.start()

    url = f"http://{args.host}:{args.http_port}"
    print(f"Demiurg Bridge listening at {url} (WS :{args.ws_port})")
    print(f"Serial target : {args.port} @ {args.baud} baud" + (" [MOCK]" if args.mock else ""))
    print(f"Captures dir  : {state.captures_dir}")
    print("Press Ctrl+C to stop.")

    if not args.no_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()

    try:
        asyncio.run(run_ws_server(state, args.host, args.ws_port))
    except KeyboardInterrupt:
        pass
    finally:
        state.stop_event.set()
        httpd.shutdown()


if __name__ == "__main__":
    main()
