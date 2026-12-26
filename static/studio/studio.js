/* Main controller for Desk Studio v2 (5-Tab, FIFO save queue, dirty WS guard, 2-way postMessage) */
(function (global) {
  "use strict";

  var TAB_ORDER = ["deck", "workspace", "ambient", "appearance", "system"];
  var toastTimer = null;
  var activeTab = "deck";
  var activePreviewView = "ambient";
  var saveChain = Promise.resolve();
  var pendingSaveCount = 0;

  var studio = {
    fullState: null,
    profile: null,
    ws: null,

    announce: function (msg) {
      var live = document.getElementById("st-live-announcer");
      if (live) {
        live.textContent = "";
        setTimeout(function () { live.textContent = msg; }, 20);
      }
    },

    toast: function (msg) {
      var el = document.getElementById("st-toast");
      if (el) {
        el.textContent = msg;
        el.classList.remove("hidden");
        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { el.classList.add("hidden"); }, 2200);
      }
      studio.announce(msg);
    },

    isDirty: function () {
      var mod = global.StudioPanels && global.StudioPanels[activeTab];
      if (mod && mod.isDirty && mod.isDirty()) return true;
      var active = document.activeElement;
      if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.tagName === "SELECT")) {
        var host = document.getElementById("panel-" + activeTab);
        if (host && host.contains(active) && active.type !== "range" && active.type !== "file" && active.type !== "color") {
          return true;
        }
      }
      return false;
    },

    saveProfile: function (partial) {
      pendingSaveCount++;
      saveChain = saveChain.then(function () {
        return fetch("/api/profile", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(partial),
        }).then(function (r) {
          if (!r.ok) {
            return r.json().catch(function () { return {}; }).then(function (errBody) {
              throw new Error(errBody.detail || errBody.error || ("HTTP " + r.status));
            });
          }
          return r.json();
        });
      }).then(function (updated) {
        pendingSaveCount = Math.max(0, pendingSaveCount - 1);
        studio.profile = updated;
        if (studio.fullState) studio.fullState.profile = updated;
        var mod = global.StudioPanels && global.StudioPanels[activeTab];
        if (mod && mod.clearDirty) mod.clearDirty();
        studio.toast("ذخیره و همگام‌سازی شد");
        renderPreviewModes();
        return updated;
      }).catch(function (err) {
        pendingSaveCount = Math.max(0, pendingSaveCount - 1);
        studio.toast("خطا در ذخیره: " + (err && err.message ? err.message : ""));
        return null;
      });
      return saveChain;
    },

    switchPreviewView: function (viewName) {
      activePreviewView = viewName;
      syncPreviewModeActive();
      var iframe = document.getElementById("j5-iframe");
      if (iframe && iframe.contentWindow) {
        iframe.contentWindow.postMessage({ type: "desk_studio_go", view: viewName }, location.origin);
      }
    },

    switchTab: function (tabName) {
      if (TAB_ORDER.indexOf(tabName) < 0) return;
      activeTab = tabName;
      document.querySelectorAll(".studio-tab").forEach(function (t) {
        var on = t.dataset.tab === tabName;
        t.classList.toggle("active", on);
        t.setAttribute("aria-selected", on ? "true" : "false");
        t.setAttribute("tabindex", on ? "0" : "-1");
      });
      document.querySelectorAll(".panel").forEach(function (p) {
        p.classList.toggle("active", p.id === "panel-" + tabName);
      });
      renderAll();
    },
  };

  function syncPreviewModeActive() {
    var box = document.getElementById("preview-modes");
    if (!box) return;
    box.querySelectorAll("[data-pv-view]").forEach(function (b) {
      b.classList.toggle("active", b.dataset.pvView === activePreviewView);
    });
  }

  function renderPreviewModes() {
    var box = document.getElementById("preview-modes");
    if (!box) return;
    var tabs = (studio.profile && studio.profile.workspace && studio.profile.workspace.tabs) || [
      { id: "ambient", label: "LIVE" },
      { id: "visualizer", label: "VIZ" },
      { id: "music", label: "MUSIC" },
      { id: "deck", label: "DECK" },
      { id: "monitor", label: "SYS" },
      { id: "tools", label: "TOOLS" },
      { id: "night", label: "NIGHT" },
      { id: "settings", label: "SETUP" },
    ];
    box.innerHTML = "";
    tabs.forEach(function (t) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "btn btn-sm en-micro" + (t.id === activePreviewView ? " active" : "");
      b.dataset.pvView = t.id;
      b.textContent = t.label || t.id.toUpperCase();
      b.onclick = function () { studio.switchPreviewView(t.id); };
      box.appendChild(b);
    });
  }

  function syncXrayOrientation() {
    var xray = document.getElementById("xray-overlay");
    if (!xray) return;
    var ap = (studio.profile && studio.profile.appearance) || {};
    var orient = ap.burnin_orientation || "landscape-home-right";
    xray.classList.remove("orient-off", "orient-portrait", "orient-landscape-home-right", "orient-landscape-home-left");
    xray.classList.add("orient-" + orient);
  }

  function applyStudioTheme() {
    var ap = (studio.profile && studio.profile.appearance) || {};
    var theme = ap.theme || "braun_amber";
    var accent = ap.accent || "amber";
    document.body.className = "studio-body theme-" + theme + " accent-" + accent;
    var rootStyle = document.documentElement.style;
    rootStyle.removeProperty("--accent");
    rootStyle.removeProperty("--accent-rgb");
    rootStyle.removeProperty("--accent-dim");
    var bodyStyle = document.body.style;
    if (ap.custom_accent_hex && /^#[0-9A-Fa-f]{6}$/.test(ap.custom_accent_hex)) {
      var hex = ap.custom_accent_hex;
      var r = parseInt(hex.slice(1, 3), 16) || 0;
      var g = parseInt(hex.slice(3, 5), 16) || 0;
      var b = parseInt(hex.slice(5, 7), 16) || 0;
      bodyStyle.setProperty("--accent", hex);
      bodyStyle.setProperty("--accent-rgb", r + "," + g + "," + b);
      bodyStyle.setProperty("--accent-dim", "rgba(" + r + "," + g + "," + b + ",0.16)");
    } else {
      bodyStyle.removeProperty("--accent");
      bodyStyle.removeProperty("--accent-rgb");
      bodyStyle.removeProperty("--accent-dim");
    }
  }

  function renderAll(fromExternalWs) {
    applyStudioTheme();
    syncXrayOrientation();
    renderPreviewModes();
    if (fromExternalWs && (studio.isDirty() || pendingSaveCount > 0)) {
      return;
    }
    var mod = global.StudioPanels && global.StudioPanels[activeTab];
    if (mod && mod.render) mod.render(studio);
  }

  function bootstrap() {
    document.querySelectorAll("[data-st-icon]").forEach(function (el) {
      global.DeskIcons.renderIcon(el, el.dataset.stIcon, 18);
    });

    var tabEls = Array.prototype.slice.call(document.querySelectorAll(".studio-tab"));
    tabEls.forEach(function (btn, idx) {
      btn.onclick = function () { studio.switchTab(btn.dataset.tab); };
      btn.addEventListener("keydown", function (ev) {
        if (ev.key === "ArrowLeft" || ev.key === "ArrowRight") {
          ev.preventDefault();
          var dir = ev.key === "ArrowLeft" ? 1 : -1; // RTL arrow direction
          var nextIdx = (idx + dir + tabEls.length) % tabEls.length;
          tabEls[nextIdx].focus();
          studio.switchTab(tabEls[nextIdx].dataset.tab);
        }
      });
    });

    var scaleBox = document.getElementById("phone-scale-box");
    var frame = document.getElementById("phone-frame");
    var landBtn = document.getElementById("pv-land");
    var portBtn = document.getElementById("pv-port");
    landBtn.onclick = function () {
      frame.classList.remove("portrait");
      frame.classList.add("landscape");
      scaleBox.classList.remove("portrait");
      scaleBox.classList.add("landscape");
      landBtn.classList.add("active");
      portBtn.classList.remove("active");
    };
    portBtn.onclick = function () {
      frame.classList.remove("landscape");
      frame.classList.add("portrait");
      scaleBox.classList.remove("landscape");
      scaleBox.classList.add("portrait");
      portBtn.classList.add("active");
      landBtn.classList.remove("active");
    };

    var xrayBtn = document.getElementById("pv-xray");
    var xray = document.getElementById("xray-overlay");
    xrayBtn.onclick = function () {
      xray.classList.toggle("hidden");
      xrayBtn.classList.toggle("active");
    };

    var demoBtn = document.getElementById("pv-audio-demo");
    if (demoBtn) {
      demoBtn.onclick = function () {
        fetch("/api/audio/demo", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ duration_sec: 5 }),
        }).catch(function () {});
        var iframe = document.getElementById("j5-iframe");
        if (iframe && iframe.contentWindow) {
          iframe.contentWindow.postMessage({ type: "desk_studio_demo", duration_ms: 5000 }, location.origin);
        }
        studio.toast("Audio Demo برای ۵ ثانیه فعال شد");
      };
    }

    TAB_ORDER.forEach(function (name) {
      var el = document.getElementById("panel-" + name);
      if (el && global.StudioPanels && global.StudioPanels[name] && global.StudioPanels[name].mount) {
        global.StudioPanels[name].mount(el, studio);
      }
    });

    // Origin-checked 2-way postMessage listener from J5 preview iframe
    window.addEventListener("message", function (ev) {
      if (ev.origin !== location.origin) return;
      if (ev.data && ev.data.type === "desk_studio_view" && ev.data.view) {
        activePreviewView = ev.data.view;
        syncPreviewModeActive();
      }
    });

    studio.ws = new global.DeskWSClient();
    studio.ws.on("status", function (st) {
      document.getElementById("st-ws-dot").className = "state-dot" + (st.connected ? "" : " off");
      document.getElementById("st-ws-txt").textContent = st.connected ? "متصل" : "قطع";
    });
    studio.ws.on("full_state", function (data) {
      studio.fullState = data;
      studio.profile = data.profile;
      renderAll(false);
    });
    studio.ws.on("profile_updated", function (data) {
      studio.fullState = data;
      studio.profile = data.profile;
      renderAll(true);
    });
    studio.ws.on("remote_node", function (data) {
      if (!studio.fullState) return;
      studio.fullState.remote_node = data;
      if (activeTab === "system") renderAll(true);
    });
    studio.ws.on("deadlines_updated", function (data) {
      if (!studio.fullState) return;
      studio.fullState.deadlines = (data && data.items) || [];
      if (activeTab === "system") renderAll(true);
    });
    studio.ws.on("audio_outputs", function (data) {
      if (!studio.fullState) return;
      studio.fullState.audio_outputs = (data && data.outputs) || [];
      if (activeTab === "system" && global.StudioPanels.system && global.StudioPanels.system.refreshOutputs) {
        global.StudioPanels.system.refreshOutputs();
      }
    });
    studio.ws.connect();

    // Shortcuts: 1-5 switch tabs, Ctrl+S saves active panel, Esc blurs
    document.addEventListener("keydown", function (ev) {
      var tag = (document.activeElement && document.activeElement.tagName) || "";
      if (ev.key === "Escape" && (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT")) {
        document.activeElement.blur();
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "s") {
        var saveBtn = activeTab === "deck"
          ? document.getElementById("ed-save")
          : (activeTab === "workspace" ? document.getElementById("ws-save-auto") : null);
        if (saveBtn) {
          ev.preventDefault();
          saveBtn.click();
        }
        return;
      }
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || ev.ctrlKey || ev.altKey || ev.metaKey) return;
      var numMap = { "1": "deck", "2": "workspace", "3": "ambient", "4": "appearance", "5": "system" };
      if (numMap[ev.key]) {
        studio.switchTab(numMap[ev.key]);
      }
    });
  }

  window.DeskStudio = studio;
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootstrap);
  } else {
    bootstrap();
  }
})(window);
