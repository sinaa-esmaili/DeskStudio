/* StandBy Night View — 4 Faces (DIGITAL, DOT MATRIX 5x7, CHRONO ARC, FLIP CLOCK) + Persisted Tint */
(function (global) {
  "use strict";

  var root = null;
  var wrapEl = null;
  var tintBtn = null;
  var faceBtn = null;
  var digitalEl = null;
  var dotCanvas = null;
  var arcCanvas = null;
  var flipWrap = null;
  var dateEl = null;
  var statusEl = null;

  var FACES = ["digital", "dot_matrix", "chrono_arc", "flip_clock"];
  var FACE_LABELS = {
    digital: "DIGITAL",
    dot_matrix: "DOT 5×7",
    chrono_arc: "CHRONO ARC",
    flip_clock: "FLIP CLOCK",
  };
  var currentFace = "flip_clock";
  var currentTint = "crimson";
  var lastFlipDigits = ["", "", "", ""];

  // Authentic 5x7 bitmap font for pure OLED dot-matrix clock
  var FONT_5X7 = {
    "0": [0x0E, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0E],
    "1": [0x04, 0x0C, 0x04, 0x04, 0x04, 0x04, 0x0E],
    "2": [0x0E, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1F],
    "3": [0x1E, 0x01, 0x01, 0x0E, 0x01, 0x01, 0x1E],
    "4": [0x02, 0x06, 0x0A, 0x12, 0x1F, 0x02, 0x02],
    "5": [0x1F, 0x10, 0x1E, 0x01, 0x01, 0x11, 0x0E],
    "6": [0x06, 0x08, 0x10, 0x1E, 0x11, 0x11, 0x0E],
    "7": [0x1F, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
    "8": [0x0E, 0x11, 0x11, 0x0E, 0x11, 0x11, 0x0E],
    "9": [0x0E, 0x11, 0x11, 0x0F, 0x01, 0x02, 0x0C],
    ":": [0x00, 0x04, 0x04, 0x00, 0x04, 0x04, 0x00],
  };

  function nightColor() {
    return currentTint === "crimson" ? "rgba(220, 48, 48, 0.72)" : "rgba(244, 244, 245, 0.42)";
  }

  function nightDimColor() {
    return currentTint === "crimson" ? "rgba(180, 32, 32, 0.14)" : "rgba(255, 255, 255, 0.08)";
  }

  function drawDotMatrix(timeStr) {
    if (!dotCanvas) return;
    var w = dotCanvas.clientWidth || 380;
    var h = dotCanvas.clientHeight || 120;
    if (dotCanvas.width !== w || dotCanvas.height !== h) {
      dotCanvas.width = w;
      dotCanvas.height = h;
    }
    var ctx = dotCanvas.getContext("2d", { alpha: false });
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, w, h);

    var str = timeStr.slice(0, 5);
    var dot = Math.max(4, Math.min(11, Math.floor(Math.min(w / 36, h / 9))));
    var step = dot + 3;
    var totalCols = str.length * 6 - 1;
    var startX = Math.floor((w - totalCols * step) / 2);
    var startY = Math.floor((h - 7 * step) / 2);
    var lit = nightColor();
    var dim = nightDimColor();

    for (var c = 0; c < str.length; c++) {
      var rows = FONT_5X7[str.charAt(c)] || FONT_5X7["0"];
      for (var r = 0; r < 7; r++) {
        var mask = rows[r];
        for (var b = 0; b < 5; b++) {
          var on = (mask & (1 << (4 - b))) !== 0;
          ctx.fillStyle = on ? lit : dim;
          var cx = startX + (c * 6 + b) * step + dot * 0.5;
          var cy = startY + r * step + dot * 0.5;
          ctx.beginPath();
          ctx.arc(cx, cy, dot * 0.42, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  function drawChronoArc(now, timeStr) {
    if (!arcCanvas) return;
    var w = arcCanvas.clientWidth || 220;
    var h = arcCanvas.clientHeight || 220;
    if (arcCanvas.width !== w || arcCanvas.height !== h) {
      arcCanvas.width = w;
      arcCanvas.height = h;
    }
    var ctx = arcCanvas.getContext("2d", { alpha: false });
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, w, h);

    var cx = w * 0.5;
    var cy = h * 0.5;
    var r = Math.min(w, h) * 0.43;
    var sec = now.getSeconds();
    var lit = nightColor();
    var dim = nightDimColor();

    for (var i = 0; i < 60; i++) {
      var a = (i / 60) * Math.PI * 2 - Math.PI / 2;
      var major = (i % 5 === 0);
      var inner = r - (major ? 12 : 6);
      ctx.strokeStyle = i <= sec ? lit : dim;
      ctx.lineWidth = major ? 2.5 : 1.2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
      ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      ctx.stroke();
    }

    // Center digital readout
    ctx.fillStyle = lit;
    ctx.font = "700 " + Math.round(r * 0.46) + "px CascadiaMono, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(timeStr.slice(0, 5), cx, cy);
  }

  function updateFlipClock(timeStr) {
    if (!flipWrap) return;
    var clean = timeStr.replace(":", "").slice(0, 4);
    var tiles = flipWrap.querySelectorAll(".flip-tile");
    for (var i = 0; i < 4 && i < tiles.length; i++) {
      var ch = clean.charAt(i) || "0";
      if (ch !== lastFlipDigits[i]) {
        lastFlipDigits[i] = ch;
        var tile = tiles[i];
        var txt = tile.querySelector(".flip-digit");
        if (txt) txt.textContent = ch;
        tile.classList.remove("is-flipping");
        // Force reflow only when a digit actually changes
        void tile.offsetWidth;
        tile.classList.add("is-flipping");
      }
    }
  }

  function applyFaceVisibility() {
    if (!digitalEl || !dotCanvas || !arcCanvas || !flipWrap) return;
    digitalEl.classList.toggle("hidden", currentFace !== "digital");
    dotCanvas.classList.toggle("hidden", currentFace !== "dot_matrix");
    arcCanvas.classList.toggle("hidden", currentFace !== "chrono_arc");
    flipWrap.classList.toggle("hidden", currentFace !== "flip_clock");
    if (faceBtn) faceBtn.textContent = FACE_LABELS[currentFace] || "FLIP CLOCK";
    if (wrapEl) wrapEl.classList.toggle("tint-crimson", currentTint === "crimson");
    if (tintBtn) tintBtn.textContent = currentTint === "crimson" ? "CRIMSON" : "MONO";
  }

  function mount(el, app) {
    root = el;
    root.classList.add("no-pad");
    root.innerHTML =
      '<div class="night-root tint-crimson" id="night-tap" data-testid="night-view">' +
        '<div class="night-controls" dir="ltr">' +
          '<button type="button" class="night-tint-btn en-micro" id="night-tint-btn">CRIMSON</button>' +
          '<button type="button" class="night-tint-btn en-micro" id="night-face-btn">FLIP CLOCK</button>' +
        '</div>' +
        '<div class="night-clock num-slot hidden" id="night-clock">00:00</div>' +
        '<canvas class="night-dot-canvas hidden" id="night-dot-canvas" dir="ltr"></canvas>' +
        '<canvas class="night-arc-canvas hidden" id="night-arc-canvas" dir="ltr"></canvas>' +
        '<div class="flip-clock-wrap" id="night-flip-wrap" dir="ltr">' +
          '<div class="flip-tile"><span class="flip-digit">0</span><span class="flip-hinge"></span></div>' +
          '<div class="flip-tile"><span class="flip-digit">0</span><span class="flip-hinge"></span></div>' +
          '<span class="flip-colon">:</span>' +
          '<div class="flip-tile"><span class="flip-digit">0</span><span class="flip-hinge"></span></div>' +
          '<div class="flip-tile"><span class="flip-digit">0</span><span class="flip-hinge"></span></div>' +
        '</div>' +
        '<div class="night-date" id="night-date"></div>' +
        '<div class="night-status" id="night-status"></div>' +
      '</div>';

    wrapEl = root.querySelector("#night-tap");
    tintBtn = root.querySelector("#night-tint-btn");
    faceBtn = root.querySelector("#night-face-btn");
    digitalEl = root.querySelector("#night-clock");
    dotCanvas = root.querySelector("#night-dot-canvas");
    arcCanvas = root.querySelector("#night-arc-canvas");
    flipWrap = root.querySelector("#night-flip-wrap");
    dateEl = root.querySelector("#night-date");
    statusEl = root.querySelector("#night-status");

    wrapEl.onclick = function () { app.go("ambient"); };
    tintBtn.onclick = function (ev) {
      ev.stopPropagation();
      currentTint = currentTint === "crimson" ? "mono" : "crimson";
      applyFaceVisibility();
      app.patchProfile({ appearance: { night_tint: currentTint } });
      render(app);
    };
    faceBtn.onclick = function (ev) {
      ev.stopPropagation();
      var idx = FACES.indexOf(currentFace);
      currentFace = FACES[(idx + 1) % FACES.length];
      applyFaceVisibility();
      app.patchProfile({ appearance: { night_face: currentFace } });
      render(app);
    };

    render(app);
  }

  function render(app) {
    if (!root || !app.state) return;
    var ap = (app.state.profile && app.state.profile.appearance) || {};
    if (FACES.indexOf(ap.night_face) >= 0) currentFace = ap.night_face;
    if (ap.night_tint === "mono" || ap.night_tint === "crimson") currentTint = ap.night_tint;
    applyFaceVisibility();

    var now = new Date();
    var clk = global.DeskJalali.formatClock(now, ap);
    if (currentFace === "digital") {
      digitalEl.textContent = clk.time;
    } else if (currentFace === "dot_matrix") {
      drawDotMatrix(clk.time);
    } else if (currentFace === "chrono_arc") {
      drawChronoArc(now, clk.time);
    } else {
      updateFlipClock(clk.time);
    }

    dateEl.textContent = clk.jalaliHuman;

    var ag = app.state.antigravity || {};
    var media = app.state.media || {};
    var pomo = app.state.pomodoro || {};
    var parts = [];
    if (pomo.running && pomo.formatted) parts.push("تمرکز " + pomo.formatted);
    if (ag.state === "working") parts.push("\u2066AG · RUNNING\u2069");
    else if (ag.state === "waiting") parts.push("\u2066AG · WAITING\u2069");
    else if (ag.state === "done") parts.push("\u2066AG · DONE\u2069");
    if (media.status === "playing" && media.title) parts.push(String(media.title).slice(0, 26));
    statusEl.textContent = parts.join(" · ");
  }

  function onDeactivate() {
    if (dotCanvas) { dotCanvas.width = 0; dotCanvas.height = 0; }
    if (arcCanvas) { arcCanvas.width = 0; arcCanvas.height = 0; }
  }

  global.J5Views = global.J5Views || {};
  global.J5Views.night = {
    mount: mount,
    render: render,
    tickClock: render,
    onDeactivate: onDeactivate,
  };
})(window);
