"""Server-authoritative Pomodoro, daily Jalali focus stats & stopwatch lap service."""

from __future__ import annotations

import threading
import time
from datetime import datetime
from typing import Any, Dict, List, Optional

from server.config import POMODORO_STATS_PATH
from server.utils.atomic_io import read_json_safe, write_json_atomic

try:
    import jdatetime  # type: ignore
except ImportError:
    jdatetime = None


def _today_jalali_key() -> str:
    now = datetime.now()
    if jdatetime is not None:
        jd = jdatetime.datetime.fromgregorian(datetime=now)
        return f"{jd.year:04d}-{jd.month:02d}-{jd.day:02d}"
    return now.strftime("%Y-%m-%d")


class PomodoroService:
    def __init__(self, stats_path: str = POMODORO_STATS_PATH) -> None:
        self._stats_path = stats_path
        self._lock = threading.Lock()
        self._phase = "work"  # work | break | custom
        self._work_seconds = 25 * 60
        self._break_seconds = 5 * 60
        self._custom_seconds = 10 * 60
        self._remaining = float(self._work_seconds)
        self._running = False
        self._last_tick = time.monotonic()
        self._finished_seq = 0
        self._laps: List[Dict[str, Any]] = []
        self._stats: Dict[str, Dict[str, int]] = self._load_stats()
        self._completed_sessions = self._today_slot().get("sessions", 0)

    def _load_stats(self) -> Dict[str, Dict[str, int]]:
        raw = read_json_safe(self._stats_path, dict, backup_corrupt=True)
        if not isinstance(raw, dict):
            return {}
        clean: Dict[str, Dict[str, int]] = {}
        for k, v in raw.items():
            if isinstance(v, dict):
                clean[str(k)] = {
                    "sessions": int(v.get("sessions", 0) or 0),
                    "focus_minutes": int(v.get("focus_minutes", 0) or 0),
                }
        return clean

    def _today_slot(self) -> Dict[str, int]:
        key = _today_jalali_key()
        slot = self._stats.get(key)
        if slot is None:
            slot = {"sessions": 0, "focus_minutes": 0}
            self._stats[key] = slot
        return slot

    def _record_work_completion_locked(self) -> None:
        slot = self._today_slot()
        mins = max(1, self._work_seconds // 60)
        slot["sessions"] = int(slot.get("sessions", 0)) + 1
        slot["focus_minutes"] = int(slot.get("focus_minutes", 0)) + mins
        self._completed_sessions = slot["sessions"]
        try:
            write_json_atomic(self._stats_path, self._stats)
        except Exception:
            pass

    def _total_locked(self) -> int:
        if self._phase == "work":
            return self._work_seconds
        if self._phase == "break":
            return self._break_seconds
        return self._custom_seconds

    def _advance_locked(self) -> None:
        if not self._running:
            self._last_tick = time.monotonic()
            return
        now = time.monotonic()
        dt = max(0.0, now - self._last_tick)
        self._last_tick = now
        self._remaining -= dt
        if self._remaining <= 0:
            self._finished_seq += 1
            if self._phase == "work":
                self._record_work_completion_locked()
                self._phase = "break"
                self._remaining = float(self._break_seconds)
            elif self._phase == "break":
                self._phase = "work"
                self._remaining = float(self._work_seconds)
            else:
                self._remaining = float(self._custom_seconds)
            self._running = False

    def get(self) -> Dict[str, Any]:
        with self._lock:
            self._advance_locked()
            total = self._total_locked()
            rem = max(0, int(round(self._remaining)))
            mins, secs = divmod(rem, 60)
            slot = self._today_slot()
            focus_min = int(slot.get("focus_minutes", 0))
            fh, fm = divmod(focus_min, 60)
            return {
                "phase": self._phase,
                "running": self._running,
                "remaining_seconds": rem,
                "total_seconds": total,
                "formatted": f"{mins:02d}:{secs:02d}",
                "progress": round(1.0 - (rem / max(1, total)), 4),
                "work_minutes": self._work_seconds // 60,
                "break_minutes": self._break_seconds // 60,
                "completed_sessions": int(slot.get("sessions", 0)),
                "today_key": _today_jalali_key(),
                "today_focus_minutes": focus_min,
                "today_focus_label": f"{fh}h {fm:02d}m" if fh > 0 else f"{fm}m",
                "laps": list(self._laps),
                "finished_seq": self._finished_seq,
            }

    def action(
        self,
        act: str,
        work_minutes: Optional[int] = None,
        break_minutes: Optional[int] = None,
        custom_seconds: Optional[int] = None,
    ) -> Dict[str, Any]:
        with self._lock:
            self._advance_locked()
            act = (act or "").strip().lower()
            if act == "start":
                self._running = True
                self._last_tick = time.monotonic()
            elif act == "pause":
                self._running = False
            elif act == "toggle":
                self._running = not self._running
                self._last_tick = time.monotonic()
            elif act == "reset":
                self._running = False
                self._remaining = float(self._total_locked())
            elif act == "skip":
                self._running = False
                if self._phase == "work":
                    self._phase = "break"
                else:
                    self._phase = "work"
                self._remaining = float(self._total_locked())
            elif act == "lap":
                total = self._total_locked()
                elapsed = max(0, int(round(total - self._remaining)))
                em, es = divmod(elapsed, 60)
                self._laps.insert(0, {"index": len(self._laps) + 1, "elapsed_sec": elapsed, "label": f"{em:02d}:{es:02d}"})
                self._laps = self._laps[:12]
            elif act == "clear_laps":
                self._laps = []
            elif act == "custom":
                secs = max(10, min(6 * 3600, int(custom_seconds or 300)))
                self._phase = "custom"
                self._custom_seconds = secs
                self._remaining = float(secs)
                self._running = True
                self._last_tick = time.monotonic()
            elif act == "configure":
                if work_minutes is not None:
                    self._work_seconds = max(60, min(120 * 60, int(work_minutes) * 60))
                if break_minutes is not None:
                    self._break_seconds = max(60, min(60 * 60, int(break_minutes) * 60))
                if not self._running and self._phase in ("work", "break"):
                    self._remaining = float(self._total_locked())
        return self.get()
