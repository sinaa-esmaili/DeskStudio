"""Read-only wallpaper library scanner + deduplicated J5 FFmpeg proxy & thumbnail cache."""

from __future__ import annotations

import hashlib
import mimetypes
import os
import re
import subprocess
import threading
from typing import Any, Dict, List, Optional, Tuple

from server.config import (
    WALLPAPER_LIB_DIR,
    WALLPAPER_PROXIES_DIR,
    WALLPAPER_THUMBS_DIR,
    WALLPAPER_UPLOADS_DIR,
)
from server.utils.security import check_upload_magic

VIDEO_EXTS = {".mp4", ".webm", ".mkv", ".mov"}
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".gif"}
ALL_EXTS = VIDEO_EXTS | IMAGE_EXTS
MAX_UPLOAD_BYTES = 100 * 1024 * 1024


def _safe_id(name: str) -> str:
    return hashlib.sha1(name.encode("utf-8")).hexdigest()[:16]


def _nice_label(filename: str) -> str:
    stem = os.path.splitext(filename)[0]
    stem = re.sub(r"^[0-9a-f]{8,14}[\s_-]+", "", stem, flags=re.IGNORECASE)
    parts = re.split(r"[-_\s]+", stem, maxsplit=1)
    if len(parts) == 2 and 8 <= len(parts[0]) <= 14:
        tok = parts[0]
        if any(c.isupper() for c in tok) and any(c.islower() for c in tok) and (
            any(c.isdigit() for c in tok) or len(tok) >= 10
        ):
            stem = parts[1]
    stem = re.sub(r"\b\d{3,4}x\d{3,4}\b", "", stem, flags=re.IGNORECASE)
    stem = re.sub(r"[-_]+", " ", stem)
    stem = re.sub(
        r"\b(moewalls|wallpaperwaves|wallsflow|mylivewallpapers|live wallpaper|com|4k|live)\b",
        "",
        stem,
        flags=re.IGNORECASE,
    )
    stem = re.sub(r"\s+", " ", stem).strip(" .-")
    if not stem:
        return filename
    acronyms = {
        "bmw", "gt3", "rs", "gtr", "r34", "r35", "nsx", "rx7", "rx", "amg", "f16", "f40",
        "mk4", "mk5", "a80", "a90", "e30", "m3", "m4", "m5", "gr", "rz", "jdm", "cod",
        "mw", "ii", "iii", "os", "ww", "350z", "911", "720s",
    }
    words = []
    for w in stem.split(" "):
        wl = w.lower()
        if wl in acronyms or (len(w) <= 3 and any(c.isdigit() for c in w)):
            words.append(w.upper())
        else:
            words.append(w.capitalize())
    return " ".join(words)[:48] or filename


class WallpaperManager:
    def __init__(
        self,
        lib_dir: str = WALLPAPER_LIB_DIR,
        thumbs_dir: str = WALLPAPER_THUMBS_DIR,
        proxies_dir: str = WALLPAPER_PROXIES_DIR,
        uploads_dir: str = WALLPAPER_UPLOADS_DIR,
        prewarm_thumbs: bool = True,
    ) -> None:
        self._lib_dir = lib_dir
        self._thumbs_dir = thumbs_dir
        self._proxies_dir = proxies_dir
        self._uploads_dir = uploads_dir
        for d in (self._thumbs_dir, self._proxies_dir, self._uploads_dir):
            os.makedirs(d, exist_ok=True)
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._ffmpeg_sem = threading.Semaphore(1)
        self._index_by_id: Dict[str, Dict[str, Any]] = {}
        self._transcoding: Dict[str, str] = {}
        self._proxy_inflight: Dict[str, threading.Event] = {}
        self._prewarm_thread: Optional[threading.Thread] = None
        self.refresh_index()
        if prewarm_thumbs:
            self._prewarm_thread = threading.Thread(target=self._prewarm_worker, name="v2-wp-thumbs", daemon=True)
            self._prewarm_thread.start()

    def stop(self) -> None:
        self._stop.set()
        if self._prewarm_thread is not None and self._prewarm_thread.is_alive():
            self._prewarm_thread.join(timeout=1.5)

    def _prewarm_worker(self) -> None:
        items = self.list_wallpapers(limit=24)
        for it in items:
            if self._stop.is_set():
                break
            if not it.get("has_thumb"):
                try:
                    self.get_or_create_thumb(it["id"])
                except Exception:
                    pass

    def _scan_dir(self, folder: str, source: str) -> List[Dict[str, Any]]:
        items: List[Dict[str, Any]] = []
        if not os.path.isdir(folder):
            return items
        for entry in sorted(os.listdir(folder)):
            ext = os.path.splitext(entry)[1].lower()
            if ext not in ALL_EXTS:
                continue
            full = os.path.join(folder, entry)
            if not os.path.isfile(full):
                continue
            try:
                sz = os.path.getsize(full)
            except OSError:
                continue
            wid = f"{source[:3]}_{_safe_id(entry)}"
            kind = "video" if ext in VIDEO_EXTS else "image"
            proxy_path = os.path.join(self._proxies_dir, f"{wid}.mp4")
            thumb_path = os.path.join(self._thumbs_dir, f"{wid}.jpg")
            items.append({
                "id": wid,
                "name": entry,
                "label": _nice_label(entry),
                "source": source,
                "type": kind,
                "ext": ext,
                "size_mb": round(sz / (1024.0 * 1024.0), 2),
                "has_proxy": os.path.isfile(proxy_path) and os.path.getsize(proxy_path) > 0,
                "has_thumb": os.path.isfile(thumb_path) and os.path.getsize(thumb_path) > 0,
                "thumb_url": f"/api/wallpapers/{wid}/thumb",
                "media_url": f"/media/wallpapers/{wid}",
                "proxy_url": f"/media/wallpapers/{wid}?proxy=1",
                "path": full,
                "proxy_path": proxy_path,
                "thumb_path": thumb_path,
            })
        return items

    def refresh_index(self) -> List[Dict[str, Any]]:
        uploads = self._scan_dir(self._uploads_dir, "upload")
        library = self._scan_dir(self._lib_dir, "library")
        all_items = uploads + library
        with self._lock:
            self._index_by_id = {it["id"]: it for it in all_items}
        return all_items

    def list_wallpapers(self, query: str = "", kind: str = "", limit: int = 200) -> List[Dict[str, Any]]:
        q = (query or "").strip().lower()
        k = (kind or "").strip().lower()
        with self._lock:
            vals = list(self._index_by_id.values())
            trans = dict(self._transcoding)
        out = []
        for it in vals:
            if k in ("video", "image") and it["type"] != k:
                continue
            if q and q not in it["name"].lower() and q not in it["label"].lower():
                continue
            pub = {
                "id": it["id"],
                "name": it["name"],
                "label": it["label"],
                "source": it["source"],
                "type": it["type"],
                "size_mb": it["size_mb"],
                "has_proxy": bool(it.get("has_proxy")),
                "has_thumb": bool(it.get("has_thumb")),
                "transcoding": trans.get(it["id"], ""),
                "thumb_url": it["thumb_url"],
                "media_url": it["media_url"],
                "proxy_url": it["proxy_url"],
            }
            out.append(pub)
        out.sort(key=lambda x: (x["source"] != "upload", not x["has_proxy"], x["label"].lower()))
        return out[: max(1, min(500, limit))]

    def get_item(self, wid: str) -> Optional[Dict[str, Any]]:
        if not wid or ".." in wid or "/" in wid or "\\" in wid:
            return None
        with self._lock:
            it = self._index_by_id.get(wid)
            return dict(it) if it else None

    def resolve_media_path(self, wid: str, prefer_proxy: bool = True) -> Optional[Tuple[str, str]]:
        it = self.get_item(wid)
        if not it:
            return None
        if prefer_proxy and it["type"] == "video":
            pp = it["proxy_path"]
            if os.path.isfile(pp) and os.path.getsize(pp) > 0:
                return pp, "video/mp4"
        src = it["path"]
        if not os.path.isfile(src):
            return None
        mime, _ = mimetypes.guess_type(src)
        return src, mime or ("video/mp4" if it["type"] == "video" else "image/jpeg")

    def get_or_create_thumb(self, wid: str) -> Optional[str]:
        it = self.get_item(wid)
        if not it:
            return None
        tp = it["thumb_path"]
        if os.path.isfile(tp) and os.path.getsize(tp) >= 2500:
            with self._lock:
                if wid in self._index_by_id:
                    self._index_by_id[wid]["has_thumb"] = True
            return tp
        src = it["path"]
        if not os.path.isfile(src):
            return None
        if it["type"] == "image":
            try:
                from PIL import Image

                with Image.open(src) as img:
                    img = img.convert("RGB")
                    img.thumbnail((360, 202))
                    img.save(tp, "JPEG", quality=78)
                if os.path.isfile(tp):
                    with self._lock:
                        if wid in self._index_by_id:
                            self._index_by_id[wid]["has_thumb"] = True
                    return tp
                return None
            except Exception:
                return None
        with self._ffmpeg_sem:
            if os.path.isfile(tp) and os.path.getsize(tp) >= 2500:
                return tp
            try:
                proc = subprocess.run(
                    [
                        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                        "-ss", "2.5", "-i", src,
                        "-vf", "thumbnail=12,scale=360:-2",
                        "-frames:v", "1",
                        "-q:v", "5",
                        tp,
                    ],
                    capture_output=True,
                    timeout=14,
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                )
                if proc.returncode == 0 and os.path.isfile(tp) and os.path.getsize(tp) >= 2000:
                    with self._lock:
                        if wid in self._index_by_id:
                            self._index_by_id[wid]["has_thumb"] = True
                    return tp
                subprocess.run(
                    [
                        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                        "-ss", "0.5", "-i", src, "-vframes", "1", "-vf", "scale=360:-2", "-q:v", "5", tp,
                    ],
                    capture_output=True,
                    timeout=14,
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                )
                if os.path.isfile(tp) and os.path.getsize(tp) > 0:
                    with self._lock:
                        if wid in self._index_by_id:
                            self._index_by_id[wid]["has_thumb"] = True
                    return tp
                return None
            except Exception:
                return None

    def build_j5_proxy(self, wid: str, max_width: int = 640, max_seconds: int = 12) -> Dict[str, Any]:
        """Build lightweight H.264 Baseline J5 proxy with semaphore & per-wid deduplication."""
        it = self.get_item(wid)
        if not it:
            return {"ok": False, "error": "والپیپر پیدا نشد."}
        if it["type"] != "video":
            return {"ok": True, "skipped": True, "id": wid}

        out_path = it["proxy_path"]
        # Deduplicate concurrent proxy requests for the same wallpaper id
        with self._lock:
            existing_evt = self._proxy_inflight.get(wid)
            if existing_evt is not None:
                wait_evt = existing_evt
                owner = False
            else:
                wait_evt = threading.Event()
                self._proxy_inflight[wid] = wait_evt
                self._transcoding[wid] = "running"
                owner = True

        if not owner:
            wait_evt.wait(timeout=95.0)
            if os.path.isfile(out_path) and os.path.getsize(out_path) > 0:
                return {
                    "ok": True,
                    "id": wid,
                    "proxy_url": it["proxy_url"],
                    "size_mb": round(os.path.getsize(out_path) / (1024.0 * 1024.0), 2),
                    "deduped": True,
                }
            return {"ok": False, "error": "ساخت پروکسی ناموفق بود."}

        tmp_path = f"{out_path}.tmp.{os.getpid()}.mp4"
        try:
            with self._ffmpeg_sem:
                cmd = [
                    "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                    "-i", it["path"],
                    "-t", str(max(4, min(30, max_seconds))),
                    "-an",
                    "-vf", f"scale='min({max_width},iw)':-2,fps=24",
                    "-c:v", "libx264",
                    "-profile:v", "baseline",
                    "-level", "3.0",
                    "-pix_fmt", "yuv420p",
                    "-preset", "veryfast",
                    "-crf", "28",
                    "-maxrate", "850k",
                    "-bufsize", "1700k",
                    "-movflags", "+faststart",
                    tmp_path,
                ]
                proc = subprocess.run(
                    cmd,
                    capture_output=True,
                    text=True,
                    timeout=90,
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                )
                if proc.returncode != 0 or not os.path.isfile(tmp_path) or os.path.getsize(tmp_path) == 0:
                    if os.path.exists(tmp_path):
                        os.remove(tmp_path)
                    with self._lock:
                        self._transcoding[wid] = "error"
                    return {"ok": False, "error": (proc.stderr or "FFmpeg failed")[:240]}
                os.replace(tmp_path, out_path)
                with self._lock:
                    self._transcoding.pop(wid, None)
                    if wid in self._index_by_id:
                        self._index_by_id[wid]["has_proxy"] = True
            self.get_or_create_thumb(wid)
            return {
                "ok": True,
                "id": wid,
                "proxy_url": it["proxy_url"],
                "size_mb": round(os.path.getsize(out_path) / (1024.0 * 1024.0), 2),
            }
        except Exception as exc:
            if os.path.exists(tmp_path):
                try:
                    os.remove(tmp_path)
                except OSError:
                    pass
            with self._lock:
                self._transcoding[wid] = "error"
            return {"ok": False, "error": str(exc)[:240]}
        finally:
            with self._lock:
                evt = self._proxy_inflight.pop(wid, None)
            if evt is not None:
                evt.set()

    def save_upload(self, filename: str, content: bytes) -> Dict[str, Any]:
        safe_name = os.path.basename(filename or "").strip()
        ext = os.path.splitext(safe_name)[1].lower()
        if ext not in ALL_EXTS:
            return {"ok": False, "error": f"فرمت {ext or '?'} پشتیبانی نمی‌شود."}
        if not content or len(content) > MAX_UPLOAD_BYTES:
            return {"ok": False, "error": "حجم فایل نامعتبر است (حداکثر ۱۰۰ مگابایت)."}
        if not check_upload_magic(ext, content[:64]):
            return {"ok": False, "error": "هدر فایل با فرمت آن هم‌خوانی ندارد."}
        clean = re.sub(r"[^A-Za-z0-9._-]+", "_", safe_name)
        dest = os.path.join(self._uploads_dir, clean)
        with open(dest, "wb") as fh:
            fh.write(content)
        self.refresh_index()
        wid = f"upl_{_safe_id(clean)}"
        self.get_or_create_thumb(wid)
        return {"ok": True, "id": wid, "name": clean, "type": "video" if ext in VIDEO_EXTS else "image"}
