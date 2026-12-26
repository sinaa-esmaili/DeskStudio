"""Red-team resilience, concurrency, security & lifecycle tests for Desk Studio v2."""

from __future__ import annotations

import json
import os
import tempfile
import threading

from fastapi.testclient import TestClient

from server.app import create_app
from server.services.macro_dispatcher import dispatch_macro
from server.services.profile_store import ProfileStore
from server.services.wallpaper_manager import _nice_label


def test_repeated_app_lifecycle_no_crash_no_thread_leak() -> None:
    baseline = threading.active_count()
    for _ in range(5):
        app = create_app(start_daemons=False)
        client = TestClient(app)
        assert client.get("/api/health").status_code == 200
        app.state.services.stop()
    assert threading.active_count() <= baseline + 2


def test_concurrent_profile_patches_atomic_json() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        path = os.path.join(tmp, "profile.json")
        store = ProfileStore(path=path)
        accents = ["amber", "nothing_red", "phosphor", "optitron", "crimson_night"]
        errors = []

        def worker(idx: int) -> None:
            try:
                for step in range(8):
                    store.patch({"appearance": {"accent": accents[(idx + step) % len(accents)], "dim_level": (step * 7) % 80}})
            except Exception as exc:
                errors.append(exc)

        threads = [threading.Thread(target=worker, args=(i,)) for i in range(8)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        assert not errors
        with open(path, "r", encoding="utf-8") as fh:
            data = json.load(fh)
        assert data["schema_version"] == 2
        assert data["appearance"]["accent"] in accents


def test_ws_malformed_json_stays_alive() -> None:
    app = create_app(start_daemons=False)
    try:
        client = TestClient(app)
        with client.websocket_connect("/ws") as ws:
            assert ws.receive_json()["type"] == "full_state"
            ws.send_text("{not valid json!!!")
            ws.send_json({"type": "ping", "ts": 999})
            msg = ws.receive_json()
            assert msg["type"] == "pong"
            assert msg["ts"] == 999
    finally:
        app.state.services.stop()


def test_macro_rejects_unsafe_urls_and_unknown_actions() -> None:
    assert dispatch_macro("url", "javascript:alert(1)", None)["ok"] is False
    assert dispatch_macro("url", "file:///C:/Windows/System32", None)["ok"] is False
    assert dispatch_macro("does_not_exist", "", None)["ok"] is False


def test_path_traversal_all_media_routes() -> None:
    app = create_app(start_daemons=False)
    try:
        client = TestClient(app)
        for route in (
            "/media/wallpapers/..%2Fsecret.mp4",
            "/media/fonts/..%2Fsecret.ttf",
            "/media/custom-icons/..%2Fsecret.svg",
        ):
            r = client.get(route)
            assert r.status_code == 404, f"Expected 404 for {route}, got {r.status_code}"
    finally:
        app.state.services.stop()


def test_nice_label_cleans_hashes_and_resolutions() -> None:
    assert _nice_label("cSemsRIouC-porsche-911-gt3-rs-live-wallpaper.mp4") == "Porsche 911 GT3 RS"
    assert _nice_label("t4bXx6vBu1-bmw-m3-e30.mp4") == "BMW M3 E30"
    assert _nice_label("supra-a80-coastal-chill.1920x1080.mp4") == "Supra A80 Coastal Chill"
    assert _nice_label("0a721ebb28_zero-two-toyota-gr-86-4k-live.mp4") == "Zero Two Toyota GR 86"


def test_media_adapter_gc_no_com_crash() -> None:
    import gc

    from server.adapters.media_gsmtc import MediaGSMTCAdapter

    for _ in range(5):
        m = MediaGSMTCAdapter(start_thread=False)
        assert m.get()["backend"] in ("winrt", "powershell-fallback")
        m.stop()
        del m
        gc.collect()


def test_run_py_prints_urls_and_qr() -> None:
    import socket
    import subprocess
    import sys
    import time
    import urllib.request

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]

    env = dict(os.environ)
    env["PYTHONUTF8"] = "1"
    env["PYTHONUNBUFFERED"] = "1"
    proc = subprocess.Popen(
        [sys.executable, "run.py", "--no-browser", "--port", str(port)],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        env=env,
    )
    try:
        ready = False
        for _ in range(40):
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=0.4) as r:
                    if r.status == 200:
                        ready = True
                        break
            except Exception:
                time.sleep(0.2)
        assert ready, "run.py did not become healthy in time"
    finally:
        proc.terminate()
        try:
            out, _ = proc.communicate(timeout=4)
        except Exception:
            proc.kill()
            out, _ = proc.communicate(timeout=2)

    assert "Desk Studio v2" in out
    assert "J5 Display (Wi-Fi)" in out
    assert "Studio Customizer" in out


def test_hook_notify_cli_contract(tmp_path) -> None:
    import subprocess
    import sys

    live_events = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "antigravity_events.jsonl")
    before_bytes = open(live_events, "rb").read() if os.path.isfile(live_events) else None

    ev_file = tmp_path / "events.jsonl"
    env = dict(os.environ)
    env["DESK_STUDIO_EVENTS_FILE"] = str(ev_file)
    env["DESK_STUDIO_NO_HTTP"] = "1"
    proc = subprocess.run(
        [sys.executable, "server/hook_notify.py"],
        input=json.dumps({"event": "PreToolUse", "tool_name": "_internal_test_probe"}),
        capture_output=True,
        text=True,
        timeout=10,
        env=env,
    )
    assert proc.returncode == 0, f"hook_notify exited {proc.returncode}: {proc.stderr}"
    assert proc.stdout.strip() == "{}", f"Expected '{{}}', got {proc.stdout!r}"
    assert ev_file.is_file()
    assert "_internal_test_probe" in ev_file.read_text(encoding="utf-8")

    after_bytes = open(live_events, "rb").read() if os.path.isfile(live_events) else None
    assert after_bytes == before_bytes, "hook_notify test must never pollute live data/antigravity_events.jsonl"


def test_profile_revision_strictly_monotonic_and_mute_migration(tmp_path) -> None:
    p_path = tmp_path / "profile.json"
    p_path.write_text(
        json.dumps({
            "schema_version": 2,
            "revision": 5,
            "ambient_quick_actions": [{"id": "qa-mute", "label": "mute", "icon": "lucide:volume-x", "action": "media", "target": "mute"}],
        }),
        encoding="utf-8",
    )
    store = ProfileStore(path=str(p_path))
    p0 = store.get()
    assert p0["ambient_quick_actions"][0]["label"] == "MUTE"
    r0 = p0["revision"]
    p1 = store.patch({"appearance": {"dim_level": 10}})
    p2 = store.patch({"appearance": {"theme": "vfd_cyan"}})
    assert p1["revision"] == r0 + 1
    assert p2["revision"] == r0 + 2
