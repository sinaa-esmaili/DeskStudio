"""Core state, profile, telemetry, Pomodoro, clipboard & notes REST routes."""

from __future__ import annotations

import asyncio
from typing import Any, Dict

from fastapi import APIRouter, Body, HTTPException, Request

from server.services.macro_dispatcher import dispatch_macro
from server.utils.security import is_loopback_client


def create_core_router() -> APIRouter:
    router = APIRouter(prefix="/api")

    @router.get("/health")
    async def health(request: Request) -> Dict[str, Any]:
        services = request.app.state.services
        aud = services.audio.get()
        wea = services.weather.get()
        return {
            "ok": True,
            "version": "2.0.0",
            "wave": 2,
            "ws_clients": services.ws_hub.client_count,
            "audio_available": aud.get("available", False),
            "media_backend": services.media.backend_mode,
            "adapters": {
                "audio": "ok" if aud.get("available") else ("degraded" if aud.get("error") else "idle"),
                "media": services.media.backend_mode,
                "weather": "stale" if wea.get("stale") else "ok",
                "git_radar": "ok" if services.git_radar.get().get("count", 0) >= 0 else "degraded",
                "antigravity": "ok",
                "telemetry": "ok",
                "power_display": "ok",
            },
        }

    @router.get("/state")
    async def full_state(request: Request) -> Dict[str, Any]:
        return request.app.state.services.build_full_state()

    @router.get("/profile")
    async def get_profile(request: Request) -> Dict[str, Any]:
        return request.app.state.services.profile_store.get()

    @router.patch("/profile")
    async def patch_profile(request: Request, payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
        services = request.app.state.services
        async with services.profile_lock:
            try:
                updated = await asyncio.to_thread(services.profile_store.patch, payload)
            except Exception as exc:
                raise HTTPException(status_code=400, detail=str(exc))
            await services.ws_hub.broadcast("profile_updated", services.build_full_state())
        return updated

    @router.put("/profile")
    async def replace_profile(request: Request, payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
        services = request.app.state.services
        async with services.profile_lock:
            try:
                updated = await asyncio.to_thread(services.profile_store.replace, payload)
            except Exception as exc:
                raise HTTPException(status_code=400, detail=str(exc))
            await services.ws_hub.broadcast("profile_updated", services.build_full_state())
        return updated

    @router.post("/profile/reset")
    async def reset_profile(request: Request) -> Dict[str, Any]:
        services = request.app.state.services
        async with services.profile_lock:
            updated = await asyncio.to_thread(services.profile_store.reset)
            await services.ws_hub.broadcast("profile_updated", services.build_full_state())
        return updated

    @router.get("/profile/export")
    async def export_profile(request: Request) -> Dict[str, Any]:
        return request.app.state.services.profile_store.get()

    @router.post("/profile/import")
    async def import_profile(request: Request, payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
        services = request.app.state.services
        async with services.profile_lock:
            try:
                updated = await asyncio.to_thread(services.profile_store.replace, payload)
            except Exception as exc:
                raise HTTPException(status_code=400, detail=str(exc))
            await services.ws_hub.broadcast("profile_updated", services.build_full_state())
        return updated

    @router.get("/telemetry")
    async def get_telemetry(request: Request) -> Dict[str, Any]:
        return request.app.state.services.telemetry.get()

    @router.post("/macro")
    async def run_macro(request: Request, payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
        services = request.app.state.services
        client_ip = request.client.host if request.client else ""
        if not services.limiter.allow(client_ip, "macro", capacity=10.0, refill_per_sec=10.0):
            raise HTTPException(status_code=429, detail="Rate limit exceeded")
        action = str(payload.get("action") or "")
        target = str(payload.get("target") or "")
        if action == "screenshot" and not services.limiter.allow(client_ip, "screenshot", capacity=1.0, refill_per_sec=0.5):
            raise HTTPException(status_code=429, detail="Screenshot cooldown active")
        async with services.macro_sem:
            res = await asyncio.to_thread(dispatch_macro, action, target, services)
        services.audit.log("macro", bool(res.get("ok")), client_ip=client_ip, target_redacted=f"{action}:{target[:40]}")
        if action in ("media", "volume_up", "volume_down", "volume_mute", "mic_mute"):
            await services.ws_hub.broadcast("media", services.media.get())
        elif action in ("audio_output",):
            outputs = await asyncio.to_thread(services.audio_outputs.list_outputs)
            await services.ws_hub.broadcast("audio_outputs", {"outputs": outputs})
        elif action in ("brightness", "caffeine", "focus_mode"):
            await services.ws_hub.broadcast("power", services.power_display.get_status())
            if action == "focus_mode":
                await services.ws_hub.broadcast("pomodoro", services.pomodoro.get())
        return res

    @router.get("/pomodoro")
    async def get_pomodoro(request: Request) -> Dict[str, Any]:
        return request.app.state.services.pomodoro.get()

    @router.post("/pomodoro/action")
    async def pomodoro_action(request: Request, payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
        services = request.app.state.services
        res = services.pomodoro.action(
            str(payload.get("action") or "toggle"),
            work_minutes=payload.get("work_minutes"),
            break_minutes=payload.get("break_minutes"),
            custom_seconds=payload.get("custom_seconds"),
        )
        await services.ws_hub.broadcast("pomodoro", res)
        return res

    @router.get("/clipboard")
    async def get_clipboard(request: Request) -> Dict[str, Any]:
        services = request.app.state.services
        client_ip = request.client.host if request.client else ""
        if not is_loopback_client(client_ip):
            sec = services.profile_store.get().get("security", {})
            if not sec.get("clipboard_lan_read", True):
                return {"text": "", "redacted": True, "history": []}
        return await asyncio.to_thread(services.clipboard.get_clipboard)

    @router.post("/clipboard")
    async def set_clipboard(request: Request, payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
        services = request.app.state.services
        client_ip = request.client.host if request.client else ""
        res = await asyncio.to_thread(services.clipboard.set_clipboard, str(payload.get("text") or ""))
        services.audit.log("clipboard_write", bool(res.get("ok")), client_ip=client_ip)
        await services.ws_hub.broadcast("clipboard_updated", res)
        return res

    @router.get("/notes")
    async def get_notes(request: Request) -> Dict[str, Any]:
        return request.app.state.services.clipboard.get_notes()

    @router.post("/notes")
    async def set_notes(request: Request, payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
        res = await asyncio.to_thread(request.app.state.services.clipboard.set_notes, str(payload.get("text") or ""))
        await request.app.state.services.ws_hub.broadcast("notes_updated", res)
        return res

    return router
