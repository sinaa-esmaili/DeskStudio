/* Full-Screen 24-Mode OLED Visualizer View (ES6-safe, double-tap pure canvas, 5s HUD fade) */
(function (global) {
  "use strict";

  var root = null;
  var viz = null;
  var hudTop = null;
  var hudBot = null;
  var drawerEl = null;
  var drawerGrid = null;
  var modeLabelEl = null;
  var bpmEl = null;
  var artToggleBtn = null;
  var titleEl = null;
  var artistEl = null;
  var artThumbEl = null;
  var playBtn = null;
  var progBarEl = null;

  var currentMode = "equalizer_cols";
  var lastArtHash = "";
  var hudTimer = null;
  var pureCanvas = false;
  var drawerOpen = false;
  var lastTapTs = 0;

  var FALLBACK_MODES = [
    { id: "studio_vu", label: "STUDIO VU", category: "analog" },
    { id: "tape_reel", label: "TAPE REEL", category: "analog" },
    { id: "cassette_deck", label: "CASSETTE", category: "analog" },
    { id: "vinyl_deck", label: "VINYL DECK", category: "cover" },
    { id: "orbital_art", label: "ORBITAL ART", category: "cover" },
    { id: "nothing_matrix", label: "NOTHING MATRIX", category: "matrix" },
    { id: "equalizer_cols", label: "HI-FI EQ", category: "spectrum" },
    { id: "vfd_analyzer", label: "VFD RACK", category: "spectrum" },
    { id: "ppm_correlator", label: "PPM & PHASE", category: "analog" },
    { id: "horizon_mirror", label: "HORIZON MIRROR", category: "spectrum" },
    { id: "stereo_wings", label: "STEREO WINGS", category: "spectrum" },
    { id: "fluid_wave", label: "FLUID WAVE", category: "scope" },
    { id: "oscilloscope", label: "OSCILLOSCOPE", category: "scope" },
    { id: "lissajous", label: "PHASE SCOPE", category: "scope" },
    { id: "harmonograph", label: "HARMONOGRAPH", category: "artistic" },
    { id: "ridge_plot", label: "RIDGE PLOT", category: "artistic" },
    { id: "waterfall", label: "SPECTROGRAM", category: "spectrum" },
    { id: "polar_wave", label: "POLAR WAVE", category: "scope" },
    { id: "radial_bars", label: "RADIAL COMPASS", category: "artistic" },
    { id: "beat_rings", label: "BEAT PULSE", category: "artistic" },
    { id: "tick_arc", label: "CHRONO ARC", category: "analog" },
    { id: "horizon_3d", label: "3D HORIZON", category: "spatial" },
    { id: "starfield_warp", label: "STARFIELD WARP", category: "spatial" },
    { id: "radar_sweep", label: "RADAR SWEEP", category: "spatial" },
  ];

  function getModes(app) {
    var list = (app && app.state && app.state.visualizer_modes) || [];
    return list.length >= 24 ? list : FALLBACK_MODES;
  }

  function showHud() {
    if (!hudTop || !hudBot) return;
    if (pureCanvas) return;
    hudTop.classList.remove("hud-faded");
    hudBot.classList.remove("hud-faded");
    if (hudTimer) clearTimeout(hudTimer);
    if (!drawerOpen) {
      hudTimer = setTimeout(function () {
        if (!drawerOpen && hudTop && hudBot) {
          hudTop.classList.add("hud-faded");
          hudBot.classList.add("hud-faded");
        }
      }, 5000);
    }
  }

  function togglePureCanvas() {
    pureCanvas = !pureCanvas;
    if (pureCanvas) {
      drawerOpen = false;
      if (drawerEl) drawerEl.classList.add("hidden");
      if (hudTimer) clearTimeout(hudTimer);
      hudTop.classList.add("hud-faded");
      hudBot.classList.add("hud-faded");
    } else {
      showHud();
    }
  }

  function stepMode(delta, app) {
    var modes = getModes(app);
    var idx = 0;
    for (var i = 0; i < modes.length; i++) {
      if (modes[i].id === currentMode) { idx = i; break; }
    }
    var nextIdx = (idx + delta + modes.length) % modes.length;
    currentMode = modes[nextIdx].id;
    if (viz) viz.setMode(currentMode);
    if (modeLabelEl) modeLabelEl.textContent = modes[nextIdx].label;
    app.patchProfile({ appearance: { visualizer_style: currentMode } });
    if (global.DeskSoundFX) global.DeskSoundFX.tap();
    buildDrawer(app);
    showHud();
  }

  function buildDrawer(app) {
    if (!drawerGrid) return;
    var modes = getModes(app);
    drawerGrid.innerHTML = "";
    modes.forEach(function (m) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "viz-mode-btn en-micro" + (m.id === currentMode ? " active" : "");
      b.textContent = m.label;
      b.onclick = function () {
        currentMode = m.id;
        if (viz) viz.setMode(currentMode);
        if (modeLabelEl) modeLabelEl.textContent = m.label;
        app.patchProfile({ appearance: { visualizer_style: currentMode } });
        drawerOpen = false;
        drawerEl.classList.add("hidden");
        if (global.DeskSoundFX) global.DeskSoundFX.tap();
        showHud();
      };
      drawerGrid.appendChild(b);
    });
  }

  function mount(el, app) {
    root = el;
    root.classList.add("no-pad");
    root.innerHTML =
      '<div class="viz-fs-root" id="viz-fs-root" data-testid="viz-view">' +
        '<canvas id="viz-fs-canvas" class="viz-fs-canvas" dir="ltr"></canvas>' +
        '<div id="viz-hud-top" class="viz-hud-top">' +
          '<div class="viz-hud-group" dir="ltr">' +
            '<button type="button" class="pill viz-step-btn" id="viz-prev" aria-label="Previous mode">&lt;</button>' +
            '<button type="button" class="pill en-micro viz-mode-pill" id="viz-drawer-open">HI-FI EQ</button>' +
            '<button type="button" class="pill viz-step-btn" id="viz-next" aria-label="Next mode">&gt;</button>' +
          '</div>' +
          '<div class="viz-hud-group" dir="ltr">' +
            '<span class="pill mono num-slot en-micro" id="viz-bpm">-- BPM · -- dB</span>' +
            '<button type="button" class="pill en-micro" id="viz-art-color">ART</button>' +
          '</div>' +
        '</div>' +
        '<div id="viz-drawer" class="viz-drawer hidden" data-no-swipe="1">' +
          '<div class="row-between" style="margin-bottom:6px">' +
            '<span class="en-micro" style="font-size:11px;color:var(--text-secondary)">24 OLED VISUALIZERS</span>' +
            '<button type="button" class="btn btn-sm" id="viz-drawer-close">بستن</button>' +
          '</div>' +
          '<div id="viz-drawer-grid" class="viz-drawer-grid"></div>' +
        '</div>' +
        '<div id="viz-hud-bot" class="viz-hud-bot">' +
          '<div class="viz-music-bar">' +
            '<div class="viz-art-thumb" id="viz-art-thumb"></div>' +
            '<div class="viz-music-meta">' +
              '<div class="amb-track" id="viz-m-title">چیزی در حال پخش نیست</div>' +
              '<div class="amb-artist" id="viz-m-artist">WASAPI Live</div>' +
            '</div>' +
            '<div class="viz-ctrl-group" dir="ltr">' +
              '<button type="button" class="btn btn-sm btn-icon" id="viz-m-prev" aria-label="قبلی"></button>' +
              '<button type="button" class="btn btn-accent btn-sm btn-icon" id="viz-m-play" aria-label="پخش یا مکث"></button>' +
              '<button type="button" class="btn btn-sm btn-icon" id="viz-m-next" aria-label="بعدی"></button>' +
            '</div>' +
            '<div class="viz-prog-line"><i id="viz-prog-i"></i></div>' +
          '</div>' +
        '</div>' +
      '</div>';

    var fsRoot = root.querySelector("#viz-fs-root");
    var canvas = root.querySelector("#viz-fs-canvas");
    hudTop = root.querySelector("#viz-hud-top");
    hudBot = root.querySelector("#viz-hud-bot");
    drawerEl = root.querySelector("#viz-drawer");
    drawerGrid = root.querySelector("#viz-drawer-grid");
    modeLabelEl = root.querySelector("#viz-drawer-open");
    bpmEl = root.querySelector("#viz-bpm");
    artToggleBtn = root.querySelector("#viz-art-color");
    titleEl = root.querySelector("#viz-m-title");
    artistEl = root.querySelector("#viz-m-artist");
    artThumbEl = root.querySelector("#viz-art-thumb");
    playBtn = root.querySelector("#viz-m-play");
    progBarEl = root.querySelector("#viz-prog-i");

    global.DeskIcons.renderIcon(root.querySelector("#viz-m-prev"), "lucide:skip-back", 15);
    global.DeskIcons.renderIcon(playBtn, "lucide:play", 16);
    global.DeskIcons.renderIcon(root.querySelector("#viz-m-next"), "lucide:skip-forward", 15);

    if (global.DeskViz && global.DeskViz.VisualizerInstance) {
      viz = new global.DeskViz.VisualizerInstance(canvas, {
        mode: currentMode,
        accent: app.getAccent ? app.getAccent() : "#F5A623",
        maxDpr: 1.5,
      });
    }

    root.querySelector("#viz-prev").onclick = function () { stepMode(-1, app); };
    root.querySelector("#viz-next").onclick = function () { stepMode(1, app); };
    modeLabelEl.onclick = function () {
      drawerOpen = !drawerOpen;
      drawerEl.classList.toggle("hidden", !drawerOpen);
      if (drawerOpen) {
        if (hudTimer) clearTimeout(hudTimer);
        buildDrawer(app);
      } else {
        showHud();
      }
    };
    root.querySelector("#viz-drawer-close").onclick = function () {
      drawerOpen = false;
      drawerEl.classList.add("hidden");
      showHud();
    };
    artToggleBtn.onclick = function () {
      var ap = (app.state && app.state.profile && app.state.profile.appearance) || {};
      app.patchProfile({ appearance: { dynamic_art_accent: !ap.dynamic_art_accent } });
      showHud();
    };
    root.querySelector("#viz-m-prev").onclick = function () { app.mediaControl("prev"); showHud(); };
    playBtn.onclick = function () { app.mediaControl("play_pause"); showHud(); };
    root.querySelector("#viz-m-next").onclick = function () { app.mediaControl("next"); showHud(); };

    // Double-tap empty canvas -> pure canvas mode; single tap wakes HUD
    fsRoot.addEventListener("pointerdown", function (ev) {
      if (ev.target && ev.target.closest && ev.target.closest("button, a, input, .viz-drawer, .viz-music-bar, .pill")) {
        return;
      }
      var now = Date.now();
      if (now - lastTapTs < 320) {
        lastTapTs = 0;
        togglePureCanvas();
      } else {
        lastTapTs = now;
        if (!pureCanvas) showHud();
      }
    });

    render(app);
  }

  function render(app) {
    if (!root || !app.state) return;
    var ap = (app.state.profile && app.state.profile.appearance) || {};
    var resolved = global.DeskViz && global.DeskViz.resolveModeId
      ? global.DeskViz.resolveModeId(ap.visualizer_style || "equalizer_cols")
      : (ap.visualizer_style || "equalizer_cols");
    currentMode = resolved;

    if (viz) {
      viz.setMode(currentMode);
      viz.setAccent(app.getAccent ? app.getAccent() : "#F5A623");
      if (app.state.active_display_font && app.state.active_display_font.family) {
        viz.setDisplayFont(app.state.active_display_font.family);
      }
    }

    var modes = getModes(app);
    var lbl = currentMode.replace(/_/g, " ").toUpperCase();
    for (var i = 0; i < modes.length; i++) {
      if (modes[i].id === currentMode) { lbl = modes[i].label; break; }
    }
    if (modeLabelEl) modeLabelEl.textContent = lbl;
    if (artToggleBtn) {
      artToggleBtn.classList.toggle("active-pill", !!ap.dynamic_art_accent);
      artToggleBtn.textContent = ap.dynamic_art_accent ? "ART ON" : "ART OFF";
    }

    var m = app.state.media || {};
    if (titleEl) titleEl.textContent = m.title || "چیزی در حال پخش نیست";
    if (artistEl) artistEl.textContent = m.artist || (m.status === "playing" ? "در حال پخش" : "WASAPI Live");
    if (playBtn) global.DeskIcons.renderIcon(playBtn, m.status === "playing" ? "lucide:pause" : "lucide:play", 16);

    if (artThumbEl) {
      if (m.has_art && m.art_hash) {
        if (m.art_hash !== lastArtHash) {
          lastArtHash = m.art_hash;
          artThumbEl.innerHTML = '<img src="/api/media/art?h=' + encodeURIComponent(m.art_hash) + '" alt="">';
        }
        if (viz) viz.setArt("/api/media/art?h=" + encodeURIComponent(m.art_hash), m.art_hash);
      } else if (lastArtHash !== "none") {
        lastArtHash = "none";
        artThumbEl.innerHTML = "";
        artThumbEl.appendChild(global.DeskIcons.iconSpan("lucide:music", 16));
        if (viz) viz.setArt("", "");
      }
    }

    var dur = Number(m.duration_sec || 0);
    var pos = Number(m.position_sec || 0);
    if (progBarEl) {
      progBarEl.style.width = dur > 0 ? Math.min(100, Math.round((pos / dur) * 100)) + "%" : "0%";
    }
  }

  function onFFT(frame) {
    if (!viz) return;
    viz.pushFrame(frame);
    if (bpmEl && frame) {
      var bpmTxt = frame.bpm && frame.bpm > 0 ? (frame.bpm + " BPM") : "-- BPM";
      var dbTxt = frame.silent ? "IDLE" : (Math.round(Number(frame.db || -60)) + " dB");
      bpmEl.textContent = bpmTxt + " · " + dbTxt;
    }
  }

  function setDemo(ms) {
    if (viz) viz.setDemo(ms || 5000);
  }

  function getFpsEstimate() {
    return viz ? Math.round(viz.fpsEstimate || 60) : 0;
  }

  function onActivate(app) {
    pureCanvas = false;
    if (viz) {
      viz.resize();
      viz.start();
    }
    showHud();
    render(app);
  }

  function onDeactivate() {
    if (hudTimer) {
      clearTimeout(hudTimer);
      hudTimer = null;
    }
    if (viz) viz.stop();
  }

  global.J5Views = global.J5Views || {};
  global.J5Views.visualizer = {
    mount: mount,
    render: render,
    onFFT: onFFT,
    onActivate: onActivate,
    onDeactivate: onDeactivate,
    setDemo: setDemo,
    getFpsEstimate: getFpsEstimate,
  };
})(window);
