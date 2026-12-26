/* System Telemetry, Disk Pills, Weather/Git Strip, Antigravity Cmd & Optional Remote GPU Node */
(function (global) {
  "use strict";

  var root = null;
  var cpuHistory = [];
  var sparkCanvas = null;
  var sparkCtx = null;
  var coreEls = [];
  var lastDiskSig = "";

  function rgbaStr(rgb, a) {
    var c = rgb || [245, 166, 35];
    return "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + a + ")";
  }

  function fetchJson(url, opts) {
    var fn = global.DeskFetchWithTimeout || fetch;
    return fn(url, opts, 4500).then(function (r) { return r.ok ? r.json() : null; });
  }

  function mount(el, app) {
    root = el;
    root.innerHTML =
      '<div class="mon-layout" data-testid="monitor-view">' +
        '<div class="mon-col-left">' +
          '<div class="card col">' +
            '<div class="row-between">' +
              '<span class="section-title" style="margin:0"><span class="ds-icon" id="ic-cpu"></span> وضعیت سیستم</span>' +
              '<bdi dir="ltr" class="mono" style="font-size:10px;color:var(--text-muted)" id="mon-ip"></bdi>' +
            '</div>' +
            '<div class="stat-grid">' +
              '<div><span class="micro-lbl">CPU</span><div class="stat-val num-slot" id="mon-cpu">0%</div><div class="meter" id="mon-cpu-bar"><i></i></div></div>' +
              '<div><span class="micro-lbl">RAM</span><div class="stat-val num-slot" id="mon-ram">0%</div><div class="meter" id="mon-ram-bar"><i></i></div></div>' +
            '</div>' +
            '<canvas id="mon-spark" class="sparkline-canvas"></canvas>' +
            '<div id="mon-cores" class="core-bars"></div>' +
            '<div class="disk-pills" id="mon-disk-pills" dir="ltr" data-testid="disk-pills"></div>' +
            '<div class="row-between mon-meta-line">' +
              '<span style="font-size:10px;color:var(--text-secondary)">سطل: <bdi dir="ltr" class="mono" id="mon-bin">0 · 0 GB</bdi></span>' +
              '<span class="pill"><span class="state-dot" id="mon-vpn-dot"></span><bdi dir="ltr" id="mon-vpn-txt">--</bdi></span>' +
            '</div>' +
          '</div>' +

          '<div class="card col mon-net-card">' +
            '<div class="stat-grid" dir="ltr">' +
              '<div class="mono num-slot" style="font-size:10.5px">↓ <span id="mon-down">0</span> KB/s</div>' +
              '<div class="mono num-slot" style="font-size:10.5px">↑ <span id="mon-up">0</span> KB/s</div>' +
              '<div style="font-size:10.5px">GW <bdi class="mono num-slot" id="mon-rping">--</bdi></div>' +
              '<div style="font-size:10.5px">EXT <bdi class="mono num-slot" id="mon-eping">--</bdi></div>' +
            '</div>' +
            '<div class="mon-wx-git" dir="ltr">' +
              '<span class="pill en-micro" id="mon-wx-pill">WX --°C · AQI --</span>' +
              '<span class="pill en-micro" id="mon-git-pill">GIT --</span>' +
            '</div>' +
          '</div>' +
        '</div>' +

        '<div class="mon-col-right">' +
          '<div class="card col">' +
            '<div class="row-between">' +
              '<span class="section-title" style="margin:0"><span class="ds-icon" id="ic-ag"></span> فرمان <bdi dir="ltr">Antigravity</bdi></span>' +
              '<span class="pill"><span class="state-dot" id="ag-dot"></span><bdi dir="ltr" class="en-micro" id="ag-state">IDLE</bdi></span>' +
            '</div>' +
            '<div class="ag-msg" id="ag-msg">آماده دریافت فرمان</div>' +
            '<div id="mon-active-win" class="ag-rec-item"></div>' +
            '<div id="ag-recent" class="ag-recent"></div>' +
            '<div class="ag-btn-row" dir="ltr">' +
              '<button type="button" class="btn btn-ok btn-sm" style="flex:1" id="ag-enter">Enter</button>' +
              '<button type="button" class="btn btn-sm" style="flex:1" id="ag-ctrlenter">Ctrl+Enter</button>' +
              '<button type="button" class="btn btn-danger btn-sm" style="flex:1" id="ag-esc">Esc</button>' +
            '</div>' +
            '<div class="ag-input-row">' +
              '<input type="text" id="ag-text" class="ag-input" placeholder="ارسال پیام کوتاه به IDE...">' +
              '<button type="button" class="btn btn-accent btn-sm" id="ag-send">ارسال</button>' +
            '</div>' +
          '</div>' +

          '<div class="card col mon-remote-node-bar hidden" id="remote-node-trigger-card">' +
            '<div class="row-between">' +
              '<span class="section-title" style="margin:0"><span class="ds-icon" id="ic-srv"></span> <bdi dir="ltr">Remote GPU Node</bdi></span>' +
              '<button type="button" class="btn btn-sm" id="remote-node-check-btn">بررسی</button>' +
            '</div>' +
          '</div>' +

          '<div class="card col hidden" id="remote-node-panel">' +
            '<div class="row-between">' +
              '<span class="section-title" style="margin:0"><bdi dir="ltr">Remote GPU Node</bdi></span>' +
              '<div class="ag-btn-row">' +
                '<button type="button" class="btn btn-sm" id="remote-node-recheck-btn">مجدد</button>' +
                '<button type="button" class="btn btn-sm" id="remote-node-dismiss-btn">بستن</button>' +
              '</div>' +
            '</div>' +
            '<div id="remote-node-status-line" style="font-size:10.5px;color:var(--text-secondary)"></div>' +
            '<pre id="remote-node-output" class="remote-node-output"></pre>' +
          '</div>' +
        '</div>' +
      '</div>';

    sparkCanvas = root.querySelector("#mon-spark");
    sparkCtx = sparkCanvas.getContext("2d", { alpha: false });

    // Mount 8 core bars once for in-place patching
    var coresEl = root.querySelector("#mon-cores");
    coreEls = [];
    for (var i = 0; i < 8; i++) {
      var col = document.createElement("div");
      col.className = "core-col";
      var bar = document.createElement("i");
      col.appendChild(bar);
      coresEl.appendChild(col);
      coreEls.push(bar);
    }

    global.DeskIcons.renderIcon(root.querySelector("#ic-cpu"), "lucide:cpu", 14);
    global.DeskIcons.renderIcon(root.querySelector("#ic-ag"), "lucide:terminal", 14);
    global.DeskIcons.renderIcon(root.querySelector("#ic-srv"), "lucide:server", 14);

    root.querySelector("#ag-enter").onclick = function () { sendAG("enter", "", app); };
    root.querySelector("#ag-ctrlenter").onclick = function () { sendAG("ctrl_enter", "", app); };
    root.querySelector("#ag-esc").onclick = function () { sendAG("esc", "", app); };
    root.querySelector("#ag-send").onclick = function () {
      var inp = root.querySelector("#ag-text");
      var val = (inp.value || "").trim();
      if (!val) return;
      sendAG("text", val, app);
      inp.value = "";
    };

    root.querySelector("#remote-node-check-btn").onclick = function () { checkRemoteNode(app); };
    root.querySelector("#remote-node-recheck-btn").onclick = function () { checkRemoteNode(app); };
    root.querySelector("#remote-node-dismiss-btn").onclick = function () {
      fetchJson("/api/remote-node/dismiss", { method: "POST" }).catch(function () {});
    };

    render(app);
  }

  function sendAG(kind, text, app) {
    fetchJson("/api/antigravity/command", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: kind, text: text }),
    }).then(function (d) {
      app.toast(d && d.ok ? "ارسال شد" : ((d && d.error) || "خطا در ارسال"));
    }, function () {
      app.toast("خطای شبکه");
    });
  }

  function checkRemoteNode(app) {
    app.toast("در حال بررسی نود GPU...");
    fetchJson("/api/remote-node/check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    }).then(function (d) {
      if (d && app.state) app.state.remote_node = d;
      render(app);
    }, function () {
      app.toast("خطا در بررسی");
    });
  }

  function drawSpark(app) {
    if (!sparkCanvas || !sparkCtx) return;
    var w = sparkCanvas.clientWidth || 260;
    var h = sparkCanvas.clientHeight || 30;
    if (sparkCanvas.width !== w || sparkCanvas.height !== h) {
      sparkCanvas.width = w;
      sparkCanvas.height = h;
    }
    sparkCtx.fillStyle = "#050507";
    sparkCtx.fillRect(0, 0, w, h);
    sparkCtx.strokeStyle = "rgba(255,255,255,0.08)";
    sparkCtx.lineWidth = 1;
    sparkCtx.setLineDash([3, 3]);
    sparkCtx.beginPath();
    sparkCtx.moveTo(0, h * 0.5);
    sparkCtx.lineTo(w, h * 0.5);
    sparkCtx.stroke();
    sparkCtx.setLineDash([]);
    if (cpuHistory.length < 2) return;

    var accent = app.getAccent ? app.getAccent() : "#F5A623";
    var rgb = app.getAccentRgb ? app.getAccentRgb() : [245, 166, 35];
    sparkCtx.beginPath();
    for (var i = 0; i < cpuHistory.length; i++) {
      var x = (i / Math.max(1, cpuHistory.length - 1)) * w;
      var y = h - 3 - (Math.min(100, cpuHistory[i]) / 100) * (h - 6);
      if (i === 0) sparkCtx.moveTo(x, y);
      else sparkCtx.lineTo(x, y);
    }
    sparkCtx.strokeStyle = accent;
    sparkCtx.lineWidth = 1.6;
    sparkCtx.stroke();
    sparkCtx.lineTo(w, h);
    sparkCtx.lineTo(0, h);
    sparkCtx.closePath();
    sparkCtx.fillStyle = rgbaStr(rgb, 0.14);
    sparkCtx.fill();
  }

  function setBar(el, pct) {
    el.classList.remove("warn", "danger", "ok");
    if (pct >= 85) el.classList.add("danger");
    else if (pct >= 65) el.classList.add("warn");
    var inner = el.querySelector("i");
    if (inner) inner.style.width = Math.max(0, Math.min(100, pct)) + "%";
  }

  function render(app) {
    if (!root || !app.state) return;
    var tel = app.state.telemetry || {};
    var net = tel.network || {};
    var rb = tel.recycle || {};
    var disks = tel.disks || [];
    var ag = app.state.antigravity || {};
    var rn = app.state.remote_node || {};
    var wx = app.state.weather || {};
    var git = app.state.git || {};

    var cpu = Number(tel.cpu_percent || 0);
    var ram = Number(tel.ram_percent || 0);
    if (Array.isArray(tel.cpu_history) && tel.cpu_history.length >= 2) {
      cpuHistory = tel.cpu_history.slice(-30);
    } else {
      cpuHistory.push(cpu);
      if (cpuHistory.length > 32) cpuHistory.shift();
    }

    root.querySelector("#mon-cpu").textContent = cpu.toFixed(0) + "%";
    root.querySelector("#mon-ram").textContent = ram.toFixed(0) + "%";
    setBar(root.querySelector("#mon-cpu-bar"), cpu);
    setBar(root.querySelector("#mon-ram-bar"), ram);
    root.querySelector("#mon-ip").textContent = net.lan_ip || "";

    // Bug #4 fix: full-width dir="ltr" non-wrapping disk pills
    var pills = ['SWAP ' + Math.round(tel.swap_percent || 0) + '%'];
    for (var d = 0; d < disks.length && d < 5; d++) {
      pills.push(String(disks[d].label || "").replace(/:/g, "") + " " + Math.round(disks[d].percent || 0) + "%");
    }
    var diskSig = pills.join("|");
    if (diskSig !== lastDiskSig) {
      lastDiskSig = diskSig;
      var dpEl = root.querySelector("#mon-disk-pills");
      dpEl.innerHTML = "";
      pills.forEach(function (txt) {
        var sp = document.createElement("span");
        sp.className = "disk-pill num-slot";
        sp.textContent = txt;
        dpEl.appendChild(sp);
      });
    }

    root.querySelector("#mon-bin").textContent = (rb.items || 0) + " · " + (rb.gb || 0) + " GB";
    root.querySelector("#mon-down").textContent = String(net.down_kbps || 0);
    root.querySelector("#mon-up").textContent = String(net.up_kbps || 0);
    root.querySelector("#mon-rping").textContent = (net.router_ping_ms !== null && net.router_ping_ms !== undefined) ? (net.router_ping_ms + "ms") : "--";
    root.querySelector("#mon-eping").textContent = (net.ext_ping_ms !== null && net.ext_ping_ms !== undefined) ? (net.ext_ping_ms + "ms") : "--";

    var vDot = root.querySelector("#mon-vpn-dot");
    vDot.className = "state-dot " + (net.vpn_active ? "ok" : "danger");
    root.querySelector("#mon-vpn-txt").textContent = net.vpn_active ? ("VPN " + (net.country_code || "ON")) : "DIRECT";

    // Compact Weather & Git strip
    var wxPill = root.querySelector("#mon-wx-pill");
    if (wxPill) {
      var tempTxt = (wx.temp_c !== null && wx.temp_c !== undefined) ? (wx.temp_c + "°C") : "--°C";
      var aqiTxt = (wx.us_aqi !== null && wx.us_aqi !== undefined) ? ("AQI " + wx.us_aqi) : "AQI --";
      wxPill.textContent = "WX " + tempTxt + " · " + aqiTxt;
    }
    var gitPill = root.querySelector("#mon-git-pill");
    if (gitPill) {
      var repos = git.repos || [];
      var dirty = 0;
      for (var g = 0; g < repos.length; g++) {
        if ((repos[g].total_changes || 0) > 0) dirty++;
      }
      gitPill.textContent = "GIT " + repos.length + (dirty > 0 ? (" · *" + dirty) : " · CLEAN");
    }

    // Core bars in-place
    var cores = Array.isArray(tel.cpu_cores) ? tel.cpu_cores : [];
    for (var c = 0; c < coreEls.length; c++) {
      var pct = c < cores.length ? Math.max(2, Math.min(100, Number(cores[c] || 0))) : 2;
      coreEls[c].style.height = pct + "%";
      coreEls[c].className = pct >= 85 ? "danger" : (pct >= 65 ? "warn" : "");
    }

    // Antigravity
    var agState = ag.state || "idle";
    var agDot = root.querySelector("#ag-dot");
    agDot.className = "state-dot " + (agState === "done" ? "ok" : agState === "error" ? "danger" : agState === "waiting" ? "warn" : agState === "working" ? "accent" : "");
    var agMap = { idle: "IDLE", working: "RUNNING", waiting: "WAITING", done: "DONE", error: "ERROR" };
    root.querySelector("#ag-state").textContent = agMap[agState] || agState.toUpperCase();
    root.querySelector("#ag-msg").textContent = ag.message || "آماده دریافت فرمان";

    var winEl = root.querySelector("#mon-active-win");
    if (winEl) {
      if (tel.active_window) {
        winEl.style.display = "flex";
        winEl.innerHTML = '<span style="flex-shrink:0;margin-inline-end:4px">پنجره:</span><bdi dir="ltr" class="win-title-bdi"></bdi>';
        winEl.querySelector(".win-title-bdi").textContent = tel.active_window;
      } else {
        winEl.style.display = "none";
      }
    }

    var recEl = root.querySelector("#ag-recent");
    if (recEl) {
      recEl.innerHTML = "";
      (ag.recent || []).slice(0, 2).forEach(function (r) {
        var line = document.createElement("div");
        line.className = "ag-rec-item";
        if (r.tool) {
          var ts = document.createElement("bdi");
          ts.dir = "ltr";
          ts.className = "mono";
          ts.textContent = r.tool;
          line.appendChild(ts);
          line.appendChild(document.createTextNode(" · "));
        }
        line.appendChild(document.createTextNode(r.message || ""));
        recEl.appendChild(line);
      });
    }

    // Optional Remote GPU Node panel (hidden completely unless configured or active)
    var panel = root.querySelector("#remote-node-panel");
    var triggerCard = root.querySelector("#remote-node-trigger-card");
    var rnCfg = (app.state.profile && app.state.profile.remote_node) || {};
    var isConfigured = !!(rn.configured || (rnCfg.ip && String(rnCfg.ip).trim()));
    if (rn.visible) {
      panel.classList.remove("hidden");
      triggerCard.classList.add("hidden");
      root.querySelector("#remote-node-status-line").textContent = rn.checking
        ? "در حال اجرای بررسی..."
        : (rn.active_job ? ("کار فعال روی نود GPU: " + rn.active_job.job_name) : (rn.ok === true ? "لینک سالم است" : (rn.ok === false ? "عدم اتصال یا خطا" : "آماده")));
      root.querySelector("#remote-node-output").textContent = rn.output || "";
    } else if (isConfigured) {
      panel.classList.add("hidden");
      triggerCard.classList.remove("hidden");
    } else {
      panel.classList.add("hidden");
      triggerCard.classList.add("hidden");
    }

    drawSpark(app);
  }

  global.J5Views = global.J5Views || {};
  global.J5Views.monitor = { mount: mount, render: render };
})(window);
