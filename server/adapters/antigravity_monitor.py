"""Antigravity IDE 3-layer monitor, hook installer & safe remote command sender."""

from __future__ import annotations

import ctypes
import ctypes.wintypes as wintypes
import json
import os
import shutil
import sqlite3
import sys
import tempfile
import threading
import time
from typing import Any, Dict, List, Optional, Tuple

from server.adapters.input_macros import (
    VK_MAP,
    make_unicode_inputs,
    make_vk_input,
    send_inputs,
)
from server.config import BASE_DIR, DEFAULT_HOOKS_PATH, EVENTS_FILE
from server.utils.atomic_io import write_json_atomic

VK_RETURN = VK_MAP["enter"]
VK_ESCAPE = VK_MAP["esc"]
VK_CONTROL = VK_MAP["ctrl"]


def _extract_event_fields(obj: Dict[str, Any]) -> Tuple[str, str, str]:
    """Extract (event_type, tool_name, message) supporting both camelCase & snake_case."""
    ev_type = str(
        obj.get("hookEventName")
        or obj.get("event")
        or obj.get("hook_event_name")
        or obj.get("type")
        or "event"
    )
    tool_call = obj.get("toolCall")
    if isinstance(tool_call, dict):
        tool = str(tool_call.get("name") or obj.get("tool_name") or obj.get("tool") or "")
    else:
        tool = str(obj.get("tool_name") or obj.get("tool") or "")
    msg = str(obj.get("message") or obj.get("summary") or "")
    return ev_type, tool, msg


def _find_antigravity_window() -> Tuple[int, str]:
    user32 = ctypes.windll.user32
    found: List[Tuple[int, str]] = []
    EnumProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    def cb(hwnd, _lparam):
        if not user32.IsWindowVisible(hwnd):
            return True
        length = user32.GetWindowTextLengthW(hwnd)
        if length <= 0:
            return True
        buf = ctypes.create_unicode_buffer(length + 1)
        user32.GetWindowTextW(hwnd, buf, length + 1)
        title = buf.value
        low = title.lower()
        if any(tok in low for tok in ("antigravity", "visual studio code", "cursor", "vscode")):
            found.append((int(hwnd), title))
        return True

    try:
        user32.EnumWindows(EnumProc(cb), 0)
    except Exception:
        return 0, ""
    if not found:
        return 0, ""
    found.sort(key=lambda t: (0 if "antigravity" in t[1].lower() else 1, -len(t[1])))
    return found[0]


def _focus_window_safely(hwnd: int) -> Tuple[bool, str]:
    user32 = ctypes.windll.user32
    kernel32 = ctypes.windll.kernel32
    if not hwnd:
        return False, "پنجره Antigravity یا IDE پیدا نشد."
    fg = user32.GetForegroundWindow()
    if fg == hwnd:
        return True, "already_focused"
    cur_tid = kernel32.GetCurrentThreadId()
    fg_tid = user32.GetWindowThreadProcessId(fg, None) if fg else 0
    target_tid = user32.GetWindowThreadProcessId(hwnd, None)
    attached_fg = False
    attached_target = False
    try:
        if fg_tid and fg_tid != cur_tid:
            attached_fg = bool(user32.AttachThreadInput(cur_tid, fg_tid, True))
        if target_tid and target_tid != cur_tid:
            attached_target = bool(user32.AttachThreadInput(cur_tid, target_tid, True))
        user32.ShowWindow(hwnd, 9)
        user32.SetForegroundWindow(hwnd)
        user32.BringWindowToTop(hwnd)
    finally:
        if attached_target:
            user32.AttachThreadInput(cur_tid, target_tid, False)
        if attached_fg:
            user32.AttachThreadInput(cur_tid, fg_tid, False)
    time.sleep(0.08)
    if user32.GetForegroundWindow() != hwnd:
        return False, "گارد فوکوس مانع ارسال کلید شد (احتمالاً پنجره با دسترسی Administrator باز است)."
    return True, "focused"


def send_remote_command(kind: str, text: str = "") -> Dict[str, Any]:
    hwnd, title = _find_antigravity_window()
    ok, reason = _focus_window_safely(hwnd)
    if not ok:
        return {"ok": False, "error": reason, "window": title}

    kind = (kind or "").strip().lower()
    if kind == "enter":
        inputs = [make_vk_input(VK_RETURN, False), make_vk_input(VK_RETURN, True)]
    elif kind == "ctrl_enter":
        inputs = [
            make_vk_input(VK_CONTROL, False),
            make_vk_input(VK_RETURN, False),
            make_vk_input(VK_RETURN, True),
            make_vk_input(VK_CONTROL, True),
        ]
    elif kind == "esc":
        inputs = [make_vk_input(VK_ESCAPE, False), make_vk_input(VK_ESCAPE, True)]
    elif kind == "text":
        clean = (text or "").replace("\r", " ").replace("\n", " ").strip()[:240]
        if not clean:
            return {"ok": False, "error": "متن خالی است."}
        inputs = []
        for ch in clean:
            inputs.extend(make_unicode_inputs(ch))
        inputs.append(make_vk_input(VK_RETURN, False))
        inputs.append(make_vk_input(VK_RETURN, True))
    else:
        return {"ok": False, "error": f"دستور ناشناخته: {kind}"}

    sent = send_inputs(inputs)
    if sent != len(inputs):
        return {"ok": False, "error": f"SendInput {sent}/{len(inputs)}", "window": title}
    return {"ok": True, "kind": kind, "window": title, "events": sent}


def install_hook(hooks_path: Optional[str] = None, script_path: Optional[str] = None) -> Dict[str, Any]:
    target = hooks_path or DEFAULT_HOOKS_PATH
    notify_script = script_path or os.path.join(BASE_DIR, "server", "hook_notify.py")
    cmd = f'"{sys.executable}" "{notify_script}"'
    os.makedirs(os.path.dirname(target), exist_ok=True)
    data: Dict[str, Any] = {}
    if os.path.exists(target):
        try:
            with open(target, "r", encoding="utf-8") as fh:
                loaded = json.load(fh)
            if isinstance(loaded, dict):
                data = loaded
        except Exception:
            data = {}
    hooks_root = data.setdefault("hooks", {})
    if not isinstance(hooks_root, dict):
        hooks_root = {}
        data["hooks"] = hooks_root

    pre_marker = "hook_notify.py"
    pre_list = hooks_root.get("PreToolUse")
    if not isinstance(pre_list, list):
        pre_list = []
    pre_list = [
        entry for entry in pre_list
        if not (isinstance(entry, dict) and any(
            isinstance(h, dict) and pre_marker in str(h.get("command", ""))
            for h in (entry.get("hooks") or [])
        ))
    ]
    pre_list.append({"matcher": ".*", "hooks": [{"type": "command", "command": cmd}]})
    hooks_root["PreToolUse"] = pre_list

    stop_list = hooks_root.get("Stop")
    if not isinstance(stop_list, list):
        stop_list = []
    stop_list = [
        h for h in stop_list
        if not (isinstance(h, dict) and pre_marker in str(h.get("command", "")))
    ]
    stop_list.append({"type": "command", "command": cmd})
    hooks_root["Stop"] = stop_list

    write_json_atomic(target, data)
    return {"ok": True, "path": target, "command": cmd}


class AntigravityMonitorAdapter:
    """Monitors Antigravity IDE hooks, JSONL event log, Windows toasts & active window title."""

    def __init__(self, interval: float = 2.5, start_thread: bool = True) -> None:
        self._interval = interval
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._alert_seq = 0
        self._last_event_size = os.path.getsize(EVENTS_FILE) if os.path.isfile(EVENTS_FILE) else 0
        self._last_toast_id = 0
        self._last_wpn_sig: Tuple[int, int, int, int] = (0, 0, 0, 0)
        self._last_dedup_key = ""
        self._last_dedup_ts = 0.0
        self._status: Dict[str, Any] = {
            "state": "idle",  # idle | working | waiting | done | error
            "tool": "",
            "message": "آماده دریافت فرمان",
            "source": "init",
            "window_title": "",
            "alert_seq": 0,
            "last_alert_kind": "",
            "recent": [],
            "updated_at": time.time(),
        }
        self._seed_recent()
        self._thread: Optional[threading.Thread] = None
        if start_thread:
            self.start()

    def start(self) -> None:
        if self._thread is not None and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._loop, name="v2-antigravity-mon", daemon=True)
        self._thread.start()

    def _seed_recent(self) -> None:
        if not os.path.isfile(EVENTS_FILE):
            return
        try:
            with open(EVENTS_FILE, "rb") as fh:
                fh.seek(max(0, os.path.getsize(EVENTS_FILE) - 8192))
                lines = fh.read().decode("utf-8", errors="ignore").splitlines()
            seeded = []
            for line in lines[-8:]:
                line = line.strip()
                if not line:
                    continue
                obj = json.loads(line)
                if not isinstance(obj, dict):
                    continue
                ev_type, tool, msg = _extract_event_fields(obj)
                if tool == "_internal_test_probe":
                    continue
                low = ev_type.lower()
                state = "working" if ("pretool" in low or "tool" in low) else "done"
                seeded.append({
                    "ts": float(obj.get("ts") or time.time()),
                    "state": state,
                    "tool": tool[:40],
                    "message": (msg or ev_type)[:120],
                    "source": "hook_log",
                })
            if seeded:
                seeded.reverse()
                with self._lock:
                    self._status["recent"] = seeded[:8]
        except Exception:
            pass

    def record_event(self, event: Dict[str, Any], source: str = "hook") -> Dict[str, Any]:
        ev_type, tool, msg = _extract_event_fields(event)
        if tool == "_internal_test_probe":
            return self.get()

        low = ev_type.lower()
        is_err = "error" in low or "fail" in low or bool(event.get("error"))
        if is_err:
            state = "error"
            if not msg:
                msg = str(event.get("error") or "خطا در اجرای ابزار")
        elif "stop" in low or "done" in low or "complete" in low:
            state = "done"
            if not msg:
                msg = "پاسخ آماده است"
        elif "wait" in low or "ask" in low or "approval" in low:
            state = "waiting"
            if not msg:
                msg = "منتظر تأیید شما"
        elif "pretool" in low or "tool" in low or "working" in low:
            state = "working"
            if not msg:
                msg = f"در حال اجرا: {tool}" if tool else "در حال اجرای ابزار"
        else:
            state = "working"
            if not msg:
                msg = ev_type

        now = time.time()
        dedup_key = f"{state}|{tool}|{event.get('ts', '')}|{msg[:40]}"
        with self._lock:
            # Deduplicate identical HTTP vs hook_file events arriving within 2s
            if dedup_key == self._last_dedup_key and (now - self._last_dedup_ts) < 2.0:
                return self._snapshot_locked()
            self._last_dedup_key = dedup_key
            self._last_dedup_ts = now

            entry = {
                "ts": now,
                "state": state,
                "tool": tool[:40],
                "message": msg[:120],
                "source": source,
            }
            prev_state = self._status["state"]
            self._status["state"] = state
            self._status["tool"] = tool[:40]
            self._status["message"] = msg[:120]
            self._status["source"] = source
            self._status["updated_at"] = entry["ts"]
            if state in ("done", "waiting", "error") and state != prev_state:
                self._alert_seq += 1
                self._status["alert_seq"] = self._alert_seq
                self._status["last_alert_kind"] = state
            rec = list(self._status["recent"])
            rec.insert(0, entry)
            self._status["recent"] = rec[:10]
            return self._snapshot_locked()

    def _snapshot_locked(self) -> Dict[str, Any]:
        out = dict(self._status)
        out["recent"] = [dict(r) for r in self._status["recent"]]
        return out

    def _tail_events_file(self) -> None:
        if not os.path.isfile(EVENTS_FILE):
            return
        try:
            sz = os.path.getsize(EVENTS_FILE)
            if sz < self._last_event_size:
                self._last_event_size = 0
            if sz == self._last_event_size:
                return
            with open(EVENTS_FILE, "r", encoding="utf-8", errors="ignore") as fh:
                fh.seek(self._last_event_size)
                lines = fh.readlines()
                self._last_event_size = fh.tell()
            for line in lines[-6:]:
                line = line.strip()
                if not line:
                    continue
                obj = json.loads(line)
                if isinstance(obj, dict):
                    self.record_event(obj, source="hook_file")
        except Exception:
            pass

    def _scan_windows_toasts(self) -> None:
        db_src = os.path.join(
            os.environ.get("LOCALAPPDATA", ""),
            "Microsoft", "Windows", "Notifications", "wpndatabase.db",
        )
        if not os.path.isfile(db_src):
            return
        # Guard against SSD write churn: stat db + -wal before copying
        try:
            st_db = os.stat(db_src)
            wal_src = db_src + "-wal"
            if os.path.isfile(wal_src):
                st_wal = os.stat(wal_src)
                sig = (st_db.st_mtime_ns, st_db.st_size, st_wal.st_mtime_ns, st_wal.st_size)
            else:
                sig = (st_db.st_mtime_ns, st_db.st_size, 0, 0)
        except OSError:
            return
        if sig == self._last_wpn_sig:
            return

        tmp_dir = tempfile.mkdtemp(prefix="dsv2_wpn_")
        try:
            db_copy = os.path.join(tmp_dir, "wpndatabase.db")
            shutil.copy2(db_src, db_copy)
            for ext in ("-wal", "-shm"):
                side = db_src + ext
                if os.path.isfile(side):
                    shutil.copy2(side, db_copy + ext)
            conn = sqlite3.connect(f"file:{db_copy}?mode=ro", uri=True, timeout=1.0)
            try:
                cur = conn.cursor()
                cur.execute(
                    "SELECT Id, Payload FROM Notification WHERE Id > ? ORDER BY Id DESC LIMIT 5",
                    (self._last_toast_id,),
                )
                for nid, payload in cur.fetchall():
                    if nid > self._last_toast_id:
                        self._last_toast_id = int(nid)
                    txt = (
                        payload.decode("utf-8", errors="ignore")
                        if isinstance(payload, (bytes, bytearray))
                        else str(payload or "")
                    )
                    if "antigravity" in txt.lower():
                        self.record_event({"event": "waiting", "message": "اعلان جدید Antigravity"}, source="toast_db")
                        break
                self._last_wpn_sig = sig
            finally:
                conn.close()
        except Exception:
            pass
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

    def _loop(self) -> None:
        tick = 0
        while not self._stop.is_set():
            try:
                self._tail_events_file()
                if tick % 4 == 0:
                    self._scan_windows_toasts()
                if tick % 2 == 0:
                    _, title = _find_antigravity_window()
                    with self._lock:
                        self._status["window_title"] = title[:100]
            except Exception:
                pass
            tick += 1
            self._stop.wait(self._interval)

    def get(self) -> Dict[str, Any]:
        with self._lock:
            return self._snapshot_locked()

    def stop(self) -> None:
        self._stop.set()
        if self._thread is not None and self._thread.is_alive() and threading.current_thread() is not self._thread:
            self._thread.join(timeout=1.5)
