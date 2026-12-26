"""Windows 11 audio output enumerator & default endpoint switcher via COM MTA worker."""

from __future__ import annotations

import ctypes
import warnings
from typing import Any, Callable, Dict, List, Optional

from server.adapters.com_worker import com_worker

try:
    import comtypes  # type: ignore
    from comtypes import COMMETHOD, GUID, HRESULT, IUnknown  # type: ignore
except ImportError:
    comtypes = None
    GUID = None
    HRESULT = None
    IUnknown = object
    COMMETHOD = None

try:
    from pycaw.pycaw import AudioUtilities  # type: ignore
except ImportError:
    AudioUtilities = None


def _ipolicy_config_set_default(device_id: str) -> bool:
    """Fallback 14-slot IPolicyConfig::SetDefaultEndpoint across roles 0, 1, 2."""
    if comtypes is None or GUID is None:
        return False
    try:
        from ctypes.wintypes import LPCWSTR

        class IPolicyConfig(IUnknown):  # type: ignore[misc]
            _iid_ = GUID("{F8679F50-850A-41CF-9C72-430F290290C8}")

        IPolicyConfig._methods_ = [
            COMMETHOD([], HRESULT, "GetMixFormat"),
            COMMETHOD([], HRESULT, "GetDeviceFormat"),
            COMMETHOD([], HRESULT, "ResetDeviceFormat"),
            COMMETHOD([], HRESULT, "SetDeviceFormat"),
            COMMETHOD([], HRESULT, "GetProcessingPeriod"),
            COMMETHOD([], HRESULT, "SetProcessingPeriod"),
            COMMETHOD([], HRESULT, "GetShareMode"),
            COMMETHOD([], HRESULT, "SetShareMode"),
            COMMETHOD([], HRESULT, "GetPropertyValue"),
            COMMETHOD([], HRESULT, "SetPropertyValue"),
            COMMETHOD([], HRESULT, "SetDefaultEndpoint", (["in"], LPCWSTR, "wszDeviceId"), (["in"], ctypes.c_uint, "eRole")),
            COMMETHOD([], HRESULT, "SetEndpointVisibility"),
        ]
        clsid = GUID("{870AF99C-171D-4F9E-AF0D-E63DF40C2BC9}")
        policy = comtypes.CoCreateInstance(clsid, interface=IPolicyConfig)
        for role in (0, 1, 2):
            policy.SetDefaultEndpoint(device_id, role)
        return True
    except Exception:
        return False


def _list_outputs_com() -> List[Dict[str, Any]]:
    if AudioUtilities is None:
        return []
    default_id = ""
    try:
        sp = AudioUtilities.GetSpeakers()
        default_id = str(getattr(sp, "id", "") or "")
    except Exception:
        default_id = ""

    outputs: List[Dict[str, Any]] = []
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", UserWarning)
        # data_flow=0 (eRender), device_state=1 (DEVICE_STATE_ACTIVE)
        try:
            devices = AudioUtilities.GetAllDevices(data_flow=0, device_state=1)
        except TypeError:
            devices = AudioUtilities.GetAllDevices()
    for dev in devices or []:
        dev_id = str(getattr(dev, "id", "") or "")
        if not dev_id:
            continue
        state_obj = getattr(dev, "state", None)
        if state_obj is not None and "Active" not in str(state_obj):
            continue
        name = str(getattr(dev, "FriendlyName", "") or dev_id)
        outputs.append({
            "id": dev_id,
            "name": name,
            "is_default": bool(default_id and dev_id == default_id),
        })
    outputs.sort(key=lambda d: (not d["is_default"], d["name"].lower()))
    return outputs


def _set_default_com(device_id: str) -> Dict[str, Any]:
    if AudioUtilities is None:
        return {"ok": False, "error": "pycaw unavailable"}
    if not device_id:
        return {"ok": False, "error": "Empty device id"}
    # Try native pycaw SetDefaultDevice first
    if hasattr(AudioUtilities, "SetDefaultDevice"):
        try:
            AudioUtilities.SetDefaultDevice(device_id)
            return {"ok": True, "device_id": device_id, "method": "pycaw"}
        except Exception as exc:
            first_err = str(exc)
    else:
        first_err = "SetDefaultDevice unavailable"

    if _ipolicy_config_set_default(device_id):
        return {"ok": True, "device_id": device_id, "method": "ipolicyconfig"}
    return {"ok": False, "error": first_err}


class AudioOutputsAdapter:
    """Enumerates active render endpoints and switches Windows default audio output."""

    def __init__(self, on_device_changed: Optional[Callable[[], None]] = None) -> None:
        self._on_device_changed = on_device_changed

    def list_outputs(self) -> List[Dict[str, Any]]:
        try:
            return com_worker.call(_list_outputs_com, timeout=4.0)
        except Exception:
            return []

    def set_default_output(self, device_id: str) -> Dict[str, Any]:
        clean = (device_id or "").strip()
        if not clean:
            return {"ok": False, "error": "شناسه خروجی صوتی خالی است."}
        try:
            res = com_worker.call(_set_default_com, clean, timeout=5.0)
        except Exception as exc:
            return {"ok": False, "error": str(exc)[:160]}
        if res.get("ok") and self._on_device_changed is not None:
            try:
                self._on_device_changed()
            except Exception:
                pass
        return res
