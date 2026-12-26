"""Single-thread MTA COM worker preventing RPC_E_CHANGED_MODE across adapters."""

from __future__ import annotations

import ctypes
import queue
import threading
from typing import Any, Callable, Tuple, TypeVar

T = TypeVar("T")

_COINIT_MULTITHREADED = 0x0


class _COMJob:
    __slots__ = ("fn", "args", "kwargs", "done", "result", "error", "cancelled")

    def __init__(self, fn: Callable[..., Any], args: Tuple[Any, ...], kwargs: dict[str, Any]) -> None:
        self.fn = fn
        self.args = args
        self.kwargs = kwargs
        self.done = threading.Event()
        self.result: Any = None
        self.error: BaseException | None = None
        self.cancelled = False


class COMWorker:
    """Executes all pycaw/comtypes/WMI COM calls on one dedicated MTA thread."""

    def __init__(self) -> None:
        self._queue: "queue.Queue[_COMJob | None]" = queue.Queue()
        self._lock = threading.Lock()
        self._thread: threading.Thread | None = None
        self._thread_id: int | None = None
        self._started = False

    def _ensure_started(self) -> None:
        with self._lock:
            if self._started and self._thread is not None and self._thread.is_alive():
                return
            self._started = True
            self._thread = threading.Thread(target=self._loop, name="v2-com-mta", daemon=True)
            self._thread.start()

    def _loop(self) -> None:
        self._thread_id = threading.get_ident()
        try:
            ctypes.windll.ole32.CoInitializeEx(None, _COINIT_MULTITHREADED)
        except Exception:
            pass
        try:
            while True:
                job = self._queue.get()
                if job is None:
                    break
                if job.cancelled:
                    job.done.set()
                    continue
                try:
                    job.result = job.fn(*job.args, **job.kwargs)
                except BaseException as exc:
                    job.error = exc
                finally:
                    job.done.set()
        finally:
            try:
                ctypes.windll.ole32.CoUninitialize()
            except Exception:
                pass
            self._thread_id = None

    def call(self, fn: Callable[..., T], *args: Any, timeout: float = 5.0, **kwargs: Any) -> T:
        """Run fn on the MTA COM thread and return its result (safe for re-entrant calls)."""
        if self._thread_id is not None and threading.get_ident() == self._thread_id:
            return fn(*args, **kwargs)
        self._ensure_started()
        job = _COMJob(fn, args, kwargs)
        self._queue.put(job)
        if not job.done.wait(timeout=timeout):
            job.cancelled = True
            raise TimeoutError(f"COM call timed out after {timeout:.1f}s")
        if job.error is not None:
            raise job.error
        return job.result

    def shutdown(self, timeout: float = 2.0) -> None:
        with self._lock:
            t = self._thread
            if not self._started or t is None or not t.is_alive():
                self._started = False
                self._thread = None
                return
            self._started = False
        self._queue.put(None)
        if threading.current_thread() is not t:
            t.join(timeout=timeout)


com_worker = COMWorker()
