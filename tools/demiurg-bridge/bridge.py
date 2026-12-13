"""Demiurg Bridge: USB-Serial PCAP/log recorder + localhost Web UI for DEMIURG_MARAUDER."""

from __future__ import annotations

import argparse
import asyncio
import datetime as _dt
import http.server
import json
import mimetypes
import queue
import socketserver
import threading
import time
import urllib.parse
import webbrowser
from pathlib import Path
from typing import Any, Optional

import serial
import serial.tools.list_ports
import websockets

from demux import SerialDemuxer, TelemetryStats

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
            state.push_event(state.status_snapshot())
            on_line(f"[BRIDGE] Connected to {target_port} @ {state.baud} baud")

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
                self.end_headers()
                self.wfile.write(body)
                return

            if path == "/api/status":
                self._send_json(state.status_snapshot())
                return

            if path == "/api/captures":
                self._send_json({"captures": state.list_captures()})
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
    parser.add_argument("--baud", type=int, default=115200, help="Serial baud rate (default: 115200)")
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
