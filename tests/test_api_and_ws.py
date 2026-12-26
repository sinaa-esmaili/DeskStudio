"""FastAPI REST & WebSocket integration tests for Desk Studio v2."""

from __future__ import annotations

import os
import tempfile

from fastapi.testclient import TestClient

from server.app import create_app


def _make_client():
    app = create_app(start_daemons=False)
    return TestClient(app), app


def test_health_and_state() -> None:
    client, app = _make_client()
    try:
        r = client.get("/api/health")
        assert r.status_code == 200
        assert r.json()["ok"] is True

        s = client.get("/api/state")
        assert s.status_code == 200
        data = s.json()
        assert "profile" in data
        assert "telemetry" in data
        assert "remote_node" in data
        assert data["remote_node"]["visible"] is False
        assert data["remote_node"]["configured"] is False
    finally:
        app.state.services.stop()


def test_pages_served() -> None:
    client, app = _make_client()
    try:
        assert client.get("/").status_code == 200
        assert client.get("/studio").status_code == 200
        assert client.get("/api/icons").json()["count"] >= 60
    finally:
        app.state.services.stop()


def test_profile_patch_and_ws_broadcast() -> None:
    client, app = _make_client()
    orig_profile = client.get("/api/profile").json()
    try:
        with client.websocket_connect("/ws") as ws1, client.websocket_connect("/ws") as ws2:
            init1 = ws1.receive_json()
            init2 = ws2.receive_json()
            assert init1["type"] == "full_state"
            assert init2["type"] == "full_state"

            ws1.send_json({"type": "ping", "ts": 123})
            pong = ws1.receive_json()
            assert pong["type"] == "pong"
            assert pong["ts"] == 123

            r = client.patch("/api/profile", json={"appearance": {"accent": "phosphor"}})
            assert r.status_code == 200
            assert r.json()["appearance"]["accent"] == "phosphor"

            evt1 = ws1.receive_json()
            evt2 = ws2.receive_json()
            assert evt1["type"] == "profile_updated"
            assert evt2["type"] == "profile_updated"
            assert evt2["data"]["profile"]["appearance"]["accent"] == "phosphor"
    finally:
        client.put("/api/profile", json=orig_profile)
        app.state.services.stop()


def test_wallpaper_range_206_and_416() -> None:
    client, app = _make_client()
    try:
        with tempfile.TemporaryDirectory() as tmp:
            fpath = os.path.join(tmp, "sample.mp4")
            with open(fpath, "wb") as fh:
                fh.write(b"0123456789ABCDEF")
            app.state.services.wallpapers._uploads_dir = tmp
            app.state.services.wallpapers.refresh_index()
            items = [i for i in app.state.services.wallpapers.list_wallpapers() if i["name"] == "sample.mp4"]
            assert items
            wid = items[0]["id"]

            r206 = client.get(f"/media/wallpapers/{wid}?proxy=0", headers={"Range": "bytes=0-3"})
            assert r206.status_code == 206
            assert r206.content == b"0123"
            assert "bytes 0-3/16" in r206.headers.get("content-range", "")

            r416 = client.get(f"/media/wallpapers/{wid}?proxy=0", headers={"Range": "bytes=999-1000"})
            assert r416.status_code == 416
    finally:
        app.state.services.stop()


def test_lan_info_and_qr_png() -> None:
    client, app = _make_client()
    try:
        info = client.get("/api/lan-info?port=8765").json()
        assert info["j5_url"].endswith(":8765/")
        qr = client.get("/api/qr?port=8765")
        assert qr.status_code == 200
        assert qr.content[:4] == b"\x89PNG"
    finally:
        app.state.services.stop()


def test_antigravity_hook_and_pomodoro_ws_broadcast() -> None:
    client, app = _make_client()
    try:
        with client.websocket_connect("/ws") as ws:
            assert ws.receive_json()["type"] == "full_state"
            r = client.post("/api/antigravity/hook", json={"event": "Stop", "message": "done test"})
            assert r.status_code == 200
            evt = ws.receive_json()
            assert evt["type"] == "antigravity"
            assert evt["data"]["state"] == "done"

            r2 = client.post("/api/pomodoro/action", json={"action": "custom", "custom_seconds": 180})
            assert r2.status_code == 200
            evt2 = ws.receive_json()
            assert evt2["type"] == "pomodoro"
            assert evt2["data"]["formatted"] == "03:00"
    finally:
        app.state.services.stop()


def test_notes_workbench_and_icon_upload_validation() -> None:
    client, app = _make_client()
    orig_notes = client.get("/api/notes").json().get("text", "")
    try:
        r = client.post("/api/notes", json={"text": "تست یادداشت"})
        assert r.status_code == 200
        assert client.get("/api/notes").json()["text"] == "تست یادداشت"

        wb = client.get("/api/workbench")
        assert wb.status_code == 200
        assert isinstance(wb.json()["skill_packs"], list)
        assert isinstance(wb.json()["mcp_profiles"], list)

        bad_icon = client.post(
            "/api/icons/upload",
            files={"file": ("bad.svg", b"not an svg at all", "image/svg+xml")},
        )
        assert bad_icon.status_code == 200
        assert bad_icon.json()["ok"] is False
    finally:
        client.post("/api/notes", json={"text": orig_notes})
        app.state.services.stop()


def test_favicon_no_404() -> None:
    client, app = _make_client()
    try:
        r = client.get("/favicon.ico")
        assert r.status_code == 200
        assert "svg" in r.headers.get("content-type", "")
    finally:
        app.state.services.stop()


def test_ws_disconnect_cleanup_and_rehydration() -> None:
    client, app = _make_client()
    orig = client.get("/api/profile").json()
    try:
        with client.websocket_connect("/ws") as ws:
            assert ws.receive_json()["type"] == "full_state"
            assert app.state.services.ws_hub.client_count == 1
        assert app.state.services.ws_hub.client_count == 0
        client.patch("/api/profile", json={"appearance": {"accent": "nothing_red"}})
        with client.websocket_connect("/ws") as ws2:
            init = ws2.receive_json()
            assert init["type"] == "full_state"
            assert init["data"]["profile"]["appearance"]["accent"] == "nothing_red"
    finally:
        client.put("/api/profile", json=orig)
        app.state.services.stop()


def test_antigravity_xss_payload_stored_safely() -> None:
    client, app = _make_client()
    try:
        xss = '<script>alert(1)</script>'
        r = client.post("/api/antigravity/hook", json={"event": "tool", "tool_name": xss, "message": xss})
        assert r.status_code == 200
        ag = client.get("/api/antigravity").json()
        assert ag["message"] == xss
    finally:
        app.state.services.stop()


def test_alert_broadcast() -> None:
    client, app = _make_client()
    try:
        with client.websocket_connect("/ws") as ws:
            assert ws.receive_json()["type"] == "full_state"
            r = client.post("/api/alert/test", json={"kind": "waiting"})
            assert r.status_code == 200
            evt = ws.receive_json()
            assert evt["type"] == "test_alert"
            assert evt["data"]["kind"] == "waiting"
    finally:
        app.state.services.stop()


def test_multi_action_macro_endpoint() -> None:
    client, app = _make_client()
    try:
        r = client.post("/api/macro", json={"action": "multi", "target": "wait:10; wait:15"})
        assert r.status_code == 200
        body = r.json()
        assert body["ok"] is True
        assert body["action"] == "multi"
        assert len(body["steps"]) == 2
    finally:
        app.state.services.stop()


def test_run_module_importable_and_hook_install_temp() -> None:
    import json

    import run as run_mod
    from server.adapters.antigravity_monitor import install_hook

    assert callable(run_mod.main)
    with tempfile.TemporaryDirectory() as tmp:
        hooks_path = os.path.join(tmp, "hooks.json")
        res1 = install_hook(hooks_path=hooks_path)
        res2 = install_hook(hooks_path=hooks_path)
        assert res1["ok"] is True and res2["ok"] is True
        with open(hooks_path, "r", encoding="utf-8") as fh:
            data = json.load(fh)
        assert len(data["hooks"]["PreToolUse"]) == 1
        assert len(data["hooks"]["Stop"]) == 1


def test_ws_hub_backpressure_queue_eviction_and_slow_client_isolation() -> None:
    import asyncio
    import json

    from server.ws_hub import WSHub

    fast_msgs = []
    closed_slow = []

    class FastWS:
        async def accept(self) -> None:
            pass

        async def send_text(self, msg: str) -> None:
            fast_msgs.append(json.loads(msg))

        async def close(self, code: int = 1000, reason: str = "") -> None:
            pass

    class SlowWS:
        async def accept(self) -> None:
            pass

        async def send_text(self, _msg: str) -> None:
            await asyncio.sleep(1.0)

        async def close(self, code: int = 1000, reason: str = "") -> None:
            closed_slow.append(code)

    async def _run() -> None:
        hub = WSHub(max_clients=4, send_timeout=0.05, queue_size=4)
        fast = FastWS()
        slow = SlowWS()
        assert await hub.connect(fast) is True
        assert await hub.connect(slow) is True
        for i in range(6):
            await hub.broadcast("evt", {"i": i})
        await hub.broadcast("audio_fft", {"seq": 10})
        await hub.broadcast("audio_fft", {"seq": 11})
        await asyncio.sleep(0.18)
        assert any(m["type"] == "evt" for m in fast_msgs)
        fft_msgs = [m for m in fast_msgs if m["type"] == "audio_fft"]
        assert fft_msgs and fft_msgs[-1]["data"]["seq"] == 11
        assert closed_slow, "Slow client must be evicted on send timeout"
        await hub.close_all(1001)

    asyncio.run(_run())


def test_volume_nan_inf_and_bool_rejected_on_all_endpoints() -> None:
    client, app = _make_client()
    try:
        for raw_body in ('{"level": NaN}', '{"level": 1e999}', '{"level": true}', '{"level": false}', '{"level": "bad"}'):
            r1 = client.post("/api/media/volume", content=raw_body, headers={"Content-Type": "application/json"})
            assert r1.status_code == 400, f"media/volume accepted {raw_body}: {r1.status_code}"
            r2 = client.post("/api/audio/sessions/1234/volume", content=raw_body, headers={"Content-Type": "application/json"})
            assert r2.status_code == 400, f"session/volume accepted {raw_body}: {r2.status_code}"
            r3 = client.post("/api/system/brightness", content=raw_body, headers={"Content-Type": "application/json"})
            assert r3.status_code == 400, f"brightness accepted {raw_body}: {r3.status_code}"
        for raw_pos in ('{"position_sec": NaN}', '{"position_sec": -1}', '{"position_sec": true}', '{"position_sec": 1e999}'):
            r4 = client.post("/api/media/seek", content=raw_pos, headers={"Content-Type": "application/json"})
            assert r4.status_code == 400, f"media/seek accepted {raw_pos}: {r4.status_code}"
    finally:
        app.state.services.stop()


def test_origin_cswsh_rejected_cross_host_port_and_null() -> None:
    from server.utils.security import is_allowed_origin

    assert is_allowed_origin("http://192.168.1.42:8765", "192.168.1.42:8765") is True
    assert is_allowed_origin("http://127.0.0.1:8765", "127.0.0.1:8765") is True
    assert is_allowed_origin("http://192.168.1.99:8765", "192.168.1.42:8765") is False
    assert is_allowed_origin("http://127.0.0.1:3000", "127.0.0.1:8765") is False
    assert is_allowed_origin("https://attacker.example", "127.0.0.1:8765") is False
    assert is_allowed_origin("null", "127.0.0.1:8765") is False

    client, app = _make_client()
    try:
        for bad_origin in ("https://attacker.example", "null", "http://192.168.1.99:8765", "http://127.0.0.1:3000"):
            r = client.post(
                "/api/macro",
                json={"action": "unknown"},
                headers={"Origin": bad_origin, "Host": "127.0.0.1:8765"},
            )
            assert r.status_code == 403, f"Expected 403 for {bad_origin}"
            try:
                with client.websocket_connect("/ws", headers={"Origin": bad_origin, "Host": "127.0.0.1:8765"}):
                    raise AssertionError(f"WS should reject {bad_origin}")
            except Exception:
                pass
    finally:
        app.state.services.stop()


def test_appearance_legacy_accents_10_skins_24_viz_and_dual_fonts() -> None:
    from server.services.profile_store import ProfileStore

    client, app = _make_client()
    try:
        with tempfile.TemporaryDirectory() as tmp:
            app.state.services.profile_store = ProfileStore(path=os.path.join(tmp, "profile.json"))
            st = client.get("/api/state").json()
            assert len(st["theme_skins"]) == 10
            assert "vfd_cyan" in st["theme_skins"]
            assert len(st["visualizer_modes"]) == 24
            assert len(st["widget_catalog"]) == 13

            fonts = client.get("/api/fonts").json()
            assert len(fonts["curated"]) >= 4
            assert len(fonts["curated_display"]) == 8

            for acc in ("amber", "nothing_red", "phosphor", "optitron", "crimson_night"):
                r = client.patch("/api/profile", json={"appearance": {"accent": acc}})
                assert r.status_code == 200
                assert r.json()["appearance"]["accent"] == acc
    finally:
        app.state.services.stop()


def test_workspace_custom_tab_crud_and_automation_sanitization(tmp_path) -> None:
    from server.services.profile_store import ProfileStore

    client, app = _make_client()
    try:
        store = ProfileStore(path=str(tmp_path / "profile.json"))
        app.state.services.profile_store = store

        # Add grid_3 custom tab & reorder
        prof = store.get()
        tabs = list(prof["workspace"]["tabs"])
        tabs.insert(0, {
            "id": "custom_dev",
            "label": "DEV3",
            "label_fa": "توسعه",
            "icon": "lucide:terminal",
            "visible": True,
            "builtin": False,
            "template": "grid_3",
            "slots": ["antigravity_cmd", "git_deadlines", "weather_aqi"],
        })
        r = client.patch("/api/profile", json={"workspace": {"tabs": tabs}})
        assert r.status_code == 200
        res_tabs = r.json()["workspace"]["tabs"]
        assert res_tabs[0]["id"] == "custom_dev"
        assert res_tabs[0]["template"] == "grid_3"

        # Hiding all tabs must still enforce >= 1 visible tab
        hidden_tabs = [dict(t, visible=False) for t in res_tabs]
        r2 = client.patch("/api/profile", json={"workspace": {"tabs": hidden_tabs}})
        assert any(t["visible"] for t in r2.json()["workspace"]["tabs"])

        # Automation sanitization: invalid night_schedule rejected, app_rules capped at 16
        bad_rules = [{"exe": f"app{i}.exe", "page_id": "ai"} for i in range(25)] + [{"exe": "", "page_id": "ai"}]
        r3 = client.patch("/api/profile", json={
            "automation": {
                "night_schedule": {"enabled": True, "start": '"><im', "end": "99:99"},
                "app_rules": bad_rules,
            },
            "ambient_quick_actions": [{"id": "qa-1", "label": "mute", "icon": "lucide:volume-x", "action": "media", "target": "mute"}],
        })
        assert r3.status_code == 200
        auto = r3.json()["automation"]
        assert auto["night_schedule"]["start"] == "23:30"
        assert auto["night_schedule"]["end"] == "07:00"
        assert len(auto["app_rules"]) == 16
        assert r3.json()["ambient_quick_actions"][0]["label"] == "MUTE"
    finally:
        app.state.services.stop()


def test_audio_demo_rebind_and_deadlines_crud(tmp_path) -> None:
    from server.services.deadlines_service import DeadlinesService

    client, app = _make_client()
    try:
        app.state.services.deadlines = DeadlinesService(path=str(tmp_path / "deadlines.json"))
        r_demo = client.post("/api/audio/demo", json={"duration_sec": 3})
        assert r_demo.status_code == 200 and r_demo.json()["ok"] is True
        r_rebind = client.post("/api/audio/rebind")
        assert r_rebind.status_code == 200 and r_rebind.json()["ok"] is True

        r_add = client.post("/api/deadlines", json={"title": "Final Exam", "target_iso": "2030-05-01"})
        assert r_add.status_code == 200
        item_id = r_add.json()["id"]
        listed = client.get("/api/deadlines").json()["items"]
        assert any(i["id"] == item_id for i in listed)
        r_del = client.delete(f"/api/deadlines/{item_id}")
        assert r_del.status_code == 200 and r_del.json()["ok"] is True
        assert not any(i["id"] == item_id for i in client.get("/api/deadlines").json()["items"])
    finally:
        app.state.services.stop()


def test_media_control_route_hid_fallback() -> None:
    from unittest.mock import patch

    client, app = _make_client()
    sent_vks: list[int] = []
    try:
        with (
            patch.object(app.state.services.media, "control", side_effect=RuntimeError("session gone")),
            patch("server.routers.media_router.send_media_key", side_effect=lambda vk: sent_vks.append(vk) or True),
        ):
            r = client.post("/api/media/control", json={"action": "play_pause"})
            assert r.status_code == 200
            body = r.json()
            assert body["ok"] is True
            assert body["fallback"] == "hid_media_key"
            assert sent_vks == [0xB3]
    finally:
        app.state.services.stop()
