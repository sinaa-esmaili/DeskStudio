"""Jalali/Gregorian deadline & exam countdown service with atomic JSON persistence."""

from __future__ import annotations

import threading
import time
import uuid
from datetime import datetime
from typing import Any, Dict, List

from server.config import DEADLINES_PATH
from server.utils.atomic_io import read_json_safe, write_json_atomic

try:
    import jdatetime  # type: ignore
except ImportError:
    jdatetime = None


def _parse_target_dt(iso_str: str) -> datetime:
    clean = (iso_str or "").strip()
    if len(clean) == 10:
        clean += "T23:59:59"
    clean = clean.replace("Z", "+00:00")
    dt = datetime.fromisoformat(clean)
    if dt.tzinfo is not None:
        dt = dt.astimezone().replace(tzinfo=None)
    return dt


def _format_jalali(dt: datetime) -> str:
    if jdatetime is not None:
        jd = jdatetime.datetime.fromgregorian(datetime=dt)
        return f"{jd.year:04d}/{jd.month:02d}/{jd.day:02d}"
    return dt.strftime("%Y-%m-%d")


def _compute_item(raw: Dict[str, Any], now_dt: datetime) -> Dict[str, Any]:
    target_iso = str(raw.get("target_iso") or "")
    created_ts = float(raw.get("created_at") or time.time())
    try:
        target_dt = _parse_target_dt(target_iso)
    except Exception:
        target_dt = now_dt
    target_ts = target_dt.timestamp()
    now_ts = now_dt.timestamp()
    rem_sec = target_ts - now_ts
    expired = rem_sec <= 0
    if expired:
        days, hours, mins = 0, 0, 0
        formatted = "EXPIRED"
        urgency = "expired"
        progress = 100.0
    else:
        total_min = int(rem_sec // 60)
        days, rem_min = divmod(total_min, 1440)
        hours, mins = divmod(rem_min, 60)
        formatted = f"{days}d {hours:02d}h {mins:02d}m" if days > 0 else f"{hours:02d}h {mins:02d}m"
        if days < 3:
            urgency = "danger"
        elif days < 14:
            urgency = "warn"
        else:
            urgency = "normal"
        span = max(60.0, target_ts - created_ts)
        progress = round(max(0.0, min(100.0, ((now_ts - created_ts) / span) * 100.0)), 1)

    return {
        "id": str(raw.get("id") or ""),
        "title": str(raw.get("title") or "")[:64],
        "target_iso": target_dt.isoformat(timespec="minutes"),
        "target_jalali": _format_jalali(target_dt),
        "category": str(raw.get("category") or "general")[:24],
        "remaining_seconds": max(0, int(rem_sec)),
        "days_left": days,
        "hours_left": hours,
        "minutes_left": mins,
        "formatted": formatted,
        "expired": expired,
        "urgency": urgency,
        "progress": progress,
        "created_at": created_ts,
    }


class DeadlinesService:
    def __init__(self, path: str = DEADLINES_PATH) -> None:
        self._path = path
        self._lock = threading.Lock()
        self._items: List[Dict[str, Any]] = self._load()

    def _load(self) -> List[Dict[str, Any]]:
        raw = read_json_safe(self._path, list, backup_corrupt=True)
        if not isinstance(raw, list):
            return []
        return [it for it in raw if isinstance(it, dict) and it.get("id") and it.get("target_iso")]

    def list(self) -> List[Dict[str, Any]]:
        now_dt = datetime.now()
        with self._lock:
            out = [_compute_item(it, now_dt) for it in self._items]
        out.sort(key=lambda x: (x["expired"], x["remaining_seconds"]))
        return out

    def add(self, title: str, target_iso: str, category: str = "general") -> Dict[str, Any]:
        clean_title = (title or "").strip()[:64]
        if not clean_title:
            raise ValueError("عنوان ددلاین خالی است.")
        target_dt = _parse_target_dt(target_iso)
        entry = {
            "id": f"dl-{uuid.uuid4().hex[:8]}",
            "title": clean_title,
            "target_iso": target_dt.isoformat(timespec="minutes"),
            "category": (category or "general").strip()[:24] or "general",
            "created_at": time.time(),
        }
        with self._lock:
            self._items.append(entry)
            self._items = self._items[-32:]
            write_json_atomic(self._path, self._items)
        return _compute_item(entry, datetime.now())

    def delete(self, item_id: str) -> Dict[str, Any]:
        target_id = (item_id or "").strip()
        with self._lock:
            before = len(self._items)
            self._items = [it for it in self._items if it.get("id") != target_id]
            removed = len(self._items) < before
            if removed:
                write_json_atomic(self._path, self._items)
        return {"ok": removed, "id": target_id}
