/* Music Cockpit View — 48% Player/Timeline/Mixer | 52% Live 24-Mode Visualizer (ES6-safe) */
(function (global) {
  "use strict";

  var root = null;
  var viz = null;
  var mixerOpen = false;
  var lastArtHash = "";
  var sessions = [];
  var currentMode = "equalizer_cols";
  var localPosSec = 0;
  var lastMediaSyncTs = 0;

  var QUICK_MODES = [
    "studio_vu", "tape_reel", "cassette_deck", "vinyl_deck", "orbital_art",
    "nothing_matrix", "equalizer_cols", "vfd_analyzer", "ppm_correlator",
    "horizon_mirror", "stereo_wings", "fluid_wave", "oscilloscope", "lissajous",
    "harmonograph", "ridge_plot", "waterfall", "polar_wave", "radial_bars",
    "beat_rings", "tick_arc", "horizon_3d", "starfield_warp", "radar_sweep",
  ];

  function fmtSec(sec) {
    var s = Math.max(0, Math.floor(Number(sec) || 0));
    var m = Math.floor(s / 60);
    var r = s % 60;
    return (m < 10 ? "0" : "") + m + ":" + (r < 10 ? "0" : "") + r;
  }

  function fetchJson(url, opts) {
    var fn = global.DeskFetchWithTimeout || fetch;
    return fn(url, opts, 4500).then(function (r) { return r.ok ? r.json() : null; });
  }

  function getModeList(app) {
    var list = (app && app.state && app.state.visualizer_modes) || [];
    if (list.length >= 24) return list;
    return QUICK_MODES.map(function (id) { return { id: id, label: id.replace(/_/g, " ").toUpperCase() }; });
  }

  function stepMode(delta, app) {
    var modes = getModeList(app);
    var idx = 0;
    for (var i = 0; i < modes.length; i++) {
      if (modes[i].id === currentMode) { idx = i; break; }
    }
    var next = modes[(idx + delta + modes.length) % modes.length];
    currentMode = next.id;
    if (viz) viz.setMode(currentMode);
    var lbl = root && root.querySelector("#m-viz-lbl");
    if (lbl) lbl.textContent = next.label;
    app.patchProfile({ appearance: { visualizer_style: currentMode } });
    if (global.DeskSoundFX) global.DeskSoundFX.tap();
  }

  function mount(el, app) {
    root = el;
    root.innerHTML =
      '<div class="music-layout" data-testid="music-view">' +
        '<div class="music-left">' +
          '<div class="card col">' +
            '<div class="music-hero">' +
              '<div class="album-box" id="m-art"></div>' +
              '<div class="music-meta-col">' +
                '<div class="music-title" id="m-title">چیزی در حال پخش نیست</div>' +
                '<div class="music-artist" id="m-artist">منتظر خروجی صوتی ویندوز</div>' +
                '<div class="mono music-app-id" id="m-app"></div>' +
              '</div>' +
            '</div>' +
            '<div class="timeline-row" dir="ltr">' +
              '<span class="mono num-slot tl-time" id="m-pos">00:00</span>' +
              '<input type="range" min="0" max="100" value="0" class="vol-slider" id="m-seek" aria-label="Track timeline">' +
              '<span class="mono num-slot tl-time" id="m-dur">00:00</span>' +
            '</div>' +
            '<div class="controls-row">' +
              '<button type="button" class="btn btn-icon" id="m-prev" aria-label="قبلی"></button>' +
              '<button type="button" class="btn btn-accent ctrl-big" id="m-play" aria-label="پخش یا مکث"></button>' +
              '<button type="button" class="btn btn-icon" id="m-next" aria-label="بعدی"></button>' +
            '</div>' +
          '</div>' +
          '<div class="card col">' +
            '<div class="row-between">' +
              '<span class="section-title" style="margin:0"><span class="ds-icon" id="ic-vol"></span> صدا و میکروفون</span>' +
              '<div class="vol-step-group" dir="ltr">' +
                '<button type="button" class="btn btn-sm" id="m-vol-dn">-</button>' +
                '<span class="mono num-slot" id="m-vol-pct">50%</span>' +
                '<button type="button" class="btn btn-sm" id="m-vol-up">+</button>' +
              '</div>' +
            '</div>' +
            '<div class="vol-row" dir="ltr">' +
              '<button type="button" class="btn btn-sm btn-icon" id="m-mute" aria-label="قطع صدا"></button>' +
              '<input type="range" min="0" max="100" value="50" class="vol-slider" id="m-vol">' +
              '<button type="button" class="btn btn-sm btn-icon m-mic-btn" id="m-mic" aria-label="قطع میکروفون"></button>' +
            '</div>' +
            '<div class="row-between">' +
              '<button type="button" class="btn btn-sm" id="m-mixer-btn">میکسر برنامه‌ها</button>' +
              '<button type="button" class="btn btn-sm" id="m-mixer-refresh">تازه‌سازی</button>' +
            '</div>' +
          '</div>' +
          '<div id="m-mixer-card" class="card hidden"></div>' +
        '</div>' +
        '<div class="music-right">' +
          '<div class="viz-box">' +
            '<canvas id="m-viz" class="viz-canvas"></canvas>' +
            '<div class="viz-toolbar" dir="ltr">' +
              '<button type="button" class="viz-chip" id="m-viz-prev">&lt;</button>' +
              '<span class="viz-chip active en-micro" id="m-viz-lbl">HI-FI EQ</span>' +
              '<button type="button" class="viz-chip" id="m-viz-next">&gt;</button>' +
              '<button type="button" class="viz-chip en-micro" id="m-viz-exp">EXP</button>' +
            '</div>' +
            '<div id="m-viz-status" class="viz-status en-micro"></div>' +
            '<div class="rms-bar-wrap"><i id="m-rms-bar"></i></div>' +
          '</div>' +
        '</div>' +
      '</div>';

    var canvas = root.querySelector("#m-viz");
    if (global.DeskViz && global.DeskViz.VisualizerInstance) {
      viz = new global.DeskViz.VisualizerInstance(canvas, {
        mode: currentMode,
        accent: app.getAccent ? app.getAccent() : "#F5A623",
        maxDpr: 1.5,
      });
    }

    global.DeskIcons.renderIcon(root.querySelector("#ic-vol"), "lucide:volume-2", 14);
    global.DeskIcons.renderIcon(root.querySelector("#m-prev"), "lucide:skip-back", 18);
    global.DeskIcons.renderIcon(root.querySelector("#m-next"), "lucide:skip-forward", 18);
    global.DeskIcons.renderIcon(root.querySelector("#m-play"), "lucide:play", 22);
    global.DeskIcons.renderIcon(root.querySelector("#m-mute"), "lucide:volume-2", 16);
    global.DeskIcons.renderIcon(root.querySelector("#m-mic"), "lucide:mic", 16);

    root.querySelector("#m-prev").onclick = function () { app.mediaControl("prev"); };
    root.querySelector("#m-play").onclick = function () { app.mediaControl("play_pause"); };
    root.querySelector("#m-next").onclick = function () { app.mediaControl("next"); };
    root.querySelector("#m-mute").onclick = function () { app.mediaControl("mute"); };
    root.querySelector("#m-mic").onclick = function () { app.mediaControl("mic_mute"); };
    root.querySelector("#m-vol-dn").onclick = function () { app.mediaControl("volume_down"); };
    root.querySelector("#m-vol-up").onclick = function () { app.mediaControl("volume_up"); };

    root.querySelector("#m-viz-prev").onclick = function () { stepMode(-1, app); };
    root.querySelector("#m-viz-next").onclick = function () { stepMode(1, app); };
    root.querySelector("#m-viz-exp").onclick = function () { app.go("visualizer"); };

    var seekEl = root.querySelector("#m-seek");
    seekEl.onchange = function () {
      var media = (app.state && app.state.media) || {};
      var dur = Number(media.duration_sec || 0);
      if (dur <= 0) return;
      var pos = (Number(seekEl.value) / 100) * dur;
      localPosSec = pos;
      fetchJson("/api/media/seek", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ position_sec: pos }),
      }).catch(function () {});
    };

    var volSlider = root.querySelector("#m-vol");
    volSlider.oninput = function () {
      root.querySelector("#m-vol-pct").textContent = volSlider.value + "%";
      if (global.DeskSoundFX) global.DeskSoundFX.sliderTick();
    };
    volSlider.onchange = function () {
      fetchJson("/api/media/volume", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ level: Number(volSlider.value) / 100 }),
      }).catch(function () {});
    };

    root.querySelector("#m-mixer-refresh").onclick = function () {
      mixerOpen = true;
      root.querySelector("#m-mixer-card").classList.remove("hidden");
      loadSessions();
      app.toast("میکسر به‌روزرسانی شد");
    };
    root.querySelector("#m-mixer-btn").onclick = function () {
      mixerOpen = !mixerOpen;
      root.querySelector("#m-mixer-card").classList.toggle("hidden", !mixerOpen);
      if (mixerOpen) loadSessions();
    };

    render(app);
  }

  function loadSessions() {
    fetchJson("/api/audio/sessions").then(function (d) {
      sessions = (d && d.sessions) || [];
      renderMixer();
    }, function () {});
  }

  function renderMixer() {
    var card = root && root.querySelector("#m-mixer-card");
    if (!card || !mixerOpen) return;
    if (!sessions.length) {
      card.innerHTML = '<div style="font-size:11px;color:var(--text-muted)">برنامه صوتی فعالی پیدا نشد.</div>';
      return;
    }
    card.innerHTML = "";
    sessions.slice(0, 6).forEach(function (s) {
      var row = document.createElement("div");
      row.className = "mixer-item";
      row.dir = "ltr";
      var name = document.createElement("span");
      name.className = "mixer-name";
      name.textContent = s.name;
      var slider = document.createElement("input");
      slider.type = "range";
      slider.min = "0";
      slider.max = "100";
      slider.value = String(Math.round((s.volume || 0) * 100));
      slider.className = "vol-slider";
      slider.onchange = function () {
        fetchJson("/api/audio/sessions/" + s.pid + "/volume", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ level: Number(slider.value) / 100 }),
        }).catch(function () {});
      };
      var muteBtn = document.createElement("button");
      muteBtn.type = "button";
      muteBtn.className = "btn btn-sm btn-icon" + (s.muted ? " btn-danger" : "");
      global.DeskIcons.renderIcon(muteBtn, s.muted ? "lucide:volume-x" : "lucide:volume-2", 14);
      muteBtn.onclick = function () {
        fetchJson("/api/audio/sessions/" + s.pid + "/mute", { method: "POST" }).then(function () {
          loadSessions();
        }, function () {});
      };
      row.appendChild(name);
      row.appendChild(slider);
      row.appendChild(muteBtn);
      card.appendChild(row);
    });
  }

  function onFFT(frame) {
    if (!root || !root.classList.contains("active")) return;
    if (viz) viz.pushFrame(frame);
    var rmsBar = root.querySelector("#m-rms-bar");
    if (rmsBar) {
      rmsBar.style.width = (frame && !frame.silent) ? Math.min(100, Math.round(Number(frame.rms || 0) * 320)) + "%" : "0%";
    }
    var st = root.querySelector("#m-viz-status");
    if (st && frame) {
      st.textContent = frame.silent ? "OLED SLEEP" : ("WASAPI · " + (frame.bpm > 0 ? frame.bpm + " BPM" : (Math.round(frame.db || -60) + " dB")));
    }
  }

  function tickClock(app) {
    if (!root || !app.state || !root.classList.contains("active")) return;
    var m = app.state.media || {};
    var dur = Number(m.duration_sec || 0);
    if (m.status === "playing" && dur > 0) {
      localPosSec = Math.min(dur, localPosSec + 1);
      var posEl = root.querySelector("#m-pos");
      var seekEl = root.querySelector("#m-seek");
      if (posEl) posEl.textContent = fmtSec(localPosSec);
      if (seekEl && document.activeElement !== seekEl) {
        seekEl.value = String(Math.round((localPosSec / dur) * 100));
      }
    }
  }

  function render(app) {
    if (!root || !app.state) return;
    var media = app.state.media || {};
    var ap = (app.state.profile && app.state.profile.appearance) || {};
    currentMode = global.DeskViz && global.DeskViz.resolveModeId
      ? global.DeskViz.resolveModeId(ap.visualizer_style || "equalizer_cols")
      : (ap.visualizer_style || "equalizer_cols");

    if (viz) {
      viz.setMode(currentMode);
      viz.setAccent(app.getAccent ? app.getAccent() : "#F5A623");
      if (app.state.active_display_font && app.state.active_display_font.family) {
        viz.setDisplayFont(app.state.active_display_font.family);
      }
    }

    var modes = getModeList(app);
    var lbl = currentMode.replace(/_/g, " ").toUpperCase();
    for (var i = 0; i < modes.length; i++) {
      if (modes[i].id === currentMode) { lbl = modes[i].label; break; }
    }
    var lblEl = root.querySelector("#m-viz-lbl");
    if (lblEl) lblEl.textContent = lbl;

    root.querySelector("#m-title").textContent = media.title || "چیزی در حال پخش نیست";
    root.querySelector("#m-artist").textContent = media.artist || (media.status === "playing" ? "در حال پخش" : "منتظر رسانه");
    root.querySelector("#m-app").textContent = media.app_id ? String(media.app_id).split("!")[0] : "";

    var dur = Number(media.duration_sec || 0);
    var pos = Number(media.position_sec || 0);
    if (Date.now() - lastMediaSyncTs > 800 || Math.abs(pos - localPosSec) > 3) {
      localPosSec = pos;
      lastMediaSyncTs = Date.now();
    }
    root.querySelector("#m-pos").textContent = fmtSec(localPosSec);
    root.querySelector("#m-dur").textContent = fmtSec(dur);
    var seekEl = root.querySelector("#m-seek");
    if (document.activeElement !== seekEl) {
      seekEl.value = dur > 0 ? String(Math.min(100, Math.round((localPosSec / dur) * 100))) : "0";
    }
    seekEl.disabled = !media.can_seek || dur <= 0;

    var artEl = root.querySelector("#m-art");
    if (media.has_art && media.art_hash) {
      if (media.art_hash !== lastArtHash) {
        lastArtHash = media.art_hash;
        artEl.innerHTML = '<img src="/api/media/art?h=' + encodeURIComponent(media.art_hash) + '" alt="">';
      }
      if (viz) viz.setArt("/api/media/art?h=" + encodeURIComponent(media.art_hash), media.art_hash);
    } else if (lastArtHash !== "none") {
      lastArtHash = "none";
      artEl.innerHTML = "";
      artEl.appendChild(global.DeskIcons.iconSpan("lucide:music", 26));
      if (viz) viz.setArt("", "");
    }

    global.DeskIcons.renderIcon(root.querySelector("#m-play"), media.status === "playing" ? "lucide:pause" : "lucide:play", 22);
    var muteBtn = root.querySelector("#m-mute");
    muteBtn.classList.toggle("btn-danger", !!media.muted);
    global.DeskIcons.renderIcon(muteBtn, media.muted ? "lucide:volume-x" : "lucide:volume-2", 16);

    var micBtn = root.querySelector("#m-mic");
    micBtn.classList.toggle("btn-danger", !!(media.mic_muted || media.mic_in_use));
    global.DeskIcons.renderIcon(micBtn, media.mic_muted ? "lucide:mic-off" : "lucide:mic", 16);

    var pct = Math.round((media.volume || 0) * 100);
    var slider = root.querySelector("#m-vol");
    if (document.activeElement !== slider) slider.value = String(pct);
    root.querySelector("#m-vol-pct").textContent = pct + "%";

    var stEl = root.querySelector("#m-viz-status");
    var audio = app.state.audio || {};
    if (stEl && !audio.available) stEl.textContent = "WASAPI UNAVAILABLE";
    else if (stEl && audio.silent) stEl.textContent = "OLED SLEEP";
  }

  function onActivate(app) {
    if (viz) {
      viz.resize();
      viz.start();
    }
    render(app);
  }

  function onDeactivate() {
    if (viz) viz.stop();
  }

  function setDemo(ms) {
    if (viz) viz.setDemo(ms || 5000);
  }

  global.J5Views = global.J5Views || {};
  global.J5Views.music = {
    mount: mount,
    render: render,
    onFFT: onFFT,
    tickClock: tickClock,
    onActivate: onActivate,
    onDeactivate: onDeactivate,
    setDemo: setDemo,
  };
})(window);
