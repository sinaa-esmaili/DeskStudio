"""Adapter & service unit tests for Desk Studio v2."""

from __future__ import annotations

import ctypes
import json
import os
import tempfile
import types

import numpy as np

from server.adapters.audio_visualizer import compute_spectrum_bands
from server.adapters.input_macros import get_input_struct_size
from server.adapters.remote_node_monitor import RemoteNodeMonitorAdapter
from server.adapters.system_telemetry import (
    filter_lan_candidates,
    get_recycle_bin_struct_size,
    get_server_clock,
)
from server.services.clipboard_service import ClipboardNotesService
from server.services.font_manager import FontManager
from server.services.pomodoro_service import PomodoroService
from server.services.wallpaper_manager import WallpaperManager


def test_win32_input_struct_size() -> None:
    expected = 40 if ctypes.sizeof(ctypes.c_void_p) == 8 else 28
    assert get_input_struct_size() == expected


def test_recycle_bin_struct_size() -> None:
    expected = 24 if ctypes.sizeof(ctypes.c_void_p) == 8 else 20
    assert get_recycle_bin_struct_size() == expected


def test_lan_filter_ignores_tun_and_prefers_lan() -> None:
    def addr(ip: str):
        return types.SimpleNamespace(family=2, address=ip)

    def stat(up: bool):
        return types.SimpleNamespace(isup=up)

    addrs = {
        "throne-tun": [addr("172.19.0.1")],
        "NetBird wt0": [addr("100.64.12.34")],
        "Wi-Fi": [addr("192.168.1.42")],
        "Loopback": [addr("127.0.0.1")],
        "FakeBench": [addr("198.18.0.5")],
    }
    stats = {k: stat(True) for k in addrs}
    ranked = filter_lan_candidates(addrs, stats)
    assert ranked
    assert ranked[0][1] == "Wi-Fi"
    assert ranked[0][2] == "192.168.1.42"


def test_fft_spectrum_silence_and_sine_peak() -> None:
    sr = 48000
    silent = np.zeros(1024, dtype=np.float32)
    bands_sil, rms_sil = compute_spectrum_bands(silent, sr, num_bands=20)
    assert len(bands_sil) == 20
    assert max(bands_sil) == 0
    assert rms_sil == 0.0

    # 1 kHz pure sine should produce strong mid-band energy
    t = np.arange(2048, dtype=np.float32) / sr
    sine = 0.5 * np.sin(2.0 * np.pi * 1000.0 * t)
    bands_tone, rms_tone = compute_spectrum_bands(sine, sr, num_bands=20)
    assert rms_tone > 0.2
    assert max(bands_tone) > 150
    peak_idx = bands_tone.index(max(bands_tone))
    assert 6 <= peak_idx <= 14


def test_server_clock_has_jalali() -> None:
    clk = get_server_clock()
    assert clk["hhmm"]
    assert clk["jalali"]
    assert clk["jalali_human"]


def test_remote_node_strictly_conditional() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        marker = os.path.join(tmp, "job.json")
        fake_script = os.path.join(tmp, "Test-RemoteNode.ps1")
        mon = RemoteNodeMonitorAdapter(marker_path=marker, script_path=fake_script)
        st = mon.get()
        assert st["visible"] is False
        assert st["configured"] is False

        with open(marker, "w", encoding="utf-8") as fh:
            json.dump({"active": True, "job_name": "render-chalet"}, fh)
        st2 = mon.get()
        assert st2["visible"] is True
        assert st2["active_job"]["job_name"] == "render-chalet"

        os.remove(marker)
        assert mon.dismiss()["visible"] is False

        # Dismiss must hide immediately even while an on-demand check is in flight
        mon._manual_open = True
        mon._checking = True
        assert mon.get()["visible"] is True
        assert mon.dismiss()["visible"] is False


def test_wallpaper_path_traversal_blocked() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        wm = WallpaperManager(
            lib_dir=tmp,
            thumbs_dir=os.path.join(tmp, "t"),
            proxies_dir=os.path.join(tmp, "p"),
            uploads_dir=os.path.join(tmp, "u"),
        )
        assert wm.get_item("../secret.mp4") is None
        assert wm.resolve_media_path("..\\windows\\system32\\config") is None


def test_font_manager_curated_excludes_kalamehweb() -> None:
    fm = FontManager()
    curated = fm.get_curated()
    assert curated
    for f in curated:
        assert "kalamehweb" not in f["id"].lower()
        assert "kalamehweb" not in f["label"].lower()
    assert any(f["id"] == "vazir" for f in curated)


def test_pomodoro_and_notes_persistence() -> None:
    pomo = PomodoroService()
    assert pomo.get()["phase"] == "work"
    assert pomo.action("start")["running"] is True
    assert pomo.action("pause")["running"] is False
    assert pomo.action("custom", custom_seconds=120)["formatted"] == "02:00"
    assert pomo.action("skip")["phase"] == "work"

    with tempfile.TemporaryDirectory() as tmp:
        notes_path = os.path.join(tmp, "notes.json")
        svc = ClipboardNotesService(notes_path=notes_path)
        saved = svc.set_notes("یادداشت تست فارسی ۱۲۳")
        assert saved["text"] == "یادداشت تست فارسی ۱۲۳"
        svc2 = ClipboardNotesService(notes_path=notes_path)
        assert svc2.get_notes()["text"] == "یادداشت تست فارسی ۱۲۳"


def test_multi_action_macro_parsing_and_bounds() -> None:
    from server.services.macro_dispatcher import dispatch_macro, parse_multi_steps

    steps = parse_multi_steps("media:mute; wait:120; lock_pc; invalid:x")
    assert steps == [("media", "mute"), ("wait", "120"), ("lock_pc", ""), ("invalid", "x")]
    assert len(parse_multi_steps(";".join(["wait:10"] * 15))) == 10

    # Recursive multi must be rejected safely
    res = dispatch_macro("multi", "multi:wait:10", None)
    assert res["ok"] is False
    assert res["action"] == "multi"


def test_cpu_percent_matches_core_average() -> None:
    from server.adapters.system_telemetry import TelemetryAdapter

    t = TelemetryAdapter(interval=60.0, ping_interval=60.0, geo_interval=60.0, start_thread=False)
    try:
        data = t.get()
        cores = data["cpu_cores"]
        assert cores
        expected = round(sum(cores) / len(cores), 1)
        assert abs(data["cpu_percent"] - expected) <= 0.2
    finally:
        t.stop()


def test_win32_mouse_input_structs() -> None:
    from server.adapters.input_macros import INPUT_MOUSE, make_mouse_move_input, make_mouse_wheel_input

    wh = make_mouse_wheel_input(-360)
    assert wh.type == INPUT_MOUSE
    assert wh.union.mi.mouseData == (-360 & 0xFFFFFFFF)

    mv = make_mouse_move_input(1, -1)
    assert mv.type == INPUT_MOUSE
    assert mv.union.mi.dx == 1 and mv.union.mi.dy == -1


def test_dsp_32band_tilt_agc_bin_clamp_and_beat_bpm() -> None:
    from server.adapters.audio_visualizer import DSPState, compute_audio_frame

    sr = 48000
    st = DSPState(sample_rate=sr, num_bands=32)
    for mask in st.band_masks:
        if mask is not None:
            assert bool(mask[0]) is False, "DC bin 0 must never be included"
    for lo, hi in zip(st.interp_lo, st.interp_hi):
        assert lo >= 1 and hi >= 1, "FFT interpolation bins must be clamped >= 1"
    assert float(st.tilt_db[-1]) > float(st.tilt_db[0]), "+3.2 dB/oct tilt must lift highs over lows"

    # Quiet sine should push AGC gain positive after >=8 frames
    t = np.arange(4096, dtype=np.float32) / sr
    quiet = 0.015 * np.sin(2.0 * np.pi * 440.0 * t)
    for i in range(12):
        compute_audio_frame(quiet, quiet, sr, num_bands=32, state=st, now_mono=1.0 + i * 0.05)
    assert st.agc_gain_db > 0.0

    # Synthetic 120 BPM kick pulse train (every 0.5s) should detect beat & bpm in 60..190
    st_beat = DSPState(sample_rate=sr, num_bands=32)
    silence = np.zeros(4096, dtype=np.float32)
    kick = 0.7 * np.sin(2.0 * np.pi * 65.0 * t)
    beats_seen = 0
    bpm_seen = 0
    for step in range(45):
        now_m = 10.0 + step * 0.05
        is_kick = (step % 10 == 0) and step >= 10
        sig = kick if is_kick else silence
        fr = compute_audio_frame(sig, sig, sr, num_bands=32, state=st_beat, now_mono=now_m)
        if fr["beat"]:
            beats_seen += 1
        if fr["bpm"]:
            bpm_seen = fr["bpm"]
    assert beats_seen >= 2
    assert 60 <= bpm_seen <= 190


def test_audio_visualizer_reload_device_recreates_session() -> None:
    from unittest.mock import MagicMock

    import server.adapters.audio_visualizer as av_mod

    pa_instances = []

    class FakeStream:
        def start_stream(self) -> None:
            pass

        def stop_stream(self) -> None:
            pass

        def close(self) -> None:
            pass

    class FakePyAudio:
        paWASAPI = 13
        paFloat32 = 1
        paContinue = 0

        def __init__(self) -> None:
            self.terminated = False
            pa_instances.append(self)

        def get_host_api_info_by_type(self, _t):
            return {"defaultOutputDevice": 0}

        def get_device_info_by_index(self, _i):
            return {"index": 0, "name": "Speakers", "isLoopbackDevice": True, "defaultSampleRate": 48000, "maxInputChannels": 2}

        def get_loopback_device_info_generator(self):
            return []

        def open(self, **_kwargs):
            return FakeStream()

        def terminate(self) -> None:
            self.terminated = True

    orig_pa = av_mod.pyaudio
    fake_mod = MagicMock()
    fake_mod.PyAudio = FakePyAudio
    fake_mod.paWASAPI = 13
    fake_mod.paFloat32 = 1
    fake_mod.paContinue = 0
    av_mod.pyaudio = fake_mod
    try:
        adapter = av_mod.AudioVisualizerAdapter(start_thread=True)
        import time

        for _ in range(30):
            if len(pa_instances) >= 1:
                break
            time.sleep(0.05)
        assert len(pa_instances) >= 1
        first_pa = pa_instances[0]
        adapter.reload_device()
        for _ in range(40):
            if len(pa_instances) >= 2 and first_pa.terminated:
                break
            time.sleep(0.05)
        adapter.stop()
        assert len(pa_instances) >= 2
        assert first_pa.terminated is True
    finally:
        av_mod.pyaudio = orig_pa


def test_extract_oled_accent_vivid_and_fallback() -> None:
    import io
    import re

    from PIL import Image

    from server.adapters.media_gsmtc import extract_oled_accent

    assert extract_oled_accent(b"") == ""
    assert extract_oled_accent(b"not-an-image") == ""

    black = io.BytesIO()
    Image.new("RGB", (16, 16), (0, 0, 0)).save(black, format="PNG")
    assert extract_oled_accent(black.getvalue()) == ""

    vivid = io.BytesIO()
    Image.new("RGB", (16, 16), (255, 64, 40)).save(vivid, format="PNG")
    hex_c = extract_oled_accent(vivid.getvalue())
    assert re.fullmatch(r"#[0-9A-F]{6}", hex_c)


def test_clipboard_global_free_on_set_failure() -> None:
    from unittest.mock import patch

    import server.services.clipboard_service as cs

    freed = []
    closed = []

    with (
        patch.object(cs.user32, "OpenClipboard", return_value=1),
        patch.object(cs.user32, "CloseClipboard", side_effect=lambda: closed.append(True) or 1),
        patch.object(cs.user32, "EmptyClipboard", return_value=1),
        patch.object(cs.user32, "SetClipboardData", return_value=0),
        patch.object(cs.kernel32, "GlobalAlloc", return_value=0x1234),
        patch.object(cs.kernel32, "GlobalLock", return_value=0),
    ):
        with patch.object(cs.kernel32, "GlobalFree", side_effect=lambda h: freed.append(h) or 0):
            assert cs._write_win_clipboard("hi") is False
    assert freed == [0x1234]
    assert closed == [True]


def test_git_radar_env_sets_optional_locks_zero() -> None:
    from server.adapters.git_radar import _git_env

    env = _git_env()
    assert env["GIT_OPTIONAL_LOCKS"] == "0"
    assert env["GIT_TERMINAL_PROMPT"] == "0"


def test_antigravity_wpn_stat_guard_skips_unchanged_db(tmp_path) -> None:
    from unittest.mock import patch

    from server.adapters.antigravity_monitor import AntigravityMonitorAdapter

    fake_db = tmp_path / "Microsoft" / "Windows" / "Notifications" / "wpndatabase.db"
    fake_db.parent.mkdir(parents=True)
    fake_db.write_bytes(b"sqlite-placeholder")
    st = os.stat(fake_db)
    mon = AntigravityMonitorAdapter(start_thread=False)
    mon._last_wpn_sig = (st.st_mtime_ns, st.st_size, 0, 0)
    with patch.dict(os.environ, {"LOCALAPPDATA": str(tmp_path)}):
        with patch("server.adapters.antigravity_monitor.shutil.copy2") as mock_copy:
            mon._scan_windows_toasts()
            mock_copy.assert_not_called()


def test_media_control_falls_back_to_hid_media_key() -> None:
    from unittest.mock import patch

    import server.adapters.media_gsmtc as mg

    adapter = mg.MediaGSMTCAdapter(start_thread=False)
    sent_vks: list[int] = []

    async def _returns_false(_act: str) -> bool:
        return False

    async def _raises(_act: str) -> bool:
        raise RuntimeError("winrt boom")

    try:
        with (
            patch.object(mg, "_HAS_WINRT", True),
            patch.object(mg, "send_media_key", side_effect=lambda vk: sent_vks.append(vk) or True),
            patch.object(adapter, "_control_winrt_async", side_effect=_returns_false),
        ):
            for act, expected_vk in (("play_pause", 0xB3), ("next", 0xB0), ("prev", 0xB1)):
                res = adapter.control(act)
                assert res["ok"] is True
                assert res["fallback"] == "hid_media_key"
                assert sent_vks[-1] == expected_vk

        with (
            patch.object(mg, "_HAS_WINRT", True),
            patch.object(mg, "send_media_key", side_effect=lambda vk: sent_vks.append(vk) or True),
            patch.object(adapter, "_control_winrt_async", side_effect=_raises),
        ):
            res = adapter.control("play_pause")
            assert res["ok"] is True
            assert res["fallback"] == "hid_media_key"
            assert sent_vks[-1] == 0xB3
    finally:
        adapter.stop()
