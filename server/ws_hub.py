"""Non-blocking bounded WebSocket hub with single-slot FFT mailbox coalescing."""

from __future__ import annotations

import asyncio
import json
import threading
from typing import Any, Dict, Optional

from fastapi import WebSocket


class _WSClient:
    """Per-client session with bounded control queue, 1-slot FFT mailbox & writer task."""

    def __init__(self, ws: WebSocket, send_timeout: float = 1.5, queue_size: int = 32) -> None:
        self.ws = ws
        self.send_timeout = send_timeout
        self.control_queue: asyncio.Queue[str] = asyncio.Queue(maxsize=queue_size)
        self.wake_event = asyncio.Event()
        self.latest_fft: Optional[str] = None
        self.want_audio_fft = True
        self.closed = False
        self.writer_task: Optional[asyncio.Task[None]] = None

    def enqueue_control(self, msg: str) -> None:
        if self.closed:
            return
        if self.control_queue.full():
            try:
                self.control_queue.get_nowait()
            except asyncio.QueueEmpty:
                pass
        try:
            self.control_queue.put_nowait(msg)
        except asyncio.QueueFull:
            return
        self.wake_event.set()

    def set_fft(self, msg: str) -> None:
        if self.closed or not self.want_audio_fft:
            return
        self.latest_fft = msg
        self.wake_event.set()

    def next_message(self) -> Optional[str]:
        try:
            return self.control_queue.get_nowait()
        except asyncio.QueueEmpty:
            pass
        if self.latest_fft is not None:
            msg = self.latest_fft
            self.latest_fft = None
            return msg
        return None


class WSHub:
    def __init__(self, max_clients: int = 8, send_timeout: float = 1.5, queue_size: int = 32) -> None:
        self._clients: Dict[WebSocket, _WSClient] = {}
        self._loop: asyncio.AbstractEventLoop | None = None
        self._lock = threading.Lock()
        self._max_clients = max(1, int(max_clients))
        self._send_timeout = send_timeout
        self._queue_size = queue_size

    def bind_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    async def connect(self, ws: WebSocket) -> bool:
        with self._lock:
            at_limit = len(self._clients) >= self._max_clients
        if at_limit:
            await ws.close(code=1013, reason="Server client limit reached")
            return False
        await ws.accept()
        if self._loop is None or self._loop.is_closed():
            self._loop = asyncio.get_running_loop()
        client = _WSClient(ws, send_timeout=self._send_timeout, queue_size=self._queue_size)
        with self._lock:
            self._clients[ws] = client
        client.writer_task = asyncio.create_task(self._writer_loop(client))
        return True

    async def _writer_loop(self, client: _WSClient) -> None:
        try:
            while not client.closed:
                msg = client.next_message()
                if msg is None:
                    client.wake_event.clear()
                    if not client.control_queue.empty() or client.latest_fft is not None:
                        continue
                    await client.wake_event.wait()
                    continue
                await asyncio.wait_for(client.ws.send_text(msg), timeout=client.send_timeout)
        except asyncio.CancelledError:
            pass
        except Exception:
            try:
                await asyncio.wait_for(client.ws.close(code=1001), timeout=0.5)
            except Exception:
                pass
        finally:
            self.disconnect(client.ws)

    def disconnect(self, ws: WebSocket) -> None:
        with self._lock:
            client = self._clients.pop(ws, None)
        if client is not None:
            client.closed = True
            client.latest_fft = None
            task = client.writer_task
            if task is not None and not task.done():
                try:
                    cur = asyncio.current_task()
                except RuntimeError:
                    cur = None
                if task is not cur:
                    task.cancel()

    def set_subscription(self, ws: WebSocket, audio_fft: bool) -> None:
        with self._lock:
            client = self._clients.get(ws)
        if client is not None:
            client.want_audio_fft = bool(audio_fft)
            if not client.want_audio_fft:
                client.latest_fft = None

    @property
    def client_count(self) -> int:
        with self._lock:
            return len(self._clients)

    @staticmethod
    def _encode(event_type: str, payload: Any) -> str:
        return json.dumps({"type": event_type, "data": payload}, ensure_ascii=False, separators=(",", ":"))

    async def send_to(self, ws: WebSocket, event_type: str, payload: Any) -> None:
        with self._lock:
            client = self._clients.get(ws)
        if client is None or client.closed:
            return
        msg = self._encode(event_type, payload)
        if event_type == "audio_fft":
            client.set_fft(msg)
        else:
            client.enqueue_control(msg)

    async def send_raw(self, ws: WebSocket, raw_json: str) -> None:
        with self._lock:
            client = self._clients.get(ws)
        if client is None or client.closed:
            return
        client.enqueue_control(raw_json)

    def _dispatch_encoded(self, event_type: str, msg: str) -> None:
        with self._lock:
            clients = list(self._clients.values())
        if not clients:
            return
        is_fft = event_type == "audio_fft"
        for client in clients:
            if client.closed:
                continue
            if is_fft:
                client.set_fft(msg)
            else:
                client.enqueue_control(msg)

    async def broadcast(self, event_type: str, payload: Any) -> None:
        if self.client_count == 0:
            return
        msg = self._encode(event_type, payload)
        self._dispatch_encoded(event_type, msg)

    def broadcast_threadsafe(self, event_type: str, payload: Any) -> None:
        if self.client_count == 0:
            return
        loop = self._loop
        if loop is None or loop.is_closed():
            return
        try:
            msg = self._encode(event_type, payload)
            loop.call_soon_threadsafe(self._dispatch_encoded, event_type, msg)
        except Exception:
            pass

    async def close_all(self, code: int = 1001) -> None:
        with self._lock:
            clients = list(self._clients.values())
            self._clients.clear()
        for client in clients:
            client.closed = True
            client.latest_fft = None
            task = client.writer_task
            if task is not None and not task.done():
                task.cancel()
        for client in clients:
            try:
                await asyncio.wait_for(client.ws.close(code=code), timeout=1.0)
            except Exception:
                pass
