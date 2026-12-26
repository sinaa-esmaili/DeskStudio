"""Real Windows audio-reactive 32-band sub-bin DSP via WASAPI Loopback + NumPy FFT."""

from __future__ import annotations

import math
import threading
import time
from collections import deque
from typing import Any, Callable, Deque, Dict, List, Optional, Tuple

import numpy as np

try:
    import pyaudiowpatch as pyaudio  # type: ignore
except ImportError:
    pyaudio = None

# Serialize PortAudio init/terminate across instances to prevent C-library races.
_PA_LOCK = threading.Lock()


def extract_stereo_lr(raw_or_arr: Any, channels: int) -> Tuple[np.ndarray, np.ndarray]:
    """Extract clean (L, R) float32 arrays without averaging silent 16ch virtual outputs."""
    if isinstance(raw_or_arr, (bytes, bytearray, memoryview)):
        raw_bytes = bytes(raw_or_arr) if not isinstance(raw_or_arr, bytes) else raw_or_arr
        rem = len(raw_bytes) % 4
        if rem:
            raw_bytes = raw_bytes[:-rem]
        arr = np.frombuffer(raw_bytes, dtype=np.float32) if raw_bytes else np.zeros(0, dtype=np.float32)
    else:
        arr = np.asarray(raw_or_arr, dtype=np.float32)
    if arr.size == 0:
        empty = np.zeros(0, dtype=np.float32)
        return empty, empty

    ch = max(1, int(channels))
    if ch == 1 or arr.ndim == 1 and ch == 1:
        mono = np.nan_to_num(arr.ravel(), nan=0.0, posinf=0.0, neginf=0.0)
        return mono.copy(), mono.copy()

    if arr.ndim == 2:
        frames = arr
    else:
        usable = (arr.size // ch) * ch
        if usable <= 0:
            empty = np.zeros(0, dtype=np.float32)
            return empty, empty
        frames = arr[:usable].reshape(-1, ch)

    frames = np.nan_to_num(frames, nan=0.0, posinf=0.0, neginf=0.0)
    left = frames[:, 0].astype(np.float32, copy=True)
    right = frames[:, 1].astype(np.float32, copy=True) if frames.shape[1] >= 2 else left.copy()
    return left, right


def compute_spectrum_bands(
    pcm: np.ndarray,
    sample_rate: int,
    num_bands: int = 20,
    min_freq: float = 40.0,
    max_freq: float = 14000.0,
) -> tuple[List[int], float]:
    """Convert mono float32 PCM chunk into (num_bands values in 0..255, rms)."""
    if pcm is None or pcm.size == 0:
        return [0] * num_bands, 0.0

    data = np.nan_to_num(np.asarray(pcm, dtype=np.float32).ravel(), nan=0.0, posinf=0.0, neginf=0.0)
    rms = float(np.sqrt(np.mean(data * data))) if data.size else 0.0
    if rms < 1e-4:
        return [0] * num_bands, rms

    n = data.size
    windowed = data * np.hanning(n).astype(np.float32)
    spec = np.abs(np.fft.rfft(windowed)) / max(1.0, n * 0.5)
    freqs = np.fft.rfftfreq(n, d=1.0 / max(1, sample_rate))

    edges = np.geomspace(min_freq, min(max_freq, sample_rate * 0.48), num_bands + 1)
    bands: List[int] = []
    for i in range(num_bands):
        mask = (freqs >= edges[i]) & (freqs < edges[i + 1])
        if not np.any(mask):
            idx = int(np.argmin(np.abs(freqs - (edges[i] + edges[i + 1]) * 0.5)))
            val = float(spec[idx])
        else:
            val = float(np.max(spec[mask]) * 0.65 + np.mean(spec[mask]) * 0.35)
        db = 20.0 * np.log10(max(val, 1e-6))
        norm = max(0.0, min(1.0, (db + 58.0) / 54.0))
        bands.append(int(round(norm * 255.0)))
    return bands, rms


def _sample_waveform(sig: np.ndarray, out_len: int) -> List[int]:
    """Zero-crossing stabilized waveform resampled to out_len values in -127..127."""
    n = sig.size
    if n < 8:
        return [0] * out_len
    span = min(n, max(out_len * 4, 512))
    search_end = max(1, min(n - span, span // 2))
    start = 0
    # Hysteresis rising zero-crossing trigger for rock-steady oscilloscope trace
    armed = False
    for idx in range(search_end):
        v = float(sig[idx])
        if v < -0.01:
            armed = True
        elif armed and v >= 0.01:
            start = idx
            break
    seg = sig[start : start + span]
    if seg.size < out_len:
        seg = sig[:span]
    idxs = np.linspace(0, max(0, seg.size - 1), out_len)
    sampled = np.interp(idxs, np.arange(seg.size, dtype=np.float32), seg)
    peak = float(np.max(np.abs(sampled)))
    gain = 1.0 / max(peak, 0.08)
    clipped = np.clip(sampled * gain, -1.0, 1.0)
    return [int(round(float(x) * 127.0)) for x in clipped]


class DSPState:
    """Persistent per-(sample_rate, fft_size, num_bands) DSP lookup tables & beat/AGC state."""

    def __init__(self, sample_rate: int = 48000, num_bands: int = 32, min_freq: float = 35.0, max_freq: float = 16000.0) -> None:
        self.sample_rate = max(8000, int(sample_rate))
        self.num_bands = max(8, int(num_bands))
        self.fft_size = 8192 if self.sample_rate >= 88200 else 4096
        self.min_freq = float(min_freq)
        self.max_freq = float(min(max_freq, self.sample_rate * 0.46))

        self.window = np.hanning(self.fft_size).astype(np.float32)
        self.win_scale = float(np.sum(self.window)) * 0.5
        self.freqs = np.fft.rfftfreq(self.fft_size, d=1.0 / self.sample_rate).astype(np.float32)
        self.edges = np.geomspace(self.min_freq, self.max_freq, self.num_bands + 1).astype(np.float32)
        self.centers = np.sqrt(self.edges[:-1] * self.edges[1:]).astype(np.float32)
        self.df = float(self.sample_rate) / float(self.fft_size)
        self.max_bin = int(self.freqs.size - 1)

        # +3.2 dB/oct pink-noise tilt relative to 1 kHz
        self.tilt_db = (3.2 * np.log2(np.maximum(self.centers, 20.0) / 1000.0)).astype(np.float32)

        # Pre-compute band masks and sub-bin interpolation coordinates (clamped bin >= 1)
        self.band_masks: List[Optional[np.ndarray]] = []
        self.interp_lo: List[int] = []
        self.interp_hi: List[int] = []
        self.interp_alpha: List[float] = []
        for i in range(self.num_bands):
            mask = (self.freqs >= self.edges[i]) & (self.freqs < self.edges[i + 1])
            mask[0] = False  # Never include DC bin 0
            if int(np.sum(mask)) >= 2:
                self.band_masks.append(mask)
                self.interp_lo.append(1)
                self.interp_hi.append(1)
                self.interp_alpha.append(0.0)
            else:
                self.band_masks.append(None)
                fbin = float(self.centers[i]) / max(1e-6, self.df)
                lo = max(1, min(self.max_bin - 1, int(math.floor(fbin))))
                hi = max(1, min(self.max_bin, lo + 1))
                alpha = max(0.0, min(1.0, fbin - lo))
                self.interp_lo.append(lo)
                self.interp_hi.append(hi)
                self.interp_alpha.append(alpha)

        # Rolling AGC peak follower (~4s at 20 FPS = 80 frames)
        self.agc_hist: Deque[float] = deque(maxlen=80)
        self.agc_gain_db: float = 0.0

        # Spectral flux beat detector (30-frame window, raw unsmoothed magnitudes)
        self.prev_mag: np.ndarray = np.zeros(self.freqs.size, dtype=np.float32)
        self.flux_hist: Deque[float] = deque(maxlen=30)
        self.last_beat_ts: float = 0.0
        self.beat_times: Deque[float] = deque(maxlen=12)


def _energy_avg(norm_bands: np.ndarray, start_frac: float, end_frac: float) -> float:
    n = norm_bands.size
    lo = max(0, min(n - 1, int(round(start_frac * n))))
    hi = max(lo + 1, min(n, int(round(end_frac * n))))
    return round(float(np.mean(norm_bands[lo:hi])), 4)


def compute_audio_frame(
    pcm_l: np.ndarray,
    pcm_r: Optional[np.ndarray],
    sample_rate: int,
    num_bands: int = 32,
    state: Optional[DSPState] = None,
    now_mono: Optional[float] = None,
) -> Dict[str, Any]:
    """Compute full 32-band sub-bin DSP frame with AGC, phase_rho, beat/BPM & waveforms."""
    sr = max(8000, int(sample_rate))
    st = state
    if st is None or st.sample_rate != sr or st.num_bands != num_bands:
        st = DSPState(sample_rate=sr, num_bands=num_bands)

    now = time.monotonic() if now_mono is None else float(now_mono)
    left = np.nan_to_num(np.asarray(pcm_l, dtype=np.float32).ravel(), nan=0.0, posinf=0.0, neginf=0.0)
    if pcm_r is None:
        right = left
    else:
        right = np.nan_to_num(np.asarray(pcm_r, dtype=np.float32).ravel(), nan=0.0, posinf=0.0, neginf=0.0)
    n_in = min(left.size, right.size)
    if n_in == 0:
        return {
            "available": True,
            "silent": True,
            "rms": 0.0,
            "rms_l": 0.0,
            "rms_r": 0.0,
            "db": -60.0,
            "phase_rho": 0.0,
            "beat": False,
            "beat_strength": 0.0,
            "bpm": 0,
            "energy": {"sub": 0.0, "low_mid": 0.0, "high_mid": 0.0, "air": 0.0},
            "bands": [0] * num_bands,
            "peaks": [0] * num_bands,
            "wave": [0] * 64,
            "wave_l": [0] * 48,
            "wave_r": [0] * 48,
            "num_bands": int(num_bands),
            "ts": float(time.time()),
        }

    left = left[-n_in:]
    right = right[-n_in:]
    # DC removal before RMS, phase correlation, and zero-crossing waveforms
    left = left - float(np.mean(left))
    right = right - float(np.mean(right))
    mono = 0.5 * (left + right)

    rms_l = float(np.sqrt(np.mean(left * left)))
    rms_r = float(np.sqrt(np.mean(right * right)))
    rms = float(np.sqrt(np.mean(mono * mono)))
    db_global = float(max(-60.0, min(0.0, 20.0 * math.log10(max(rms, 1e-6)))))

    denom = float(math.sqrt(float(np.sum(left * left)) * float(np.sum(right * right))))
    if denom > 1e-9:
        phase_rho = float(np.sum(left * right)) / denom
        phase_rho = max(-1.0, min(1.0, phase_rho))
    else:
        phase_rho = 0.0

    # Prepare power-of-2 FFT buffer (zero-pad if input shorter than fft_size)
    if mono.size >= st.fft_size:
        fft_in = mono[-st.fft_size :] * st.window
    else:
        buf = np.zeros(st.fft_size, dtype=np.float32)
        buf[-mono.size :] = mono
        fft_in = buf * st.window

    spec = (np.abs(np.fft.rfft(fft_in)) / max(1.0, st.win_scale)).astype(np.float32)

    # Spectral flux on raw unsmoothed magnitudes (emphasis on bass/low-mid kick energy)
    diff = np.maximum(0.0, spec - st.prev_mag)
    st.prev_mag = spec
    flux_end = max(8, int(min(spec.size, 64)))
    flux = float(np.mean(diff[1:flux_end])) if spec.size > 2 else 0.0
    st.flux_hist.append(flux)

    beat = False
    beat_strength = 0.0
    if len(st.flux_hist) >= 10 and rms >= 0.0025:
        fh = np.asarray(st.flux_hist, dtype=np.float32)
        thresh = float(np.mean(fh)) + 1.45 * float(np.std(fh))
        if flux > max(thresh, 0.0012) and (now - st.last_beat_ts) >= 0.24:
            beat = True
            beat_strength = max(0.0, min(1.0, (flux - thresh) / max(thresh, 1e-4)))
            st.last_beat_ts = now
            st.beat_times.append(now)

    bpm = 0
    if len(st.beat_times) >= 3:
        bt = list(st.beat_times)
        intervals = [bt[i] - bt[i - 1] for i in range(1, len(bt)) if 0.28 <= (bt[i] - bt[i - 1]) <= 1.2]
        if len(intervals) >= 2:
            med_dt = float(np.median(intervals))
            cand = int(round(60.0 / max(0.28, med_dt)))
            if 60 <= cand <= 190:
                bpm = cand

    # Soft AGC follower (bounded +-12 dB, slow attack / slower release)
    if rms >= 0.002:
        peak_db = float(20.0 * math.log10(max(float(np.max(np.abs(mono))), 1e-6)))
        st.agc_hist.append(peak_db)
        if len(st.agc_hist) >= 8:
            p95 = float(np.percentile(np.asarray(st.agc_hist, dtype=np.float32), 95))
            desired_gain = max(-12.0, min(12.0, -6.0 - p95))
            alpha = 0.06 if desired_gain < st.agc_gain_db else 0.025
            st.agc_gain_db += (desired_gain - st.agc_gain_db) * alpha

    # Compute 32 log-spaced bands with sub-bin linear interpolation & +3.2 dB/oct tilt
    norm_vals = np.zeros(st.num_bands, dtype=np.float32)
    squelch_amp = 10.0 ** (-58.0 / 20.0)
    for i in range(st.num_bands):
        mask = st.band_masks[i]
        if mask is not None:
            band_spec = spec[mask]
            val = float(np.max(band_spec) * 0.65 + np.sqrt(float(np.mean(band_spec * band_spec))) * 0.35)
        else:
            lo = st.interp_lo[i]
            hi = st.interp_hi[i]
            a = st.interp_alpha[i]
            val = float(spec[lo] * (1.0 - a) + spec[hi] * a)

        if val < squelch_amp:
            norm_vals[i] = 0.0
            continue
        band_db = 20.0 * math.log10(max(val, 1e-6)) + float(st.tilt_db[i]) + st.agc_gain_db
        if band_db < -58.0:
            norm_vals[i] = 0.0
            continue
        curved = max(0.0, min(1.0, (band_db + 62.0) / 56.0)) ** 1.12
        norm_vals[i] = float(curved)

    bands_int = [int(round(float(v) * 255.0)) for v in norm_vals]
    silent = bool(rms < 0.0012 and max(bands_int, default=0) == 0)

    return {
        "available": True,
        "silent": silent,
        "rms": round(float(rms), 4),
        "rms_l": round(float(rms_l), 4),
        "rms_r": round(float(rms_r), 4),
        "db": round(float(db_global), 2),
        "phase_rho": round(float(phase_rho), 3),
        "beat": bool(beat),
        "beat_strength": round(float(beat_strength), 3),
        "bpm": int(bpm),
        "energy": {
            "sub": _energy_avg(norm_vals, 0.0, 0.16),
            "low_mid": _energy_avg(norm_vals, 0.16, 0.44),
            "high_mid": _energy_avg(norm_vals, 0.44, 0.78),
            "air": _energy_avg(norm_vals, 0.78, 1.0),
        },
        "bands": bands_int,
        "peaks": list(bands_int),
        "wave": _sample_waveform(mono, 64) if not silent else [0] * 64,
        "wave_l": _sample_waveform(left, 48) if not silent else [0] * 48,
        "wave_r": _sample_waveform(right, 48) if not silent else [0] * 48,
        "num_bands": int(st.num_bands),
        "ts": float(time.time()),
    }


class _StereoRingBuffer:
    """Thread-safe stereo float32 ring buffer fed by PortAudio stream_callback."""

    def __init__(self, capacity: int) -> None:
        self._cap = max(1024, int(capacity))
        self._left = np.zeros(self._cap, dtype=np.float32)
        self._right = np.zeros(self._cap, dtype=np.float32)
        self._write_pos = 0
        self._filled = 0
        self._lock = threading.Lock()

    def write(self, left: np.ndarray, right: np.ndarray) -> None:
        n = min(left.size, right.size)
        if n <= 0:
            return
        if n >= self._cap:
            left = left[-self._cap :]
            right = right[-self._cap :]
            n = self._cap
        with self._lock:
            end = self._write_pos + n
            if end <= self._cap:
                self._left[self._write_pos : end] = left
                self._right[self._write_pos : end] = right
            else:
                first = self._cap - self._write_pos
                self._left[self._write_pos :] = left[:first]
                self._right[self._write_pos :] = right[:first]
                rem = n - first
                self._left[:rem] = left[first:]
                self._right[:rem] = right[first:]
            self._write_pos = end % self._cap
            self._filled = min(self._cap, self._filled + n)

    def read_latest(self, count: int) -> Tuple[np.ndarray, np.ndarray]:
        with self._lock:
            n = min(int(count), self._filled)
            if n <= 0:
                empty = np.zeros(0, dtype=np.float32)
                return empty, empty
            start = (self._write_pos - n) % self._cap
            if start < self._write_pos:
                return self._left[start : self._write_pos].copy(), self._right[start : self._write_pos].copy()
            l_out = np.concatenate((self._left[start:], self._left[: self._write_pos]))
            r_out = np.concatenate((self._right[start:], self._right[: self._write_pos]))
            return l_out, r_out

    def clear(self) -> None:
        with self._lock:
            self._left.fill(0.0)
            self._right.fill(0.0)
            self._write_pos = 0
            self._filled = 0


class AudioVisualizerAdapter:
    """Captures Windows system output via non-blocking WASAPI loopback stream_callback."""

    def __init__(
        self,
        num_bands: int = 32,
        fps: float = 20.0,
        silence_sleep_sec: float = 2.0,
        on_frame: Optional[Callable[[Dict[str, Any]], None]] = None,
        start_thread: bool = True,
    ) -> None:
        self._num_bands = max(8, int(num_bands))
        self._fps = max(5.0, min(30.0, float(fps)))
        self._silence_sleep_sec = max(0.5, float(silence_sleep_sec))
        self._on_frame = on_frame
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._reload_req = threading.Event()

        self._available = False
        self._device_name = ""
        self._sample_rate = 48000
        self._channels = 2
        self._error = ""
        self._silent = True
        self._rms = 0.0
        self._last_sound_ts = 0.0
        self._demo_until = 0.0
        self._demo_phase = 0.0
        self._latest_frame: Dict[str, Any] = {
            "available": False,
            "silent": True,
            "rms": 0.0,
            "rms_l": 0.0,
            "rms_r": 0.0,
            "db": -60.0,
            "phase_rho": 0.0,
            "beat": False,
            "beat_strength": 0.0,
            "bpm": 0,
            "energy": {"sub": 0.0, "low_mid": 0.0, "high_mid": 0.0, "air": 0.0},
            "bands": [0] * self._num_bands,
            "peaks": [0] * self._num_bands,
            "wave": [0] * 64,
            "wave_l": [0] * 48,
            "wave_r": [0] * 48,
            "num_bands": self._num_bands,
            "ts": 0.0,
        }

        self._thread: Optional[threading.Thread] = None
        if start_thread:
            self.start()

    def start(self) -> None:
        if self._thread is not None and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._run, name="v2-audio-fft", daemon=True)
        self._thread.start()

    def reload_device(self) -> None:
        """Request clean PortAudio terminate + recreate to hot-rebind WASAPI loopback."""
        self._reload_req.set()

    def trigger_demo(self, duration_sec: float = 5.0) -> Dict[str, Any]:
        """Emit synthetic animated 32-band frames for /studio [Audio Demo]."""
        dur = max(1.0, min(15.0, float(duration_sec)))
        with self._lock:
            self._demo_until = max(self._demo_until, time.monotonic() + dur)
        return {"ok": True, "duration_sec": dur}

    def _find_loopback_device(self, pa) -> Tuple[Optional[dict], str]:
        try:
            wasapi = pa.get_host_api_info_by_type(pyaudio.paWASAPI)
        except Exception:
            return None, ""
        default_speakers = pa.get_device_info_by_index(wasapi["defaultOutputDevice"])
        default_name = str(default_speakers.get("name") or "")
        if not default_speakers.get("isLoopbackDevice", False):
            for lb in pa.get_loopback_device_info_generator():
                if default_name and default_name in str(lb.get("name") or ""):
                    return lb, default_name
            for lb in pa.get_loopback_device_info_generator():
                return lb, default_name
            return None, default_name
        return default_speakers, default_name

    def _build_demo_frame(self, now_mono: float) -> Dict[str, Any]:
        self._demo_phase += 0.19
        p = self._demo_phase
        beat = (int(p * 1.4) != int((p - 0.19) * 1.4))
        bands: List[int] = []
        for i in range(self._num_bands):
            x = i / max(1, self._num_bands - 1)
            val = 0.25 + 0.45 * math.exp(-((x - (0.18 + 0.12 * math.sin(p * 0.7))) ** 2) / 0.04)
            val += 0.25 * max(0.0, math.sin(p * 1.6 + i * 0.45))
            if beat and i < 6:
                val += 0.25
            bands.append(int(max(0, min(255, round(val * 255.0)))))
        wave = [int(round(100.0 * (0.6 * math.sin(p * 2.0 + j * 0.28) + 0.35 * math.sin(p * 3.7 + j * 0.62)))) for j in range(64)]
        wave_l = wave[:48]
        wave_r = [int(round(100.0 * (0.6 * math.cos(p * 2.0 + j * 0.28) + 0.35 * math.sin(p * 3.2 + j * 0.55)))) for j in range(48)]
        return {
            "available": True,
            "silent": False,
            "demo": True,
            "rms": round(0.28 + (0.15 if beat else 0.0), 4),
            "rms_l": round(0.26 + (0.14 if beat else 0.0), 4),
            "rms_r": round(0.29 + (0.12 if beat else 0.0), 4),
            "db": -10.5 if beat else -14.2,
            "phase_rho": round(0.62 + 0.28 * math.sin(p * 0.5), 3),
            "beat": bool(beat),
            "beat_strength": 0.85 if beat else 0.0,
            "bpm": 124,
            "energy": {
                "sub": round(bands[1] / 255.0, 4),
                "low_mid": round(bands[min(9, self._num_bands - 1)] / 255.0, 4),
                "high_mid": round(bands[min(18, self._num_bands - 1)] / 255.0, 4),
                "air": round(bands[-2] / 255.0, 4),
            },
            "bands": bands,
            "peaks": list(bands),
            "wave": wave,
            "wave_l": wave_l,
            "wave_r": wave_r,
            "num_bands": self._num_bands,
            "ts": float(time.time()),
        }

    def _open_session(self):
        with _PA_LOCK:
            pa = pyaudio.PyAudio()
            device, default_name = self._find_loopback_device(pa)
            if device is None:
                pa.terminate()
                return None, None, None, 48000, 2, "", default_name

            sr = int(device.get("defaultSampleRate", 48000))
            max_ch = max(1, int(device.get("maxInputChannels", 2)))
            fft_size = 8192 if sr >= 88200 else 4096
            chunk = max(512, int(sr / self._fps))
            ring = _StereoRingBuffer(capacity=max(fft_size * 2, chunk * 8))
            dev_name = str(device.get("name") or "WASAPI Loopback")
            dev_idx = int(device["index"])

            # Negotiate channels: native max_ch -> stereo 2 -> mono 1
            ch_candidates: List[int] = []
            for c in (max_ch, 2, 1):
                if c >= 1 and c not in ch_candidates:
                    ch_candidates.append(c)

            stream = None
            chosen_ch = max_ch
            for ch in ch_candidates:
                def _make_cb(active_ch: int):
                    def _cb(in_data, frame_count, time_info, status):
                        try:
                            if in_data:
                                l_arr, r_arr = extract_stereo_lr(in_data, active_ch)
                                ring.write(l_arr, r_arr)
                        except Exception:
                            pass
                        return (None, pyaudio.paContinue)
                    return _cb

                try:
                    stream = pa.open(
                        format=pyaudio.paFloat32,
                        channels=ch,
                        rate=sr,
                        input=True,
                        input_device_index=dev_idx,
                        frames_per_buffer=chunk,
                        stream_callback=_make_cb(ch),
                    )
                    chosen_ch = ch
                    break
                except Exception:
                    stream = None
                    continue

            if stream is None:
                pa.terminate()
                return None, None, None, sr, max_ch, dev_name, default_name

            try:
                stream.start_stream()
            except Exception:
                try:
                    stream.close()
                except Exception:
                    pass
                pa.terminate()
                raise
            return pa, stream, ring, sr, chosen_ch, dev_name, default_name

    def _close_session(self, pa, stream) -> None:
        with _PA_LOCK:
            try:
                if stream is not None:
                    stream.stop_stream()
                    stream.close()
            except Exception:
                pass
            try:
                if pa is not None:
                    pa.terminate()
            except Exception:
                pass

    def _emit(self, frame: Dict[str, Any]) -> None:
        with self._lock:
            self._rms = float(frame.get("rms", 0.0))
            self._silent = bool(frame.get("silent", True))
            self._latest_frame = frame
        if self._on_frame is not None:
            self._on_frame(frame)

    def _run(self) -> None:
        if pyaudio is None:
            with self._lock:
                self._available = False
                self._error = "PyAudioWPatch not installed"
            return

        pa = None
        stream = None
        ring: Optional[_StereoRingBuffer] = None
        sr = 48000
        chosen_ch = 2
        default_name = ""
        dsp_state = DSPState(sample_rate=48000, num_bands=self._num_bands)
        was_silent = True
        last_device_check = time.monotonic()

        try:
            while not self._stop.is_set():
                if self._reload_req.is_set() or stream is None:
                    self._reload_req.clear()
                    self._close_session(pa, stream)
                    pa = None
                    stream = None
                    ring = None
                    if not self._stop.is_set():
                        self._stop.wait(0.15)
                    if self._stop.is_set():
                        break
                    try:
                        pa, stream, ring, sr, chosen_ch, dev_name, default_name = self._open_session()
                    except Exception as exc:
                        with self._lock:
                            self._available = False
                            self._error = str(exc)[:160]
                        self._stop.wait(1.0)
                        continue
                    if stream is None:
                        with self._lock:
                            self._available = False
                            self._error = "No WASAPI loopback output device found"
                        self._stop.wait(1.5)
                        continue
                    dsp_state = DSPState(sample_rate=sr, num_bands=self._num_bands)
                    with self._lock:
                        self._available = True
                        self._device_name = dev_name
                        self._sample_rate = sr
                        self._channels = chosen_ch
                        self._error = ""
                    was_silent = True
                    last_device_check = time.monotonic()

                now_mono = time.monotonic()
                with self._lock:
                    demo_active = now_mono < self._demo_until

                if demo_active:
                    demo_frame = self._build_demo_frame(now_mono)
                    self._emit(demo_frame)
                    was_silent = False
                    self._stop.wait(1.0 / self._fps)
                    continue

                if ring is None:
                    self._stop.wait(0.1)
                    continue

                pcm_l, pcm_r = ring.read_latest(dsp_state.fft_size)
                frame = compute_audio_frame(
                    pcm_l,
                    pcm_r,
                    sample_rate=sr,
                    num_bands=self._num_bands,
                    state=dsp_state,
                    now_mono=now_mono,
                )

                if frame["rms"] >= 0.002:
                    self._last_sound_ts = now_mono
                    is_silent = False
                else:
                    is_silent = (now_mono - self._last_sound_ts) >= self._silence_sleep_sec
                frame["silent"] = is_silent

                with self._lock:
                    self._rms = float(frame["rms"])
                    self._silent = is_silent
                    self._latest_frame = frame

                if not is_silent or not was_silent:
                    if is_silent:
                        zero_frame = dict(frame)
                        zero_frame["bands"] = [0] * self._num_bands
                        zero_frame["peaks"] = [0] * self._num_bands
                        zero_frame["wave"] = [0] * 64
                        zero_frame["wave_l"] = [0] * 48
                        zero_frame["wave_r"] = [0] * 48
                        zero_frame["beat"] = False
                        zero_frame["beat_strength"] = 0.0
                        zero_frame["bpm"] = 0
                        zero_frame["silent"] = True
                        if self._on_frame is not None:
                            self._on_frame(zero_frame)
                    elif self._on_frame is not None:
                        self._on_frame(frame)
                was_silent = is_silent

                # Auto-detect OS default output switch during silence (every 3s)
                if is_silent and (now_mono - last_device_check) >= 3.0 and pa is not None:
                    last_device_check = now_mono
                    try:
                        with _PA_LOCK:
                            _, cur_def = self._find_loopback_device(pa)
                        if cur_def and default_name and cur_def != default_name:
                            self._reload_req.set()
                    except Exception:
                        pass

                self._stop.wait(1.0 / self._fps)
        except Exception as exc:
            with self._lock:
                self._available = False
                self._error = str(exc)[:160]
        finally:
            self._close_session(pa, stream)

    def get(self) -> Dict[str, Any]:
        with self._lock:
            out = dict(self._latest_frame)
            out["available"] = self._available
            out["device"] = self._device_name
            out["sample_rate"] = self._sample_rate
            out["channels"] = self._channels
            out["error"] = self._error
            out["silent"] = self._silent
            out["rms"] = self._rms
            out["num_bands"] = self._num_bands
            return out

    def stop(self) -> None:
        self._stop.set()
        if self._thread is not None and self._thread.is_alive() and threading.current_thread() is not self._thread:
            self._thread.join(timeout=2.0)
