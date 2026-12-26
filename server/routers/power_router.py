"""Power, display brightness, audio output switcher, media seek, weather, Git & deadlines routes."""

from __future__ import annotations

import asyncio
import math
from typing import Any, Dict

from fastapi import APIRouter, Body, HTTPException, Request


def create_power_router() -> APIRouter:
    router = APIRouter(prefix="/api")

    @router.get("/audio/outputs")
    async def list_audio_outputs(request: Request) -> Dict[str, Any]:
        outputs = await asyncio.to_thread(request.app.state.services.audio_outputs.list_outputs)
        return {"outputs": outputs}

    @router.post("/audio/outputs/default")
    async def set_default_audio_output(request: Request, payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
        services = request.app.state.services
        dev_id = str(payload.get("device_id") or payload.get("id") or "")
        res = await asyncio.to_thread(services.audio_outputs.set_default_output, dev_id)
        if res.get("ok"):
            outputs = await asyncio.to_thread(services.audio_outputs.list_outputs)
            await services.ws_hub.broadcast("audio_outputs", {"outputs": outputs})
            res["outputs"] = outputs
        return res

    @router.post("/media/seek")
    async def media_seek(request: Request, payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
        services = request.app.state.services
        raw_pos = payload.get("position_sec", 0.0)
        if isinstance(raw_pos, bool):
            raise HTTPException(status_code=400, detail="Invalid position_sec")
        try:
            pos = float(raw_pos)
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="Invalid position_sec")
        if not math.isfinite(pos) or pos < 0.0:
            raise HTTPException(status_code=400, detail="Invalid position_sec")
        res = await asyncio.to_thread(services.media.seek, pos)
        await services.ws_hub.broadcast("media", services.media.get())
        return res

    @router.get("/system/brightness")
    async def get_brightness(request: Request) -> Dict[str, Any]:
        return await asyncio.to_thread(request.app.state.services.power_display.get_brightness)

    @router.post("/system/brightness")
    async def set_brightness(request: Request, payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
        services = request.app.state.services
        raw_lvl = payload.get("level", 100)
        if isinstance(raw_lvl, bool):
            raise HTTPException(status_code=400, detail="Invalid brightness level")
        try:
            lvl_f = float(raw_lvl)
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="Invalid brightness level")
        if not math.isfinite(lvl_f):
            raise HTTPException(status_code=400, detail="Invalid brightness level")
        level = int(round(lvl_f))
        target = str(payload.get("target") or "both")
        res = await asyncio.to_thread(services.power_display.set_brightness, level, target)
        await services.ws_hub.broadcast("power", services.power_display.get_status())
        return res

    @router.get("/system/caffeine")
    async def get_caffeine(request: Request) -> Dict[str, Any]:
        return request.app.state.services.power_display.get_caffeine()

    @router.post("/system/caffeine")
    async def set_caffeine(request: Request, payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
        services = request.app.state.services
        enabled = bool(payload.get("enabled", True))
        res = services.power_display.set_caffeine(enabled)
        await services.ws_hub.broadcast("power", services.power_display.get_status())
        return res

    @router.get("/system/dnd")
    async def get_dnd(request: Request) -> Dict[str, Any]:
        return request.app.state.services.power_display.get_dnd()

    @router.post("/system/focus-mode")
    async def activate_focus_mode(request: Request, payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
        services = request.app.state.services
        services.power_display.set_caffeine(True)
        dim_level = payload.get("brightness")
        brt_res = None
        if dim_level is not None:
            try:
                brt_res = await asyncio.to_thread(services.power_display.set_brightness, int(dim_level), "both")
            except (TypeError, ValueError):
                brt_res = None
        pomo = services.pomodoro.action("start")
        muted_apps = []
        if payload.get("mute_distractions", True):
            sessions = await asyncio.to_thread(services.media.get_audio_sessions)
            for s in sessions:
                low = str(s.get("name") or "").lower()
                if any(tok in low for tok in ("discord", "telegram")):
                    if not s.get("muted"):
                        await asyncio.to_thread(services.media.toggle_app_mute, int(s["pid"]))
                        muted_apps.append(s["name"])
        await services.ws_hub.broadcast("pomodoro", pomo)
        await services.ws_hub.broadcast("power", services.power_display.get_status())
        return {"ok": True, "caffeine": True, "brightness": brt_res, "muted_apps": muted_apps, "pomodoro": pomo}

    @router.get("/weather")
    async def get_weather(request: Request) -> Dict[str, Any]:
        return request.app.state.services.weather.get()

    @router.post("/weather/refresh")
    async def refresh_weather(request: Request) -> Dict[str, Any]:
        return request.app.state.services.weather.trigger_refresh()

    @router.get("/git")
    async def get_git_radar(request: Request) -> Dict[str, Any]:
        return request.app.state.services.git_radar.get()

    @router.get("/deadlines")
    async def list_deadlines(request: Request) -> Dict[str, Any]:
        return {"items": request.app.state.services.deadlines.list()}

    @router.post("/deadlines")
    async def add_deadline(request: Request, payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
        services = request.app.state.services
        try:
            item = services.deadlines.add(
                title=str(payload.get("title") or ""),
                target_iso=str(payload.get("target_iso") or ""),
                category=str(payload.get("category") or "general"),
            )
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        await services.ws_hub.broadcast("deadlines_updated", {"items": services.deadlines.list()})
        return item

    @router.delete("/deadlines/{item_id}")
    async def delete_deadline(item_id: str, request: Request) -> Dict[str, Any]:
        services = request.app.state.services
        res = services.deadlines.delete(item_id)
        if res.get("ok"):
            await services.ws_hub.broadcast("deadlines_updated", {"items": services.deadlines.list()})
        return res

    return router
