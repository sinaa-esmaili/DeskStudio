"""Download and normalize real offline open-source SVG icons (Lucide + Simple Icons)."""

from __future__ import annotations

import json
import os
import re
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Dict, List, Tuple

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LUCIDE_DIR = os.path.join(BASE_DIR, "static", "assets", "icons", "lucide")
BRANDS_DIR = os.path.join(BASE_DIR, "static", "assets", "icons", "brands")
MANIFEST_PATH = os.path.join(BASE_DIR, "static", "assets", "icons", "manifest.json")

LUCIDE_ICONS: List[Tuple[str, str, str]] = [
    ("play", "پخش", "media"),
    ("pause", "مکث", "media"),
    ("skip-forward", "بعدی", "media"),
    ("skip-back", "قبلی", "media"),
    ("volume-2", "صدا", "media"),
    ("volume-x", "بی‌صدا", "media"),
    ("mic", "میکروفون", "media"),
    ("mic-off", "قطع میکروفون", "media"),
    ("headphones", "هدفون", "media"),
    ("radio", "پخش زنده", "media"),
    ("music", "موسیقی", "media"),
    ("monitor", "نمایشگر", "system"),
    ("monitor-off", "خاموش کردن نمایشگر", "system"),
    ("lock", "قفل سیستم", "system"),
    ("camera", "اسکرین‌شات", "system"),
    ("terminal", "ترمینال", "dev"),
    ("folder", "پوشه", "system"),
    ("code", "کد", "dev"),
    ("cpu", "پردازنده", "system"),
    ("memory-stick", "رم", "system"),
    ("hard-drive", "دیسک", "system"),
    ("wifi", "وای‌فای", "network"),
    ("globe", "اینترنت", "network"),
    ("shield", "فیلترشکن / امنیت", "network"),
    ("clipboard", "کلیپ‌بورد", "tools"),
    ("sticky-note", "یادداشت", "tools"),
    ("timer", "تایمر", "tools"),
    ("clock", "ساعت", "tools"),
    ("moon", "حالت شب", "ui"),
    ("sun", "روشنایی", "ui"),
    ("settings", "تنظیمات", "ui"),
    ("sliders-horizontal", "میکسر / کنترل", "ui"),
    ("layout-grid", "دک", "ui"),
    ("image", "والپیپر", "ui"),
    ("activity", "مانیتورینگ", "system"),
    ("bell", "اعلان", "ui"),
    ("zap", "ماکرو / سریع", "dev"),
    ("refresh-cw", "بروزرسانی", "ui"),
    ("trash-2", "سطل زباله", "system"),
    ("send", "ارسال", "tools"),
    ("corner-down-left", "اینتر / تایید", "dev"),
    ("x", "بستن / Esc", "ui"),
    ("check", "تایید", "ui"),
    ("plus", "افزودن", "ui"),
    ("pencil", "ویرایش", "ui"),
    ("upload", "آپلود", "tools"),
    ("download", "دانلود", "tools"),
    ("layers", "لایه‌ها / پروفایل", "dev"),
    ("server", "سرور / نود", "dev"),
    ("arrow-up", "بالا", "ui"),
    ("arrow-down", "پایین", "ui"),
    ("chevron-left", "چپ", "ui"),
    ("chevron-right", "راست", "ui"),
    ("maximize-2", "تمام‌صفحه", "ui"),
    ("eye", "نمایش", "ui"),
    ("power", "خاموش / پاور", "system"),
    ("keyboard", "کیبورد / میانبر", "dev"),
    ("package", "بسته مهارت", "dev"),
    ("flame", "پراداکتیو / فوکوس", "tools"),
    ("rotate-ccw", "بازنشانی", "ui"),
    ("copy", "کپی", "tools"),
    ("circle-check", "انجام شد", "ui"),
    ("triangle-alert", "هشدار", "ui"),
]

BRAND_ICONS: List[Tuple[str, str, str]] = [
    ("spotify", "اسپاتیفای", "brand"),
    ("youtube", "یوتیوب", "brand"),
    ("vlcmediaplayer", "VLC", "brand"),
    ("telegram", "تلگرام", "brand"),
    ("discord", "دیسکورد", "brand"),
    ("github", "گیت‌هاب", "brand"),
    ("googlechrome", "کروم", "brand"),
    ("steam", "استیم", "brand"),
    ("obsstudio", "OBS Studio", "brand"),
    ("blender", "بلندر", "brand"),
    ("python", "پایتون", "brand"),
    ("notion", "نوشن", "brand"),
    ("obsidian", "ابسیدین", "brand"),
    ("firefox", "فایرفاکس", "brand"),
]


def _fetch_url(url: str, timeout: float = 15.0) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": "DeskStudioV2-IconBundler/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8")


def _normalize_lucide(svg: str) -> str:
    svg = svg.strip()
    svg = re.sub(r'<!--.*?-->', '', svg, flags=re.DOTALL)
    svg = re.sub(r'\sclass="[^"]*"', '', svg)
    svg = re.sub(r'\swidth="[^"]*"', '', svg, count=1)
    svg = re.sub(r'\sheight="[^"]*"', '', svg, count=1)
    svg = svg.replace('<svg', '<svg width="24" height="24"', 1)
    if 'stroke=' not in svg.split('>')[0]:
        svg = svg.replace('<svg', '<svg stroke="currentColor"', 1)
    return svg


def _normalize_brand(svg: str) -> str:
    svg = svg.strip()
    svg = re.sub(r'<title>.*?</title>', '', svg, flags=re.DOTALL)
    if 'width=' not in svg.split('>')[0]:
        svg = svg.replace('<svg', '<svg width="24" height="24"', 1)
    if 'fill=' not in svg.split('>')[0]:
        svg = svg.replace('<svg', '<svg fill="currentColor"', 1)
    return svg


def _download_one(kind: str, slug: str, label_fa: str, category: str):
    if kind == "lucide":
        urls = [
            f"https://cdn.jsdelivr.net/npm/lucide-static@latest/icons/{slug}.svg",
            f"https://unpkg.com/lucide-static@latest/icons/{slug}.svg",
        ]
        out_path = os.path.join(LUCIDE_DIR, f"{slug}.svg")
        rel_path = f"/assets/icons/lucide/{slug}.svg"
        normalizer = _normalize_lucide
    else:
        urls = [
            f"https://cdn.jsdelivr.net/npm/simple-icons@latest/icons/{slug}.svg",
            f"https://unpkg.com/simple-icons@latest/icons/{slug}.svg",
        ]
        out_path = os.path.join(BRANDS_DIR, f"{slug}.svg")
        rel_path = f"/assets/icons/brands/{slug}.svg"
        normalizer = _normalize_brand

    last_err = None
    for url in urls:
        try:
            raw = _fetch_url(url)
            if "<svg" not in raw:
                raise ValueError(f"Not an SVG response from {url}")
            norm = normalizer(raw)
            with open(out_path, "w", encoding="utf-8") as fh:
                fh.write(norm)
            return True, {
                "id": f"{kind}:{slug}",
                "name": slug,
                "label_fa": label_fa,
                "category": category,
                "kind": kind,
                "path": rel_path,
            }, None
        except Exception as exc:
            last_err = exc
    return False, None, f"{kind}:{slug} -> {last_err}"


def main() -> int:
    os.makedirs(LUCIDE_DIR, exist_ok=True)
    os.makedirs(BRANDS_DIR, exist_ok=True)
    jobs = [("lucide", s, l, c) for s, l, c in LUCIDE_ICONS] + [
        ("brand", s, l, c) for s, l, c in BRAND_ICONS
    ]
    manifest: List[Dict[str, str]] = []
    errors: List[str] = []

    with ThreadPoolExecutor(max_workers=10) as ex:
        futs = [ex.submit(_download_one, *j) for j in jobs]
        for fut in as_completed(futs):
            ok, item, err = fut.result()
            if ok and item:
                manifest.append(item)
            elif err:
                errors.append(err)

    manifest.sort(key=lambda x: (x["kind"] != "lucide", x["category"], x["name"]))
    with open(MANIFEST_PATH, "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, ensure_ascii=False, indent=2)

    print(f"Downloaded {len(manifest)}/{len(jobs)} icons -> {MANIFEST_PATH}")
    if errors:
        print("ERRORS:")
        for e in errors:
            print(" ", e)
        return 1 if len(manifest) < 50 else 0
    return 0


if __name__ == "__main__":
    sys.exit(main())
