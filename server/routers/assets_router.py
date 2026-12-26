"""Wallpapers, dual fonts, icons (CSP-sandboxed) & Range-capable media streaming routes."""

from __future__ import annotations

import asyncio
import os
import re
from typing import Any, Dict

from fastapi import APIRouter, File, HTTPException, Query, Request, Response, UploadFile
from fastapi.responses import FileResponse, StreamingResponse

_MAX_WP_UPLOAD = 100 * 1024 * 1024
_MAX_ICON_UPLOAD = 2 * 1024 * 1024
_UPLOAD_CHUNK = 64 * 1024


async def _read_upload_bounded(upload: UploadFile, max_bytes: int) -> bytes:
    buf = bytearray()
    while True:
        chunk = await upload.read(_UPLOAD_CHUNK)
        if not chunk:
            break
        buf.extend(chunk)
        if len(buf) > max_bytes:
            raise HTTPException(status_code=413, detail="File exceeds maximum allowed size")
    return bytes(buf)


def _stream_file_range(path: str, mime: str, range_header: str | None) -> Response:
    file_size = os.path.getsize(path)
    if not range_header:
        return FileResponse(path, media_type=mime, headers={"Accept-Ranges": "bytes"})

    m = re.match(r"bytes=(\d*)-(\d*)", range_header.strip())
    if not m:
        raise HTTPException(status_code=416, detail="Invalid Range header")

    start_str, end_str = m.groups()
    if start_str == "" and end_str == "":
        raise HTTPException(status_code=416, detail="Empty Range header")

    if start_str == "":
        length = int(end_str)
        start = max(0, file_size - length)
        end = file_size - 1
    else:
        start = int(start_str)
        end = int(end_str) if end_str else file_size - 1

    if start >= file_size or end < start:
        return Response(
            status_code=416,
            headers={"Content-Range": f"bytes */{file_size}"},
        )
    end = min(end, file_size - 1)
    chunk_len = end - start + 1

    def _iter_file():
        remaining = chunk_len
        with open(path, "rb") as fh:
            fh.seek(start)
            while remaining > 0:
                buf = fh.read(min(65536, remaining))
                if not buf:
                    break
                remaining -= len(buf)
                yield buf

    return StreamingResponse(
        _iter_file(),
        status_code=206,
        media_type=mime,
        headers={
            "Accept-Ranges": "bytes",
            "Content-Range": f"bytes {start}-{end}/{file_size}",
            "Content-Length": str(chunk_len),
        },
    )


def create_assets_router() -> APIRouter:
    router = APIRouter()

    @router.get("/api/wallpapers")
    async def list_wallpapers(
        request: Request,
        q: str = Query(default=""),
        kind: str = Query(default=""),
        limit: int = Query(default=200),
    ) -> Dict[str, Any]:
        wm = request.app.state.services.wallpapers
        items = await asyncio.to_thread(wm.list_wallpapers, q, kind, limit)
        return {"items": items, "count": len(items)}

    @router.post("/api/wallpapers/refresh")
    async def refresh_wallpapers(request: Request) -> Dict[str, Any]:
        items = await asyncio.to_thread(request.app.state.services.wallpapers.refresh_index)
        return {"ok": True, "count": len(items)}

    @router.get("/api/wallpapers/{wid}/thumb")
    async def wallpaper_thumb(wid: str, request: Request) -> Response:
        tp = await asyncio.to_thread(request.app.state.services.wallpapers.get_or_create_thumb, wid)
        if not tp:
            raise HTTPException(status_code=404, detail="Thumbnail unavailable")
        return FileResponse(tp, media_type="image/jpeg", headers={"Cache-Control": "public, max-age=86400"})

    @router.post("/api/wallpapers/{wid}/proxy")
    async def build_wallpaper_proxy(wid: str, request: Request) -> Dict[str, Any]:
        services = request.app.state.services
        client_ip = request.client.host if request.client else ""
        if not services.limiter.allow(client_ip, "proxy", capacity=2.0, refill_per_sec=2.0 / 60.0):
            raise HTTPException(status_code=429, detail="Proxy rate limit exceeded")
        res = await asyncio.to_thread(services.wallpapers.build_j5_proxy, wid)
        if res.get("ok"):
            await services.ws_hub.broadcast("wallpapers_updated", {"id": wid})
        return res

    @router.post("/api/wallpapers/upload")
    async def upload_wallpaper(request: Request, file: UploadFile = File(...)) -> Dict[str, Any]:
        services = request.app.state.services
        client_ip = request.client.host if request.client else ""
        if not services.limiter.allow(client_ip, "upload", capacity=2.0, refill_per_sec=2.0 / 60.0):
            raise HTTPException(status_code=429, detail="Upload rate limit exceeded")
        content = await _read_upload_bounded(file, _MAX_WP_UPLOAD)
        return await asyncio.to_thread(services.wallpapers.save_upload, file.filename or "upload.mp4", content)

    @router.get("/media/wallpapers/{wid}")
    async def stream_wallpaper(wid: str, request: Request, proxy: int = Query(default=1)) -> Response:
        resolved = request.app.state.services.wallpapers.resolve_media_path(wid, prefer_proxy=bool(proxy))
        if not resolved:
            raise HTTPException(status_code=404, detail="Wallpaper not found")
        path, mime = resolved
        return _stream_file_range(path, mime, request.headers.get("range"))

    @router.get("/api/fonts")
    async def list_fonts(request: Request, q: str = Query(default=""), limit: int = Query(default=80)) -> Dict[str, Any]:
        fm = request.app.state.services.fonts
        return {
            "curated": fm.get_curated(),
            "curated_display": fm.get_curated_display(),
            "library": await asyncio.to_thread(fm.search_library, q, limit),
        }

    @router.get("/media/fonts/{font_id}")
    async def serve_library_font(font_id: str, request: Request) -> Response:
        path = request.app.state.services.fonts.resolve_library_font_path(font_id)
        if not path:
            raise HTTPException(status_code=404, detail="Font not found")
        ext = os.path.splitext(path)[1].lower()
        mime = "font/woff2" if ext == ".woff2" else ("font/otf" if ext == ".otf" else "font/ttf")
        return FileResponse(path, media_type=mime, headers={"Cache-Control": "public, max-age=86400"})

    @router.get("/api/icons")
    async def list_icons(
        request: Request,
        q: str = Query(default=""),
        category: str = Query(default=""),
    ) -> Dict[str, Any]:
        items = request.app.state.services.icons.list_icons(query=q, category=category)
        return {"items": items, "count": len(items)}

    @router.post("/api/icons/upload")
    async def upload_icon(request: Request, file: UploadFile = File(...)) -> Dict[str, Any]:
        services = request.app.state.services
        client_ip = request.client.host if request.client else ""
        if not services.limiter.allow(client_ip, "upload", capacity=4.0, refill_per_sec=4.0 / 60.0):
            raise HTTPException(status_code=429, detail="Upload rate limit exceeded")
        content = await _read_upload_bounded(file, _MAX_ICON_UPLOAD)
        return await asyncio.to_thread(services.icons.save_custom_icon, file.filename or "icon.svg", content)

    @router.get("/media/custom-icons/{filename}")
    async def serve_custom_icon(filename: str, request: Request) -> Response:
        path = request.app.state.services.icons.resolve_custom_icon_path(filename)
        if not path:
            raise HTTPException(status_code=404, detail="Icon not found")
        ext = os.path.splitext(path)[1].lower()
        mime = "image/svg+xml" if ext == ".svg" else ("image/webp" if ext == ".webp" else "image/png")
        return FileResponse(
            path,
            media_type=mime,
            headers={
                "Content-Security-Policy": "default-src 'none'; sandbox",
                "X-Content-Type-Options": "nosniff",
            },
        )

    return router
