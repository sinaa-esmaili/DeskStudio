/* Studio Tab 2: Workspace Tab Manager, 4-Template Layout Composer, 4 Smart Presets & Automation */
(function (global) {
  "use strict";

  var root = null;
  var selectedTabIdx = 0;

  var SMART_PRESETS = [
    {
      id: "dev_cockpit",
      label: "Dev Cockpit",
      desc: "کاکپیت برنامه‌نویسی با تب 3-بخشی DEV",
      tabs: [
        { id: "ambient", label: "LIVE", label_fa: "زنده", icon: "lucide:image", visible: true, builtin: true, template: "full", slots: ["live_wallpaper"] },
        { id: "dev_3zone", label: "DEV", label_fa: "توسعه", icon: "lucide:terminal", visible: true, builtin: false, template: "grid_3", slots: ["antigravity_cmd", "git_deadlines", "system_telemetry"] },
        { id: "split_ag_deck", label: "AG+DK", label_fa: "AG+دک", icon: "lucide:columns-2", visible: true, builtin: true, template: "split_50_50", slots: ["antigravity_cmd", "mini_deck"] },
        { id: "monitor", label: "SYS", label_fa: "سیستم", icon: "lucide:activity", visible: true, builtin: true, template: "split_50_50", slots: ["system_telemetry", "antigravity_cmd"] },
        { id: "visualizer", label: "VIZ", label_fa: "ویژو", icon: "lucide:audio-waveform", visible: true, builtin: true, template: "full", slots: ["audio_visualizer"] },
        { id: "tools", label: "TOOLS", label_fa: "ابزار", icon: "lucide:timer", visible: true, builtin: true, template: "split_50_50", slots: ["pomodoro", "clipboard_notes"] },
        { id: "settings", label: "SETUP", label_fa: "تنظیم", icon: "lucide:settings", visible: true, builtin: true, template: "full", slots: ["quick_controls"] },
      ],
    },
    {
      id: "media_lounge",
      label: "Media Lounge",
      desc: "تمرکز روی موسیقی، ویژوالایزر و والپیپر زنده",
      tabs: [
        { id: "ambient", label: "LIVE", label_fa: "زنده", icon: "lucide:image", visible: true, builtin: true, template: "full", slots: ["live_wallpaper"] },
        { id: "visualizer", label: "VIZ", label_fa: "ویژو", icon: "lucide:audio-waveform", visible: true, builtin: true, template: "full", slots: ["audio_visualizer"] },
        { id: "music", label: "MUSIC", label_fa: "موزیک", icon: "lucide:music", visible: true, builtin: true, template: "split_50_50", slots: ["music_player", "audio_visualizer"] },
        { id: "deck", label: "DECK", label_fa: "دک", icon: "lucide:layout-grid", visible: true, builtin: true, template: "full", slots: ["mini_deck"] },
        { id: "tools", label: "TOOLS", label_fa: "ابزار", icon: "lucide:timer", visible: true, builtin: true, template: "split_50_50", slots: ["pomodoro", "clipboard_notes"] },
        { id: "settings", label: "SETUP", label_fa: "تنظیم", icon: "lucide:settings", visible: true, builtin: true, template: "full", slots: ["quick_controls"] },
      ],
    },
    {
      id: "track_telemetry",
      label: "Track Telemetry",
      desc: "نمایش زنده CPU/RAM/Git/Weather روی داشبورد",
      tabs: [
        { id: "ambient", label: "LIVE", label_fa: "زنده", icon: "lucide:image", visible: true, builtin: true, template: "full", slots: ["live_wallpaper"] },
        { id: "split_wp_ag", label: "WP+SYS", label_fa: "WP+سیستم", icon: "lucide:layout-panel-left", visible: true, builtin: true, template: "split_60_40", slots: ["live_wallpaper", "system_telemetry"] },
        { id: "monitor", label: "SYS", label_fa: "سیستم", icon: "lucide:activity", visible: true, builtin: true, template: "split_50_50", slots: ["system_telemetry", "antigravity_cmd"] },
        { id: "visualizer", label: "VIZ", label_fa: "ویژو", icon: "lucide:audio-waveform", visible: true, builtin: true, template: "full", slots: ["audio_visualizer"] },
        { id: "deck", label: "DECK", label_fa: "دک", icon: "lucide:layout-grid", visible: true, builtin: true, template: "full", slots: ["mini_deck"] },
        { id: "settings", label: "SETUP", label_fa: "تنظیم", icon: "lucide:settings", visible: true, builtin: true, template: "full", slots: ["quick_controls"] },
      ],
    },
    {
      id: "focus_desk",
      label: "Focus Desk",
      desc: "میزکار آرام برای مطالعه با پومودورو و ساعت شب",
      tabs: [
        { id: "ambient", label: "LIVE", label_fa: "زنده", icon: "lucide:image", visible: true, builtin: true, template: "full", slots: ["live_wallpaper"] },
        { id: "tools", label: "TOOLS", label_fa: "ابزار", icon: "lucide:timer", visible: true, builtin: true, template: "split_50_50", slots: ["pomodoro", "clipboard_notes"] },
        { id: "music", label: "MUSIC", label_fa: "موزیک", icon: "lucide:music", visible: true, builtin: true, template: "split_50_50", slots: ["music_player", "audio_visualizer"] },
        { id: "monitor", label: "SYS", label_fa: "سیستم", icon: "lucide:activity", visible: true, builtin: true, template: "split_50_50", slots: ["system_telemetry", "antigravity_cmd"] },
        { id: "night", label: "NIGHT", label_fa: "شب", icon: "lucide:moon", visible: true, builtin: true, template: "full", slots: ["clock_jalali"] },
        { id: "settings", label: "SETUP", label_fa: "تنظیم", icon: "lucide:settings", visible: true, builtin: true, template: "full", slots: ["quick_controls"] },
      ],
    },
  ];

  function slotCount(tpl) {
    if (tpl === "grid_3") return 3;
    if (tpl === "split_50_50" || tpl === "split_60_40") return 2;
    return 1;
  }

  function mount(el, studio) {
    root = el;
    render(studio);
  }

  function render(studio) {
    if (!root || !studio.profile) return;
    var ws = studio.profile.workspace || { tabs: [] };
    var tabs = (ws.tabs || []).slice();
    if (!tabs.length) return;
    if (selectedTabIdx >= tabs.length) selectedTabIdx = 0;
    var sel = tabs[selectedTabIdx];
    var catalog = (studio.fullState && studio.fullState.widget_catalog) || [];
    var auto = studio.profile.automation || {};
    var ns = auto.night_schedule || { enabled: false, start: "23:30", end: "07:00" };
    var deckPages = studio.profile.deck_pages || [];

    root.innerHTML =
      '<div class="card">' +
        '<span class="card-title">پریست‌های هوشمند فضا <bdi dir="ltr">(1-Click Smart Presets)</bdi></span>' +
        '<div class="row" id="ws-presets"></div>' +
      '</div>' +

      '<div class="card">' +
        '<div class="row-between">' +
          '<span class="card-title">مدیریت تب‌های <bdi dir="ltr">Galaxy J5</bdi> (۷ تب پیش‌فرض = ۳۵۲px)</span>' +
          '<button type="button" class="btn btn-sm btn-accent" id="ws-add-tab">+ تب سفارشی</button>' +
        '</div>' +
        '<div style="display:flex;flex-direction:column;gap:6px" id="ws-tabs-list"></div>' +
      '</div>' +

      '<div class="card" id="ws-composer">' +
        '<div class="row-between">' +
          '<span class="card-title">طراحی چیدمان تب: <bdi dir="ltr" class="mono" id="ws-ed-title-lbl"></bdi></span>' +
          (!sel.builtin ? '<button type="button" class="btn btn-sm btn-danger" id="ws-del-tab">حذف تب</button>' : '<span class="badge">تب داخلی</span>') +
        '</div>' +
        '<div class="deck-fields-grid">' +
          '<div class="field"><label>برچسب کوتاه (انگلیسی)</label><input id="ws-ed-label" class="input mono" maxlength="14"></div>' +
          '<div class="field"><label>عنوان فارسی</label><input id="ws-ed-labelfa" class="input" maxlength="20"></div>' +
          '<div class="field"><label>الگوی صفحه</label>' +
            '<select id="ws-ed-tpl" class="select">' +
              '<option value="full">تمام‌صفحه (Full)</option>' +
              '<option value="split_50_50">دوتکه مساوی (50/50)</option>' +
              '<option value="split_60_40">دوتکه (60/40)</option>' +
              '<option value="grid_3">سه‌بخشی (Grid 3)</option>' +
            '</select>' +
          '</div>' +
        '</div>' +
        '<div class="ws-wireframe tpl-' + (sel.template || "full") + '" id="ws-wireframe" dir="ltr"></div>' +
        '<div class="deck-fields-grid" id="ws-slot-pickers"></div>' +
        '<div class="row"><button type="button" class="btn btn-accent btn-sm" id="ws-save-tab">ذخیره چیدمان تب</button></div>' +
      '</div>' +

      '<div class="card">' +
        '<div class="row-between">' +
          '<span class="card-title">اتوماسیون هوشمند و زمان‌بندی شب</span>' +
          '<button type="button" class="btn btn-accent btn-sm" id="ws-save-auto">ذخیره اتوماسیون</button>' +
        '</div>' +
        '<div class="row">' +
          '<button type="button" class="btn btn-sm ' + (auto.auto_viz_on_music ? "active" : "") + '" id="au-viz">رفتن به VIZ با پخش موزیک</button>' +
          '<button type="button" class="btn btn-sm ' + (auto.auto_ag_on_alert ? "active" : "") + '" id="au-ag">پرش به SYS با هشدار AG</button>' +
          '<button type="button" class="btn btn-sm ' + (auto.app_auto_switch ? "active" : "") + '" id="au-app">سوییچ خودکار دک با برنامه</button>' +
          '<button type="button" class="btn btn-sm ' + (ns.enabled ? "active" : "") + '" id="au-night">زمان‌بندی StandBy شب</button>' +
        '</div>' +
        '<div class="deck-fields-grid">' +
          '<div class="field"><label>شروع شب (HH:MM)</label><input id="au-n-start" class="input mono"></div>' +
          '<div class="field"><label>پایان شب (HH:MM)</label><input id="au-n-end" class="input mono"></div>' +
          '<div class="field"><label>StandBy بیکاری PC (ثانیه، ۰=خاموش)</label><input id="au-pc-idle" type="number" min="0" max="7200" class="input mono"></div>' +
        '</div>' +
        '<div style="font-size:11px;color:var(--text-secondary)">قوانین سوییچ خودکار صفحه دک (مثلاً <bdi dir="ltr" class="mono">code.exe</bdi> → صفحه <bdi dir="ltr" class="mono">ai</bdi>):</div>' +
        '<div id="au-rules-list" style="display:flex;flex-direction:column;gap:6px"></div>' +
        '<div class="row">' +
          '<input id="au-rule-exe" class="input mono" style="max-width:180px" placeholder="code.exe">' +
          '<select id="au-rule-page" class="select" style="max-width:180px"></select>' +
          '<button type="button" class="btn btn-sm" id="au-rule-add">افزودن قانون</button>' +
        '</div>' +
      '</div>';

    // Smart Presets
    var presetsEl = root.querySelector("#ws-presets");
    SMART_PRESETS.forEach(function (pr) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "btn btn-sm";
      b.title = pr.desc;
      b.textContent = pr.label;
      b.onclick = function () {
        selectedTabIdx = 0;
        studio.saveProfile({ workspace: { tabs: pr.tabs } });
        studio.toast("پریست " + pr.label + " اعمال شد");
      };
      presetsEl.appendChild(b);
    });

    // Tab list with single-click ↑ / ↓ reorder (WCAG 2.2 2.5.7)
    var titleLbl = root.querySelector("#ws-ed-title-lbl");
    if (titleLbl) titleLbl.textContent = sel.label || sel.id;
    var listEl = root.querySelector("#ws-tabs-list");
    tabs.forEach(function (t, idx) {
      var row = document.createElement("div");
      row.className = "ws-tab-row" + (idx === selectedTabIdx ? " selected" : "");
      var info = document.createElement("div");
      info.style.cursor = "pointer";
      info.style.flex = "1";
      var bdiLbl = document.createElement("bdi");
      bdiLbl.dir = "ltr";
      bdiLbl.className = "mono";
      bdiLbl.style.fontWeight = "700";
      bdiLbl.textContent = t.label || t.id;
      var faSpan = document.createElement("span");
      faSpan.style.fontSize = "11px";
      faSpan.style.color = "var(--text-secondary)";
      faSpan.textContent = " (" + (t.label_fa || t.id) + ")";
      info.appendChild(bdiLbl);
      info.appendChild(faSpan);
      info.onclick = function () { selectedTabIdx = idx; render(studio); };

      var ctrl = document.createElement("div");
      ctrl.className = "row";
      var up = document.createElement("button");
      up.type = "button";
      up.className = "btn btn-sm";
      up.textContent = "↑";
      up.disabled = idx === 0;
      up.setAttribute("aria-label", "انتقال به بالا");
      up.onclick = function () {
        var moved = tabs.splice(idx, 1)[0];
        tabs.splice(idx - 1, 0, moved);
        selectedTabIdx = idx - 1;
        studio.saveProfile({ workspace: { tabs: tabs } });
      };

      var dn = document.createElement("button");
      dn.type = "button";
      dn.className = "btn btn-sm";
      dn.textContent = "↓";
      dn.disabled = idx === tabs.length - 1;
      dn.setAttribute("aria-label", "انتقال به پایین");
      dn.onclick = function () {
        var moved = tabs.splice(idx, 1)[0];
        tabs.splice(idx + 1, 0, moved);
        selectedTabIdx = idx + 1;
        studio.saveProfile({ workspace: { tabs: tabs } });
      };

      var vis = document.createElement("button");
      vis.type = "button";
      vis.className = "btn btn-sm" + (t.visible ? " active" : "");
      vis.textContent = t.visible ? "نمایش" : "مخفی";
      vis.onclick = function () {
        var visCount = tabs.filter(function (x) { return x.visible; }).length;
        if (t.visible && visCount <= 1) {
          studio.toast("حداقل یک تب باید فعال بماند");
          return;
        }
        tabs[idx].visible = !tabs[idx].visible;
        studio.saveProfile({ workspace: { tabs: tabs } });
      };

      ctrl.appendChild(up);
      ctrl.appendChild(dn);
      ctrl.appendChild(vis);
      row.appendChild(info);
      row.appendChild(ctrl);
      listEl.appendChild(row);
    });

    root.querySelector("#ws-add-tab").onclick = function () {
      var id = "custom_" + String(Date.now()).slice(-5);
      tabs.push({
        id: id,
        label: "CUSTOM",
        label_fa: "سفارشی",
        icon: "lucide:columns-2",
        visible: true,
        builtin: false,
        template: "split_50_50",
        slots: ["system_telemetry", "antigravity_cmd"],
      });
      selectedTabIdx = tabs.length - 1;
      studio.saveProfile({ workspace: { tabs: tabs } });
    };

    var delBtn = root.querySelector("#ws-del-tab");
    if (delBtn) {
      delBtn.onclick = function () {
        if (sel.builtin) return;
        tabs.splice(selectedTabIdx, 1);
        selectedTabIdx = Math.max(0, selectedTabIdx - 1);
        studio.saveProfile({ workspace: { tabs: tabs } });
      };
    }

    // Composer fields
    root.querySelector("#ws-ed-label").value = sel.label || "";
    root.querySelector("#ws-ed-labelfa").value = sel.label_fa || "";
    var tplSel = root.querySelector("#ws-ed-tpl");
    tplSel.value = sel.template || "full";

    function renderSlotControls(tpl) {
      var needed = slotCount(tpl);
      var wf = root.querySelector("#ws-wireframe");
      wf.className = "ws-wireframe tpl-" + tpl;
      wf.innerHTML = "";
      var pickers = root.querySelector("#ws-slot-pickers");
      pickers.innerHTML = "";
      var curSlots = (sel.slots || ["live_wallpaper"]).slice();
      while (curSlots.length < needed) curSlots.push("clock_jalali");

      for (var i = 0; i < needed; i++) {
        (function (slotIdx) {
          var cell = document.createElement("div");
          cell.className = "wf-cell wf-" + slotIdx + " mono";
          cell.textContent = curSlots[slotIdx] || "";
          wf.appendChild(cell);

          var field = document.createElement("div");
          field.className = "field";
          var lbl = document.createElement("label");
          lbl.textContent = "ویجت بخش " + (slotIdx + 1);
          var s = document.createElement("select");
          s.className = "select";
          s.dataset.slotIdx = String(slotIdx);
          catalog.forEach(function (wg) {
            var opt = document.createElement("option");
            opt.value = wg.id;
            opt.textContent = wg.label_fa + " (" + wg.label + ")";
            if (wg.id === curSlots[slotIdx]) opt.selected = true;
            s.appendChild(opt);
          });
          s.onchange = function () {
            cell.textContent = s.value;
          };
          field.appendChild(lbl);
          field.appendChild(s);
          pickers.appendChild(field);
        })(i);
      }
    }
    renderSlotControls(tplSel.value);
    tplSel.onchange = function () { renderSlotControls(tplSel.value); };

    root.querySelector("#ws-save-tab").onclick = function () {
      sel.label = root.querySelector("#ws-ed-label").value.trim() || sel.id.toUpperCase();
      sel.label_fa = root.querySelector("#ws-ed-labelfa").value.trim() || sel.label;
      sel.template = tplSel.value;
      var nextSlots = [];
      root.querySelectorAll("#ws-slot-pickers select").forEach(function (s) {
        nextSlots.push(s.value);
      });
      sel.slots = nextSlots;
      studio.saveProfile({ workspace: { tabs: tabs } });
      studio.switchPreviewView(sel.id);
    };

    // Automation handlers
    root.querySelector("#au-n-start").value = ns.start || "23:30";
    root.querySelector("#au-n-end").value = ns.end || "07:00";
    root.querySelector("#au-pc-idle").value = String(auto.pc_idle_standby_sec || 0);
    var rulePageSel = root.querySelector("#au-rule-page");
    rulePageSel.innerHTML = "";
    deckPages.forEach(function (p) {
      var opt = document.createElement("option");
      opt.value = p.id;
      opt.textContent = p.title + " (" + p.id + ")";
      rulePageSel.appendChild(opt);
    });

    var rulesList = root.querySelector("#au-rules-list");
    var appRules = (auto.app_rules || []).slice();
    rulesList.innerHTML = "";
    appRules.forEach(function (r, idx) {
      var row = document.createElement("div");
      row.className = "ws-tab-row";
      var ruleBdi = document.createElement("bdi");
      ruleBdi.dir = "ltr";
      ruleBdi.className = "mono";
      ruleBdi.textContent = String(r.exe || "") + " → " + String(r.page_id || "");
      row.appendChild(ruleBdi);
      var rm = document.createElement("button");
      rm.type = "button";
      rm.className = "btn btn-sm btn-danger";
      rm.textContent = "حذف";
      rm.onclick = function () {
        appRules.splice(idx, 1);
        studio.saveProfile({ automation: { app_rules: appRules } });
      };
      row.appendChild(rm);
      rulesList.appendChild(row);
    });

    root.querySelector("#au-rule-add").onclick = function () {
      var exe = root.querySelector("#au-rule-exe").value.trim().toLowerCase();
      var pid = rulePageSel.value;
      if (!exe || !pid) return;
      appRules.push({ exe: exe, page_id: pid });
      studio.saveProfile({ automation: { app_rules: appRules } });
    };

    root.querySelector("#au-viz").onclick = function () {
      studio.saveProfile({ automation: { auto_viz_on_music: !auto.auto_viz_on_music } });
    };
    root.querySelector("#au-ag").onclick = function () {
      studio.saveProfile({ automation: { auto_ag_on_alert: !auto.auto_ag_on_alert } });
    };
    root.querySelector("#au-app").onclick = function () {
      studio.saveProfile({ automation: { app_auto_switch: !auto.app_auto_switch } });
    };
    root.querySelector("#au-night").onclick = function () {
      studio.saveProfile({ automation: { night_schedule: { enabled: !ns.enabled, start: ns.start || "23:30", end: ns.end || "07:00" } } });
    };
    root.querySelector("#ws-save-auto").onclick = function () {
      studio.saveProfile({
        automation: {
          night_schedule: {
            enabled: !!ns.enabled,
            start: root.querySelector("#au-n-start").value.trim() || "23:30",
            end: root.querySelector("#au-n-end").value.trim() || "07:00",
          },
          pc_idle_standby_sec: Math.max(0, Number(root.querySelector("#au-pc-idle").value || 0)),
        },
      });
    };
  }

  global.StudioPanels = global.StudioPanels || {};
  global.StudioPanels.workspace = { mount: mount, render: render };
})(window);
