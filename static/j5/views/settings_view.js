/* On-Device Quick Settings + 10 Skins + Dual Fonts + 24 Viz + Automation + Hardware Diagnostics */
(function (global) {
  "use strict";

  var root = null;
  var fontsCache = [];
  var displayFontsCache = [];
  var wallpapersCache = [];
  var outputsCache = [];

  function fetchJson(url, opts) {
    var fn = global.DeskFetchWithTimeout || fetch;
    return fn(url, opts, 4500).then(function (r) { return r.ok ? r.json() : null; });
  }

  function loadCaches(app) {
    fetchJson("/api/fonts?limit=40").then(function (d) {
      if (!d) return;
      fontsCache = d.curated || [];
      displayFontsCache = d.curated_display || [];
      render(app);
    }, function () {});

    fetchJson("/api/wallpapers?limit=40").then(function (d) {
      if (!d) return;
      wallpapersCache = (d.items || []).filter(function (w) { return w.has_proxy || w.type === "image"; });
      render(app);
    }, function () {});

    fetchJson("/api/audio/outputs").then(function (d) {
      if (!d) return;
      outputsCache = d.outputs || [];
      render(app);
    }, function () {});
  }

  function mount(el, app) {
    root = el;
    root.innerHTML =
      '<div class="settings-layout" data-testid="settings-view">' +
        '<div class="card col">' +
          '<div class="section-title"><span class="ds-icon" id="ic-set-skin"></span> 10 تم سخت‌افزاری</div>' +
          '<div class="accent-row" id="set-skins"></div>' +
          '<div class="row-between" style="margin-top:4px">' +
            '<span style="font-size:11px">رنگ پویای کاور آهنگ</span>' +
            '<button type="button" class="btn btn-sm" id="set-art-accent">خاموش</button>' +
          '</div>' +
        '</div>' +

        '<div class="card col">' +
          '<div class="section-title"><span class="ds-icon" id="ic-set-font"></span> فونت فارسی و انگلیسی</div>' +
          '<select id="set-font" class="ag-input" style="width:100%"></select>' +
          '<select id="set-display-font" class="ag-input" style="width:100%" dir="ltr"></select>' +
          '<select id="set-viz" class="ag-input" style="width:100%" dir="ltr"></select>' +
          '<select id="set-wallpaper" class="ag-input" style="width:100%"></select>' +
        '</div>' +

        '<div class="card col">' +
          '<div class="section-title"><span class="ds-icon" id="ic-set-pwr"></span> صدا و نمایشگر ویندوز</div>' +
          '<select id="set-audio-out" class="ag-input" style="width:100%" dir="ltr"></select>' +
          '<div class="seg-row" dir="ltr">' +
            '<button type="button" class="seg-btn" data-set-brt="100">DAY 100%</button>' +
            '<button type="button" class="seg-btn" data-set-brt="65">DESK 65%</button>' +
            '<button type="button" class="seg-btn" data-set-brt="25">NIGHT 25%</button>' +
          '</div>' +
          '<div class="row-between">' +
            '<span style="font-size:11px">بیدار نگه داشتن ویندوز (Caffeine)</span>' +
            '<button type="button" class="btn btn-sm" id="set-caffeine">خاموش</button>' +
          '</div>' +
        '</div>' +

        '<div class="card col">' +
          '<div class="section-title"><span class="ds-icon" id="ic-set-auto"></span> اتوماسیون هوشمند</div>' +
          '<div class="row-between"><span style="font-size:11px">رفتن خودکار به VIZ با پخش</span><button type="button" class="btn btn-sm" id="set-auto-viz">خاموش</button></div>' +
          '<div class="row-between"><span style="font-size:11px">رفتن خودکار به SYS با هشدار AG</span><button type="button" class="btn btn-sm" id="set-auto-ag">فعال</button></div>' +
          '<div class="row-between"><span style="font-size:11px">سوییچ خودکار صفحه دک با برنامه</span><button type="button" class="btn btn-sm" id="set-auto-app">خاموش</button></div>' +
          '<div class="row-between"><span style="font-size:11px">زمان‌بندی حالت شب (StandBy)</span><button type="button" class="btn btn-sm" id="set-auto-night">خاموش</button></div>' +
          '<div class="row-between"><span style="font-size:11px">StandBy با بیکاری PC</span>' +
            '<select id="set-pc-idle" class="ag-input" style="max-width:110px">' +
              '<option value="0">خاموش</option>' +
              '<option value="300">۵ دقیقه</option>' +
              '<option value="600">۱۰ دقیقه</option>' +
              '<option value="1200">۲۰ دقیقه</option>' +
            '</select>' +
          '</div>' +
        '</div>' +

        '<div class="card col">' +
          '<div class="row-between">' +
            '<span class="section-title" style="margin:0"><span class="ds-icon" id="ic-set-dim"></span> محافظ AMOLED و کاهش نور</span>' +
            '<span class="mono num-slot" id="set-dim-val">0%</span>' +
          '</div>' +
          '<input type="range" min="0" max="80" value="0" class="vol-slider" style="width:100%" id="set-dim">' +
          '<div class="seg-row" id="set-orient"></div>' +
          '<div class="row-between"><span style="font-size:11px">جابه‌جایی پیکسل</span><button type="button" class="btn btn-sm" id="set-pshift">فعال</button></div>' +
          '<div class="row-between"><span style="font-size:11px">صدای کلیک لمسی</span><button type="button" class="btn btn-sm" id="set-tactile">فعال</button></div>' +
          '<div class="row-between"><span style="font-size:11px">صدای هشدار Antigravity</span><button type="button" class="btn btn-sm" id="set-alert">فعال</button></div>' +
          '<div class="row">' +
            '<button type="button" class="btn btn-sm" style="flex:1" id="set-fullscreen">تمام‌صفحه</button>' +
            '<button type="button" class="btn btn-sm" style="flex:1" id="set-test-alert">تست هشدار</button>' +
          '</div>' +
        '</div>' +

        '<div class="card col">' +
          '<div class="section-title"><span class="ds-icon" id="ic-set-diag"></span> <bdi dir="ltr">HARDWARE DIAGNOSTICS</bdi></div>' +
          '<div class="diag-grid" dir="ltr">' +
            '<div class="diag-cell"><span class="micro-lbl">FPS</span><span class="mono num-slot" id="diag-fps">--</span></div>' +
            '<div class="diag-cell"><span class="micro-lbl">WS RTT</span><span class="mono num-slot" id="diag-rtt">-- ms</span></div>' +
            '<div class="diag-cell"><span class="micro-lbl">WAKELOCK</span><span class="mono" id="diag-wl">Idle</span></div>' +
            '<div class="diag-cell"><span class="micro-lbl">WASAPI</span><span class="mono" id="diag-aud">--</span></div>' +
          '</div>' +
          '<div class="row" dir="ltr">' +
            '<button type="button" class="btn btn-sm" style="flex:1" id="diag-reconnect">RECONNECT</button>' +
            '<button type="button" class="btn btn-sm" style="flex:1" id="diag-rebind">REBIND AUDIO</button>' +
          '</div>' +
        '</div>' +
      '</div>';

    global.DeskIcons.renderIcon(root.querySelector("#ic-set-skin"), "lucide:palette", 14);
    global.DeskIcons.renderIcon(root.querySelector("#ic-set-font"), "lucide:type", 14);
    global.DeskIcons.renderIcon(root.querySelector("#ic-set-pwr"), "lucide:sun-medium", 14);
    global.DeskIcons.renderIcon(root.querySelector("#ic-set-auto"), "lucide:zap", 14);
    global.DeskIcons.renderIcon(root.querySelector("#ic-set-dim"), "lucide:shield", 14);
    global.DeskIcons.renderIcon(root.querySelector("#ic-set-diag"), "lucide:gauge", 14);

    root.querySelector("#set-font").onchange = function (ev) {
      app.patchProfile({ appearance: { font_id: ev.target.value } });
    };
    root.querySelector("#set-display-font").onchange = function (ev) {
      app.patchProfile({ appearance: { display_font_id: ev.target.value } });
    };
    root.querySelector("#set-viz").onchange = function (ev) {
      app.patchProfile({ appearance: { visualizer_style: ev.target.value } });
    };
    root.querySelector("#set-wallpaper").onchange = function (ev) {
      var val = ev.target.value;
      if (!val || val === "oled") {
        app.patchProfile({ wallpaper: { source: "oled", id: "", name: "مشکی خالص OLED", type: "none" } });
        return;
      }
      var item = wallpapersCache.find(function (w) { return w.id === val; });
      if (item) {
        app.patchProfile({ wallpaper: { source: item.source, id: item.id, name: item.label, type: item.type } });
      }
    };
    root.querySelector("#set-audio-out").onchange = function (ev) {
      fetchJson("/api/audio/outputs/default", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ device_id: ev.target.value }),
      }).then(function (d) { app.toast(d && d.ok ? "خروجی صوتی تغییر کرد" : "خطا"); }, function () {});
    };

    root.querySelectorAll("[data-set-brt]").forEach(function (b) {
      b.onclick = function () {
        var lvl = Number(b.dataset.setBrt);
        fetchJson("/api/system/brightness", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ level: lvl, target: "both" }),
        }).then(function () { app.toast("روشنایی " + lvl + "%"); }, function () {});
      };
    });

    root.querySelector("#set-caffeine").onclick = function () {
      var cur = !!(app.state && app.state.power && app.state.power.caffeine);
      fetchJson("/api/system/caffeine", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !cur }),
      }).catch(function () {});
    };

    root.querySelector("#set-art-accent").onclick = function () {
      var cur = !!(app.state && app.state.profile && app.state.profile.appearance && app.state.profile.appearance.dynamic_art_accent);
      app.patchProfile({ appearance: { dynamic_art_accent: !cur } });
    };

    function bindAutoToggle(id, key) {
      root.querySelector(id).onclick = function () {
        var auto = (app.state && app.state.profile && app.state.profile.automation) || {};
        var patch = {};
        patch[key] = !auto[key];
        app.patchProfile({ automation: patch });
      };
    }
    bindAutoToggle("#set-auto-viz", "auto_viz_on_music");
    bindAutoToggle("#set-auto-ag", "auto_ag_on_alert");
    bindAutoToggle("#set-auto-app", "app_auto_switch");

    root.querySelector("#set-auto-night").onclick = function () {
      var ns = (app.state && app.state.profile && app.state.profile.automation && app.state.profile.automation.night_schedule) || {};
      app.patchProfile({ automation: { night_schedule: { enabled: !ns.enabled, start: ns.start || "23:30", end: ns.end || "07:00" } } });
    };
    root.querySelector("#set-pc-idle").onchange = function (ev) {
      app.patchProfile({ automation: { pc_idle_standby_sec: Number(ev.target.value) } });
    };

    var dimEl = root.querySelector("#set-dim");
    dimEl.oninput = function () {
      root.querySelector("#set-dim-val").textContent = dimEl.value + "%";
      document.querySelector("#dim-overlay").style.opacity = String(Number(dimEl.value) / 100);
    };
    dimEl.onchange = function () {
      app.patchProfile({ appearance: { dim_level: Number(dimEl.value) } });
    };

    root.querySelector("#set-pshift").onclick = function () {
      var cur = !!(app.state.profile && app.state.profile.appearance && app.state.profile.appearance.pixel_shift);
      app.patchProfile({ appearance: { pixel_shift: !cur } });
    };
    root.querySelector("#set-tactile").onclick = function () {
      var cur = !!(app.state.profile && app.state.profile.appearance && app.state.profile.appearance.tactile_sound);
      app.patchProfile({ appearance: { tactile_sound: !cur } });
    };
    root.querySelector("#set-alert").onclick = function () {
      var cur = !!(app.state.profile && app.state.profile.appearance && app.state.profile.appearance.alert_sound);
      app.patchProfile({ appearance: { alert_sound: !cur } });
    };
    root.querySelector("#set-fullscreen").onclick = function () { app.toggleFullscreen(); };
    root.querySelector("#set-test-alert").onclick = function () { app.testAlert(); };

    root.querySelector("#diag-reconnect").onclick = function () {
      if (app.ws && app.ws.reconnectNow) app.ws.reconnectNow();
      app.toast("در حال اتصال مجدد...");
    };
    root.querySelector("#diag-rebind").onclick = function () {
      fetchJson("/api/audio/rebind", { method: "POST" }).then(function () {
        app.toast("WASAPI دوباره متصل شد");
      }, function () { app.toast("خطا در اتصال مجدد صدا"); });
    };

    loadCaches(app);
    render(app);
  }

  function renderToggle(btn, flag) {
    if (!btn) return;
    btn.textContent = flag ? "فعال" : "خاموش";
    btn.classList.toggle("btn-ok", !!flag);
  }

  function render(app) {
    if (!root || !app.state) return;
    var ap = (app.state.profile && app.state.profile.appearance) || {};
    var auto = (app.state.profile && app.state.profile.automation) || {};
    var skins = app.state.theme_skins || {};

    // 10 Theme Skins
    var skinRow = root.querySelector("#set-skins");
    if (skinRow) {
      skinRow.innerHTML = "";
      Object.keys(skins).forEach(function (key) {
        var sk = skins[key];
        var chip = document.createElement("button");
        chip.type = "button";
        chip.className = "accent-chip" + (ap.theme === key ? " active" : "");
        var sw = document.createElement("span");
        sw.className = "accent-swatch";
        sw.style.background = /^#[0-9A-Fa-f]{6}$/.test(sk.accent || "") ? sk.accent : "#F5A623";
        var lbl = document.createElement("span");
        lbl.className = "en-micro";
        lbl.textContent = sk.label;
        chip.appendChild(sw);
        chip.appendChild(lbl);
        chip.onclick = function () {
          app.patchProfile({ appearance: { theme: key, custom_accent_hex: "" } });
        };
        skinRow.appendChild(chip);
      });
    }

    renderToggle(root.querySelector("#set-art-accent"), !!ap.dynamic_art_accent);

    // Persian UI fonts
    var fontSel = root.querySelector("#set-font");
    if (fontsCache.length && fontSel.options.length !== fontsCache.length) {
      fontSel.innerHTML = "";
      fontsCache.forEach(function (f) {
        var opt = document.createElement("option");
        opt.value = f.id;
        opt.textContent = f.label;
        fontSel.appendChild(opt);
      });
    }
    if (ap.font_id) fontSel.value = ap.font_id;

    // 12 English display fonts
    var dispSel = root.querySelector("#set-display-font");
    if (displayFontsCache.length && dispSel.options.length !== displayFontsCache.length) {
      dispSel.innerHTML = "";
      displayFontsCache.forEach(function (f) {
        var opt = document.createElement("option");
        opt.value = f.id;
        opt.textContent = f.label;
        dispSel.appendChild(opt);
      });
    }
    if (ap.display_font_id) dispSel.value = ap.display_font_id;

    // 24 Visualizer modes
    var vizSel = root.querySelector("#set-viz");
    var vizModes = app.state.visualizer_modes || [];
    if (vizModes.length && vizSel.options.length !== vizModes.length) {
      vizSel.innerHTML = "";
      vizModes.forEach(function (m) {
        var opt = document.createElement("option");
        opt.value = m.id;
        opt.textContent = m.label;
        vizSel.appendChild(opt);
      });
    }
    var effViz = global.DeskViz && global.DeskViz.resolveModeId
      ? global.DeskViz.resolveModeId(ap.visualizer_style || "equalizer_cols")
      : (ap.visualizer_style || "equalizer_cols");
    vizSel.value = effViz;

    // Wallpapers
    var wpSel = root.querySelector("#set-wallpaper");
    var expectedWp = 1 + wallpapersCache.length;
    if (wpSel.options.length !== expectedWp) {
      wpSel.innerHTML = "";
      var o0 = document.createElement("option");
      o0.value = "oled";
      o0.textContent = "مشکی خالص OLED";
      wpSel.appendChild(o0);
      wallpapersCache.forEach(function (w) {
        var opt = document.createElement("option");
        opt.value = w.id;
        opt.textContent = w.label;
        wpSel.appendChild(opt);
      });
    }
    var curWp = (app.state.profile && app.state.profile.wallpaper) || {};
    wpSel.value = (curWp.source === "oled" || !curWp.id) ? "oled" : curWp.id;

    // Audio Outputs
    var outSel = root.querySelector("#set-audio-out");
    if (outputsCache.length && outSel.options.length !== outputsCache.length) {
      outSel.innerHTML = "";
      outputsCache.forEach(function (o) {
        var opt = document.createElement("option");
        opt.value = o.id;
        opt.textContent = o.name;
        if (o.is_default) opt.selected = true;
        outSel.appendChild(opt);
      });
    }

    renderToggle(root.querySelector("#set-caffeine"), !!(app.state.power && app.state.power.caffeine));
    renderToggle(root.querySelector("#set-auto-viz"), !!auto.auto_viz_on_music);
    renderToggle(root.querySelector("#set-auto-ag"), !!auto.auto_ag_on_alert);
    renderToggle(root.querySelector("#set-auto-app"), !!auto.app_auto_switch);
    renderToggle(root.querySelector("#set-auto-night"), !!(auto.night_schedule && auto.night_schedule.enabled));
    var idleSel = root.querySelector("#set-pc-idle");
    if (idleSel) idleSel.value = String(auto.pc_idle_standby_sec || 0);

    var dim = Number(ap.dim_level || 0);
    var dimEl = root.querySelector("#set-dim");
    if (document.activeElement !== dimEl) dimEl.value = String(dim);
    root.querySelector("#set-dim-val").textContent = dim + "%";

    var orients = [
      { id: "off", label: "خاموش" },
      { id: "portrait", label: "عمودی" },
      { id: "landscape-home-right", label: "راست" },
      { id: "landscape-home-left", label: "چپ" },
    ];
    var orientRow = root.querySelector("#set-orient");
    orientRow.innerHTML = "";
    orients.forEach(function (o) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "seg-btn" + (ap.burnin_orientation === o.id ? " active" : "");
      b.textContent = o.label;
      b.onclick = function () { app.patchProfile({ appearance: { burnin_orientation: o.id } }); };
      orientRow.appendChild(b);
    });

    renderToggle(root.querySelector("#set-pshift"), !!ap.pixel_shift);
    renderToggle(root.querySelector("#set-tactile"), ap.tactile_sound !== false);
    renderToggle(root.querySelector("#set-alert"), !!ap.alert_sound);

    // Hardware Diagnostics Bar
    var fps = (global.J5Views && global.J5Views.visualizer && global.J5Views.visualizer.getFpsEstimate)
      ? global.J5Views.visualizer.getFpsEstimate()
      : 60;
    root.querySelector("#diag-fps").textContent = fps > 0 ? String(fps) : "--";
    var rtt = app.ws && app.ws.rttMs !== null && app.ws.rttMs !== undefined ? (app.ws.rttMs + " ms") : "-- ms";
    root.querySelector("#diag-rtt").textContent = rtt;
    root.querySelector("#diag-wl").textContent = app.getWakeLockMode ? app.getWakeLockMode() : "Idle";
    var aud = app.state.audio || {};
    root.querySelector("#diag-aud").textContent = aud.device ? String(aud.device).slice(0, 20) : (aud.available ? "Ready" : "Off");
  }

  global.J5Views = global.J5Views || {};
  global.J5Views.settings = {
    mount: mount,
    render: render,
    onActivate: function (app) { loadCaches(app); render(app); },
    onReconnect: loadCaches,
  };
})(window);
