/* Studio Tab 5: LAN QR, Export/Import, Audio Outputs, Brightness, Caffeine, Weather, Deadlines & Optional Nodes */
(function (global) {
  "use strict";

  var root = null;

  function fallbackCopy(text) {
    try {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch (e) {
      return false;
    }
  }

  function refreshOutputs() {
    if (!root) return;
    var sel = root.querySelector("#sys-audio-out");
    if (!sel) return;
    fetch("/api/audio/outputs")
      .then(function (r) { return r.json(); })
      .then(function (d) {
        sel.innerHTML = "";
        (d.outputs || []).forEach(function (o) {
          var opt = document.createElement("option");
          opt.value = o.id;
          opt.textContent = o.name;
          if (o.is_default) opt.selected = true;
          sel.appendChild(opt);
        });
      })
      .catch(function () {});
  }

  function refreshPower() {
    if (!root) return;
    fetch("/api/system/brightness")
      .then(function (r) { return r.json(); })
      .then(function (d) {
        var lvl = d && d.level !== null && d.level !== undefined ? Number(d.level) : 100;
        var sl = root.querySelector("#sys-brt-slider");
        var lbl = root.querySelector("#sys-brt-val");
        if (sl && document.activeElement !== sl) sl.value = String(lvl);
        if (lbl) lbl.textContent = lvl + "%";
      })
      .catch(function () {});
    fetch("/api/system/caffeine")
      .then(function (r) { return r.json(); })
      .then(function (d) {
        var btn = root.querySelector("#sys-caffeine-btn");
        if (!btn) return;
        btn.classList.toggle("active", !!(d && d.enabled));
        btn.textContent = (d && d.enabled) ? "Caffeine: فعال" : "Caffeine: خاموش";
      })
      .catch(function () {});
  }

  function mount(el, studio) {
    root = el;
    var port = location.port || "8765";
    root.innerHTML =
      '<div class="card">' +
        '<span class="card-title">اتصال سریع <bdi dir="ltr">Samsung Galaxy J5</bdi> روی <bdi dir="ltr">Wi-Fi</bdi></span>' +
        '<div class="row">' +
          '<div class="qr-box"><img id="sys-qr" src="/api/qr?port=' + port + '" alt="QR"></div>' +
          '<div class="field" style="gap:6px">' +
            '<div class="row">آدرس گوشی (<bdi dir="ltr">J5</bdi>): <bdi dir="ltr" class="mono" id="sys-j5-url">...</bdi> <button type="button" class="btn btn-sm" id="sys-copy-url">کپی آدرس</button></div>' +
            '<div>کارت شبکه: <bdi dir="ltr" class="mono" id="sys-adapter">...</bdi></div>' +
            '<div style="font-size:11px;color:var(--text-secondary)">برای Wake Lock بومی و تأخیر صفر می‌توانید از <bdi dir="ltr" class="mono">adb reverse tcp:8765 tcp:8765</bdi> استفاده کنید.</div>' +
          '</div>' +
        '</div>' +
      '</div>' +

      '<div class="card">' +
        '<span class="card-title">خروجی صوتی، روشنایی مانیتور و بیدارباش (<bdi dir="ltr">Windows 11</bdi>)</span>' +
        '<div class="deck-fields-grid">' +
          '<div class="field"><label>خروجی صوتی پیش‌فرض (<bdi dir="ltr">WASAPI</bdi>)</label><select id="sys-audio-out" class="select" dir="ltr"></select></div>' +
          '<div class="field"><label>روشنایی (<span id="sys-brt-val">100%</span>)</label><input id="sys-brt-slider" type="range" min="0" max="100" value="100" style="width:100%"></div>' +
        '</div>' +
        '<div class="row">' +
          '<button type="button" class="btn btn-sm" data-sys-brt="100">DAY 100%</button>' +
          '<button type="button" class="btn btn-sm" data-sys-brt="65">DESK 65%</button>' +
          '<button type="button" class="btn btn-sm" data-sys-brt="25">NIGHT 25%</button>' +
          '<button type="button" class="btn btn-sm" id="sys-caffeine-btn">Caffeine: خاموش</button>' +
        '</div>' +
      '</div>' +

      '<div class="card">' +
        '<div class="row-between">' +
          '<span class="card-title">آب‌وهوا و آلودگی هوا (<bdi dir="ltr">wttr.in + Open-Meteo AQI</bdi>)</span>' +
          '<button type="button" class="btn btn-sm btn-accent" id="sys-wx-save">ذخیره موقعیت</button>' +
        '</div>' +
        '<div class="deck-fields-grid">' +
          '<div class="field"><label>نام شهر (انگلیسی)</label><input id="sys-wx-city" class="input mono" placeholder="London"></div>' +
          '<div class="field"><label>عرض جغرافیایی (<bdi dir="ltr">Lat</bdi>)</label><input id="sys-wx-lat" class="input mono" placeholder="51.5074"></div>' +
          '<div class="field"><label>طول جغرافیایی (<bdi dir="ltr">Lon</bdi>)</label><input id="sys-wx-lon" class="input mono" placeholder="-0.1278"></div>' +
        '</div>' +
      '</div>' +

      '<div class="card">' +
        '<span class="card-title">مدیریت ددلاین‌ها و امتحانات (<bdi dir="ltr">Jalali Deadlines</bdi>)</span>' +
        '<div class="row">' +
          '<input id="sys-dl-title" class="input" style="flex:1;min-width:160px" placeholder="عنوان ددلاین...">' +
          '<input id="sys-dl-date" type="date" class="input mono" style="max-width:160px">' +
          '<button type="button" class="btn btn-sm btn-accent" id="sys-dl-add">افزودن</button>' +
        '</div>' +
        '<div id="sys-dl-list" style="display:flex;flex-direction:column;gap:6px"></div>' +
      '</div>' +

      '<div class="card">' +
        '<span class="card-title">مدیریت پروفایل (<bdi dir="ltr">Export / Import / Reset</bdi>)</span>' +
        '<div class="row">' +
          '<button type="button" class="btn btn-sm" id="sys-export">دانلود JSON پروفایل</button>' +
          '<label class="btn btn-sm" style="cursor:pointer">بازیابی JSON<input id="sys-import" type="file" accept=".json" class="hidden"></label>' +
          '<button type="button" class="btn btn-sm btn-danger" id="sys-reset">بازنشانی پیش‌فرض</button>' +
        '</div>' +
      '</div>' +

      '<div id="sys-workbench-card" class="card hidden">' +
        '<span class="card-title"><bdi dir="ltr">Skill Packs &amp; MCP Profiles (Optional)</bdi></span>' +
        '<div class="row">' +
          '<div class="field"><label>Skill Pack</label><select id="sys-pack" class="select"></select></div>' +
          '<button type="button" class="btn btn-sm" style="align-self:flex-end" id="sys-pack-go">فعال‌سازی</button>' +
        '</div>' +
        '<div class="row">' +
          '<div class="field"><label>MCP Profile</label><select id="sys-mcp" class="select"></select></div>' +
          '<button type="button" class="btn btn-sm" style="align-self:flex-end" id="sys-mcp-go">فعال‌سازی</button>' +
        '</div>' +
      '</div>' +

      '<div class="card">' +
        '<span class="card-title">نود GPU راه‌دور (<bdi dir="ltr">Remote GPU Node</bdi> — اختیاری)</span>' +
        '<div class="row">' +
          '<div class="field"><label>آی‌پی یا نام میزبان (<bdi dir="ltr">Host / IP</bdi>)</label><input id="sys-rn-ip" class="input mono" placeholder="192.168.1.100"></div>' +
          '<div class="field" style="max-width:140px"><label>کاربر <bdi dir="ltr">SSH</bdi></label><input id="sys-rn-user" class="input mono" placeholder="user"></div>' +
          '<button type="button" class="btn btn-sm btn-accent" style="align-self:flex-end" id="sys-rn-save">ذخیره و بررسی</button>' +
        '</div>' +
        '<div id="sys-rn-res" class="mono" style="font-size:11px;white-space:pre-wrap;color:var(--text-secondary)"></div>' +
      '</div>';

    fetch("/api/lan-info?port=" + port)
      .then(function (r) { return r.json(); })
      .then(function (d) {
        root.querySelector("#sys-j5-url").textContent = d.j5_url;
        root.querySelector("#sys-adapter").textContent = d.adapter + (d.tun_detected ? " (VPN TUN)" : "");
      })
      .catch(function () {});

    // LAN HTTP safe clipboard copy fallback
    root.querySelector("#sys-copy-url").onclick = function () {
      var txt = root.querySelector("#sys-j5-url").textContent || "";
      if (!txt) return;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(
          function () { studio.toast("آدرس کپی شد"); },
          function () { studio.toast(fallbackCopy(txt) ? "آدرس کپی شد" : "خطا در کپی"); }
        );
      } else {
        studio.toast(fallbackCopy(txt) ? "آدرس کپی شد" : "خطا در کپی");
      }
    };

    root.querySelector("#sys-audio-out").onchange = function (ev) {
      fetch("/api/audio/outputs/default", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ device_id: ev.target.value }),
      }).then(function (r) { return r.json(); }).then(function (d) {
        studio.toast(d.ok ? "خروجی صوتی تغییر کرد" : (d.error || "خطا"));
      });
    };

    var brtSl = root.querySelector("#sys-brt-slider");
    brtSl.oninput = function () { root.querySelector("#sys-brt-val").textContent = brtSl.value + "%"; };
    brtSl.onchange = function () {
      fetch("/api/system/brightness", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ level: Number(brtSl.value), target: "both" }),
      }).then(function () { studio.toast("روشنایی تنظیم شد"); });
    };
    root.querySelectorAll("[data-sys-brt]").forEach(function (b) {
      b.onclick = function () {
        var lvl = Number(b.dataset.sysBrt);
        brtSl.value = String(lvl);
        root.querySelector("#sys-brt-val").textContent = lvl + "%";
        fetch("/api/system/brightness", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ level: lvl, target: "both" }),
        }).then(function () { studio.toast("روشنایی " + lvl + "%"); });
      };
    });

    root.querySelector("#sys-caffeine-btn").onclick = function () {
      var btn = this;
      var next = !btn.classList.contains("active");
      fetch("/api/system/caffeine", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: next }),
      }).then(function () { refreshPower(); studio.toast(next ? "Caffeine فعال شد" : "Caffeine خاموش شد"); });
    };

    root.querySelector("#sys-wx-save").onclick = function () {
      studio.saveProfile({
        weather: {
          city: root.querySelector("#sys-wx-city").value.trim() || "London",
          lat: Number(root.querySelector("#sys-wx-lat").value) || 51.5074,
          lon: Number(root.querySelector("#sys-wx-lon").value) || -0.1278,
        },
      });
      fetch("/api/weather/refresh", { method: "POST" }).catch(function () {});
    };

    root.querySelector("#sys-dl-add").onclick = function () {
      var title = root.querySelector("#sys-dl-title").value.trim();
      var dt = root.querySelector("#sys-dl-date").value;
      if (!title || !dt) { studio.toast("عنوان و تاریخ را وارد کنید"); return; }
      fetch("/api/deadlines", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: title, target_iso: dt }),
      }).then(function (r) {
        if (!r.ok) throw new Error("fail");
        root.querySelector("#sys-dl-title").value = "";
        studio.toast("ددلاین اضافه شد");
      }).catch(function () { studio.toast("خطا در ثبت ددلاین"); });
    };

    fetch("/api/workbench")
      .then(function (r) { return r.json(); })
      .then(function (wb) {
        var packs = wb.skill_packs || [];
        var mcps = wb.mcp_profiles || [];
        var wbCard = root.querySelector("#sys-workbench-card");
        if (wbCard) wbCard.classList.toggle("hidden", !(wb.available && (packs.length || mcps.length)));
        var ps = root.querySelector("#sys-pack");
        ps.innerHTML = "";
        packs.forEach(function (x) {
          var opt = document.createElement("option");
          opt.value = x;
          opt.textContent = x;
          ps.appendChild(opt);
        });
        var ms = root.querySelector("#sys-mcp");
        ms.innerHTML = "";
        mcps.forEach(function (x) {
          var opt = document.createElement("option");
          opt.value = x;
          opt.textContent = x;
          ms.appendChild(opt);
        });
      })
      .catch(function () {});

    root.querySelector("#sys-pack-go").onclick = function () {
      var name = root.querySelector("#sys-pack").value;
      fetch("/api/workbench/skill-pack", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: name }) })
        .then(function (r) { return r.json(); })
        .then(function (d) { studio.toast(d.ok ? "پک فعال شد: " + name : (d.error || "خطا")); });
    };
    root.querySelector("#sys-mcp-go").onclick = function () {
      var name = root.querySelector("#sys-mcp").value;
      fetch("/api/workbench/mcp-profile", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: name }) })
        .then(function (r) { return r.json(); })
        .then(function (d) { studio.toast(d.ok ? "پروفایل فعال شد: " + name : (d.error || "خطا")); });
    };

    // Export with URL.revokeObjectURL cleanup
    root.querySelector("#sys-export").onclick = function () {
      var blob = new Blob([JSON.stringify(studio.profile, null, 2)], { type: "application/json" });
      var objUrl = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = objUrl;
      a.download = "desk_studio_v2_profile.json";
      a.click();
      setTimeout(function () { URL.revokeObjectURL(objUrl); }, 1000);
    };
    root.querySelector("#sys-import").onchange = function (ev) {
      var f = ev.target.files && ev.target.files[0];
      if (!f) return;
      f.text().then(function (txt) {
        var obj = JSON.parse(txt);
        return fetch("/api/profile/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(obj),
        });
      })
        .then(function () { studio.toast("پروفایل بازیابی شد"); })
        .catch(function () { studio.toast("فایل JSON نامعتبر است"); });
    };
    root.querySelector("#sys-reset").onclick = function () {
      fetch("/api/profile/reset", { method: "POST" }).then(function () { studio.toast("به پیش‌فرض بازگشت"); });
    };

    root.querySelector("#sys-rn-save").onclick = function () {
      var ip = root.querySelector("#sys-rn-ip").value.trim();
      var user = root.querySelector("#sys-rn-user").value.trim();
      studio.saveProfile({ remote_node: { ip: ip, user: user } });
      fetch("/api/remote-node/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ip: ip, user: user }),
      }).then(function () { studio.toast("بررسی نود GPU شروع شد"); });
    };

    refreshOutputs();
    refreshPower();
    render(studio);
  }

  function render(studio) {
    if (!root || !studio.profile) return;
    var wcfg = studio.profile.weather || {};
    var cEl = root.querySelector("#sys-wx-city");
    var laEl = root.querySelector("#sys-wx-lat");
    var loEl = root.querySelector("#sys-wx-lon");
    if (document.activeElement !== cEl) cEl.value = wcfg.city || "London";
    if (document.activeElement !== laEl) laEl.value = String(wcfg.lat !== undefined ? wcfg.lat : 51.5074);
    if (document.activeElement !== loEl) loEl.value = String(wcfg.lon !== undefined ? wcfg.lon : -0.1278);

    // Deadlines list
    var dlHost = root.querySelector("#sys-dl-list");
    if (dlHost) {
      var items = (studio.fullState && studio.fullState.deadlines) || [];
      dlHost.innerHTML = "";
      items.forEach(function (it) {
        var row = document.createElement("div");
        row.className = "widget-row";
        row.innerHTML = '<span></span><div class="row"><bdi dir="ltr" class="badge"></bdi><button type="button" class="btn btn-sm btn-danger">حذف</button></div>';
        row.querySelector("span").textContent = it.title + " (" + (it.target_jalali || "") + ")";
        var badge = row.querySelector(".badge");
        badge.className = "badge " + (it.expired ? "danger" : (it.urgency === "danger" ? "danger" : (it.urgency === "warn" ? "warn" : "ok")));
        badge.textContent = it.expired ? "EXPIRED" : (it.formatted || "");
        row.querySelector("button").onclick = function () {
          fetch("/api/deadlines/" + encodeURIComponent(it.id), { method: "DELETE" }).catch(function () {});
        };
        dlHost.appendChild(row);
      });
    }

    var rnCfg = studio.profile.remote_node || {};
    var ipEl = root.querySelector("#sys-rn-ip");
    var uEl = root.querySelector("#sys-rn-user");
    if (document.activeElement !== ipEl) ipEl.value = rnCfg.ip || "";
    if (document.activeElement !== uEl) uEl.value = rnCfg.user || "";
    var rn = (studio.fullState && studio.fullState.remote_node) || {};
    root.querySelector("#sys-rn-res").textContent = rn.visible ? (rn.checking ? "در حال بررسی..." : (rn.output || "")) : "نود GPU راه‌دور غیرفعال است (مخفی).";
  }

  global.StudioPanels = global.StudioPanels || {};
  global.StudioPanels.system = { mount: mount, render: render, refreshOutputs: refreshOutputs };
})(window);
