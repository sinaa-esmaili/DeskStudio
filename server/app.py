"""FastAPI application factory for Desk Studio v2 (Wave 2 STRIDE-hardened)."""

from __future__ import annotations

import asyncio
import json
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from server.config import STATIC_DIR, ensure_runtime_dirs
from server.routers.assets_router import create_assets_router
from server.routers.core_router import create_core_router
from server.routers.integrations_router import create_integrations_router
from server.routers.media_router import create_media_router
from server.routers.power_router import create_power_router
from server.services.container import ServiceContainer
from server.services.macro_dispatcher import dispatch_macro
from server.utils.security import is_allowed_origin

_MAX_WS_FRAME_BYTES = 64 * 1024


def create_app(start_daemons: bool = True) -> FastAPI:
    ensure_runtime_dirs()
    services = ServiceContainer(start_daemons=start_daemons)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        services.ws_hub.bind_loop(asyncio.get_running_loop())
        services.start()
        yield
        await services.ws_hub.close_all(code=1001)
        services.stop()

    app = FastAPI(title="Desk Studio v2", version="2.0.0", lifespan=lifespan)
    app.state.services = services

    @app.middleware("http")
    async def origin_guard_middleware(request: Request, call_next):
        if request.method in ("POST", "PUT", "PATCH", "DELETE") and request.url.path.startswith("/api/"):
            origin = request.headers.get("origin", "")
            host = request.headers.get("host", "")
            if not is_allowed_origin(origin, host):
                return JSONResponse({"ok": False, "error": "Forbidden origin"}, status_code=403)
        return await call_next(request)

    app.include_router(create_core_router())
    app.include_router(create_media_router())
    app.include_router(create_power_router())
    app.include_router(create_assets_router())
    app.include_router(create_integrations_router())

    # Static mounts (all local/offline, zero CDN)
    app.mount("/assets", StaticFiles(directory=os.path.join(STATIC_DIR, "assets")), name="assets")
    app.mount("/shared", StaticFiles(directory=os.path.join(STATIC_DIR, "shared")), name="shared")
    app.mount("/j5", StaticFiles(directory=os.path.join(STATIC_DIR, "j5")), name="j5")
    app.mount("/studio-static", StaticFiles(directory=os.path.join(STATIC_DIR, "studio")), name="studio-static")

    @app.get("/")
    async def serve_j5() -> FileResponse:
        return FileResponse(os.path.join(STATIC_DIR, "j5", "index.html"), headers={"Cache-Control": "no-store"})

    @app.get("/favicon.ico")
    async def serve_favicon() -> FileResponse:
        return FileResponse(
            os.path.join(STATIC_DIR, "assets", "icons", "lucide", "layout-grid.svg"),
            media_type="image/svg+xml",
            headers={"Cache-Control": "public, max-age=86400"},
        )

    @app.get("/studio")
    @app.get("/studio/")
    async def serve_studio() -> FileResponse:
        return FileResponse(os.path.join(STATIC_DIR, "studio", "index.html"), headers={"Cache-Control": "no-store"})

    @app.websocket("/ws")
    async def websocket_endpoint(ws: WebSocket) -> None:
        origin = ws.headers.get("origin", "")
        host = ws.headers.get("host", "")
        if not is_allowed_origin(origin, host):
            await ws.close(code=1008, reason="Forbidden origin")
            return
        accepted = await services.ws_hub.connect(ws)
        if not accepted:
            return
        try:
            # Immediate full-state hydration on connect/reconnect via single-writer queue
            await services.ws_hub.send_to(ws, "full_state", services.build_full_state())
            while True:
                raw = await ws.receive_text()
                if len(raw) > _MAX_WS_FRAME_BYTES:
                    continue
                try:
                    msg = json.loads(raw)
                except Exception:
                    continue
                if not isinstance(msg, dict):
                    continue
                mtype = str(msg.get("type") or "")
                if mtype == "ping":
                    await services.ws_hub.send_raw(ws, json.dumps({"type": "pong", "ts": msg.get("ts")}))
                elif mtype == "subscribe":
                    services.ws_hub.set_subscription(ws, audio_fft=bool(msg.get("audio_fft", True)))
                elif mtype == "request_state":
                    await services.ws_hub.send_to(ws, "full_state", services.build_full_state())
                elif mtype == "macro":
                    action = str(msg.get("action") or "")
                    target = str(msg.get("target") or "")
                    async with services.macro_sem:
                        res = await asyncio.to_thread(dispatch_macro, action, target, services)
                    await services.ws_hub.send_to(ws, "macro_result", res)
                    if action in ("media", "volume_up", "volume_down", "volume_mute", "mic_mute"):
                        await services.ws_hub.broadcast("media", services.media.get())
                    elif action == "audio_output":
                        outputs = await asyncio.to_thread(services.audio_outputs.list_outputs)
                        await services.ws_hub.broadcast("audio_outputs", {"outputs": outputs})
                    elif action in ("brightness", "caffeine", "focus_mode"):
                        await services.ws_hub.broadcast("power", services.power_display.get_status())
        except WebSocketDisconnect:
            pass
        except Exception:
            pass
        finally:
            services.ws_hub.disconnect(ws)

    return app
