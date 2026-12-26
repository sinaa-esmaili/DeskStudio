"""Media GSMTC, master/per-app audio mixer, and WASAPI 32-band audio visualizer routes."""

from __future__ import annotations

import asyncio
import math
from typing import Any, Dict

from fastapi import APIRouter, Body, HTTPException, Request, Response

from server.adapters.input_macros import send_media_key
from server.adapters.media_gsmtc import _MEDIA_VK_MAP


def _parse_finite_volume(raw: Any) -> float:
    if isinstance(raw, bool):
        raise HTTPException(status_code=400, detail="Volume must be a finite number")
    try:
        val = float(raw)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="Volume must be a finite number")
    if not math.isfinite(val):
        raise HTTPException(status_code=400, detail="Volume must be a finite number")
    return max(0.0, min(1.0, val))


def create_media_router() -> APIRouter:
    router = APIRouter(prefix="/api")

    @router.get("/media")
    async def get_media(request: Request) -> Dict[str, Any]:
        return request.app.state.services.media.get()

    @router.get("/media/art")
    async def get_media_art(request: Request) -> Response:
        raw, mime = request.app.state.services.media.get_art()
        if not raw:
            raise HTTPException(status_code=404, detail="No album art")
        return Response(content=raw, media_type=mime, headers={"Cache-Control": "no-store"})

    @router.post("/media/control")
    async def control_media(request: Request, payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
        services = request.app.state.services
        action = str(payload.get("action") or "play_pause").strip().lower()
        try:
            res = await asyncio.to_thread(services.media.control, action)
        except Exception:
            vk = _MEDIA_VK_MAP.get(action)
            if vk is None:
                raise
            await asyncio.to_thread(send_media_key, vk)
            res = {"ok": True, "action": action, "fallback": "hid_media_key", "media": services.media.get()}
        await services.ws_hub.broadcast("media", services.media.get())
        return res

    @router.post("/media/volume")
    async def set_volume(request: Request, payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
        services = request.app.state.services
        level = _parse_finite_volume(payload.get("level", 0.5))
        media = await asyncio.to_thread(services.media.set_volume, level)
        await services.ws_hub.broadcast("media", media)
        return {"ok": True, "media": media}

    @router.post("/media/mic-mute")
    async def toggle_mic_mute(request: Request) -> Dict[str, Any]:
        services = request.app.state.services
        res = await asyncio.to_thread(services.media.toggle_mic_mute)
        await services.ws_hub.broadcast("media", services.media.get())
        return res

    @router.get("/audio/sessions")
    async def audio_sessions(request: Request) -> Dict[str, Any]:
        sessions = await asyncio.to_thread(request.app.state.services.media.get_audio_sessions)
        return {"sessions": sessions}

    @router.post("/audio/sessions/{pid}/volume")
    async def set_app_volume(pid: int, request: Request, payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
        level = _parse_finite_volume(payload.get("level", 0.5))
        return await asyncio.to_thread(request.app.state.services.media.set_app_volume, pid, level)

    @router.post("/audio/sessions/{pid}/mute")
    async def toggle_app_mute(pid: int, request: Request) -> Dict[str, Any]:
        return await asyncio.to_thread(request.app.state.services.media.toggle_app_mute, pid)

    @router.get("/audio/visualizer")
    async def get_visualizer(request: Request) -> Dict[str, Any]:
        return request.app.state.services.audio.get()

    @router.post("/audio/demo")
    async def trigger_audio_demo(request: Request, payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
        try:
            dur = float(payload.get("duration_sec", 5.0))
        except (TypeError, ValueError):
            dur = 5.0
        return request.app.state.services.audio.trigger_demo(duration_sec=dur)

    @router.post("/audio/rebind")
    async def rebind_audio_device(request: Request) -> Dict[str, Any]:
        request.app.state.services.audio.reload_device()
        return {"ok": True}

    return router
