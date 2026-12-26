/* Local offline SVG icon loader with in-memory cache & in-flight fetch dedup (ES6-safe). */

(function (global) {
  "use strict";

  var cache = new Map();
  var inFlight = new Map();
  var manifestMap = null;
  var manifestPromise = null;

  function fetchJson(url) {
    if (global.DeskFetchWithTimeout) {
      return global.DeskFetchWithTimeout(url, null, 4500);
    }
    return fetch(url);
  }

  function loadManifest() {
    if (manifestMap && manifestMap.size > 0) return Promise.resolve(manifestMap);
    if (manifestPromise) return manifestPromise;
    manifestPromise = fetchJson("/api/icons")
      .then(function (r) { return r.ok ? r.json() : { items: [] }; })
      .then(function (d) {
        manifestMap = new Map();
        var items = d.items || [];
        for (var i = 0; i < items.length; i++) {
          manifestMap.set(items[i].id, items[i]);
        }
        manifestPromise = null;
        return manifestMap;
      }, function () {
        manifestPromise = null;
        manifestMap = new Map();
        return manifestMap;
      });
    return manifestPromise;
  }

  function ensureManifest() {
    if (manifestMap && manifestMap.size > 0) return Promise.resolve(manifestMap);
    manifestMap = null;
    return loadManifest();
  }

  function resolveUrl(iconId) {
    if (!iconId) return "/assets/icons/lucide/zap.svg";
    if (iconId.indexOf("/") === 0) return iconId;
    if (iconId.indexOf("lucide:") === 0) return "/assets/icons/lucide/" + iconId.slice(7) + ".svg";
    if (iconId.indexOf("brand:") === 0) return "/assets/icons/brands/" + iconId.slice(6) + ".svg";
    if (iconId.indexOf("custom:") === 0) return "/media/custom-icons/" + encodeURIComponent(iconId.slice(7));
    if (manifestMap && manifestMap.has(iconId)) return manifestMap.get(iconId).path;
    return "/assets/icons/lucide/" + iconId + ".svg";
  }

  function fetchSvg(url) {
    if (cache.has(url)) return Promise.resolve(cache.get(url));
    if (/\.(png|webp|jpg|jpeg)$/i.test(url)) {
      var html = '<img src="' + url + '" alt="" class="ds-icon-img">';
      cache.set(url, html);
      return Promise.resolve(html);
    }
    if (inFlight.has(url)) return inFlight.get(url);

    var req = fetchJson(url)
      .then(function (r) { return r.ok ? r.text() : ""; })
      .then(function (svg) {
        inFlight.delete(url);
        if (svg && svg.indexOf("<svg") >= 0) {
          cache.set(url, svg);
          return svg;
        }
        return "";
      }, function () {
        inFlight.delete(url);
        return "";
      });

    inFlight.set(url, req);
    return req;
  }

  function renderIcon(el, iconId, size) {
    if (!el) return;
    var url = resolveUrl(iconId);
    var sz = size || 20;
    var isDirectIcon = el.classList && el.classList.contains("ds-icon");
    el.dataset.icon = iconId || "";
    if (isDirectIcon) {
      el.style.width = sz + "px";
      el.style.height = sz + "px";
    }
    var wrap = function (markup) {
      if (isDirectIcon) return markup;
      return '<span class="ds-icon" style="width:' + sz + 'px;height:' + sz + 'px">' + markup + '</span>';
    };
    if (cache.has(url)) {
      el.innerHTML = wrap(cache.get(url));
      return;
    }
    fetchSvg(url).then(function (markup) {
      if (el.dataset.icon !== (iconId || "")) return;
      el.innerHTML = markup ? wrap(markup) : "";
    });
  }

  function iconSpan(iconId, size, cls) {
    var span = document.createElement("span");
    span.className = "ds-icon" + (cls ? " " + cls : "");
    renderIcon(span, iconId, size || 20);
    return span;
  }

  global.DeskIcons = {
    loadManifest: loadManifest,
    ensureManifest: ensureManifest,
    resolveUrl: resolveUrl,
    fetchSvg: fetchSvg,
    renderIcon: renderIcon,
    iconSpan: iconSpan,
  };
})(window);
