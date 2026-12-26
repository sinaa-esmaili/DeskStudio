/* Studio Tab 3: Live Wallpaper Library (220ms reqSeq Search + Load More) & Ordered Widgets */
(function (global) {
  "use strict";

  var root = null;
  var wallpapers = [];
  var searchQ = "";
  var filterMode = "all"; // all | proxy | video | image
  var visibleCount = 24;
  var wpReqSeq = 0;
  var wpSearchTimer = null;

  function loadWallpapers(studio) {
    var mySeq = ++wpReqSeq;
    var url = "/api/wallpapers?limit=200";
    if (filterMode === "video" || filterMode === "image") url += "&kind=" + filterMode;
    if (searchQ) url += "&q=" + encodeURIComponent(searchQ);
    fetch(url)
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (mySeq !== wpReqSeq) return;
        var items = d.items || [];
        var readyCount = items.filter(function (w) { return w.has_proxy; }).length;
        var pill = root && root.querySelector("#wp-count-pill");
        if (pill) pill.textContent = items.length + " فایل · " + readyCount + " نسخه J5 آماده";
        wallpapers = filterMode === "proxy" ? items.filter(function (w) { return w.has_proxy; }) : items;
        renderGrid(studio);
      })
      .catch(function () {});
  }

  function mount(el, studio) {
    root = el;
    root.innerHTML =
      '<div class="card">' +
        '<span class="card-title">ویجت‌های شناور روی والپیپر زنده</span>' +
        '<div id="amb-widgets-list" style="display:flex;flex-direction:column;gap:6px"></div>' +
        '<div class="row">' +
          '<div class="field" style="max-width:260px"><label>تیرگی لایه روی والپیپر (<span id="scrim-val">42%</span>)</label>' +
            '<input id="scrim-slider" type="range" min="0" max="85" value="42" style="width:100%">' +
          '</div>' +
        '</div>' +
      '</div>' +

      '<div class="card">' +
        '<div class="row-between">' +
          '<span class="card-title">دکمه‌های سریع شناور (<bdi dir="ltr">MUTE / MIC / SHOT / LOCK</bdi>)</span>' +
          '<button type="button" class="btn btn-sm btn-accent" id="qa-save-btn">ذخیره دکمه‌ها</button>' +
        '</div>' +
        '<div id="amb-qa-editor" style="display:flex;flex-direction:column;gap:6px"></div>' +
      '</div>' +

      '<div class="card">' +
        '<div class="row-between">' +
          '<div class="row"><span class="card-title">کتابخانه والپیپرهای شما (فقط‌خواندنی)</span><span class="badge ok" id="wp-count-pill"></span></div>' +
          '<div class="row">' +
            '<input id="wp-search" class="input" style="width:160px" placeholder="جستجوی والپیپر...">' +
            '<button type="button" class="btn btn-sm" id="wp-oled">مشکی خالص OLED</button>' +
            '<label class="btn btn-sm btn-accent" style="cursor:pointer">آپلود<input id="wp-upload" type="file" accept=".mp4,.webm,.jpg,.jpeg,.png,.webp" class="hidden"></label>' +
          '</div>' +
        '</div>' +
        '<div class="row" id="wp-filters">' +
          '<button type="button" class="btn btn-sm active" data-flt="all">همه</button>' +
          '<button type="button" class="btn btn-sm" data-flt="proxy">نسخه J5 آماده</button>' +
          '<button type="button" class="btn btn-sm" data-flt="video">ویدیو</button>' +
          '<button type="button" class="btn btn-sm" data-flt="image">تصویر</button>' +
        '</div>' +
        '<div class="wp-grid" id="wp-grid"></div>' +
        '<div class="row"><button type="button" class="btn btn-sm" id="wp-load-more">نمایش بیشتر</button></div>' +
      '</div>';

    root.querySelectorAll("#wp-filters [data-flt]").forEach(function (btn) {
      btn.onclick = function () {
        filterMode = btn.dataset.flt;
        visibleCount = 24;
        root.querySelectorAll("#wp-filters [data-flt]").forEach(function (b) { b.classList.toggle("active", b === btn); });
        loadWallpapers(studio);
      };
    });

    root.querySelector("#qa-save-btn").onclick = function () {
      var qas = [];
      root.querySelectorAll("#amb-qa-editor [data-qa-idx]").forEach(function (row) {
        var orig = (studio.profile.ambient_quick_actions || [])[Number(row.dataset.qaIdx)] || {};
        qas.push({
          id: orig.id || ("qa-" + row.dataset.qaIdx),
          label: row.querySelector("[data-f='label']").value.trim() || "ACT",
          icon: orig.icon || "lucide:zap",
          action: row.querySelector("[data-f='action']").value,
          target: row.querySelector("[data-f='target']").value.trim(),
        });
      });
      studio.saveProfile({ ambient_quick_actions: qas });
    };

    root.querySelector("#wp-search").oninput = function (ev) {
      searchQ = ev.target.value;
      visibleCount = 24;
      if (wpSearchTimer) clearTimeout(wpSearchTimer);
      wpSearchTimer = setTimeout(function () { loadWallpapers(studio); }, 220);
    };

    root.querySelector("#wp-load-more").onclick = function () {
      visibleCount += 24;
      renderGrid(studio);
    };

    root.querySelector("#wp-oled").onclick = function () {
      studio.saveProfile({ wallpaper: { source: "oled", id: "", name: "مشکی خالص OLED", type: "none" } });
    };

    root.querySelector("#wp-upload").onchange = function (ev) {
      var f = ev.target.files && ev.target.files[0];
      if (!f) return;
      var fd = new FormData();
      fd.append("file", f);
      studio.toast("در حال آپلود...");
      fetch("/api/wallpapers/upload", { method: "POST", body: fd })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (d.ok) {
            studio.toast("آپلود شد");
            loadWallpapers(studio);
          } else {
            studio.toast(d.error || "خطا در آپلود");
          }
        })
        .catch(function () { studio.toast("خطای شبکه"); });
    };

    var scrimEl = root.querySelector("#scrim-slider");
    scrimEl.oninput = function () { root.querySelector("#scrim-val").textContent = scrimEl.value + "%"; };
    scrimEl.onchange = function () { studio.saveProfile({ wallpaper: { scrim_opacity: Number(scrimEl.value) } }); };

    render(studio);
    loadWallpapers(studio);
  }

  function renderGrid(studio) {
    var grid = root && root.querySelector("#wp-grid");
    if (!grid) return;
    var curId = (studio.profile && studio.profile.wallpaper && studio.profile.wallpaper.id) || "";
    grid.innerHTML = "";
    wallpapers.slice(0, visibleCount).forEach(function (w) {
      var card = document.createElement("div");
      card.className = "wp-card" + (w.id === curId ? " active" : "");
      card.innerHTML =
        '<img class="wp-thumb" loading="lazy" alt="">' +
        '<div class="wp-meta">' +
          '<div class="wp-name"></div>' +
          '<div class="row-between">' +
            '<span class="badge ' + (w.has_proxy ? "ok" : "") + '">' + (w.type === "video" ? (w.has_proxy ? "نسخه J5 آماده" : w.size_mb + " MB") : "تصویر") + '</span>' +
          '</div>' +
          '<div class="row">' +
            '<button type="button" class="btn btn-sm btn-accent" style="flex:1" data-apply="1">اعمال</button>' +
            (w.type === "video" && !w.has_proxy ? '<button type="button" class="btn btn-sm" data-proxy="1">نسخه J5</button>' : '') +
          '</div>' +
        '</div>';
      var imgEl = card.querySelector(".wp-thumb");
      var thumbUrl = String(w.thumb_url || "");
      if (imgEl && (thumbUrl.indexOf("/") === 0 || thumbUrl.indexOf("http") === 0)) {
        imgEl.src = thumbUrl;
      }
      card.querySelector(".wp-name").textContent = w.label;
      card.querySelector("[data-apply]").onclick = function () {
        studio.saveProfile({ wallpaper: { source: w.source, id: w.id, name: w.label, type: w.type } });
        studio.switchPreviewView("ambient");
      };
      var proxyBtn = card.querySelector("[data-proxy]");
      if (proxyBtn) {
        proxyBtn.onclick = function () {
          proxyBtn.disabled = true;
          proxyBtn.textContent = "در حال تبدیل...";
          fetch("/api/wallpapers/" + encodeURIComponent(w.id) + "/proxy", { method: "POST" })
            .then(function (r) { return r.json(); })
            .then(function (d) {
              studio.toast(d.ok ? "نسخه سبک J5 ساخته شد" : (d.error || "خطا در تبدیل"));
              loadWallpapers(studio);
            })
            .catch(function () {
              proxyBtn.disabled = false;
              proxyBtn.textContent = "نسخه J5";
            });
        };
      }
      grid.appendChild(card);
    });
    var moreBtn = root.querySelector("#wp-load-more");
    if (moreBtn) moreBtn.style.display = wallpapers.length > visibleCount ? "inline-flex" : "none";
  }

  function render(studio) {
    if (!root || !studio.profile) return;
    var widgets = (studio.profile.ambient_widgets || []).slice();
    var host = root.querySelector("#amb-widgets-list");
    host.innerHTML = "";
    widgets.forEach(function (wg, idx) {
      var row = document.createElement("div");
      row.className = "widget-row";
      var lbl = document.createElement("span");
      lbl.textContent = wg.label || wg.id;
      var ctrl = document.createElement("div");
      ctrl.className = "row";
      ctrl.innerHTML =
        '<button type="button" class="btn btn-sm" data-up="1" ' + (idx === 0 ? "disabled" : "") + '>↑</button>' +
        '<button type="button" class="btn btn-sm" data-dn="1" ' + (idx === widgets.length - 1 ? "disabled" : "") + '>↓</button>' +
        '<button type="button" class="btn btn-sm ' + (wg.enabled ? "active" : "") + '" data-tog="1">' + (wg.enabled ? "فعال" : "خاموش") + '</button>';
      row.appendChild(lbl);
      row.appendChild(ctrl);
      row.querySelector("[data-tog]").onclick = function () {
        widgets[idx].enabled = !widgets[idx].enabled;
        studio.saveProfile({ ambient_widgets: widgets });
      };
      row.querySelector("[data-up]").onclick = function () {
        if (idx === 0) return;
        var moved = widgets.splice(idx, 1)[0];
        widgets.splice(idx - 1, 0, moved);
        for (var i = 0; i < widgets.length; i++) widgets[i].order = i + 1;
        studio.saveProfile({ ambient_widgets: widgets });
      };
      row.querySelector("[data-dn]").onclick = function () {
        if (idx >= widgets.length - 1) return;
        var moved = widgets.splice(idx, 1)[0];
        widgets.splice(idx + 1, 0, moved);
        for (var i = 0; i < widgets.length; i++) widgets[i].order = i + 1;
        studio.saveProfile({ ambient_widgets: widgets });
      };
      host.appendChild(row);
    });

    var qaHost = root.querySelector("#amb-qa-editor");
    if (qaHost) {
      qaHost.innerHTML = "";
      (studio.profile.ambient_quick_actions || []).slice(0, 4).forEach(function (qa, idx) {
        var r = document.createElement("div");
        r.className = "row";
        r.dataset.qaIdx = String(idx);
        r.innerHTML =
          '<input class="input mono" data-f="label" style="max-width:110px" placeholder="MUTE">' +
          '<select class="select" data-f="action" style="max-width:150px">' +
            '<option value="media">رسانه</option>' +
            '<option value="mic_mute">میکروفون</option>' +
            '<option value="screenshot">اسکرین‌شات</option>' +
            '<option value="lock_pc">قفل</option>' +
            '<option value="monitor_off">خاموشی مانیتور</option>' +
            '<option value="hotkey">Hotkey</option>' +
            '<option value="antigravity_key">Antigravity</option>' +
          '</select>' +
          '<input class="input mono" data-f="target" style="flex:1" placeholder="هدف">';
        r.querySelector("[data-f='label']").value = qa.label || "";
        r.querySelector("[data-f='action']").value = qa.action || "media";
        r.querySelector("[data-f='target']").value = qa.target || "";
        qaHost.appendChild(r);
      });
    }

    var wpObj = studio.profile.wallpaper || {};
    var scrim = (wpObj.scrim_opacity !== undefined && wpObj.scrim_opacity !== null) ? Number(wpObj.scrim_opacity) : 42;
    var scrimEl = root.querySelector("#scrim-slider");
    if (document.activeElement !== scrimEl) scrimEl.value = String(scrim);
    root.querySelector("#scrim-val").textContent = scrim + "%";
    renderGrid(studio);
  }

  global.StudioPanels = global.StudioPanels || {};
  global.StudioPanels.ambient = { mount: mount, render: render };
})(window);
