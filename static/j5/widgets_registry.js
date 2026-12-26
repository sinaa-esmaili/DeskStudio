/* Desk Studio v2 — 13 Reusable Composable J5 Widgets (ES6-safe, Chrome 70+, in-place DOM) */
(function (global) {
  "use strict";

  function rgbaStr(rgb, alpha) {
    var c = rgb || [245, 166, 35];
    return "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + alpha + ")";
  }

  function fetchJson(url, opts) {
    var fn = global.DeskFetchWithTimeout || fetch;
    return fn(url, opts, 4500).then(function (r) {
      return r.ok ? r.json() : null;
    });
  }

  function fmtSec(sec) {
    var s = Math.max(0, Math.floor(Number(sec) || 0));
    var m = Math.floor(s / 60);
    var rem = s % 60;
    return (m < 10 ? "0" : "") + m + ":" + (rem < 10 ? "0" : "") + rem;
  }

  var activeHoldClearers = [];
  function clearAllActiveHolds() {
    var list = activeHoldClearers.slice();
    activeHoldClearers.length = 0;
    for (var i = 0; i < list.length; i++) {
      try { list[i](); } catch (e) {}
    }
  }
  if (global.addEventListener) {
    global.addEventListener("blur", clearAllActiveHolds);
  }
  if (global.document && global.document.addEventListener) {
    global.document.addEventListener("visibilitychange", function () {
      if (global.document.hidden) clearAllActiveHolds();
    });
  }

  function bindKeycapHold(btn, b, app) {
    var destructive = b.action === "lock_pc" || b.action === "monitor_off";
    var hasSecondary = !!b.hold_action;
    var holdMs = destructive ? 600 : (hasSecondary ? 520 : 0);
    var timer = null;
    var firedHold = false;
    var fillEl = btn.querySelector(".keycap-hold-fill");

    function clearHold() {
      var pos = activeHoldClearers.indexOf(clearHold);
      if (pos >= 0) activeHoldClearers.splice(pos, 1);
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (fillEl) {
        fillEl.style.transitionDuration = "0ms";
        fillEl.style.transform = "scaleX(0)";
      }
    }

    function runPrimary() {
      if (global.DeskSoundFX) global.DeskSoundFX.tap();
      btn.classList.add("running");
      var done = function () {
        setTimeout(function () { btn.classList.remove("running"); }, 220);
      };
      Promise.resolve(app.runMacro(b.action, b.target, b.label)).then(done, done);
    }

    function runSecondary() {
      if (global.DeskSoundFX) global.DeskSoundFX.toggle(true);
      btn.classList.add("running");
      var done = function () {
        setTimeout(function () { btn.classList.remove("running"); }, 260);
      };
      if (destructive) {
        Promise.resolve(app.runMacro(b.action, b.target, b.label)).then(done, done);
      } else {
        Promise.resolve(app.runMacro(b.hold_action, b.hold_target || "", b.label)).then(done, done);
      }
    }

    if (!holdMs) {
      btn.onclick = function () { runPrimary(); };
      return;
    }

    btn.addEventListener("pointerdown", function () {
      firedHold = false;
      clearHold();
      activeHoldClearers.push(clearHold);
      if (fillEl) {
        fillEl.style.transitionDuration = holdMs + "ms";
        fillEl.style.transform = "scaleX(1)";
      }
      timer = setTimeout(function () {
        timer = null;
        firedHold = true;
        clearHold();
        runSecondary();
      }, holdMs);
    });
    btn.addEventListener("pointerup", function () {
      if (timer) {
        clearHold();
        if (destructive) {
          app.toast("برای " + (b.label || "این اکشن") + " نگه دارید");
          if (global.DeskSoundFX) global.DeskSoundFX.error();
        } else if (!firedHold) {
          runPrimary();
        }
      }
    });
    btn.addEventListener("pointercancel", clearHold);
    btn.addEventListener("pointerleave", clearHold);
    btn.addEventListener("lostpointercapture", clearHold);
    btn.addEventListener("contextmenu", function (e) { e.preventDefault(); });
  }

  function ledStateForAction(b, state) {
    var media = (state && state.media) || {};
    var pw = (state && state.power) || {};
    var pomo = (state && state.pomodoro) || {};
    var ag = (state && state.antigravity) || {};
    if (b.action === "media" && b.target === "mute") return media.muted ? "danger" : "";
    if (b.action === "mic_mute") return media.mic_in_use ? "danger" : (media.mic_muted ? "warn" : "");
    if (b.action === "caffeine") return pw.caffeine ? "ok" : "";
    if (b.action === "focus_mode") return pomo.running ? "accent" : "";
    if (b.action === "antigravity_key" && ag.state === "waiting") return "warn";
    return "";
  }

  function noopHandle() {
    return {
      render: function () {},
      tickClock: function () {},
      onFFT: function () {},
      onActivate: function () {},
      onDeactivate: function () {},
      dispose: function () {},
    };
  }

  /* 1. Live Wallpaper Widget */
  function createLiveWallpaper(el, app, opts) {
    var staticOnly = !!(opts && opts.staticOnly);
    var lastKey = "";
    var rafId = 0;
    var lastDrawTs = 0;
    var phase = 0;
    var active = true;

    el.innerHTML =
      '<div class="wg-wp">' +
        '<video class="wg-wp-video hidden" autoplay loop muted playsinline preload="metadata"></video>' +
        '<img class="wg-wp-img hidden" alt="">' +
        '<canvas class="wg-wp-canvas hidden"></canvas>' +
        '<div class="wg-wp-scrim"></div>' +
        '<div class="wg-wp-hud">' +
          '<span class="pill en-micro wg-wp-name">OLED</span>' +
          '<button type="button" class="pill en-micro wg-wp-live" data-go-view="ambient">LIVE</button>' +
        '</div>' +
      '</div>';

    var videoEl = el.querySelector(".wg-wp-video");
    var imgEl = el.querySelector(".wg-wp-img");
    var canvasEl = el.querySelector(".wg-wp-canvas");
    var scrimEl = el.querySelector(".wg-wp-scrim");
    var nameEl = el.querySelector(".wg-wp-name");
    var liveBtn = el.querySelector(".wg-wp-live");
    var ctx = null;
    if (liveBtn) liveBtn.onclick = function () { app.go("ambient"); };

    function releaseVideo() {
      try {
        videoEl.pause();
        videoEl.removeAttribute("src");
        videoEl.load();
      } catch (e) {}
    }

    function stopLoop() {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    }

    function drawOledOnce() {
      var w = canvasEl.clientWidth || 280;
      var h = canvasEl.clientHeight || 160;
      if (canvasEl.width !== w || canvasEl.height !== h) {
        canvasEl.width = w;
        canvasEl.height = h;
      }
      if (!ctx) ctx = canvasEl.getContext("2d", { alpha: false });
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, w, h);
      var rgb = app.getAccentRgb ? app.getAccentRgb() : [245, 166, 35];
      var cx = w * 0.5;
      var cy = h * 0.5;
      var r = Math.min(w, h) * 0.36;
      ctx.strokeStyle = "rgba(255,255,255,0.06)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.68, phase, phase + Math.PI * 0.55);
      ctx.strokeStyle = rgbaStr(rgb, 0.24);
      ctx.stroke();
    }

    function startLoop() {
      stopLoop();
      if (!active || staticOnly) return;
      function step(now) {
        if (!active) { rafId = 0; return; }
        rafId = requestAnimationFrame(step);
        if (now - lastDrawTs < 80) return;
        lastDrawTs = now;
        phase += 0.03;
        drawOledOnce();
      }
      rafId = requestAnimationFrame(step);
    }

    function apply(a) {
      if (!a.state) return;
      var wp = a.state.active_wallpaper || {};
      var scrim = wp.scrim_opacity !== undefined && wp.scrim_opacity !== null ? Number(wp.scrim_opacity) / 100 : 0.42;
      scrimEl.style.opacity = String(Math.max(0, Math.min(0.85, scrim)));
      nameEl.textContent = wp.name || "OLED";

      var oledStyle = (a.state.profile && a.state.profile.appearance && a.state.profile.appearance.oled_style) || "radar";
      var key = (staticOnly ? "s" : "v") + "|" + (wp.type || "none") + "|" + (wp.url || "") + "|" + (wp.thumb_url || "") + "|" + oledStyle;
      if (key === lastKey) return;
      lastKey = key;

      if (wp.type === "video" && wp.url && !staticOnly && active) {
        imgEl.classList.add("hidden");
        canvasEl.classList.add("hidden");
        stopLoop();
        videoEl.classList.remove("hidden");
        videoEl.src = wp.url;
        var p = videoEl.play();
        if (p && p.catch) p.catch(function () {});
      } else if ((wp.type === "image" && wp.url) || (wp.type === "video" && wp.thumb_url && staticOnly)) {
        releaseVideo();
        videoEl.classList.add("hidden");
        canvasEl.classList.add("hidden");
        stopLoop();
        imgEl.classList.remove("hidden");
        imgEl.src = wp.type === "video" ? wp.thumb_url : wp.url;
      } else {
        releaseVideo();
        videoEl.classList.add("hidden");
        imgEl.classList.add("hidden");
        canvasEl.classList.remove("hidden");
        drawOledOnce();
        if (oledStyle !== "pure_black") startLoop();
      }
    }

    return {
      render: apply,
      tickClock: function () {},
      onFFT: function () {},
      onActivate: function (a) {
        active = true;
        lastKey = "";
        apply(a);
      },
      onDeactivate: function () {
        active = false;
        stopLoop();
        releaseVideo();
      },
      dispose: function () {
        active = false;
        stopLoop();
        releaseVideo();
        if (canvasEl) {
          canvasEl.width = 0;
          canvasEl.height = 0;
        }
      },
    };
  }

  /* 2. Audio Visualizer Widget */
  function createAudioVisualizer(el, app, opts) {
    var compact = !!(opts && opts.compact);
    el.innerHTML =
      '<div class="wg-viz">' +
        '<canvas class="wg-viz-canvas"></canvas>' +
        '<div class="wg-viz-hud">' +
          '<span class="pill en-micro wg-viz-mode">HI-FI EQ</span>' +
          '<button type="button" class="pill en-micro wg-viz-exp">VIZ</button>' +
        '</div>' +
      '</div>';

    var canvas = el.querySelector(".wg-viz-canvas");
    var modeEl = el.querySelector(".wg-viz-mode");
    var expBtn = el.querySelector(".wg-viz-exp");
    expBtn.onclick = function () { app.go("visualizer"); };

    var viz = null;
    if (global.DeskViz && global.DeskViz.VisualizerInstance) {
      viz = new global.DeskViz.VisualizerInstance(canvas, {
        mode: "equalizer_cols",
        accent: app.getAccent ? app.getAccent() : "#F5A623",
        maxDpr: compact ? 1.0 : 1.5,
      });
      if (compact) viz.minInterval = 50; // 20fps thermal cap inside split views
    }

    return {
      render: function (a) {
        if (!viz || !a.state) return;
        var ap = (a.state.profile && a.state.profile.appearance) || {};
        var mode = ap.visualizer_style || "equalizer_cols";
        viz.setMode(mode);
        viz.setAccent(a.getAccent ? a.getAccent() : "#F5A623");
        if (a.state.active_display_font && a.state.active_display_font.family) {
          viz.setDisplayFont(a.state.active_display_font.family);
        }
        var media = a.state.media || {};
        if (media.has_art && media.art_hash) {
          viz.setArt("/api/media/art?h=" + encodeURIComponent(media.art_hash), media.art_hash);
        } else {
          viz.setArt("", "");
        }
        var mList = a.state.visualizer_modes || [];
        var lbl = mode.replace(/_/g, " ").toUpperCase();
        for (var i = 0; i < mList.length; i++) {
          if (mList[i].id === mode) { lbl = mList[i].label; break; }
        }
        modeEl.textContent = lbl;
        viz.resize();
      },
      tickClock: function () {},
      onFFT: function (frame) {
        if (viz) viz.pushFrame(frame);
      },
      onActivate: function () {
        if (viz) {
          viz.resize();
          viz.start();
        }
      },
      onDeactivate: function () {
        if (viz) viz.stop();
      },
      dispose: function () {
        if (viz) viz.dispose();
        viz = null;
      },
      setDemo: function (ms) {
        if (viz) viz.setDemo(ms || 5000);
      },
    };
  }

  /* 3. Music Player Widget */
  function createMusicPlayer(el, app) {
    var lastArtHash = "";
    el.innerHTML =
      '<div class="wg-card wg-music">' +
        '<div class="wg-music-top">' +
          '<div class="wg-art"></div>' +
          '<div class="wg-music-meta">' +
            '<div class="wg-music-title">چیزی پخش نمی‌شود</div>' +
            '<div class="wg-music-artist">Windows GSMTC</div>' +
            '<div class="wg-music-time num-slot mono" dir="ltr">00:00 / 00:00</div>' +
          '</div>' +
        '</div>' +
        '<div class="wg-seek-wrap" dir="ltr">' +
          '<input type="range" class="vol-slider wg-seek" min="0" max="100" value="0" aria-label="Seek">' +
        '</div>' +
        '<div class="controls-row">' +
          '<button type="button" class="btn btn-sm btn-icon wg-m-prev" aria-label="قبلی"></button>' +
          '<button type="button" class="btn btn-accent btn-icon wg-m-play" aria-label="پخش یا مکث"></button>' +
          '<button type="button" class="btn btn-sm btn-icon wg-m-next" aria-label="بعدی"></button>' +
          '<button type="button" class="btn btn-sm btn-icon wg-m-mute" aria-label="قطع صدا"></button>' +
          '<button type="button" class="btn btn-sm btn-icon wg-m-mic" aria-label="میکروفون"></button>' +
        '</div>' +
      '</div>';

    var artEl = el.querySelector(".wg-art");
    var titleEl = el.querySelector(".wg-music-title");
    var artistEl = el.querySelector(".wg-music-artist");
    var timeEl = el.querySelector(".wg-music-time");
    var seekEl = el.querySelector(".wg-seek");
    var prevBtn = el.querySelector(".wg-m-prev");
    var playBtn = el.querySelector(".wg-m-play");
    var nextBtn = el.querySelector(".wg-m-next");
    var muteBtn = el.querySelector(".wg-m-mute");
    var micBtn = el.querySelector(".wg-m-mic");

    global.DeskIcons.renderIcon(prevBtn, "lucide:skip-back", 15);
    global.DeskIcons.renderIcon(playBtn, "lucide:play", 18);
    global.DeskIcons.renderIcon(nextBtn, "lucide:skip-forward", 15);
    global.DeskIcons.renderIcon(muteBtn, "lucide:volume-2", 14);
    global.DeskIcons.renderIcon(micBtn, "lucide:mic", 14);

    prevBtn.onclick = function () { app.mediaControl("prev"); };
    playBtn.onclick = function () { app.mediaControl("play_pause"); };
    nextBtn.onclick = function () { app.mediaControl("next"); };
    muteBtn.onclick = function () { app.mediaControl("mute"); };
    micBtn.onclick = function () { app.mediaControl("mic_mute"); };

    seekEl.onchange = function () {
      var media = (app.state && app.state.media) || {};
      var dur = Number(media.duration_sec || 0);
      if (dur <= 0) return;
      var target = (Number(seekEl.value) / 100) * dur;
      fetchJson("/api/media/seek", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ position_sec: target }),
      }).catch(function () {});
    };

    function render(a) {
      if (!a.state) return;
      var m = a.state.media || {};
      titleEl.textContent = m.title || "چیزی در حال پخش نیست";
      artistEl.textContent = m.artist || (m.status === "playing" ? "در حال پخش" : "آماده");
      var dur = Number(m.duration_sec || 0);
      var pos = Number(m.position_sec || 0);
      timeEl.textContent = fmtSec(pos) + " / " + fmtSec(dur);
      if (document.activeElement !== seekEl) {
        seekEl.max = "100";
        seekEl.value = dur > 0 ? String(Math.min(100, Math.round((pos / dur) * 100))) : "0";
      }
      seekEl.disabled = !m.can_seek || dur <= 0;

      global.DeskIcons.renderIcon(playBtn, m.status === "playing" ? "lucide:pause" : "lucide:play", 18);
      muteBtn.classList.toggle("btn-danger", !!m.muted);
      global.DeskIcons.renderIcon(muteBtn, m.muted ? "lucide:volume-x" : "lucide:volume-2", 14);
      micBtn.classList.toggle("btn-danger", !!(m.mic_muted || m.mic_in_use));
      global.DeskIcons.renderIcon(micBtn, m.mic_muted ? "lucide:mic-off" : "lucide:mic", 14);

      if (m.has_art && m.art_hash) {
        if (m.art_hash !== lastArtHash) {
          lastArtHash = m.art_hash;
          artEl.innerHTML = '<img src="/api/media/art?h=' + encodeURIComponent(m.art_hash) + '" alt="">';
        }
      } else if (lastArtHash !== "none") {
        lastArtHash = "none";
        artEl.innerHTML = "";
        artEl.appendChild(global.DeskIcons.iconSpan("lucide:music", 22));
      }
    }

    return {
      render: render,
      tickClock: function () {},
      onFFT: function () {},
      onActivate: render,
      onDeactivate: function () {},
      dispose: function () {},
    };
  }

  /* 4. Mini Deck Widget */
  function createMiniDeck(el, app) {
    var activePageId = "";
    var lastSig = "";
    el.innerHTML =
      '<div class="wg-card wg-deck">' +
        '<div class="deck-tabs wg-deck-tabs"></div>' +
        '<div class="wg-deck-grid"></div>' +
      '</div>';
    var tabsEl = el.querySelector(".wg-deck-tabs");
    var gridEl = el.querySelector(".wg-deck-grid");

    function render(a) {
      if (!a.state || !a.state.profile) return;
      var pages = a.state.profile.deck_pages || [];
      if (!pages.length) return;
      if (!activePageId || !pages.some(function (p) { return p.id === activePageId; })) {
        activePageId = pages[0].id;
      }
      var page = pages.find(function (p) { return p.id === activePageId; }) || pages[0];
      var btns = (page.buttons || []).slice(0, 8);
      var sig = activePageId + "|" + btns.map(function (b) { return b.id + ":" + b.label + ":" + b.icon; }).join(",");

      if (sig !== lastSig) {
        lastSig = sig;
        tabsEl.innerHTML = "";
        pages.forEach(function (p) {
          var tb = document.createElement("button");
          tb.type = "button";
          tb.className = "deck-tab" + (p.id === activePageId ? " active" : "");
          tb.textContent = p.title || p.id;
          tb.onclick = function () {
            activePageId = p.id;
            lastSig = "";
            render(a);
          };
          tabsEl.appendChild(tb);
        });

        gridEl.innerHTML = "";
        btns.forEach(function (b) {
          var key = document.createElement("button");
          key.type = "button";
          key.className = "keycap mini" + (b.tone && b.tone !== "default" ? " tone-" + b.tone : "");
          key.dataset.keyId = b.id || "";
          var led = document.createElement("span");
          led.className = "key-led";
          key.appendChild(led);
          key.appendChild(global.DeskIcons.iconSpan(b.icon || "lucide:zap", 18));
          var lbl = document.createElement("span");
          lbl.className = "keycap-lbl";
          lbl.textContent = b.label || "";
          key.appendChild(lbl);
          var holdFill = document.createElement("span");
          holdFill.className = "keycap-hold-fill";
          key.appendChild(holdFill);
          bindKeycapHold(key, b, a);
          gridEl.appendChild(key);
        });
      }

      // In-place LED updates
      var keyEls = gridEl.querySelectorAll(".keycap");
      for (var i = 0; i < keyEls.length && i < btns.length; i++) {
        var ledEl = keyEls[i].querySelector(".key-led");
        if (ledEl) {
          var stCls = ledStateForAction(btns[i], a.state);
          ledEl.className = "key-led" + (stCls ? " on " + stCls : "");
        }
      }
    }

    return {
      render: render,
      tickClock: function () {},
      onFFT: function () {},
      onActivate: render,
      onDeactivate: function () {},
      dispose: function () {},
    };
  }

  /* 5. Antigravity Command Widget */
  function createAntigravityCmd(el, app) {
    el.innerHTML =
      '<div class="wg-card wg-ag">' +
        '<div class="row-between">' +
          '<span class="section-title" style="margin:0"><span class="ds-icon wg-ag-ic"></span> <bdi dir="ltr">ANTIGRAVITY</bdi></span>' +
          '<span class="pill"><span class="state-dot wg-ag-dot"></span><span class="wg-ag-state en-micro">IDLE</span></span>' +
        '</div>' +
        '<div class="ag-msg wg-ag-msg">آماده دریافت فرمان</div>' +
        '<div class="ag-rec-item wg-ag-win"></div>' +
        '<div class="ag-recent wg-ag-recent"></div>' +
        '<div class="ag-btn-row wg-ag-btns" dir="ltr">' +
          '<button type="button" class="btn btn-ok btn-sm wg-ag-enter" style="flex:1">Enter</button>' +
          '<button type="button" class="btn btn-sm wg-ag-ce" style="flex:1">Ctrl+Enter</button>' +
          '<button type="button" class="btn btn-danger btn-sm wg-ag-esc" style="flex:1">Esc</button>' +
        '</div>' +
        '<div class="row">' +
          '<input type="text" class="ag-input wg-ag-inp" placeholder="فرمان کوتاه به IDE...">' +
          '<button type="button" class="btn btn-accent btn-sm wg-ag-send">ارسال</button>' +
        '</div>' +
      '</div>';

    global.DeskIcons.renderIcon(el.querySelector(".wg-ag-ic"), "lucide:terminal", 14);
    var dotEl = el.querySelector(".wg-ag-dot");
    var stateEl = el.querySelector(".wg-ag-state");
    var msgEl = el.querySelector(".wg-ag-msg");
    var winEl = el.querySelector(".wg-ag-win");
    var recEl = el.querySelector(".wg-ag-recent");
    var inpEl = el.querySelector(".wg-ag-inp");

    function send(kind, text) {
      fetchJson("/api/antigravity/command", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: kind, text: text || "" }),
      }).then(function (d) {
        app.toast(d && d.ok ? "ارسال شد" : ((d && d.error) || "خطا"));
      }, function () {
        app.toast("خطای شبکه");
      });
    }

    el.querySelector(".wg-ag-enter").onclick = function () { send("enter", ""); };
    el.querySelector(".wg-ag-ce").onclick = function () { send("ctrl_enter", ""); };
    el.querySelector(".wg-ag-esc").onclick = function () { send("esc", ""); };
    el.querySelector(".wg-ag-send").onclick = function () {
      var val = (inpEl.value || "").trim();
      if (!val) return;
      send("text", val);
      inpEl.value = "";
    };

    function render(a) {
      if (!a.state) return;
      var ag = a.state.antigravity || {};
      var tel = a.state.telemetry || {};
      var st = ag.state || "idle";
      dotEl.className = "state-dot " + (st === "done" ? "ok" : st === "error" ? "danger" : st === "waiting" ? "warn" : st === "working" ? "accent" : "");
      var map = { idle: "IDLE", working: "RUNNING", waiting: "WAITING", done: "DONE", error: "ERROR" };
      stateEl.textContent = map[st] || st.toUpperCase();
      msgEl.textContent = ag.message || "آماده دریافت فرمان";

      if (tel.active_window) {
        winEl.innerHTML = "";
        var wLbl = document.createElement("span");
        wLbl.className = "muted";
        wLbl.textContent = "پنجره: ";
        var wBdi = document.createElement("bdi");
        wBdi.dir = "ltr";
        wBdi.className = "mono";
        wBdi.textContent = tel.active_window;
        winEl.appendChild(wLbl);
        winEl.appendChild(wBdi);
        winEl.style.display = "block";
      } else {
        winEl.style.display = "none";
      }

      var rec = (ag.recent || []).slice(0, 2);
      recEl.innerHTML = "";
      rec.forEach(function (r) {
        var line = document.createElement("div");
        line.className = "ag-rec-item";
        if (r.tool) {
          var t = document.createElement("bdi");
          t.dir = "ltr";
          t.className = "mono";
          t.textContent = r.tool;
          line.appendChild(t);
          line.appendChild(document.createTextNode(" · "));
        }
        line.appendChild(document.createTextNode(r.message || ""));
        recEl.appendChild(line);
      });
    }

    return {
      render: render,
      tickClock: function () {},
      onFFT: function () {},
      onActivate: render,
      onDeactivate: function () {},
      dispose: function () {},
    };
  }

  /* 6. System Telemetry Widget */
  function createSystemTelemetry(el, app) {
    el.innerHTML =
      '<div class="wg-card wg-sys">' +
        '<div class="row-between">' +
          '<span class="section-title" style="margin:0"><span class="ds-icon wg-sys-ic"></span> <bdi dir="ltr">SYSTEM</bdi></span>' +
          '<bdi dir="ltr" class="mono wg-sys-ip" style="font-size:10px;color:var(--text-muted)"></bdi>' +
        '</div>' +
        '<div class="stat-grid">' +
          '<div><span class="micro-lbl">CPU</span><div class="stat-val num-slot wg-cpu">0%</div><div class="meter wg-cpu-bar"><i></i></div></div>' +
          '<div><span class="micro-lbl">RAM</span><div class="stat-val num-slot wg-ram">0%</div><div class="meter wg-ram-bar"><i></i></div></div>' +
        '</div>' +
        '<canvas class="sparkline-canvas wg-spark"></canvas>' +
        '<div class="disk-pills wg-disks" dir="ltr"></div>' +
        '<div class="row-between wg-net-line" dir="ltr">' +
          '<span class="mono num-slot wg-net-spd">↓0 ↑0</span>' +
          '<span class="pill wg-vpn-pill"><span class="state-dot wg-vpn-dot"></span><bdi dir="ltr" class="wg-vpn-txt">--</bdi></span>' +
        '</div>' +
      '</div>';

    global.DeskIcons.renderIcon(el.querySelector(".wg-sys-ic"), "lucide:cpu", 14);
    var ipEl = el.querySelector(".wg-sys-ip");
    var cpuEl = el.querySelector(".wg-cpu");
    var ramEl = el.querySelector(".wg-ram");
    var cpuBar = el.querySelector(".wg-cpu-bar");
    var ramBar = el.querySelector(".wg-ram-bar");
    var sparkCanvas = el.querySelector(".wg-spark");
    var sparkCtx = sparkCanvas.getContext("2d", { alpha: false });
    var disksEl = el.querySelector(".wg-disks");
    var spdEl = el.querySelector(".wg-net-spd");
    var vpnDot = el.querySelector(".wg-vpn-dot");
    var vpnTxt = el.querySelector(".wg-vpn-txt");
    var history = [];
    var lastDiskSig = "";

    function setBar(barEl, pct) {
      barEl.classList.remove("warn", "danger", "ok");
      if (pct >= 85) barEl.classList.add("danger");
      else if (pct >= 65) barEl.classList.add("warn");
      var i = barEl.querySelector("i");
      if (i) i.style.width = Math.max(0, Math.min(100, pct)) + "%";
    }

    function drawSpark() {
      var w = sparkCanvas.clientWidth || 240;
      var h = sparkCanvas.clientHeight || 36;
      if (sparkCanvas.width !== w || sparkCanvas.height !== h) {
        sparkCanvas.width = w;
        sparkCanvas.height = h;
      }
      sparkCtx.fillStyle = "#050507";
      sparkCtx.fillRect(0, 0, w, h);
      if (history.length < 2) return;
      var accent = app.getAccent ? app.getAccent() : "#F5A623";
      var rgb = app.getAccentRgb ? app.getAccentRgb() : [245, 166, 35];
      sparkCtx.beginPath();
      for (var i = 0; i < history.length; i++) {
        var x = (i / Math.max(1, history.length - 1)) * w;
        var y = h - 3 - (Math.min(100, history[i]) / 100) * (h - 6);
        if (i === 0) sparkCtx.moveTo(x, y);
        else sparkCtx.lineTo(x, y);
      }
      sparkCtx.strokeStyle = accent;
      sparkCtx.lineWidth = 1.5;
      sparkCtx.stroke();
      sparkCtx.lineTo(w, h);
      sparkCtx.lineTo(0, h);
      sparkCtx.closePath();
      sparkCtx.fillStyle = rgbaStr(rgb, 0.14);
      sparkCtx.fill();
    }

    function render(a) {
      if (!a.state) return;
      var tel = a.state.telemetry || {};
      var net = tel.network || {};
      var cpu = Number(tel.cpu_percent || 0);
      var ram = Number(tel.ram_percent || 0);
      if (Array.isArray(tel.cpu_history) && tel.cpu_history.length >= 2) {
        history = tel.cpu_history.slice(-28);
      } else {
        history.push(cpu);
        if (history.length > 28) history.shift();
      }
      ipEl.textContent = net.lan_ip || "";
      cpuEl.textContent = cpu.toFixed(0) + "%";
      ramEl.textContent = ram.toFixed(0) + "%";
      setBar(cpuBar, cpu);
      setBar(ramBar, ram);

      var pills = ["SWAP " + Math.round(tel.swap_percent || 0) + "%"];
      (tel.disks || []).slice(0, 4).forEach(function (d) {
        pills.push(String(d.label || "").replace(/:/g, "") + " " + Math.round(d.percent || 0) + "%");
      });
      var diskSig = pills.join("|");
      if (diskSig !== lastDiskSig) {
        lastDiskSig = diskSig;
        disksEl.innerHTML = "";
        pills.forEach(function (txt) {
          var sp = document.createElement("span");
          sp.className = "disk-pill";
          sp.textContent = txt;
          disksEl.appendChild(sp);
        });
      }

      spdEl.textContent = "↓" + (net.down_kbps || 0) + " ↑" + (net.up_kbps || 0) + " KB/s";
      vpnDot.className = "state-dot " + (net.vpn_active ? "ok" : "danger");
      vpnTxt.textContent = net.vpn_active ? ("VPN " + (net.country_code || "ON")) : "DIRECT";
      drawSpark();
    }

    return {
      render: render,
      tickClock: function () {},
      onFFT: function () {},
      onActivate: render,
      onDeactivate: function () {},
      dispose: function () {
        if (sparkCanvas) {
          sparkCanvas.width = 0;
          sparkCanvas.height = 0;
        }
      },
    };
  }

  /* 7. Jalali Clock Widget */
  function createClockJalali(el, app) {
    el.innerHTML =
      '<div class="wg-card wg-clock">' +
        '<div class="amb-weekday wg-clk-wd"></div>' +
        '<div class="amb-clock wg-clk-time num-slot">00:00</div>' +
        '<div class="amb-date wg-clk-date"></div>' +
      '</div>';
    var wdEl = el.querySelector(".wg-clk-wd");
    var tEl = el.querySelector(".wg-clk-time");
    var dEl = el.querySelector(".wg-clk-date");

    function tick(a) {
      var ap = (a.state && a.state.profile && a.state.profile.appearance) || {};
      var clk = global.DeskJalali.formatClock(new Date(), ap);
      wdEl.textContent = clk.weekdayEn;
      tEl.textContent = clk.time;
      dEl.textContent = clk.jalaliHuman;
    }

    return {
      render: tick,
      tickClock: tick,
      onFFT: function () {},
      onActivate: tick,
      onDeactivate: function () {},
      dispose: function () {},
    };
  }

  /* 8. Pomodoro Widget */
  function createPomodoro(el, app) {
    var R = 42;
    var C = 2 * Math.PI * R;
    el.innerHTML =
      '<div class="wg-card wg-pomo">' +
        '<div class="row-between">' +
          '<span class="section-title" style="margin:0"><span class="ds-icon wg-pm-ic"></span> تمرکز</span>' +
          '<span class="pill en-micro wg-pm-phase">WORK</span>' +
        '</div>' +
        '<div class="wg-pomo-ring-wrap">' +
          '<svg class="wg-pomo-svg" viewBox="0 0 104 104">' +
            '<circle cx="52" cy="52" r="' + R + '" class="pomo-track"></circle>' +
            '<circle cx="52" cy="52" r="' + R + '" class="pomo-arc" stroke-dasharray="' + C.toFixed(1) + '" stroke-dashoffset="' + C.toFixed(1) + '"></circle>' +
          '</svg>' +
          '<div class="wg-pomo-center">' +
            '<div class="wg-pomo-digits num-slot mono">25:00</div>' +
            '<div class="wg-pomo-stat num-slot en-micro">0m</div>' +
          '</div>' +
        '</div>' +
        '<div class="row">' +
          '<button type="button" class="btn btn-accent btn-sm wg-pm-tog" style="flex:1">شروع</button>' +
          '<button type="button" class="btn btn-sm wg-pm-rst">بازنشانی</button>' +
          '<button type="button" class="btn btn-sm wg-pm-skip">بعدی</button>' +
        '</div>' +
        '<div class="seg-row wg-pm-noise" dir="ltr">' +
          '<button type="button" class="seg-btn" data-noise="off">OFF</button>' +
          '<button type="button" class="seg-btn" data-noise="pink">PINK</button>' +
          '<button type="button" class="seg-btn" data-noise="brown">BROWN</button>' +
        '</div>' +
      '</div>';

    global.DeskIcons.renderIcon(el.querySelector(".wg-pm-ic"), "lucide:timer", 14);
    var arcEl = el.querySelector(".pomo-arc");
    var digitsEl = el.querySelector(".wg-pomo-digits");
    var statEl = el.querySelector(".wg-pomo-stat");
    var phaseEl = el.querySelector(".wg-pm-phase");
    var togBtn = el.querySelector(".wg-pm-tog");

    function act(action) {
      fetchJson("/api/pomodoro/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: action }),
      }).catch(function () {});
    }

    togBtn.onclick = function () { act("toggle"); };
    el.querySelector(".wg-pm-rst").onclick = function () { act("reset"); };
    el.querySelector(".wg-pm-skip").onclick = function () { act("skip"); };

    var noiseBtns = el.querySelectorAll("[data-noise]");
    function syncNoise() {
      var cur = global.DeskSoundFX ? global.DeskSoundFX.getFocusNoise() : "off";
      for (var i = 0; i < noiseBtns.length; i++) {
        noiseBtns[i].classList.toggle("active", noiseBtns[i].dataset.noise === cur);
      }
    }
    for (var j = 0; j < noiseBtns.length; j++) {
      noiseBtns[j].onclick = function () {
        if (global.DeskSoundFX) global.DeskSoundFX.setFocusNoise(this.dataset.noise);
        syncNoise();
      };
    }

    function render(a) {
      if (!a.state) return;
      var p = a.state.pomodoro || {};
      digitsEl.textContent = p.formatted || "25:00";
      phaseEl.textContent = (p.phase || "work").toUpperCase();
      togBtn.textContent = p.running ? "توقف" : "شروع";
      statEl.textContent = (p.completed_sessions || 0) + "× · " + (p.today_focus_label || "0m");
      var prog = Math.max(0, Math.min(1, Number(p.progress || 0)));
      arcEl.setAttribute("stroke-dashoffset", String((C * (1 - prog)).toFixed(1)));
      syncNoise();
    }

    return {
      render: render,
      tickClock: function () {},
      onFFT: function () {},
      onActivate: render,
      onDeactivate: function () {},
      dispose: function () {},
    };
  }

  /* 9. Clipboard & Notes Widget */
  function createClipboardNotes(el, app) {
    var noteEditSeq = 0;
    var noteTimer = null;
    var notesDirty = false;
    el.innerHTML =
      '<div class="wg-card wg-notes">' +
        '<div class="row-between">' +
          '<span class="section-title" style="margin:0"><span class="ds-icon wg-nt-ic"></span> یادداشت و کلیپ‌بورد</span>' +
          '<div class="row">' +
            '<button type="button" class="btn btn-sm wg-cl-pull">دریافت</button>' +
            '<button type="button" class="btn btn-sm wg-cl-push">ارسال</button>' +
          '</div>' +
        '</div>' +
        '<textarea class="notes-area wg-nt-area" placeholder="یادداشت سریع..."></textarea>' +
        '<div class="wg-nt-st" style="font-size:10px;color:var(--text-muted)">همگام</div>' +
      '</div>';

    global.DeskIcons.renderIcon(el.querySelector(".wg-nt-ic"), "lucide:sticky-note", 14);
    var area = el.querySelector(".wg-nt-area");
    var statusEl = el.querySelector(".wg-nt-st");

    el.querySelector(".wg-cl-pull").onclick = function () {
      fetchJson("/api/clipboard").then(function (d) {
        if (d) {
          area.value = d.text || "";
          app.toast("کلیپ‌بورد دریافت شد");
        }
      }, function () { app.toast("خطا در دریافت"); });
    };
    el.querySelector(".wg-cl-push").onclick = function () {
      fetchJson("/api/clipboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: area.value || "" }),
      }).then(function (d) {
        app.toast(d && d.ok ? "به لپ‌تاپ ارسال شد" : "خطا");
      }, function () { app.toast("خطای شبکه"); });
    };

    area.oninput = function () {
      notesDirty = true;
      var mySeq = ++noteEditSeq;
      statusEl.textContent = "در حال ذخیره...";
      if (noteTimer) clearTimeout(noteTimer);
      noteTimer = setTimeout(function () {
        fetchJson("/api/notes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: area.value }),
        }).then(function () {
          if (mySeq === noteEditSeq) {
            notesDirty = false;
            statusEl.textContent = "ذخیره شد";
          }
        }, function () {
          statusEl.textContent = "خطا";
        });
      }, 450);
    };

    return {
      render: function (a) {
        if (!notesDirty && document.activeElement !== area && a.state && a.state.notes) {
          area.value = a.state.notes.text || "";
        }
      },
      tickClock: function () {},
      onFFT: function () {},
      onActivate: function () {},
      onDeactivate: function () {},
      dispose: function () {
        if (noteTimer) clearTimeout(noteTimer);
      },
    };
  }

  /* 10. Weather & AQI Widget */
  function createWeatherAqi(el, app) {
    el.innerHTML =
      '<div class="wg-card wg-weather">' +
        '<div class="row-between">' +
          '<span class="section-title" style="margin:0"><span class="ds-icon wg-wx-ic"></span> <bdi dir="ltr" class="wg-wx-city">London</bdi></span>' +
          '<button type="button" class="btn btn-sm wg-wx-ref" aria-label="به‌روزرسانی">↻</button>' +
        '</div>' +
        '<div class="wg-wx-hero" dir="ltr">' +
          '<span class="wg-wx-temp num-slot">--°C</span>' +
          '<span class="pill en-micro wg-wx-aqi">AQI --</span>' +
        '</div>' +
        '<div class="wg-wx-cond">--</div>' +
        '<div class="wg-wx-meta num-slot" dir="ltr">HUM --% · WIND -- km/h · PM2.5 --</div>' +
      '</div>';

    global.DeskIcons.renderIcon(el.querySelector(".wg-wx-ic"), "lucide:cloud-sun", 14);
    var cityEl = el.querySelector(".wg-wx-city");
    var tempEl = el.querySelector(".wg-wx-temp");
    var aqiEl = el.querySelector(".wg-wx-aqi");
    var condEl = el.querySelector(".wg-wx-cond");
    var metaEl = el.querySelector(".wg-wx-meta");

    el.querySelector(".wg-wx-ref").onclick = function () {
      fetchJson("/api/weather/refresh", { method: "POST" }).then(function () {
        app.toast("درخواست به‌روزرسانی هوا ارسال شد");
      }, function () {});
    };

    function render(a) {
      if (!a.state) return;
      var w = a.state.weather || {};
      cityEl.textContent = w.city || "London";
      tempEl.textContent = (w.temp_c !== null && w.temp_c !== undefined) ? (w.temp_c + "°C") : "--°C";
      var aqi = w.us_aqi;
      aqiEl.textContent = (aqi !== null && aqi !== undefined ? ("AQI " + aqi + " · " + (w.aqi_label || "")) : "AQI --") + (w.stale ? " · STALE" : "");
      aqiEl.className = "pill en-micro wg-wx-aqi " + (aqi > 150 ? "badge-danger" : (aqi > 100 ? "badge-warn" : (aqi !== null && aqi !== undefined ? "badge-ok" : "")));
      condEl.textContent = w.condition || (w.stale ? "در حال دریافت..." : "--");
      metaEl.textContent = "HUM " + (w.humidity !== null && w.humidity !== undefined ? w.humidity : "--") +
        "% · WIND " + (w.wind_kmph !== null && w.wind_kmph !== undefined ? w.wind_kmph : "--") +
        " km/h · PM2.5 " + (w.pm2_5 !== null && w.pm2_5 !== undefined ? w.pm2_5 : "--");
    }

    return {
      render: render,
      tickClock: function () {},
      onFFT: function () {},
      onActivate: render,
      onDeactivate: function () {},
      dispose: function () {},
    };
  }

  /* 11. Quick Controls Widget (Audio Output, Brightness, Caffeine, Noise, Focus, DND) */
  function createQuickControls(el, app) {
    var outputs = [];
    el.innerHTML =
      '<div class="wg-card wg-qc">' +
        '<div class="row-between">' +
          '<span class="section-title" style="margin:0"><span class="ds-icon wg-qc-ic"></span> <bdi dir="ltr">QUICK CTRL</bdi></span>' +
          '<span class="pill en-micro wg-qc-dnd">DND OFF</span>' +
        '</div>' +
        '<div class="wg-qc-out-wrap">' +
          '<label class="micro-lbl" for="wg-qc-out">OUTPUT</label>' +
          '<select id="wg-qc-out" class="ag-input wg-qc-out" dir="ltr"></select>' +
        '</div>' +
        '<div class="seg-row" dir="ltr">' +
          '<button type="button" class="seg-btn" data-brt="100">DAY 100%</button>' +
          '<button type="button" class="seg-btn" data-brt="65">DESK 65%</button>' +
          '<button type="button" class="seg-btn" data-brt="25">NIGHT 25%</button>' +
        '</div>' +
        '<div class="row">' +
          '<button type="button" class="btn btn-sm wg-qc-caf" style="flex:1">CAFFEINE</button>' +
          '<button type="button" class="btn btn-sm btn-accent wg-qc-focus" style="flex:1">DEEP FOCUS</button>' +
        '</div>' +
      '</div>';

    global.DeskIcons.renderIcon(el.querySelector(".wg-qc-ic"), "lucide:gauge", 14);
    var dndEl = el.querySelector(".wg-qc-dnd");
    var outSel = el.querySelector(".wg-qc-out");
    var cafBtn = el.querySelector(".wg-qc-caf");

    function loadOutputs() {
      fetchJson("/api/audio/outputs").then(function (d) {
        if (!d || !Array.isArray(d.outputs)) return;
        outputs = d.outputs;
        outSel.innerHTML = "";
        outputs.forEach(function (o) {
          var opt = document.createElement("option");
          opt.value = o.id;
          opt.textContent = o.name;
          if (o.is_default) opt.selected = true;
          outSel.appendChild(opt);
        });
      }, function () {});
    }

    outSel.onchange = function () {
      fetchJson("/api/audio/outputs/default", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ device_id: outSel.value }),
      }).then(function (d) {
        app.toast(d && d.ok ? "خروجی صوتی تغییر کرد" : "خطا");
      }, function () {});
    };

    var brtBtns = el.querySelectorAll("[data-brt]");
    for (var i = 0; i < brtBtns.length; i++) {
      brtBtns[i].onclick = function () {
        var lvl = Number(this.dataset.brt);
        fetchJson("/api/system/brightness", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ level: lvl, target: "both" }),
        }).then(function () { app.toast("روشنایی " + lvl + "%"); }, function () {});
      };
    }

    cafBtn.onclick = function () {
      var cur = !!(app.state && app.state.power && app.state.power.caffeine);
      fetchJson("/api/system/caffeine", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !cur }),
      }).catch(function () {});
    };

    el.querySelector(".wg-qc-focus").onclick = function () {
      fetchJson("/api/system/focus-mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mute_distractions: true }),
      }).then(function () { app.toast("حالت تمرکز فعال شد"); }, function () {});
    };

    loadOutputs();

    function render(a) {
      if (!a.state) return;
      var pw = a.state.power || {};
      var dnd = pw.dnd || {};
      dndEl.textContent = dnd.dnd_active ? "DND ON" : "DND OFF";
      dndEl.className = "pill en-micro wg-qc-dnd" + (dnd.dnd_active ? " badge-warn" : "");
      cafBtn.classList.toggle("btn-ok", !!pw.caffeine);
      cafBtn.textContent = pw.caffeine ? "CAFFEINE ON" : "CAFFEINE OFF";
    }

    return {
      render: render,
      tickClock: function () {},
      onFFT: function () {},
      onActivate: function (a) { loadOutputs(); render(a); },
      onDeactivate: function () {},
      dispose: function () {},
    };
  }

  /* 12. Git Radar & Jalali Deadlines Widget */
  function createGitDeadlines(el, app) {
    el.innerHTML =
      '<div class="wg-card wg-gitdl">' +
        '<div class="section-title" style="margin:0"><span class="ds-icon wg-gd-ic"></span> <bdi dir="ltr">GIT RADAR</bdi></div>' +
        '<div class="wg-git-list" dir="ltr"></div>' +
        '<div class="section-title" style="margin-top:6px;margin-bottom:0"><bdi dir="ltr">DEADLINES</bdi></div>' +
        '<div class="wg-dl-list"></div>' +
      '</div>';

    global.DeskIcons.renderIcon(el.querySelector(".wg-gd-ic"), "lucide:git-branch", 14);
    var gitList = el.querySelector(".wg-git-list");
    var dlList = el.querySelector(".wg-dl-list");

    function render(a) {
      if (!a.state) return;
      var repos = ((a.state.git && a.state.git.repos) || []).slice(0, 4);
      gitList.innerHTML = "";
      if (!repos.length) {
        gitList.innerHTML = '<div class="muted" style="font-size:10px">No repos detected</div>';
      } else {
        repos.forEach(function (r) {
          var row = document.createElement("div");
          row.className = "git-row";
          var name = document.createElement("span");
          name.className = "git-name mono";
          name.textContent = r.name + " · " + r.branch;
          var badge = document.createElement("span");
          badge.className = "badge" + (r.total_changes > 0 ? " warn" : " ok");
          badge.textContent = r.total_changes > 0 ? ("*" + r.total_changes) : "clean";
          row.appendChild(name);
          row.appendChild(badge);
          gitList.appendChild(row);
        });
      }

      var items = (a.state.deadlines || []).slice(0, 3);
      dlList.innerHTML = "";
      if (!items.length) {
        dlList.innerHTML = '<div class="muted" style="font-size:10px">ددلاینی ثبت نشده</div>';
      } else {
        items.forEach(function (it) {
          var row = document.createElement("div");
          row.className = "dl-row";
          var title = document.createElement("span");
          title.className = "dl-title";
          title.textContent = it.title;
          var tag = document.createElement("bdi");
          tag.dir = "ltr";
          tag.className = "badge num-slot " + (it.expired ? "danger" : (it.urgency === "danger" ? "danger" : (it.urgency === "warn" ? "warn" : "ok")));
          tag.textContent = it.expired ? "EXPIRED" : (it.formatted || it.target_jalali);
          row.appendChild(title);
          row.appendChild(tag);
          dlList.appendChild(row);
        });
      }
    }

    return {
      render: render,
      tickClock: function () {},
      onFFT: function () {},
      onActivate: render,
      onDeactivate: function () {},
      dispose: function () {},
    };
  }

  /* 13. Optional Remote GPU Node Widget (strictly hidden when idle) */
  function createRemoteGpuNode(el, app) {
    el.innerHTML =
      '<div class="wg-card wg-remote-node hidden">' +
        '<div class="row-between">' +
          '<span class="section-title" style="margin:0"><span class="ds-icon wg-rn-ic"></span> <bdi dir="ltr">REMOTE GPU NODE</bdi></span>' +
          '<div class="row">' +
            '<button type="button" class="btn btn-sm wg-rn-chk">بررسی</button>' +
            '<button type="button" class="btn btn-sm wg-rn-dis">بستن</button>' +
          '</div>' +
        '</div>' +
        '<div class="wg-rn-st" style="font-size:11px;color:var(--text-secondary)"></div>' +
        '<pre class="remote-node-output wg-rn-out"></pre>' +
      '</div>';

    global.DeskIcons.renderIcon(el.querySelector(".wg-rn-ic"), "lucide:server", 14);
    var card = el.querySelector(".wg-remote-node");
    var stEl = el.querySelector(".wg-rn-st");
    var outEl = el.querySelector(".wg-rn-out");

    el.querySelector(".wg-rn-chk").onclick = function () {
      fetchJson("/api/remote-node/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      }).then(function (d) {
        if (d && app.state) app.state.remote_node = d;
        render(app);
      }, function () {});
    };
    el.querySelector(".wg-rn-dis").onclick = function () {
      fetchJson("/api/remote-node/dismiss", { method: "POST" }).catch(function () {});
    };

    function render(a) {
      if (!a.state) return;
      var rn = a.state.remote_node || {};
      var show = !!rn.visible;
      card.classList.toggle("hidden", !show);
      if (!show) return;
      stEl.textContent = rn.checking ? "در حال بررسی..." : (rn.active_job ? ("کار فعال: " + rn.active_job.job_name) : (rn.ok === true ? "لینک سالم" : (rn.ok === false ? "عدم اتصال" : "آماده")));
      outEl.textContent = rn.output || "";
    }

    return {
      render: render,
      tickClock: function () {},
      onFFT: function () {},
      onActivate: render,
      onDeactivate: function () {},
      dispose: function () {},
    };
  }

  var FACTORY = {
    live_wallpaper: createLiveWallpaper,
    audio_visualizer: createAudioVisualizer,
    music_player: createMusicPlayer,
    mini_deck: createMiniDeck,
    antigravity_cmd: createAntigravityCmd,
    system_telemetry: createSystemTelemetry,
    clock_jalali: createClockJalali,
    pomodoro: createPomodoro,
    clipboard_notes: createClipboardNotes,
    weather_aqi: createWeatherAqi,
    quick_controls: createQuickControls,
    git_deadlines: createGitDeadlines,
    remote_gpu_node: createRemoteGpuNode,
  };

  function mountWidget(id, container, app, opts) {
    if (!container) return noopHandle();
    var fn = FACTORY[id];
    if (!fn) {
      container.innerHTML = "";
      var fb = document.createElement("div");
      fb.className = "wg-card muted";
      fb.textContent = String(id || "widget");
      container.appendChild(fb);
      return noopHandle();
    }
    var handle = fn(container, app, opts || {});
    if (handle.render) handle.render(app);
    return handle;
  }

  global.J5Widgets = {
    mountWidget: mountWidget,
    bindKeycapHold: bindKeycapHold,
    ledStateForAction: ledStateForAction,
    listIds: function () { return Object.keys(FACTORY); },
  };
})(window);
