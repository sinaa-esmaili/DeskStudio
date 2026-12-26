"""STRIDE LAN-security utilities: Origin/Host checks, rate limits, audit log & magic bytes."""

from __future__ import annotations

import ipaddress
import json
import os
import re
import threading
import time
from typing import Any, Dict, Tuple
from urllib.parse import urlparse

from server.config import AUDIT_LOG_PATH

BLOCKED_SHELL_NAMES = frozenset({
    "cmd", "cmd.exe",
    "powershell", "powershell.exe",
    "pwsh", "pwsh.exe",
    "mshta", "mshta.exe",
    "wscript", "wscript.exe",
    "cscript", "cscript.exe",
    "rundll32", "rundll32.exe",
    "regsvr32", "regsvr32.exe",
    "certutil", "certutil.exe",
    "bitsadmin", "bitsadmin.exe",
    "wsl", "wsl.exe",
    "bash", "bash.exe",
    "python", "python.exe",
    "pythonw", "pythonw.exe",
    "node", "node.exe",
    "msiexec", "msiexec.exe",
    "forfiles", "forfiles.exe",
    "pcalua", "pcalua.exe",
})

_REMOTE_NODE_FIELD_RE = re.compile(r"^[0-9a-zA-Z._:-]{1,64}$")
_HEX_COLOR_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")
_SVG_DANGEROUS_RE = re.compile(
    rb"(<\s*script\b|javascript\s*:|vbscript\s*:|<\s*foreignObject\b|\bon[a-z]+\s*=)",
    re.IGNORECASE,
)


def _extract_host_and_port(host_header: str) -> Tuple[str, int | None]:
    h = (host_header or "").strip()
    if not h:
        return "", None
    if h.startswith("["):
        end = h.find("]")
        if end > 1:
            host = h[1:end].lower()
            rest = h[end + 1 :]
            if rest.startswith(":") and rest[1:].isdigit():
                return host, int(rest[1:])
            return host, None
        return h.lower(), None
    if ":" in h and h.count(":") == 1:
        host, port_s = h.split(":", 1)
        if port_s.isdigit():
            return host.lower(), int(port_s)
        return host.lower(), None
    return h.lower(), None


def _is_rfc1918_or_loopback(hostname: str) -> bool:
    low = (hostname or "").strip().lower()
    if not low:
        return False
    if low in ("localhost", "127.0.0.1", "::1", "testserver", "testclient"):
        return True
    try:
        ip = ipaddress.ip_address(low)
        if ip.is_loopback:
            return True
        if isinstance(ip, ipaddress.IPv4Address):
            return any(
                ip in net
                for net in (
                    ipaddress.IPv4Network("10.0.0.0/8"),
                    ipaddress.IPv4Network("172.16.0.0/12"),
                    ipaddress.IPv4Network("192.168.0.0/16"),
                )
            )
    except ValueError:
        return False
    return False


def is_allowed_origin(origin: str, host: str = "") -> bool:
    """Validate Origin header against Host (incl. port) and loopback/RFC1918 allowlist (CSWSH defense)."""
    if not origin or not origin.strip():
        return True
    try:
        parsed = urlparse(origin.strip())
    except Exception:
        return False
    scheme = parsed.scheme.lower()
    if scheme not in ("http", "https"):
        return False
    ohost = (parsed.hostname or "").strip().lower()
    if not ohost:
        return False
    host_only, host_port = _extract_host_and_port(host)
    if host_only and host_only not in ("testserver", "testclient"):
        if ohost != host_only or not _is_rfc1918_or_loopback(host_only):
            return False
        if host_port is not None:
            oport = parsed.port if parsed.port is not None else (443 if scheme == "https" else 80)
            if oport != host_port:
                return False
        return True
    return _is_rfc1918_or_loopback(ohost)


def is_loopback_client(ip: str) -> bool:
    low = (ip or "").strip().lower()
    if low in ("127.0.0.1", "::1", "localhost", "testclient"):
        return True
    try:
        return ipaddress.ip_address(low).is_loopback
    except ValueError:
        return False


def validate_remote_node_field(val: str) -> bool:
    """Allow safe IP/hostname/username characters only (prevents CLI flag injection)."""
    clean = (val or "").strip()
    if not clean or clean.startswith("-"):
        return False
    return bool(_REMOTE_NODE_FIELD_RE.fullmatch(clean))


def is_valid_hex_color(val: str) -> bool:
    return bool(_HEX_COLOR_RE.fullmatch((val or "").strip()))


def is_blocked_shell_target(target: str) -> bool:
    """Block Windows script/LOLBin interpreters, UNC paths & raw CLI args."""
    clean = (target or "").strip()
    if not clean:
        return True
    if clean.startswith(("\\\\", "//")):
        return True
    if os.path.exists(clean):
        base = os.path.basename(clean).lower()
        return base in BLOCKED_SHELL_NAMES
    # Reject command-line flags/arguments or shell metacharacters in non-path targets
    if any(ch in clean for ch in ("&", "|", ";", "`", "$", ">", "<", "\r", "\n")):
        return True
    first = clean.split()[0].strip('"\'').lower()
    base = os.path.basename(first)
    if base in BLOCKED_SHELL_NAMES or first in BLOCKED_SHELL_NAMES:
        return True
    if " " in clean:
        return True
    return False


def check_upload_magic(ext: str, content: bytes) -> bool:
    """Validate file header magic bytes (and reject active script content in SVGs)."""
    if not content:
        return False
    e = (ext or "").lower()
    head = content[:64]
    if e == ".png":
        return head.startswith(b"\x89PNG\r\n\x1a\n")
    if e in (".jpg", ".jpeg"):
        return head.startswith(b"\xff\xd8\xff")
    if e == ".gif":
        return head.startswith((b"GIF87a", b"GIF89a"))
    if e == ".webp":
        return len(head) >= 12 and head[:4] == b"RIFF" and head[8:12] == b"WEBP"
    if e in (".mp4", ".mov"):
        return len(head) >= 12 and b"ftyp" in head[4:16]
    if e in (".webm", ".mkv"):
        return head.startswith(b"\x1a\x45\xdf\xa3")
    if e == ".svg":
        prefix = content[:2048].lower()
        if b"<svg" not in prefix:
            return False
        if _SVG_DANGEROUS_RE.search(content):
            return False
        return True
    return False


class TokenBucketLimiter:
    """Thread-safe per-IP token-bucket rate limiter."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._buckets: Dict[Tuple[str, str], Tuple[float, float]] = {}

    def allow(self, ip: str, rule: str, capacity: float, refill_per_sec: float) -> bool:
        now = time.monotonic()
        key = (ip or "unknown", rule)
        with self._lock:
            tokens, last_ts = self._buckets.get(key, (capacity, now))
            elapsed = max(0.0, now - last_ts)
            tokens = min(capacity, tokens + elapsed * refill_per_sec)
            if tokens < 1.0:
                self._buckets[key] = (tokens, now)
                return False
            self._buckets[key] = (tokens - 1.0, now)
            if len(self._buckets) > 512:
                cutoff = now - 300.0
                self._buckets = {k: v for k, v in self._buckets.items() if v[1] >= cutoff}
            return True


class AuditLogger:
    """Rotating append-only JSONL security audit logger (never logs clipboard contents)."""

    def __init__(
        self,
        path: str = AUDIT_LOG_PATH,
        max_bytes: int = 2 * 1024 * 1024,
        backups: int = 2,
    ) -> None:
        self._path = path
        self._max_bytes = max(4096, int(max_bytes))
        self._backups = max(1, int(backups))
        self._lock = threading.Lock()

    def _rotate_locked(self) -> None:
        try:
            if not os.path.isfile(self._path) or os.path.getsize(self._path) < self._max_bytes:
                return
            for idx in range(self._backups, 0, -1):
                src = f"{self._path}.{idx}" if idx > 1 else self._path
                dst = f"{self._path}.{idx + 1}" if idx > 1 else f"{self._path}.1"
                if idx == self._backups and os.path.isfile(dst):
                    os.remove(dst)
                if os.path.isfile(src):
                    if os.path.isfile(dst):
                        os.remove(dst)
                    os.replace(src, dst)
        except OSError:
            pass

    def log(
        self,
        action: str,
        ok: bool,
        client_ip: str = "",
        target_redacted: str = "",
        meta: Dict[str, Any] | None = None,
    ) -> None:
        rec: Dict[str, Any] = {
            "ts": round(time.time(), 3),
            "client_ip": (client_ip or "")[:64],
            "trust_tier": "loopback" if is_loopback_client(client_ip) else "lan",
            "action": (action or "")[:64],
            "target_redacted": (target_redacted or "")[:120],
            "ok": bool(ok),
        }
        if meta:
            rec["meta"] = {str(k)[:24]: str(v)[:80] for k, v in list(meta.items())[:6]}
        line = json.dumps(rec, ensure_ascii=False, separators=(",", ":")) + "\n"
        with self._lock:
            try:
                os.makedirs(os.path.dirname(os.path.abspath(self._path)), exist_ok=True)
                self._rotate_locked()
                with open(self._path, "a", encoding="utf-8") as fh:
                    fh.write(line)
            except OSError:
                pass
