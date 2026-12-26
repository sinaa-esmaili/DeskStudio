"""Atomic fsync JSON persistence with Windows PermissionError retry & .bak recovery."""

from __future__ import annotations

import json
import os
import shutil
import threading
import time
import uuid
from typing import Any, Callable, TypeVar

T = TypeVar("T")


def write_json_atomic(
    path: str,
    data: Any,
    retries: int = 4,
    retry_delay: float = 0.02,
    indent: int = 2,
) -> None:
    """Atomically write UTF-8 JSON to disk with fsync and Windows replace retries."""
    parent = os.path.dirname(os.path.abspath(path))
    os.makedirs(parent, exist_ok=True)
    tid = threading.get_ident()
    tmp_path = f"{path}.tmp.{os.getpid()}.{tid}.{uuid.uuid4().hex[:8]}"
    payload = json.dumps(data, ensure_ascii=False, indent=indent)
    try:
        with open(tmp_path, "w", encoding="utf-8") as fh:
            fh.write(payload)
            fh.flush()
            try:
                os.fsync(fh.fileno())
            except OSError:
                pass
        last_exc: Exception | None = None
        for attempt in range(max(1, retries)):
            try:
                os.replace(tmp_path, path)
                return
            except PermissionError as exc:
                last_exc = exc
                if attempt + 1 < retries:
                    time.sleep(retry_delay)
        if last_exc is not None:
            raise last_exc
    except Exception:
        try:
            if os.path.exists(tmp_path):
                os.remove(tmp_path)
        except OSError:
            pass
        raise


def read_json_safe(
    path: str,
    default_factory: Callable[[], T],
    backup_corrupt: bool = True,
) -> Any:
    """Load JSON safely; on corruption back up to .bak before returning default."""
    if not os.path.isfile(path):
        return default_factory()
    try:
        with open(path, "r", encoding="utf-8") as fh:
            return json.load(fh)
    except Exception:
        if backup_corrupt:
            try:
                bak_path = f"{path}.bak"
                shutil.copy2(path, bak_path)
            except OSError:
                pass
        return default_factory()
