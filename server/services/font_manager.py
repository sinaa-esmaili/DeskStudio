"""Curated SIL OFL Persian + English display fonts + read-only local font folder indexer."""

from __future__ import annotations

import hashlib
import os
import re
from typing import Any, Dict, List, Optional

from server.config import CURATED_FONTS_DIR, FONT_LIB_DIR

FONT_EXTS = {".ttf", ".otf", ".woff2"}

CURATED_FONTS: List[Dict[str, Any]] = [
    {
        "id": "vazir",
        "label": "وزیر (Vazir)",
        "family": "Vazir",
        "style": "ui",
        "curated": True,
        "single_weight": False,
        "faces": [
            {"weight": 300, "url": "/assets/fonts/Vazir-Light.ttf"},
            {"weight": 400, "url": "/assets/fonts/Vazir.ttf"},
            {"weight": 500, "url": "/assets/fonts/Vazir-Medium.ttf"},
            {"weight": 700, "url": "/assets/fonts/Vazir-Bold.ttf"},
        ],
    },
    {
        "id": "pinar_fd",
        "label": "پینار ارقام فارسی (Pinar FD)",
        "family": "PinarFD",
        "style": "ui",
        "curated": True,
        "single_weight": False,
        "faces": [
            {"weight": 400, "url": "/assets/fonts/Pinar-FD-Regular.ttf"},
            {"weight": 500, "url": "/assets/fonts/Pinar-FD-Medium.ttf"},
            {"weight": 700, "url": "/assets/fonts/Pinar-FD-Bold.ttf"},
        ],
    },
    {
        "id": "mikhak",
        "label": "میخک (Mikhak)",
        "family": "Mikhak",
        "style": "display",
        "curated": True,
        "single_weight": True,
        "faces": [{"weight": 400, "url": "/assets/fonts/Mikhak.ttf"}],
    },
    {
        "id": "lalezar",
        "label": "لاله‌زار (تیتر / نمایشی)",
        "family": "Lalezar",
        "style": "display",
        "curated": True,
        "single_weight": True,
        "faces": [{"weight": 400, "url": "/assets/fonts/Lalezar.ttf"}],
    },
]

CURATED_DISPLAY_FONTS: List[Dict[str, Any]] = [
    {
        "id": "barlow_condensed",
        "label": "Barlow Condensed",
        "family": "BarlowCondensed",
        "role": "Motorsport / Porsche Cockpit",
        "faces": [
            {"weight": 600, "url": "/assets/fonts/BarlowCondensed-SemiBold.ttf"},
            {"weight": 700, "url": "/assets/fonts/BarlowCondensed-Bold.ttf"},
        ],
    },
    {
        "id": "intel_one_mono",
        "label": "Intel One Mono",
        "family": "IntelOneMono",
        "role": "Precision Engineering Mono",
        "faces": [
            {"weight": 400, "url": "/assets/fonts/IntelOneMono-Regular.ttf"},
            {"weight": 700, "url": "/assets/fonts/IntelOneMono-Bold.ttf"},
        ],
    },
    {
        "id": "cascadia_mono",
        "label": "Cascadia Mono",
        "family": "CascadiaMono",
        "role": "Tabular Telemetry Mono",
        "faces": [{"weight": 400, "url": "/assets/fonts/CascadiaMono.ttf"}],
    },
    {
        "id": "inter",
        "label": "Inter",
        "family": "Inter",
        "role": "Clean UI & Swiss Instrument",
        "faces": [
            {"weight": 400, "url": "/assets/fonts/Inter-Regular.ttf"},
            {"weight": 700, "url": "/assets/fonts/Inter-Bold.ttf"},
        ],
    },
    {
        "id": "orbitron",
        "label": "Orbitron",
        "family": "Orbitron",
        "role": "Arctic Optitron HUD",
        "faces": [{"weight": 700, "url": "/assets/fonts/Orbitron-Bold.ttf"}],
    },
    {
        "id": "titillium",
        "label": "Titillium Web",
        "family": "TitilliumWeb",
        "role": "Hi-Fi Gold / Euro Cluster",
        "faces": [{"weight": 600, "url": "/assets/fonts/TitilliumWeb-SemiBold.ttf"}],
    },
    {
        "id": "oswald",
        "label": "Oswald",
        "family": "Oswald",
        "role": "Tall StandBy Clock",
        "faces": [{"weight": 600, "url": "/assets/fonts/Oswald-SemiBold.ttf"}],
    },
    {
        "id": "russo_one",
        "label": "Russo One",
        "family": "RussoOne",
        "role": "Heavy Display Clock",
        "faces": [{"weight": 400, "url": "/assets/fonts/RussoOne-Regular.ttf"}],
    },
]

BANNED_DEFAULT_TOKENS = ("kalamehweb", "kalameh web", "w led", "dima digital", "phalls digital")


def _normalize_fa_query(text: str) -> str:
    return (text or "").replace("\u064a", "\u06cc").replace("\u0643", "\u06a9").strip().lower()


def _lib_id(filename: str) -> str:
    return "lib_" + hashlib.sha1(filename.encode("utf-8")).hexdigest()[:12]


class FontManager:
    def __init__(self, curated_dir: str = CURATED_FONTS_DIR, lib_dir: str = FONT_LIB_DIR) -> None:
        self._curated_dir = curated_dir
        self._lib_dir = lib_dir
        self._lib_index: Dict[str, Dict[str, Any]] = {}
        self.refresh_library()

    def refresh_library(self) -> int:
        idx: Dict[str, Dict[str, Any]] = {}
        if os.path.isdir(self._lib_dir):
            for entry in sorted(os.listdir(self._lib_dir)):
                ext = os.path.splitext(entry)[1].lower()
                if ext not in FONT_EXTS:
                    continue
                low = entry.lower()
                if any(tok in low for tok in BANNED_DEFAULT_TOKENS):
                    continue
                full = os.path.join(self._lib_dir, entry)
                if not os.path.isfile(full):
                    continue
                fid = _lib_id(entry)
                clean_label = re.sub(
                    r"\[@[^\]]+\]|@fontsclub|_yasdl\.com", "", os.path.splitext(entry)[0], flags=re.IGNORECASE
                ).strip(" _-.")
                idx[fid] = {
                    "id": fid,
                    "label": clean_label or entry,
                    "family": f"LibFont_{fid}",
                    "filename": entry,
                    "ext": ext,
                    "curated": False,
                    "faces": [{"weight": 400, "url": f"/media/fonts/{fid}"}],
                    "path": full,
                }
        self._lib_index = idx
        return len(idx)

    def get_curated(self) -> List[Dict[str, Any]]:
        out = []
        for f in CURATED_FONTS:
            ok = all(
                os.path.isfile(os.path.join(self._curated_dir, os.path.basename(face["url"])))
                for face in f["faces"]
            )
            if ok:
                out.append(f)
        return out

    def get_curated_display(self) -> List[Dict[str, Any]]:
        out = []
        for f in CURATED_DISPLAY_FONTS:
            ok = all(
                os.path.isfile(os.path.join(self._curated_dir, os.path.basename(face["url"])))
                for face in f["faces"]
            )
            if ok:
                out.append(f)
        return out

    def get_display_font(self, font_id: str) -> Optional[Dict[str, Any]]:
        for f in CURATED_DISPLAY_FONTS:
            if f["id"] == font_id:
                return f
        return None

    def search_library(self, query: str = "", limit: int = 80) -> List[Dict[str, Any]]:
        q = _normalize_fa_query(query)
        priority_tokens = (
            "vazir", "dana", "pinar", "irancell", "yekan", "mikhak", "lalezar",
            "sabanet", "roya", "mitra", "nazanin", "titr", "traffic", "iran",
        )
        results: List[Dict[str, Any]] = []
        for it in self._lib_index.values():
            norm_lbl = _normalize_fa_query(it["label"])
            norm_fn = _normalize_fa_query(it["filename"])
            if q and q not in norm_lbl and q not in norm_fn:
                continue
            prio = 0 if any(tok in norm_lbl for tok in priority_tokens) else 1
            results.append((
                prio,
                norm_lbl,
                {
                    "id": it["id"],
                    "label": it["label"],
                    "family": it["family"],
                    "curated": False,
                    "faces": it["faces"],
                },
            ))
        results.sort(key=lambda x: (x[0], x[1]))
        return [item[2] for item in results[: max(1, min(200, limit))]]

    def get_font(self, font_id: str) -> Optional[Dict[str, Any]]:
        for f in CURATED_FONTS:
            if f["id"] == font_id:
                return f
        it = self._lib_index.get(font_id)
        if it:
            return {
                "id": it["id"],
                "label": it["label"],
                "family": it["family"],
                "curated": False,
                "faces": it["faces"],
            }
        return None

    def resolve_library_font_path(self, font_id: str) -> Optional[str]:
        if not font_id or ".." in font_id or "/" in font_id or "\\" in font_id:
            return None
        it = self._lib_index.get(font_id)
        if not it:
            return None
        p = it["path"]
        return p if os.path.isfile(p) else None
