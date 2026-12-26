/* Tools View — SVG Arc Pomodoro + Laps + Focus Noise + Deadlines + Clipboard/Notes (ES6-safe) */
(function (global) {
  "use strict";

  var root = null;
  var notesDirty = false;
  var noteEditSeq = 0;
  var saveTimer = null;
  var lastDlSig = null;
  var RING_R = 44;
  var RING_C = 2 * Math.PI * RING_R;

  function fetchJson(url, opts) {
    var fn = global.DeskFetchWithTimeout || fetch;
    return fn(url, opts, 4500).then(function (r) { return r.ok ? r.json() : null; });
  }

  function mount(el, app) {
    root = el;
    root.innerHTML =
      '<div class="tools-layout" data-testid="tools-view">' +
        '<div class="card col tools-pomo-card">' +
          '<div class="row-between">' +
            '<span class="section-title" style="margin:0"><span class="ds-icon" id="ic-pomo"></span> تایمر تمرکز</span>' +
            '<span class="pill en-micro" id="pomo-phase">WORK</span>' +
          '</div>' +
          '<div class="pomo-ring-box">' +
            '<svg class="pomo-svg" viewBox="0 0 112 112">' +
              '<circle cx="56" cy="56" r="' + RING_R + '" class="pomo-track"></circle>' +
              '<circle cx="56" cy="56" r="' + RING_R + '" class="pomo-arc" id="pomo-arc" stroke-dasharray="' + RING_C.toFixed(1) + '" stroke-dashoffset="' + RING_C.toFixed(1) + '"></circle>' +
            '</svg>' +
            '<div class="pomo-ring-inner">' +
              '<div class="pomo-time num-slot" id="pomo-time">25:00</div>' +
              '<div class="pomo-done num-slot en-micro" id="pomo-done">TODAY 0× · 0m</div>' +
            '</div>' +
          '</div>' +
          '<div class="tools-btn-row">' +
            '<button type="button" class="btn btn-accent btn-sm" style="flex:1" id="pomo-toggle">شروع</button>' +
            '<button type="button" class="btn btn-sm" id="pomo-lap">LAP</button>' +
            '<button type="button" class="btn btn-sm" id="pomo-reset">بازنشانی</button>' +
            '<button type="button" class="btn btn-sm" id="pomo-skip">بعدی</button>' +
          '</div>' +
          '<div class="tools-btn-row" dir="ltr">' +
            '<button type="button" class="btn btn-sm" style="flex:1" data-custom="300">5m</button>' +
            '<button type="button" class="btn btn-sm" style="flex:1" data-custom="600">10m</button>' +
            '<button type="button" class="btn btn-sm" style="flex:1" data-preset="25,5">25/5</button>' +
            '<button type="button" class="btn btn-sm" style="flex:1" data-preset="50,10">50/10</button>' +
          '</div>' +
          '<div class="seg-row" dir="ltr" id="pomo-noise-row">' +
            '<button type="button" class="seg-btn en-micro" data-noise="off">NOISE OFF</button>' +
            '<button type="button" class="seg-btn en-micro" data-noise="pink">PINK</button>' +
            '<button type="button" class="seg-btn en-micro" data-noise="brown">BROWN</button>' +
          '</div>' +
          '<div id="pomo-laps" class="clip-hist" dir="ltr"></div>' +
        '</div>' +

        '<div class="tools-side-col">' +
          '<div class="card col">' +
            '<div class="row-between">' +
              '<span class="section-title" style="margin:0"><span class="ds-icon" id="ic-dl"></span> ددلاین‌ها</span>' +
              '<span class="en-micro" style="font-size:9px;color:var(--text-muted)">JALALI</span>' +
            '</div>' +
            '<div id="tools-dl-list" class="dl-list"></div>' +
          '</div>' +

          '<div class="card col">' +
            '<div class="row-between">' +
              '<span class="section-title" style="margin:0"><span class="ds-icon" id="ic-clip"></span> کلیپ‌بورد و یادداشت</span>' +
              '<div class="tools-btn-row">' +
                '<button type="button" class="btn btn-sm" id="clip-pull">دریافت</button>' +
                '<button type="button" class="btn btn-sm btn-accent" id="clip-push">ارسال</button>' +
              '</div>' +
            '</div>' +
            '<textarea id="clip-text" class="notes-area" style="min-height:42px" placeholder="متن کلیپ‌بورد..."></textarea>' +
            '<div id="clip-history" class="clip-hist"></div>' +
            '<div class="row-between">' +
              '<span class="micro-lbl">SCRATCHPAD</span>' +
              '<span style="font-size:10px;color:var(--text-muted)" id="note-status">همگام</span>' +
            '</div>' +
            '<textarea id="note-text" class="notes-area" style="min-height:56px" placeholder="یادداشت سریع..."></textarea>' +
          '</div>' +
        '</div>' +
      '</div>';

    global.DeskIcons.renderIcon(root.querySelector("#ic-pomo"), "lucide:timer", 14);
    global.DeskIcons.renderIcon(root.querySelector("#ic-dl"), "lucide:clock", 14);
    global.DeskIcons.renderIcon(root.querySelector("#ic-clip"), "lucide:clipboard", 14);

    root.querySelector("#pomo-toggle").onclick = function () { pomoAct("toggle"); };
    root.querySelector("#pomo-reset").onclick = function () { pomoAct("reset"); };
    root.querySelector("#pomo-skip").onclick = function () { pomoAct("skip"); };
    root.querySelector("#pomo-lap").onclick = function () { pomoAct("lap"); };

    root.querySelectorAll("[data-custom]").forEach(function (btn) {
      btn.onclick = function () { pomoAct("custom", Number(btn.dataset.custom)); };
    });
    root.querySelectorAll("[data-preset]").forEach(function (btn) {
      btn.onclick = function () {
        var parts = btn.dataset.preset.split(",");
        fetchJson("/api/pomodoro/action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "configure", work_minutes: Number(parts[0]), break_minutes: Number(parts[1]) }),
        }).catch(function () {});
      };
    });

    root.querySelectorAll("[data-noise]").forEach(function (btn) {
      btn.onclick = function () {
        if (global.DeskSoundFX) global.DeskSoundFX.setFocusNoise(btn.dataset.noise);
        syncNoiseButtons();
      };
    });

    function renderHistory(hist) {
      var box = root.querySelector("#clip-history");
      if (!box) return;
      box.innerHTML = "";
      (hist || []).slice(0, 3).forEach(function (item) {
        var chip = document.createElement("button");
        chip.type = "button";
        chip.className = "clip-chip";
        chip.textContent = item.text || "";
        chip.onclick = function () {
          root.querySelector("#clip-text").value = item.text || "";
        };
        box.appendChild(chip);
      });
    }

    root.querySelector("#clip-pull").onclick = function () {
      fetchJson("/api/clipboard").then(function (d) {
        if (!d) return;
        root.querySelector("#clip-text").value = d.text || "";
        renderHistory(d.history);
        app.toast("کلیپ‌بورد دریافت شد");
      }, function () { app.toast("خطا در دریافت"); });
    };
    root.querySelector("#clip-push").onclick = function () {
      var txt = root.querySelector("#clip-text").value || "";
      fetchJson("/api/clipboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: txt }),
      }).then(function (d) {
        if (d) renderHistory(d.history);
        app.toast(d && d.ok ? "به لپ‌تاپ ارسال شد" : "خطا در ارسال");
      }, function () { app.toast("خطای شبکه"); });
    };

    var noteEl = root.querySelector("#note-text");
    noteEl.oninput = function () {
      notesDirty = true;
      var mySeq = ++noteEditSeq;
      root.querySelector("#note-status").textContent = "در حال ذخیره...";
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(function () {
        fetchJson("/api/notes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: noteEl.value }),
        }).then(function () {
          if (mySeq === noteEditSeq) {
            notesDirty = false;
            root.querySelector("#note-status").textContent = "ذخیره شد";
          }
        }, function () {
          root.querySelector("#note-status").textContent = "خطا";
        });
      }, 450);
    };

    render(app);
  }

  function syncNoiseButtons() {
    if (!root) return;
    var cur = global.DeskSoundFX ? global.DeskSoundFX.getFocusNoise() : "off";
    root.querySelectorAll("[data-noise]").forEach(function (b) {
      b.classList.toggle("active", b.dataset.noise === cur);
    });
  }

  function pomoAct(action, customSeconds) {
    var body = { action: action };
    if (customSeconds) body.custom_seconds = customSeconds;
    fetchJson("/api/pomodoro/action", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).catch(function () {});
  }

  function render(app) {
    if (!root || !app.state) return;
    var p = app.state.pomodoro || {};
    root.querySelector("#pomo-time").textContent = p.formatted || "25:00";
    var phaseMap = { work: "WORK", break: "BREAK", custom: "TIMER" };
    root.querySelector("#pomo-phase").textContent = phaseMap[p.phase] || "WORK";
    root.querySelector("#pomo-toggle").textContent = p.running ? "توقف" : "شروع";
    root.querySelector("#pomo-done").textContent = "TODAY " + (p.completed_sessions || 0) + "× · " + (p.today_focus_label || "0m");

    var arcEl = root.querySelector("#pomo-arc");
    if (arcEl) {
      var prog = Math.max(0, Math.min(1, Number(p.progress || 0)));
      arcEl.setAttribute("stroke-dashoffset", (RING_C * (1 - prog)).toFixed(1));
    }

    var lapsEl = root.querySelector("#pomo-laps");
    if (lapsEl) {
      var laps = (p.laps || []).slice(0, 4);
      lapsEl.innerHTML = "";
      laps.forEach(function (lp) {
        var sp = document.createElement("span");
        sp.className = "clip-chip mono";
        sp.textContent = "#" + lp.index + " " + lp.label;
        lapsEl.appendChild(sp);
      });
    }

    syncNoiseButtons();

    // Jalali Deadlines
    var dls = (app.state.deadlines || []).slice(0, 4);
    var dlSig = dls.map(function (it) { return it.id + ":" + it.formatted + ":" + it.urgency; }).join("|");
    if (dlSig !== lastDlSig) {
      lastDlSig = dlSig;
      var dlBox = root.querySelector("#tools-dl-list");
      if (dlBox) {
        dlBox.innerHTML = "";
        if (!dls.length) {
          dlBox.innerHTML = '<div class="muted" style="font-size:10.5px">ددلاینی ثبت نشده (مدیریت از /studio)</div>';
        } else {
          dls.forEach(function (it) {
            var row = document.createElement("div");
            row.className = "dl-row";
            var left = document.createElement("div");
            left.className = "dl-left";
            var t = document.createElement("div");
            t.className = "dl-title";
            t.textContent = it.title;
            var sub = document.createElement("div");
            sub.className = "dl-sub";
            sub.textContent = it.target_jalali || "";
            left.appendChild(t);
            left.appendChild(sub);
            var badge = document.createElement("bdi");
            badge.dir = "ltr";
            badge.className = "badge num-slot " + (it.expired ? "danger" : (it.urgency === "danger" ? "danger" : (it.urgency === "warn" ? "warn" : "ok")));
            badge.textContent = it.expired ? "EXPIRED" : (it.formatted || "");
            row.appendChild(left);
            row.appendChild(badge);
            dlBox.appendChild(row);
          });
        }
      }
    }

    var noteEl = root.querySelector("#note-text");
    if (!notesDirty && document.activeElement !== noteEl && app.state.notes) {
      noteEl.value = app.state.notes.text || "";
    }
  }

  global.J5Views = global.J5Views || {};
  global.J5Views.tools = { mount: mount, render: render };
})(window);
