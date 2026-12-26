"""Antigravity monitor, optional Remote GPU Node, optional Workbench & LAN info routes."""

from __future__ import annotations

import asyncio
import io
from typing import Any, Dict

from fastapi import APIRouter, Body, Query, Request, Response

from server.adapters.antigravity_monitor import install_hook, send_remote_command


def create_integrations_router() -> APIRouter:
    router = APIRouter(prefix="/api")

    @router.get("/antigravity")
    async def get_antigravity(request: Request) -> Dict[str, Any]:
        return request.app.state.services.antigravity.get()

    @router.post("/antigravity/hook")
    async def receive_hook(request: Request, payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
        services = request.app.state.services
        snap = services.antigravity.record_event(payload, source="hook_http")
        await services.ws_hub.broadcast("antigravity", snap)
        return {"ok": True}

    @router.post("/antigravity/command")
    async def send_ag_command(request: Request, payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
        services = request.app.state.services
        client_ip = request.client.host if request.client else ""
        if not services.limiter.allow(client_ip, "macro", capacity=8.0, refill_per_sec=6.0):
            return {"ok": False, "error": "Rate limit exceeded"}
        kind = str(payload.get("kind") or "enter")
        text = str(payload.get("text") or "")
        async with services.macro_sem:
            res = await asyncio.to_thread(send_remote_command, kind, text)
        services.audit.log("antigravity_command", bool(res.get("ok")), client_ip=client_ip, target_redacted=kind[:32])
        return res

    @router.post("/antigravity/install-hook")
    async def install_ag_hook(request: Request) -> Dict[str, Any]:
        services = request.app.state.services
        client_ip = request.client.host if request.client else ""
        res = await asyncio.to_thread(install_hook)
        services.audit.log("antigravity_install_hook", bool(res.get("ok")), client_ip=client_ip)
        return res

    @router.post("/alert/test")
    async def test_alert(request: Request, payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
        kind = str(payload.get("kind") or "done")
        await request.app.state.services.ws_hub.broadcast("test_alert", {"kind": kind})
        return {"ok": True, "kind": kind}

    @router.get("/remote-node")
    async def get_remote_node(request: Request) -> Dict[str, Any]:
        return request.app.state.services.remote_node.get()

    @router.post("/remote-node/check")
    async def check_remote_node(request: Request, payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
        services = request.app.state.services
        prof_node = services.profile_store.get().get("remote_node", {})
        ip = str(payload.get("ip") or prof_node.get("ip") or "")
        user = str(payload.get("user") or prof_node.get("user") or "")
        state = services.remote_node.trigger_check(host=ip, user=user)
        await services.ws_hub.broadcast("remote_node", state)
        return state

    @router.post("/remote-node/dismiss")
    async def dismiss_remote_node(request: Request) -> Dict[str, Any]:
        services = request.app.state.services
        state = services.remote_node.dismiss()
        await services.ws_hub.broadcast("remote_node", state)
        return state

    @router.get("/workbench")
    async def get_workbench(request: Request) -> Dict[str, Any]:
        wb = request.app.state.services.workbench
        return {
            "available": wb.is_available(),
            "skill_packs": wb.list_skill_packs(),
            "mcp_profiles": wb.list_mcp_profiles(),
        }

    @router.post("/workbench/skill-pack")
    async def switch_skill_pack(request: Request, payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
        return await asyncio.to_thread(
            request.app.state.services.workbench.switch_skill_pack,
            str(payload.get("name") or ""),
        )

    @router.post("/workbench/mcp-profile")
    async def switch_mcp_profile(request: Request, payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
        return await asyncio.to_thread(
            request.app.state.services.workbench.switch_mcp_profile,
            str(payload.get("name") or ""),
        )

    @router.get("/lan-info")
    async def lan_info(request: Request, port: int = Query(default=8765)) -> Dict[str, Any]:
        net = request.app.state.services.telemetry.get().get("network", {})
        lan_ip = net.get("lan_ip") or "127.0.0.1"
        return {
            "lan_ip": lan_ip,
            "adapter": net.get("adapter") or "",
            "tun_detected": bool(net.get("tun_detected")),
            "j5_url": f"http://{lan_ip}:{port}/",
            "studio_url": f"http://127.0.0.1:{port}/studio",
            "qr_url": f"/api/qr?port={port}",
        }

    @router.get("/qr")
    async def qr_png(request: Request, port: int = Query(default=8765)) -> Response:
        import qrcode

        net = request.app.state.services.telemetry.get().get("network", {})
        lan_ip = net.get("lan_ip") or "127.0.0.1"
        url = f"http://{lan_ip}:{port}/"

        def _make() -> bytes:
            img = qrcode.make(url)
            buf = io.BytesIO()
            img.save(buf, format="PNG")
            return buf.getvalue()

        raw = await asyncio.to_thread(_make)
        return Response(content=raw, media_type="image/png", headers={"Cache-Control": "no-store"})

    return router
