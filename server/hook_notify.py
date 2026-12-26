"""Official Antigravity hook handler — logs event locally, outputs {}, exits 0."""

from __future__ import annotations

import json
import os
import sys
import time
import urllib.request

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_EVENTS_FILE = os.path.join(BASE_DIR, "data", "antigravity_events.jsonl")
EVENTS_FILE = os.environ.get("DESK_STUDIO_EVENTS_FILE") or DEFAULT_EVENTS_FILE


def main() -> None:
    try:
        raw = sys.stdin.read()
        payload = json.loads(raw) if raw.strip() else {}
        if not isinstance(payload, dict):
            payload = {"raw": str(payload)[:200]}
    except Exception:
        payload = {"event": "hook"}

    payload.setdefault("ts", time.time())
    try:
        os.makedirs(os.path.dirname(EVENTS_FILE), exist_ok=True)
        with open(EVENTS_FILE, "a", encoding="utf-8") as fh:
            fh.write(json.dumps(payload, ensure_ascii=False) + "\n")
    except Exception:
        pass

    if os.environ.get("DESK_STUDIO_NO_HTTP") != "1":
        try:
            req = urllib.request.Request(
                "http://127.0.0.1:8765/api/antigravity/hook",
                data=json.dumps(payload).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            urllib.request.urlopen(req, timeout=0.35).read()
        except Exception:
            pass

    sys.stdout.write("{}\n")
    sys.stdout.flush()
    sys.exit(0)


if __name__ == "__main__":
    main()
