"""Live active Git repository radar using GIT_OPTIONAL_LOCKS=0 (zero lock races)."""

from __future__ import annotations

import os
import subprocess
import threading
import time
from typing import Any, Callable, Dict, List, Optional

from server.config import PROJECTS_ROOT_DIR


def parse_git_status_v2(stdout: str) -> Dict[str, Any]:
    """Parse `git status --porcelain=v2 --branch` output into structured summary."""
    branch = "detached"
    ahead = 0
    behind = 0
    dirty = 0
    untracked = 0
    for raw in (stdout or "").splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.startswith("# branch.head "):
            head = line[len("# branch.head ") :].strip()
            branch = "detached" if head == "(detached)" else head
        elif line.startswith("# branch.ab "):
            parts = line[len("# branch.ab ") :].split()
            for p in parts:
                if p.startswith("+"):
                    try:
                        ahead = int(p[1:])
                    except ValueError:
                        pass
                elif p.startswith("-"):
                    try:
                        behind = int(p[1:])
                    except ValueError:
                        pass
        elif line.startswith("? "):
            untracked += 1
        elif line.startswith(("1 ", "2 ", "u ")):
            dirty += 1
    return {
        "branch": branch,
        "ahead": ahead,
        "behind": behind,
        "dirty": dirty,
        "untracked": untracked,
        "total_changes": dirty + untracked,
    }


def _git_env() -> Dict[str, str]:
    env = dict(os.environ)
    env["GIT_OPTIONAL_LOCKS"] = "0"
    env["GIT_TERMINAL_PROMPT"] = "0"
    return env


def _inspect_repo(repo_path: str, timeout: float = 3.0) -> Optional[Dict[str, Any]]:
    env = _git_env()
    cflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        st = subprocess.run(
            ["git", "-C", repo_path, "status", "--porcelain=v2", "--branch"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            env=env,
            creationflags=cflags,
        )
        if st.returncode != 0:
            return None
        info = parse_git_status_v2(st.stdout)
        lg = subprocess.run(
            ["git", "-C", repo_path, "log", "-1", "--format=%ct|%s"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            env=env,
            creationflags=cflags,
        )
        commit_ts = 0
        commit_msg = ""
        if lg.returncode == 0 and lg.stdout.strip():
            line = lg.stdout.strip().splitlines()[0]
            if "|" in line:
                ts_s, commit_msg = line.split("|", 1)
                try:
                    commit_ts = int(ts_s)
                except ValueError:
                    commit_ts = 0
        info.update({
            "name": os.path.basename(repo_path),
            "path": repo_path,
            "last_commit_ts": commit_ts,
            "last_commit_msg": commit_msg.strip()[:72],
        })
        return info
    except Exception:
        return None


class GitRadarAdapter:
    """Scans top recent Git repos under PROJECTS_ROOT_DIR every 25s with GIT_OPTIONAL_LOCKS=0."""

    def __init__(
        self,
        projects_root: str = PROJECTS_ROOT_DIR,
        interval: float = 25.0,
        max_repos: int = 10,
        client_count_fn: Optional[Callable[[], int]] = None,
        start_thread: bool = True,
    ) -> None:
        self._root = projects_root
        self._interval = max(10.0, float(interval))
        self._max_repos = max(1, min(20, int(max_repos)))
        self._client_count_fn = client_count_fn
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._repos: List[Dict[str, Any]] = []
        self._updated_at: Optional[float] = None
        self._thread: Optional[threading.Thread] = None
        if start_thread:
            self.start()

    def start(self) -> None:
        if self._thread is not None and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._loop, name="v2-git-radar", daemon=True)
        self._thread.start()

    def scan_once(self) -> List[Dict[str, Any]]:
        if not os.path.isdir(self._root):
            return []
        candidates: List[tuple[float, str]] = []
        try:
            for entry in os.listdir(self._root):
                full = os.path.join(self._root, entry)
                git_dir = os.path.join(full, ".git")
                if not os.path.isdir(full) or not os.path.exists(git_dir):
                    continue
                try:
                    mtime = os.path.getmtime(git_dir)
                except OSError:
                    mtime = 0.0
                candidates.append((mtime, full))
        except Exception:
            return []

        candidates.sort(key=lambda x: -x[0])
        repos: List[Dict[str, Any]] = []
        for _mt, path in candidates[: self._max_repos]:
            info = _inspect_repo(path, timeout=3.0)
            if info is not None:
                repos.append(info)
        repos.sort(key=lambda r: (-(r.get("total_changes", 0) > 0), -(r.get("last_commit_ts", 0)), r["name"].lower()))
        with self._lock:
            self._repos = repos
            self._updated_at = time.time()
        return [dict(r) for r in repos]

    def _loop(self) -> None:
        first = True
        while not self._stop.is_set():
            clients = self._client_count_fn() if self._client_count_fn is not None else 1
            if first or clients > 0:
                try:
                    self.scan_once()
                except Exception:
                    pass
                first = False
            self._stop.wait(self._interval)

    def get(self) -> Dict[str, Any]:
        with self._lock:
            return {
                "repos": [dict(r) for r in self._repos],
                "count": len(self._repos),
                "updated_at": self._updated_at,
            }

    def stop(self) -> None:
        self._stop.set()
        if self._thread is not None and self._thread.is_alive() and threading.current_thread() is not self._thread:
            self._thread.join(timeout=1.5)
