"""Two-way UTF-8 Persian Windows clipboard sync (GlobalFree-safe) + persisted notes."""

from __future__ import annotations

import ctypes
import ctypes.wintypes as wintypes
import threading
import time
from contextlib import contextmanager
from typing import Any, Dict, Iterator, List

from server.config import NOTES_PATH
from server.utils.atomic_io import read_json_safe, write_json_atomic

CF_UNICODETEXT = 13
GMEM_MOVEABLE = 0x0002
_HISTORY_TTL_SEC = 15 * 60

user32 = ctypes.windll.user32
kernel32 = ctypes.windll.kernel32
user32.OpenClipboard.argtypes = [wintypes.HWND]
user32.OpenClipboard.restype = wintypes.BOOL
user32.CloseClipboard.restype = wintypes.BOOL
user32.EmptyClipboard.restype = wintypes.BOOL
user32.GetClipboardData.argtypes = [wintypes.UINT]
user32.GetClipboardData.restype = ctypes.c_void_p
user32.SetClipboardData.argtypes = [wintypes.UINT, ctypes.c_void_p]
user32.SetClipboardData.restype = ctypes.c_void_p
user32.RegisterClipboardFormatW.argtypes = [wintypes.LPCWSTR]
user32.RegisterClipboardFormatW.restype = wintypes.UINT
user32.IsClipboardFormatAvailable.argtypes = [wintypes.UINT]
user32.IsClipboardFormatAvailable.restype = wintypes.BOOL
kernel32.GlobalAlloc.argtypes = [wintypes.UINT, ctypes.c_size_t]
kernel32.GlobalAlloc.restype = ctypes.c_void_p
kernel32.GlobalFree.argtypes = [ctypes.c_void_p]
kernel32.GlobalFree.restype = ctypes.c_void_p
kernel32.GlobalLock.argtypes = [ctypes.c_void_p]
kernel32.GlobalLock.restype = ctypes.c_void_p
kernel32.GlobalUnlock.argtypes = [ctypes.c_void_p]
kernel32.GlobalUnlock.restype = wintypes.BOOL

_FMT_EXCLUDE_MONITOR = int(user32.RegisterClipboardFormatW("ExcludeClipboardContentFromMonitorProcessing"))
_FMT_CAN_HISTORY = int(user32.RegisterClipboardFormatW("CanIncludeInClipboardHistory"))


@contextmanager
def open_win_clipboard(retries: int = 3, delay: float = 0.025) -> Iterator[bool]:
    """Safely open/close Windows clipboard with retry against transient lock contention."""
    opened = False
    for attempt in range(max(1, retries)):
        if user32.OpenClipboard(None):
            opened = True
            break
        if attempt + 1 < retries:
            time.sleep(delay)
    try:
        yield opened
    finally:
        if opened:
            try:
                user32.CloseClipboard()
            except Exception:
                pass


def _is_sensitive_clipboard() -> bool:
    """Respect Windows password manager exclusion formats."""
    try:
        if _FMT_EXCLUDE_MONITOR and user32.IsClipboardFormatAvailable(_FMT_EXCLUDE_MONITOR):
            return True
        if _FMT_CAN_HISTORY and user32.IsClipboardFormatAvailable(_FMT_CAN_HISTORY):
            handle = user32.GetClipboardData(_FMT_CAN_HISTORY)
            if handle:
                ptr = kernel32.GlobalLock(handle)
                if ptr:
                    try:
                        flag = ctypes.c_uint32.from_address(ptr).value
                        if flag == 0:
                            return True
                    finally:
                        kernel32.GlobalUnlock(handle)
    except Exception:
        pass
    return False


def _read_win_clipboard() -> tuple[str, bool]:
    with open_win_clipboard() as opened:
        if not opened:
            return "", False
        if _is_sensitive_clipboard():
            return "", True
        try:
            handle = user32.GetClipboardData(CF_UNICODETEXT)
            if not handle:
                return "", False
            ptr = kernel32.GlobalLock(handle)
            if not ptr:
                return "", False
            try:
                return ctypes.wstring_at(ptr) or "", False
            finally:
                kernel32.GlobalUnlock(handle)
        except Exception:
            return "", False


def _write_win_clipboard(text: str) -> bool:
    data = (text or "").encode("utf-16-le") + b"\x00\x00"
    with open_win_clipboard() as opened:
        if not opened:
            return False
        hmem = None
        ownership_transferred = False
        try:
            hmem = kernel32.GlobalAlloc(GMEM_MOVEABLE, len(data))
            if not hmem:
                return False
            ptr = kernel32.GlobalLock(hmem)
            if not ptr:
                return False
            try:
                ctypes.memmove(ptr, data, len(data))
            finally:
                kernel32.GlobalUnlock(hmem)
            user32.EmptyClipboard()
            res = user32.SetClipboardData(CF_UNICODETEXT, hmem)
            if res:
                ownership_transferred = True
                return True
            return False
        except Exception:
            return False
        finally:
            # Free unmanaged memory if SetClipboardData did not take ownership
            if hmem and not ownership_transferred:
                try:
                    kernel32.GlobalFree(hmem)
                except Exception:
                    pass


class ClipboardNotesService:
    def __init__(self, notes_path: str = NOTES_PATH) -> None:
        self._notes_path = notes_path
        self._lock = threading.Lock()
        self._history: List[Dict[str, Any]] = []
        self._notes = self._load_notes()

    def _load_notes(self) -> Dict[str, Any]:
        data = read_json_safe(
            self._notes_path,
            lambda: {"text": "", "updated_at": time.time()},
            backup_corrupt=True,
        )
        if isinstance(data, dict):
            return {"text": str(data.get("text") or ""), "updated_at": float(data.get("updated_at") or time.time())}
        return {"text": "", "updated_at": time.time()}

    def _prune_history_locked(self) -> None:
        cutoff = time.time() - _HISTORY_TTL_SEC
        self._history = [h for h in self._history if float(h.get("ts") or 0.0) >= cutoff][:12]

    def get_clipboard(self) -> Dict[str, Any]:
        txt, redacted = _read_win_clipboard()
        with self._lock:
            self._prune_history_locked()
            hist = list(self._history)
        return {"text": "" if redacted else txt[:8000], "redacted": redacted, "history": hist}

    def set_clipboard(self, text: str) -> Dict[str, Any]:
        clean = str(text or "")[:8000]
        ok = _write_win_clipboard(clean)
        with self._lock:
            self._prune_history_locked()
            if clean:
                self._history = [h for h in self._history if h["text"] != clean[:400]]
                self._history.insert(0, {"text": clean[:400], "ts": time.time()})
                self._history = self._history[:12]
            hist = list(self._history)
        return {"ok": ok, "text": clean, "history": hist}

    def get_notes(self) -> Dict[str, Any]:
        with self._lock:
            return dict(self._notes)

    def set_notes(self, text: str) -> Dict[str, Any]:
        clean = str(text or "")[:12000]
        data = {"text": clean, "updated_at": time.time()}
        with self._lock:
            self._notes = data
            write_json_atomic(self._notes_path, data)
            return dict(self._notes)
