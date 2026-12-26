# Contributing to DeskStudio

Thanks for your interest in contributing to DeskStudio! Please review these guidelines before opening a pull request.

## Local Development Setup

1. Create a Python 3.11+ virtual environment on Windows 11:
   ```powershell
   python -m venv .venv
   .\.venv\Scripts\python.exe -m pip install -r requirements.txt
   ```
2. Run the app:
   ```powershell
   .\.venv\Scripts\python.exe run.py
   ```
3. Run verification checks before committing:
   ```powershell
   .\.venv\Scripts\ruff.exe check server tests
   Get-ChildItem -Path static -Recurse -Filter *.js | ForEach-Object { node --check $_.FullName }
   .\.venv\Scripts\python.exe -m pytest -v
   ```

## Architecture Boundaries

- `server/adapters/` contains OS, hardware, and network adapters. Adapters **must never** import from `server.routers` or `server.services`.
- `server/services/` manages stateful business logic, atomic JSON persistence, and orchestration.
- `server/routers/` defines FastAPI REST routes. Keep blocking OS calls off the event loop via `asyncio.to_thread(...)`.
- Zero personal paths, IPs, credentials, or proprietary assets may be committed.

## Frontend Compatibility (`static/j5/` and `static/shared/`)

DeskStudio targets older Android AMOLED phones (Chrome 70–90 WebView / mobile Chrome). Code inside `static/j5/` and `static/shared/` must follow these invariants:

- Use ES6-safe syntax (`var`, regular functions) — **no** optional chaining (`?.`), **no** nullish coalescing (`??`), **no** `Promise.prototype.finally`, **no** `Object.fromEntries`, **no** `globalThis`.
- Pure solid AMOLED surfaces — **no** `backdrop-filter`, **no** `shadowBlur`, **no** `ctx.roundRect`, **no** `accent-color`, **no** `color-mix()`, **no** `@layer`.
- Use sibling margins instead of flexbox `gap` and explicit `top/right/bottom/left` instead of `inset`.
- Never call `getComputedStyle()` inside `requestAnimationFrame` loops.

## Adding Visualizer Modes or Theme Skins

- **Visualizer modes:** Register a renderer in `static/j5/visualizer_modes_a.js` or `static/j5/visualizer_modes_b.js` with `DV.registerMode("<id>", fn)` and add the mode entry to `VISUALIZER_MODES` in `server/services/profile_store.py`.
- **Theme skins:** Add `body.theme-<id>` tokens in `static/j5/themes.css` (after `body.accent-amber`) and register metadata in `THEME_SKINS` in `server/services/profile_store.py`.

## Pull Requests

- Keep changes focused and modular.
- Add or update unit tests in `tests/` for new behavior.
- Never commit files inside `data/` other than `data/.gitkeep`.
