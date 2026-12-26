/* Studio Tab 1: Stream Deck Editor (Bug #3 Fix, Filter Persistence, Long-Press Action, A11y Reorder) */
(function (global) {
  "use strict";

  var root = null;
  var activePageIdx = 0;
  var selectedBtnIdx = 0;
  var iconsCache = [];
  var workbench = { skill_packs: [], mcp_profiles: [] };
  var dragSrcIdx = null;
  // Module-scoped filter state preserved across renders
  var activeIconCat = "all";
  var iconSearchQuery = "";

  function mount(el, studio) {
    root = el;
    Promise.all([
      fetch("/api/icons").then(function (r) { return r.json(); }).catch(function () { return { items: [] }; }),
      fetch("/api/workbench").then(function (r) { return r.json(); }).catch(function () { return { skill_packs: [], mcp_profiles: [] }; }),
    ]).then(function (res) {
      iconsCache = res[0].items || [];
      workbench = res[1] || workbench;
      render(studio);
    });
    render(studio);
  }

  function render(studio) {
    if (!root || !studio.profile) return;
    var pages = studio.profile.deck_pages || [];
    if (!pages.length) return;
    if (activePageIdx >= pages.length) activePageIdx = 0;
    var page = pages[activePageIdx];
    var btns = page.buttons || [];
    if (selectedBtnIdx >= btns.length) selectedBtnIdx = Math.max(0, btns.length - 1);
    var sel = btns[selectedBtnIdx] || null;

    var actionOptions =
      '<option value="media">رسانه (Media)</option>' +
      '<option value="hotkey">ترکیب کلید (Hotkey)</option>' +
      '<option value="antigravity_key">فرمان Antigravity</option>' +
      '<option value="text">تایپ متن</option>' +
      '<option value="app">اجرای برنامه</option>' +
      '<option value="folder">باز کردن پوشه</option>' +
      '<option value="url">باز کردن لینک</option>' +
      '<option value="mic_mute">میکروفون</option>' +
      '<option value="volume_up">افزایش صدا</option>' +
      '<option value="volume_down">کاهش صدا</option>' +
      '<option value="audio_output">خروجی صدا</option>' +
      '<option value="brightness">روشنایی مانیتور</option>' +
      '<option value="caffeine">کافئین (Keep Awake)</option>' +
      '<option value="focus_mode">حالت تمرکز</option>' +
      '<option value="screenshot">اسکرین‌شات</option>' +
      '<option value="monitor_off">خاموشی مانیتور</option>' +
      '<option value="lock_pc">قفل ویندوز</option>' +
      '<option value="scroll_up">اسکرول بالا</option>' +
      '<option value="scroll_down">اسکرول پایین</option>' +
      '<option value="wake_screen">بیدار کردن صفحه</option>' +
      '<option value="skill_pack">SkillPack</option>' +
      '<option value="mcp_profile">MCP Profile</option>' +
      '<option value="multi">چندمرحله‌ای (Multi)</option>';

    root.innerHTML =
      '<div class="card">' +
        '<div class="row-between">' +
          '<span class="card-title">صفحات <bdi dir="ltr">Stream Deck</bdi></span>' +
          '<div class="row">' +
            '<button type="button" class="btn btn-sm" id="dk-add-page">افزودن صفحه</button>' +
            (pages.length > 1 ? '<button type="button" class="btn btn-sm btn-danger" id="dk-del-page">حذف صفحه</button>' : '') +
          '</div>' +
        '</div>' +
        '<div class="row" id="dk-page-tabs"></div>' +
        '<div class="row">' +
          '<div class="field" style="max-width:240px"><label>عنوان صفحه</label><input id="dk-page-title" class="input" value=""></div>' +
          '<button type="button" class="btn btn-sm btn-accent" id="dk-add-btn">افزودن دکمه</button>' +
        '</div>' +
      '</div>' +

      '<div class="card">' +
        '<div class="row-between">' +
          '<span class="card-title">چیدمان کلیدها (بکشید یا از دکمه‌های ←/→ استفاده کنید)</span>' +
          '<div class="row">' +
            '<button type="button" class="btn btn-sm" id="dk-move-prev" aria-label="جابجایی قبلی">→</button>' +
            '<button type="button" class="btn btn-sm" id="dk-move-next" aria-label="جابجایی بعدی">←</button>' +
          '</div>' +
        '</div>' +
        '<div class="editor-deck-grid" id="dk-grid"></div>' +
      '</div>' +

      (sel ?
      '<div class="card" id="dk-btn-editor">' +
        '<div class="row-between">' +
          '<span class="card-title">ویرایش دکمه انتخاب‌شده</span>' +
          '<div class="row">' +
            '<button type="button" class="btn btn-sm" id="dk-test-btn">تست اجرا</button>' +
            '<button type="button" class="btn btn-sm" id="dk-dup-btn">کپی دکمه</button>' +
            '<button type="button" class="btn btn-sm btn-danger" id="dk-del-btn">حذف دکمه</button>' +
          '</div>' +
        '</div>' +
        '<div class="deck-fields-grid">' +
          '<div class="field"><label>برچسب دکمه</label><input id="ed-label" class="input"></div>' +
          '<div class="field"><label>نوع اکشن</label><select id="ed-action" class="select">' + actionOptions + '</select></div>' +
          '<div class="field"><label>هدف / مقدار</label><input id="ed-target" class="input mono" placeholder="ctrl+shift+s"></div>' +
        '</div>' +
        '<div id="ed-target-presets" class="row"></div>' +
        '<div class="deck-fields-grid">' +
          '<div class="field"><label>اندازه</label>' +
            '<select id="ed-span" class="select"><option value="1">معمولی (1×1)</option><option value="2">پهن (2×1)</option></select>' +
          '</div>' +
          '<div class="field"><label>رنگ</label>' +
            '<select id="ed-tone" class="select"><option value="default">معمولی</option><option value="accent">رنگ تاکید</option><option value="warn">هشدار</option><option value="danger">قرمز</option></select>' +
          '</div>' +
          '<div class="field"><label>اکشن دوم (نگه داشتن 520ms)</label>' +
            '<select id="ed-hold-action" class="select"><option value="">ندارد</option>' + actionOptions + '</select>' +
          '</div>' +
          '<div class="field"><label>هدف اکشن دوم</label><input id="ed-hold-target" class="input mono" placeholder="اختیاری"></div>' +
        '</div>' +
        '<div class="row"><button type="button" class="btn btn-accent" id="ed-save">ذخیره و همگام‌سازی</button></div>' +
        '<div class="row-between">' +
          '<label style="font-size:11px;color:var(--text-secondary)">انتخاب آیکون آفلاین (<bdi dir="ltr">Lucide + Brands</bdi>)</label>' +
          '<div class="row">' +
            '<input id="ed-icon-search" class="input" style="width:170px" placeholder="جستجو...">' +
            '<label class="btn btn-sm" style="cursor:pointer">آپلود آیکون<input id="ed-icon-upload" type="file" accept=".svg,.png,.webp" class="hidden"></label>' +
          '</div>' +
        '</div>' +
        '<div class="row" id="ed-icon-cats"></div>' +
        '<div class="icon-grid" id="ed-icon-grid"></div>' +
      '</div>' : '');

    // Page tabs
    var tabsEl = root.querySelector("#dk-page-tabs");
    pages.forEach(function (p, idx) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "btn btn-sm" + (idx === activePageIdx ? " active" : "");
      b.textContent = p.title || p.id;
      b.onclick = function () { activePageIdx = idx; selectedBtnIdx = 0; render(studio); };
      tabsEl.appendChild(b);
    });

    var pageTitleInp = root.querySelector("#dk-page-title");
    pageTitleInp.value = page.title || "";
    pageTitleInp.onchange = function () {
      pages[activePageIdx].title = pageTitleInp.value.trim() || "صفحه";
      studio.saveProfile({ deck_pages: pages });
    };

    root.querySelector("#dk-add-page").onclick = function () {
      pages.push({
        id: "page-" + Date.now(),
        title: "صفحه " + (pages.length + 1),
        buttons: [{ id: "b-" + Date.now(), label: "دکمه جدید", icon: "lucide:zap", action: "hotkey", target: "win+d", span: 1, tone: "default" }],
      });
      activePageIdx = pages.length - 1;
      selectedBtnIdx = 0;
      studio.saveProfile({ deck_pages: pages });
    };

    var delPageBtn = root.querySelector("#dk-del-page");
    if (delPageBtn) {
      delPageBtn.onclick = function () {
        pages.splice(activePageIdx, 1);
        activePageIdx = 0;
        selectedBtnIdx = 0;
        studio.saveProfile({ deck_pages: pages });
      };
    }

    root.querySelector("#dk-add-btn").onclick = function () {
      btns.push({ id: "b-" + Date.now(), label: "کلید جدید", icon: "lucide:zap", action: "hotkey", target: "", span: 1, tone: "default" });
      selectedBtnIdx = btns.length - 1;
      studio.saveProfile({ deck_pages: pages });
    };

    root.querySelector("#dk-move-prev").onclick = function () {
      if (selectedBtnIdx <= 0) return;
      var moved = btns.splice(selectedBtnIdx, 1)[0];
      btns.splice(selectedBtnIdx - 1, 0, moved);
      selectedBtnIdx -= 1;
      studio.saveProfile({ deck_pages: pages });
    };
    root.querySelector("#dk-move-next").onclick = function () {
      if (selectedBtnIdx >= btns.length - 1) return;
      var moved = btns.splice(selectedBtnIdx, 1)[0];
      btns.splice(selectedBtnIdx + 1, 0, moved);
      selectedBtnIdx += 1;
      studio.saveProfile({ deck_pages: pages });
    };

    // Drag-and-drop grid
    var gridEl = root.querySelector("#dk-grid");
    btns.forEach(function (b, idx) {
      var card = document.createElement("div");
      card.className = "editor-key" + (b.span === 2 ? " span-2" : "") + (idx === selectedBtnIdx ? " selected" : "");
      card.draggable = true;
      card.appendChild(global.DeskIcons.iconSpan(b.icon || "lucide:zap", 22));
      var lbl = document.createElement("div");
      lbl.style.fontSize = "11px";
      lbl.textContent = b.label;
      card.appendChild(lbl);
      card.onclick = function () { selectedBtnIdx = idx; render(studio); };
      card.ondragstart = function () { dragSrcIdx = idx; };
      card.ondragover = function (e) { e.preventDefault(); card.classList.add("drag-over"); };
      card.ondragleave = function () { card.classList.remove("drag-over"); };
      card.ondrop = function (e) {
        e.preventDefault();
        card.classList.remove("drag-over");
        if (dragSrcIdx === null || dragSrcIdx === idx) return;
        var moved = btns.splice(dragSrcIdx, 1)[0];
        btns.splice(idx, 0, moved);
        selectedBtnIdx = idx;
        dragSrcIdx = null;
        studio.saveProfile({ deck_pages: pages });
      };
      gridEl.appendChild(card);
    });

    if (!sel) return;
    root.querySelector("#ed-label").value = sel.label || "";
    root.querySelector("#ed-action").value = sel.action || "hotkey";
    root.querySelector("#ed-target").value = sel.target || "";
    root.querySelector("#ed-span").value = String(sel.span || 1);
    root.querySelector("#ed-tone").value = sel.tone || "default";
    root.querySelector("#ed-hold-action").value = sel.hold_action || "";
    root.querySelector("#ed-hold-target").value = sel.hold_target || "";

    function renderTargetPresets() {
      var box = root.querySelector("#ed-target-presets");
      var act = root.querySelector("#ed-action").value;
      box.innerHTML = "";
      var items = [];
      if (act === "skill_pack") items = workbench.skill_packs || [];
      else if (act === "mcp_profile") items = workbench.mcp_profiles || [];
      else if (act === "hotkey") items = ["win+d", "alt+tab", "ctrl+shift+s", "win+shift+s", "ctrl+c", "ctrl+v", "f5"];
      else if (act === "media") items = ["play_pause", "next", "prev", "mute", "volume_up", "volume_down"];
      else if (act === "antigravity_key") items = ["enter", "ctrl_enter", "esc"];
      else if (act === "brightness") items = ["100", "65", "25"];
      else if (act === "multi") items = ["media:mute; wait:150; lock_pc", "antigravity_key:enter; wait:300; media:play_pause"];
      items.forEach(function (val) {
        var chip = document.createElement("button");
        chip.type = "button";
        chip.className = "btn btn-sm mono";
        chip.textContent = val;
        chip.onclick = function () { root.querySelector("#ed-target").value = val; };
        box.appendChild(chip);
      });
    }
    renderTargetPresets();
    root.querySelector("#ed-action").onchange = renderTargetPresets;

    root.querySelector("#dk-del-btn").onclick = function () {
      btns.splice(selectedBtnIdx, 1);
      selectedBtnIdx = Math.max(0, selectedBtnIdx - 1);
      studio.saveProfile({ deck_pages: pages });
    };

    root.querySelector("#dk-dup-btn").onclick = function () {
      var clone = Object.assign({}, sel, { id: "b-" + Date.now(), label: (sel.label || "دکمه") + " (کپی)" });
      btns.splice(selectedBtnIdx + 1, 0, clone);
      selectedBtnIdx += 1;
      studio.saveProfile({ deck_pages: pages });
    };

    root.querySelector("#dk-test-btn").onclick = function () {
      var action = root.querySelector("#ed-action").value;
      var target = root.querySelector("#ed-target").value.trim();
      if (action === "lock_pc" || action === "monitor_off") {
        studio.toast("برای جلوگیری از قفل شدن لپ‌تاپ، تست این اکشن روی دک گوشی انجام می‌شود");
        return;
      }
      fetch("/api/macro", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: action, target: target }),
      })
        .then(function (r) { return r.json(); })
        .then(function (d) { studio.toast(d.ok ? "تست با موفقیت اجرا شد" : (d.error || "خطا در اجرا")); })
        .catch(function () { studio.toast("خطای شبکه"); });
    };

    root.querySelector("#ed-save").onclick = function () {
      sel.label = root.querySelector("#ed-label").value.trim() || "دکمه";
      sel.action = root.querySelector("#ed-action").value;
      sel.target = root.querySelector("#ed-target").value.trim();
      sel.span = Number(root.querySelector("#ed-span").value) >= 2 ? 2 : 1;
      sel.tone = root.querySelector("#ed-tone").value;
      var holdAct = root.querySelector("#ed-hold-action").value;
      if (holdAct) {
        sel.hold_action = holdAct;
        sel.hold_target = root.querySelector("#ed-hold-target").value.trim();
      } else {
        delete sel.hold_action;
        delete sel.hold_target;
      }
      studio.saveProfile({ deck_pages: pages });
    };

    // Preserve #ed-icon-search and activeIconCat across renders
    var searchEl = root.querySelector("#ed-icon-search");
    searchEl.value = iconSearchQuery;

    function renderIconGrid(q) {
      var ig = root.querySelector("#ed-icon-grid");
      ig.innerHTML = "";
      var ql = (q || "").toLowerCase();
      iconsCache
        .filter(function (ic) { return activeIconCat === "all" || (ic.category || "") === activeIconCat; })
        .filter(function (ic) { return !ql || (ic.name + " " + ic.label_fa + " " + ic.category).toLowerCase().indexOf(ql) >= 0; })
        .forEach(function (ic) {
          var cell = document.createElement("button");
          cell.type = "button";
          cell.className = "icon-cell" + (sel.icon === ic.id ? " active" : "");
          cell.title = ic.label_fa + " (" + ic.name + ")";
          cell.appendChild(global.DeskIcons.iconSpan(ic.id, 18));
          cell.onclick = function () {
            sel.icon = ic.id;
            studio.saveProfile({ deck_pages: pages });
          };
          ig.appendChild(cell);
        });
    }

    var catLabels = [
      ["all", "همه"], ["media", "رسانه"], ["system", "سیستم"], ["dev", "توسعه"],
      ["tools", "ابزار"], ["brand", "برندها"], ["ui", "رابط"], ["custom", "سفارشی"],
    ];
    var catsEl = root.querySelector("#ed-icon-cats");
    catsEl.innerHTML = "";
    catLabels.forEach(function (pair) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "btn btn-sm" + (activeIconCat === pair[0] ? " active" : "");
      b.textContent = pair[1];
      b.onclick = function () {
        activeIconCat = pair[0];
        catsEl.querySelectorAll("button").forEach(function (x) { x.classList.toggle("active", x === b); });
        renderIconGrid(searchEl.value);
      };
      catsEl.appendChild(b);
    });

    renderIconGrid(iconSearchQuery);
    searchEl.oninput = function (ev) {
      iconSearchQuery = ev.target.value;
      renderIconGrid(iconSearchQuery);
    };

    root.querySelector("#ed-icon-upload").onchange = function (ev) {
      var file = ev.target.files && ev.target.files[0];
      if (!file) return;
      var fd = new FormData();
      fd.append("file", file);
      fetch("/api/icons/upload", { method: "POST", body: fd })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (d.ok && d.icon) {
            iconsCache.unshift(d.icon);
            sel.icon = d.icon.id;
            studio.toast("آیکون آپلود شد");
            studio.saveProfile({ deck_pages: pages });
          } else {
            studio.toast(d.error || "خطا در آپلود آیکون");
          }
        })
        .catch(function () { studio.toast("خطای شبکه"); });
    };
  }

  global.StudioPanels = global.StudioPanels || {};
  global.StudioPanels.deck = { mount: mount, render: render };
})(window);
