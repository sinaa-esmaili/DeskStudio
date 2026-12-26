# DeskStudio v2.0

**Turn any spare Android phone into a Wi-Fi Stream Deck, 24-mode real-time AMOLED audio visualizer, and Windows 11 desk monitor — completely local, offline-first, and zero cloud dependencies.**

![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-blue?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-WebSocket-009688?logo=fastapi&logoColor=white)
![Windows 11](https://img.shields.io/badge/Platform-Windows%2011-0078D6?logo=windows&logoColor=white)
![License: MIT](https://img.shields.io/badge/License-MIT-amber.svg)
![Offline First](https://img.shields.io/badge/Mode-Offline--First-black)

**[راهنمای فارسی (README_FA.md)](README_FA.md)**

---

## Showcase

| LIVE Cockpit (`Braun Amber`) | Studio VU (`studio_vu`) |
| :---: | :---: |
| ![LIVE Cockpit](docs/screenshots/01_live_cockpit.png) | ![Studio VU Visualizer](docs/screenshots/02_viz_studio_vu.png) |

| Nothing Matrix (`nothing_matrix`) | VFD Cyan Monitor (`vfd_cyan`) |
| :---: | :---: |
| ![Nothing Matrix Visualizer](docs/screenshots/03_viz_nothing_matrix.png) | ![VFD Cyan Monitor](docs/screenshots/04_theme_vfd_cyan.png) |

| Nothing Dot Stream Deck (`nothing_dot`) | StandBy Flip Clock (`flip_clock`) |
| :---: | :---: |
| ![Nothing Dot Stream Deck](docs/screenshots/05_theme_nothing_dot.png) | ![StandBy Flip Clock](docs/screenshots/06_night_flip_clock.png) |

| StandBy Dot Matrix 5×7 (`dot_matrix`) | Desktop Studio Customizer (`/studio`) |
| :---: | :---: |
| ![StandBy Dot Matrix](docs/screenshots/07_night_dot_matrix.png) | ![Desktop Studio Customizer](docs/screenshots/08_studio_customizer.png) |

---

## Key Features

- **10 Pure-AMOLED Hardware Theme Skins (WCAG 2.1):** `Braun Amber`, `Nothing Dot`, `Porsche Cockpit`, `Phosphor Lab`, `Arctic Optitron`, `Stealth Mono`, `Midnight Crimson`, `TE Field`, `Hi-Fi Gold`, and `VFD Cyan` — plus custom `#RRGGBB` accent hex and automatic album-art color extraction.
- **24-Mode Real-Time Audio Visualizer (WASAPI Loopback 32-Band DSP):** Stereo `L/R` capture via `PyAudioWPatch` with `+3.2 dB/oct` tilt, soft AGC, BPM/beat detection, and silence sleep to protect OLED screens. Includes `Studio VU`, `Tape Reel`, `Cassette`, `Vinyl Deck`, `Orbital Art`, `Nothing Matrix`, `Hi-Fi EQ`, `VFD Rack`, `PPM & Phase`, `Horizon Mirror`, `Stereo Wings`, `Fluid Wave`, `Oscilloscope`, `Phase Scope`, `Harmonograph`, `Ridge Plot`, `Spectrogram`, `Polar Wave`, `Radial Compass`, `Beat Pulse`, `Chrono Arc`, `3D Horizon`, `Starfield Warp`, and `Radar Sweep`.
- **Composable Multi-Zone Workspaces:** 10 built-in tabs (7 visible by default), 4 layout templates (`full`, `split_50_50`, `split_60_40`, `grid_3`), and 13 reusable widgets — with tab pinning (`PIN`), persistent 34px miniplayer, and a right-edge ballistic `VOL ↔ BRT` scrubber.
- **Wi-Fi Stream Deck & Windows 11 Hardware Control:** Multi-page keycaps with long-press secondary actions, GSMTC Now Playing with timeline seek and automatic Win32 HID media key fallback (`VK_MEDIA_PLAY_PAUSE`, `VK_MEDIA_NEXT_TRACK`, `VK_MEDIA_PREV_TRACK`), per-app audio mixer, default WASAPI output switcher, DDC/CI & WMI monitor brightness, `Caffeine`, DND detection, screenshots, and lock screen.
- **4-Face StandBy Night Clock + Burn-In Protection:** `FLIP CLOCK`, `CHRONO ARC (60-Tick)`, `DOT MATRIX (5×7)`, and `DIGITAL` with `Crimson` / `Mono` tints, periodic pixel-shift, directional edge vignette, and idle auto-dimming.
- **Live 5-Tab Desktop Customizer (`/studio`):** Real-time scaled phone preview with Burn-In X-Ray overlay, deck button editor, workspace layout composer, wallpaper library, dual font picker, and QR pairing.
- **Built-In English + Persian/RTL + Jalali Calendar:** Full RTL layout support, bidirectional text isolation, and bundled SIL OFL 1.1 Persian and English display/mono fonts.
- **Developer & Desk Tools:** Ring Pomodoro timer with laps and focus noise, countdown deadlines, two-way clipboard & notes, weather & air quality (`wttr.in` + `Open-Meteo`), live Git repository radar (`GIT_OPTIONAL_LOCKS=0`), and IDE hook notifications.

---

## Quick Start

### Prerequisites
- Windows 11 (or Windows 10)
- Python 3.11+
- A phone/tablet with Chrome on the same Wi-Fi network (designed for AMOLED screens down to 360×640, Chrome 70+)

### Installation & Launch

```powershell
git clone https://github.com/sinaa-esmaili/DeskStudio.git
cd DeskStudio
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe run.py
```

On Windows, you can also double-click `start_desk_studio.bat` after installing dependencies.

Once running, DeskStudio prints a **QR code** and LAN URLs in the terminal:
- **Phone Display (Wi-Fi):** `http://<YOUR-LAN-IP>:8765/`
- **Desktop Studio Customizer:** `http://127.0.0.1:8765/studio`

A fresh default configuration is automatically created in `data/profile.json` on first launch.

---

## Local Media & Custom Fonts

DeskStudio keeps your personal media completely outside the repository and accesses asset folders **read-only** (thumbnails and lightweight phone proxies are cached inside `data/wallpapers_cache/`).

- **Wallpapers (images & videos):** Drop files into `~/Videos/DeskStudio` (or point `DESK_STUDIO_WALLPAPER_DIR` to your existing folder).
- **Custom Fonts (`.ttf`, `.otf`, `.woff2`):** Only legitimately open-source **SIL OFL 1.1** fonts are bundled (`Vazir`, `Pinar FD`, `Mikhak`, `Lalezar`, `Barlow Condensed`, `Intel One Mono`, `Cascadia Mono`, `Inter`, `Orbitron`, `Titillium Web`, `Oswald`, `Russo One`). To use your own local or licensed fonts, drop them into `~/Fonts/DeskStudio` (or set `DESK_STUDIO_FONT_DIR`).

---

## Optional Integrations & Environment Variables

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `DESK_STUDIO_WALLPAPER_DIR` | `~/Videos/DeskStudio` | Read-only folder of local wallpaper images/videos |
| `DESK_STUDIO_FONT_DIR` | `~/Fonts/DeskStudio` | Read-only folder of extra local `.ttf`/`.otf`/`.woff2` fonts |
| `DESK_STUDIO_PROJECTS_DIR` | `~/Projects` | Root folder scanned by the live Git radar |
| `DESK_STUDIO_REMOTE_NODE_SCRIPT` | *(unset / hidden)* | Optional PowerShell health-check script for a remote GPU node |
| `DESK_STUDIO_REMOTE_NODE_JOB_FILE` | `data/remote_node_active_job.json` | Optional JSON marker file to surface active remote GPU jobs |
| `DESK_STUDIO_WORKBENCH_DIR` | *(unset / hidden)* | Optional local directory for skill-pack / MCP profile switchers |

---

## Windows Firewall & Always-On Phone Tips

1. **Allow LAN port `8765`** (run once in an elevated PowerShell if Windows Firewall blocks your phone):
   ```powershell
   netsh advfirewall firewall add rule name="DeskStudio 8765" dir=in action=allow protocol=TCP localport=8765
   ```
2. **Keep the phone screen awake:** Enable **Developer Options → Stay awake** on Android while plugged into power. DeskStudio also includes a built-in Wake Lock / `nosleep.mp4` fallback.
3. **VPN TUN mode users:** Enable **Bypass LAN** (`192.168.0.0/16`, `10.0.0.0/8`, `172.16.0.0/12`) so local Wi-Fi traffic reaches your PC directly.
4. **IDE Hook Integration (optional):**
   ```powershell
   .\.venv\Scripts\python.exe run.py --install-hook
   ```

---

## License

Licensed under the [MIT License](LICENSE) — Copyright (c) 2026 Sina Esmaeili.
