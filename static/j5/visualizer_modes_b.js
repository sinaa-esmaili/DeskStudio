/* Visualizer Modes 13–24 (Scope, Artistic, Spatial — ES6-safe) */
(function (global) {
  "use strict";

  var DV = global.DeskViz;

  function rgba(rgb, a) {
    return "rgba(" + rgb[0] + "," + rgb[1] + "," + rgb[2] + "," + a + ")";
  }

  // 13. oscilloscope (Tektronix 10x6 graticule + dual-trace real waveform)
  DV.registerMode("oscilloscope", function (viz, ctx, w, h) {
    var i;
    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (i = 1; i < 10; i++) {
      var gx = (w / 10) * i;
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, h);
    }
    for (i = 1; i < 6; i++) {
      var gy = (h / 6) * i;
      ctx.moveTo(0, gy);
      ctx.lineTo(w, gy);
    }
    ctx.stroke();

    var midY = h * 0.5;
    // Glow pass
    ctx.strokeStyle = rgba(viz.accentRgb, 0.25);
    ctx.lineWidth = 5;
    ctx.beginPath();
    for (i = 0; i < 64; i++) {
      var x = (i / 63) * w;
      var y = midY - viz.wave[i] * (h * 0.36);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Crisp trace
    ctx.strokeStyle = viz.accent;
    ctx.lineWidth = 2;
    ctx.stroke();
  });

  // 14. lissajous (45-deg rotated M/S vector goniometer)
  DV.registerMode("lissajous", function (viz, ctx, w, h) {
    var cx = w * 0.5;
    var cy = h * 0.46;
    var r = Math.min(w, h) * 0.38;
    ctx.strokeStyle = "rgba(255,255,255,0.14)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.moveTo(cx - r, cy);
    ctx.lineTo(cx + r, cy);
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx, cy + r);
    ctx.stroke();

    ctx.strokeStyle = viz.accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    var i;
    for (i = 0; i < 48; i++) {
      var lv = viz.waveL[i];
      var rv = viz.waveR[i];
      var px = cx + (lv - rv) * 0.707 * r * 0.9;
      var py = cy - (lv + rv) * 0.707 * r * 0.9;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  });

  // 15. harmonograph (beat-stepped Lissajous mandala)
  DV.registerMode("harmonograph", function (viz, ctx, w, h) {
    var ratios = [[3, 2], [4, 3], [5, 4], [5, 3]];
    var rr = ratios[viz.harmRatioIdx % ratios.length];
    var cx = w * 0.5;
    var cy = h * 0.5;
    var rx = w * 0.34 * (0.65 + viz.energy.sub * 0.35);
    var ry = h * 0.36 * (0.65 + viz.energy.low_mid * 0.35);
    ctx.strokeStyle = rgba(viz.accentRgb, 0.85);
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    var i;
    for (i = 0; i <= 180; i++) {
      var t = (i / 180) * Math.PI * 2;
      var x = cx + Math.sin(rr[0] * t + viz.time * 0.8) * rx;
      var y = cy + Math.sin(rr[1] * t) * ry;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  });

  // 16. ridge_plot (Joy Division Unknown Pleasures masked ridgelines)
  DV.registerMode("ridge_plot", function (viz, ctx, w, h) {
    if (!viz.silent || viz.ridgeHistory.length === 0) {
      var snap = new Float32Array(32);
      var k;
      for (k = 0; k < 32; k++) snap[k] = viz.smooth[k];
      viz.ridgeHistory.unshift(snap);
      if (viz.ridgeHistory.length > 22) viz.ridgeHistory.pop();
    }
    var rows = viz.ridgeHistory.length;
    var topPad = 48;
    var usableH = Math.max(60, h - topPad - 18);
    var i, j;
    for (i = rows - 1; i >= 0; i--) {
      var row = viz.ridgeHistory[i];
      var by = topPad + (1 - i / Math.max(1, 21)) * usableH;
      ctx.beginPath();
      ctx.moveTo(20, by);
      for (j = 0; j < 32; j++) {
        var nx = j / 31;
        var env = Math.sin(nx * Math.PI);
        var x = 20 + nx * (w - 40);
        var y = by - row[j] * env * 38;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(w - 20, by);
      ctx.fillStyle = "#000000";
      ctx.fill();
      ctx.strokeStyle = i === 0 ? viz.accent : rgba(viz.accentRgb, Math.max(0.18, 1 - i / 22));
      ctx.lineWidth = i === 0 ? 1.8 : 1.1;
      ctx.stroke();
    }
  });

  // 17. waterfall (offscreen self-blit scrolling spectrogram — zero ImageData)
  DV.registerMode("waterfall", function (viz, ctx, w, h) {
    if (!viz.waterfallCanvas) {
      viz.waterfallCanvas = document.createElement("canvas");
      viz.waterfallCanvas.width = 120;
      viz.waterfallCanvas.height = 64;
      viz.waterfallCtx = viz.waterfallCanvas.getContext("2d");
      viz.waterfallCtx.fillStyle = "#000000";
      viz.waterfallCtx.fillRect(0, 0, 120, 64);
    }
    var wc = viz.waterfallCtx;
    wc.drawImage(viz.waterfallCanvas, -1, 0);
    var i;
    for (i = 0; i < 32; i++) {
      var v = viz.smooth[i];
      wc.fillStyle = v > 0.8 ? "#FAFAFA" : rgba(viz.accentRgb, Math.min(1, v * 1.15));
      wc.fillRect(119, 62 - i * 2, 1, 2);
    }
    ctx.drawImage(viz.waterfallCanvas, 0, 0, w, h);
  });

  // 18. polar_wave
  DV.registerMode("polar_wave", function (viz, ctx, w, h) {
    var cx = w * 0.5;
    var cy = h * 0.5;
    var baseR = Math.min(w, h) * 0.28 + viz.energy.sub * 14;
    ctx.strokeStyle = viz.accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    var i;
    for (i = 0; i <= 64; i++) {
      var idx = i % 64;
      var a = (i / 64) * Math.PI * 2;
      var r = baseR + viz.wave[idx] * Math.min(w, h) * 0.16;
      var x = cx + Math.cos(a) * r;
      var y = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  });

  // 19. radial_bars
  DV.registerMode("radial_bars", function (viz, ctx, w, h) {
    var cx = w * 0.5;
    var cy = h * 0.5;
    var inner = Math.min(w, h) * 0.20;
    var maxLen = Math.min(w, h) * 0.26;
    ctx.strokeStyle = "rgba(255,255,255,0.16)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, inner - 3, 0, Math.PI * 2);
    ctx.stroke();
    var i;
    for (i = 0; i < 32; i++) {
      var a = (i / 32) * Math.PI * 2 - Math.PI * 0.5;
      var len = 3 + viz.smooth[i] * maxLen;
      ctx.strokeStyle = viz.smooth[i] > 0.78 ? "#FAFAFA" : viz.accent;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
      ctx.lineTo(cx + Math.cos(a) * (inner + len), cy + Math.sin(a) * (inner + len));
      ctx.stroke();
    }
  });

  // 20. beat_rings
  DV.registerMode("beat_rings", function (viz, ctx, w, h, dt) {
    var cx = w * 0.5;
    var cy = h * 0.5;
    var maxR = Math.min(w, h) * 0.52;
    var i;
    for (i = viz.beatRings.length - 1; i >= 0; i--) {
      var ring = viz.beatRings[i];
      ring.r += dt * (viz.reducedMotion ? 70 : 185);
      ring.alpha -= dt * 0.95;
      if (ring.alpha <= 0 || ring.r > maxR) {
        viz.beatRings.splice(i, 1);
        continue;
      }
      ctx.strokeStyle = rgba(viz.accentRgb, ring.alpha);
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(cx, cy, ring.r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = "#F4F4F5";
    ctx.font = "700 22px " + viz.displayFont + ", monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(viz.bpm > 0 ? viz.bpm + " BPM" : "-- BPM", cx, cy);
    ctx.textBaseline = "alphabetic";
  });

  // 21. tick_arc (Porsche GT3 RS 240-deg 48-tick tachometer + shift crown)
  DV.registerMode("tick_arc", function (viz, ctx, w, h) {
    var cx = w * 0.5;
    var cy = h * 0.58;
    var r = Math.min(w, h) * 0.40;
    var startA = Math.PI * 0.833;
    var spanA = Math.PI * 1.333;
    var ticks = 48;
    var lit = Math.round(Math.min(1, viz.rms * 2.8) * ticks);
    var i;
    for (i = 0; i < ticks; i++) {
      var a = startA + (i / (ticks - 1)) * spanA;
      var len = i % 6 === 0 ? 14 : 8;
      ctx.strokeStyle = i < lit ? (i > 40 ? "#EF4444" : viz.accent) : "rgba(255,255,255,0.14)";
      ctx.lineWidth = i % 6 === 0 ? 3 : 2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * (r - len), cy + Math.sin(a) * (r - len));
      ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      ctx.stroke();
    }
    ctx.fillStyle = "#F4F4F5";
    ctx.font = "700 24px " + viz.displayFont + ", monospace";
    ctx.textAlign = "center";
    ctx.fillText(viz.db.toFixed(1) + " dB", cx, cy + 8);
  });

  // 22. horizon_3d (pure-2D perspective 16-band centered skyline)
  DV.registerMode("horizon_3d", function (viz, ctx, w, h) {
    var horizonY = h * 0.36;
    var cx = w * 0.5;
    var span = w * 0.82;
    ctx.strokeStyle = rgba(viz.accentRgb, 0.25);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, horizonY);
    ctx.lineTo(w, horizonY);
    ctx.stroke();
    var i;
    for (i = 0; i < 16; i++) {
      var nx = (i / 15) - 0.5;
      var depth = 1.0 - Math.abs(nx) * 0.65;
      var z = 200 + (1.0 - depth) * 260;
      var s = 220 / z;
      var bh = Math.max(4, viz.smooth[i * 2] * 92 * s);
      var bw = Math.max(6, 18 * s);
      var px = cx + nx * span;
      var py = horizonY + 88 * s;
      ctx.fillStyle = rgba(viz.accentRgb, Math.max(0.30, 0.45 + depth * 0.55));
      ctx.fillRect(px - bw * 0.5, py - bh, bw, bh);
    }
  });

  // 23. starfield_warp (120 stars + central radial ring)
  DV.registerMode("starfield_warp", function (viz, ctx, w, h, dt) {
    if (!viz.stars) {
      viz.stars = [];
      var k;
      for (k = 0; k < 120; k++) {
        viz.stars.push({
          x: (Math.random() - 0.5) * 2,
          y: (Math.random() - 0.5) * 2,
          z: Math.random(),
        });
      }
    }
    var cx = w * 0.5;
    var cy = h * 0.5;
    var speed = viz.reducedMotion ? 0.12 : (0.35 + viz.energy.sub * 1.4 + viz.beatPulse * 0.9);
    var i;
    ctx.fillStyle = "#F4F4F5";
    for (i = 0; i < viz.stars.length; i++) {
      var st = viz.stars[i];
      st.z -= dt * speed;
      if (st.z <= 0.05) {
        st.x = (Math.random() - 0.5) * 2;
        st.y = (Math.random() - 0.5) * 2;
        st.z = 1.0;
      }
      var sx = cx + (st.x / st.z) * (w * 0.45);
      var sy = cy + (st.y / st.z) * (h * 0.45);
      var sz = Math.max(1, (1 - st.z) * 3);
      ctx.fillRect(sx, sy, sz, sz);
    }
    var rr = Math.min(w, h) * 0.14;
    ctx.strokeStyle = viz.accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, rr + viz.energy.sub * 12, 0, Math.PI * 2);
    ctx.stroke();
  });

  // 24. radar_sweep
  DV.registerMode("radar_sweep", function (viz, ctx, w, h, dt) {
    var cx = w * 0.5;
    var cy = h * 0.5;
    var r = Math.min(w, h) * 0.44;
    var i;
    ctx.strokeStyle = rgba(viz.accentRgb, 0.22);
    ctx.lineWidth = 1;
    for (i = 1; i <= 3; i++) {
      ctx.beginPath();
      ctx.arc(cx, cy, (r * i) / 3, 0, Math.PI * 2);
      ctx.stroke();
    }
    // Sweep beam
    ctx.strokeStyle = viz.accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(viz.radarAngle) * r, cy + Math.sin(viz.radarAngle) * r);
    ctx.stroke();

    if (!viz.silent && viz.energy.sub > 0.2) {
      viz.radarBlips.push({
        a: viz.radarAngle,
        d: 0.25 + (Math.min(1, viz.energy.high_mid * 1.4)) * 0.68,
        alpha: 0.95,
      });
      if (viz.radarBlips.length > 28) viz.radarBlips.shift();
    }
    for (i = viz.radarBlips.length - 1; i >= 0; i--) {
      var b = viz.radarBlips[i];
      b.alpha -= dt * 0.42;
      if (b.alpha <= 0) {
        viz.radarBlips.splice(i, 1);
        continue;
      }
      ctx.fillStyle = rgba(viz.accentRgb, b.alpha);
      ctx.beginPath();
      ctx.arc(cx + Math.cos(b.a) * r * b.d, cy + Math.sin(b.a) * r * b.d, 3, 0, Math.PI * 2);
      ctx.fill();
    }
  });
})(window);
