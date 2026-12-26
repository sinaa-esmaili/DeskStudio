/* Universal Composable Multi-Widget Tab Engine (full, split_50_50, split_60_40, grid_3) */
(function (global) {
  "use strict";

  var mountedTabs = {}; // tabId -> { el, sig, widgets: [] }

  function slotCountForTemplate(tpl) {
    if (tpl === "grid_3") return 3;
    if (tpl === "split_50_50" || tpl === "split_60_40") return 2;
    return 1;
  }

  function disposeEntry(entry) {
    if (!entry) return;
    var list = entry.widgets || [];
    for (var i = 0; i < list.length; i++) {
      try {
        if (list[i] && list[i].dispose) list[i].dispose();
      } catch (e) {}
    }
    entry.widgets = [];
  }

  function ensureBuilt(tabCfg, el, app) {
    var tid = tabCfg.id;
    var tpl = tabCfg.template || "full";
    var needed = slotCountForTemplate(tpl);
    var slots = (tabCfg.slots || ["live_wallpaper"]).slice(0, needed);
    while (slots.length < needed) slots.push("clock_jalali");
    var sig = tpl + "|" + slots.join(",");

    var existing = mountedTabs[tid];
    if (existing && existing.el === el && existing.sig === sig) {
      return existing;
    }
    disposeEntry(existing);

    // Split-view thermal law: max 1 active <video> OR 1 animated Canvas2D per tab
    var hasVideo = slots.indexOf("live_wallpaper") >= 0;
    var hasViz = slots.indexOf("audio_visualizer") >= 0;
    var thermalCap = hasVideo && hasViz;

    el.innerHTML = "";
    el.classList.add("no-pad");
    var grid = document.createElement("div");
    grid.className = "composed-grid tpl-" + tpl;
    grid.dataset.testid = "composed-" + tid;
    el.appendChild(grid);

    var widgets = [];
    var videoCount = 0;
    var vizCount = 0;
    for (var i = 0; i < slots.length; i++) {
      var cell = document.createElement("div");
      cell.className = "composed-slot slot-" + i;
      grid.appendChild(cell);
      var wId = slots[i];
      var opts = {};
      if (wId === "live_wallpaper") {
        if (thermalCap || videoCount >= 1) opts.staticOnly = true;
        else videoCount++;
      }
      if (wId === "audio_visualizer") {
        if (vizCount >= 1) {
          opts.compact = true;
        }
        if (thermalCap || tpl !== "full") opts.compact = true;
        vizCount++;
      }
      var handle = global.J5Widgets.mountWidget(wId, cell, app, opts);
      widgets.push(handle);
    }

    var entry = { el: el, sig: sig, widgets: widgets, hasViz: hasViz };
    mountedTabs[tid] = entry;
    return entry;
  }

  function mountTab(tabCfg, el, app) {
    if (!tabCfg || !el) return;
    ensureBuilt(tabCfg, el, app);
  }

  function renderTab(tabCfg, el, app) {
    if (!tabCfg || !el) return;
    var entry = ensureBuilt(tabCfg, el, app);
    for (var i = 0; i < entry.widgets.length; i++) {
      if (entry.widgets[i] && entry.widgets[i].render) {
        entry.widgets[i].render(app);
      }
    }
  }

  function onActivateTab(tabCfg, el, app) {
    if (!tabCfg || !el) return;
    var entry = ensureBuilt(tabCfg, el, app);
    for (var i = 0; i < entry.widgets.length; i++) {
      if (entry.widgets[i] && entry.widgets[i].onActivate) {
        entry.widgets[i].onActivate(app);
      }
    }
  }

  function onDeactivateTab(tabId) {
    var entry = mountedTabs[tabId];
    if (!entry) return;
    for (var i = 0; i < entry.widgets.length; i++) {
      if (entry.widgets[i] && entry.widgets[i].onDeactivate) {
        entry.widgets[i].onDeactivate();
      }
    }
  }

  function onFFTTab(tabId, frame) {
    var entry = mountedTabs[tabId];
    if (!entry) return;
    for (var i = 0; i < entry.widgets.length; i++) {
      if (entry.widgets[i] && entry.widgets[i].onFFT) {
        entry.widgets[i].onFFT(frame);
      }
    }
  }

  function tickClockTab(tabId, app) {
    var entry = mountedTabs[tabId];
    if (!entry) return;
    for (var i = 0; i < entry.widgets.length; i++) {
      if (entry.widgets[i] && entry.widgets[i].tickClock) {
        entry.widgets[i].tickClock(app);
      }
    }
  }

  function tabUsesViz(tabCfg) {
    return !!(tabCfg && Array.isArray(tabCfg.slots) && tabCfg.slots.indexOf("audio_visualizer") >= 0);
  }

  function setDemoTab(tabId, ms) {
    var entry = mountedTabs[tabId];
    if (!entry) return;
    for (var i = 0; i < entry.widgets.length; i++) {
      if (entry.widgets[i] && entry.widgets[i].setDemo) {
        entry.widgets[i].setDemo(ms || 5000);
      }
    }
  }

  function disposeTab(tabId) {
    disposeEntry(mountedTabs[tabId]);
    delete mountedTabs[tabId];
  }

  global.J5Composed = {
    mountTab: mountTab,
    renderTab: renderTab,
    onActivateTab: onActivateTab,
    onDeactivateTab: onDeactivateTab,
    onFFTTab: onFFTTab,
    tickClockTab: tickClockTab,
    tabUsesViz: tabUsesViz,
    setDemoTab: setDemoTab,
    disposeTab: disposeTab,
  };
})(window);
