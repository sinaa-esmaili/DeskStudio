"""Real Windows 11 system telemetry, unified 8s process loop, network, ping & Jalali clock."""

from __future__ import annotations

import ctypes
import ctypes.wintypes as wintypes
import ipaddress
import json
import os
import re
import socket
import subprocess
import threading
import time
import urllib.request
from datetime import datetime
from typing import Any, Callable, Dict, List, Optional, Tuple

import psutil

try:
    import jdatetime  # type: ignore
except ImportError:
    jdatetime = None

VIRTUAL_ADAPTER_TOKENS = (
    "tun", "tap", "throne", "nekobox", "neko", "sing-box", "singbox",
    "vmware", "vmnet", "virtualbox", "vbox", "vethernet", "hyper-v",
    "wsl", "openvpn", "wireguard", "wg", "tailscale", "zerotier",
    "hamachi", "loopback", "bluetooth", "pseudo", "netbird", "wt0",
)

PREFERRED_ADAPTER_TOKENS = ("ethernet", "wi-fi", "wifi", "wlan", "lan")

FA_WEEKDAYS = ("دوشنبه", "سه‌شنبه", "چهارشنبه", "پنج‌شنبه", "جمعه", "شنبه", "یک‌شنبه")
FA_MONTHS = (
    "", "فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور",
    "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند",
)


class _SHQUERYRBINFO_64(ctypes.Structure):
    _fields_ = [
        ("cbSize", wintypes.DWORD),
        ("i64Size", ctypes.c_int64),
        ("i64NumItems", ctypes.c_int64),
    ]


class _SHQUERYRBINFO_32(ctypes.Structure):
    _pack_ = 1
    _fields_ = [
        ("cbSize", wintypes.DWORD),
        ("i64Size", ctypes.c_int64),
        ("i64NumItems", ctypes.c_int64),
    ]


SHQUERYRBINFO = _SHQUERYRBINFO_64 if ctypes.sizeof(ctypes.c_void_p) == 8 else _SHQUERYRBINFO_32


def get_recycle_bin_struct_size() -> int:
    """Return sizeof(SHQUERYRBINFO): 24 on 64-bit Windows, 20 on 32-bit."""
    return ctypes.sizeof(SHQUERYRBINFO)


def query_recycle_bin() -> Dict[str, Any]:
    try:
        info = SHQUERYRBINFO()
        info.cbSize = ctypes.sizeof(info)
        res = ctypes.windll.shell32.SHQueryRecycleBinW(None, ctypes.byref(info))
        if res == 0:
            total_bytes = max(0, int(info.i64Size))
            items = max(0, int(info.i64NumItems))
            return {
                "items": items,
                "bytes": total_bytes,
                "gb": round(total_bytes / (1024.0 ** 3), 2),
                "ok": True,
            }
    except Exception:
        pass
    return {"items": 0, "bytes": 0, "gb": 0.0, "ok": False}


def _is_ignored_ipv4(ip_str: str) -> bool:
    try:
        ip = ipaddress.IPv4Address(ip_str)
    except Exception:
        return True
    if ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_unspecified:
        return True
    if ip_str.startswith("172.19.") or ip_str.startswith("198.18.") or ip_str.startswith("198.19."):
        return True
    if ip in ipaddress.IPv4Network("100.64.0.0/10"):
        return True
    return False


def _is_tun_indicator(iface_name: str, ip_str: str) -> bool:
    low = iface_name.lower()
    if any(t in low for t in ("throne", "nekobox", "sing-box", "singbox", "tun", "xray", "v2ray")):
        return True
    return ip_str.startswith("172.19.") or ip_str.startswith("198.18.")


def filter_lan_candidates(
    addrs_map: Dict[str, List[Any]],
    stats_map: Optional[Dict[str, Any]] = None,
) -> List[Tuple[int, str, str]]:
    """Pure testable helper returning ranked (score, iface_name, ip) LAN candidates."""
    candidates: List[Tuple[int, str, str]] = []
    for iface, addrs in addrs_map.items():
        low = iface.lower()
        if any(tok in low for tok in VIRTUAL_ADAPTER_TOKENS):
            continue
        is_up = True
        if stats_map and iface in stats_map:
            is_up = bool(getattr(stats_map[iface], "isup", True))
        if not is_up:
            continue
        for addr in addrs:
            family = getattr(addr, "family", None)
            ip_str = str(getattr(addr, "address", ""))
            if family not in (socket.AF_INET, 2):
                continue
            if _is_ignored_ipv4(ip_str):
                continue
            score = 0
            if "ethernet" in low:
                score += 40
            elif any(tok in low for tok in ("wi-fi", "wifi", "wlan")):
                score += 30
            elif any(tok in low for tok in PREFERRED_ADAPTER_TOKENS):
                score += 20
            if ip_str.startswith("192.168.1.") or ip_str.startswith("192.168.0."):
                score += 15
            elif ip_str.startswith("192.168."):
                score += 10
            elif ip_str.startswith("10."):
                score += 8
            candidates.append((score, iface, ip_str))
    candidates.sort(key=lambda item: (-item[0], item[1], item[2]))
    return candidates


def get_primary_lan_ip() -> Tuple[str, str, bool]:
    """Return (lan_ip, adapter_name, tun_detected)."""
    try:
        addrs = psutil.net_if_addrs()
        stats = psutil.net_if_stats()
    except Exception:
        return "127.0.0.1", "unknown", False

    tun_detected = False
    for iface, iface_addrs in addrs.items():
        is_up = bool(getattr(stats.get(iface), "isup", True)) if iface in stats else True
        if not is_up:
            continue
        for addr in iface_addrs:
            if getattr(addr, "family", None) in (socket.AF_INET, 2):
                if _is_tun_indicator(iface, str(getattr(addr, "address", ""))):
                    tun_detected = True

    ranked = filter_lan_candidates(addrs, stats)
    if ranked:
        return ranked[0][2], ranked[0][1], tun_detected
    return "127.0.0.1", "loopback", tun_detected


def _detect_default_gateway() -> str:
    try:
        proc = subprocess.run(
            ["route", "print", "0.0.0.0"],
            capture_output=True,
            text=True,
            timeout=2.0,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        for line in proc.stdout.splitlines():
            parts = line.split()
            if len(parts) >= 4 and parts[0] == "0.0.0.0" and parts[1] == "0.0.0.0":
                gw = parts[2]
                if not _is_ignored_ipv4(gw):
                    return gw
    except Exception:
        pass
    return "192.168.1.1"


def _icmp_ping_ms(host: str, timeout_ms: int = 800) -> Optional[float]:
    if not host:
        return None
    try:
        proc = subprocess.run(
            ["ping", "-n", "1", "-w", str(timeout_ms), host],
            capture_output=True,
            text=True,
            timeout=1.8,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        if proc.returncode == 0:
            m = re.search(r"time[=<]\s*(\d+)\s*ms", proc.stdout, re.IGNORECASE)
            if m:
                return float(m.group(1))
            if "time<1ms" in proc.stdout.lower():
                return 0.5
    except Exception:
        pass
    return None


def _tcp_ping_ms(host: str = "1.1.1.1", port: int = 443, timeout: float = 1.2) -> Optional[float]:
    start = time.monotonic()
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return round((time.monotonic() - start) * 1000.0, 1)
    except Exception:
        return None


def _fetch_public_geo(timeout: float = 2.8) -> Tuple[str, str]:
    urls = (
        ("http://ip-api.com/json/?fields=status,countryCode,query", "query", "countryCode"),
        ("https://ipwho.is/", "ip", "country_code"),
    )
    for url, ip_key, cc_key in urls:
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "DeskStudio/2.0"})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                data = json.loads(resp.read().decode("utf-8", errors="ignore"))
            if isinstance(data, dict):
                ip_val = str(data.get(ip_key) or "").strip()
                cc_val = str(data.get(cc_key) or "").strip().upper()
                if ip_val:
                    return ip_val, cc_val
        except Exception:
            continue
    return "", ""


def get_disk_usage() -> List[Dict[str, Any]]:
    disks: List[Dict[str, Any]] = []
    seen = set()
    for part in psutil.disk_partitions(all=False):
        mount = part.mountpoint
        if mount in seen:
            continue
        seen.add(mount)
        if not os.path.exists(mount):
            continue
        try:
            usage = psutil.disk_usage(mount)
            letter = mount.rstrip("\\/").upper()
            disks.append({
                "label": letter,
                "used_gb": round(usage.used / (1024.0 ** 3), 1),
                "total_gb": round(usage.total / (1024.0 ** 3), 1),
                "percent": round(float(usage.percent), 1),
            })
        except Exception:
            continue
    return disks[:4]


def get_server_clock() -> Dict[str, Any]:
    now = datetime.now()
    weekday_fa = FA_WEEKDAYS[now.weekday()]
    greg_str = now.strftime("%Y-%m-%d")
    time_str = now.strftime("%H:%M:%S")
    if jdatetime is not None:
        jd = jdatetime.datetime.fromgregorian(datetime=now)
        jalali_str = f"{jd.year:04d}/{jd.month:02d}/{jd.day:02d}"
        jalali_human = f"{weekday_fa} {jd.day} {FA_MONTHS[jd.month]} {jd.year}"
    else:
        jalali_str = greg_str
        jalali_human = f"{weekday_fa} {greg_str}"
    return {
        "iso": now.isoformat(timespec="seconds"),
        "time": time_str,
        "hhmm": now.strftime("%H:%M"),
        "gregorian": greg_str,
        "jalali": jalali_str,
        "jalali_human": jalali_human,
        "weekday_en": now.strftime("%A").upper(),
        "weekday_fa": weekday_fa,
        "epoch": time.time(),
    }


def get_foreground_window_info() -> Tuple[str, str]:
    """Return (window_title, exe_name) for the active Windows foreground window."""
    try:
        user32 = ctypes.windll.user32
        hwnd = user32.GetForegroundWindow()
        if not hwnd:
            return "", ""
        length = user32.GetWindowTextLengthW(hwnd)
        title = ""
        if length > 0:
            buf = ctypes.create_unicode_buffer(length + 1)
            user32.GetWindowTextW(hwnd, buf, length + 1)
            title = str(buf.value or "").strip()[:64]
        pid = wintypes.DWORD(0)
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        exe = ""
        if pid.value:
            try:
                exe = str(psutil.Process(int(pid.value)).name() or "").lower()[:48]
            except Exception:
                exe = ""
        return title, exe
    except Exception:
        return "", ""


def get_foreground_window_title() -> str:
    return get_foreground_window_info()[0]


def _scan_processes_snapshot() -> Tuple[List[Dict[str, Any]], bool, Optional[Dict[str, Any]]]:
    """Single unified pass collecting grouped top processes, VPN proc & remote GPU SSH job."""
    vpn_names = ("throne", "nekobox", "sing-box", "xray")
    vpn_proc = False
    remote_node_ssh: Optional[Dict[str, Any]] = None
    grouped: Dict[str, Dict[str, Any]] = {}
    ignored = {"system idle process", "system", "registry", "memory compression"}

    try:
        for proc in psutil.process_iter(["name", "memory_info", "cpu_percent", "cmdline"]):
            info = proc.info
            raw_name = str(info.get("name") or "")
            low = raw_name.lower()
            if any(t in low for t in vpn_names):
                vpn_proc = True
            if "ssh" in low and remote_node_ssh is None:
                cmd = " ".join(info.get("cmdline") or []).lower()
                if "gpu-node" in cmd or "ai-node" in cmd:
                    remote_node_ssh = {"source": "ssh_process", "job_name": "ssh-session", "cmd": cmd[:100]}
            if not raw_name or low in ignored:
                continue
            mem_info = info.get("memory_info")
            rss_mb = (float(mem_info.rss) / (1024.0 * 1024.0)) if mem_info else 0.0
            cpu_p = float(info.get("cpu_percent") or 0.0)
            label = raw_name[:-4] if low.endswith(".exe") else raw_name
            slot = grouped.get(label.lower())
            if slot is None:
                grouped[label.lower()] = {
                    "name": label[:24],
                    "count": 1,
                    "mem_mb": rss_mb,
                    "cpu": cpu_p,
                }
            else:
                slot["count"] += 1
                slot["mem_mb"] += rss_mb
                slot["cpu"] += cpu_p
    except Exception:
        pass

    top = sorted(grouped.values(), key=lambda x: (-x["mem_mb"], -x["cpu"]))[:6]
    for it in top:
        it["mem_mb"] = round(float(it["mem_mb"]), 1)
        it["cpu"] = round(float(it["cpu"]), 1)
    return top, vpn_proc, remote_node_ssh


class TelemetryAdapter:
    """Background daemon collecting real PC, disk, network, VPN, ping, processes & Jalali clock."""

    def __init__(
        self,
        interval: float = 1.5,
        ping_interval: float = 8.0,
        geo_interval: float = 60.0,
        slow_interval: float = 8.0,
        on_remote_node_ssh_scan: Optional[Callable[[Optional[Dict[str, Any]]], None]] = None,
        start_thread: bool = True,
    ) -> None:
        self._interval = interval
        self._ping_interval = ping_interval
        self._geo_interval = geo_interval
        self._slow_interval = max(4.0, float(slow_interval))
        self._on_remote_node_ssh_scan = on_remote_node_ssh_scan
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._gateway = _detect_default_gateway()
        lan_ip, adapter, tun = get_primary_lan_ip()

        self._vpn_proc = False
        self._top_processes: List[Dict[str, Any]] = []
        self._cached_disks: List[Dict[str, Any]] = get_disk_usage()
        self._cached_recycle: Dict[str, Any] = query_recycle_bin()
        self._last_disk_ts = time.monotonic()

        self._data: Dict[str, Any] = {
            "cpu_percent": 0.0,
            "cpu_cores": [],
            "cpu_history": [],
            "down_history": [],
            "ram_percent": 0.0,
            "ram_used_gb": 0.0,
            "ram_total_gb": 0.0,
            "swap_percent": 0.0,
            "swap_used_gb": 0.0,
            "swap_total_gb": 0.0,
            "disks": list(self._cached_disks),
            "recycle": dict(self._cached_recycle),
            "top_processes": [],
            "active_window": "",
            "active_exe": "",
            "network": {
                "lan_ip": lan_ip,
                "adapter": adapter,
                "gateway": self._gateway,
                "tun_detected": tun,
                "vpn_process": False,
                "vpn_active": tun,
                "public_ip": "",
                "country_code": "",
                "tier": "vpn" if tun else "unknown",
                "up_kbps": 0.0,
                "down_kbps": 0.0,
                "router_ping_ms": None,
                "ext_ping_ms": None,
            },
            "clock": get_server_clock(),
            "updated_at": time.time(),
        }
        try:
            io = psutil.net_io_counters()
            self._last_sent = io.bytes_sent
            self._last_recv = io.bytes_recv
        except Exception:
            self._last_sent = 0
            self._last_recv = 0
        self._last_ts = time.monotonic()

        psutil.cpu_percent(interval=None, percpu=True)
        self._sample_fast(prime=True)
        self._threads: List[threading.Thread] = []
        if start_thread:
            self.start()

    def start(self) -> None:
        if any(t.is_alive() for t in self._threads):
            return
        self._stop.clear()
        self._threads = [
            threading.Thread(target=self._fast_loop, name="v2-telemetry-fast", daemon=True),
            threading.Thread(target=self._slow_proc_loop, name="v2-telemetry-proc", daemon=True),
            threading.Thread(target=self._ping_loop, name="v2-telemetry-ping", daemon=True),
            threading.Thread(target=self._geo_loop, name="v2-telemetry-geo", daemon=True),
        ]
        for t in self._threads:
            t.start()

    def _sample_fast(self, prime: bool = False) -> None:
        try:
            if prime:
                time.sleep(0.12)
            cpu_cores = [round(float(c), 1) for c in psutil.cpu_percent(interval=None, percpu=True)]
            cpu_total = (sum(cpu_cores) / len(cpu_cores)) if cpu_cores else float(psutil.cpu_percent(interval=None))
            vm = psutil.virtual_memory()
            sw = psutil.swap_memory()

            now = time.monotonic()
            if (now - self._last_disk_ts) >= 12.0:
                self._cached_recycle = query_recycle_bin()
                self._cached_disks = get_disk_usage()
                self._last_disk_ts = now

            dt = max(0.2, now - self._last_ts)
            io = psutil.net_io_counters()
            up_kbps = max(0.0, (io.bytes_sent - self._last_sent) / 1024.0 / dt)
            down_kbps = max(0.0, (io.bytes_recv - self._last_recv) / 1024.0 / dt)
            self._last_sent = io.bytes_sent
            self._last_recv = io.bytes_recv
            self._last_ts = now

            lan_ip, adapter, tun = get_primary_lan_ip()
            title, exe = get_foreground_window_info()

            with self._lock:
                cpu_val = round(float(cpu_total), 1)
                self._data["cpu_percent"] = cpu_val
                self._data["cpu_cores"] = cpu_cores
                hist = list(self._data.get("cpu_history") or [])
                if prime and not hist:
                    hist = [cpu_val, cpu_val, cpu_val, cpu_val]
                else:
                    hist.append(cpu_val)
                self._data["cpu_history"] = hist[-30:]

                down_val = round(down_kbps, 1)
                dhist = list(self._data.get("down_history") or [])
                if prime and not dhist:
                    dhist = [down_val, down_val, down_val, down_val]
                else:
                    dhist.append(down_val)
                self._data["down_history"] = dhist[-30:]

                self._data["ram_percent"] = round(float(vm.percent), 1)
                self._data["ram_used_gb"] = round(vm.used / (1024.0 ** 3), 1)
                self._data["ram_total_gb"] = round(vm.total / (1024.0 ** 3), 1)
                self._data["swap_percent"] = round(float(sw.percent), 1)
                self._data["swap_used_gb"] = round(sw.used / (1024.0 ** 3), 1)
                self._data["swap_total_gb"] = round(sw.total / (1024.0 ** 3), 1)
                self._data["disks"] = list(self._cached_disks)
                self._data["recycle"] = dict(self._cached_recycle)
                net = self._data["network"]
                net["lan_ip"] = lan_ip
                net["adapter"] = adapter
                net["tun_detected"] = tun
                net["vpn_process"] = self._vpn_proc
                net["vpn_active"] = bool(tun or self._vpn_proc)
                net["up_kbps"] = round(up_kbps, 1)
                net["down_kbps"] = round(down_kbps, 1)
                self._data["active_window"] = title
                self._data["active_exe"] = exe
                self._data["clock"] = get_server_clock()
                self._data["updated_at"] = time.time()
        except Exception:
            pass

    def _fast_loop(self) -> None:
        while not self._stop.wait(self._interval):
            self._sample_fast()

    def _slow_proc_loop(self) -> None:
        while not self._stop.is_set():
            try:
                top_procs, vpn_proc, remote_node_ssh = _scan_processes_snapshot()
                with self._lock:
                    self._vpn_proc = vpn_proc
                    self._top_processes = top_procs
                    self._data["top_processes"] = top_procs
                    self._data["network"]["vpn_process"] = vpn_proc
                    self._data["network"]["vpn_active"] = bool(
                        self._data["network"]["tun_detected"] or vpn_proc
                    )
                if self._on_remote_node_ssh_scan is not None:
                    self._on_remote_node_ssh_scan(remote_node_ssh)
            except Exception:
                pass
            if self._stop.wait(self._slow_interval):
                break

    def _ping_loop(self) -> None:
        while not self._stop.is_set():
            try:
                gw = _detect_default_gateway()
                r_ms = _icmp_ping_ms(gw, timeout_ms=800)
                e_ms = _tcp_ping_ms("1.1.1.1", 443, timeout=1.2)
                with self._lock:
                    self._gateway = gw
                    net = self._data["network"]
                    net["gateway"] = gw
                    net["router_ping_ms"] = r_ms
                    net["ext_ping_ms"] = e_ms
            except Exception:
                pass
            if self._stop.wait(self._ping_interval):
                break

    def _geo_loop(self) -> None:
        while not self._stop.is_set():
            try:
                pub_ip, cc = _fetch_public_geo()
                with self._lock:
                    net = self._data["network"]
                    tun = bool(net["tun_detected"])
                    net["public_ip"] = pub_ip
                    net["country_code"] = cc
                    if not pub_ip:
                        net["tier"] = "vpn" if tun else "offline"
                    elif cc == "IR" and not tun:
                        net["tier"] = "iran"
                    elif tun:
                        net["tier"] = "vpn"
                    else:
                        net["tier"] = "global"
            except Exception:
                pass
            if self._stop.wait(self._geo_interval):
                break

    def get(self) -> Dict[str, Any]:
        with self._lock:
            out = dict(self._data)
            out["network"] = dict(self._data["network"])
            out["recycle"] = dict(self._data["recycle"])
            out["disks"] = [dict(d) for d in self._data["disks"]]
            out["top_processes"] = [dict(p) for p in self._data.get("top_processes") or []]
            out["cpu_cores"] = list(self._data["cpu_cores"])
            out["cpu_history"] = list(self._data.get("cpu_history") or [])
            out["down_history"] = list(self._data.get("down_history") or [])
            out["clock"] = get_server_clock()
            return out

    def stop(self) -> None:
        self._stop.set()
        for t in self._threads:
            if t.is_alive() and threading.current_thread() is not t:
                t.join(timeout=1.5)
