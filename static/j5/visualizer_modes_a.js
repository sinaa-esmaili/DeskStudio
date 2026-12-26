/* Visualizer Modes 1–12 (Analog, Cover, Matrix, Spectrum, Scope — ES6-safe) */
(function (global) {
  "use strict";

  var DV = global.DeskViz;

  function rgba(rgb, a) {
    return "rgba(" + rgb[0] + "," + rgb[1] + "," + rgb[2] + "," + a + ")";
  }

  function drawMeterDial(ctx, cx, cy, r, val, rgb, accent, label) {
    var startA = Math.PI * 1.25;
    var endA = Math.PI * 1.75;
    ctx.strokeStyle = "rgba(255,255,255,0.22)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r, startA, endA);
    ctx.stroke();

    // Red overload zone (+0..+3 VU)
    ctx.strokeStyle = "#EF4444";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, r, startA + (endA - startA) * 0.686, endA);
    ctx.stroke();

    // Ticks
    var i;
    for (i = 0; i <= 10; i++) {
      var a = startA + (endA - startA) * (i / 10);
      var inner = r - (i % 5 === 0 ? 10 : 5);
      ctx.strokeStyle = i >= 7 ? "#EF4444" : "rgba(255,255,255,0.45)";
      ctx.lineWidth = i % 5 === 0 ? 2 : 1;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
      ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      ctx.stroke();
    }

    var clamped = Math.max(0, Math.min(1.12, val));
    var na = startA + (endA - startA) * (clamped / 1.12);
    // 2-pass glow needle (pure vector alpha)
    ctx.strokeStyle = rgba(rgb, 0.25);
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(na) * (r - 6), cy + Math.sin(na) * (r - 6));
    ctx.stroke();

    ctx.strokeStyle = clamped > 0.78 ? "#EF4444" : accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(na) * (r - 4), cy + Math.sin(na) * (r - 4));
    ctx.stroke();

    ctx.fillStyle = "#18181B";
    ctx.beginPath();
    ctx.arc(cx, cy, 6, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#A1A1AA";
    ctx.font = "700 10px monospace";
    ctx.textAlign = "center";
    ctx.fillText(label, cx, cy - r * 0.28);

    // Clip LED
    ctx.fillStyle = clamped > 0.86 ? "#EF4444" : "#27272A";
    ctx.beginPath();
    ctx.arc(cx + r * 0.65, cy - r * 0.58, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // 1. studio_vu
  DV.registerMode("studio_vu", function (viz, ctx, w, h) {
    var halfW = w * 0.5;
    var boxW = halfW - 14;
    var boxH = Math.max(80, h - 84);
    var topY = 40;
    var r = Math.min((boxW - 24) / 1.44, boxH * 1.02);
    var cy = topY + boxH * 0.88;
    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.lineWidth = 1;
    DV.strokeRoundRect(ctx, 8, topY, boxW, boxH, 6);
    DV.strokeRoundRect(ctx, halfW + 6, topY, boxW, boxH, 6);
    ctx.save();
    ctx.beginPath();
    ctx.rect(9, topY + 1, boxW - 2, boxH - 2);
    ctx.clip();
    drawMeterDial(ctx, 8 + boxW * 0.5, cy, r, viz.vuL, viz.accentRgb, viz.accent, "VU LEFT");
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.rect(halfW + 7, topY + 1, boxW - 2, boxH - 2);
    ctx.clip();
    drawMeterDial(ctx, halfW + 6 + boxW * 0.5, cy, r, viz.vuR, viz.accentRgb, viz.accent, "VU RIGHT");
    ctx.restore();
  });

  function drawReel(ctx, cx, cy, r, angle, accent, rgb) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    ctx.strokeStyle = "rgba(255,255,255,0.22)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = rgba(rgb, 0.14);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.72, 0, Math.PI * 2);
    ctx.fill();

    var s;
    for (s = 0; s < 3; s++) {
      var a = (s * Math.PI * 2) / 3;
      ctx.fillStyle = "#000000";
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, r * 0.82, a - 0.36, a + 0.36);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.18, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 2. tape_reel
  DV.registerMode("tape_reel", function (viz, ctx, w, h) {
    var r = Math.min(w * 0.20, h * 0.36);
    var cy = h * 0.48;
    var lx = w * 0.28;
    var rx = w * 0.72;
    // Tape ribbon path
    ctx.strokeStyle = rgba(viz.accentRgb, 0.55);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(lx, cy + r * 0.72);
    ctx.lineTo(w * 0.5, cy + r * 0.96 + viz.energy.sub * 6);
    ctx.lineTo(rx, cy + r * 0.72);
    ctx.stroke();
    drawReel(ctx, lx, cy, r, viz.reelAngle, viz.accent, viz.accentRgb);
    drawReel(ctx, rx, cy, r, viz.reelAngle * 1.04, viz.accent, viz.accentRgb);
  });

  // 3. cassette_deck
  DV.registerMode("cassette_deck", function (viz, ctx, w, h) {
    var cw = Math.min(w - 36, 360);
    var ch = Math.min(h - 32, 200);
    var x = (w - cw) * 0.5;
    var y = (h - ch) * 0.5;
    ctx.fillStyle = "#0D0D10";
    DV.fillRoundRect(ctx, x, y, cw, ch, 12);
    ctx.strokeStyle = "rgba(255,255,255,0.22)";
    ctx.lineWidth = 1.5;
    DV.strokeRoundRect(ctx, x, y, cw, ch, 12);

    // Top 18-seg LED meter bar
    var segs = 18;
    var sw = (cw - 32) / segs;
    var lit = Math.round(Math.min(1, viz.rms * 3.0) * segs);
    var i;
    for (i = 0; i < segs; i++) {
      ctx.fillStyle = i < lit ? (i > 14 ? "#EF4444" : viz.accent) : "#1E1E24";
      ctx.fillRect(x + 16 + i * sw, y + 12, sw - 2, 7);
    }

    var hr = Math.min(ch * 0.24, 34);
    drawReel(ctx, x + cw * 0.30, y + ch * 0.56, hr, viz.reelAngle, viz.accent, viz.accentRgb);
    drawReel(ctx, x + cw * 0.70, y + ch * 0.56, hr, viz.reelAngle, viz.accent, viz.accentRgb);
  });

  // 4. vinyl_deck
  DV.registerMode("vinyl_deck", function (viz, ctx, w, h) {
    var cx = w * 0.44;
    var cy = h * 0.50;
    var r = Math.min(w * 0.36, h * 0.45);
    var i;
    for (i = 0; i < 9; i++) {
      ctx.strokeStyle = i % 2 === 0 ? "rgba(255,255,255,0.08)" : "rgba(255,255,255,0.03)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, r * (0.45 + i * 0.06), 0, Math.PI * 2);
      ctx.stroke();
    }
    // Bass strobe dots
    for (i = 0; i < 24; i++) {
      var a = viz.vinylAngle * 0.3 + (i / 24) * Math.PI * 2;
      ctx.fillStyle = i % 2 === 0 ? rgba(viz.accentRgb, 0.25 + viz.energy.sub * 0.75) : "rgba(255,255,255,0.12)";
      ctx.fillRect(cx + Math.cos(a) * (r + 5), cy + Math.sin(a) * (r + 5), 2, 2);
    }
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(viz.vinylAngle);
    var lr = r * 0.42;
    if (viz.hasArt && viz.artCanvas) {
      ctx.drawImage(viz.artCanvas, -lr, -lr, lr * 2, lr * 2);
    } else {
      ctx.fillStyle = viz.accent;
      ctx.beginPath();
      ctx.arc(0, 0, lr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = "#000000";
    ctx.beginPath();
    ctx.arc(0, 0, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // S-tonearm
    var px = w * 0.76;
    var py = h * 0.20;
    ctx.strokeStyle = "#E4E4E7";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.quadraticCurveTo(px + 8, h * 0.48, cx + r * 0.62, cy + r * 0.24);
    ctx.stroke();
    ctx.fillStyle = viz.accent;
    ctx.beginPath();
    ctx.arc(px, py, 7, 0, Math.PI * 2);
    ctx.fill();
  });

  // 5. orbital_art
  DV.registerMode("orbital_art", function (viz, ctx, w, h) {
    var cx = w * 0.5;
    var cy = h * 0.5;
    var baseR = Math.min(w, h) * 0.24;
    var i;
    for (i = 0; i < 32; i++) {
      var a = (i / 32) * Math.PI * 2 + viz.time * 0.35;
      var len = viz.smooth[i] * Math.min(w, h) * 0.22;
      ctx.strokeStyle = i % 2 === 0 ? viz.accent : rgba(viz.accentRgb, 0.55);
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * (baseR + 4), cy + Math.sin(a) * (baseR + 4));
      ctx.lineTo(cx + Math.cos(a) * (baseR + 6 + len), cy + Math.sin(a) * (baseR + 6 + len));
      ctx.stroke();
    }
    if (viz.hasArt && viz.artCanvas) {
      ctx.drawImage(viz.artCanvas, cx - baseR, cy - baseR, baseR * 2, baseR * 2);
    } else {
      ctx.fillStyle = "#141418";
      ctx.beginPath();
      ctx.arc(cx, cy, baseR, 0, Math.PI * 2);
      ctx.fill();
    }
    // Orbiting satellite dot
    var sa = viz.time * 1.4;
    ctx.fillStyle = "#F4F4F5";
    ctx.beginPath();
    ctx.arc(cx + Math.cos(sa) * (baseR + 18), cy + Math.sin(sa) * (baseR + 18), 3.5, 0, Math.PI * 2);
    ctx.fill();
  });

  // 6. nothing_matrix (24x12 crisp LED dot matrix + red peak dots)
  DV.registerMode("nothing_matrix", function (viz, ctx, w, h) {
    var cols = 24;
    var rows = 12;
    var padX = 18;
    var padY = 16;
    var cellW = (w - padX * 2) / cols;
    var cellH = (h - padY * 2) / rows;
    var dotR = Math.max(2, Math.min(cellW, cellH) * 0.34);
    var c, r;
    for (c = 0; c < cols; c++) {
      var bIdx = Math.floor((c / cols) * 32);
      var lit = Math.round(viz.smooth[bIdx] * rows);
      var pk = Math.min(rows - 1, Math.floor(viz.peaks[bIdx] * rows));
      for (r = 0; r < rows; r++) {
        var x = padX + c * cellW + cellW * 0.5;
        var y = h - padY - r * cellH - cellH * 0.5;
        if (r === pk && viz.peaks[bIdx] > 0.08) {
          ctx.fillStyle = "#D71921";
        } else if (r < lit) {
          ctx.fillStyle = "#F4F4F5";
        } else {
          ctx.fillStyle = "rgba(255,255,255,0.08)";
        }
        ctx.beginPath();
        ctx.arc(x, y, dotR, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  });

  // 7. equalizer_cols (32-band ISO LED rack via scanline mask + floor reflection)
  DV.registerMode("equalizer_cols", function (viz, ctx, w, h) {
    var n = 32;
    var pad = 16;
    var baseY = h * 0.78;
    var maxH = h * 0.64;
    var step = (w - pad * 2) / n;
    var bw = Math.max(3, step - 3);
    var i;

    ctx.strokeStyle = "rgba(255,255,255,0.10)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad, baseY - maxH * 0.5);
    ctx.lineTo(w - pad, baseY - maxH * 0.5);
    ctx.stroke();

    for (i = 0; i < n; i++) {
      var x = (pad + i * step) | 0;
      var bh = Math.max(2, viz.smooth[i] * maxH) | 0;
      ctx.fillStyle = viz.accent;
      ctx.fillRect(x, baseY - bh, bw, bh);
      // 28% floor reflection
      ctx.fillStyle = rgba(viz.accentRgb, 0.24);
      ctx.fillRect(x, baseY + 2, bw, Math.min(h - baseY - 4, bh * 0.28));
      // Peak cap
      var py = baseY - (viz.peaks[i] * maxH);
      ctx.fillStyle = viz.peaks[i] > 0.85 ? "#EF4444" : "#FAFAFA";
      ctx.fillRect(x, py - 2, bw, 2);
    }
    if (viz.scanPattern) {
      ctx.fillStyle = viz.scanPattern;
      ctx.fillRect(pad, baseY - maxH, w - pad * 2, maxH);
    }
  });

  // 8. vfd_analyzer
  DV.registerMode("vfd_analyzer", function (viz, ctx, w, h) {
    var n = 28;
    var pad = 16;
    var topY = 18;
    var barAreaH = h * 0.62;
    var step = (w - pad * 2) / n;
    var bw = Math.max(3, step - 3);
    var i;
    for (i = 0; i < n; i++) {
      var bIdx = Math.floor((i / n) * 32);
      var bh = viz.smooth[bIdx] * barAreaH;
      var x = (pad + i * step) | 0;
      ctx.fillStyle = "#2DD4BF";
      ctx.fillRect(x, topY + barAreaH - bh, bw, bh);
      if (viz.smooth[bIdx] > 0.72) {
        var hotH = (viz.smooth[bIdx] - 0.72) * barAreaH;
        ctx.fillStyle = "#FF6B35";
        ctx.fillRect(x, topY + barAreaH - bh, bw, hotH);
      }
    }
    if (viz.scanPattern) {
      ctx.fillStyle = viz.scanPattern;
      ctx.fillRect(pad, topY, w - pad * 2, barAreaH);
    }
    // Twin horizontal L/R bottom meters
    var my = h - 34;
    var mw = w - pad * 2;
    ctx.fillStyle = "#0F1E1E";
    ctx.fillRect(pad, my, mw, 8);
    ctx.fillRect(pad, my + 12, mw, 8);
    ctx.fillStyle = "#2DD4BF";
    ctx.fillRect(pad, my, Math.min(mw, viz.vuL * mw * 0.85), 8);
    ctx.fillRect(pad, my + 12, Math.min(mw, viz.vuR * mw * 0.85), 8);
  });

  // 9. ppm_correlator
  DV.registerMode("ppm_correlator", function (viz, ctx, w, h) {
    var pad = 28;
    var mw = w - pad * 2;
    var ly = h * 0.28;
    var ry = h * 0.44;
    ctx.fillStyle = "#18181B";
    DV.fillRoundRect(ctx, pad, ly, mw, 16, 4);
    DV.fillRoundRect(ctx, pad, ry, mw, 16, 4);
    ctx.fillStyle = viz.accent;
    DV.fillRoundRect(ctx, pad, ly, Math.min(mw, viz.ppmL * mw), 16, 4);
    DV.fillRoundRect(ctx, pad, ry, Math.min(mw, viz.ppmR * mw), 16, 4);
    ctx.fillStyle = "#A1A1AA";
    ctx.font = "700 10px monospace";
    ctx.textAlign = "left";
    ctx.fillText("PPM L", pad, ly - 6);
    ctx.fillText("PPM R", pad, ry - 6);

    // Phase correlation bar (-1..0..+1)
    var py = h * 0.72;
    ctx.fillStyle = "#18181B";
    ctx.fillRect(pad, py, mw, 10);
    ctx.strokeStyle = "rgba(255,255,255,0.28)";
    ctx.beginPath();
    ctx.moveTo(w * 0.5, py - 8);
    ctx.lineTo(w * 0.5, py + 18);
    ctx.stroke();

    var px = w * 0.5 + (viz.phaseRho * (mw * 0.48));
    ctx.fillStyle = viz.phaseRho < 0 ? "#EF4444" : viz.accent;
    ctx.beginPath();
    ctx.moveTo(px, py - 6);
    ctx.lineTo(px + 8, py + 5);
    ctx.lineTo(px, py + 16);
    ctx.lineTo(px - 8, py + 5);
    ctx.closePath();
    ctx.fill();
  });

  // 10. horizon_mirror
  DV.registerMode("horizon_mirror", function (viz, ctx, w, h) {
    var n = 32;
    var pad = 16;
    var midY = h * 0.5;
    var maxH = h * 0.42;
    var step = (w - pad * 2) / n;
    var bw = Math.max(3, step - 3);
    ctx.strokeStyle = rgba(viz.accentRgb, 0.35);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad, midY);
    ctx.lineTo(w - pad, midY);
    ctx.stroke();
    var i;
    for (i = 0; i < n; i++) {
      var x = (pad + i * step) | 0;
      var bh = Math.max(2, viz.smooth[i] * maxH);
      ctx.fillStyle = viz.accent;
      ctx.fillRect(x, midY - bh, bw, bh);
      ctx.fillStyle = rgba(viz.accentRgb, 0.45);
      ctx.fillRect(x, midY + 1, bw, bh * 0.85);
    }
  });

  // 11. stereo_wings
  DV.registerMode("stereo_wings", function (viz, ctx, w, h) {
    var n = 20;
    var midX = w * 0.5;
    var isPortrait = h > w;
    var padTop = isPortrait ? Math.max(72, Math.round(h * 0.13)) : 16;
    var padBot = isPortrait ? Math.max(66, Math.round(h * 0.11)) : 16;
    var usableH = Math.max(40, h - padTop - padBot);
    var step = usableH / n;
    var bh = Math.max(2, step - 3);
    var maxW = w * 0.44;
    var i;
    for (i = 0; i < n; i++) {
      var bIdx = Math.floor((i / n) * 32);
      var len = viz.smooth[bIdx] * maxW;
      var y = (padTop + i * step) | 0;
      ctx.fillStyle = viz.accent;
      ctx.fillRect(midX - len - 2, y, len, bh);
      ctx.fillRect(midX + 2, y, len, bh);
      var pk = viz.peaks[bIdx] * maxW;
      ctx.fillStyle = "#FAFAFA";
      ctx.fillRect(midX - pk - 4, y, 2, bh);
      ctx.fillRect(midX + pk + 2, y, 2, bh);
    }
  });

  // 12. fluid_wave
  DV.registerMode("fluid_wave", function (viz, ctx, w, h) {
    var layers = [
      { amp: 0.18 + viz.energy.sub * 0.34, freq: 2.0, speed: 1.1, alpha: 0.28 },
      { amp: 0.14 + viz.energy.low_mid * 0.28, freq: 3.1, speed: 1.7, alpha: 0.42 },
      { amp: 0.10 + viz.energy.high_mid * 0.24, freq: 4.4, speed: 2.3, alpha: 0.65 },
      { amp: 0.08 + viz.energy.air * 0.20, freq: 5.8, speed: 3.1, alpha: 0.95 },
    ];
    var l, x;
    var midY = h * 0.5;
    for (l = 0; l < layers.length; l++) {
      var ly = layers[l];
      ctx.strokeStyle = rgba(viz.accentRgb, ly.alpha);
      ctx.lineWidth = l === 3 ? 2.2 : 1.6;
      ctx.beginPath();
      for (x = 0; x <= w; x += 8) {
        var nx = x / w;
        var env = Math.sin(nx * Math.PI);
        var y = midY + Math.sin(nx * Math.PI * ly.freq + viz.time * ly.speed) * (h * ly.amp * env);
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  });
})(window);
