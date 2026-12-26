/* Core OLED 24-Mode Canvas2D Visualizer Engine (ES6-safe, Chrome 70+ compatible) */
(function (global) {
  "use strict";

  var MODES = {};
  var ALIASES = {
    bars: "equalizer_cols",
    mirror: "horizon_mirror",
    radial: "radial_bars",
  };

  function registerMode(id, fn) {
    MODES[id] = fn;
  }

  function resolveModeId(id) {
    var key = id || "equalizer_cols";
    if (ALIASES[key]) key = ALIASES[key];
    return MODES[key] ? key : "equalizer_cols";
  }

  function fillRoundRect(ctx, x, y, w, h, r) {
    var rad = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
    ctx.fill();
  }

  function strokeRoundRect(ctx, x, y, w, h, r) {
    var rad = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
    ctx.stroke();
  }

  function hexToRgb(hex) {
    var clean = (hex || "#F5A623").replace("#", "");
    if (clean.length !== 6) return [245, 166, 35];
    return [
      parseInt(clean.slice(0, 2), 16) || 0,
      parseInt(clean.slice(2, 4), 16) || 0,
      parseInt(clean.slice(4, 6), 16) || 0,
    ];
  }

  function buildScanlinePattern(ctx) {
    var p = document.createElement("canvas");
    p.width = 4;
    p.height = 4;
    var pg = p.getContext("2d");
    pg.fillStyle = "rgba(0,0,0,0)";
    pg.fillRect(0, 0, 4, 4);
    pg.fillStyle = "rgba(0,0,0,0.82)";
    pg.fillRect(0, 3, 4, 1);
    return ctx.createPattern(p, "repeat");
  }

  function VisualizerInstance(canvas, opts) {
    this.canvas = canvas;
    if (canvas && canvas.setAttribute) {
      canvas.setAttribute("dir", "ltr");
    }
    this.ctx = canvas.getContext("2d", { alpha: false });
    if (this.ctx && "direction" in this.ctx) {
      this.ctx.direction = "ltr";
    }
    this.opts = opts || {};
    this.mode = resolveModeId(this.opts.mode || "equalizer_cols");
    this.accent = this.opts.accent || "#F5A623";
    this.accentRgb = hexToRgb(this.accent);
    this.displayFont = this.opts.displayFont || "BarlowCondensed";
    this.maxDpr = this.opts.maxDpr || 1.5;
    this.reducedMotion = !!(
      global.matchMedia && global.matchMedia("(prefers-reduced-motion: reduce)").matches
    );

    this.width = 320;
    this.height = 180;
    this.dpr = 1;
    this.running = false;
    this.rafId = 0;
    this.lastFrameTs = 0;
    this.lastSoundTs = 0;
    this.demoUntilTs = 0;

    // Adaptive 60 -> 30fps thermal governor
    this.ewmaDrawMs = 4.0;
    this.slowFrames = 0;
    this.fastFrames = 0;
    this.minInterval = 16;
    this.fpsEstimate = 60;

    // Pre-allocated DSP smoothing & physics buffers (zero per-frame allocations)
    this.numBands = 32;
    this.rawBands = new Float32Array(32);
    this.smooth = new Float32Array(32);
    this.peaks = new Float32Array(32);
    this.peakVel = new Float32Array(32);
    this.peakHold = new Float32Array(32);
    this.wave = new Float32Array(64);
    this.waveL = new Float32Array(48);
    this.waveR = new Float32Array(48);
    this.rms = 0;
    this.rmsL = 0;
    this.rmsR = 0;
    this.db = -60;
    this.phaseRho = 0;
    this.bpm = 0;
    this.beatPulse = 0;
    this.energy = { sub: 0, low_mid: 0, high_mid: 0, air: 0 };
    this.silent = true;
    this.dirty = true;
    this.time = 0;

    // IEC 60268-17 2nd-order VU spring-damper ODE state (L/R)
    this.vuL = 0;
    this.vuLv = 0;
    this.vuR = 0;
    this.vuRv = 0;
    this.ppmL = 0;
    this.ppmR = 0;

    // Reusable visual state for specialized modes
    this.scanPattern = buildScanlinePattern(this.ctx);
    this.ridgeHistory = [];
    this.beatRings = [];
    this.stars = null;
    this.radarBlips = [];
    this.reelAngle = 0;
    this.vinylAngle = 0;
    this.harmRatioIdx = 0;
    this.radarAngle = 0;
    this.waterfallCanvas = null;
    this.waterfallCtx = null;

    // Cached 128x128 circular cover art canvas
    this.artCanvas = document.createElement("canvas");
    this.artCanvas.width = 128;
    this.artCanvas.height = 128;
    this.artCtx = this.artCanvas.getContext("2d");
    this.artHash = "";
    this.hasArt = false;

    this.resize();
  }

  VisualizerInstance.prototype.setAccent = function (hex) {
    if (!hex || hex === this.accent) return;
    this.accent = hex;
    this.accentRgb = hexToRgb(hex);
    this.dirty = true;
  };

  VisualizerInstance.prototype.setDisplayFont = function (family) {
    if (family) this.displayFont = family;
  };

  VisualizerInstance.prototype.setMode = function (modeId) {
    var next = resolveModeId(modeId);
    if (next !== this.mode) {
      this.mode = next;
      this.dirty = true;
      if (this.silent) this.renderFrame(0.016);
    }
  };

  VisualizerInstance.prototype.setDemo = function (ms) {
    this.demoUntilTs = Date.now() + Math.max(1000, ms || 5000);
    this.lastSoundTs = Date.now();
    this.silent = false;
    this.dirty = true;
  };

  VisualizerInstance.prototype.setArt = function (url, hash) {
    if (!url || !hash) {
      this.hasArt = false;
      this.artHash = "";
      return;
    }
    if (hash === this.artHash) return;
    this.artHash = hash;
    var self = this;
    var img = new Image();
    img.onload = function () {
      var g = self.artCtx;
      if (!g || !self.artCanvas) return;
      g.clearRect(0, 0, 128, 128);
      g.save();
      g.beginPath();
      g.arc(64, 64, 63, 0, Math.PI * 2);
      g.closePath();
      g.clip();
      g.drawImage(img, 0, 0, 128, 128);
      g.restore();
      self.hasArt = true;
      self.dirty = true;
    };
    img.src = url;
  };

  VisualizerInstance.prototype.resize = function () {
    var rect = this.canvas.getBoundingClientRect();
    var w = Math.max(120, Math.floor(rect.width || this.canvas.width || 320));
    var h = Math.max(80, Math.floor(rect.height || this.canvas.height || 180));
    var dpr = Math.min(global.devicePixelRatio || 1, this.maxDpr);
    if (w === this.width && h === this.height && dpr === this.dpr) return;
    this.width = w;
    this.height = h;
    this.dpr = dpr;
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.dirty = true;
  };

  VisualizerInstance.prototype.pushFrame = function (frame) {
    if (!frame) return;
    var b = frame.bands || [];
    var n = Math.min(32, b.length);
    var i;
    for (i = 0; i < 32; i++) {
      this.rawBands[i] = i < n ? (b[i] || 0) / 255.0 : 0;
    }
    var w = frame.wave || [];
    for (i = 0; i < 64; i++) {
      this.wave[i] = i < w.length ? (w[i] || 0) / 127.0 : 0;
    }
    var wl = frame.wave_l || [];
    var wr = frame.wave_r || [];
    for (i = 0; i < 48; i++) {
      this.waveL[i] = i < wl.length ? (wl[i] || 0) / 127.0 : this.wave[i % 64];
      this.waveR[i] = i < wr.length ? (wr[i] || 0) / 127.0 : this.wave[i % 64];
    }
    this.rms = Number(frame.rms || 0);
    this.rmsL = Number(frame.rms_l !== undefined ? frame.rms_l : this.rms);
    this.rmsR = Number(frame.rms_r !== undefined ? frame.rms_r : this.rms);
    this.db = Number(frame.db !== undefined ? frame.db : -60);
    this.phaseRho = Number(frame.phase_rho || 0);
    this.bpm = Number(frame.bpm || 0);
    if (frame.energy) {
      this.energy.sub = Number(frame.energy.sub || 0);
      this.energy.low_mid = Number(frame.energy.low_mid || 0);
      this.energy.high_mid = Number(frame.energy.high_mid || 0);
      this.energy.air = Number(frame.energy.air || 0);
    }
    if (frame.beat) {
      this.beatPulse = Math.max(this.beatPulse, 0.75 + Number(frame.beat_strength || 0) * 0.25);
      this.harmRatioIdx = (this.harmRatioIdx + 1) % 4;
      this.beatRings.push({ r: 8, alpha: 0.95 });
      if (this.beatRings.length > 8) this.beatRings.shift();
    }
    if (!frame.silent) {
      this.lastSoundTs = Date.now();
      this.silent = false;
    } else if (Date.now() > this.demoUntilTs) {
      this.silent = (Date.now() - this.lastSoundTs) > 2000;
    }
    this.dirty = true;
  };

  VisualizerInstance.prototype.stepPhysics = function (dt) {
    var i;
    var atk = 1.0 - Math.exp(-dt / 0.018);
    var rel = 1.0 - Math.exp(-dt / 0.140);
    for (i = 0; i < 32; i++) {
      var target = this.silent ? 0 : this.rawBands[i];
      var cur = this.smooth[i];
      cur += (target - cur) * (target > cur ? atk : rel);
      this.smooth[i] = cur < 0.002 ? 0 : cur;

      if (cur >= this.peaks[i]) {
        this.peaks[i] = cur;
        this.peakHold[i] = 0.45;
        this.peakVel[i] = 0;
      } else if (this.peakHold[i] > 0) {
        this.peakHold[i] -= dt;
      } else {
        this.peakVel[i] += 1.8 * dt;
        this.peaks[i] = Math.max(0, this.peaks[i] - this.peakVel[i] * dt);
      }
    }

    // IEC 60268-17 2nd-order VU spring-damper ODE (4 Euler substeps)
    var wn = 13.512;
    var zeta = 0.81272;
    var subDt = Math.min(0.05, dt) / 4;
    var targetL = this.silent ? 0 : Math.min(1.25, this.rmsL * 2.4);
    var targetR = this.silent ? 0 : Math.min(1.25, this.rmsR * 2.4);
    for (i = 0; i < 4; i++) {
      var accL = wn * wn * (targetL - this.vuL) - 2 * zeta * wn * this.vuLv;
      this.vuLv += accL * subDt;
      this.vuL += this.vuLv * subDt;
      var accR = wn * wn * (targetR - this.vuR) - 2 * zeta * wn * this.vuRv;
      this.vuRv += accR * subDt;
      this.vuR += this.vuRv * subDt;
    }

    // DIN PPM decay (~13.33 dB/s equivalent)
    var ppmDecay = dt * 0.65;
    this.ppmL = Math.max(targetL * 0.9, this.ppmL - ppmDecay);
    this.ppmR = Math.max(targetR * 0.9, this.ppmR - ppmDecay);

    this.beatPulse = Math.max(0, this.beatPulse - dt * 3.4);
    this.time += dt;
    if (!this.silent && !this.reducedMotion) {
      this.reelAngle += dt * (1.2 + this.energy.sub * 1.4);
      this.vinylAngle += dt * 3.49; // 33 1/3 RPM
      this.radarAngle += dt * 2.1;
    }
  };

  VisualizerInstance.prototype.renderFrame = function (dt) {
    var t0 = global.performance ? global.performance.now() : Date.now();
    this.stepPhysics(dt);

    var ctx = this.ctx;
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, this.width, this.height);

    var renderer = MODES[this.mode] || MODES.equalizer_cols;
    if (renderer) {
      renderer(this, ctx, this.width, this.height, dt);
    }

    var drawMs = (global.performance ? global.performance.now() : Date.now()) - t0;
    this.ewmaDrawMs = this.ewmaDrawMs * 0.85 + drawMs * 0.15;
    if (this.ewmaDrawMs > 11.0) {
      this.slowFrames++;
      this.fastFrames = 0;
      if (this.slowFrames >= 45) {
        this.minInterval = 32;
        this.fpsEstimate = 30;
      }
    } else if (this.ewmaDrawMs < 5.0) {
      this.fastFrames++;
      this.slowFrames = 0;
      if (this.fastFrames >= 120) {
        this.minInterval = 16;
        this.fpsEstimate = 60;
      }
    }
  };

  VisualizerInstance.prototype.start = function () {
    if (this.running) return;
    this.running = true;
    this.lastFrameTs = 0;
    var self = this;

    function tick(now) {
      if (!self.running) return;
      self.rafId = global.requestAnimationFrame(tick);
      if (!self.lastFrameTs) self.lastFrameTs = now;
      var elapsed = now - self.lastFrameTs;
      if (elapsed < self.minInterval) return;

      // 2s silence auto-sleep: skip heavy redraws when settled at zero
      if (self.silent && !self.dirty && Date.now() > self.demoUntilTs) {
        return;
      }
      var dt = Math.min(0.06, elapsed / 1000.0);
      self.lastFrameTs = now;
      self.renderFrame(dt);
      if (self.silent && self.vuL < 0.005 && self.vuR < 0.005) {
        self.dirty = false;
      }
    }
    this.rafId = global.requestAnimationFrame(tick);
  };

  VisualizerInstance.prototype.stop = function () {
    this.running = false;
    if (this.rafId) {
      global.cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  };

  VisualizerInstance.prototype.dispose = function () {
    this.stop();
    if (this.waterfallCanvas) {
      this.waterfallCanvas.width = 0;
      this.waterfallCanvas.height = 0;
      this.waterfallCanvas = null;
      this.waterfallCtx = null;
    }
    if (this.artCanvas) {
      this.artCanvas.width = 0;
      this.artCanvas.height = 0;
      this.artCanvas = null;
      this.artCtx = null;
    }
  };

  global.DeskViz = {
    registerMode: registerMode,
    resolveModeId: resolveModeId,
    VisualizerInstance: VisualizerInstance,
    fillRoundRect: fillRoundRect,
    strokeRoundRect: strokeRoundRect,
    hexToRgb: hexToRgb,
  };
})(window);
