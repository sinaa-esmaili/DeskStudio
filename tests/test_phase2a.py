"""Phase 2A contract tests: DSP, WSHub, STRIDE, Win11 guards, schema v2 & J5 invariants."""

from __future__ import annotations

import asyncio
import json
import os
import re

import numpy as np
from fastapi.testclient import TestClient

from server.adapters.antigravity_monitor import _extract_event_fields
from server.adapters.audio_visualizer import DSPState, compute_audio_frame, extract_stereo_lr
from server.adapters.git_radar import parse_git_status_v2
from server.adapters.input_macros import _parse_hotkey_combo, launch_app, make_unicode_inputs, open_folder
from server.adapters.media_gsmtc import _validate_volume_level, extract_oled_accent
from server.app import create_app
from server.services.deadlines_service import DeadlinesService
from server.services.font_manager import FontManager
from server.services.pomodoro_service import PomodoroService
from server.services.profile_store import (
    THEME_SKINS,
    VISUALIZER_MODES,
    WIDGET_CATALOG,
    ProfileStore,
)
from server.utils.atomic_io import read_json_safe, write_json_atomic
from server.utils.security import (
    check_upload_magic,
    is_allowed_origin,
    is_blocked_shell_target,
    validate_remote_node_field,
)
from server.ws_hub import WSHub

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
J5_DIR = os.path.join(BASE_DIR, "static", "j5")


def test_dsp_extract_stereo_lr_avoids_16ch_attenuation() -> None:
    frames = np.zeros((512, 16), dtype=np.float32)
    frames[:, 0] = 0.5
    frames[:, 1] = -0.5
    frames[10, 0] = float("nan")
    left, right = extract_stereo_lr(frames.ravel().tobytes(), 16)
    assert left.shape == (512,)
    assert right.shape == (512,)
    assert abs(float(np.mean(left[11:])) - 0.5) < 1e-4
    assert abs(float(np.mean(right)) + 0.5) < 1e-4
    assert np.isfinite(left).all()


def test_dsp_32band_compute_audio_frame_and_phase() -> None:
    sr = 48000
    t = np.arange(4096, dtype=np.float32) / sr
    sine_l = 0.4 * np.sin(2.0 * np.pi * 100.0 * t)
    sine_r = 0.4 * np.sin(2.0 * np.pi * 100.0 * t)
    st = DSPState(sample_rate=sr, num_bands=32)
    frame = compute_audio_frame(sine_l, sine_r, sr, num_bands=32, state=st, now_mono=10.0)
    assert len(frame["bands"]) == 32
    assert len(frame["wave"]) == 64
    assert len(frame["wave_l"]) == 48
    assert len(frame["wave_r"]) == 48
    assert frame["phase_rho"] > 0.95
    assert isinstance(frame["beat"], bool)
    assert isinstance(frame["bpm"], int)
    assert max(frame["bands"]) > 120
    # Verify anti-phase gives negative phase_rho
    frame_inv = compute_audio_frame(sine_l, -sine_r, sr, num_bands=32, state=st, now_mono=10.1)
    assert frame_inv["phase_rho"] < -0.95


def test_volume_nan_inf_rejected() -> None:
    for bad in (float("nan"), float("inf"), float("-inf")):
        try:
            _validate_volume_level(bad)
            raise AssertionError(f"Should reject {bad}")
        except ValueError:
            pass
    assert _validate_volume_level(0.42) == 0.42
    assert _validate_volume_level(2.5) == 1.0
    assert _validate_volume_level(-1.0) == 0.0

    app = create_app(start_daemons=False)
    try:
        client = TestClient(app)
        r = client.post("/api/media/volume", content='{"level": 1e999}', headers={"Content-Type": "application/json"})
        assert r.status_code == 400
    finally:
        app.state.services.stop()


def test_stride_origin_and_shell_and_remote_node_and_magic_bytes() -> None:
    assert is_allowed_origin("", "127.0.0.1:8765") is True
    assert is_allowed_origin("http://127.0.0.1:8765", "127.0.0.1:8765") is True
    assert is_allowed_origin("http://192.168.1.42:8765", "192.168.1.42:8765") is True
    assert is_allowed_origin("https://evil.example.com", "192.168.1.42:8765") is False

    assert is_blocked_shell_target("powershell.exe") is True
    assert is_blocked_shell_target("cmd /c whoami") is True
    assert is_blocked_shell_target("notepad.exe") is False

    assert validate_remote_node_field("100.64.0.12") is True
    assert validate_remote_node_field("-EncodedCommand") is False
    assert validate_remote_node_field("node; calc") is False

    assert check_upload_magic(".svg", b"<svg xmlns='http://www.w3.org/2000/svg'></svg>") is True
    assert check_upload_magic(".svg", b"<svg><script>alert(1)</script></svg>") is False
    assert check_upload_magic(".png", b"\x89PNG\r\n\x1a\n12345") is True
    assert check_upload_magic(".png", b"not a png") is False

    assert open_folder(r"\\evil-server\share")["ok"] is False
    assert launch_app("powershell")["ok"] is False


def test_hotkey_preserves_minus_and_unicode_surrogate() -> None:
    assert _parse_hotkey_combo("ctrl+-") == ["ctrl", "-"]
    inputs = make_unicode_inputs("\U0001F525")
    assert len(inputs) == 4  # UTF-16-LE surrogate pair (2 down + 2 up)


def test_origin_cswsh_rejected_on_api_and_ws() -> None:
    app = create_app(start_daemons=False)
    try:
        client = TestClient(app)
        r = client.post("/api/macro", json={"action": "unknown"}, headers={"Origin": "https://attacker.example"})
        assert r.status_code == 403
        try:
            with client.websocket_connect("/ws", headers={"Origin": "https://attacker.example"}):
                raise AssertionError("Cross-origin WS should be rejected")
        except Exception:
            pass
    finally:
        app.state.services.stop()


def test_svg_custom_icon_csp_sandbox_headers(tmp_path) -> None:
    app = create_app(start_daemons=False)
    try:
        app.state.services.icons._custom_dir = str(tmp_path)
        svg_file = tmp_path / "test_icon.svg"
        svg_file.write_text('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"></svg>', encoding="utf-8")
        client = TestClient(app)
        r = client.get("/media/custom-icons/test_icon.svg")
        assert r.status_code == 200
        assert "sandbox" in r.headers.get("content-security-policy", "")
        assert r.headers.get("x-content-type-options") == "nosniff"
    finally:
        app.state.services.stop()


def test_ws_hub_fft_mailbox_coalesces_and_respects_subscribe() -> None:
    sent_messages = []

    class FakeWS:
        async def accept(self) -> None:
            pass

        async def send_text(self, msg: str) -> None:
            sent_messages.append(msg)

        async def close(self, code: int = 1000, reason: str = "") -> None:
            pass

    async def _run() -> None:
        hub = WSHub(max_clients=4, send_timeout=1.0, queue_size=8)
        ws = FakeWS()
        assert await hub.connect(ws) is True
        hub.set_subscription(ws, audio_fft=False)
        await hub.broadcast("audio_fft", {"seq": 1})
        await asyncio.sleep(0.05)
        assert not sent_messages
        hub.set_subscription(ws, audio_fft=True)
        await hub.broadcast("audio_fft", {"seq": 2})
        await hub.broadcast("audio_fft", {"seq": 3})
        await asyncio.sleep(0.05)
        assert sent_messages
        last_payload = json.loads(sent_messages[-1])
        assert last_payload["type"] == "audio_fft"
        assert last_payload["data"]["seq"] == 3
        await hub.close_all(1001)

    asyncio.run(_run())


def test_profile_v2_schema_10_skins_24_viz_and_mute_migration(tmp_path) -> None:
    assert len(THEME_SKINS) == 10
    assert "vfd_cyan" in THEME_SKINS
    assert len(VISUALIZER_MODES) == 24
    assert len(WIDGET_CATALOG) == 13

    p_path = tmp_path / "profile.json"
    p_path.write_text(
        json.dumps({
            "schema_version": 2,
            "ambient_quick_actions": [{"id": "qa-mute", "label": "mute", "icon": "lucide:volume-x", "action": "media", "target": "mute"}],
            "appearance": {"custom_accent_hex": "not-a-hex", "visualizer_style": "unknown_viz"},
        }),
        encoding="utf-8",
    )
    store = ProfileStore(path=str(p_path))
    prof = store.get()
    assert prof["schema_version"] == 2
    assert prof["wave"] == 2
    assert prof["ambient_quick_actions"][0]["label"] == "MUTE"
    assert prof["appearance"]["custom_accent_hex"] == ""
    assert prof["appearance"]["visualizer_style"] == "equalizer_cols"
    visible_tabs = [t for t in prof["workspace"]["tabs"] if t["visible"]]
    assert len(visible_tabs) == 7
    assert [t["label"] for t in visible_tabs] == ["LIVE", "VIZ", "MUSIC", "DECK", "SYS", "TOOLS", "SETUP"]


def test_atomic_io_backs_up_corrupt_json(tmp_path) -> None:
    target = tmp_path / "cfg.json"
    target.write_text("{corrupt json", encoding="utf-8")
    loaded = read_json_safe(str(target), lambda: {"ok": True}, backup_corrupt=True)
    assert loaded == {"ok": True}
    assert (tmp_path / "cfg.json.bak").is_file()
    write_json_atomic(str(target), {"saved": 42})
    assert json.loads(target.read_text(encoding="utf-8")) == {"saved": 42}


def test_git_radar_parser_and_antigravity_camelcase() -> None:
    sample = (
        "# branch.head main\n"
        "# branch.ab +2 -1\n"
        "1 .M N... 100644 100644 100644 abc def file.py\n"
        "? new.txt\n"
    )
    parsed = parse_git_status_v2(sample)
    assert parsed["branch"] == "main"
    assert parsed["ahead"] == 2 and parsed["behind"] == 1
    assert parsed["dirty"] == 1 and parsed["untracked"] == 1
    assert parsed["total_changes"] == 2

    ev, tool, _msg = _extract_event_fields({"hookEventName": "PreToolUse", "toolCall": {"name": "run_command"}})
    assert ev == "PreToolUse" and tool == "run_command"


def test_deadlines_and_pomodoro_stats(tmp_path) -> None:
    dl = DeadlinesService(path=str(tmp_path / "deadlines.json"))
    past = dl.add("Old Exam", "2020-01-01T10:00:00")
    assert past["expired"] is True and past["formatted"] == "EXPIRED"
    fut = dl.add("Future Exam", "2030-06-15T10:00:00")
    assert fut["expired"] is False and fut["days_left"] > 100
    assert dl.delete(past["id"])["ok"] is True

    pomo = PomodoroService(stats_path=str(tmp_path / "pomo.json"))
    assert pomo.action("lap")["laps"][0]["index"] == 1
    assert pomo.action("clear_laps")["laps"] == []


def test_dual_fonts_and_oled_accent_and_nosleep_manifest() -> None:
    fm = FontManager()
    assert len(fm.get_curated_display()) == 8
    fa = fm.get_curated()
    lalezar = [f for f in fa if f["id"] == "lalezar"][0]
    assert lalezar["single_weight"] is True

    import io

    from PIL import Image

    img = Image.new("RGB", (32, 32), (20, 200, 120))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    hex_c = extract_oled_accent(buf.getvalue())
    assert re.fullmatch(r"#[0-9A-F]{6}", hex_c)

    nosleep = os.path.join(BASE_DIR, "static", "assets", "nosleep.mp4")
    assert os.path.isfile(nosleep) and os.path.getsize(nosleep) > 500
    with open(nosleep, "rb") as fh:
        assert b"ftyp" in fh.read(16)
    manifest = json.loads(open(os.path.join(J5_DIR, "manifest.json"), encoding="utf-8").read())
    assert manifest["display"] == "fullscreen"
    assert manifest["orientation"] == "landscape"


def test_phase2a_j5_chrome70_invariants() -> None:
    for fname in ("themes.css", "sound_fx.js", "visualizer_engine.js", "visualizer_modes_a.js", "visualizer_modes_b.js"):
        full = os.path.join(J5_DIR, fname)
        assert os.path.isfile(full), f"Missing {full}"
        txt = open(full, "r", encoding="utf-8").read()
        assert "shadowBlur" not in txt, f"shadowBlur in {fname}"
        assert "roundRect(" not in txt, f"roundRect in {fname}"
        assert "backdrop-filter" not in txt, f"backdrop-filter in {fname}"
        assert "accent-color" not in txt, f"accent-color in {fname}"
        assert ".finally(" not in txt, f"Promise.finally in {fname}"
        assert "??" not in txt, f"nullish coalescing in {fname}"
        assert "?." not in txt, f"optional chaining in {fname}"
        if fname.endswith(".js"):
            assert "getComputedStyle(" not in txt, f"getComputedStyle in {fname}"

    themes_css = open(os.path.join(J5_DIR, "themes.css"), "r", encoding="utf-8").read()
    for skin_id in THEME_SKINS:
        assert f"body.theme-{skin_id}" in themes_css, f"Missing theme class body.theme-{skin_id}"
