/* Multi-Page Stream Deck Grid (ES6-safe, LEDs, 520ms hold secondary, 600ms destructive guard) */
(function (global) {
  "use strict";

  var root = null;
  var activePageId = null;
  var drawerOpen = false;
  var lastGridSig = "";
  var wbCache = { skill_packs: [], mcp_profiles: [] };

  function fetchWorkbench(app) {
    var fn = global.DeskFetchWithTimeout || fetch;
    fn("/api/workbench", null, 4500)
      .then(function (r) { return r.ok ? r.json() : { skill_packs: [], mcp_profiles: [] }; })
      .then(function (d) {
        wbCache = d || wbCache;
        if (drawerOpen) renderDrawer(app);
      }, function () {});
  }

  function mount(el, app) {
    root = el;
    root.innerHTML =
      '<div class="col deck-shell" data-testid="deck-view">' +
        '<div id="deck-tabs" class="deck-tabs"></div>' +
        '<div id="deck-wb-drawer" class="card col hidden"></div>' +
        '<div id="deck-grid" class="deck-grid"></div>' +
        '<div id="deck-dots" class="deck-dots"></div>' +
      '</div>';
    fetchWorkbench(app);
    render(app);
  }

  function setActivePage(pageId, app) {
    if (!pageId || pageId === activePageId) return false;
    activePageId = pageId;
    drawerOpen = false;
    lastGridSig = "";
    renderDrawer(app);
    render(app);
    return true;
  }

  function renderDrawer(app) {
    var dr = root && root.querySelector("#deck-wb-drawer");
    if (!dr) return;
    dr.classList.toggle("hidden", !drawerOpen);
    if (!drawerOpen) return;
    dr.innerHTML =
      '<div class="row-between"><span class="section-title" style="margin:0">سوئیچ سریع <bdi dir="ltr">SkillPack &amp; MCP</bdi></span>' +
      '<button type="button" class="btn btn-sm" id="wb-close">بستن</button></div>' +
      '<div class="micro-lbl">Skill Packs</div>' +
      '<div class="seg-row" id="wb-packs" dir="ltr"></div>' +
      '<div class="micro-lbl">MCP Profiles</div>' +
      '<div class="seg-row" id="wb-mcps" dir="ltr"></div>';
    dr.querySelector("#wb-close").onclick = function () {
      drawerOpen = false;
      renderDrawer(app);
    };
    var pRow = dr.querySelector("#wb-packs");
    (wbCache.skill_packs || []).forEach(function (pk) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "btn btn-sm";
      b.textContent = String(pk).replace("pack-", "");
      b.onclick = function () { app.runMacro("skill_pack", pk, pk); };
      pRow.appendChild(b);
    });
    var mRow = dr.querySelector("#wb-mcps");
    (wbCache.mcp_profiles || []).forEach(function (mc) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "btn btn-sm";
      b.textContent = mc;
      b.onclick = function () { app.runMacro("mcp_profile", mc, mc); };
      mRow.appendChild(b);
    });
  }

  function render(app) {
    if (!root || !app.state) return;
    var pages = (app.state.profile && app.state.profile.deck_pages) || [];
    if (!pages.length) return;

    if (!activePageId || !pages.some(function (p) { return p.id === activePageId; })) {
      activePageId = pages[0].id;
    }

    var page = pages.find(function (p) { return p.id === activePageId; }) || pages[0];
    var btns = page.buttons || [];
    var sig = activePageId + "|" + (drawerOpen ? "1" : "0") + "|" +
      pages.map(function (p) { return p.id + ":" + p.title; }).join(",") + "|" +
      btns.map(function (b) { return b.id + ":" + b.label + ":" + b.icon + ":" + b.span + ":" + b.tone + ":" + (b.hold_action || ""); }).join(",");

    if (sig !== lastGridSig) {
      lastGridSig = sig;
      var tabsEl = root.querySelector("#deck-tabs");
      tabsEl.innerHTML = "";
      pages.forEach(function (p) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "deck-tab" + (p.id === activePageId ? " active" : "");
        btn.textContent = p.title || p.id;
        btn.onclick = function () {
          activePageId = p.id;
          drawerOpen = false;
          renderDrawer(app);
          render(app);
        };
        tabsEl.appendChild(btn);
      });
      var wbBtn = document.createElement("button");
      wbBtn.type = "button";
      wbBtn.className = "deck-tab" + (drawerOpen ? " active" : "");
      wbBtn.textContent = "ابزارهای AI";
      wbBtn.onclick = function () {
        drawerOpen = !drawerOpen;
        renderDrawer(app);
        render(app);
      };
      tabsEl.appendChild(wbBtn);
      renderDrawer(app);

      var gridEl = root.querySelector("#deck-grid");
      gridEl.innerHTML = "";
      btns.forEach(function (b) {
        var key = document.createElement("button");
        key.type = "button";
        var cls = "keycap";
        if (b.span === 2) cls += " span-2";
        if (b.tone && b.tone !== "default") cls += " tone-" + b.tone;
        key.className = cls;
        key.dataset.keyId = b.id || "";

        var led = document.createElement("span");
        led.className = "key-led";
        key.appendChild(led);

        var iconWrap = global.DeskIcons.iconSpan(b.icon || "lucide:zap", 22, "key-ic");
        key.appendChild(iconWrap);

        var lbl = document.createElement("span");
        lbl.className = "keycap-lbl";
        lbl.textContent = b.label || "دکمه";
        key.appendChild(lbl);

        var holdFill = document.createElement("span");
        holdFill.className = "keycap-hold-fill";
        key.appendChild(holdFill);

        if (global.J5Widgets && global.J5Widgets.bindKeycapHold) {
          global.J5Widgets.bindKeycapHold(key, b, app);
        } else {
          key.onclick = function () {
            if (global.DeskSoundFX) global.DeskSoundFX.tap();
            key.classList.add("running");
            var done = function () {
              setTimeout(function () { key.classList.remove("running"); }, 240);
            };
            Promise.resolve(app.runMacro(b.action, b.target, b.label)).then(done, done);
          };
        }
        gridEl.appendChild(key);
      });

      var dotsEl = root.querySelector("#deck-dots");
      if (dotsEl) {
        dotsEl.innerHTML = "";
        pages.forEach(function (p) {
          var dot = document.createElement("button");
          dot.type = "button";
          dot.className = "deck-dot" + (p.id === activePageId ? " active" : "");
          dot.setAttribute("aria-label", p.title || p.id);
          dot.onclick = function () {
            activePageId = p.id;
            drawerOpen = false;
            renderDrawer(app);
            render(app);
          };
          dotsEl.appendChild(dot);
        });
      }
    }

    // In-place dynamic LED & icon state patching
    var media = app.state.media || {};
    var keyEls = root.querySelectorAll("#deck-grid .keycap");
    for (var i = 0; i < keyEls.length && i < btns.length; i++) {
      var b = btns[i];
      var kEl = keyEls[i];
      var ledEl = kEl.querySelector(".key-led");
      if (ledEl && global.J5Widgets && global.J5Widgets.ledStateForAction) {
        var stCls = global.J5Widgets.ledStateForAction(b, app.state);
        ledEl.className = "key-led" + (stCls ? " on " + stCls : "");
      }
      var icEl = kEl.querySelector(".key-ic");
      if (icEl) {
        var iconName = (b.action === "mic_mute" && media.mic_muted)
          ? "lucide:mic-off"
          : (b.action === "media" && b.target === "play_pause" && media.status === "playing")
            ? "lucide:pause"
            : (b.icon || "lucide:zap");
        if (icEl.dataset.icon !== iconName) {
          global.DeskIcons.renderIcon(icEl, iconName, 22);
        }
      }
    }
  }

  global.J5Views = global.J5Views || {};
  global.J5Views.deck = {
    mount: mount,
    render: render,
    setActivePage: setActivePage,
    onReconnect: fetchWorkbench,
  };
})(window);
