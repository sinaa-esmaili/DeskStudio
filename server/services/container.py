"""Application service container & background WebSocket broadcast loop."""

from __future__ import annotations

import asyncio
import threading
import time
from typing import Any, Dict

from server.adapters.antigravity_monitor import AntigravityMonitorAdapter
from server.adapters.audio_outputs import AudioOutputsAdapter
from server.adapters.audio_visualizer import AudioVisualizerAdapter
from server.adapters.com_worker import com_worker
from server.adapters.git_radar import GitRadarAdapter
from server.adapters.media_gsmtc import MediaGSMTCAdapter
from server.adapters.power_display import PowerDisplayAdapter
from server.adapters.remote_node_monitor import RemoteNodeMonitorAdapter
from server.adapters.system_telemetry import TelemetryAdapter
from server.adapters.weather_aqi import WeatherAQIAdapter
from server.config import ensure_runtime_dirs
from server.services.clipboard_service import ClipboardNotesService
from server.services.deadlines_service import DeadlinesService
from server.services.font_manager import FontManager
from server.services.icon_manager import IconManager
from server.services.pomodoro_service import PomodoroService
from server.services.profile_store import (
    ACCENT_PRESETS,
    NIGHT_FACES,
    THEME_SKINS,
    VISUALIZER_MODES,
    WIDGET_CATALOG,
    WORKSPACE_TEMPLATES,
    ProfileStore,
)
from server.services.wallpaper_manager import WallpaperManager
from server.services.workbench_service import WorkbenchService
from server.utils.security import AuditLogger, TokenBucketLimiter
from server.ws_hub import WSHub


class ServiceContainer:
    def __init__(self, start_daemons: bool = True) -> None:
        ensure_runtime_dirs()
        self.ws_hub = WSHub()
        self.profile_store = ProfileStore()
        self.profile_lock = asyncio.Lock()
        self.macro_sem = asyncio.Semaphore(1)
        self.limiter = TokenBucketLimiter()
        self.audit = AuditLogger()

        self.wallpapers = WallpaperManager(prewarm_thumbs=start_daemons)
        self.fonts = FontManager()
        self.icons = IconManager()
        self.pomodoro = PomodoroService()
        self.deadlines = DeadlinesService()
        self.clipboard = ClipboardNotesService()
        self.workbench = WorkbenchService()
        self.remote_node = RemoteNodeMonitorAdapter()

        self.audio = AudioVisualizerAdapter(
            num_bands=32,
            fps=20.0,
            silence_sleep_sec=2.0,
            on_frame=lambda frame: self.ws_hub.broadcast_threadsafe("audio_fft", frame),
            start_thread=False,
        )
        self.audio_outputs = AudioOutputsAdapter(on_device_changed=self.audio.reload_device)
        self.power_display = PowerDisplayAdapter(start_thread=start_daemons)
        self.weather = WeatherAQIAdapter(
            config_fn=lambda: self.profile_store.get().get("weather", {}),
            start_thread=False,
        )
        self.git_radar = GitRadarAdapter(
            client_count_fn=lambda: self.ws_hub.client_count,
            start_thread=False,
        )
        self.telemetry = TelemetryAdapter(
            interval=1.5 if start_daemons else 60.0,
            ping_interval=8.0 if start_daemons else 60.0,
            geo_interval=60.0,
            slow_interval=8.0,
            on_remote_node_ssh_scan=self.remote_node.set_ssh_job,
            start_thread=False,
        )
        self.media = MediaGSMTCAdapter(interval=1.2 if start_daemons else 60.0, start_thread=False)
        self.antigravity = AntigravityMonitorAdapter(interval=2.5 if start_daemons else 60.0, start_thread=False)

        self._want_daemons = bool(start_daemons)
        self._started = False
        self._stop = threading.Event()
        self._broadcaster: threading.Thread | None = None

    def start(self) -> None:
        if not self._want_daemons or self._started:
            return
        self._started = True
        self._stop.clear()
        self.telemetry.start()
        self.media.start()
        self.antigravity.start()
        self.audio.start()
        self.weather.start()
        self.git_radar.start()
        self._broadcaster = threading.Thread(target=self._broadcast_loop, name="v2-ws-broadcast", daemon=True)
        self._broadcaster.start()

    def build_full_state(self) -> Dict[str, Any]:
        prof = self.profile_store.get()
        wp = prof.get("wallpaper", {})
        active_wp = dict(wp)
        if wp.get("source") in ("library", "upload") and wp.get("id"):
            item = self.wallpapers.get_item(wp["id"])
            if item:
                active_wp["has_proxy"] = bool(item.get("has_proxy"))
                active_wp["url"] = (
                    item["proxy_url"] if (item["type"] == "video" and item.get("has_proxy")) else item["media_url"]
                )
                active_wp["thumb_url"] = item["thumb_url"]
                active_wp["type"] = item["type"]
        else:
            active_wp["url"] = ""
            active_wp["type"] = "none"

        ap = prof.get("appearance", {})
        font_id = ap.get("font_id", "vazir")
        font_info = self.fonts.get_font(font_id) or self.fonts.get_font("vazir")
        disp_id = ap.get("display_font_id", "barlow_condensed")
        disp_info = self.fonts.get_display_font(disp_id) or self.fonts.get_display_font("barlow_condensed")

        return {
            "profile": prof,
            "active_wallpaper": active_wp,
            "active_font": font_info,
            "active_display_font": disp_info,
            "accent_presets": ACCENT_PRESETS,
            "theme_skins": THEME_SKINS,
            "visualizer_modes": VISUALIZER_MODES,
            "widget_catalog": WIDGET_CATALOG,
            "workspace_templates": WORKSPACE_TEMPLATES,
            "night_faces": NIGHT_FACES,
            "telemetry": self.telemetry.get(),
            "media": self.media.get(),
            "audio": self.audio.get(),
            "power": self.power_display.get_status(),
            "weather": self.weather.get(),
            "git": self.git_radar.get(),
            "deadlines": self.deadlines.list(),
            "antigravity": self.antigravity.get(),
            "remote_node": self.remote_node.get(),
            "pomodoro": self.pomodoro.get(),
            "notes": self.clipboard.get_notes(),
            "server_ts": time.time(),
        }

    def _broadcast_loop(self) -> None:
        last_media_sig = ""
        last_ag_sig = ""
        last_pomo_sig = ""
        last_remote_node_sig = ""
        last_weather_sig = ""
        last_git_sig = ""
        last_power_sig = ""
        tick = 0
        while not self._stop.wait(0.8):
            if self.ws_hub.client_count == 0:
                continue
            try:
                if tick % 2 == 0:
                    self.ws_hub.broadcast_threadsafe("telemetry", self.telemetry.get())
                media = self.media.get()
                m_sig = (
                    f"{media.get('title')}|{media.get('artist')}|{media.get('status')}|"
                    f"{media.get('volume')}|{media.get('muted')}|{media.get('mic_muted')}|"
                    f"{media.get('mic_in_use')}|{media.get('art_hash')}|{int(media.get('position_sec', 0))}"
                )
                if m_sig != last_media_sig:
                    last_media_sig = m_sig
                    self.ws_hub.broadcast_threadsafe("media", media)
                ag = self.antigravity.get()
                a_sig = f"{ag.get('state')}|{ag.get('tool')}|{ag.get('message')}|{ag.get('alert_seq')}"
                if a_sig != last_ag_sig:
                    last_ag_sig = a_sig
                    self.ws_hub.broadcast_threadsafe("antigravity", ag)
                pomo = self.pomodoro.get()
                p_sig = f"{pomo.get('phase')}|{pomo.get('running')}|{pomo.get('remaining_seconds')}|{pomo.get('finished_seq')}"
                if p_sig != last_pomo_sig:
                    last_pomo_sig = p_sig
                    self.ws_hub.broadcast_threadsafe("pomodoro", pomo)
                remote_node = self.remote_node.get()
                rn_sig = f"{remote_node.get('configured')}|{remote_node.get('visible')}|{remote_node.get('checking')}|{remote_node.get('ok')}|{remote_node.get('last_checked')}"
                if rn_sig != last_remote_node_sig:
                    last_remote_node_sig = rn_sig
                    self.ws_hub.broadcast_threadsafe("remote_node", remote_node)
                if tick % 4 == 0:
                    pw = self.power_display.get_status()
                    pw_sig = f"{pw.get('caffeine')}|{(pw.get('dnd') or {}).get('dnd_active')}|{int(pw.get('pc_idle_sec', 0) // 10)}"
                    if pw_sig != last_power_sig:
                        last_power_sig = pw_sig
                        self.ws_hub.broadcast_threadsafe("power", pw)
                if tick % 10 == 0:
                    wea = self.weather.get()
                    w_sig = f"{wea.get('updated_at')}|{wea.get('stale')}"
                    if w_sig != last_weather_sig:
                        last_weather_sig = w_sig
                        self.ws_hub.broadcast_threadsafe("weather", wea)
                    git_d = self.git_radar.get()
                    g_sig = f"{git_d.get('updated_at')}"
                    if g_sig != last_git_sig:
                        last_git_sig = g_sig
                        self.ws_hub.broadcast_threadsafe("git", git_d)
            except Exception:
                pass
            tick += 1

    def stop(self) -> None:
        self._stop.set()
        if self._broadcaster is not None and self._broadcaster.is_alive() and threading.current_thread() is not self._broadcaster:
            self._broadcaster.join(timeout=1.5)
        for svc in (self.telemetry, self.media, self.antigravity, self.audio, self.weather, self.git_radar, self.power_display, self.wallpapers):
            try:
                svc.stop()
            except Exception:
                pass
        if self._want_daemons:
            com_worker.shutdown(timeout=1.5)
