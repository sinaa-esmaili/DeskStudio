/* Ambient Live Wallpaper View (ES6-safe, in-place DOM, ordered widgets, double-tap pure mode) */
(function (global) {
  "use strict";

  var root = null;
  var videoEl = null;
  var imgEl = null;
  var canvasEl = null;
  var scrimEl = null;
  var topEl = null;
  var telPill = null;
  var telText = null;
  var telDot = null;
  var agPill = null;
  var agText = null;
  var agDot = null;
  var centerEl = null;
  var clkWd = null;
  var clkDigits = null;
  var clkDate = null;
  var bottomEl = null;
  var musicBar = null;
  var musicTitle = null;
  var musicArtist = null;
  var musicPlayBtn = null;
  var qaRow = null;
  var lastQaSig = "";
  var lastWpKey = "";
  var ambientRaf = 0;
  var ctx = null;
  var phase = 0;
  var lastDrawTs = 0;
  var hudMinimal = false;
  var wpCycleList = [];
  var isActive = false;
  var lastTapTs = 0;

  function rgbaStr(rgb, a) {
    var c = rgb || [245, 166, 35];
    return "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + a + ")";
  }

  function loadWpCycle() {
    var fn = global.DeskFetchWithTimeout || fetch;
    fn("/api/wallpapers?limit=40", null, 4500)
      .then(function (r) { return r.ok ? r.json() : { items: [] }; })
      .then(function (d) {
        wpCycleList = (d.items || []).filter(function (w) { return w.has_proxy || w.type === "image"; });
      }, function () {});
  }

  function releaseVideo() {
    if (!videoEl) return;
    try {
      videoEl.pause();
      videoEl.removeAttribute("src");
      videoEl.load();
    } catch (e) {}
  }

  function stopAmbientLoop() {
    if (ambientRaf) {
      cancelAnimationFrame(ambientRaf);
      ambientRaf = 0;
    }
  }

  function mount(el, app) {
    root = el;
    root.classList.add("no-pad");
    root.innerHTML =
      '<div class="ambient-root" id="amb-root" data-testid="ambient-view">' +
        '<video id="amb-video" class="ambient-video hidden" autoplay loop muted playsinline preload="metadata"></video>' +
        '<img id="amb-img" class="ambient-img hidden" alt="">' +
        '<canvas id="amb-canvas" class="ambient-canvas"></canvas>' +
        '<div id="amb-scrim" class="ambient-scrim"></div>' +
        '<div class="ambient-overlay">' +
          '<div id="amb-top" class="amb-top">' +
            '<div class="amb-top-left">' +
              '<div class="pill amb-tap" id="amb-tel-pill" data-go-view="monitor">' +
                '<span class="state-dot" id="amb-tel-dot"></span>' +
                '<bdi dir="ltr" class="mono num-slot" id="amb-tel-txt">CPU 0% · RAM 0%</bdi>' +
              '</div>' +
            '</div>' +
            '<div class="amb-top-right">' +
              '<div class="pill amb-tap" id="amb-ag-pill" data-go-view="monitor">' +
                '<span class="state-dot" id="amb-ag-dot"></span>' +
                '<bdi dir="ltr" class="en-micro" id="amb-ag-txt">AG · IDLE</bdi>' +
              '</div>' +
              '<button type="button" class="pill en-micro hud-toggle-btn" id="amb-viz-jump" aria-label="ویژوالایزر">VIZ</button>' +
              '<button type="button" class="pill hud-toggle-btn" id="amb-night-jump" aria-label="حالت شب"></button>' +
              '<button type="button" class="pill hud-toggle-btn" id="amb-wp-next" aria-label="تغییر والپیپر زنده"></button>' +
              '<button type="button" class="pill hud-toggle-btn" id="amb-hud-toggle" aria-label="مخفی‌سازی ویجت‌ها"></button>' +
            '</div>' +
          '</div>' +
          '<div id="amb-center" class="amb-center">' +
            '<div class="amb-weekday" id="amb-wd"></div>' +
            '<div class="amb-clock num-slot" id="amb-clock-digits">00:00</div>' +
            '<div class="amb-date" id="amb-date"></div>' +
          '</div>' +
          '<div id="amb-bottom" class="amb-bottom">' +
            '<div class="amb-music" id="amb-music-bar">' +
              '<div class="amb-music-meta" id="amb-music-open">' +
                '<div class="amb-track" id="amb-m-title">چیزی در حال پخش نیست</div>' +
                '<div class="amb-artist" id="amb-m-artist">مینی‌پلیر آماده</div>' +
              '</div>' +
              '<div class="amb-music-ctrls" dir="ltr">' +
                '<button type="button" class="btn btn-sm btn-icon" id="amb-m-play" aria-label="پخش یا مکث"></button>' +
                '<button type="button" class="btn btn-sm btn-icon" id="amb-m-next" aria-label="آهنگ بعدی"></button>' +
              '</div>' +
            '</div>' +
            '<div class="amb-qa-row" id="amb-qa-row"></div>' +
          '</div>' +
        '</div>' +
      '</div>';

    var ambRoot = root.querySelector("#amb-root");
    videoEl = root.querySelector("#amb-video");
    imgEl = root.querySelector("#amb-img");
    canvasEl = root.querySelector("#amb-canvas");
    scrimEl = root.querySelector("#amb-scrim");
    topEl = root.querySelector("#amb-top");
    telPill = root.querySelector("#amb-tel-pill");
    telText = root.querySelector("#amb-tel-txt");
    telDot = root.querySelector("#amb-tel-dot");
    agPill = root.querySelector("#amb-ag-pill");
    agText = root.querySelector("#amb-ag-txt");
    agDot = root.querySelector("#amb-ag-dot");
    centerEl = root.querySelector("#amb-center");
    clkWd = root.querySelector("#amb-wd");
    clkDigits = root.querySelector("#amb-clock-digits");
    clkDate = root.querySelector("#amb-date");
    bottomEl = root.querySelector("#amb-bottom");
    musicBar = root.querySelector("#amb-music-bar");
    musicTitle = root.querySelector("#amb-m-title");
    musicArtist = root.querySelector("#amb-m-artist");
    musicPlayBtn = root.querySelector("#amb-m-play");
    qaRow = root.querySelector("#amb-qa-row");

    global.DeskIcons.renderIcon(root.querySelector("#amb-night-jump"), "lucide:moon", 13);
    global.DeskIcons.renderIcon(root.querySelector("#amb-wp-next"), "lucide:image", 13);
    global.DeskIcons.renderIcon(root.querySelector("#amb-hud-toggle"), "lucide:eye", 13);
    global.DeskIcons.renderIcon(musicPlayBtn, "lucide:play", 16);
    global.DeskIcons.renderIcon(root.querySelector("#amb-m-next"), "lucide:skip-forward", 16);

    telPill.onclick = function () { app.go("monitor"); };
    agPill.onclick = function () { app.go("monitor"); };
    root.querySelector("#amb-viz-jump").onclick = function () { app.go("visualizer"); };
    root.querySelector("#amb-night-jump").onclick = function () { app.go("night"); };
    root.querySelector("#amb-wp-next").onclick = function () {
      var curWp = (app.state && app.state.profile && app.state.profile.wallpaper) || {};
      var choices = wpCycleList.concat([{ source: "oled", id: "", label: "مشکی خالص OLED", type: "none" }]);
      var curIdx = -1;
      for (var i = 0; i < choices.length; i++) {
        if ((choices[i].id || "") === (curWp.id || "")) { curIdx = i; break; }
      }
      var next = choices[(curIdx + 1) % choices.length];
      app.patchProfile({ wallpaper: { source: next.source, id: next.id, name: next.label, type: next.type } });
      app.toast(next.label);
    };
    root.querySelector("#amb-hud-toggle").onclick = function () {
      hudMinimal = !hudMinimal;
      global.DeskIcons.renderIcon(this, hudMinimal ? "lucide:layers" : "lucide:eye", 13);
      render(app);
    };
    root.querySelector("#amb-music-open").onclick = function () { app.go("music"); };
    musicPlayBtn.onclick = function () { app.mediaControl("play_pause"); };
    root.querySelector("#amb-m-next").onclick = function () { app.mediaControl("next"); };

    // Double-tap empty canvas -> pure wallpaper mode
    ambRoot.addEventListener("pointerdown", function (ev) {
      if (ev.target && ev.target.closest && ev.target.closest("button, a, input, [data-go-view], #amb-music-bar, .pill, .amb-qa-btn")) {
        return;
      }
      var now = Date.now();
      if (now - lastTapTs < 320) {
        lastTapTs = 0;
        hudMinimal = !hudMinimal;
        global.DeskIcons.renderIcon(root.querySelector("#amb-hud-toggle"), hudMinimal ? "lucide:layers" : "lucide:eye", 13);
        render(app);
      } else {
        lastTapTs = now;
      }
    });

    isActive = true;
    loadWpCycle();
    render(app);
    startAmbientLoop(app);
  }

  function startAmbientLoop(app) {
    stopAmbientLoop();
    if (!isActive || !canvasEl) return;
    function draw(now) {
      if (!isActive || !canvasEl || !root.classList.contains("active")) {
        ambientRaf = 0;
        return;
      }
      var wp = (app.state && app.state.active_wallpaper) || {};
      var oledStyle = (app.state && app.state.profile && app.state.profile.appearance && app.state.profile.appearance.oled_style) || "radar";
      if ((wp.type && wp.type !== "none") || oledStyle === "pure_black") {
        canvasEl.classList.add("hidden");
        ambientRaf = 0;
        return;
      }
      canvasEl.classList.remove("hidden");
      ambientRaf = requestAnimationFrame(draw);
      if (now - lastDrawTs < 66) return;
      lastDrawTs = now;

      var w = canvasEl.clientWidth || 588;
      var h = canvasEl.clientHeight || 360;
      if (canvasEl.width !== w || canvasEl.height !== h) {
        canvasEl.width = w;
        canvasEl.height = h;
      }
      if (!ctx) ctx = canvasEl.getContext("2d", { alpha: false });
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, w, h);
      phase += 0.025;
      var rgb = app.getAccentRgb ? app.getAccentRgb() : [245, 166, 35];
      var cx = w * 0.5;
      var cy = h * 0.5;
      var r = Math.min(w, h) * 0.38;
      if (oledStyle === "dot_matrix") {
        var count = 36;
        for (var i = 0; i < count; i++) {
          var ang = (i / count) * Math.PI * 2;
          var active = Math.abs(Math.sin(ang - phase)) > 0.92;
          ctx.fillStyle = active ? rgbaStr(rgb, 0.30) : "rgba(255,255,255,0.06)";
          ctx.beginPath();
          ctx.arc(cx + Math.cos(ang) * r, cy + Math.sin(ang) * r, active ? 2 : 1.2, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        ctx.strokeStyle = "rgba(255,255,255,0.045)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.68, phase, phase + Math.PI * 0.6);
        ctx.strokeStyle = rgbaStr(rgb, 0.22);
        ctx.stroke();
      }
    }
    ambientRaf = requestAnimationFrame(draw);
  }

  function widgetConfigMap(app) {
    var list = (app.state && app.state.profile && app.state.profile.ambient_widgets) || [];
    var map = {};
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      map[item.id] = { enabled: !!item.enabled, order: Number(item.order || (i + 1)) };
    }
    return map;
  }

  function updateWallpaper(app) {
    if (!videoEl || !isActive) return;
    var wp = (app.state && app.state.active_wallpaper) || {};
    var ap = (app.state && app.state.profile && app.state.profile.appearance) || {};
    var scrim = wp.scrim_opacity !== undefined && wp.scrim_opacity !== null ? Number(wp.scrim_opacity) / 100 : 0.42;
    scrimEl.style.opacity = String(Math.max(0, Math.min(0.85, scrim)));

    var oledStyle = ap.oled_style || "radar";
    var key = (wp.type || "none") + "|" + (wp.url || "") + "|" + oledStyle;
    if (key === lastWpKey) return;
    lastWpKey = key;

    if (wp.type === "video" && wp.url) {
      stopAmbientLoop();
      imgEl.classList.add("hidden");
      canvasEl.classList.add("hidden");
      videoEl.classList.remove("hidden");
      videoEl.src = wp.url;
      var p = videoEl.play();
      if (p && p.catch) p.catch(function () {});
    } else if (wp.type === "image" && wp.url) {
      stopAmbientLoop();
      releaseVideo();
      videoEl.classList.add("hidden");
      canvasEl.classList.add("hidden");
      imgEl.classList.remove("hidden");
      imgEl.src = wp.url;
    } else {
      releaseVideo();
      videoEl.classList.add("hidden");
      imgEl.classList.add("hidden");
      imgEl.removeAttribute("src");
      if (oledStyle === "pure_black") {
        stopAmbientLoop();
        canvasEl.classList.add("hidden");
      } else {
        canvasEl.classList.remove("hidden");
        startAmbientLoop(app);
      }
    }
  }

  function hasActiveVideo() {
    return !!(videoEl && !videoEl.classList.contains("hidden") && videoEl.getAttribute("src"));
  }

  function render(app) {
    if (!root || !app.state) return;
    updateWallpaper(app);

    var st = app.state;
    var tel = st.telemetry || {};
    var net = tel.network || {};
    var media = st.media || {};
    var ag = st.antigravity || {};
    var ap = (st.profile && st.profile.appearance) || {};
    var wmap = widgetConfigMap(app);
    var clk = global.DeskJalali.formatClock(new Date(), ap);

    var telOn = !wmap.telemetry || wmap.telemetry.enabled;
    var agOn = !wmap.antigravity || wmap.antigravity.enabled;
    var clkOn = !wmap.clock || wmap.clock.enabled;
    var musOn = !wmap.music || wmap.music.enabled;
    var qaOn = !wmap.quick_actions || wmap.quick_actions.enabled;

    topEl.classList.toggle("hidden", hudMinimal);
    centerEl.classList.toggle("hidden", hudMinimal || !clkOn);
    bottomEl.classList.toggle("hidden", hudMinimal || (!musOn && !qaOn));

    // Telemetry pill
    telPill.classList.toggle("hidden", !telOn);
    if (telOn) {
      var cpu = Math.round(tel.cpu_percent || 0);
      var ram = Math.round(tel.ram_percent || 0);
      var ping = (net.router_ping_ms !== null && net.router_ping_ms !== undefined) ? (Math.round(net.router_ping_ms) + "ms") : "--";
      telDot.className = "state-dot " + (net.vpn_active ? "ok" : "danger");
      telText.textContent = "CPU " + cpu + "% · RAM " + ram + "% · " + ping;
    }

    // Antigravity pill
    agPill.classList.toggle("hidden", !agOn);
    if (agOn) {
      var agState = ag.state || "idle";
      agDot.className = "state-dot " + (agState === "done" ? "ok" : agState === "error" ? "danger" : agState === "waiting" ? "warn" : agState === "working" ? "accent" : "");
      var agMap = { idle: "IDLE", working: "RUN", waiting: "WAIT", done: "DONE", error: "ERR" };
      agText.textContent = "AG · " + (agMap[agState] || agState.toUpperCase());
    }

    // Clock
    clkWd.textContent = clk.weekdayEn;
    clkDigits.textContent = clk.time;
    clkDate.textContent = clk.jalaliHuman;

    // Respect widget order for bottom music vs quick_actions
    if (wmap.music && wmap.quick_actions) {
      musicBar.style.order = String(wmap.music.order);
      qaRow.style.order = String(wmap.quick_actions.order);
    }

    // Music bar
    musicBar.classList.toggle("hidden", !musOn);
    if (musOn) {
      musicTitle.textContent = media.title || "چیزی در حال پخش نیست";
      musicArtist.textContent = media.artist || (media.status === "playing" ? "در حال پخش" : "مینی‌پلیر آماده");
      global.DeskIcons.renderIcon(musicPlayBtn, media.status === "playing" ? "lucide:pause" : "lucide:play", 16);
    }

    // Quick actions (in-place mount once per signature, patch LEDs every tick)
    qaRow.classList.toggle("hidden", !qaOn);
    var qas = ((st.profile && st.profile.ambient_quick_actions) || []).slice(0, 4);
    var qaSig = qas.map(function (q) { return q.id + ":" + q.label + ":" + q.icon + ":" + q.action + ":" + q.target; }).join("|");
    if (qaSig !== lastQaSig) {
      lastQaSig = qaSig;
      qaRow.innerHTML = "";
      qas.forEach(function (qa) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "amb-qa-btn";
        btn.dataset.qaId = qa.id || "";
        var led = document.createElement("span");
        led.className = "key-led";
        btn.appendChild(led);
        btn.appendChild(global.DeskIcons.iconSpan(qa.icon || "lucide:zap", 14));
        var lbl = document.createElement("span");
        lbl.className = "en-micro";
        lbl.textContent = qa.label || "ACT";
        btn.appendChild(lbl);
        var holdFill = document.createElement("span");
        holdFill.className = "keycap-hold-fill";
        btn.appendChild(holdFill);
        if (global.J5Widgets && global.J5Widgets.bindKeycapHold) {
          global.J5Widgets.bindKeycapHold(btn, qa, app);
        } else {
          btn.onclick = function () { app.runMacro(qa.action, qa.target, qa.label); };
        }
        qaRow.appendChild(btn);
      });
    }
    var qaBtns = qaRow.querySelectorAll(".amb-qa-btn");
    for (var i = 0; i < qaBtns.length && i < qas.length; i++) {
      var ledEl = qaBtns[i].querySelector(".key-led");
      if (ledEl && global.J5Widgets && global.J5Widgets.ledStateForAction) {
        var cls = global.J5Widgets.ledStateForAction(qas[i], st);
        ledEl.className = "key-led" + (cls ? " on " + cls : "");
      }
    }
  }

  function tickClock(app) {
    if (!isActive || !root || !root.classList.contains("active")) return;
    if (!clkDigits) return;
    var ap = (app.state && app.state.profile && app.state.profile.appearance) || {};
    clkDigits.textContent = global.DeskJalali.formatClock(new Date(), ap).time;
  }

  function onActivate(app) {
    isActive = true;
    lastWpKey = "";
    if (!wpCycleList.length) loadWpCycle();
    updateWallpaper(app);
    render(app);
    startAmbientLoop(app);
  }

  function onDeactivate() {
    isActive = false;
    stopAmbientLoop();
    releaseVideo();
    lastWpKey = "";
  }

  global.J5Views = global.J5Views || {};
  global.J5Views.ambient = {
    mount: mount,
    render: render,
    tickClock: tickClock,
    onActivate: onActivate,
    onDeactivate: onDeactivate,
    hasActiveVideo: hasActiveVideo,
    onReconnect: loadWpCycle,
  };
})(window);
