"""Windows 11 dual-path brightness (DDC/CI + WMI), Caffeine, DND WNF & PC-idle probe."""

from __future__ import annotations

import atexit
import ctypes
import ctypes.wintypes as wintypes
import threading
import time
from typing import Any, Dict, List, Optional, Tuple

from server.adapters.com_worker import com_worker

ES_CONTINUOUS = 0x80000000
ES_SYSTEM_REQUIRED = 0x00000001
ES_DISPLAY_REQUIRED = 0x00000002
CAFFEINE_ON_FLAGS = ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED
CAFFEINE_OFF_FLAGS = ES_CONTINUOUS

VCP_LUMINANCE = 0x10
_WNF_SHEL_QUIET_MOMENT_ID = (0xA3BF1C75, 0x0D83063E)


class _PHYSICAL_MONITOR(ctypes.Structure):
    _fields_ = [
        ("hPhysicalMonitor", wintypes.HANDLE),
        ("szPhysicalMonitorDescription", wintypes.WCHAR * 128),
    ]


class _LASTINPUTINFO(ctypes.Structure):
    _fields_ = [
        ("cbSize", wintypes.UINT),
        ("dwTime", wintypes.DWORD),
    ]


def get_pc_idle_seconds() -> float:
    """Return Windows PC idle duration in seconds via GetLastInputInfo()."""
    try:
        info = _LASTINPUTINFO()
        info.cbSize = ctypes.sizeof(info)
        if not ctypes.windll.user32.GetLastInputInfo(ctypes.byref(info)):
            return 0.0
        kernel32 = ctypes.windll.kernel32
        kernel32.GetTickCount.restype = wintypes.DWORD
        now_tick = int(kernel32.GetTickCount())
        elapsed_ms = (now_tick - int(info.dwTime)) & 0xFFFFFFFF
        return round(elapsed_ms / 1000.0, 2)
    except Exception:
        return 0.0


def query_win11_dnd() -> Dict[str, Any]:
    """Read Windows 11 Do-Not-Disturb state via ntdll.dll!NtQueryWnfStateData."""
    try:
        ntdll = ctypes.windll.ntdll
        state_name = (wintypes.ULONG * 2)(*_WNF_SHEL_QUIET_MOMENT_ID)
        change_stamp = wintypes.ULONG(0)
        buf = (ctypes.c_ubyte * 16)()
        buf_size = wintypes.ULONG(ctypes.sizeof(buf))
        status = int(
            ntdll.NtQueryWnfStateData(
                ctypes.byref(state_name),
                None,
                None,
                ctypes.byref(change_stamp),
                ctypes.byref(buf),
                ctypes.byref(buf_size),
            )
        )
        if status != 0:
            return {"supported": False, "dnd_active": False, "code": -1, "status": status}
        code = int(buf[0]) if buf_size.value > 0 else 0
        return {"supported": True, "dnd_active": bool(code != 0), "code": code, "status": 0}
    except Exception as exc:
        return {"supported": False, "dnd_active": False, "code": -1, "error": str(exc)[:100]}


def _enum_hmonitors() -> List[int]:
    handles: List[int] = []
    MonitorEnumProc = ctypes.WINFUNCTYPE(
        wintypes.BOOL, wintypes.HMONITOR, wintypes.HDC, ctypes.POINTER(wintypes.RECT), wintypes.LPARAM
    )

    def _cb(hmon, _hdc, _lprect, _lparam):
        handles.append(int(hmon))
        return True

    try:
        ctypes.windll.user32.EnumDisplayMonitors(None, None, MonitorEnumProc(_cb), 0)
    except Exception:
        pass
    return handles


def _read_ddcci_brightness() -> Tuple[bool, Optional[int], str]:
    """Read external monitor luminance via dxva2.dll DDC/CI VCP 0x10."""
    try:
        dxva2 = ctypes.windll.dxva2
    except Exception:
        return False, None, ""
    for hmon in _enum_hmonitors():
        count = wintypes.DWORD(0)
        if not dxva2.GetNumberOfPhysicalMonitorsFromHMONITOR(wintypes.HMONITOR(hmon), ctypes.byref(count)):
            continue
        if count.value == 0:
            continue
        arr = (_PHYSICAL_MONITOR * count.value)()
        if not dxva2.GetPhysicalMonitorsFromHMONITOR(wintypes.HMONITOR(hmon), count.value, arr):
            continue
        try:
            for i in range(count.value):
                pm = arr[i]
                pvct = wintypes.DWORD(0)
                cur = wintypes.DWORD(0)
                maxv = wintypes.DWORD(0)
                ok = dxva2.GetVCPFeatureAndVCPFeatureReply(
                    pm.hPhysicalMonitor,
                    ctypes.c_ubyte(VCP_LUMINANCE),
                    ctypes.byref(pvct),
                    ctypes.byref(cur),
                    ctypes.byref(maxv),
                )
                if ok and maxv.value > 0:
                    pct = int(round((float(cur.value) / float(maxv.value)) * 100.0))
                    pct = max(0, min(100, pct))
                    return True, pct, str(pm.szPhysicalMonitorDescription or "External Monitor").strip()
        finally:
            try:
                dxva2.DestroyPhysicalMonitors(count.value, arr)
            except Exception:
                pass
    return False, None, ""


def _write_ddcci_brightness(level_pct: int) -> Tuple[bool, str]:
    """Write external monitor luminance via dxva2.dll DDC/CI VCP 0x10."""
    try:
        dxva2 = ctypes.windll.dxva2
    except Exception:
        return False, ""
    lvl = max(0, min(100, int(level_pct)))
    for hmon in _enum_hmonitors():
        count = wintypes.DWORD(0)
        if not dxva2.GetNumberOfPhysicalMonitorsFromHMONITOR(wintypes.HMONITOR(hmon), ctypes.byref(count)):
            continue
        if count.value == 0:
            continue
        arr = (_PHYSICAL_MONITOR * count.value)()
        if not dxva2.GetPhysicalMonitorsFromHMONITOR(wintypes.HMONITOR(hmon), count.value, arr):
            continue
        try:
            for i in range(count.value):
                pm = arr[i]
                pvct = wintypes.DWORD(0)
                cur = wintypes.DWORD(0)
                maxv = wintypes.DWORD(0)
                ok = dxva2.GetVCPFeatureAndVCPFeatureReply(
                    pm.hPhysicalMonitor,
                    ctypes.c_ubyte(VCP_LUMINANCE),
                    ctypes.byref(pvct),
                    ctypes.byref(cur),
                    ctypes.byref(maxv),
                )
                if ok and maxv.value > 0:
                    raw_val = int(round((lvl / 100.0) * float(maxv.value)))
                    raw_val = max(0, min(int(maxv.value), raw_val))
                    if dxva2.SetVCPFeature(pm.hPhysicalMonitor, ctypes.c_ubyte(VCP_LUMINANCE), wintypes.DWORD(raw_val)):
                        return True, str(pm.szPhysicalMonitorDescription or "External Monitor").strip()
        finally:
            try:
                dxva2.DestroyPhysicalMonitors(count.value, arr)
            except Exception:
                pass
    return False, ""


def _read_wmi_brightness_com() -> Tuple[bool, Optional[int], str]:
    try:
        import comtypes.client  # type: ignore

        loc = comtypes.client.CreateObject("WbemScripting.SWbemLocator")
        svc = loc.ConnectServer(".", r"root\wmi")
        items = svc.ExecQuery("SELECT CurrentBrightness, Levels, InstanceName FROM WmiMonitorBrightness")
        for it in items:
            cur = int(it.Properties_("CurrentBrightness").Value)
            inst = str(it.Properties_("InstanceName").Value or "Internal Display")
            return True, max(0, min(100, cur)), inst
    except Exception:
        pass
    return False, None, ""


def _write_wmi_brightness_com(level_pct: int) -> Tuple[bool, str]:
    try:
        import comtypes.client  # type: ignore

        lvl = max(0, min(100, int(level_pct)))
        loc = comtypes.client.CreateObject("WbemScripting.SWbemLocator")
        svc = loc.ConnectServer(".", r"root\wmi")
        items = svc.ExecQuery("SELECT * FROM WmiMonitorBrightnessMethods")
        for it in items:
            m = it.Methods_("WmiSetBrightness")
            inp = m.InParameters.SpawnInstance_()
            inp.Properties_("Brightness").Value = lvl
            inp.Properties_("Timeout").Value = 0
            it.ExecMethod_("WmiSetBrightness", inp)
            inst = str(it.Properties_("InstanceName").Value or "Internal Display")
            return True, inst
    except Exception:
        pass
    return False, ""


class _CaffeineThread:
    """Dedicated thread owning SetThreadExecutionState (per-thread Windows API)."""

    def __init__(self) -> None:
        self._active = False
        self._lock = threading.Lock()
        self._cmd_event = threading.Event()
        self._stop = False
        self._thread = threading.Thread(target=self._loop, name="v2-caffeine", daemon=True)
        self._thread.start()
        atexit.register(self.release_atexit)

    def _loop(self) -> None:
        last_applied = False
        try:
            while True:
                self._cmd_event.wait(timeout=30.0)
                self._cmd_event.clear()
                with self._lock:
                    want = self._active
                    stopping = self._stop
                if stopping:
                    if last_applied:
                        try:
                            ctypes.windll.kernel32.SetThreadExecutionState(CAFFEINE_OFF_FLAGS)
                        except Exception:
                            pass
                    break
                if want:
                    try:
                        ctypes.windll.kernel32.SetThreadExecutionState(CAFFEINE_ON_FLAGS)
                        last_applied = True
                    except Exception:
                        pass
                elif last_applied:
                    try:
                        ctypes.windll.kernel32.SetThreadExecutionState(CAFFEINE_OFF_FLAGS)
                    except Exception:
                        pass
                    last_applied = False
        finally:
            try:
                ctypes.windll.kernel32.SetThreadExecutionState(CAFFEINE_OFF_FLAGS)
            except Exception:
                pass

    def set(self, enabled: bool) -> bool:
        with self._lock:
            self._active = bool(enabled)
        self._cmd_event.set()
        return self._active

    def get(self) -> bool:
        with self._lock:
            return self._active

    def release_atexit(self) -> None:
        try:
            ctypes.windll.kernel32.SetThreadExecutionState(CAFFEINE_OFF_FLAGS)
        except Exception:
            pass

    def stop(self) -> None:
        with self._lock:
            self._stop = True
            self._active = False
        self._cmd_event.set()
        if self._thread.is_alive() and threading.current_thread() is not self._thread:
            self._thread.join(timeout=1.5)


class PowerDisplayAdapter:
    """Unified brightness (DDC/CI external + WMI internal), Caffeine, DND & PC-idle adapter."""

    def __init__(self, start_thread: bool = True) -> None:
        self._lock = threading.Lock()
        self._last_ddcci_write = 0.0
        self._caffeine: Optional[_CaffeineThread] = _CaffeineThread() if start_thread else None
        self._caffeine_flag = False
        self._cached_brightness: Dict[str, Any] = {
            "supported": False,
            "external": {"supported": False, "level": None, "name": ""},
            "internal": {"supported": False, "level": None, "name": ""},
            "level": None,
        }

    def get_brightness(self) -> Dict[str, Any]:
        ext_ok, ext_lvl, ext_name = _read_ddcci_brightness()
        try:
            int_ok, int_lvl, int_name = com_worker.call(_read_wmi_brightness_com, timeout=3.0)
        except Exception:
            int_ok, int_lvl, int_name = False, None, ""

        primary = ext_lvl if ext_ok else (int_lvl if int_ok else None)
        out = {
            "supported": bool(ext_ok or int_ok),
            "level": primary,
            "external": {"supported": ext_ok, "level": ext_lvl, "name": ext_name},
            "internal": {"supported": int_ok, "level": int_lvl, "name": int_name},
        }
        with self._lock:
            self._cached_brightness = out
        return out

    def set_brightness(self, level: int, target: str = "both") -> Dict[str, Any]:
        lvl = max(0, min(100, int(level)))
        tgt = (target or "both").strip().lower()
        results: Dict[str, Any] = {"ok": False, "level": lvl, "target": tgt}

        if tgt in ("both", "external"):
            now = time.monotonic()
            with self._lock:
                wait_for = max(0.0, 0.12 - (now - self._last_ddcci_write))
                self._last_ddcci_write = now + wait_for
            if wait_for > 0.0:
                time.sleep(wait_for)
            ok_ext, name_ext = _write_ddcci_brightness(lvl)
            results["external"] = {"ok": ok_ext, "name": name_ext}
            if ok_ext:
                results["ok"] = True

        if tgt in ("both", "internal"):
            try:
                ok_int, name_int = com_worker.call(_write_wmi_brightness_com, lvl, timeout=3.5)
            except Exception:
                ok_int, name_int = False, ""
            results["internal"] = {"ok": ok_int, "name": name_int}
            if ok_int:
                results["ok"] = True

        if not results["ok"]:
            results["supported"] = False
        return results

    def get_caffeine(self) -> Dict[str, Any]:
        active = self._caffeine.get() if self._caffeine is not None else self._caffeine_flag
        return {"enabled": bool(active)}

    def set_caffeine(self, enabled: bool) -> Dict[str, Any]:
        if self._caffeine is not None:
            active = self._caffeine.set(enabled)
        else:
            self._caffeine_flag = bool(enabled)
            active = self._caffeine_flag
        return {"ok": True, "enabled": bool(active)}

    def get_dnd(self) -> Dict[str, Any]:
        return query_win11_dnd()

    def get_idle_seconds(self) -> float:
        return get_pc_idle_seconds()

    def get_status(self) -> Dict[str, Any]:
        return {
            "caffeine": self.get_caffeine()["enabled"],
            "dnd": query_win11_dnd(),
            "pc_idle_sec": get_pc_idle_seconds(),
        }

    def stop(self) -> None:
        if self._caffeine is not None:
            self._caffeine.stop()
