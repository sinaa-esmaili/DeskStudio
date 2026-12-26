"""Optional local SkillPack & MCP Profile integration (auto-hidden when unset)."""

from __future__ import annotations

import os
import subprocess
from typing import Any, Dict, List

from server.config import (
    BASE_DIR,
    MCP_PROFILES_DIR,
    SKILL_PACKS_DIR,
    SWITCH_MCP_PROFILE_SCRIPT,
    SWITCH_SKILL_PACK_SCRIPT,
    WORKBENCH_DIR,
)


class WorkbenchService:
    def is_available(self) -> bool:
        return bool(WORKBENCH_DIR and os.path.isdir(WORKBENCH_DIR))

    def list_skill_packs(self) -> List[str]:
        if not SKILL_PACKS_DIR or not os.path.isdir(SKILL_PACKS_DIR):
            return []
        return sorted(
            d for d in os.listdir(SKILL_PACKS_DIR)
            if os.path.isdir(os.path.join(SKILL_PACKS_DIR, d))
        )

    def list_mcp_profiles(self) -> List[str]:
        if not MCP_PROFILES_DIR or not os.path.isdir(MCP_PROFILES_DIR):
            return []
        return sorted(
            os.path.splitext(f)[0]
            for f in os.listdir(MCP_PROFILES_DIR)
            if f.lower().endswith(".json")
        )

    def switch_skill_pack(self, pack_name: str) -> Dict[str, Any]:
        packs = self.list_skill_packs()
        if pack_name not in packs:
            return {"ok": False, "error": f"Skill pack not found: {pack_name}"}
        if not SWITCH_SKILL_PACK_SCRIPT or not os.path.isfile(SWITCH_SKILL_PACK_SCRIPT):
            return {"ok": False, "error": "Skill pack switcher script is not configured."}
        try:
            proc = subprocess.run(
                [
                    "powershell", "-NoProfile", "-ExecutionPolicy", "Bypass",
                    "-File", SWITCH_SKILL_PACK_SCRIPT,
                    "-PackName", pack_name,
                    "-WorkspaceDir", BASE_DIR,
                ],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=20,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            return {
                "ok": proc.returncode == 0,
                "pack": pack_name,
                "output": ((proc.stdout or "") + (proc.stderr or "")).strip()[:1000],
            }
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def switch_mcp_profile(self, profile_name: str) -> Dict[str, Any]:
        profs = self.list_mcp_profiles()
        if profile_name not in profs:
            return {"ok": False, "error": f"MCP profile not found: {profile_name}"}
        if not SWITCH_MCP_PROFILE_SCRIPT or not os.path.isfile(SWITCH_MCP_PROFILE_SCRIPT):
            return {"ok": False, "error": "MCP profile switcher script is not configured."}
        try:
            proc = subprocess.run(
                [
                    "powershell", "-NoProfile", "-ExecutionPolicy", "Bypass",
                    "-File", SWITCH_MCP_PROFILE_SCRIPT,
                    "-ProfileName", profile_name,
                ],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=20,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            return {
                "ok": proc.returncode == 0,
                "profile": profile_name,
                "output": ((proc.stdout or "") + (proc.stderr or "")).strip()[:1000],
            }
        except Exception as exc:
            return {"ok": False, "error": str(exc)}
