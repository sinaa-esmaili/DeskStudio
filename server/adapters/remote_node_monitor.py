"""On-demand Remote GPU Node monitor (STRICTLY CONDITIONAL / hidden by default)."""

from __future__ import annotations

import json
import os
import subprocess
import threading
import time
from typing import Any, Dict, Optional

from server.config import REMOTE_NODE_ACTIVE_JOB_FILE, REMOTE_NODE_TEST_SCRIPT
from server.utils.security import validate_remote_node_field


def read_remote_node_marker(marker_path: str = REMOTE_NODE_ACTIVE_JOB_FILE) -> Optional[Dict[str, Any]]:
    """Instant file-only check for an active remote GPU node job marker."""
    if marker_path and os.path.isfile(marker_path):
        try:
            with open(marker_path, "r", encoding="utf-8") as fh:
                data = json.load(fh)
            if isinstance(data, dict) and data.get("active", True):
                return {
                    "source": "marker",
                    "job_name": str(data.get("job_name") or "gpu-job"),
                    "started_at": data.get("started_at"),
                }
        except Exception:
            pass
    return None


def detect_active_remote_node_job(marker_path: str = REMOTE_NODE_ACTIVE_JOB_FILE) -> Optional[Dict[str, Any]]:
    """Return active job info from marker file (fast check)."""
    return read_remote_node_marker(marker_path)


class RemoteNodeMonitorAdapter:
    """Strictly conditional remote GPU node status panel (SSH scan supplied by slow 8s loop)."""

    def __init__(
        self,
        marker_path: str = REMOTE_NODE_ACTIVE_JOB_FILE,
        script_path: str = REMOTE_NODE_TEST_SCRIPT,
    ) -> None:
        self._marker_path = marker_path
        self._script_path = script_path
        self._lock = threading.Lock()
        self._checking = False
        self._manual_open = False
        self._last_output = ""
        self._last_ok: Optional[bool] = None
        self._last_checked: Optional[float] = None
        self._last_ip = ""
        self._cached_ssh_job: Optional[Dict[str, Any]] = None

    def set_ssh_job(self, job: Optional[Dict[str, Any]]) -> None:
        """Called by TelemetryAdapter unified 8s slow process loop."""
        with self._lock:
            self._cached_ssh_job = dict(job) if job else None

    def get(self) -> Dict[str, Any]:
        marker_job = read_remote_node_marker(self._marker_path)
        script_exists = bool(self._script_path and os.path.isfile(self._script_path))
        with self._lock:
            active_job = marker_job or self._cached_ssh_job
            configured = bool(self._last_ip or script_exists or active_job is not None)
            visible = bool(active_job is not None or self._manual_open)
            return {
                "configured": configured,
                "visible": visible,
                "active_job": active_job,
                "manual_open": self._manual_open,
                "checking": self._checking,
                "ok": self._last_ok,
                "last_checked": self._last_checked,
                "last_ip": self._last_ip,
                "output": self._last_output,
                "script_exists": script_exists,
            }

    def dismiss(self) -> Dict[str, Any]:
        with self._lock:
            self._manual_open = False
        return self.get()

    def trigger_check(self, host: str = "", user: str = "") -> Dict[str, Any]:
        clean_ip = (host or "").strip()
        clean_user = (user or "").strip()
        if clean_ip and not validate_remote_node_field(clean_ip):
            with self._lock:
                self._manual_open = True
                self._last_ok = False
                self._last_output = "Invalid remote host or IP address."
                self._last_checked = time.time()
            return self.get()
        if clean_user and not validate_remote_node_field(clean_user):
            with self._lock:
                self._manual_open = True
                self._last_ok = False
                self._last_output = "Invalid remote SSH username."
                self._last_checked = time.time()
            return self.get()

        with self._lock:
            self._manual_open = True
            if self._checking:
                return self.get()
            self._checking = True
            self._last_ip = clean_ip

        def _worker() -> None:
            ok = False
            output = ""
            if not self._script_path or not os.path.isfile(self._script_path):
                output = "No remote health-check script configured (set DESK_STUDIO_REMOTE_NODE_SCRIPT)."
            else:
                cmd = [
                    "powershell", "-NoProfile", "-NonInteractive",
                    "-ExecutionPolicy", "Bypass",
                    "-File", self._script_path,
                ]
                if clean_ip:
                    cmd.extend(["-Host", clean_ip])
                if clean_user:
                    cmd.extend(["-User", clean_user])
                try:
                    proc = subprocess.run(
                        cmd,
                        capture_output=True,
                        text=True,
                        encoding="utf-8",
                        errors="replace",
                        timeout=25,
                        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                    )
                    output = ((proc.stdout or "") + ("\n" + proc.stderr if proc.stderr else "")).strip()
                    ok = proc.returncode == 0
                except subprocess.TimeoutExpired:
                    output = "Remote GPU node check timed out after 25s."
                except Exception as exc:
                    output = f"Remote check error: {exc}"
            with self._lock:
                self._checking = False
                self._last_ok = ok
                self._last_output = output[:4000]
                self._last_checked = time.time()

        threading.Thread(target=_worker, name="v2-remote-node-check", daemon=True).start()
        return self.get()
