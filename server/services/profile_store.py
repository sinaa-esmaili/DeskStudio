"""Atomic JSON profile store with Wave 2 schema (10 skins, 24 visualizers, 10 tabs, 13 widgets)."""

from __future__ import annotations

import copy
import re
import threading
import time
from typing import Any, Dict, List

from server.config import PROFILE_PATH
from server.utils.atomic_io import read_json_safe, write_json_atomic
from server.utils.security import is_valid_hex_color

# Legacy 5-key accent presets preserved for Wave 1 test compatibility
ACCENT_PRESETS = {
    "amber": {"label": "کهربایی صنعتی", "hex": "#F5A623"},
    "nothing_red": {"label": "قرمز ناتینگ", "hex": "#E53935"},
    "phosphor": {"label": "سبز فسفری براون", "hex": "#4ADE80"},
    "optitron": {"label": "آبی یخی اپتیترون", "hex": "#38BDF8"},
    "crimson_night": {"label": "قرمز شب", "hex": "#CC2929"},
}

# All 10 WCAG 2.1 AA/AAA verified Wave 2 hardware skins (pure #000000 AMOLED)
THEME_SKINS: Dict[str, Dict[str, Any]] = {
    "braun_amber": {"label": "Braun Amber", "label_fa": "براون کهربایی", "accent": "#F5A623", "accent_rgb": "245,166,35", "surface_1": "#0B0B0D", "default_display": "inter"},
    "nothing_dot": {"label": "Nothing Dot", "label_fa": "ناتینگ دات", "accent": "#EF3B42", "accent_rgb": "239,59,66", "surface_1": "#09090B", "default_display": "intel_one_mono"},
    "porsche_cockpit": {"label": "Porsche Cockpit", "label_fa": "پورشه کاکپیت", "accent": "#FACC15", "accent_rgb": "250,204,21", "surface_1": "#0A0B0E", "default_display": "barlow_condensed"},
    "phosphor_lab": {"label": "Phosphor Lab", "label_fa": "فسفر لب", "accent": "#4ADE80", "accent_rgb": "74,222,128", "surface_1": "#050B07", "default_display": "intel_one_mono"},
    "arctic_optitron": {"label": "Arctic Optitron", "label_fa": "اپتیترون یخی", "accent": "#38BDF8", "accent_rgb": "56,189,248", "surface_1": "#060A10", "default_display": "orbitron"},
    "stealth_mono": {"label": "Stealth Mono", "label_fa": "مونو استیلث", "accent": "#E4E4E7", "accent_rgb": "228,228,231", "surface_1": "#09090A", "default_display": "barlow_condensed"},
    "midnight_crimson": {"label": "Midnight Crimson", "label_fa": "قرمز نیمه‌شب", "accent": "#F87171", "accent_rgb": "239,68,68", "surface_1": "#0B0607", "default_display": "barlow_condensed"},
    "te_field": {"label": "TE Field", "label_fa": "تین‌ایج فیلد", "accent": "#FF6B35", "accent_rgb": "255,107,53", "surface_1": "#0C0C0E", "default_display": "inter"},
    "hi_fi_gold": {"label": "Hi-Fi Gold", "label_fa": "های‌فای گلد", "accent": "#D4AF37", "accent_rgb": "212,175,55", "surface_1": "#0B0A07", "default_display": "titillium"},
    "vfd_cyan": {"label": "VFD Cyan", "label_fa": "فیروزه‌ای VFD", "accent": "#2DD4BF", "accent_rgb": "45,212,191", "surface_1": "#040B0B", "default_display": "cascadia_mono"},
}

VISUALIZER_ALIASES = {
    "bars": "equalizer_cols",
    "mirror": "horizon_mirror",
    "radial": "radial_bars",
}

VISUALIZER_MODES: List[Dict[str, str]] = [
    {"id": "studio_vu", "label": "STUDIO VU", "category": "analog"},
    {"id": "tape_reel", "label": "TAPE REEL", "category": "analog"},
    {"id": "cassette_deck", "label": "CASSETTE", "category": "analog"},
    {"id": "vinyl_deck", "label": "VINYL DECK", "category": "cover"},
    {"id": "orbital_art", "label": "ORBITAL ART", "category": "cover"},
    {"id": "nothing_matrix", "label": "NOTHING MATRIX", "category": "matrix"},
    {"id": "equalizer_cols", "label": "HI-FI EQ", "category": "spectrum"},
    {"id": "vfd_analyzer", "label": "VFD RACK", "category": "spectrum"},
    {"id": "ppm_correlator", "label": "PPM & PHASE", "category": "analog"},
    {"id": "horizon_mirror", "label": "HORIZON MIRROR", "category": "spectrum"},
    {"id": "stereo_wings", "label": "STEREO WINGS", "category": "spectrum"},
    {"id": "fluid_wave", "label": "FLUID WAVE", "category": "scope"},
    {"id": "oscilloscope", "label": "OSCILLOSCOPE", "category": "scope"},
    {"id": "lissajous", "label": "PHASE SCOPE", "category": "scope"},
    {"id": "harmonograph", "label": "HARMONOGRAPH", "category": "artistic"},
    {"id": "ridge_plot", "label": "RIDGE PLOT", "category": "artistic"},
    {"id": "waterfall", "label": "SPECTROGRAM", "category": "spectrum"},
    {"id": "polar_wave", "label": "POLAR WAVE", "category": "scope"},
    {"id": "radial_bars", "label": "RADIAL COMPASS", "category": "artistic"},
    {"id": "beat_rings", "label": "BEAT PULSE", "category": "artistic"},
    {"id": "tick_arc", "label": "CHRONO ARC", "category": "analog"},
    {"id": "horizon_3d", "label": "3D HORIZON", "category": "spatial"},
    {"id": "starfield_warp", "label": "STARFIELD WARP", "category": "spatial"},
    {"id": "radar_sweep", "label": "RADAR SWEEP", "category": "spatial"},
]
VALID_VISUALIZER_IDS = frozenset(m["id"] for m in VISUALIZER_MODES) | frozenset(VISUALIZER_ALIASES.keys())

NIGHT_FACES = ("digital", "dot_matrix", "chrono_arc", "flip_clock")

WORKSPACE_TEMPLATES = ("full", "split_50_50", "split_60_40", "grid_3")

WIDGET_CATALOG: List[Dict[str, str]] = [
    {"id": "live_wallpaper", "label": "Live Wallpaper", "label_fa": "والپیپر زنده"},
    {"id": "audio_visualizer", "label": "Audio Visualizer", "label_fa": "ویژوالایزر صوتی"},
    {"id": "music_player", "label": "Music Player", "label_fa": "پخش‌کننده موسیقی"},
    {"id": "mini_deck", "label": "Mini Deck", "label_fa": "مینی دک"},
    {"id": "antigravity_cmd", "label": "Antigravity Cmd", "label_fa": "فرمان Antigravity"},
    {"id": "system_telemetry", "label": "System Telemetry", "label_fa": "وضعیت سیستم"},
    {"id": "clock_jalali", "label": "Jalali Clock", "label_fa": "ساعت و تاریخ شمسی"},
    {"id": "pomodoro", "label": "Pomodoro", "label_fa": "پومودورو و کرنومتر"},
    {"id": "clipboard_notes", "label": "Clipboard & Notes", "label_fa": "کلیپ‌بورد و یادداشت"},
    {"id": "weather_aqi", "label": "Weather & AQI", "label_fa": "آب‌وهوا و آلودگی"},
    {"id": "quick_controls", "label": "Quick Controls", "label_fa": "کنترل‌های سریع سخت‌افزار"},
    {"id": "git_deadlines", "label": "Git & Deadlines", "label_fa": "گیت رادار و ددلاین‌ها"},
    {"id": "remote_gpu_node", "label": "Remote GPU Node", "label_fa": "نود GPU راه‌دور"},
]
VALID_WIDGET_IDS = frozenset(w["id"] for w in WIDGET_CATALOG)


def build_default_workspace_tabs() -> List[Dict[str, Any]]:
    """10 built-in tabs; default 7 visible (7x44 + 44 PIN = 352px <= 360px)."""
    return [
        {"id": "ambient", "label": "LIVE", "label_fa": "زنده", "icon": "lucide:image", "visible": True, "builtin": True, "template": "full", "slots": ["live_wallpaper"]},
        {"id": "visualizer", "label": "VIZ", "label_fa": "ویژو", "icon": "lucide:audio-waveform", "visible": True, "builtin": True, "template": "full", "slots": ["audio_visualizer"]},
        {"id": "music", "label": "MUSIC", "label_fa": "موزیک", "icon": "lucide:music", "visible": True, "builtin": True, "template": "split_50_50", "slots": ["music_player", "audio_visualizer"]},
        {"id": "deck", "label": "DECK", "label_fa": "دک", "icon": "lucide:layout-grid", "visible": True, "builtin": True, "template": "full", "slots": ["mini_deck"]},
        {"id": "split_ag_deck", "label": "AG+DK", "label_fa": "AG+دک", "icon": "lucide:columns-2", "visible": False, "builtin": True, "template": "split_50_50", "slots": ["antigravity_cmd", "mini_deck"]},
        {"id": "split_wp_ag", "label": "WP+SYS", "label_fa": "WP+سیستم", "icon": "lucide:layout-panel-left", "visible": False, "builtin": True, "template": "split_60_40", "slots": ["live_wallpaper", "system_telemetry"]},
        {"id": "monitor", "label": "SYS", "label_fa": "سیستم", "icon": "lucide:activity", "visible": True, "builtin": True, "template": "split_50_50", "slots": ["system_telemetry", "antigravity_cmd"]},
        {"id": "tools", "label": "TOOLS", "label_fa": "ابزار", "icon": "lucide:timer", "visible": True, "builtin": True, "template": "split_50_50", "slots": ["pomodoro", "clipboard_notes"]},
        {"id": "night", "label": "NIGHT", "label_fa": "شب", "icon": "lucide:moon", "visible": False, "builtin": True, "template": "full", "slots": ["clock_jalali"]},
        {"id": "settings", "label": "SETUP", "label_fa": "تنظیم", "icon": "lucide:settings", "visible": True, "builtin": True, "template": "full", "slots": ["quick_controls"]},
    ]


def build_default_profile() -> Dict[str, Any]:
    return {
        "schema_version": 2,
        "wave": 2,
        "revision": 1,
        "updated_at": time.time(),
        "appearance": {
            "accent": "amber",
            "theme": "braun_amber",
            "custom_accent_hex": "",
            "dynamic_art_accent": False,
            "font_id": "vazir",
            "display_font_id": "barlow_condensed",
            "visualizer_style": "equalizer_cols",
            "oled_style": "radar",
            "night_face": "flip_clock",
            "night_tint": "crimson",
            "dim_level": 0,
            "auto_dim_seconds": 0,
            "pixel_shift": True,
            "pixel_shift_seconds": 75,
            "burnin_orientation": "landscape-home-right",
            "alert_sound": True,
            "alert_visual": True,
            "tactile_sound": True,
            "clock_24h": True,
            "show_seconds": False,
        },
        "wallpaper": {
            "source": "oled",
            "id": "",
            "name": "مشکی خالص OLED",
            "type": "none",
            "scrim_opacity": 42,
            "muted": True,
        },
        "ambient_widgets": [
            {"id": "clock", "label": "ساعت و تاریخ شمسی", "enabled": True, "order": 1},
            {"id": "music", "label": "مینی‌پلیر موسیقی", "enabled": True, "order": 2},
            {"id": "telemetry", "label": "نوار CPU / RAM / شبکه", "enabled": True, "order": 3},
            {"id": "antigravity", "label": "وضعیت Antigravity", "enabled": True, "order": 4},
            {"id": "quick_actions", "label": "دکمه‌های سریع شناور", "enabled": True, "order": 5},
        ],
        "ambient_quick_actions": [
            {"id": "qa-mute", "label": "MUTE", "icon": "lucide:volume-x", "action": "media", "target": "mute"},
            {"id": "qa-mic", "label": "MIC", "icon": "lucide:mic", "action": "mic_mute", "target": ""},
            {"id": "qa-shot", "label": "SHOT", "icon": "lucide:camera", "action": "screenshot", "target": ""},
            {"id": "qa-lock", "label": "LOCK", "icon": "lucide:lock", "action": "lock_pc", "target": ""},
        ],
        "workspace": {
            "tabs": build_default_workspace_tabs(),
        },
        "automation": {
            "auto_viz_on_music": False,
            "auto_ag_on_alert": True,
            "auto_return_idle_sec": 0,
            "app_auto_switch": False,
            "app_rules": [],
            "night_schedule": {"enabled": False, "start": "23:30", "end": "07:00"},
            "pc_idle_standby_sec": 0,
        },
        "weather": {
            "city": "London",
            "lat": 51.5074,
            "lon": -0.1278,
        },
        "security": {
            "allow_lan_studio": True,
            "clipboard_lan_read": True,
        },
        "deck_pages": [
            {
                "id": "desk",
                "title": "میزکار",
                "buttons": [
                    {"id": "b-play", "label": "پخش / مکث", "icon": "lucide:play", "action": "media", "target": "play_pause", "span": 1, "tone": "accent"},
                    {"id": "b-prev", "label": "آهنگ قبلی", "icon": "lucide:skip-back", "action": "media", "target": "prev", "span": 1, "tone": "default"},
                    {"id": "b-next", "label": "آهنگ بعدی", "icon": "lucide:skip-forward", "action": "media", "target": "next", "span": 1, "tone": "default"},
                    {"id": "b-mute", "label": "قطع صدا", "icon": "lucide:volume-x", "action": "media", "target": "mute", "span": 1, "tone": "default"},
                    {"id": "b-mic", "label": "میکروفون", "icon": "lucide:mic", "action": "mic_mute", "target": "", "span": 1, "tone": "default"},
                    {"id": "b-shot", "label": "اسکرین‌شات", "icon": "lucide:camera", "action": "screenshot", "target": "", "span": 1, "tone": "default"},
                    {"id": "b-mon", "label": "خاموشی مانیتور", "icon": "lucide:monitor-off", "action": "monitor_off", "target": "", "span": 1, "tone": "warn"},
                    {"id": "b-lock", "label": "قفل ویندوز", "icon": "lucide:lock", "action": "lock_pc", "target": "", "span": 1, "tone": "danger"},
                ],
            },
            {
                "id": "ai",
                "title": "AI و IDE",
                "buttons": [
                    {"id": "a-enter", "label": "تایید / Enter", "icon": "lucide:corner-down-left", "action": "antigravity_key", "target": "enter", "span": 2, "tone": "accent"},
                    {"id": "a-ctrlenter", "label": "Ctrl + Enter", "icon": "lucide:zap", "action": "antigravity_key", "target": "ctrl_enter", "span": 1, "tone": "default"},
                    {"id": "a-esc", "label": "توقف / Esc", "icon": "lucide:x", "action": "antigravity_key", "target": "esc", "span": 1, "tone": "danger"},
                    {"id": "a-term", "label": "ترمینال", "icon": "lucide:terminal", "action": "app", "target": "wt.exe", "span": 1, "tone": "default"},
                    {"id": "a-palette", "label": "پالت فرمان", "icon": "lucide:code", "action": "hotkey", "target": "ctrl+shift+p", "span": 1, "tone": "default"},
                    {"id": "a-format", "label": "فرمت کد", "icon": "lucide:layers", "action": "hotkey", "target": "shift+alt+f", "span": 1, "tone": "default"},
                    {"id": "a-panel", "label": "پنل ترمینال", "icon": "lucide:monitor", "action": "hotkey", "target": "ctrl+j", "span": 1, "tone": "default"},
                ],
            },
            {
                "id": "apps",
                "title": "میانبرها",
                "buttons": [
                    {"id": "p-chrome", "label": "کروم", "icon": "brand:googlechrome", "action": "url", "target": "https://www.google.com", "span": 1, "tone": "default"},
                    {"id": "p-yt", "label": "یوتیوب", "icon": "brand:youtube", "action": "url", "target": "https://www.youtube.com", "span": 1, "tone": "default"},
                    {"id": "p-gh", "label": "گیت‌هاب", "icon": "brand:github", "action": "url", "target": "https://github.com", "span": 1, "tone": "default"},
                    {"id": "p-wall", "label": "پوشه والپیپر", "icon": "lucide:image", "action": "folder", "target": r"%USERPROFILE%\Videos\DeskStudio", "span": 1, "tone": "default"},
                    {"id": "p-desk", "label": "نمایش دسکتاپ", "icon": "lucide:layout-grid", "action": "hotkey", "target": "win+d", "span": 1, "tone": "default"},
                    {"id": "p-alttab", "label": "تغییر پنجره", "icon": "lucide:layers", "action": "hotkey", "target": "alt+tab", "span": 1, "tone": "default"},
                    {"id": "p-snip", "label": "اسنیپ ویندوز", "icon": "lucide:camera", "action": "hotkey", "target": "win+shift+s", "span": 1, "tone": "default"},
                    {"id": "p-proj", "label": "پوشه پروژه", "icon": "lucide:folder", "action": "folder", "target": r"%USERPROFILE%\Projects", "span": 1, "tone": "default"},
                ],
            },
        ],
        "remote_node": {
            "ip": "",
            "user": "",
        },
    }


def _deep_merge(base: Dict[str, Any], patch: Dict[str, Any]) -> Dict[str, Any]:
    out = copy.deepcopy(base)
    for k, v in patch.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _deep_merge(out[k], v)
        else:
            out[k] = copy.deepcopy(v)
    return out


class ProfileStore:
    def __init__(self, path: str = PROFILE_PATH) -> None:
        self._path = path
        self._lock = threading.Lock()
        self._profile = self._load()

    def _load(self) -> Dict[str, Any]:
        defaults = build_default_profile()
        raw = read_json_safe(self._path, lambda: None, backup_corrupt=True)
        if isinstance(raw, dict):
            prof = self._sanitize(_deep_merge(defaults, raw))
            if raw.get("wave") != 2:
                self._write_atomic(prof)
            return prof
        self._write_atomic(defaults)
        return defaults

    def _sanitize(self, prof: Dict[str, Any]) -> Dict[str, Any]:
        app = prof.setdefault("appearance", {})
        if app.get("accent") not in ACCENT_PRESETS:
            app["accent"] = "amber"
        if app.get("theme") not in THEME_SKINS:
            app["theme"] = "braun_amber"
        custom_hex = str(app.get("custom_accent_hex") or "").strip()
        app["custom_accent_hex"] = custom_hex.upper() if is_valid_hex_color(custom_hex) else ""
        app["dynamic_art_accent"] = bool(app.get("dynamic_art_accent", False))

        viz = str(app.get("visualizer_style") or "equalizer_cols").strip()
        if viz not in VALID_VISUALIZER_IDS:
            viz = "equalizer_cols"
        app["visualizer_style"] = VISUALIZER_ALIASES.get(viz, viz)

        if app.get("oled_style") not in ("radar", "dot_matrix", "pure_black"):
            app["oled_style"] = "radar"
        if app.get("night_face") not in NIGHT_FACES:
            app["night_face"] = "flip_clock"
        if app.get("night_tint") not in ("crimson", "mono"):
            app["night_tint"] = "crimson"
        if app.get("burnin_orientation") not in ("off", "portrait", "landscape-home-right", "landscape-home-left"):
            app["burnin_orientation"] = "landscape-home-right"

        app["dim_level"] = max(0, min(80, int(app.get("dim_level", 0) or 0)))
        app["auto_dim_seconds"] = max(0, min(3600, int(app.get("auto_dim_seconds", 0) or 0)))
        app["pixel_shift_seconds"] = max(30, min(300, int(app.get("pixel_shift_seconds", 75) or 75)))
        app["pixel_shift"] = bool(app.get("pixel_shift", True))
        app["alert_sound"] = bool(app.get("alert_sound", True))
        app["alert_visual"] = bool(app.get("alert_visual", True))
        app["tactile_sound"] = bool(app.get("tactile_sound", True))
        app["clock_24h"] = bool(app.get("clock_24h", True))
        app["show_seconds"] = bool(app.get("show_seconds", False))

        wp = prof.setdefault("wallpaper", {})
        wp["scrim_opacity"] = max(0, min(85, int(wp.get("scrim_opacity", 42) or 42)))
        wp["muted"] = True

        # Normalize quick action micro-labels to uppercase
        qa_list = prof.get("ambient_quick_actions")
        if isinstance(qa_list, list):
            label_map = {"mute": "MUTE", "mic": "MIC", "shot": "SHOT", "lock": "LOCK"}
            clean_qa = []
            for qa in qa_list[:8]:
                if not isinstance(qa, dict):
                    continue
                lbl = str(qa.get("label") or "").strip()
                lbl = label_map.get(lbl.lower(), lbl)
                clean_qa.append({
                    "id": str(qa.get("id") or f"qa-{len(clean_qa)+1}"),
                    "label": lbl[:20] or "ACT",
                    "icon": str(qa.get("icon") or "lucide:zap"),
                    "action": str(qa.get("action") or "media"),
                    "target": str(qa.get("target") or ""),
                })
            prof["ambient_quick_actions"] = clean_qa or build_default_profile()["ambient_quick_actions"]

        # Workspace tabs validation (require >= 1 visible tab)
        ws = prof.setdefault("workspace", {})
        raw_tabs = ws.get("tabs")
        if not isinstance(raw_tabs, list) or not raw_tabs:
            ws["tabs"] = build_default_workspace_tabs()
        else:
            clean_tabs: List[Dict[str, Any]] = []
            seen_ids = set()
            for idx, tab in enumerate(raw_tabs[:16]):
                if not isinstance(tab, dict):
                    continue
                tid = str(tab.get("id") or f"custom_{idx + 1}").strip()[:32]
                if not tid or tid in seen_ids:
                    continue
                seen_ids.add(tid)
                tpl = str(tab.get("template") or "full")
                if tpl not in WORKSPACE_TEMPLATES:
                    tpl = "full"
                raw_slots = tab.get("slots") if isinstance(tab.get("slots"), list) else []
                slots = [str(s) for s in raw_slots if str(s) in VALID_WIDGET_IDS][:3]
                if not slots:
                    slots = ["live_wallpaper"]
                clean_tabs.append({
                    "id": tid,
                    "label": str(tab.get("label") or tid.upper())[:14],
                    "label_fa": str(tab.get("label_fa") or tab.get("label") or tid)[:20],
                    "icon": str(tab.get("icon") or "lucide:layout-grid"),
                    "visible": bool(tab.get("visible", True)),
                    "builtin": bool(tab.get("builtin", False)),
                    "template": tpl,
                    "slots": slots,
                })
            if not clean_tabs:
                clean_tabs = build_default_workspace_tabs()
            if not any(t["visible"] for t in clean_tabs):
                clean_tabs[0]["visible"] = True
            ws["tabs"] = clean_tabs

        # Automation settings
        auto = prof.setdefault("automation", {})
        auto["auto_viz_on_music"] = bool(auto.get("auto_viz_on_music", False))
        auto["auto_ag_on_alert"] = bool(auto.get("auto_ag_on_alert", True))
        auto["auto_return_idle_sec"] = max(0, min(3600, int(auto.get("auto_return_idle_sec", 0) or 0)))
        auto["app_auto_switch"] = bool(auto.get("app_auto_switch", False))
        auto["pc_idle_standby_sec"] = max(0, min(7200, int(auto.get("pc_idle_standby_sec", 0) or 0)))
        raw_rules = auto.get("app_rules")
        clean_rules: List[Dict[str, str]] = []
        if isinstance(raw_rules, list):
            for r in raw_rules[:16]:
                if not isinstance(r, dict):
                    continue
                exe = str(r.get("exe") or "").strip().lower()[:48]
                page_id = str(r.get("page_id") or "").strip()[:32]
                if exe and page_id:
                    clean_rules.append({"exe": exe, "page_id": page_id})
        auto["app_rules"] = clean_rules
        ns = auto.get("night_schedule") if isinstance(auto.get("night_schedule"), dict) else {}
        hhmm_re = re.compile(r"^(?:[01]\d|2[0-3]):[0-5]\d$")
        raw_start = str(ns.get("start") or "").strip()
        raw_end = str(ns.get("end") or "").strip()
        auto["night_schedule"] = {
            "enabled": bool(ns.get("enabled", False)),
            "start": raw_start if hhmm_re.match(raw_start) else "23:30",
            "end": raw_end if hhmm_re.match(raw_end) else "07:00",
        }

        # Weather settings
        wcfg = prof.setdefault("weather", {})
        wcfg["city"] = str(wcfg.get("city") or "London").strip()[:64] or "London"
        try:
            wcfg["lat"] = max(-90.0, min(90.0, float(wcfg.get("lat", 51.5074))))
        except (TypeError, ValueError):
            wcfg["lat"] = 51.5074
        try:
            wcfg["lon"] = max(-180.0, min(180.0, float(wcfg.get("lon", -0.1278))))
        except (TypeError, ValueError):
            wcfg["lon"] = -0.1278

        # Security toggles
        sec = prof.setdefault("security", {})
        sec["allow_lan_studio"] = bool(sec.get("allow_lan_studio", True))
        sec["clipboard_lan_read"] = bool(sec.get("clipboard_lan_read", True))

        # Deck pages (max 12 pages x 24 buttons)
        pages = prof.get("deck_pages")
        if not isinstance(pages, list) or not pages:
            prof["deck_pages"] = build_default_profile()["deck_pages"]
        else:
            clean_pages: List[Dict[str, Any]] = []
            for p in pages[:12]:
                if not isinstance(p, dict):
                    continue
                btns = []
                for b in (p.get("buttons") or [])[:24]:
                    if not isinstance(b, dict):
                        continue
                    btn_obj: Dict[str, Any] = {
                        "id": str(b.get("id") or f"b-{len(btns)+1}"),
                        "label": str(b.get("label") or "دکمه")[:40],
                        "icon": str(b.get("icon") or "lucide:zap"),
                        "action": str(b.get("action") or "hotkey"),
                        "target": str(b.get("target") or ""),
                        "span": 2 if int(b.get("span", 1) or 1) >= 2 else 1,
                        "tone": str(b.get("tone") or "default"),
                    }
                    if b.get("hold_action"):
                        btn_obj["hold_action"] = str(b.get("hold_action"))[:32]
                        btn_obj["hold_target"] = str(b.get("hold_target") or "")[:200]
                    btns.append(btn_obj)
                clean_pages.append({
                    "id": str(p.get("id") or f"page-{len(clean_pages)+1}"),
                    "title": str(p.get("title") or "صفحه")[:32],
                    "buttons": btns,
                })
            prof["deck_pages"] = clean_pages or build_default_profile()["deck_pages"]

        prof["schema_version"] = 2
        prof["wave"] = 2
        prof["revision"] = max(1, int(prof.get("revision", 1) or 1))
        return prof

    def _write_atomic(self, data: Dict[str, Any]) -> None:
        write_json_atomic(self._path, data)

    def get(self) -> Dict[str, Any]:
        with self._lock:
            return copy.deepcopy(self._profile)

    def patch(self, partial: Dict[str, Any]) -> Dict[str, Any]:
        if not isinstance(partial, dict):
            raise ValueError("Profile patch must be a JSON object")
        with self._lock:
            prev_rev = int(self._profile.get("revision", 1) or 1)
            merged = _deep_merge(self._profile, partial)
            merged = self._sanitize(merged)
            merged["revision"] = prev_rev + 1
            merged["updated_at"] = time.time()
            self._write_atomic(merged)
            self._profile = merged
            return copy.deepcopy(self._profile)

    def replace(self, full_profile: Dict[str, Any]) -> Dict[str, Any]:
        if not isinstance(full_profile, dict):
            raise ValueError("Profile must be a JSON object")
        with self._lock:
            prev_rev = int(self._profile.get("revision", 1) or 1)
            merged = _deep_merge(build_default_profile(), full_profile)
            merged = self._sanitize(merged)
            merged["revision"] = prev_rev + 1
            merged["updated_at"] = time.time()
            self._write_atomic(merged)
            self._profile = merged
            return copy.deepcopy(self._profile)

    def reset(self) -> Dict[str, Any]:
        return self.replace(build_default_profile())
