"""Bundled offline SVG icon catalog + custom icon uploads."""

from __future__ import annotations

import json
import os
import re
from typing import Any, Dict, List, Optional

from server.config import CUSTOM_ICONS_DIR, ICON_MANIFEST_PATH
from server.utils.security import check_upload_magic

ALLOWED_EXTS = {".svg", ".png", ".webp"}


class IconManager:
    def __init__(self, manifest_path: str = ICON_MANIFEST_PATH, custom_dir: str = CUSTOM_ICONS_DIR) -> None:
        self._manifest_path = manifest_path
        self._custom_dir = custom_dir
        os.makedirs(self._custom_dir, exist_ok=True)
        self._bundled = self._load_manifest()

    def _load_manifest(self) -> List[Dict[str, Any]]:
        if not os.path.isfile(self._manifest_path):
            return []
        try:
            with open(self._manifest_path, "r", encoding="utf-8") as fh:
                data = json.load(fh)
            if isinstance(data, list):
                return data
        except Exception:
            pass
        return []

    def list_icons(self, query: str = "", category: str = "") -> List[Dict[str, Any]]:
        q = (query or "").strip().lower()
        cat = (category or "").strip().lower()
        items = list(self._bundled)
        for fname in sorted(os.listdir(self._custom_dir)):
            ext = os.path.splitext(fname)[1].lower()
            if ext not in ALLOWED_EXTS:
                continue
            stem = os.path.splitext(fname)[0]
            items.append({
                "id": f"custom:{fname}",
                "name": stem,
                "label_fa": stem,
                "category": "custom",
                "kind": "custom",
                "path": f"/media/custom-icons/{fname}",
            })
        out = []
        for it in items:
            if cat and cat != "all" and it.get("category", "").lower() != cat:
                continue
            if q:
                blob = f"{it.get('id','')} {it.get('name','')} {it.get('label_fa','')} {it.get('category','')}".lower()
                if q not in blob:
                    continue
            out.append(it)
        return out

    def save_custom_icon(self, filename: str, content: bytes) -> Dict[str, Any]:
        base = os.path.basename(filename or "").strip()
        ext = os.path.splitext(base)[1].lower()
        if ext not in ALLOWED_EXTS:
            return {"ok": False, "error": "فقط فایل‌های SVG، PNG یا WebP مجاز هستند."}
        if not content or len(content) > 512 * 1024:
            return {"ok": False, "error": "حجم آیکون باید کمتر از ۵۱۲ کیلوبایت باشد."}
        if not check_upload_magic(ext, content):
            return {"ok": False, "error": "فایل آیکون نامعتبر یا ناامن است."}
        clean = re.sub(r"[^A-Za-z0-9._-]+", "_", base)
        dest = os.path.join(self._custom_dir, clean)
        with open(dest, "wb") as fh:
            fh.write(content)
        return {
            "ok": True,
            "icon": {
                "id": f"custom:{clean}",
                "name": os.path.splitext(clean)[0],
                "label_fa": os.path.splitext(clean)[0],
                "category": "custom",
                "kind": "custom",
                "path": f"/media/custom-icons/{clean}",
            },
        }

    def resolve_custom_icon_path(self, filename: str) -> Optional[str]:
        if not filename or ".." in filename or "/" in filename or "\\" in filename:
            return None
        full = os.path.abspath(os.path.join(self._custom_dir, filename))
        base = os.path.abspath(self._custom_dir)
        if os.path.commonpath([base, full]) != base:
            return None
        return full if os.path.isfile(full) else None
