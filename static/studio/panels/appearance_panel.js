/* Studio Tab 4: 10 Skins, Custom Hex, Dynamic Art, 24 Visualizers, Dual Fonts (Bug #2 Fix) & 4 Night Faces */
(function (global) {
  "use strict";

  var root = null;
  var curated = [];
  var curatedDisplay = [];
  var library = [];
  var fontQ = "";
  var libLimit = 40;
  var fontReqSeq = 0;
  var fontTimer = null;

  function injectCuratedFontFaces(fonts, displayFonts) {
    var styleEl = document.getElementById("studio-curated-fonts");
    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = "studio-curated-fonts";
      document.head.appendChild(styleEl);
    }
    var rules = [];
    (fonts || []).forEach(function (f) {
      if (f.id === "vazir") return;
      (f.faces || []).forEach(function (face) {
        rules.push('@font-face{font-family:"' + f.family + '";src:url("' + face.url + '");font-weight:' + (face.weight || 400) + ";font-display:swap;}");
      });
    });
    (displayFonts || []).forEach(function (f) {
      (f.faces || []).forEach(function (face) {
        rules.push('@font-face{font-family:"' + f.family + '";src:url("' + face.url + '");font-weight:' + (face.weight || 400) + ";font-display:swap;}");
      });
    });
    styleEl.textContent = rules.join("\n");
  }

  function loadFonts(studio) {
    var mySeq = ++fontReqSeq;
    var url = "/api/fonts?limit=" + libLimit + (fontQ ? "&q=" + encodeURIComponent(fontQ) : "");
    fetch(url)
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (mySeq !== fontReqSeq) return;
        curated = d.curated || [];
        curatedDisplay = d.curated_display || [];
        library = d.library || [];
        injectCuratedFontFaces(curated, curatedDisplay);
        renderFonts(studio);
      })
      .catch(function () {});
  }

  function mount(el, studio) {
    root = el;
    root.innerHTML =
      '<div class="card">' +
        '<div class="row-between">' +
          '<span class="card-title">10 تم سخت‌افزاری (WCAG 2.1 OLED)</span>' +
          '<div class="row">' +
            '<label style="font-size:11px;color:var(--text-secondary)">رنگ سفارشی:</label>' +
            '<input id="ap-custom-hex-picker" type="color" value="#F5A623" style="width:28px;height:26px;border:0;background:transparent;cursor:pointer">' +
            '<input id="ap-custom-hex" class="input mono" style="width:88px;padding:4px 6px" placeholder="#F5A623">' +
            '<button type="button" class="btn btn-sm" id="ap-hex-clear">پاک</button>' +
          '</div>' +
        '</div>' +
        '<div class="skin-grid" id="ap-skins"></div>' +
        '<div class="row">' +
          '<button type="button" class="btn btn-sm" id="ap-art-accent">رنگ پویا از کاور آهنگ (Dynamic Art)</button>' +
          '<button type="button" class="btn btn-sm" id="ap-tactile">صدای کلیک لمسی (WebAudio)</button>' +
        '</div>' +
      '</div>' +

      '<div class="card">' +
        '<span class="card-title">فونت فارسی رابط (Curated UI Fonts)</span>' +
        '<div class="font-list" id="ap-curated-fonts"></div>' +
      '</div>' +

      '<div class="card">' +
        '<span class="card-title">فونت‌های انگلیسی نمایشی و تله‌متری (Display / Mono)</span>' +
        '<div class="font-list" id="ap-display-fonts" dir="ltr"></div>' +
      '</div>' +

      '<div class="card">' +
        '<div class="row-between">' +
          '<span class="card-title">کتابخانه فونت‌های محلی (<bdi dir="ltr">Local Fonts Folder — Read-Only</bdi>)</span>' +
          '<input id="ap-font-search" class="input" style="width:200px" placeholder="جستجو در فونت‌های محلی...">' +
        '</div>' +
        '<div class="font-list" id="ap-lib-fonts" style="max-height:210px;overflow-y:auto"></div>' +
        '<div class="row"><button type="button" class="btn btn-sm" id="ap-lib-more">نمایش بیشتر</button></div>' +
      '</div>' +

      '<div class="card">' +
        '<span class="card-title">ویژوالایزر ۲۴ حالته، ساعت شب (StandBy) و محافظ AMOLED</span>' +
        '<div class="deck-fields-grid">' +
          '<div class="field"><label>حالت ویژوالایزر صدا (24 OLED Modes)</label><select id="ap-viz" class="select" dir="ltr"></select></div>' +
          '<div class="field"><label>ظاهر ساعت شب (4 StandBy Faces)</label>' +
            '<select id="ap-night-face" class="select" dir="ltr">' +
              '<option value="flip_clock">FLIP CLOCK (Split-Flap)</option>' +
              '<option value="chrono_arc">CHRONO ARC (60-Tick)</option>' +
              '<option value="dot_matrix">DOT MATRIX (5×7 OLED)</option>' +
              '<option value="digital">DIGITAL (Tabular)</option>' +
            '</select>' +
          '</div>' +
          '<div class="field"><label>رنگ حالت شب</label>' +
            '<select id="ap-night-tint" class="select">' +
              '<option value="crimson">قرمز شب (Crimson)</option>' +
              '<option value="mono">سفید کم‌نور (Mono)</option>' +
            '</select>' +
          '</div>' +
          '<div class="field"><label>جهت سوختگی فیزیکی J5</label>' +
            '<select id="ap-orient" class="select">' +
              '<option value="off">خاموش</option>' +
              '<option value="portrait">عمودی</option>' +
              '<option value="landscape-home-right">افقی (Home راست)</option>' +
              '<option value="landscape-home-left">افقی (Home چپ)</option>' +
            '</select>' +
          '</div>' +
          '<div class="field"><label>پس‌زمینه OLED</label>' +
            '<select id="ap-oled-style" class="select">' +
              '<option value="radar">رادار مینیمال</option>' +
              '<option value="dot_matrix">دات‌ماتریکس</option>' +
              '<option value="pure_black">مشکی مطلق</option>' +
            '</select>' +
          '</div>' +
          '<div class="field"><label>کاهش نور (<span id="ap-dim-val">0%</span>)</label>' +
            '<input id="ap-dim" type="range" min="0" max="80" value="0" style="width:100%">' +
          '</div>' +
          '<div class="field"><label>کم‌نوری خودکار</label>' +
            '<select id="ap-autodim" class="select">' +
              '<option value="0">خاموش</option>' +
              '<option value="120">۲ دقیقه</option>' +
              '<option value="300">۵ دقیقه</option>' +
              '<option value="600">۱۰ دقیقه</option>' +
            '</select>' +
          '</div>' +
        '</div>' +
        '<div class="row">' +
          '<button type="button" class="btn btn-sm" id="ap-pshift">جابه‌جایی پیکسل</button>' +
          '<button type="button" class="btn btn-sm" id="ap-sec">نمایش ثانیه</button>' +
          '<button type="button" class="btn btn-sm" id="ap-sound">صدای هشدار AG</button>' +
          '<button type="button" class="btn btn-sm" id="ap-visual">فلش بصری AG</button>' +
          '<button type="button" class="btn btn-sm btn-accent" id="ap-test-alert">تست هشدار روی J5</button>' +
        '</div>' +
      '</div>';

    // 220ms debounced font search with reqSeq cancellation
    root.querySelector("#ap-font-search").oninput = function (ev) {
      fontQ = ev.target.value;
      if (fontTimer) clearTimeout(fontTimer);
      fontTimer = setTimeout(function () {
        libLimit = 40;
        loadFonts(studio);
      }, 220);
    };
    root.querySelector("#ap-lib-more").onclick = function () {
      libLimit = Math.min(200, libLimit + 40);
      loadFonts(studio);
    };

    var hexPicker = root.querySelector("#ap-custom-hex-picker");
    var hexInp = root.querySelector("#ap-custom-hex");
    hexPicker.onchange = function () {
      hexInp.value = hexPicker.value.toUpperCase();
      studio.saveProfile({ appearance: { custom_accent_hex: hexInp.value } });
    };
    hexInp.onchange = function () {
      var val = hexInp.value.trim().toUpperCase();
      if (/^#[0-9A-F]{6}$/.test(val)) {
        hexPicker.value = val;
        studio.saveProfile({ appearance: { custom_accent_hex: val } });
      } else if (!val) {
        studio.saveProfile({ appearance: { custom_accent_hex: "" } });
      } else {
        studio.toast("فرمت رنگ باید #RRGGBB باشد");
      }
    };
    root.querySelector("#ap-hex-clear").onclick = function () {
      hexInp.value = "";
      studio.saveProfile({ appearance: { custom_accent_hex: "" } });
    };

    root.querySelector("#ap-orient").onchange = function (ev) { studio.saveProfile({ appearance: { burnin_orientation: ev.target.value } }); };
    root.querySelector("#ap-viz").onchange = function (ev) { studio.saveProfile({ appearance: { visualizer_style: ev.target.value } }); };
    root.querySelector("#ap-night-face").onchange = function (ev) { studio.saveProfile({ appearance: { night_face: ev.target.value } }); };
    root.querySelector("#ap-night-tint").onchange = function (ev) { studio.saveProfile({ appearance: { night_tint: ev.target.value } }); };
    root.querySelector("#ap-oled-style").onchange = function (ev) { studio.saveProfile({ appearance: { oled_style: ev.target.value } }); };
    root.querySelector("#ap-autodim").onchange = function (ev) { studio.saveProfile({ appearance: { auto_dim_seconds: Number(ev.target.value) } }); };

    var dimEl = root.querySelector("#ap-dim");
    dimEl.oninput = function () { root.querySelector("#ap-dim-val").textContent = dimEl.value + "%"; };
    dimEl.onchange = function () { studio.saveProfile({ appearance: { dim_level: Number(dimEl.value) } }); };

    function toggle(key, defaultVal) {
      var ap = (studio.profile && studio.profile.appearance) || {};
      var cur = ap[key] !== undefined ? !!ap[key] : !!defaultVal;
      var obj = {};
      obj[key] = !cur;
      studio.saveProfile({ appearance: obj });
    }
    root.querySelector("#ap-art-accent").onclick = function () { toggle("dynamic_art_accent", false); };
    root.querySelector("#ap-tactile").onclick = function () { toggle("tactile_sound", true); };
    root.querySelector("#ap-pshift").onclick = function () { toggle("pixel_shift", true); };
    root.querySelector("#ap-sec").onclick = function () { toggle("show_seconds", false); };
    root.querySelector("#ap-sound").onclick = function () { toggle("alert_sound", true); };
    root.querySelector("#ap-visual").onclick = function () { toggle("alert_visual", true); };
    root.querySelector("#ap-test-alert").onclick = function () {
      fetch("/api/alert/test", { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"kind":"done"}' })
        .then(function () { studio.toast("هشدار تست به J5 ارسال شد"); });
    };

    render(studio);
    loadFonts(studio);
  }

  function renderFonts(studio) {
    if (!root || !studio.profile) return;
    var ap = studio.profile.appearance || {};
    var curFont = ap.font_id || "vazir";
    var curDisp = ap.display_font_id || "barlow_condensed";

    // Bug #2 fix: NEVER wrap single_weight fonts in <strong> (faux-bold); use vetting specimen; omit '|' in BYekan
    var curEl = root.querySelector("#ap-curated-fonts");
    curEl.innerHTML = "";
    curated.forEach(function (f) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "font-chip" + (f.id === curFont ? " active" : "");
      btn.style.fontFamily = '"' + f.family + '", "Vazir", sans-serif';
      var titleSpan = document.createElement("span");
      titleSpan.className = "font-title" + (f.single_weight ? " single-weight" : "");
      titleSpan.textContent = f.label;
      var specSpan = document.createElement("span");
      specSpan.className = "font-specimen";
      specSpan.textContent = "«پژوهش‌گران چگونه می‌کاوند؟ ۱۴۰۵»";
      btn.appendChild(titleSpan);
      btn.appendChild(specSpan);
      btn.onclick = function () { studio.saveProfile({ appearance: { font_id: f.id } }); };
      curEl.appendChild(btn);
    });

    // 12 English Display / Mono fonts
    var dispEl = root.querySelector("#ap-display-fonts");
    if (dispEl) {
      dispEl.innerHTML = "";
      curatedDisplay.forEach(function (f) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "font-chip" + (f.id === curDisp ? " active" : "");
        btn.style.textAlign = "left";
        btn.style.fontFamily = '"' + f.family + '", "CascadiaMono", sans-serif';
        var titleSpan = document.createElement("span");
        titleSpan.className = "font-title";
        titleSpan.textContent = f.label;
        var specSpan = document.createElement("span");
        specSpan.className = "font-specimen mono";
        specSpan.textContent = "23:45 · 98% · -12dB";
        btn.appendChild(titleSpan);
        btn.appendChild(specSpan);
        btn.onclick = function () { studio.saveProfile({ appearance: { display_font_id: f.id } }); };
        dispEl.appendChild(btn);
      });
    }

    // Local read-only fonts folder
    var libEl = root.querySelector("#ap-lib-fonts");
    libEl.innerHTML = "";
    if (!library.length) {
      var note = document.createElement("div");
      note.style.fontSize = "11px";
      note.style.color = "var(--text-secondary)";
      note.textContent = "فونتی در پوشه محلی پیدا نشد. برای افزودن فونت‌های بیشتر، فایل‌های .ttf/.otf را در ~/Fonts/DeskStudio قرار دهید یا DESK_STUDIO_FONT_DIR را تنظیم کنید.";
      libEl.appendChild(note);
    }
    library.forEach(function (f) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "font-chip" + (f.id === curFont ? " active" : "");
      btn.style.minHeight = "48px";
      var titleSpan = document.createElement("span");
      titleSpan.style.fontSize = "11px";
      titleSpan.textContent = f.label;
      btn.appendChild(titleSpan);
      btn.onclick = function () { studio.saveProfile({ appearance: { font_id: f.id } }); };
      libEl.appendChild(btn);
    });
    var moreBtn = root.querySelector("#ap-lib-more");
    if (moreBtn) moreBtn.style.display = (library.length >= libLimit && libLimit < 200) ? "inline-flex" : "none";
  }

  function render(studio) {
    if (!root || !studio.profile) return;
    var ap = studio.profile.appearance || {};
    var skins = (studio.fullState && studio.fullState.theme_skins) || {};

    // 10 Skin Visual Cards
    var skinEl = root.querySelector("#ap-skins");
    skinEl.innerHTML = "";
    Object.keys(skins).forEach(function (key) {
      var sk = skins[key];
      var card = document.createElement("button");
      card.type = "button";
      card.className = "skin-card" + (ap.theme === key ? " active" : "");
      var bar = document.createElement("div");
      bar.className = "skin-preview-bar";
      var sw1 = document.createElement("span");
      sw1.style.flex = "1";
      sw1.style.background = /^#[0-9A-Fa-f]{6}$/.test(sk.surface_1 || "") ? sk.surface_1 : "#0B0B0D";
      var sw2 = document.createElement("span");
      sw2.style.flex = "1";
      sw2.style.background = /^#[0-9A-Fa-f]{6}$/.test(sk.accent || "") ? sk.accent : "#F5A623";
      bar.appendChild(sw1);
      bar.appendChild(sw2);
      var nameSpan = document.createElement("span");
      nameSpan.className = "skin-name en-micro";
      nameSpan.textContent = sk.label;
      var subSpan = document.createElement("span");
      subSpan.className = "skin-sub";
      subSpan.textContent = sk.label_fa || "";
      card.appendChild(bar);
      card.appendChild(nameSpan);
      card.appendChild(subSpan);
      card.onclick = function () {
        studio.saveProfile({ appearance: { theme: key, custom_accent_hex: "" } });
      };
      skinEl.appendChild(card);
    });

    var hexInp = root.querySelector("#ap-custom-hex");
    if (document.activeElement !== hexInp) hexInp.value = ap.custom_accent_hex || "";
    if (ap.custom_accent_hex && /^#[0-9A-Fa-f]{6}$/.test(ap.custom_accent_hex)) {
      root.querySelector("#ap-custom-hex-picker").value = ap.custom_accent_hex;
    }

    // 24 Visualizer Modes grouped by category
    var vizSel = root.querySelector("#ap-viz");
    var modes = (studio.fullState && studio.fullState.visualizer_modes) || [];
    if (modes.length && vizSel.options.length !== modes.length) {
      vizSel.innerHTML = "";
      var groups = {};
      modes.forEach(function (m) {
        var cat = (m.category || "other").toUpperCase();
        if (!groups[cat]) groups[cat] = [];
        groups[cat].push(m);
      });
      Object.keys(groups).forEach(function (cat) {
        var og = document.createElement("optgroup");
        og.label = cat;
        groups[cat].forEach(function (m) {
          var opt = document.createElement("option");
          opt.value = m.id;
          opt.textContent = m.label;
          og.appendChild(opt);
        });
        vizSel.appendChild(og);
      });
    }
    var vizAlias = { bars: "equalizer_cols", mirror: "horizon_mirror", radial: "radial_bars" };
    if (ap.visualizer_style) vizSel.value = vizAlias[ap.visualizer_style] || ap.visualizer_style;

    root.querySelector("#ap-night-face").value = ap.night_face || "flip_clock";
    root.querySelector("#ap-night-tint").value = ap.night_tint || "crimson";
    root.querySelector("#ap-orient").value = ap.burnin_orientation || "landscape-home-right";
    root.querySelector("#ap-oled-style").value = ap.oled_style || "radar";
    root.querySelector("#ap-autodim").value = String(ap.auto_dim_seconds || 0);

    var dim = Number(ap.dim_level || 0);
    var dimEl = root.querySelector("#ap-dim");
    if (document.activeElement !== dimEl) dimEl.value = String(dim);
    root.querySelector("#ap-dim-val").textContent = dim + "%";

    root.querySelector("#ap-art-accent").classList.toggle("active", !!ap.dynamic_art_accent);
    root.querySelector("#ap-tactile").classList.toggle("active", ap.tactile_sound !== false);
    root.querySelector("#ap-pshift").classList.toggle("active", !!ap.pixel_shift);
    root.querySelector("#ap-sec").classList.toggle("active", !!ap.show_seconds);
    root.querySelector("#ap-sound").classList.toggle("active", !!ap.alert_sound);
    root.querySelector("#ap-visual").classList.toggle("active", !!ap.alert_visual);
    renderFonts(studio);
  }

  global.StudioPanels = global.StudioPanels || {};
  global.StudioPanels.appearance = { mount: mount, render: render };
})(window);
