"""Frontend quality gates: node --check, zero backdrop-filter on J5, icons, import boundaries."""

from __future__ import annotations

import ast
import json
import os
import subprocess

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STATIC_DIR = os.path.join(BASE_DIR, "static")


def test_all_js_files_pass_node_check() -> None:
    js_files = []
    for root, _dirs, files in os.walk(STATIC_DIR):
        for f in files:
            if f.endswith(".js"):
                js_files.append(os.path.join(root, f))
    assert len(js_files) >= 12
    for path in js_files:
        proc = subprocess.run(["node", "--check", path], capture_output=True, text=True)
        assert proc.returncode == 0, f"node --check failed for {path}:\n{proc.stderr}"


def test_j5_has_zero_backdrop_filter() -> None:
    j5_dir = os.path.join(STATIC_DIR, "j5")
    for root, _dirs, files in os.walk(j5_dir):
        for f in files:
            if f.endswith((".css", ".html", ".js")):
                with open(os.path.join(root, f), "r", encoding="utf-8") as fh:
                    txt = fh.read().lower()
                assert "backdrop-filter" not in txt, f"backdrop-filter found in {f}"


def test_all_manifest_icons_exist_and_valid_svg() -> None:
    manifest_path = os.path.join(STATIC_DIR, "assets", "icons", "manifest.json")
    with open(manifest_path, "r", encoding="utf-8") as fh:
        items = json.load(fh)
    assert len(items) >= 60
    for it in items:
        rel = it["path"].lstrip("/").replace("/", os.sep)
        full = os.path.join(STATIC_DIR, rel)
        assert os.path.isfile(full), f"Missing icon file: {full}"
        assert os.path.getsize(full) > 50, f"Empty/tiny icon: {full}"
        with open(full, "r", encoding="utf-8") as sf:
            svg = sf.read()
        assert "<svg" in svg, f"Invalid SVG: {full}"


def test_no_external_cdn_links_in_html() -> None:
    for rel in ("j5/index.html", "studio/index.html"):
        full = os.path.join(STATIC_DIR, rel)
        with open(full, "r", encoding="utf-8") as fh:
            txt = fh.read()
        assert "https://" not in txt and "http://" not in txt, f"External CDN URL in {rel}"


def test_architecture_import_boundaries() -> None:
    adapters_dir = os.path.join(BASE_DIR, "server", "adapters")
    for f in os.listdir(adapters_dir):
        if not f.endswith(".py"):
            continue
        with open(os.path.join(adapters_dir, f), "r", encoding="utf-8") as fh:
            tree = ast.parse(fh.read(), filename=f)
        for node in ast.walk(tree):
            if isinstance(node, ast.ImportFrom) and node.module:
                assert not node.module.startswith("server.routers"), f"Adapter {f} imports router {node.module}"
                assert not node.module.startswith("server.services"), f"Adapter {f} imports service {node.module}"


def test_zero_stubs_or_placeholders_in_codebase() -> None:
    forbidden = ("lorem ipsum", "throw new error(\"not implemented", "todo:", "fixme:")
    for folder in (os.path.join(BASE_DIR, "server"), STATIC_DIR):
        for root, _dirs, files in os.walk(folder):
            for f in files:
                if not f.endswith((".py", ".js", ".css", ".html")):
                    continue
                full = os.path.join(root, f)
                with open(full, "r", encoding="utf-8", errors="ignore") as fh:
                    low = fh.read().lower()
                for tok in forbidden:
                    assert tok not in low, f"Placeholder token '{tok}' found in {full}"


def test_all_curated_fonts_exist_and_nonempty() -> None:
    from server.services.font_manager import FontManager

    fm = FontManager()
    curated = fm.get_curated()
    assert len(curated) >= 4
    for f in curated:
        for face in f["faces"]:
            rel = face["url"].lstrip("/").replace("/", os.sep)
            full = os.path.join(STATIC_DIR, rel)
            assert os.path.isfile(full), f"Missing curated font: {full}"
            assert os.path.getsize(full) > 5000, f"Truncated font file: {full}"

    display = fm.get_curated_display()
    assert len(display) == 8
    for f in display:
        for face in f["faces"]:
            rel = face["url"].lstrip("/").replace("/", os.sep)
            full = os.path.join(STATIC_DIR, rel)
            assert os.path.isfile(full), f"Missing display font: {full}"
            assert os.path.getsize(full) > 5000, f"Truncated display font file: {full}"


def test_nosleep_mp4_valid_header() -> None:
    nosleep = os.path.join(STATIC_DIR, "assets", "nosleep.mp4")
    assert os.path.isfile(nosleep), f"Missing {nosleep}"
    assert os.path.getsize(nosleep) > 500
    with open(nosleep, "rb") as fh:
        header = fh.read(16)
    assert b"ftyp" in header, f"Invalid MP4 header in {nosleep}"


def _strip_comments(text: str, ext: str) -> str:
    import re

    if ext in (".css", ".js"):
        text = re.sub(r"/\*.*?\*/", "", text, flags=re.DOTALL)
    if ext == ".js":
        text = re.sub(r"(?<!:)//.*", "", text)
    return text


def test_j5_and_shared_chrome70_static_invariants() -> None:
    import re

    banned = (
        ("backdrop-filter", re.compile(r"backdrop-filter")),
        ("shadowBlur", re.compile(r"shadowBlur")),
        ("ctx.roundRect", re.compile(r"\.roundRect\s*\(")),
        ("accent-color", re.compile(r"accent-color")),
        ("100dvh", re.compile(r"100[ds]vh")),
        ("aspect-ratio", re.compile(r"aspect-ratio")),
        ("color-mix", re.compile(r"color-mix\s*\(")),
        ("@layer", re.compile(r"@layer\b")),
        ("replaceAll", re.compile(r"\.replaceAll\s*\(")),
        ("optional_chain", re.compile(r"\?\.(?!\d)")),
        ("nullish", re.compile(r"\?\?")),
        ("finally", re.compile(r"\.finally\s*\(")),
        ("fromEntries", re.compile(r"Object\.fromEntries")),
        ("globalThis", re.compile(r"\bglobalThis\b")),
        ("bare_inset", re.compile(r"\binset\s*:")),
        ("flex_gap", re.compile(r"(?<![-\w])(?:row-gap|column-gap|gap)\s*:")),
    )
    for sub in ("j5", "shared"):
        folder = os.path.join(STATIC_DIR, sub)
        for root, _dirs, files in os.walk(folder):
            for f in files:
                ext = os.path.splitext(f)[1].lower()
                if ext not in (".js", ".css", ".html"):
                    continue
                full = os.path.join(root, f)
                with open(full, "r", encoding="utf-8") as fh:
                    cleaned = _strip_comments(fh.read(), ext)
                for name, pat in banned:
                    assert not pat.search(cleaned), f"Banned Chrome 70/ES2020 token '{name}' in {full}"
                if ext == ".js":
                    assert "getComputedStyle(" not in cleaned, f"getComputedStyle found in {full}"


def test_themes_css_order_and_24_visualizer_modes_registered() -> None:
    from server.services.profile_store import THEME_SKINS, VISUALIZER_MODES

    themes_path = os.path.join(STATIC_DIR, "j5", "themes.css")
    with open(themes_path, "r", encoding="utf-8") as fh:
        css = fh.read()
    for skin_id in THEME_SKINS:
        assert f"body.theme-{skin_id}" in css, f"Missing body.theme-{skin_id}"
    assert css.index("body.accent-amber") < css.index("body.theme-braun_amber"), (
        "body.accent-amber must appear BEFORE body.theme-* rules so skins are not overridden"
    )

    modes_src = ""
    for fname in ("visualizer_modes_a.js", "visualizer_modes_b.js"):
        with open(os.path.join(STATIC_DIR, "j5", fname), "r", encoding="utf-8") as fh:
            modes_src += fh.read() + "\n"
    for mode in VISUALIZER_MODES:
        assert f'DV.registerMode("{mode["id"]}"' in modes_src, f"Unregistered visualizer mode {mode['id']}"


def test_no_private_paths_or_test_probes_in_static() -> None:
    forbidden = ("_internal_test_probe", "C:\\Users\\", "D:\\")
    for root, _dirs, files in os.walk(STATIC_DIR):
        for f in files:
            if os.path.splitext(f)[1].lower() not in (".js", ".css", ".html", ".json"):
                continue
            full = os.path.join(root, f)
            with open(full, "r", encoding="utf-8", errors="ignore") as fh:
                txt = fh.read()
            for tok in forbidden:
                assert tok not in txt, f"'{tok}' found in {full}"
