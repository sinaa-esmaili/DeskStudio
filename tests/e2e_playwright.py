"""Real headless Chrome Playwright E2E test & Wave 2 visual screenshot audit."""

from __future__ import annotations

import argparse
import os
import socket
import threading
import time

import numpy as np
import uvicorn
from playwright.sync_api import sync_playwright

from server.adapters.audio_visualizer import DSPState, compute_audio_frame
from server.app import create_app
from server.services.profile_store import THEME_SKINS

CHROME_PATH = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROFILE_PATH = os.path.join(BASE_DIR, "data", "profile.json")


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _start_server(port: int):
    app = create_app(start_daemons=True)
    cfg = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning")
    server = uvicorn.Server(cfg)
    t = threading.Thread(target=server.run, daemon=True)
    t.start()
    for _ in range(60):
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                break
        except OSError:
            time.sleep(0.1)
    return server, app


def _check_invariants(page, label: str) -> None:
    overflow = page.evaluate("() => document.documentElement.scrollWidth > document.documentElement.clientWidth")
    assert not overflow, f"Horizontal overflow detected on {label}"
    broken_imgs = page.evaluate(
        "() => Array.from(document.querySelectorAll('img')).filter(i => i.offsetParent !== null && (!i.complete || i.naturalWidth === 0)).map(i => i.src)"
    )
    assert not broken_imgs, f"Broken visible images on {label}: {broken_imgs}"
    try:
        page.wait_for_function(
            "() => Array.from(document.querySelectorAll('.ds-icon')).every(el => el.offsetParent === null || !el.dataset.icon || el.querySelector('svg, img'))",
            timeout=3500,
        )
    except Exception:
        pass
    empty_icons = page.evaluate(
        "() => Array.from(document.querySelectorAll('.ds-icon')).filter(el => el.offsetParent !== null && el.dataset.icon && !el.querySelector('svg, img')).map(el => el.id || el.dataset.icon)"
    )
    assert not empty_icons, f"Empty visible .ds-icon containers on {label}: {empty_icons}"


def _build_demo_frames() -> list[dict]:
    sr = 48000
    t = np.arange(4096, dtype=np.float32) / sr
    st = DSPState(sample_rate=sr, num_bands=32)
    frames = []
    for k in range(18):
        ph = k * 0.35
        l_sig = (
            0.42 * np.sin(2 * np.pi * (65 + 20 * np.sin(ph)) * t)
            + 0.30 * np.sin(2 * np.pi * 240 * t + ph)
            + 0.25 * np.sin(2 * np.pi * 780 * t + ph * 1.3)
            + 0.20 * np.sin(2 * np.pi * 2100 * t)
            + 0.16 * np.sin(2 * np.pi * 5400 * t)
        ).astype(np.float32)
        r_sig = (
            0.40 * np.sin(2 * np.pi * (65 + 20 * np.sin(ph)) * t + 0.3)
            + 0.28 * np.sin(2 * np.pi * 240 * t - ph * 0.8)
            + 0.26 * np.sin(2 * np.pi * 810 * t + ph)
            + 0.18 * np.sin(2 * np.pi * 2250 * t + 0.5)
            + 0.18 * np.sin(2 * np.pi * 5800 * t)
        ).astype(np.float32)
        fr = compute_audio_frame(l_sig, r_sig, sr, num_bands=32, state=st, now_mono=10.0 + k * 0.08)
        if k % 5 == 0:
            fr["beat"] = True
            fr["beat_strength"] = 0.85
            fr["bpm"] = 124
        fr["silent"] = False
        frames.append(fr)
    return frames


def _assert_canvas_not_blank(page, selector: str, label: str) -> None:
    non_black = page.evaluate(
        """(sel) => {
            const c = document.querySelector(sel);
            if (!c || c.width === 0 || c.height === 0) return -1;
            const ctx = c.getContext('2d');
            if (!ctx) return -1;
            const data = ctx.getImageData(0, 0, c.width, c.height).data;
            let count = 0;
            const step = Math.max(4, Math.floor(data.length / 8000) * 4);
            for (let i = 0; i < data.length; i += step) {
                if (data[i] > 18 || data[i + 1] > 18 || data[i + 2] > 18) count++;
            }
            return count;
        }""",
        selector,
    )
    assert non_black > 8, f"Canvas {selector} looks blank/dim on {label} (non_black={non_black})"


def _assert_phone_scale_fits(page, label: str) -> None:
    info = page.evaluate(
        """() => {
            const aside = document.querySelector('.studio-preview');
            const box = document.querySelector('.phone-scale-box');
            if (!aside || !box) return null;
            const ar = aside.getBoundingClientRect();
            const br = box.getBoundingClientRect();
            return {
                asideLeft: ar.left,
                asideRight: ar.right,
                boxLeft: br.left,
                boxRight: br.right,
                boxW: br.width,
                boxH: br.height,
            };
        }"""
    )
    assert info is not None, f"Missing .phone-scale-box on {label}"
    assert info["boxLeft"] >= info["asideLeft"] - 2, f".phone-scale-box clips left on {label}: {info}"
    assert info["boxRight"] <= info["asideRight"] + 2, f".phone-scale-box clips right on {label}: {info}"


def _attach_error_listeners(page, tag: str, console_errors: list[str], page_errors: list[str], bad_responses: list[str]) -> None:
    page.on("console", lambda m: console_errors.append(f"{tag}: {m.text}") if m.type == "error" else None)
    page.on("pageerror", lambda e: page_errors.append(f"{tag}: {e}"))

    def _on_resp(resp) -> None:
        if resp.status == 404 or resp.status >= 500:
            # Ignore expected intentional XSS image test 404 on x
            if resp.url.endswith("/x"):
                return
            bad_responses.append(f"{tag}: {resp.status} {resp.url}")

    page.on("response", _on_resp)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", default="previews/wave2_pass1")
    args = parser.parse_args()
    out_dir = args.out if os.path.isabs(args.out) else os.path.join(BASE_DIR, args.out)
    os.makedirs(out_dir, exist_ok=True)

    orig_profile_bytes = open(PROFILE_PATH, "rb").read() if os.path.isfile(PROFILE_PATH) else None
    port = _free_port()
    base = f"http://127.0.0.1:{port}"
    server, app = _start_server(port)
    orig_profile = app.state.services.profile_store.get()

    console_errors: list[str] = []
    page_errors: list[str] = []
    bad_responses: list[str] = []
    demo_frames = _build_demo_frames()
    shot_count = 0

    def snap(page, filename: str) -> None:
        nonlocal shot_count
        page.screenshot(path=os.path.join(out_dir, filename))
        shot_count += 1

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=CHROME_PATH, headless=True)

            # =========================================================
            # 1) Galaxy J5 Landscape (640x360 @ 2x)
            # =========================================================
            ctx_l = browser.new_context(viewport={"width": 640, "height": 360}, device_scale_factor=2)
            j5l = ctx_l.new_page()
            _attach_error_listeners(j5l, "j5l", console_errors, page_errors, bad_responses)
            j5l.goto(base + "/", wait_until="networkidle")
            j5l.wait_for_timeout(1200)

            # 1a) ALL 10 built-in tabs
            all_builtin_tabs = (
                "ambient", "visualizer", "music", "deck", "monitor",
                "tools", "settings", "split_ag_deck", "split_wp_ag", "night",
            )
            for view in all_builtin_tabs:
                j5l.evaluate(f"() => window.DeskJ5.go('{view}')")
                j5l.wait_for_timeout(450)
                if view == "visualizer":
                    j5l.evaluate(
                        "(frames) => { window.J5Views.visualizer.setDemo(15000); frames.forEach(f => window.J5Views.visualizer.onFFT(f)); }",
                        demo_frames,
                    )
                    j5l.wait_for_timeout(200)
                elif view == "music":
                    j5l.evaluate(
                        "(frames) => { window.J5Views.music.setDemo(15000); frames.forEach(f => window.J5Views.music.onFFT(f)); }",
                        demo_frames,
                    )
                    j5l.wait_for_timeout(200)
                _check_invariants(j5l, f"j5_land_tab_{view}")
                snap(j5l, f"01_j5_land_tab_{view}.png")

            # Verify Remote GPU Node panel strictly hidden when unconfigured/idle
            j5l.evaluate("() => window.DeskJ5.go('monitor')")
            j5l.wait_for_timeout(250)
            assert j5l.locator("#remote-node-panel").evaluate("el => el.classList.contains('hidden')"), "Remote node panel must be hidden when idle!"
            assert j5l.locator("#remote-node-trigger-card").evaluate("el => el.classList.contains('hidden')"), "Remote node trigger must be hidden when unconfigured!"

            # 1b) 12 active visualizers with demo audio active
            j5l.evaluate("() => { const t = document.getElementById('toast'); if (t) t.classList.add('hidden'); window.DeskJ5.go('visualizer'); }")
            j5l.evaluate("() => fetch('/api/audio/demo', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({duration_sec:15})})")
            j5l.wait_for_timeout(200)
            viz_modes = (
                "studio_vu", "tape_reel", "cassette_deck", "vinyl_deck",
                "nothing_matrix", "equalizer_cols", "ridge_plot", "oscilloscope",
                "lissajous", "tick_arc", "horizon_3d", "stereo_wings",
            )
            for mode in viz_modes:
                j5l.evaluate(
                    "([m, frames]) => { fetch('/api/profile', {method:'PATCH', headers:{'Content-Type':'application/json'}, body:JSON.stringify({appearance:{visualizer_style:m}})}); }",
                    [mode, demo_frames],
                )
                j5l.wait_for_timeout(260)
                j5l.evaluate(
                    "([m, frames]) => { window.DeskJ5.state.profile.appearance.visualizer_style = m; window.J5Views.visualizer.render(window.DeskJ5); window.J5Views.visualizer.setDemo(15000); frames.forEach(f => window.J5Views.visualizer.onFFT(f)); }",
                    [mode, demo_frames],
                )
                j5l.wait_for_timeout(240)
                _assert_canvas_not_blank(j5l, "#viz-fs-canvas", f"viz_{mode}")
                snap(j5l, f"02_j5_land_viz_{mode}.png")

            # 1c) 5 theme skins (verify CSS cascade fix via computed --accent)
            theme_checks = (
                ("nothing_dot", "deck"),
                ("porsche_cockpit", "monitor"),
                ("phosphor_lab", "monitor"),
                ("vfd_cyan", "monitor"),
                ("te_field", "deck"),
            )
            for skin_id, target_view in theme_checks:
                expected_hex = THEME_SKINS[skin_id]["accent"].lower()
                j5l.evaluate(f"() => window.DeskJ5.go('{target_view}')")
                j5l.evaluate(
                    "(s) => fetch('/api/profile', {method:'PATCH', headers:{'Content-Type':'application/json'}, body:JSON.stringify({appearance:{theme:s, custom_accent_hex:''}})})",
                    skin_id,
                )
                j5l.wait_for_function(
                    f"() => document.body.classList.contains('theme-{skin_id}')",
                    timeout=5000,
                )
                j5l.wait_for_timeout(250)
                actual_accent = j5l.evaluate("() => getComputedStyle(document.body).getPropertyValue('--accent').trim().toLowerCase()")
                assert actual_accent == expected_hex, f"Theme {skin_id} accent mismatch: got {actual_accent}, expected {expected_hex}"
                _check_invariants(j5l, f"j5_land_theme_{skin_id}")
                snap(j5l, f"03_j5_land_theme_{skin_id}.png")

            # Reset theme to braun_amber
            j5l.evaluate("() => fetch('/api/profile', {method:'PATCH', headers:{'Content-Type':'application/json'}, body:JSON.stringify({appearance:{theme:'braun_amber', custom_accent_hex:''}})})")
            j5l.wait_for_function("() => document.body.classList.contains('theme-braun_amber')", timeout=5000)

            # 1d) All 4 StandBy Night faces
            for face in ("digital", "dot_matrix", "chrono_arc", "flip_clock"):
                j5l.evaluate(
                    "(f) => fetch('/api/profile', {method:'PATCH', headers:{'Content-Type':'application/json'}, body:JSON.stringify({appearance:{night_face:f}})})",
                    face,
                )
                j5l.evaluate("() => window.DeskJ5.go('night')")
                j5l.wait_for_timeout(320)
                if face == "dot_matrix":
                    _assert_canvas_not_blank(j5l, "#night-dot-canvas", "night_dot_matrix")
                elif face == "chrono_arc":
                    _assert_canvas_not_blank(j5l, "#night-arc-canvas", "night_chrono_arc")
                _check_invariants(j5l, f"j5_land_night_{face}")
                snap(j5l, f"04_j5_land_night_{face}.png")

            # 1e) Live-composed 3-zone custom tab (grid_3)
            j5l.evaluate(
                """() => {
                    const tabs = window.DeskJ5.state.profile.workspace.tabs.slice();
                    tabs.push({
                        id: 'custom_3zone',
                        label: 'DEV3',
                        label_fa: 'سه‌بخشی',
                        icon: 'lucide:layout-panel-left',
                        visible: true,
                        builtin: false,
                        template: 'grid_3',
                        slots: ['antigravity_cmd', 'git_deadlines', 'weather_aqi']
                    });
                    return fetch('/api/profile', {
                        method: 'PATCH',
                        headers: {'Content-Type': 'application/json'},
                        body: JSON.stringify({workspace: {tabs: tabs}})
                    });
                }"""
            )
            j5l.wait_for_timeout(450)
            j5l.evaluate("() => window.DeskJ5.go('custom_3zone')")
            j5l.wait_for_timeout(450)
            _check_invariants(j5l, "j5_land_custom_grid3")
            snap(j5l, "05_j5_land_custom_grid3.png")

            # 1f) XSS safety check on Monitor recent log
            j5l.evaluate("() => window.DeskJ5.go('monitor')")
            j5l.evaluate(
                """() => fetch('/api/antigravity/hook', {
                    method: 'POST',
                    headers: {'Content-Type': 'application/json'},
                    body: JSON.stringify({event: 'tool', tool_name: 'xss', message: '<img src=x onerror=\"window.__xss=1\">'})
                })"""
            )
            j5l.wait_for_timeout(500)
            assert not j5l.evaluate("() => Boolean(window.__xss)"), "XSS payload executed!"

            # =========================================================
            # 2) Galaxy J5 Portrait (360x640 @ 2x)
            # =========================================================
            ctx_p = browser.new_context(viewport={"width": 360, "height": 640}, device_scale_factor=2)
            j5p = ctx_p.new_page()
            _attach_error_listeners(j5p, "j5p", console_errors, page_errors, bad_responses)
            j5p.goto(base + "/", wait_until="networkidle")
            j5p.wait_for_function(
                "() => { const el = document.getElementById('nav-pin-ic'); return el && el.querySelector('svg, img'); }",
                timeout=6000,
            )
            j5p.wait_for_timeout(800)

            for view in ("ambient", "visualizer", "music", "deck", "monitor", "tools", "night", "settings"):
                j5p.evaluate(f"() => window.DeskJ5.go('{view}')")
                j5p.wait_for_timeout(400)
                if view == "visualizer":
                    j5p.evaluate(
                        "(frames) => { window.J5Views.visualizer.setDemo(15000); frames.forEach(f => window.J5Views.visualizer.onFFT(f)); }",
                        demo_frames,
                    )
                    j5p.wait_for_timeout(200)
                elif view == "music":
                    j5p.evaluate(
                        "(frames) => { window.J5Views.music.setDemo(15000); frames.forEach(f => window.J5Views.music.onFFT(f)); }",
                        demo_frames,
                    )
                    j5p.wait_for_timeout(200)
                _check_invariants(j5p, f"j5_port_{view}")
                snap(j5p, f"06_j5_port_{view}.png")

            # =========================================================
            # 3) Laptop /studio at 1920x1080 (all 5 tabs + Burn-In X-Ray)
            # =========================================================
            ctx_s = browser.new_context(viewport={"width": 1920, "height": 1080})
            st = ctx_s.new_page()
            _attach_error_listeners(st, "studio", console_errors, page_errors, bad_responses)
            st.goto(base + "/studio", wait_until="networkidle")
            st.wait_for_timeout(1400)

            for tab in ("deck", "workspace", "ambient", "appearance", "system"):
                st.locator(f'[data-tab="{tab}"]').click()
                st.wait_for_timeout(900)
                _check_invariants(st, f"studio_1080_{tab}")
                _assert_phone_scale_fits(st, f"studio_1080_{tab}")

                if tab == "deck":
                    # Bug #3 check: #ed-action select must not clip or overflow its card
                    ed_ok = st.evaluate(
                        """() => {
                            const sel = document.getElementById('ed-action');
                            const card = document.getElementById('dk-btn-editor');
                            if (!sel || !card) return false;
                            const sr = sel.getBoundingClientRect();
                            const cr = card.getBoundingClientRect();
                            return sr.left >= cr.left - 1 && sr.right <= cr.right + 1;
                        }"""
                    )
                    assert ed_ok, "Bug #3 regression: #ed-action overflows #dk-btn-editor"

                if tab == "appearance":
                    # Bug #2 check: Lalezar single-weight font chip must NOT be faux-bold & min-height >= 70px
                    lz = st.evaluate(
                        """() => {
                            const chips = Array.from(document.querySelectorAll('#ap-curated-fonts .font-chip'));
                            const c = chips.find(el => el.innerText.includes('لاله‌زار'));
                            if (!c) return null;
                            const t = c.querySelector('.font-title');
                            return { h: c.getBoundingClientRect().height, w: getComputedStyle(t).fontWeight };
                        }"""
                    )
                    assert lz is not None and lz["w"] == "400" and lz["h"] >= 70, f"Bug #2 Lalezar check failed: {lz}"

                snap(st, f"07_studio_1080_{tab}.png")

            # Burn-In X-Ray overlay capture
            st.locator('[data-tab="deck"]').click()
            st.wait_for_timeout(300)
            st.locator("#pv-xray").click()
            st.wait_for_timeout(300)
            snap(st, "07_studio_1080_xray.png")
            st.locator("#pv-xray").click()

            # Live font switch -> Pinar & live theme switch -> vfd_cyan via Studio -> verify on J5
            st.locator('[data-tab="appearance"]').click()
            st.wait_for_timeout(600)
            pinar_btn = st.locator("#ap-curated-fonts button", has_text="Pinar")
            if pinar_btn.count():
                pinar_btn.first.click()
                j5l.wait_for_function(
                    "() => getComputedStyle(document.documentElement).getPropertyValue('--font-ui').includes('Pinar')",
                    timeout=5000,
                )
            vfd_btn = st.locator("#ap-skins button", has_text="VFD Cyan")
            if vfd_btn.count():
                vfd_btn.first.click()
                j5l.wait_for_function("() => document.body.classList.contains('theme-vfd_cyan')", timeout=5000)

            # =========================================================
            # 4) Laptop /studio at 1366x768 (all 5 tabs, .phone-scale-box)
            # =========================================================
            st.set_viewport_size({"width": 1366, "height": 768})
            st.wait_for_timeout(400)
            for tab in ("deck", "workspace", "ambient", "appearance", "system"):
                st.locator(f'[data-tab="{tab}"]').click()
                st.wait_for_timeout(700)
                _check_invariants(st, f"studio_1366_{tab}")
                _assert_phone_scale_fits(st, f"studio_1366_{tab}")
                snap(st, f"08_studio_1366_{tab}.png")

            browser.close()
            time.sleep(0.15)
    finally:
        app.state.services.profile_store.replace(orig_profile)
        if orig_profile_bytes is not None:
            with open(PROFILE_PATH, "wb") as fh:
                fh.write(orig_profile_bytes)
        server.should_exit = True
        app.state.services.stop()

    assert not page_errors, f"Page errors: {page_errors}"
    assert not console_errors, f"Console errors: {console_errors}"
    assert not bad_responses, f"404/5xx responses: {bad_responses}"
    print(f"PLAYWRIGHT_E2E_PASS | shots={shot_count} | out={out_dir}")


if __name__ == "__main__":
    main()
