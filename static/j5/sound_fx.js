/* 3-Bus Procedural WebAudio Engine (ES6-safe, zero external audio files) */
(function (global) {
  "use strict";

  var ctx = null;
  var masterGain = null;
  var uiGain = null;
  var ambienceGain = null;
  var chimeGain = null;
  var enabled = true;
  var lastSliderTickTs = 0;
  var noiseSource = null;
  var noiseBuffers = {};
  var activeNoiseMode = "off";
  var duckTimer = null;

  function ensureContext() {
    var AC = global.AudioContext || global.webkitAudioContext;
    if (!AC) return null;
    if (!ctx) {
      try {
        ctx = new AC();
        masterGain = ctx.createGain();
        uiGain = ctx.createGain();
        ambienceGain = ctx.createGain();
        chimeGain = ctx.createGain();
        masterGain.gain.value = 0.85;
        uiGain.gain.value = 0.55;
        ambienceGain.gain.value = 0.25;
        chimeGain.gain.value = 0.65;
        uiGain.connect(masterGain);
        ambienceGain.connect(masterGain);
        chimeGain.connect(masterGain);
        masterGain.connect(ctx.destination);
      } catch (e) {
        ctx = null;
        return null;
      }
    }
    return ctx;
  }

  function unlock() {
    var ac = ensureContext();
    if (!ac) return;
    if (ac.state === "suspended" && ac.resume) {
      ac.resume().then(function () {}, function () {});
    }
  }

  function canPlayNow() {
    if (!enabled) return false;
    var ac = ctx;
    return !!(ac && ac.state === "running");
  }

  function duckAmbience() {
    if (!ambienceGain || !ctx) return;
    var now = ctx.currentTime;
    ambienceGain.gain.cancelScheduledValues(now);
    ambienceGain.gain.setValueAtTime(ambienceGain.gain.value, now);
    ambienceGain.gain.exponentialRampToValueAtTime(0.125, now + 0.12);
    if (duckTimer) clearTimeout(duckTimer);
    duckTimer = setTimeout(function () {
      if (!ambienceGain || !ctx) return;
      var t = ctx.currentTime;
      ambienceGain.gain.cancelScheduledValues(t);
      ambienceGain.gain.setValueAtTime(Math.max(0.01, ambienceGain.gain.value), t);
      ambienceGain.gain.exponentialRampToValueAtTime(0.25, t + 0.40);
    }, 650);
  }

  function playTone(bus, freqStart, freqEnd, durSec, peakGain, type) {
    if (!canPlayNow() || !bus) return;
    var now = ctx.currentTime;
    var osc = ctx.createOscillator();
    var gain = ctx.createGain();
    osc.type = type || "triangle";
    osc.frequency.setValueAtTime(freqStart, now);
    if (freqEnd && freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + durSec);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peakGain, now + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durSec);
    osc.connect(gain);
    gain.connect(bus);
    osc.onended = function () {
      try {
        osc.disconnect();
        gain.disconnect();
      } catch (e) {}
    };
    osc.start(now);
    osc.stop(now + durSec + 0.01);
  }

  function tap() {
    var jitter = 1 + (Math.random() - 0.5) * 0.08;
    playTone(uiGain, 3400 * jitter, 1800 * jitter, 0.012, 0.16, "triangle");
  }

  function toggle(isOn) {
    if (isOn) {
      playTone(uiGain, 520, 780, 0.045, 0.14, "sine");
    } else {
      playTone(uiGain, 660, 420, 0.045, 0.12, "sine");
    }
  }

  function sliderTick() {
    var nowMs = Date.now();
    if (nowMs - lastSliderTickTs < 35) return;
    lastSliderTickTs = nowMs;
    playTone(uiGain, 2200, 1400, 0.008, 0.09, "square");
  }

  function errorCue() {
    if (!canPlayNow()) return;
    playTone(uiGain, 180, 130, 0.06, 0.22, "sawtooth");
    setTimeout(function () {
      playTone(uiGain, 150, 105, 0.08, 0.18, "sawtooth");
    }, 90);
  }

  function chime(kind) {
    if (!canPlayNow()) return;
    duckAmbience();
    if (kind === "pomodoro" || kind === "done") {
      playTone(chimeGain, 523.25, 523.25, 0.36, 0.22, "sine");
      setTimeout(function () {
        playTone(chimeGain, 783.99, 783.99, 0.42, 0.18, "sine");
      }, 130);
    } else {
      playTone(chimeGain, 880.0, 880.0, 0.24, 0.20, "sine");
    }
  }

  function buildNoiseBuffer(mode) {
    if (noiseBuffers[mode]) return noiseBuffers[mode];
    var ac = ensureContext();
    if (!ac) return null;
    var sr = ac.sampleRate || 48000;
    var len = sr * 5;
    var buf = ac.createBuffer(1, len, sr);
    var out = buf.getChannelData(0);
    var i;
    if (mode === "pink") {
      var b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (i = 0; i < len; i++) {
        var white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.09;
        b6 = white * 0.115926;
      }
    } else {
      var lastOut = 0.0;
      for (i = 0; i < len; i++) {
        var w = Math.random() * 2 - 1;
        lastOut = (lastOut + 0.02 * w) / 1.02;
        out[i] = lastOut * 1.4;
      }
    }
    // Seamless 500-sample loop crossfade
    var fade = 500;
    for (i = 0; i < fade; i++) {
      var a = i / fade;
      out[i] = out[i] * a + out[len - fade + i] * (1 - a);
    }
    noiseBuffers[mode] = buf;
    return buf;
  }

  function stopNoise() {
    if (noiseSource) {
      var oldSrc = noiseSource;
      noiseSource = null;
      if (ambienceGain && ctx && ctx.state === "running") {
        var now = ctx.currentTime;
        ambienceGain.gain.cancelScheduledValues(now);
        ambienceGain.gain.setValueAtTime(Math.max(0.0001, ambienceGain.gain.value), now);
        ambienceGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.025);
        setTimeout(function () {
          try {
            oldSrc.stop();
            oldSrc.disconnect();
          } catch (e) {}
        }, 35);
      } else {
        try {
          oldSrc.stop();
          oldSrc.disconnect();
        } catch (e) {}
      }
    }
    activeNoiseMode = "off";
  }

  function setFocusNoise(mode) {
    var m = (mode === "pink" || mode === "brown") ? mode : "off";
    if (m === activeNoiseMode) return activeNoiseMode;
    stopNoise();
    if (m === "off") return "off";
    unlock();
    var ac = ensureContext();
    if (!ac) return "off";
    var buf = buildNoiseBuffer(m);
    if (!buf) return "off";
    var src = ac.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    if (ambienceGain) {
      var t = ac.currentTime;
      ambienceGain.gain.cancelScheduledValues(t);
      ambienceGain.gain.setValueAtTime(0.0001, t);
      ambienceGain.gain.linearRampToValueAtTime(0.25, t + 0.04);
    }
    src.connect(ambienceGain);
    src.start(0);
    noiseSource = src;
    activeNoiseMode = m;
    return m;
  }

  function setEnabled(flag) {
    enabled = !!flag;
    if (!enabled) stopNoise();
  }

  if (global.document) {
    global.document.addEventListener("pointerdown", unlock, { passive: true });
    global.document.addEventListener("keydown", unlock, { passive: true });
  }

  global.DeskSoundFX = {
    unlock: unlock,
    setEnabled: setEnabled,
    isEnabled: function () { return enabled; },
    tap: tap,
    toggle: toggle,
    sliderTick: sliderTick,
    error: errorCue,
    chime: chime,
    setFocusNoise: setFocusNoise,
    getFocusNoise: function () { return activeNoiseMode; },
  };
})(window);
