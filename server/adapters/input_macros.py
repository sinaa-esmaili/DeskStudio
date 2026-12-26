"""Full Windows 11 keyboard hotkeys, serialized Win32 SendInput macros, screenshots & actions."""

from __future__ import annotations

import ctypes
import ctypes.wintypes as wintypes
import os
import subprocess
import threading
import time
import webbrowser
from typing import Any, Dict, List

from server.config import SCREENSHOTS_DIR
from server.utils.security import is_blocked_shell_target

INPUT_MOUSE = 0
INPUT_KEYBOARD = 1
MOUSEEVENTF_MOVE = 0x0001
MOUSEEVENTF_WHEEL = 0x0800
KEYEVENTF_EXTENDEDKEY = 0x0001
KEYEVENTF_KEYUP = 0x0002
KEYEVENTF_UNICODE = 0x0004
WM_SYSCOMMAND = 0x0112
SC_MONITORPOWER = 0xF170
HWND_BROADCAST = 0xFFFF

_MAX_SCREENSHOTS = 50
_SENDINPUT_LOCK = threading.Lock()


class MOUSEINPUT(ctypes.Structure):
    _fields_ = [
        ("dx", wintypes.LONG),
        ("dy", wintypes.LONG),
        ("mouseData", wintypes.DWORD),
        ("dwFlags", wintypes.DWORD),
        ("time", wintypes.DWORD),
        ("dwExtraInfo", ctypes.c_size_t),
    ]


class KEYBDINPUT(ctypes.Structure):
    _fields_ = [
        ("wVk", wintypes.WORD),
        ("wScan", wintypes.WORD),
        ("dwFlags", wintypes.DWORD),
        ("time", wintypes.DWORD),
        ("dwExtraInfo", ctypes.c_size_t),
    ]


class HARDWAREINPUT(ctypes.Structure):
    _fields_ = [
        ("uMsg", wintypes.DWORD),
        ("wParamL", wintypes.WORD),
        ("wParamH", wintypes.WORD),
    ]


class INPUT_UNION(ctypes.Union):
    _fields_ = [
        ("mi", MOUSEINPUT),
        ("ki", KEYBDINPUT),
        ("hi", HARDWAREINPUT),
    ]


class INPUT(ctypes.Structure):
    _fields_ = [
        ("type", wintypes.DWORD),
        ("union", INPUT_UNION),
    ]


_user32 = ctypes.windll.user32
_user32.SendInput.argtypes = [wintypes.UINT, ctypes.POINTER(INPUT), ctypes.c_int]
_user32.SendInput.restype = wintypes.UINT
_user32.MapVirtualKeyW.argtypes = [wintypes.UINT, wintypes.UINT]
_user32.MapVirtualKeyW.restype = wintypes.UINT
_user32.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
_user32.PostMessageW.restype = wintypes.BOOL

VK_MAP: Dict[str, int] = {
    "ctrl": 0x11,
    "control": 0x11,
    "alt": 0x12,
    "shift": 0x10,
    "win": 0x5B,
    "super": 0x5B,
    "enter": 0x0D,
    "return": 0x0D,
    "esc": 0x1B,
    "escape": 0x1B,
    "tab": 0x09,
    "space": 0x20,
    "backspace": 0x08,
    "delete": 0x2E,
    "del": 0x2E,
    "insert": 0x2D,
    "ins": 0x2D,
    "home": 0x24,
    "end": 0x23,
    "pgup": 0x21,
    "pgdn": 0x22,
    "left": 0x25,
    "up": 0x26,
    "right": 0x27,
    "down": 0x28,
    "printscreen": 0x2C,
    "prtsc": 0x2C,
    "playpause": 0xB3,
    "next": 0xB0,
    "prev": 0xB1,
    "mute": 0xAD,
    "volup": 0xAF,
    "voldown": 0xAE,
    "-": 0xBD,
    "minus": 0xBD,
    "+": 0xBB,
    "plus": 0xBB,
    "=": 0xBB,
}
for _i in range(1, 13):
    VK_MAP[f"f{_i}"] = 0x6F + _i
for _c in "abcdefghijklmnopqrstuvwxyz":
    VK_MAP[_c] = ord(_c.upper())
for _d in "0123456789":
    VK_MAP[_d] = ord(_d)

_EXTENDED_VKS = frozenset({
    0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28,
    0x2D, 0x2E, 0x5B, 0x5C, 0x2C, 0xB0, 0xB1, 0xB2, 0xB3, 0xAD, 0xAE, 0xAF,
})


def get_input_struct_size() -> int:
    """Return sizeof(INPUT): 40 on 64-bit Windows, 28 on 32-bit."""
    return ctypes.sizeof(INPUT)


def make_vk_input(vk: int, keyup: bool = False) -> INPUT:
    inp = INPUT()
    inp.type = INPUT_KEYBOARD
    flags = KEYEVENTF_KEYUP if keyup else 0
    if vk in _EXTENDED_VKS:
        flags |= KEYEVENTF_EXTENDEDKEY
    scan = int(_user32.MapVirtualKeyW(int(vk), 0)) & 0xFFFF
    inp.union.ki = KEYBDINPUT(
        wVk=vk,
        wScan=scan,
        dwFlags=flags,
        time=0,
        dwExtraInfo=0,
    )
    return inp


def make_unicode_input(ch: str, keyup: bool = False) -> INPUT:
    inp = INPUT()
    inp.type = INPUT_KEYBOARD
    inp.union.ki = KEYBDINPUT(
        wVk=0,
        wScan=ord(ch) & 0xFFFF,
        dwFlags=KEYEVENTF_UNICODE | (KEYEVENTF_KEYUP if keyup else 0),
        time=0,
        dwExtraInfo=0,
    )
    return inp


def make_unicode_inputs(ch: str) -> List[INPUT]:
    """Encode a Unicode character (including astral emoji via UTF-16-LE surrogates)."""
    raw = ch.encode("utf-16-le")
    units = [int.from_bytes(raw[i : i + 2], "little") for i in range(0, len(raw), 2)]
    out: List[INPUT] = []
    for u in units:
        down = INPUT()
        down.type = INPUT_KEYBOARD
        down.union.ki = KEYBDINPUT(wVk=0, wScan=u, dwFlags=KEYEVENTF_UNICODE, time=0, dwExtraInfo=0)
        up = INPUT()
        up.type = INPUT_KEYBOARD
        up.union.ki = KEYBDINPUT(wVk=0, wScan=u, dwFlags=KEYEVENTF_UNICODE | KEYEVENTF_KEYUP, time=0, dwExtraInfo=0)
        out.append(down)
        out.append(up)
    return out


def send_inputs(items: List[INPUT]) -> int:
    if not items:
        return 0
    arr = (INPUT * len(items))(*items)
    with _SENDINPUT_LOCK:
        return int(_user32.SendInput(len(items), arr, ctypes.sizeof(INPUT)))


def send_media_key(vk: int) -> bool:
    """Send a Win32 hardware media key (extended VK) via serialized SendInput."""
    events = [make_vk_input(int(vk), False), make_vk_input(int(vk), True)]
    return send_inputs(events) == len(events)


def _parse_hotkey_combo(combo: str) -> List[str]:
    """Split combo on '+' while preserving literal '-' (e.g. ctrl+-)."""
    raw = (combo or "").strip().lower()
    if not raw:
        return []
    if raw == "-":
        return ["-"]
    if "+" in raw:
        parts = []
        for token in raw.split("+"):
            t = token.strip()
            if t:
                parts.append(t)
        if raw.endswith("+-"):
            pass
        elif raw.endswith("+"):
            parts.append("+")
        return parts
    return [p.strip() for p in raw.split("-") if p.strip()]


def send_hotkey(combo: str) -> Dict[str, Any]:
    parts = _parse_hotkey_combo(combo)
    if not parts:
        return {"ok": False, "error": "Empty hotkey combo"}
    vks: List[int] = []
    for p in parts:
        vk = VK_MAP.get(p)
        if vk is None:
            return {"ok": False, "error": f"Unknown key: {p}"}
        vks.append(vk)
    events = [make_vk_input(vk, False) for vk in vks] + [make_vk_input(vk, True) for vk in reversed(vks)]
    sent = send_inputs(events)
    if sent != len(events):
        return {"ok": False, "error": f"SendInput sent {sent}/{len(events)} (possible UAC/UIPI)", "combo": combo}
    return {"ok": True, "combo": combo, "events": sent}


def _prune_old_screenshots(folder: str, max_keep: int = _MAX_SCREENSHOTS) -> None:
    try:
        files = [
            os.path.join(folder, f)
            for f in os.listdir(folder)
            if f.startswith("shot_") and f.lower().endswith(".png")
        ]
        if len(files) <= max_keep:
            return
        files.sort(key=lambda p: os.path.getmtime(p))
        for old in files[: len(files) - max_keep]:
            try:
                os.remove(old)
            except OSError:
                pass
    except OSError:
        pass


def take_screenshot() -> Dict[str, Any]:
    try:
        from PIL import ImageGrab

        os.makedirs(SCREENSHOTS_DIR, exist_ok=True)
        fname = f"shot_{time.strftime('%Y%m%d_%H%M%S')}.png"
        fpath = os.path.join(SCREENSHOTS_DIR, fname)
        img = ImageGrab.grab(all_screens=True)
        img.save(fpath, "PNG")
        _prune_old_screenshots(SCREENSHOTS_DIR, _MAX_SCREENSHOTS)
        return {"ok": True, "file": fname, "path": fpath, "width": img.width, "height": img.height}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def open_folder(path: str) -> Dict[str, Any]:
    target = os.path.expandvars((path or "").strip())
    if not target:
        return {"ok": False, "error": "Empty folder path"}
    # Reject UNC network paths to prevent SMB/NTLM leakage
    if target.startswith(("\\\\", "//")):
        return {"ok": False, "error": "UNC network paths are blocked"}
    if not os.path.isdir(target):
        return {"ok": False, "error": f"Folder not found: {target}"}
    try:
        os.startfile(target)  # type: ignore[attr-defined]
        return {"ok": True, "target": target}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def launch_app(target: str) -> Dict[str, Any]:
    clean = (target or "").strip()
    if not clean:
        return {"ok": False, "error": "Empty app target"}
    if clean.startswith(("\\\\", "//")):
        return {"ok": False, "error": "UNC network paths are blocked"}
    if is_blocked_shell_target(clean):
        return {"ok": False, "error": f"Target blocked by security policy: {clean}"}
    try:
        if os.path.exists(clean):
            os.startfile(clean)  # type: ignore[attr-defined]
        else:
            subprocess.Popen([clean], shell=False)
        return {"ok": True, "target": clean}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def lock_workstation() -> Dict[str, Any]:
    try:
        _user32.LockWorkStation()
        return {"ok": True, "action": "lock_pc"}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def monitor_off() -> Dict[str, Any]:
    try:
        _user32.PostMessageW(HWND_BROADCAST, WM_SYSCOMMAND, SC_MONITORPOWER, 2)
        return {"ok": True, "action": "monitor_off"}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def make_mouse_wheel_input(delta: int) -> INPUT:
    inp = INPUT()
    inp.type = INPUT_MOUSE
    inp.union.mi = MOUSEINPUT(
        dx=0,
        dy=0,
        mouseData=int(delta) & 0xFFFFFFFF,
        dwFlags=MOUSEEVENTF_WHEEL,
        time=0,
        dwExtraInfo=0,
    )
    return inp


def make_mouse_move_input(dx: int, dy: int) -> INPUT:
    inp = INPUT()
    inp.type = INPUT_MOUSE
    inp.union.mi = MOUSEINPUT(
        dx=int(dx),
        dy=int(dy),
        mouseData=0,
        dwFlags=MOUSEEVENTF_MOVE,
        time=0,
        dwExtraInfo=0,
    )
    return inp


def scroll_mouse(steps: int = 3) -> Dict[str, Any]:
    bounded = max(-10, min(10, int(steps)))
    sent = send_inputs([make_mouse_wheel_input(bounded * 120)])
    return {"ok": sent == 1, "action": "scroll", "steps": bounded}


def nudge_mouse() -> Dict[str, Any]:
    events = [make_mouse_move_input(1, 0), make_mouse_move_input(-1, 0)]
    sent = send_inputs(events)
    return {"ok": sent == len(events), "action": "wake_screen", "events": sent}


def open_url(url: str) -> Dict[str, Any]:
    clean = (url or "").strip()
    if not clean.startswith(("http://", "https://")):
        return {"ok": False, "error": "Only http:// and https:// URLs are allowed"}
    webbrowser.open(clean)
    return {"ok": True, "target": clean}
