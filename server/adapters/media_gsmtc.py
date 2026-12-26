"""Windows 11 GSMTC live media player + pycaw master, mic & per-app audio mixer."""

from __future__ import annotations

import asyncio
import colorsys
import ctypes
import hashlib
import io
import json
import math
import subprocess
import threading
import time
import winreg
from typing import Any, Dict, List, Optional, Tuple

from server.adapters.com_worker import com_worker
from server.adapters.input_macros import send_media_key

try:
    from ctypes import POINTER, cast

    import comtypes  # type: ignore
    from pycaw.pycaw import AudioUtilities, IAudioEndpointVolume  # type: ignore
except ImportError:
    comtypes = None
    AudioUtilities = None
    IAudioEndpointVolume = None
    POINTER = None
    cast = None

_HAS_WINRT = False
try:
    from winrt.windows.media.control import GlobalSystemMediaTransportControlsSessionManager as MediaManager  # type: ignore
    from winrt.windows.media.control import GlobalSystemMediaTransportControlsSessionPlaybackStatus as PlaybackStatus
    from winrt.windows.storage.streams import Buffer, DataReader, InputStreamOptions  # type: ignore

    _HAS_WINRT = True
except Exception:
    _HAS_WINRT = False

VK_MEDIA_NEXT_TRACK = 0xB0
VK_MEDIA_PREV_TRACK = 0xB1
VK_MEDIA_STOP = 0xB2
VK_MEDIA_PLAY_PAUSE = 0xB3
VK_VOLUME_MUTE = 0xAD
KEYEVENTF_KEYUP = 0x0002

_MEDIA_VK_MAP: Dict[str, int] = {
    "play_pause": VK_MEDIA_PLAY_PAUSE,
    "play": VK_MEDIA_PLAY_PAUSE,
    "pause": VK_MEDIA_PLAY_PAUSE,
    "toggle": VK_MEDIA_PLAY_PAUSE,
    "next": VK_MEDIA_NEXT_TRACK,
    "prev": VK_MEDIA_PREV_TRACK,
    "previous": VK_MEDIA_PREV_TRACK,
    "stop": VK_MEDIA_STOP,
}

_MIC_CONSENT_PATH = r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone"


def _send_vk(vk: int) -> None:
    try:
        ctypes.windll.user32.keybd_event(vk, 0, 0, 0)
        ctypes.windll.user32.keybd_event(vk, 0, KEYEVENTF_KEYUP, 0)
    except Exception:
        pass


def _fallback_hid_media_key(act: str) -> bool:
    vk = _MEDIA_VK_MAP.get(act)
    if vk is None:
        return False
    try:
        send_media_key(vk)
    except Exception:
        _send_vk(vk)
    return True


def extract_oled_accent(image_bytes: bytes) -> str:
    """Pick dominant vivid pixel from cover art, clamped for OLED contrast (#RRGGBB)."""
    if not image_bytes:
        return ""
    try:
        from PIL import Image

        with Image.open(io.BytesIO(image_bytes)) as img:
            small = img.convert("RGB").resize((24, 24))
            raw_pixels = (
                small.get_flattened_data()
                if hasattr(small, "get_flattened_data")
                else small.getdata()
            )
            pixels = list(raw_pixels)
        best_score = -1.0
        best_rgb = (245, 166, 35)
        for r, g, b in pixels:
            rf, gf, bf = r / 255.0, g / 255.0, b / 255.0
            _h, s, v = colorsys.rgb_to_hsv(rf, gf, bf)
            if v < 0.18 or s < 0.15:
                continue
            score = s * 1.4 + v * 0.6
            if score > best_score:
                best_score = score
                best_rgb = (r, g, b)
        if best_score < 0:
            return ""
        h, s, v = colorsys.rgb_to_hsv(best_rgb[0] / 255.0, best_rgb[1] / 255.0, best_rgb[2] / 255.0)
        s = max(0.55, min(0.85, s))
        v = max(0.72, min(0.96, v))
        nr, ng, nb = colorsys.hsv_to_rgb(h, s, v)
        return f"#{int(round(nr * 255)):02X}{int(round(ng * 255)):02X}{int(round(nb * 255)):02X}"
    except Exception:
        return ""


def _transcode_art_jpeg(raw_bytes: bytes, max_dim: int = 320) -> Tuple[bytes, str]:
    """Transcode album art once to lightweight 320x320 JPEG for fast Galaxy J5 transfer."""
    if not raw_bytes:
        return b"", "image/jpeg"
    try:
        from PIL import Image

        with Image.open(io.BytesIO(raw_bytes)) as img:
            img = img.convert("RGB")
            img.thumbnail((max_dim, max_dim))
            buf = io.BytesIO()
            img.save(buf, format="JPEG", quality=82, optimize=True)
            return buf.getvalue(), "image/jpeg"
    except Exception:
        mime = "image/png" if raw_bytes[:4] == b"\x89PNG" else "image/jpeg"
        return raw_bytes, mime


def _check_mic_in_use() -> Tuple[bool, List[str]]:
    """Inspect Win11 CapabilityAccessManager microphone registry for active apps."""
    apps: List[str] = []
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, _MIC_CONSENT_PATH) as root:
            idx = 0
            while True:
                try:
                    sub_name = winreg.EnumKey(root, idx)
                    idx += 1
                except OSError:
                    break
                if sub_name == "NonPackaged":
                    try:
                        with winreg.OpenKey(root, sub_name) as np_key:
                            j = 0
                            while True:
                                try:
                                    app_key_name = winreg.EnumKey(np_key, j)
                                    j += 1
                                except OSError:
                                    break
                                try:
                                    with winreg.OpenKey(np_key, app_key_name) as ak:
                                        val, _ = winreg.QueryValueEx(ak, "LastUsedTimeStop")
                                        if int(val) == 0:
                                            label = app_key_name.split("#")[-1].replace(".exe", "")
                                            apps.append(label[:32])
                                except OSError:
                                    continue
                    except OSError:
                        pass
                else:
                    try:
                        with winreg.OpenKey(root, sub_name) as sk:
                            val, _ = winreg.QueryValueEx(sk, "LastUsedTimeStop")
                            if int(val) == 0:
                                apps.append(sub_name.split("_")[0][:32])
                    except OSError:
                        continue
    except Exception:
        pass
    return bool(apps), apps[:5]


def _get_endpoint_volume():
    if AudioUtilities is None:
        return None
    try:
        speakers = AudioUtilities.GetSpeakers()
        if hasattr(speakers, "EndpointVolume"):
            return speakers.EndpointVolume
        if hasattr(speakers, "Activate") and IAudioEndpointVolume is not None and comtypes is not None:
            iface = speakers.Activate(IAudioEndpointVolume._iid_, comtypes.CLSCTX_ALL, None)
            return cast(iface, POINTER(IAudioEndpointVolume))
    except Exception:
        return None
    return None


def _get_mic_volume():
    if AudioUtilities is None:
        return None
    try:
        mic = AudioUtilities.GetMicrophone()
        if mic is not None and hasattr(mic, "EndpointVolume"):
            return mic.EndpointVolume
        if mic is not None and hasattr(mic, "Activate") and IAudioEndpointVolume is not None and comtypes is not None:
            iface = mic.Activate(IAudioEndpointVolume._iid_, comtypes.CLSCTX_ALL, None)
            return cast(iface, POINTER(IAudioEndpointVolume))
    except Exception:
        return None
    return None


def _validate_volume_level(level: Any) -> float:
    if isinstance(level, bool):
        raise ValueError("Volume level must be a finite number between 0.0 and 1.0")
    val = float(level)
    if not math.isfinite(val):
        raise ValueError("Volume level must be a finite number between 0.0 and 1.0")
    return max(0.0, min(1.0, val))


def _poll_volume_com() -> Tuple[Optional[float], Optional[bool], Optional[bool]]:
    level = None
    muted = None
    mic_muted = None
    vol = _get_endpoint_volume()
    mic = _get_mic_volume()
    if vol is not None:
        try:
            level = round(max(0.0, min(1.0, float(vol.GetMasterVolumeLevelScalar()))), 2)
            muted = bool(vol.GetMute())
        except Exception:
            pass
    if mic is not None:
        try:
            mic_muted = bool(mic.GetMute())
        except Exception:
            pass
    del vol, mic
    return level, muted, mic_muted


def _set_volume_com(clamped: float) -> bool:
    vol = _get_endpoint_volume()
    ok = False
    if vol is not None:
        try:
            vol.SetMasterVolumeLevelScalar(clamped, None)
            if clamped > 0.01:
                vol.SetMute(0, None)
            ok = True
        except Exception:
            pass
    del vol
    return ok


def _toggle_mute_com() -> Optional[bool]:
    vol = _get_endpoint_volume()
    if vol is not None:
        try:
            cur = bool(vol.GetMute())
            vol.SetMute(0 if cur else 1, None)
            del vol
            return not cur
        except Exception:
            pass
    del vol
    return None


def _toggle_mic_mute_com() -> Tuple[bool, Optional[bool], str]:
    mic = _get_mic_volume()
    if mic is not None:
        try:
            cur = bool(mic.GetMute())
            mic.SetMute(0 if cur else 1, None)
            del mic
            return True, not cur, ""
        except Exception as exc:
            del mic
            return False, None, str(exc)
    del mic
    return False, None, "میکروفون در دسترس نیست."


def _get_audio_sessions_com() -> List[Dict[str, Any]]:
    if AudioUtilities is None:
        return []
    results: List[Dict[str, Any]] = []
    seen_pids = set()
    try:
        sessions = AudioUtilities.GetAllSessions()
        for sess in sessions:
            proc = getattr(sess, "Process", None)
            if proc is None:
                continue
            pid = int(getattr(proc, "pid", 0))
            if not pid or pid in seen_pids:
                continue
            seen_pids.add(pid)
            name = str(getattr(proc, "name", lambda: "")() or "")
            if not name:
                continue
            sv = getattr(sess, "SimpleAudioVolume", None)
            if sv is None:
                continue
            try:
                vol = round(float(sv.GetMasterVolume()), 2)
                muted = bool(sv.GetMute())
            except Exception:
                continue
            display = name.replace(".exe", "").replace(".EXE", "")
            results.append({
                "pid": pid,
                "name": display,
                "process": name,
                "volume": max(0.0, min(1.0, vol)),
                "muted": muted,
            })
        del sessions
    except Exception:
        return []
    results.sort(key=lambda x: x["name"].lower())
    return results


def _set_app_volume_com(pid: int, clamped: float) -> Dict[str, Any]:
    if AudioUtilities is None:
        return {"ok": False, "error": "pycaw unavailable"}
    try:
        sessions = AudioUtilities.GetAllSessions()
        for sess in sessions:
            proc = getattr(sess, "Process", None)
            if proc is not None and int(proc.pid) == int(pid):
                sv = sess.SimpleAudioVolume
                sv.SetMasterVolume(clamped, None)
                if clamped > 0.01:
                    sv.SetMute(0, None)
                del sessions
                return {"ok": True, "pid": pid, "volume": round(clamped, 2)}
        del sessions
    except Exception as exc:
        return {"ok": False, "error": str(exc)}
    return {"ok": False, "error": f"Audio session {pid} not found"}


def _toggle_app_mute_com(pid: int) -> Dict[str, Any]:
    if AudioUtilities is None:
        return {"ok": False, "error": "pycaw unavailable"}
    try:
        sessions = AudioUtilities.GetAllSessions()
        for sess in sessions:
            proc = getattr(sess, "Process", None)
            if proc is not None and int(proc.pid) == int(pid):
                sv = sess.SimpleAudioVolume
                cur = bool(sv.GetMute())
                sv.SetMute(0 if cur else 1, None)
                del sessions
                return {"ok": True, "pid": pid, "muted": not cur}
        del sessions
    except Exception as exc:
        return {"ok": False, "error": str(exc)}
    return {"ok": False, "error": f"Audio session {pid} not found"}


class MediaGSMTCAdapter:
    """Real Windows GSMTC Now Playing + timeline seek + pycaw mixer + Mic-On-Air."""

    def __init__(self, interval: float = 1.2, start_thread: bool = True) -> None:
        self._interval = interval
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self.backend_mode = "winrt" if _HAS_WINRT else "powershell-fallback"
        self._art_bytes: bytes = b""
        self._art_mime: str = "image/jpeg"
        self._art_hash: str = ""
        self._art_accent: str = ""
        self._last_track_key: Tuple[str, str, str, str] = ("", "", "", "")
        self._winrt_mgr: Any = None
        self._winrt_loop: Optional[asyncio.AbstractEventLoop] = None
        self._data: Dict[str, Any] = {
            "title": "",
            "artist": "",
            "album": "",
            "status": "idle",
            "app_id": "",
            "art_hash": "",
            "art_accent": "",
            "has_art": False,
            "position_sec": 0.0,
            "duration_sec": 0.0,
            "timeline_updated_at": 0.0,
            "can_seek": False,
            "volume": 0.5,
            "muted": False,
            "mic_muted": False,
            "mic_in_use": False,
            "mic_apps": [],
            "backend": self.backend_mode,
            "updated_at": time.time(),
        }
        self._thread: Optional[threading.Thread] = None
        if start_thread:
            self.start()

    def start(self) -> None:
        if self._thread is not None and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._loop, name="v2-media-gsmtc", daemon=True)
        self._thread.start()

    def _poll_volume(self) -> None:
        try:
            level, muted, mic_muted = com_worker.call(_poll_volume_com, timeout=3.0)
        except Exception:
            level, muted, mic_muted = None, None, None
        mic_in_use, mic_apps = _check_mic_in_use()
        with self._lock:
            if level is not None:
                self._data["volume"] = level
            if muted is not None:
                self._data["muted"] = muted
            if mic_muted is not None:
                self._data["mic_muted"] = mic_muted
            self._data["mic_in_use"] = mic_in_use
            self._data["mic_apps"] = mic_apps

    def set_volume(self, level: float) -> Dict[str, Any]:
        clamped = _validate_volume_level(level)
        try:
            com_worker.call(_set_volume_com, clamped, timeout=3.0)
        except Exception:
            pass
        with self._lock:
            self._data["volume"] = round(clamped, 2)
            if clamped > 0.01:
                self._data["muted"] = False
            return dict(self._data)

    def step_volume(self, delta: float) -> Dict[str, Any]:
        cur = self.get().get("volume", 0.5)
        return self.set_volume(float(cur) + float(delta))

    def toggle_mute(self) -> Dict[str, Any]:
        try:
            res = com_worker.call(_toggle_mute_com, timeout=3.0)
        except Exception:
            res = None
        if res is not None:
            with self._lock:
                self._data["muted"] = bool(res)
                return dict(self._data)
        _send_vk(VK_VOLUME_MUTE)
        return self.get()

    def toggle_mic_mute(self) -> Dict[str, Any]:
        try:
            ok, mic_muted, err = com_worker.call(_toggle_mic_mute_com, timeout=3.0)
        except Exception as exc:
            return {"ok": False, "error": str(exc)}
        if not ok:
            return {"ok": False, "error": err}
        with self._lock:
            self._data["mic_muted"] = bool(mic_muted)
            return {"ok": True, "mic_muted": bool(mic_muted), "media": dict(self._data)}

    def get_audio_sessions(self) -> List[Dict[str, Any]]:
        try:
            return com_worker.call(_get_audio_sessions_com, timeout=4.0)
        except Exception:
            return []

    def set_app_volume(self, pid: int, level: float) -> Dict[str, Any]:
        clamped = _validate_volume_level(level)
        try:
            return com_worker.call(_set_app_volume_com, int(pid), clamped, timeout=4.0)
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def toggle_app_mute(self, pid: int) -> Dict[str, Any]:
        try:
            return com_worker.call(_toggle_app_mute_com, int(pid), timeout=4.0)
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    async def _get_mgr_async(self):
        if self._winrt_mgr is None:
            self._winrt_mgr = await asyncio.wait_for(MediaManager.request_async(), timeout=1.5)
        return self._winrt_mgr

    async def _poll_winrt_async(self) -> Optional[Dict[str, Any]]:
        mgr = await self._get_mgr_async()
        session = mgr.get_current_session()
        if session is None:
            self._last_track_key = ("", "", "", "")
            return {
                "title": "", "artist": "", "album": "", "status": "idle", "app_id": "",
                "art_bytes": None, "track_changed": True,
                "position_sec": 0.0, "duration_sec": 0.0, "can_seek": False,
            }
        info = await asyncio.wait_for(session.try_get_media_properties_async(), timeout=1.5)
        pb = session.get_playback_info()
        st_code = pb.playback_status if pb else None
        status_map = {
            PlaybackStatus.PLAYING: "playing",
            PlaybackStatus.PAUSED: "paused",
            PlaybackStatus.STOPPED: "stopped",
        }
        status = status_map.get(st_code, "idle")
        title = (info.title or "").strip() if info else ""
        artist = (info.artist or "").strip() if info else ""
        album = (info.album_title or "").strip() if info else ""
        app_id = str(session.source_app_user_model_id or "")

        pos_sec = 0.0
        dur_sec = 0.0
        can_seek = False
        try:
            tl = session.get_timeline_properties()
            if tl is not None:
                pos_sec = max(0.0, float(tl.position.total_seconds()))
                end_sec = max(0.0, float(tl.end_time.total_seconds()))
                start_sec = max(0.0, float(tl.start_time.total_seconds()))
                dur_sec = max(0.0, end_sec - start_sec)
                if dur_sec > 0:
                    pos_sec = min(pos_sec, dur_sec)
            controls = pb.controls if pb else None
            can_seek = bool(controls and controls.is_playback_position_enabled)
        except Exception:
            pass

        track_key = (title, artist, album, app_id)
        track_changed = track_key != self._last_track_key
        art_bytes: Optional[bytes] = None
        if track_changed:
            self._last_track_key = track_key
            art_bytes = b""
            if info and info.thumbnail:
                stream = None
                try:
                    stream = await asyncio.wait_for(info.thumbnail.open_read_async(), timeout=1.5)
                    size = int(stream.size)
                    if 0 < size <= 4 * 1024 * 1024:
                        buf = Buffer(size)
                        await asyncio.wait_for(stream.read_async(buf, size, InputStreamOptions.NONE), timeout=1.5)
                        reader = DataReader.from_buffer(buf)
                        raw = bytearray(size)
                        reader.read_bytes(raw)
                        art_bytes = bytes(raw)
                except Exception:
                    art_bytes = b""
                finally:
                    if stream is not None:
                        try:
                            stream.close()
                        except Exception:
                            pass

        return {
            "title": title,
            "artist": artist,
            "album": album,
            "status": status,
            "app_id": app_id,
            "art_bytes": art_bytes,
            "track_changed": track_changed,
            "position_sec": round(pos_sec, 2),
            "duration_sec": round(dur_sec, 2),
            "can_seek": can_seek,
        }

    def _poll_powershell_fallback(self) -> Optional[Dict[str, Any]]:
        ps_script = (
            "$ErrorActionPreference='SilentlyContinue';"
            "Add-Type -AssemblyName System.Runtime.WindowsRuntime;"
            "$asTask=([System.WindowsRuntimeSystemExtensions].GetMethods()|Where-Object{$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'})[0];"
            "function Await($op,$t){$net=$asTask.MakeGenericMethod($t).Invoke($null,@($op));$net.Wait(-1)|Out-Null;$net.Result};"
            "[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]|Out-Null;"
            "$m=Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]);"
            "$s=$m.GetCurrentSession();"
            "if(-not $s){Write-Output '{\"status\":\"idle\"}';exit 0};"
            "$p=Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]);"
            "$st=$s.GetPlaybackInfo().PlaybackStatus.ToString().ToLower();"
            "@{title=$p.Title;artist=$p.Artist;album=$p.AlbumTitle;status=$st;app_id=$s.SourceAppUserModelId}|ConvertTo-Json -Compress"
        )
        try:
            proc = subprocess.run(
                ["powershell", "-NoProfile", "-WindowStyle", "Hidden", "-Command", ps_script],
                capture_output=True,
                text=True,
                timeout=4,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            if proc.returncode == 0 and proc.stdout.strip():
                obj = json.loads(proc.stdout.strip())
                return {
                    "title": str(obj.get("title") or ""),
                    "artist": str(obj.get("artist") or ""),
                    "album": str(obj.get("album") or ""),
                    "status": str(obj.get("status") or "idle"),
                    "app_id": str(obj.get("app_id") or ""),
                    "art_bytes": None,
                    "track_changed": False,
                    "position_sec": 0.0,
                    "duration_sec": 0.0,
                    "can_seek": False,
                }
        except Exception:
            pass
        return None

    def _apply_sample(self, sample: Dict[str, Any]) -> None:
        track_changed = bool(sample.get("track_changed"))
        art_raw = sample.get("art_bytes")
        new_hash = self._art_hash
        new_bytes = self._art_bytes
        new_mime = self._art_mime
        new_accent = self._art_accent

        if art_raw is not None:
            if art_raw:
                cand_hash = hashlib.sha1(art_raw).hexdigest()[:12]
                if cand_hash != self._art_hash:
                    new_bytes, new_mime = _transcode_art_jpeg(art_raw, 320)
                    new_hash = cand_hash
                    new_accent = extract_oled_accent(new_bytes)
            elif track_changed or sample.get("status") == "idle":
                new_bytes = b""
                new_hash = ""
                new_accent = ""
        elif sample.get("status") == "idle":
            new_bytes = b""
            new_hash = ""
            new_accent = ""

        now = time.time()
        with self._lock:
            self._art_bytes = new_bytes
            self._art_mime = new_mime
            self._art_hash = new_hash
            self._art_accent = new_accent
            self._data["title"] = sample.get("title", "")
            self._data["artist"] = sample.get("artist", "")
            self._data["album"] = sample.get("album", "")
            self._data["status"] = sample.get("status", "idle")
            self._data["app_id"] = sample.get("app_id", "")
            self._data["art_hash"] = new_hash
            self._data["art_accent"] = new_accent
            self._data["has_art"] = bool(new_bytes)
            self._data["position_sec"] = float(sample.get("position_sec", 0.0))
            self._data["duration_sec"] = float(sample.get("duration_sec", 0.0))
            self._data["can_seek"] = bool(sample.get("can_seek", False))
            self._data["timeline_updated_at"] = now
            self._data["updated_at"] = now

    def _loop(self) -> None:
        loop: Optional[asyncio.AbstractEventLoop] = None
        if _HAS_WINRT:
            loop = asyncio.new_event_loop()
            asyncio.set_event_loop(loop)
            self._winrt_loop = loop
        tick = 0
        try:
            while not self._stop.is_set():
                try:
                    sample = None
                    if _HAS_WINRT and loop is not None:
                        sample = loop.run_until_complete(self._poll_winrt_async())
                    elif tick % 3 == 0:
                        sample = self._poll_powershell_fallback()
                    if sample is not None:
                        self._apply_sample(sample)
                    if tick % 2 == 0:
                        self._poll_volume()
                except Exception:
                    self._winrt_mgr = None
                tick += 1
                self._stop.wait(self._interval)
        finally:
            self._winrt_loop = None
            self._winrt_mgr = None
            if loop is not None:
                try:
                    loop.close()
                except Exception:
                    pass

    async def _control_winrt_async(self, act: str) -> bool:
        mgr = await asyncio.wait_for(MediaManager.request_async(), timeout=1.5)
        session = mgr.get_current_session()
        if session is None:
            return False
        if act in ("play_pause", "play", "pause", "toggle"):
            return bool(await asyncio.wait_for(session.try_toggle_play_pause_async(), timeout=1.5))
        if act == "next":
            return bool(await asyncio.wait_for(session.try_skip_next_async(), timeout=1.5))
        if act in ("prev", "previous"):
            return bool(await asyncio.wait_for(session.try_skip_previous_async(), timeout=1.5))
        if act == "stop":
            return bool(await asyncio.wait_for(session.try_stop_async(), timeout=1.5))
        return False

    async def _seek_winrt_async(self, position_sec: float) -> bool:
        mgr = await asyncio.wait_for(MediaManager.request_async(), timeout=1.5)
        session = mgr.get_current_session()
        if session is None:
            return False
        ticks = int(max(0.0, float(position_sec)) * 10_000_000)
        return bool(await session.try_change_playback_position_async(ticks))

    def seek(self, position_sec: float) -> Dict[str, Any]:
        pos = float(position_sec)
        if not math.isfinite(pos) or pos < 0.0:
            return {"ok": False, "error": "Invalid seek position"}
        dur = float(self.get().get("duration_sec") or 0.0)
        if dur > 0.0:
            pos = min(pos, dur)
        done = False
        if _HAS_WINRT:
            try:
                done = asyncio.run(self._seek_winrt_async(pos))
            except Exception:
                done = False
        if done:
            with self._lock:
                self._data["position_sec"] = round(pos, 2)
                self._data["timeline_updated_at"] = time.time()
        return {"ok": done, "position_sec": round(pos, 2), "media": self.get()}

    def control(self, act: str) -> Dict[str, Any]:
        act = (act or "").strip().lower()
        if act == "mute":
            return {"ok": True, "action": "mute", "media": self.toggle_mute()}
        if act == "mic_mute":
            return self.toggle_mic_mute()
        if act == "volume_up":
            return {"ok": True, "action": act, "media": self.step_volume(0.05)}
        if act == "volume_down":
            return {"ok": True, "action": act, "media": self.step_volume(-0.05)}
        done = False
        if _HAS_WINRT:
            try:
                done = asyncio.run(self._control_winrt_async(act))
            except Exception:
                done = False
        if not done and _fallback_hid_media_key(act):
            return {"ok": True, "action": act, "fallback": "hid_media_key", "media": self.get()}
        return {"ok": done, "action": act, "media": self.get()}

    def get(self) -> Dict[str, Any]:
        with self._lock:
            out = dict(self._data)
            out["mic_apps"] = list(self._data.get("mic_apps") or [])
            return out

    def get_art(self) -> Tuple[bytes, str]:
        with self._lock:
            return self._art_bytes, self._art_mime

    def stop(self) -> None:
        self._stop.set()
        if self._thread is not None and self._thread.is_alive() and threading.current_thread() is not self._thread:
            self._thread.join(timeout=1.5)
