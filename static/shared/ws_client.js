/* Shared reconnecting WebSocket client (ES6-safe, Chrome 70+, stale reaper & FFT mailbox). */

(function (global) {
  "use strict";

  function fetchWithTimeout(url, opts, timeoutMs) {
    var ms = timeoutMs || 4500;
    var options = opts ? Object.assign({}, opts) : {};
    if (typeof global.AbortController === "function" && !options.signal) {
      var ctrl = new global.AbortController();
      options.signal = ctrl.signal;
      var tid = setTimeout(function () {
        try { ctrl.abort(); } catch (e) {}
      }, ms);
      return fetch(url, options).then(
        function (res) {
          clearTimeout(tid);
          return res;
        },
        function (err) {
          clearTimeout(tid);
          throw err;
        }
      );
    }
    return new Promise(function (resolve, reject) {
      var done = false;
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        reject(new Error("Request timeout"));
      }, ms);
      fetch(url, options).then(
        function (res) {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve(res);
        },
        function (err) {
          if (done) return;
          done = true;
          clearTimeout(timer);
          reject(err);
        }
      );
    });
  }

  function DeskWSClient(url) {
    this.url = url || this._defaultUrl();
    this.ws = null;
    this.listeners = {};
    this.connected = false;
    this.backoffMs = 1000;
    this.maxBackoffMs = 15000;
    this.pingTimer = null;
    this.reconnectTimer = null;
    this.closedByUser = false;
    this.lastRxTs = 0;
    this.lastPingTs = 0;
    this.rttMs = null;
    this.audioFftSubscribed = true;
    this.latestFFT = null;
    this.fftDirty = false;
    this._bindWakeProbes();
  }

  DeskWSClient.prototype._defaultUrl = function () {
    var proto = location.protocol === "https:" ? "wss:" : "ws:";
    return proto + "//" + location.host + "/ws";
  };

  DeskWSClient.prototype._bindWakeProbes = function () {
    var self = this;
    if (global.addEventListener) {
      global.addEventListener("online", function () {
        self._wakeProbe();
      });
    }
    if (global.document && global.document.addEventListener) {
      global.document.addEventListener("visibilitychange", function () {
        if (!global.document.hidden) {
          self._wakeProbe();
        }
      });
    }
  };

  DeskWSClient.prototype._wakeProbe = function () {
    if (this.closedByUser) return;
    if (!this.ws || this.ws.readyState === 3) {
      if (this.reconnectTimer) {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }
      this.backoffMs = 1000;
      this.connect();
      return;
    }
    if (this.ws.readyState === 1) {
      if (this.lastRxTs > 0 && Date.now() - this.lastRxTs > 22000) {
        try { this.ws.close(); } catch (e) {}
      } else {
        this.lastPingTs = Date.now();
        this.send({ type: "ping", ts: this.lastPingTs });
      }
    }
  };

  DeskWSClient.prototype.on = function (event, fn) {
    var self = this;
    if (!this.listeners[event]) this.listeners[event] = [];
    this.listeners[event].push(fn);
    return function () {
      var list = self.listeners[event] || [];
      self.listeners[event] = list.filter(function (f) { return f !== fn; });
    };
  };

  DeskWSClient.prototype.emit = function (event, data) {
    var list = this.listeners[event] || [];
    for (var i = 0; i < list.length; i++) {
      try {
        list[i](data);
      } catch (err) {
        if (global.console && global.console.error) {
          global.console.error("WS listener error:", event, err);
        }
      }
    }
  };

  DeskWSClient.prototype.setAudioFFT = function (enabled) {
    var flag = !!enabled;
    if (this.audioFftSubscribed === flag && this.connected) return;
    this.audioFftSubscribed = flag;
    if (this.connected) {
      this.send({ type: "subscribe", audio_fft: flag });
    }
  };

  DeskWSClient.prototype.consumeFFT = function () {
    if (!this.fftDirty) return null;
    this.fftDirty = false;
    return this.latestFFT;
  };

  DeskWSClient.prototype.connect = function () {
    var self = this;
    if (this.closedByUser) return;
    if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) return;
    var sock;
    try {
      sock = new WebSocket(this.url);
    } catch (err) {
      this._scheduleReconnect();
      return;
    }
    this.ws = sock;

    sock.onopen = function () {
      if (self.ws !== sock) return;
      self.connected = true;
      self.backoffMs = 1000;
      self.lastRxTs = Date.now();
      self.send({ type: "subscribe", audio_fft: self.audioFftSubscribed });
      self.emit("status", { connected: true });
      self._startHeartbeat();
    };

    sock.onmessage = function (ev) {
      if (self.ws !== sock) return;
      self.lastRxTs = Date.now();
      var msg;
      try {
        msg = JSON.parse(ev.data);
      } catch (err) {
        return;
      }
      if (!msg || !msg.type) return;
      if (msg.type === "pong") {
        if (msg.ts) {
          self.rttMs = Math.max(0, Date.now() - Number(msg.ts));
        }
        self.emit("pong", { rtt_ms: self.rttMs, ts: msg.ts });
        return;
      }
      if (msg.type === "audio_fft") {
        self.latestFFT = msg.data;
        self.fftDirty = true;
        self.emit("audio_fft", msg.data);
        return;
      }
      self.emit(msg.type, msg.data);
    };

    sock.onerror = function () {
      if (self.ws !== sock) return;
      // onclose handles reconnect
    };

    sock.onclose = function () {
      if (self.ws !== sock) return;
      self._stopHeartbeat();
      var wasConnected = self.connected;
      self.connected = false;
      self.emit("status", { connected: false, wasConnected: wasConnected });
      self._scheduleReconnect();
    };
  };

  DeskWSClient.prototype.reconnectNow = function () {
    this.closedByUser = false;
    this._stopHeartbeat();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.backoffMs = 1000;
    if (this.ws) {
      var old = this.ws;
      this.ws = null;
      try { old.close(); } catch (e) {}
    }
    this.connected = false;
    this.emit("status", { connected: false, wasConnected: true });
    this.connect();
  };

  DeskWSClient.prototype._startHeartbeat = function () {
    var self = this;
    this._stopHeartbeat();
    this.pingTimer = setInterval(function () {
      if (!self.ws || self.ws.readyState !== 1) return;
      if (self.lastRxTs > 0 && Date.now() - self.lastRxTs > 22000) {
        try { self.ws.close(); } catch (e) {}
        return;
      }
      self.lastPingTs = Date.now();
      self.send({ type: "ping", ts: self.lastPingTs });
    }, 10000);
  };

  DeskWSClient.prototype._stopHeartbeat = function () {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  };

  DeskWSClient.prototype._scheduleReconnect = function () {
    var self = this;
    if (this.closedByUser || this.reconnectTimer) return;
    var base = this.backoffMs;
    // ±25% random jitter
    var wait = Math.max(400, Math.round(base * (0.75 + Math.random() * 0.5)));
    this.backoffMs = Math.min(this.maxBackoffMs, Math.round(base * 1.6));
    this.reconnectTimer = setTimeout(function () {
      self.reconnectTimer = null;
      self.connect();
    }, wait);
  };

  DeskWSClient.prototype.send = function (obj) {
    if (this.ws && this.ws.readyState === 1) {
      this.ws.send(JSON.stringify(obj));
      return true;
    }
    return false;
  };

  DeskWSClient.prototype.close = function () {
    this.closedByUser = true;
    this._stopHeartbeat();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch (e) {
        // ignore
      }
    }
  };

  global.DeskWSClient = DeskWSClient;
  global.DeskFetchWithTimeout = fetchWithTimeout;
})(window);
