/* Main Controller for Galaxy J5 Desk Studio v2 (Wave 2, ES6-safe, Chrome 70+) */
(function (global) {
  "use strict";

  var BUILTIN_VIEWS = {
    ambient: true,
    visualizer: true,
    music: true,
    deck: true,
    monitor: true,
    tools: true,
    night: true,
    settings: true,
  };

  var DEFAULT_TABS = [
    { id: "ambient", label: "LIVE", label_fa: "زنده", icon: "lucide:image", visible: true, builtin: true },
    { id: "visualizer", label: "VIZ", label_fa: "ویژو", icon: "lucide:audio-waveform", visible: true, builtin: true },
    { id: "music", label: "MUSIC", label_fa: "موزیک", icon: "lucide:music", visible: true, builtin: true },
    { id: "deck", label: "DECK", label_fa: "دک", icon: "lucide:layout-grid", visible: true, builtin: true },
    { id: "monitor", label: "SYS", label_fa: "سیستم", icon: "lucide:activity", visible: true, builtin: true },
    { id: "tools", label: "TOOLS", label_fa: "ابزار", icon: "lucide:timer", visible: true, builtin: true },
    { id: "settings", label: "SETUP", label_fa: "تنظیم", icon: "lucide:settings", visible: true, builtin: true },
  ];

  var currentView = "ambient";
  var tabPinned = false;
  var lastAlertSeq = 0;
  var lastPomoFinishedSeq = 0;
  var pixelShiftTimer = null;
  var shiftIdx = 0;
  var SHIFT_STEPS = [[0, 0], [2, 1], [-2, 2], [3, -1], [-3, -2], [1, -3]];
  var toastTimer = null;
  var bannerTimer = null;
  var autoSwitchTimer = null;
  var idleTimer = null;
  var autoDimmed = false;

  // Separate dual font loaders
  var loadedUiFont = "";
  var loadedDisplayFont = "";

  // Cached theme accent values (zero getComputedStyle inside rAF)
  var cachedAccent = "#F5A623";
  var cachedAccentRgb = [245, 166, 35];

  // Nav rail state
  var lastNavSig = "";
  var lastActiveExe = "";
  var nightAutoEntered = false;
  var nightManualOverride = false;
  var pcIdleEnteredNight = false;

  // Wake Lock state
  var wakeLockSentinel = null;
  var wakeLockMode = "Idle";
  var nosleepActive = false;

  // Edge scrubber state
  var edgeLayer = "vol"; // vol | brt
  var edgeOsdTimer = null;
  var edgeLastPostTs = 0;

  // Miniplayer elements
  var miniStrip = null;
  var miniProg = null;
  var miniTitle = null;
  var miniPlayBtn = null;
  var miniBars = [];

  function hexToRgb(hex) {
    var clean = String(hex || "#F5A623").replace("#", "");
    if (clean.length !== 6) return [245, 166, 35];
    return [
      parseInt(clean.slice(0, 2), 16) || 0,
      parseInt(clean.slice(2, 4), 16) || 0,
      parseInt(clean.slice(4, 6), 16) || 0,
    ];
  }

  function fetchJson(url, opts) {
    var fn = global.DeskFetchWithTimeout || fetch;
    return fn(url, opts, 4500);
  }

  function getAllTabs() {
    var tabs = (app.state && app.state.profile && app.state.profile.workspace && app.state.profile.workspace.tabs) || [];
    return tabs.length ? tabs : DEFAULT_TABS;
  }

  function findTab(tabId) {
    var tabs = getAllTabs();
    for (var i = 0; i < tabs.length; i++) {
      if (tabs[i].id === tabId) return tabs[i];
    }
    return null;
  }

  function getVisibleTabs() {
    var tabs = getAllTabs();
    var vis = tabs.filter(function (t) { return !!t.visible; });
    return vis.length ? vis : DEFAULT_TABS;
  }

  function ensureViewSection(viewId) {
    var stage = document.getElementById("view-stage");
    var sec = document.getElementById("view-" + viewId);
    if (!sec && stage) {
      sec = document.createElement("section");
      sec.id = "view-" + viewId;
      sec.className = "view";
      sec.dataset.view = viewId;
      var mini = document.getElementById("miniplayer-strip");
      if (mini) stage.insertBefore(sec, mini);
      else stage.appendChild(sec);
    }
    return sec;
  }

  function viewNeedsFFT(viewId) {
    if (viewId === "visualizer" || viewId === "music") return true;
    var tab = findTab(viewId);
    if (tab && !BUILTIN_VIEWS[viewId] && global.J5Composed && global.J5Composed.tabUsesViz(tab)) {
      return true;
    }
    var media = (app.state && app.state.media) || {};
    if (media.status === "playing" && miniStrip && !miniStrip.classList.contains("hidden")) {
      return true;
    }
    return false;
  }

  var app = {
    state: null,
    ws: null,

    getAccent: function () { return cachedAccent; },
    getAccentRgb: function () { return cachedAccentRgb; },
    getWakeLockMode: function () { return wakeLockMode; },
    isPinned: function () { return tabPinned; },

    go: function (viewName, opts) {
      var target = viewName || "ambient";
      var isBuiltin = !!BUILTIN_VIEWS[target];
      var tabCfg = findTab(target);
      if (!isBuiltin && !tabCfg) target = "ambient";

      if (target !== currentView) {
        // Strictly deactivate outgoing view (releases <video> & stops rAF)
        if (BUILTIN_VIEWS[currentView]) {
          var prevMod = global.J5Views[currentView];
          if (prevMod && prevMod.onDeactivate) prevMod.onDeactivate(app);
        } else if (global.J5Composed) {
          global.J5Composed.onDeactivateTab(currentView);
        }
      }

      if (currentView === "night" && target !== "night" && !(opts && opts.auto)) {
        nightManualOverride = true;
      }

      currentView = target;
      document.body.classList.toggle("mode-night", target === "night");

      var sec = ensureViewSection(target);
      var allViews = document.querySelectorAll(".view");
      for (var i = 0; i < allViews.length; i++) {
        allViews[i].classList.toggle("active", allViews[i].dataset.view === target);
      }
      var navBtns = document.querySelectorAll(".nav-btn");
      for (var j = 0; j < navBtns.length; j++) {
        navBtns[j].classList.toggle("active", navBtns[j].dataset.go === target);
      }

      if (BUILTIN_VIEWS[target]) {
        var mod = global.J5Views[target];
        if (mod) {
          if (mod.onActivate) mod.onActivate(app);
          if (mod.render) mod.render(app);
        }
      } else if (tabCfg && sec && global.J5Composed) {
        global.J5Composed.onActivateTab(tabCfg, sec, app);
        global.J5Composed.renderTab(tabCfg, sec, app);
      }

      updateMiniplayer();
      updateWakeLock();
      if (app.ws && app.ws.setAudioFFT) {
        app.ws.setAudioFFT(viewNeedsFFT(target));
      }

      // Sync active view back to /studio parent iframe if embedded
      if (global.parent && global.parent !== global) {
        try {
          global.parent.postMessage({ type: "desk_studio_view", view: target }, location.origin);
        } catch (e) {}
      }
    },

    toast: function (msg) {
      var el = document.getElementById("toast");
      if (!el) return;
      el.textContent = msg;
      el.classList.remove("hidden");
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(function () { el.classList.add("hidden"); }, 2100);
    },

    patchProfile: function (partial) {
      return fetchJson("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(partial),
      })
        .then(function (r) { return r.ok ? r.json() : null; })
        .catch(function () {
          app.toast("خطا در ذخیره تنظیمات");
          return null;
        });
    },

    mediaControl: function (action) {
      if (global.DeskSoundFX) global.DeskSoundFX.tap();
      return fetchJson("/api/media/control", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: action }),
      })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (d) {
          if (d && d.media && app.state) {
            app.state.media = d.media;
            renderActive();
            updateMiniplayer();
          }
          return d;
        }, function () {
          app.toast("خطا در کنترل رسانه");
          return null;
        });
    },

    runMacro: function (action, target, label) {
      return fetchJson("/api/macro", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: action, target: target }),
      })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (d && d.ok) {
            app.toast(label ? (label + " اجرا شد") : "اجرا شد");
          } else {
            if (global.DeskSoundFX) global.DeskSoundFX.error();
            app.toast((d && d.error) || "خطا");
          }
          return d;
        }, function () {
          if (global.DeskSoundFX) global.DeskSoundFX.error();
          app.toast("خطای شبکه");
          return { ok: false };
        });
    },

    testAlert: function () {
      playAlert("done", "تست هشدار انجام شد");
    },

    toggleFullscreen: function () {
      var el = document.documentElement;
      var fs = document.fullscreenElement || document.webkitFullscreenElement;
      if (fs) {
        (document.exitFullscreen || document.webkitExitFullscreen || function () {}).call(document);
      } else {
        (el.requestFullscreen || el.webkitRequestFullscreen || function () {}).call(el);
      }
    },
  };

  function showAutoSwitchOsd(text) {
    var el = document.getElementById("autoswitch-osd");
    if (!el) return;
    el.textContent = text;
    el.classList.remove("hidden");
    if (autoSwitchTimer) clearTimeout(autoSwitchTimer);
    autoSwitchTimer = setTimeout(function () { el.classList.add("hidden"); }, 1800);
  }

  function renderNavRail() {
    var rail = document.getElementById("nav-rail");
    var host = document.getElementById("nav-items");
    if (!rail || !host) return;
    var tabs = getVisibleTabs();
    var sig = tabs.map(function (t) { return t.id + ":" + (t.label || "") + ":" + (t.icon || ""); }).join("|");
    rail.classList.toggle("scrollable", tabs.length > 7);

    if (sig !== lastNavSig) {
      lastNavSig = sig;
      host.innerHTML = "";
      tabs.forEach(function (t) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "nav-btn" + (t.id === currentView ? " active" : "");
        btn.dataset.go = t.id;
        btn.dataset.testid = "nav-tab-" + t.id;
        btn.setAttribute("aria-label", t.label_fa || t.label || t.id);
        var ic = global.DeskIcons.iconSpan(t.icon || "lucide:layout-grid", 17);
        var lbl = document.createElement("span");
        lbl.className = "nav-lbl en-micro";
        lbl.textContent = t.label || t.id.toUpperCase();
        btn.appendChild(ic);
        btn.appendChild(lbl);
        btn.onclick = function () {
          if (global.DeskSoundFX) global.DeskSoundFX.tap();
          app.go(t.id);
        };
        host.appendChild(btn);
      });
    } else {
      var btns = host.querySelectorAll(".nav-btn");
      for (var i = 0; i < btns.length; i++) {
        btns[i].classList.toggle("active", btns[i].dataset.go === currentView);
      }
    }
  }

  function bindPinButton() {
    var pinBtn = document.getElementById("nav-pin-btn");
    var pinIc = document.getElementById("nav-pin-ic");
    if (!pinBtn) return;
    global.DeskIcons.renderIcon(pinIc, "lucide:pin", 15);
    var holdTimer = null;
    var held = false;

    function clearHold() {
      if (holdTimer) {
        clearTimeout(holdTimer);
        holdTimer = null;
      }
    }

    pinBtn.addEventListener("pointerdown", function () {
      held = false;
      clearHold();
      holdTimer = setTimeout(function () {
        held = true;
        holdTimer = null;
        if (global.DeskSoundFX) global.DeskSoundFX.toggle(true);
        app.go("night");
      }, 550);
    });
    pinBtn.addEventListener("pointerup", function () {
      if (holdTimer) {
        clearHold();
      }
      if (!held) {
        tabPinned = !tabPinned;
        pinBtn.classList.toggle("pinned", tabPinned);
        if (global.DeskSoundFX) global.DeskSoundFX.toggle(tabPinned);
        app.toast(tabPinned ? "تب فعلی قفل شد (PIN ON)" : "قفل تب آزاد شد");
      }
    });
    pinBtn.addEventListener("pointercancel", clearHold);
    pinBtn.addEventListener("pointerleave", clearHold);
    pinBtn.addEventListener("lostpointercapture", clearHold);
    pinBtn.addEventListener("contextmenu", function (e) { e.preventDefault(); });
    window.addEventListener("blur", clearHold);
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) clearHold();
    });
  }

  function updateWakeLock() {
    var wpHasVideo = (currentView === "ambient" && global.J5Views.ambient && global.J5Views.ambient.hasActiveVideo && global.J5Views.ambient.hasActiveVideo());
    var nsVid = document.getElementById("nosleep-video");

    if (document.hidden) {
      if (nsVid && !nsVid.paused) {
        try { nsVid.pause(); } catch (e) {}
      }
      nosleepActive = false;
      return;
    }

    if (global.navigator && global.navigator.wakeLock && global.navigator.wakeLock.request) {
      if (!wakeLockSentinel) {
        global.navigator.wakeLock.request("screen").then(function (sent) {
          wakeLockSentinel = sent;
          wakeLockMode = "WakeLock API";
          sent.addEventListener("release", function () {
            wakeLockSentinel = null;
            if (!nosleepActive) wakeLockMode = "Idle";
          });
        }, function () {
          startNoSleepVideo(nsVid, wpHasVideo);
        });
      } else {
        wakeLockMode = "WakeLock API";
      }
      return;
    }

    startNoSleepVideo(nsVid, wpHasVideo);
  }

  function startNoSleepVideo(nsVid, wpHasVideo) {
    if (!nsVid) return;
    if (wpHasVideo) {
      if (!nsVid.paused) {
        try { nsVid.pause(); } catch (e) {}
      }
      nosleepActive = false;
      wakeLockMode = "Wallpaper Video";
      return;
    }
    if (!nsVid.getAttribute("src")) {
      nsVid.src = "/assets/nosleep.mp4";
    }
    var p = nsVid.play();
    if (p && p.then) {
      p.then(function () {
        nosleepActive = true;
        wakeLockMode = "NoSleep Video";
      }, function () {
        nosleepActive = false;
        wakeLockMode = "Gesture Needed";
      });
    }
  }

  function resetIdleTimer() {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    var ap = (app.state && app.state.profile && app.state.profile.appearance) || {};
    if (autoDimmed) {
      autoDimmed = false;
      var dim = document.getElementById("dim-overlay");
      if (dim) dim.style.opacity = String(Math.max(0, Math.min(0.8, Number(ap.dim_level || 0) / 100)));
    }
    var sec = Number(ap.auto_dim_seconds || 0);
    if (sec > 0) {
      idleTimer = setTimeout(function () {
        autoDimmed = true;
        var dim = document.getElementById("dim-overlay");
        var target = Math.max(Number(ap.dim_level || 0), 72);
        if (dim) dim.style.opacity = String(target / 100);
      }, sec * 1000);
    }
  }

  function loadFontFace(id, info, styleElId, cssVar, isDisplay) {
    if (!info || !info.family) return;
    if (isDisplay) {
      if (loadedDisplayFont === info.family) return;
      loadedDisplayFont = info.family;
    } else {
      if (loadedUiFont === info.family) return;
      loadedUiFont = info.family;
    }
    if (info.id !== "vazir" && info.faces && info.faces.length) {
      var styleEl = document.getElementById(styleElId);
      if (!styleEl) {
        styleEl = document.createElement("style");
        styleEl.id = styleElId;
        document.head.appendChild(styleEl);
      }
      styleEl.textContent = info.faces
        .map(function (f) {
          return '@font-face{font-family:"' + info.family + '";src:url("' + f.url + '");font-weight:' + (f.weight || 400) + ";font-display:swap;}";
        })
        .join("\n");
    }
    if (isDisplay) {
      document.documentElement.style.setProperty(cssVar, '"' + info.family + '", "BarlowCondensed", sans-serif');
    } else {
      document.documentElement.style.setProperty(cssVar, '"' + info.family + '", "Vazir", sans-serif');
    }
  }

  function applyAppearance() {
    if (!app.state || !app.state.profile) return;
    var ap = app.state.profile.appearance || {};
    var media = app.state.media || {};

    // Sound FX toggle
    if (global.DeskSoundFX) {
      global.DeskSoundFX.setEnabled(ap.tactile_sound !== false);
    }

    // Apply Wave 2 theme skin + legacy accent class
    var theme = ap.theme || "braun_amber";
    var accent = ap.accent || "amber";
    document.body.className = "theme-" + theme + " accent-" + accent + (currentView === "night" ? " mode-night" : "");

    // Resolve effective accent color (Dynamic Art > Custom Hex > Legacy Accent on braun_amber > Skin Accent)
    var skins = app.state.theme_skins || {};
    var skinObj = skins[theme] || skins.braun_amber || { accent: "#F5A623", accent_rgb: "245,166,35" };
    var effHex = skinObj.accent || "#F5A623";
    var hasInlineOverride = false;
    var legacyPresets = app.state.accent_presets || {};
    if (theme === "braun_amber" && accent !== "amber" && legacyPresets[accent] && legacyPresets[accent].hex) {
      effHex = legacyPresets[accent].hex;
    }
    if (ap.custom_accent_hex && /^#[0-9A-Fa-f]{6}$/.test(ap.custom_accent_hex)) {
      effHex = ap.custom_accent_hex;
      hasInlineOverride = true;
    }
    if (ap.dynamic_art_accent && media.status === "playing" && media.art_accent && /^#[0-9A-Fa-f]{6}$/.test(media.art_accent)) {
      effHex = media.art_accent;
      hasInlineOverride = true;
    }

    cachedAccent = effHex;
    cachedAccentRgb = hexToRgb(effHex);
    var rootStyle = document.documentElement.style;
    rootStyle.removeProperty("--accent");
    rootStyle.removeProperty("--accent-rgb");
    rootStyle.removeProperty("--accent-dim");
    var bodyStyle = document.body.style;
    if (hasInlineOverride) {
      bodyStyle.setProperty("--accent", effHex);
      bodyStyle.setProperty("--accent-rgb", cachedAccentRgb.join(","));
      bodyStyle.setProperty("--accent-dim", "rgba(" + cachedAccentRgb.join(",") + ",0.16)");
    } else {
      bodyStyle.removeProperty("--accent");
      bodyStyle.removeProperty("--accent-rgb");
      bodyStyle.removeProperty("--accent-dim");
    }

    // Burn-in vignette
    var vig = document.getElementById("burnin-vignette");
    if (vig) {
      vig.className = "burnin-vignette orient-" + (ap.burnin_orientation || "landscape-home-right");
    }

    // Dimmer overlay
    var dim = document.getElementById("dim-overlay");
    if (dim && !autoDimmed) {
      dim.style.opacity = String(Math.max(0, Math.min(0.8, Number(ap.dim_level || 0) / 100)));
    }
    resetIdleTimer();

    // Independent dual typography loaders
    loadFontFace(ap.font_id, app.state.active_font, "dynamic-ui-font-css", "--font-ui", false);
    loadFontFace(ap.display_font_id, app.state.active_display_font, "dynamic-display-font-css", "--font-display-en", true);

    // Pixel shift loop
    if (pixelShiftTimer) {
      clearInterval(pixelShiftTimer);
      pixelShiftTimer = null;
    }
    var shell = document.getElementById("app-shell");
    if (ap.pixel_shift) {
      var ms = Math.max(30, Number(ap.pixel_shift_seconds || 75)) * 1000;
      pixelShiftTimer = setInterval(function () {
        shiftIdx = (shiftIdx + 1) % SHIFT_STEPS.length;
        var pt = SHIFT_STEPS[shiftIdx];
        shell.style.transform = "translate3d(" + pt[0] + "px," + pt[1] + "px,0)";
      }, ms);
    } else {
      shell.style.transform = "translate3d(0,0,0)";
    }

    renderNavRail();
  }

  function showAlertBanner(kind, message) {
    var banner = document.getElementById("alert-banner");
    if (!banner) return;
    var dot = document.getElementById("alert-banner-dot");
    var msgEl = document.getElementById("alert-banner-msg");
    var enterBtn = document.getElementById("alert-banner-enter");
    banner.className = "alert-banner kind-" + (kind || "done");
    dot.className = "state-dot " + (kind === "error" ? "danger" : (kind === "waiting" ? "warn" : "ok"));
    msgEl.textContent = message || (kind === "error" ? "خطا در Antigravity" : (kind === "waiting" ? "منتظر تأیید شما" : "کار انجام شد"));
    enterBtn.classList.toggle("hidden", kind !== "waiting");
    var wsPill = document.getElementById("ws-pill");
    banner.style.top = (wsPill && !wsPill.classList.contains("hidden")) ? "36px" : "8px";
    if (bannerTimer) clearTimeout(bannerTimer);
    bannerTimer = setTimeout(function () { banner.classList.add("hidden"); }, 6000);
  }

  function playAlert(kind, message) {
    var ap = (app.state && app.state.profile && app.state.profile.appearance) || {};
    if (ap.alert_visual !== false) {
      var flash = document.getElementById("alert-flash");
      flash.className = "alert-flash active kind-" + kind;
      setTimeout(function () { flash.className = "alert-flash"; }, 900);
      showAlertBanner(kind, message);
    }
    if (ap.alert_sound !== false && global.DeskSoundFX) {
      global.DeskSoundFX.chime(kind === "pomodoro" ? "pomodoro" : "ag_alert");
    }
  }

  function renderActive() {
    if (BUILTIN_VIEWS[currentView]) {
      var mod = global.J5Views[currentView];
      if (mod && mod.render) mod.render(app);
    } else {
      var tab = findTab(currentView);
      var sec = document.getElementById("view-" + currentView);
      if (tab && sec && global.J5Composed) {
        global.J5Composed.renderTab(tab, sec, app);
      }
    }
  }

  function updateMiniplayer() {
    if (!miniStrip || !app.state) return;
    var m = app.state.media || {};
    var playing = m.status === "playing" && !!m.title;
    var tab = findTab(currentView);
    var hasMusicSlot = !!(tab && Array.isArray(tab.slots) && tab.slots.indexOf("music_player") >= 0);
    var hideOnView = (currentView === "ambient" || currentView === "visualizer" || currentView === "music" || currentView === "night" || currentView === "settings" || hasMusicSlot);
    var show = playing && !hideOnView;
    miniStrip.classList.toggle("hidden", !show);
    document.body.classList.toggle("has-miniplayer", show);
    if (!show) return;
    miniTitle.textContent = m.title || "Now Playing";
    var dur = Number(m.duration_sec || 0);
    var pos = Number(m.position_sec || 0);
    miniProg.style.width = dur > 0 ? Math.min(100, Math.round((pos / dur) * 100)) + "%" : "0%";
    global.DeskIcons.renderIcon(miniPlayBtn, m.status === "playing" ? "lucide:pause" : "lucide:play", 15);
  }

  function initMiniplayer() {
    miniStrip = document.getElementById("miniplayer-strip");
    miniProg = document.getElementById("mini-prog-i");
    miniTitle = document.getElementById("mini-title");
    miniPlayBtn = document.getElementById("mini-play-btn");
    var barsHost = document.getElementById("mini-bars");
    miniBars = barsHost ? barsHost.querySelectorAll("i") : [];
    if (miniPlayBtn) {
      miniPlayBtn.onclick = function (e) {
        e.stopPropagation();
        app.mediaControl("play_pause");
      };
    }
    var vizBtn = document.getElementById("mini-viz-btn");
    if (vizBtn) {
      vizBtn.onclick = function (e) {
        e.stopPropagation();
        app.go("visualizer");
      };
    }
    if (miniStrip) {
      miniStrip.onclick = function () { app.go("music"); };
    }
  }

  function bindTouchDrag() {
    var scrubber = document.getElementById("edge-scrubber");
    var osd = document.getElementById("edge-osd");
    var layerBtn = document.getElementById("edge-layer-btn");
    var muteBtn = document.getElementById("edge-mute-btn");
    var fillEl = document.getElementById("edge-osd-fill");
    var valEl = document.getElementById("edge-osd-val");
    if (!scrubber || !osd) return;

    var activePid = null;
    var startX = 0;
    var startY = 0;
    var engaged = false;
    var curPct = 50;

    function showOsd(pct) {
      curPct = Math.max(0, Math.min(100, Math.round(pct)));
      osd.classList.remove("hidden");
      fillEl.style.width = curPct + "%";
      valEl.textContent = curPct + "%";
      layerBtn.textContent = edgeLayer === "brt" ? "BRT" : "VOL";
      if (edgeOsdTimer) clearTimeout(edgeOsdTimer);
      edgeOsdTimer = setTimeout(function () { osd.classList.add("hidden"); }, 2400);
    }

    function commitValue(pct, force) {
      var now = Date.now();
      if (!force && now - edgeLastPostTs < 140) return;
      edgeLastPostTs = now;
      if (edgeLayer === "brt") {
        fetchJson("/api/system/brightness", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ level: pct, target: "both" }),
        }).catch(function () {});
      } else {
        fetchJson("/api/media/volume", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ level: pct / 100 }),
        }).catch(function () {});
      }
    }

    function cleanup() {
      if (activePid !== null) {
        if (engaged) commitValue(curPct, true);
        activePid = null;
        engaged = false;
      }
    }

    layerBtn.onclick = function (e) {
      e.stopPropagation();
      edgeLayer = edgeLayer === "vol" ? "brt" : "vol";
      var media = (app.state && app.state.media) || {};
      curPct = edgeLayer === "vol" ? Math.round((media.volume || 0.5) * 100) : 70;
      showOsd(curPct);
    };
    muteBtn.onclick = function (e) {
      e.stopPropagation();
      app.mediaControl("mute");
      showOsd(curPct);
    };

    scrubber.addEventListener("pointerdown", function (ev) {
      activePid = ev.pointerId;
      startX = ev.clientX;
      startY = ev.clientY;
      engaged = false;
      var media = (app.state && app.state.media) || {};
      curPct = edgeLayer === "vol" ? Math.round((media.volume || 0.5) * 100) : 70;
      try { scrubber.setPointerCapture(ev.pointerId); } catch (e) {}
    });
    scrubber.addEventListener("pointermove", function (ev) {
      if (activePid !== ev.pointerId) return;
      var dx = ev.clientX - startX;
      var dy = startY - ev.clientY;
      if (!engaged) {
        if (Math.abs(dy) >= 14 && Math.abs(dy) > Math.abs(dx) * 1.6) {
          engaged = true;
        } else {
          return;
        }
      }
      // Ballistic scaling: slow drag = 1%, fast drag = up to 6%
      var step = Math.abs(dy) > 10 ? Math.min(6, Math.max(1, Math.round(Math.abs(dy) / 8))) : 1;
      var delta = dy > 0 ? step : -step;
      startY = ev.clientY;
      startX = ev.clientX;
      showOsd(curPct + delta);
      if (global.DeskSoundFX) global.DeskSoundFX.sliderTick();
      commitValue(curPct, false);
    });

    // Mandatory 5-event pointer cleanup
    scrubber.addEventListener("pointerup", cleanup);
    scrubber.addEventListener("pointercancel", cleanup);
    scrubber.addEventListener("lostpointercapture", cleanup);
    window.addEventListener("blur", cleanup);
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) cleanup();
    });
  }

  function initSwipe() {
    var startX = 0;
    var startY = 0;
    var blocked = false;
    var stage = document.getElementById("view-stage");
    stage.addEventListener("touchstart", function (e) {
      blocked = false;
      if (!e.touches || !e.touches.length) return;
      var t = e.touches[0];
      // Exclude 28px screen edges and interactive swipe-opt-out elements
      if (t.clientX < 28 || t.clientX > (window.innerWidth - 28)) {
        blocked = true;
        return;
      }
      if (e.target && e.target.closest && e.target.closest("input, textarea, select, .deck-tabs, .viz-drawer, [data-no-swipe]")) {
        blocked = true;
        return;
      }
      startX = t.clientX;
      startY = t.clientY;
    }, { passive: true });
    stage.addEventListener("touchend", function (e) {
      if (blocked || !e.changedTouches || !e.changedTouches.length) return;
      var dx = e.changedTouches[0].clientX - startX;
      var dy = e.changedTouches[0].clientY - startY;
      if (Math.abs(dx) < 75 || Math.abs(dy) > 48) return;
      var tabs = getVisibleTabs();
      var idx = -1;
      for (var i = 0; i < tabs.length; i++) {
        if (tabs[i].id === currentView) { idx = i; break; }
      }
      if (idx < 0) return;
      var next = dx < 0 ? (idx + 1) % tabs.length : (idx - 1 + tabs.length) % tabs.length;
      app.go(tabs[next].id);
    }, { passive: true });
  }

  function isInNightSchedule(ns) {
    if (!ns || !ns.enabled) return false;
    var now = new Date();
    var cur = now.getHours() * 60 + now.getMinutes();
    var sParts = String(ns.start || "23:30").split(":");
    var eParts = String(ns.end || "07:00").split(":");
    var sm = (Number(sParts[0]) || 0) * 60 + (Number(sParts[1]) || 0);
    var em = (Number(eParts[0]) || 0) * 60 + (Number(eParts[1]) || 0);
    if (sm <= em) return cur >= sm && cur < em;
    return cur >= sm || cur < em;
  }

  function checkAutomations() {
    if (!app.state || !app.state.profile || tabPinned) return;
    var auto = app.state.profile.automation || {};

    // Night schedule
    if (auto.night_schedule && auto.night_schedule.enabled) {
      var inWin = isInNightSchedule(auto.night_schedule);
      if (inWin && !nightAutoEntered && !nightManualOverride && currentView !== "night") {
        nightAutoEntered = true;
        app.go("night", { auto: true });
        return;
      }
      if (!inWin) {
        nightAutoEntered = false;
        nightManualOverride = false;
      }
    }

    // PC Idle Auto-StandBy
    var idleLimit = Number(auto.pc_idle_standby_sec || 0);
    var pcIdle = Number((app.state.power && app.state.power.pc_idle_sec) || 0);
    if (idleLimit > 0) {
      if (pcIdle >= idleLimit && currentView !== "night" && !nightManualOverride) {
        pcIdleEnteredNight = true;
        app.go("night", { auto: true });
      } else if (pcIdleEnteredNight && pcIdle < 5 && currentView === "night") {
        pcIdleEnteredNight = false;
        app.go("ambient", { auto: true });
      }
    }
  }

  function handleAppAutoSwitch(tel) {
    if (!app.state || !app.state.profile || tabPinned) return;
    var auto = app.state.profile.automation || {};
    if (!auto.app_auto_switch || !Array.isArray(auto.app_rules)) return;
    var exe = String((tel && tel.active_exe) || "").toLowerCase();
    if (!exe || exe === lastActiveExe) return;
    lastActiveExe = exe;
    for (var i = 0; i < auto.app_rules.length; i++) {
      var rule = auto.app_rules[i];
      if (!rule || !rule.exe || !rule.page_id) continue;
      if (exe.indexOf(String(rule.exe).toLowerCase()) >= 0) {
        if (global.J5Views.deck && global.J5Views.deck.setActivePage) {
          var changed = global.J5Views.deck.setActivePage(rule.page_id, app);
          if (changed) showAutoSwitchOsd("DECK → " + String(rule.page_id).toUpperCase());
        }
        break;
      }
    }
  }

  function bootstrap() {
    bindPinButton();
    initMiniplayer();
    bindTouchDrag();

    // Mount all built-in views
    Object.keys(BUILTIN_VIEWS).forEach(function (name) {
      var el = document.getElementById("view-" + name);
      if (el && global.J5Views[name] && global.J5Views[name].mount) {
        global.J5Views[name].mount(el, app);
      }
    });

    renderNavRail();

    // Support URL query ?view=visualizer (used by Studio preview)
    var params = new URLSearchParams(location.search);
    var initialView = params.get("view") || (location.hash ? location.hash.slice(1) : "");
    if (initialView && BUILTIN_VIEWS[initialView]) {
      app.go(initialView);
    }

    initSwipe();
    document.addEventListener("pointerdown", function () {
      resetIdleTimer();
      updateWakeLock();
    }, { passive: true });
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) {
        if (BUILTIN_VIEWS[currentView] && global.J5Views[currentView].onDeactivate) {
          global.J5Views[currentView].onDeactivate(app);
        } else if (global.J5Composed) {
          global.J5Composed.onDeactivateTab(currentView);
        }
      } else {
        if (BUILTIN_VIEWS[currentView] && global.J5Views[currentView].onActivate) {
          global.J5Views[currentView].onActivate(app);
        } else if (global.J5Composed) {
          var tab = findTab(currentView);
          var sec = document.getElementById("view-" + currentView);
          if (tab && sec) global.J5Composed.onActivateTab(tab, sec, app);
        }
      }
      updateWakeLock();
    });

    var bClose = document.getElementById("alert-banner-close");
    if (bClose) bClose.onclick = function () { document.getElementById("alert-banner").classList.add("hidden"); };
    var bEnter = document.getElementById("alert-banner-enter");
    if (bEnter) bEnter.onclick = function () {
      app.runMacro("antigravity_key", "enter", "تأیید Enter");
      document.getElementById("alert-banner").classList.add("hidden");
    };

    // 1s clock tick + 30s automation check
    var tickCount = 0;
    setInterval(function () {
      tickCount++;
      if (BUILTIN_VIEWS[currentView]) {
        var mod = global.J5Views[currentView];
        if (mod && mod.tickClock) mod.tickClock(app);
      } else if (global.J5Composed) {
        global.J5Composed.tickClockTab(currentView, app);
      }
      if (tickCount % 30 === 0) checkAutomations();
    }, 1000);

    // WebSocket setup
    app.ws = new global.DeskWSClient();
    app.ws.on("status", function (st) {
      var pill = document.getElementById("ws-pill");
      pill.classList.toggle("hidden", !!st.connected);
      if (st.connected) {
        if (global.DeskIcons.ensureManifest) global.DeskIcons.ensureManifest();
        Object.keys(BUILTIN_VIEWS).forEach(function (k) {
          if (global.J5Views[k] && global.J5Views[k].onReconnect) {
            global.J5Views[k].onReconnect(app);
          }
        });
      }
    });
    app.ws.on("full_state", function (data) {
      app.state = data;
      lastAlertSeq = (data.antigravity && data.antigravity.alert_seq) || 0;
      lastPomoFinishedSeq = (data.pomodoro && data.pomodoro.finished_seq) || 0;
      applyAppearance();
      renderActive();
      updateMiniplayer();
    });
    app.ws.on("profile_updated", function (data) {
      app.state = data;
      applyAppearance();
      renderActive();
      updateMiniplayer();
    });
    app.ws.on("telemetry", function (data) {
      if (!app.state) return;
      app.state.telemetry = data;
      handleAppAutoSwitch(data);
      if (currentView === "ambient" || currentView === "monitor" || !BUILTIN_VIEWS[currentView]) renderActive();
    });
    app.ws.on("media", function (data) {
      if (!app.state) return;
      var wasPlaying = app.state.media && app.state.media.status === "playing";
      app.state.media = data;
      applyAppearance();
      updateMiniplayer();
      if (!wasPlaying && data.status === "playing" && !tabPinned && currentView === "ambient") {
        var auto = (app.state.profile && app.state.profile.automation) || {};
        if (auto.auto_viz_on_music) app.go("visualizer", { auto: true });
      }
      if (currentView === "ambient" || currentView === "music" || currentView === "visualizer" || currentView === "deck" || !BUILTIN_VIEWS[currentView]) {
        renderActive();
      }
    });
    app.ws.on("antigravity", function (data) {
      if (!app.state) return;
      app.state.antigravity = data;
      if ((data.alert_seq || 0) > lastAlertSeq) {
        lastAlertSeq = data.alert_seq;
        var kind = data.last_alert_kind || data.state || "done";
        playAlert(kind, data.message || "");
        var auto = (app.state.profile && app.state.profile.automation) || {};
        if (auto.auto_ag_on_alert && !tabPinned && (kind === "waiting" || kind === "error") && currentView !== "night") {
          app.go("monitor", { auto: true });
        }
      }
      if (currentView === "ambient" || currentView === "monitor" || currentView === "night" || currentView === "deck" || !BUILTIN_VIEWS[currentView]) {
        renderActive();
      }
    });
    app.ws.on("pomodoro", function (data) {
      if (!app.state) return;
      app.state.pomodoro = data;
      if ((data.finished_seq || 0) > lastPomoFinishedSeq) {
        lastPomoFinishedSeq = data.finished_seq;
        playAlert("pomodoro", "جلسه پومودورو تمام شد");
      }
      if (currentView === "tools" || currentView === "night" || !BUILTIN_VIEWS[currentView]) renderActive();
    });
    app.ws.on("remote_node", function (data) {
      if (!app.state) return;
      app.state.remote_node = data;
      if (currentView === "monitor" || !BUILTIN_VIEWS[currentView]) renderActive();
    });
    app.ws.on("power", function (data) {
      if (!app.state) return;
      app.state.power = data;
      checkAutomations();
      if (currentView === "settings" || currentView === "deck" || !BUILTIN_VIEWS[currentView]) renderActive();
    });
    app.ws.on("weather", function (data) {
      if (!app.state) return;
      app.state.weather = data;
      if (currentView === "monitor" || !BUILTIN_VIEWS[currentView]) renderActive();
    });
    app.ws.on("git", function (data) {
      if (!app.state) return;
      app.state.git = data;
      if (currentView === "monitor" || !BUILTIN_VIEWS[currentView]) renderActive();
    });
    app.ws.on("deadlines_updated", function (data) {
      if (!app.state) return;
      app.state.deadlines = (data && data.items) || [];
      if (currentView === "tools" || !BUILTIN_VIEWS[currentView]) renderActive();
    });
    app.ws.on("notes_updated", function (data) {
      if (!app.state) return;
      app.state.notes = data;
      if (currentView === "tools" || !BUILTIN_VIEWS[currentView]) renderActive();
    });
    app.ws.on("audio_fft", function (frame) {
      if (currentView === "music" && global.J5Views.music && global.J5Views.music.onFFT) {
        global.J5Views.music.onFFT(frame);
      } else if (currentView === "visualizer" && global.J5Views.visualizer && global.J5Views.visualizer.onFFT) {
        global.J5Views.visualizer.onFFT(frame);
      } else if (!BUILTIN_VIEWS[currentView] && global.J5Composed) {
        global.J5Composed.onFFTTab(currentView, frame);
      }
      if (miniBars && miniBars.length && miniStrip && !miniStrip.classList.contains("hidden")) {
        var b = (frame && frame.bands) || [];
        for (var i = 0; i < miniBars.length; i++) {
          var v = frame && !frame.silent ? Math.max(15, Math.min(100, Math.round(((b[i * 5] || 0) / 255) * 100))) : 15;
          miniBars[i].style.height = v + "%";
        }
      }
    });
    app.ws.on("test_alert", function (data) {
      playAlert((data && data.kind) || "done", "تست هشدار دریافت شد");
    });
    app.ws.on("pong", function () {
      if (currentView === "settings" && global.J5Views.settings) {
        global.J5Views.settings.render(app);
      }
    });
    app.ws.connect();

    // Origin-checked 2-way postMessage from /studio
    window.addEventListener("message", function (ev) {
      if (ev.origin !== location.origin) return;
      if (!ev.data) return;
      if (ev.data.type === "desk_studio_go" && ev.data.view) {
        app.go(ev.data.view);
      } else if (ev.data.type === "desk_studio_demo") {
        var ms = ev.data.duration_ms || 5000;
        if (global.J5Views.visualizer && global.J5Views.visualizer.setDemo) global.J5Views.visualizer.setDemo(ms);
        if (global.J5Views.music && global.J5Views.music.setDemo) global.J5Views.music.setDemo(ms);
        if (!BUILTIN_VIEWS[currentView] && global.J5Composed && global.J5Composed.setDemoTab) {
          global.J5Composed.setDemoTab(currentView, ms);
        }
      }
    });
  }

  window.DeskJ5 = app;
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootstrap);
  } else {
    bootstrap();
  }
})(window);
