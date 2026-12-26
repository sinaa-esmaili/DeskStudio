"""Central paths and runtime constants for DeskStudio v2."""

from __future__ import annotations

import os

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(BASE_DIR, "data")
STATIC_DIR = os.path.join(BASE_DIR, "static")
ASSETS_DIR = os.path.join(STATIC_DIR, "assets")
CURATED_FONTS_DIR = os.path.join(ASSETS_DIR, "fonts")
ICONS_DIR = os.path.join(ASSETS_DIR, "icons")
ICON_MANIFEST_PATH = os.path.join(ICONS_DIR, "manifest.json")

# Strictly READ-ONLY local asset libraries — NEVER modify or delete originals!
WALLPAPER_LIB_DIR = os.environ.get(
    "DESK_STUDIO_WALLPAPER_DIR",
    os.path.join(os.path.expanduser("~"), "Videos", "DeskStudio"),
)
FONT_LIB_DIR = os.environ.get(
    "DESK_STUDIO_FONT_DIR",
    os.path.join(os.path.expanduser("~"), "Fonts", "DeskStudio"),
)
WORKBENCH_DIR = os.environ.get("DESK_STUDIO_WORKBENCH_DIR", "")

# Writable cache & storage dirs inside workspace data/
WALLPAPER_CACHE_DIR = os.path.join(DATA_DIR, "wallpapers_cache")
WALLPAPER_THUMBS_DIR = os.path.join(WALLPAPER_CACHE_DIR, "thumbs")
WALLPAPER_PROXIES_DIR = os.path.join(WALLPAPER_CACHE_DIR, "proxies")
WALLPAPER_UPLOADS_DIR = os.path.join(WALLPAPER_CACHE_DIR, "uploads")
CUSTOM_ICONS_DIR = os.path.join(DATA_DIR, "custom_icons")
SCREENSHOTS_DIR = os.path.join(DATA_DIR, "screenshots")

PROFILE_PATH = os.path.join(DATA_DIR, "profile.json")
NOTES_PATH = os.path.join(DATA_DIR, "notes.json")
DEADLINES_PATH = os.path.join(DATA_DIR, "deadlines.json")
POMODORO_STATS_PATH = os.path.join(DATA_DIR, "pomodoro_stats.json")
AUDIT_LOG_PATH = os.path.join(DATA_DIR, "audit.jsonl")
EVENTS_FILE = os.path.join(DATA_DIR, "antigravity_events.jsonl")
DEFAULT_HOOKS_PATH = os.path.join(os.path.expanduser("~"), ".gemini", "config", "hooks.json")
PROJECTS_ROOT_DIR = os.environ.get(
    "DESK_STUDIO_PROJECTS_DIR",
    os.path.join(os.path.expanduser("~"), "Projects"),
)

# Optional remote GPU node monitor & optional skill-pack / MCP switcher
REMOTE_NODE_TEST_SCRIPT = os.environ.get("DESK_STUDIO_REMOTE_NODE_SCRIPT", "")
REMOTE_NODE_ACTIVE_JOB_FILE = os.environ.get(
    "DESK_STUDIO_REMOTE_NODE_JOB_FILE",
    os.path.join(DATA_DIR, "remote_node_active_job.json"),
)
SKILL_PACKS_DIR = os.path.join(WORKBENCH_DIR, "skill-packs") if WORKBENCH_DIR else ""
MCP_PROFILES_DIR = os.path.join(WORKBENCH_DIR, "mcp-profiles") if WORKBENCH_DIR else ""
SWITCH_SKILL_PACK_SCRIPT = os.path.join(WORKBENCH_DIR, "Switch-SkillPack.ps1") if WORKBENCH_DIR else ""
SWITCH_MCP_PROFILE_SCRIPT = os.path.join(WORKBENCH_DIR, "Switch-McpProfile.ps1") if WORKBENCH_DIR else ""

DEFAULT_HOST = "0.0.0.0"
DEFAULT_PORT = 8765


def ensure_runtime_dirs() -> None:
    for path in (
        DATA_DIR,
        WALLPAPER_CACHE_DIR,
        WALLPAPER_THUMBS_DIR,
        WALLPAPER_PROXIES_DIR,
        WALLPAPER_UPLOADS_DIR,
        CUSTOM_ICONS_DIR,
        SCREENSHOTS_DIR,
    ):
        os.makedirs(path, exist_ok=True)
