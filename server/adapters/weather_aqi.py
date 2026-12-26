"""Background-only Weather (wttr.in) + Air Quality (Open-Meteo AQI) with circuit breaker."""

from __future__ import annotations

import json
import random
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Callable, Dict, Optional

TRANSIENT_HTTP_CODES = frozenset({429, 502, 503, 504})


def _fetch_json_with_retry(url: str, timeout: float = 4.0, max_attempts: int = 3) -> Dict[str, Any]:
    last_err = ""
    for attempt in range(max_attempts):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "DeskStudio/2.0"})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return json.loads(resp.read().decode("utf-8", errors="ignore"))
        except urllib.error.HTTPError as exc:
            last_err = f"HTTP {exc.code}"
            if exc.code not in TRANSIENT_HTTP_CODES or attempt + 1 >= max_attempts:
                break
        except Exception as exc:
            last_err = str(exc)[:100]
            if attempt + 1 >= max_attempts:
                break
        backoff = min(6.0, 0.5 * (2 ** attempt)) + random.uniform(0.0, 0.35)
        time.sleep(backoff)
    raise RuntimeError(last_err or "request failed")


def _aqi_label(us_aqi: Optional[int]) -> str:
    if us_aqi is None:
        return "UNKNOWN"
    if us_aqi <= 50:
        return "GOOD"
    if us_aqi <= 100:
        return "MODERATE"
    if us_aqi <= 150:
        return "SENSITIVE"
    if us_aqi <= 200:
        return "UNHEALTHY"
    return "HAZARD"


class WeatherAQIAdapter:
    """Caches weather & AQI in background (O(1) non-blocking get())."""

    def __init__(
        self,
        city: str = "London",
        lat: float = 51.5074,
        lon: float = -0.1278,
        cache_sec: float = 1200.0,
        breaker_sec: float = 600.0,
        config_fn: Optional[Callable[[], Dict[str, Any]]] = None,
        start_thread: bool = True,
    ) -> None:
        self._city = city
        self._lat = float(lat)
        self._lon = float(lon)
        self._cache_sec = max(60.0, float(cache_sec))
        self._breaker_sec = max(60.0, float(breaker_sec))
        self._config_fn = config_fn
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._refresh_req = threading.Event()
        self._failures = 0
        self._breaker_until = 0.0
        self._data: Dict[str, Any] = {
            "city": city,
            "temp_c": None,
            "feels_like_c": None,
            "humidity": None,
            "wind_kmph": None,
            "condition": "",
            "us_aqi": None,
            "pm2_5": None,
            "aqi_label": "UNKNOWN",
            "stale": True,
            "degraded_reason": "pending",
            "updated_at": None,
        }
        self._thread: Optional[threading.Thread] = None
        if start_thread:
            self.start()

    def start(self) -> None:
        if self._thread is not None and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._loop, name="v2-weather-aqi", daemon=True)
        self._thread.start()

    def _current_target(self) -> tuple[str, float, float]:
        if self._config_fn is not None:
            try:
                cfg = self._config_fn() or {}
                city = str(cfg.get("city") or self._city).strip()[:64] or self._city
                lat = float(cfg.get("lat", self._lat))
                lon = float(cfg.get("lon", self._lon))
                return city, lat, lon
            except Exception:
                pass
        return self._city, self._lat, self._lon

    def refresh_once(self) -> Dict[str, Any]:
        now = time.monotonic()
        with self._lock:
            if now < self._breaker_until:
                return dict(self._data)
        city, lat, lon = self._current_target()
        city_q = urllib.parse.quote(city, safe="")
        wttr_url = f"https://wttr.in/{city_q}?format=j1"
        aqi_url = (
            f"https://air-quality-api.open-meteo.com/v1/air-quality"
            f"?latitude={lat:.4f}&longitude={lon:.4f}&current=us_aqi,pm2_5"
        )

        wttr_ok = False
        aqi_ok = False
        errors = []
        updates: Dict[str, Any] = {"city": city}

        try:
            w = _fetch_json_with_retry(wttr_url, timeout=4.5, max_attempts=3)
            cur = (w.get("current_condition") or [{}])[0]
            updates["temp_c"] = int(float(cur.get("temp_C")))
            updates["feels_like_c"] = int(float(cur.get("FeelsLikeC", cur.get("temp_C"))))
            updates["humidity"] = int(float(cur.get("humidity", 0)))
            updates["wind_kmph"] = int(float(cur.get("windspeedKmph", 0)))
            desc_list = cur.get("weatherDesc") or []
            updates["condition"] = str(desc_list[0].get("value", "") if desc_list else "")[:48]
            wttr_ok = True
        except Exception as exc:
            errors.append(f"weather:{exc}")

        try:
            a = _fetch_json_with_retry(aqi_url, timeout=4.5, max_attempts=3)
            cur_a = a.get("current") or {}
            us_aqi = cur_a.get("us_aqi")
            pm25 = cur_a.get("pm2_5")
            if us_aqi is not None:
                updates["us_aqi"] = int(round(float(us_aqi)))
                updates["aqi_label"] = _aqi_label(updates["us_aqi"])
            if pm25 is not None:
                updates["pm2_5"] = round(float(pm25), 1)
            aqi_ok = True
        except Exception as exc:
            errors.append(f"aqi:{exc}")

        with self._lock:
            if wttr_ok or aqi_ok:
                self._data.update(updates)
                self._data["stale"] = not (wttr_ok and aqi_ok)
                self._data["degraded_reason"] = "; ".join(errors)[:120]
                self._data["updated_at"] = time.time()
                self._failures = 0
                self._breaker_until = 0.0
            else:
                self._failures += 1
                self._data["stale"] = True
                self._data["degraded_reason"] = "; ".join(errors)[:120]
                if self._failures >= 3:
                    self._breaker_until = time.monotonic() + self._breaker_sec
            return dict(self._data)

    def trigger_refresh(self) -> Dict[str, Any]:
        with self._lock:
            self._breaker_until = 0.0
        self._refresh_req.set()
        return self.get()

    def _loop(self) -> None:
        while not self._stop.is_set():
            try:
                self.refresh_once()
            except Exception:
                pass
            self._refresh_req.clear()
            self._refresh_req.wait(timeout=self._cache_sec)

    def get(self) -> Dict[str, Any]:
        with self._lock:
            return dict(self._data)

    def stop(self) -> None:
        self._stop.set()
        self._refresh_req.set()
        if self._thread is not None and self._thread.is_alive() and threading.current_thread() is not self._thread:
            self._thread.join(timeout=1.5)
