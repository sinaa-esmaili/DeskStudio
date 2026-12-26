"""Macro action dispatcher with hotkey debounce, multi sleep cap & Wave 2 Win11 actions."""

from __future__ import annotations

import threading
import time
from typing import Any, Dict, List

from server.adapters import input_macros
from server.adapters.antigravity_monitor import send_remote_command

_DEBOUNCE_LOCK = threading.Lock()
_LAST_HOTKEY_TS: Dict[str, float] = {}
_HOTKEY_DEBOUNCE_SEC = 0.30
_MULTI_MAX_SLEEP_MS = 5000


def parse_multi_steps(spec: str, max_steps: int = 10) -> List[tuple[str, str]]:
    """Parse semicolon/newline-separated multi-action steps into (action, target) pairs."""
    raw_items = [s.strip() for s in (spec or "").replace("\n", ";").split(";") if s.strip()]
    steps: List[tuple[str, str]] = []
    for item in raw_items[:max_steps]:
        if ":" in item:
            act, tgt = item.split(":", 1)
            steps.append((act.strip().lower(), tgt.strip()))
        else:
            steps.append((item.strip().lower(), ""))
    return steps


def dispatch_macro(action: str, target: str, services, _allow_multi: bool = True) -> Dict[str, Any]:
    act = (action or "").strip().lower()
    tgt = (target or "").strip()

    if act == "multi":
        if not _allow_multi:
            return {"ok": False, "error": "بازگشت تو در تو در multi مجاز نیست."}
        steps = parse_multi_steps(tgt)
        if not steps:
            return {"ok": False, "error": "لیست دستورات multi خالی است."}
        results: List[Dict[str, Any]] = []
        all_ok = True
        total_wait_ms = 0
        for sub_act, sub_tgt in steps:
            if sub_act == "wait":
                try:
                    ms = max(0, min(3000, int(sub_tgt or "150")))
                except ValueError:
                    ms = 150
                remaining_budget = max(0, _MULTI_MAX_SLEEP_MS - total_wait_ms)
                ms = min(ms, remaining_budget)
                total_wait_ms += ms
                if ms > 0:
                    time.sleep(ms / 1000.0)
                results.append({"ok": True, "action": "wait", "ms": ms})
            else:
                res = dispatch_macro(sub_act, sub_tgt, services, _allow_multi=False)
                if not res.get("ok"):
                    all_ok = False
                results.append(res)
        return {"ok": all_ok, "action": "multi", "steps": results}

    if act == "hotkey":
        now = time.monotonic()
        key = tgt.lower()
        with _DEBOUNCE_LOCK:
            last = _LAST_HOTKEY_TS.get(key, 0.0)
            if (now - last) < _HOTKEY_DEBOUNCE_SEC:
                return {"ok": True, "action": "hotkey", "combo": tgt, "debounced": True}
            _LAST_HOTKEY_TS[key] = now
        return input_macros.send_hotkey(tgt)

    if act == "media":
        return services.media.control(tgt or "play_pause")
    if act == "volume_up":
        return services.media.control("volume_up")
    if act == "volume_down":
        return services.media.control("volume_down")
    if act == "volume_mute":
        return services.media.control("mute")
    if act == "mic_mute":
        return services.media.toggle_mic_mute()
    if act == "audio_output":
        return services.audio_outputs.set_default_output(tgt)
    if act == "brightness":
        try:
            lvl = max(0, min(100, int(tgt)))
        except ValueError:
            return {"ok": False, "error": "مقدار روشنایی نامعتبر است."}
        return services.power_display.set_brightness(lvl)
    if act == "caffeine":
        if tgt in ("on", "1", "true"):
            return services.power_display.set_caffeine(True)
        if tgt in ("off", "0", "false"):
            return services.power_display.set_caffeine(False)
        cur = services.power_display.get_caffeine().get("enabled", False)
        return services.power_display.set_caffeine(not cur)
    if act == "focus_mode":
        services.power_display.set_caffeine(True)
        pomo = services.pomodoro.action("start")
        return {"ok": True, "action": "focus_mode", "caffeine": True, "pomodoro": pomo}
    if act == "text":
        return send_remote_command("text", tgt)
    if act == "antigravity_key":
        return send_remote_command(tgt or "enter")
    if act == "app":
        return input_macros.launch_app(tgt)
    if act == "folder":
        return input_macros.open_folder(tgt)
    if act == "url":
        return input_macros.open_url(tgt)
    if act == "screenshot":
        return input_macros.take_screenshot()
    if act == "lock_pc":
        return input_macros.lock_workstation()
    if act == "monitor_off":
        return input_macros.monitor_off()
    if act == "scroll_up":
        return input_macros.scroll_mouse(3)
    if act == "scroll_down":
        return input_macros.scroll_mouse(-3)
    if act == "wake_screen":
        return input_macros.nudge_mouse()
    if act == "skill_pack":
        return services.workbench.switch_skill_pack(tgt)
    if act == "mcp_profile":
        return services.workbench.switch_mcp_profile(tgt)
    return {"ok": False, "error": f"اکشن ناشناخته: {act}"}
