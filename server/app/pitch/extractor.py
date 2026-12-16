from __future__ import annotations

import asyncio
import logging
import math
import shutil
import subprocess
from pathlib import Path

import numpy as np

from app.models import PitchGuideDocument, PitchNote

logger = logging.getLogger(__name__)

SAMPLE_RATE = 16000
FRAME_SIZE = 1024
HOP_SIZE = 320  # 20ms at 16kHz
MIN_F0_HZ = 75.0
MAX_F0_HZ = 850.0
RMS_GATE = 0.012
CMNDF_THRESHOLD = 0.15
MEDIAN_FILTER_WIDTH = 7
MERGE_SEMITONE_TOLERANCE = 0.75
MIN_NOTE_DURATION_SEC = 0.10
MAX_BRIDGE_GAP_FRAMES = 2


def _decode_audio_pcm_sync(audio_path: Path) -> np.ndarray:
    """Decode an audio/video file into 16kHz mono float32 PCM samples via ffmpeg."""
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        raise RuntimeError("ffmpeg binary not found in PATH")

    cmd = [
        ffmpeg_bin,
        "-nostdin",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        str(audio_path),
        "-vn",
        "-f",
        "f32le",
        "-ac",
        "1",
        "-ar",
        str(SAMPLE_RATE),
        "pipe:1",
    ]
    proc = subprocess.run(cmd, capture_output=True, check=False)
    if proc.returncode != 0 and not proc.stdout:
        stderr_msg = proc.stderr.decode("utf-8", errors="replace").strip()
        raise RuntimeError(f"ffmpeg failed decoding {audio_path}: {stderr_msg}")

    if not proc.stdout:
        return np.empty(0, dtype=np.float32)

    usable_bytes = len(proc.stdout) - (len(proc.stdout) % 4)
    if usable_bytes <= 0:
        return np.empty(0, dtype=np.float32)
    return np.frombuffer(proc.stdout[:usable_bytes], dtype=np.float32).copy()


def _yin_f0_frames(samples: np.ndarray) -> np.ndarray:
    """Estimate per-frame f0 (Hz) using vectorized FFT-accelerated YIN."""
    if samples.size < FRAME_SIZE:
        return np.empty(0, dtype=np.float64)

    num_frames = 1 + (samples.size - FRAME_SIZE) // HOP_SIZE
    if num_frames <= 0:
        return np.empty(0, dtype=np.float64)

    # Strided view of shape (num_frames, FRAME_SIZE) without copying all audio
    stride = samples.strides[0]
    frames = np.lib.stride_tricks.as_strided(
        samples,
        shape=(num_frames, FRAME_SIZE),
        strides=(HOP_SIZE * stride, stride),
    )

    tau_min = max(2, int(SAMPLE_RATE / MAX_F0_HZ))  # 16 at 16kHz -> 1000 Hz
    tau_max = min(FRAME_SIZE // 2 - 1, int(SAMPLE_RATE / MIN_F0_HZ))  # 213 at 16kHz -> 75 Hz
    win_len = FRAME_SIZE // 2  # 512 samples integration window
    n_fft = 1 << (FRAME_SIZE - 1).bit_length() * 1  # 1024; use 2048 to avoid circular wrap
    if n_fft < FRAME_SIZE + win_len:
        n_fft = 2048

    f0_out = np.full(num_frames, np.nan, dtype=np.float64)
    batch_size = 1024
    taus_nonzero = np.arange(1, tau_max + 1, dtype=np.float64)[None, :]

    for start_idx in range(0, num_frames, batch_size):
        end_idx = min(num_frames, start_idx + batch_size)
        batch = frames[start_idx:end_idx].astype(np.float64, copy=False)
        bsz = batch.shape[0]

        rms = np.sqrt(np.mean(batch * batch, axis=1))
        active_mask = rms >= RMS_GATE
        if not np.any(active_mask):
            continue

        active_indices = np.flatnonzero(active_mask)
        act = batch[active_indices]

        head = act[:, :win_len]
        power_head = np.sum(head * head, axis=1, keepdims=True)

        sq = act * act
        cs = np.concatenate([np.zeros((act.shape[0], 1), dtype=np.float64), np.cumsum(sq, axis=1)], axis=1)
        tau_idx = np.arange(0, tau_max + 1, dtype=np.intp)
        power_shifted = cs[:, tau_idx + win_len] - cs[:, tau_idx]

        # Cross-correlation acf[tau] = sum_{j=0}^{win_len-1} act[j + tau] * head[j]
        fft_act = np.fft.rfft(act, n=n_fft, axis=1)
        fft_head = np.fft.rfft(head, n=n_fft, axis=1)
        acf = np.fft.irfft(fft_act * np.conj(fft_head), n=n_fft, axis=1)[:, : tau_max + 1]

        diff = np.maximum(0.0, power_head + power_shifted - 2.0 * acf)

        cmndf = np.ones_like(diff)
        running_sum = np.cumsum(diff[:, 1:], axis=1)
        valid_sum = running_sum > 1e-12
        cmndf[:, 1:] = np.where(
            valid_sum,
            diff[:, 1:] * taus_nonzero / np.where(valid_sum, running_sum, 1.0),
            1.0,
        )

        # Search each active frame for first dip below CMNDF_THRESHOLD in [tau_min, tau_max]
        sub = cmndf[:, tau_min : tau_max + 1]
        below = sub < CMNDF_THRESHOLD
        has_dip = np.any(below, axis=1)

        for row_i, global_offset in enumerate(active_indices):
            if not has_dip[row_i]:
                continue
            rel_idx = int(np.argmax(below[row_i]))
            tau = tau_min + rel_idx
            row_cmndf = cmndf[row_i]
            while tau + 1 <= tau_max and row_cmndf[tau + 1] < row_cmndf[tau]:
                tau += 1

            # Parabolic interpolation around tau
            better_tau = float(tau)
            if 1 <= tau < tau_max:
                s0 = row_cmndf[tau - 1]
                s1 = row_cmndf[tau]
                s2 = row_cmndf[tau + 1]
                denom = 2.0 * (s0 - 2.0 * s1 + s2)
                if denom > 1e-12:
                    shift = (s0 - s2) / denom
                    if -0.5 <= shift <= 0.5:
                        better_tau += shift

            if better_tau > 0.0:
                f0 = SAMPLE_RATE / better_tau
                if MIN_F0_HZ <= f0 <= MAX_F0_HZ:
                    f0_out[start_idx + global_offset] = f0

    return f0_out


def _median_filter_voiced(midi_frames: np.ndarray, width: int = MEDIAN_FILTER_WIDTH) -> np.ndarray:
    """Apply a centered median filter over voiced frames without inventing notes in silence."""
    n = midi_frames.size
    if n == 0:
        return midi_frames
    half = width // 2
    out = np.full(n, np.nan, dtype=np.float64)
    for i in range(n):
        if np.isnan(midi_frames[i]):
            continue
        lo = max(0, i - half)
        hi = min(n, i + half + 1)
        window = midi_frames[lo:hi]
        valid = window[~np.isnan(window)]
        if valid.size > 0:
            out[i] = float(np.median(valid))
    return out


def _highpass_80hz(samples: np.ndarray) -> np.ndarray:
    """First-order 80Hz high-pass filter to remove DC and low-end instrumental bleed."""
    if samples.size < 2:
        return samples
    rc = 1.0 / (2.0 * math.pi * 80.0)
    dt = 1.0 / SAMPLE_RATE
    alpha = rc / (rc + dt)
    out = np.empty_like(samples, dtype=np.float32)
    out[0] = samples[0]
    prev_y = float(samples[0])
    prev_x = float(samples[0])
    for i in range(1, samples.size):
        x = float(samples[i])
        y = alpha * (prev_y + x - prev_x)
        out[i] = y
        prev_y = y
        prev_x = x
    return out


def _bridge_short_unvoiced_gaps(midi_frames: np.ndarray, max_gap: int = MAX_BRIDGE_GAP_FRAMES) -> np.ndarray:
    """Fill tiny 1-2 frame unvoiced dips inside a sustained note when pitch is stable."""
    out = midi_frames.copy()
    n = out.size
    i = 0
    while i < n:
        if not np.isnan(out[i]):
            i += 1
            continue
        gap_start = i
        while i < n and np.isnan(out[i]):
            i += 1
        gap_len = i - gap_start
        if gap_start > 0 and i < n and gap_len <= max_gap:
            left_val = out[gap_start - 1]
            right_val = out[i]
            if abs(left_val - right_val) <= MERGE_SEMITONE_TOLERANCE:
                for k in range(gap_start, i):
                    t = (k - gap_start + 1) / (gap_len + 1)
                    out[k] = left_val + (right_val - left_val) * t
    return out


def _suppress_octave_glitches(midi_frames: np.ndarray) -> np.ndarray:
    """Fold isolated 1-octave jumps back toward the local vocal register."""
    voiced = midi_frames[~np.isnan(midi_frames)]
    if voiced.size < 5:
        return midi_frames
    global_med = float(np.median(voiced))
    out = midi_frames.copy()
    for i in range(out.size):
        val = out[i]
        if np.isnan(val):
            continue
        if val - global_med > 9.0:
            out[i] = val - 12.0
        elif global_med - val > 9.0:
            out[i] = val + 12.0
    return out


def _merge_frames_to_notes(midi_frames: np.ndarray) -> list[PitchNote]:
    """Merge contiguous voiced frames within MERGE_SEMITONE_TOLERANCE into semitone-quantized PitchNote bars."""
    hop_sec = HOP_SIZE / SAMPLE_RATE
    notes: list[PitchNote] = []

    seg_start_idx: int | None = None
    seg_end_idx: int | None = None
    seg_values: list[float] = []

    def flush_segment() -> None:
        if seg_start_idx is None or seg_end_idx is None or not seg_values:
            return
        start_sec = seg_start_idx * hop_sec
        end_sec = (seg_end_idx + 1) * hop_sec
        if end_sec - start_sec < MIN_NOTE_DURATION_SEC - 1e-6:
            return
        # Quantize to nearest semitone like traditional karaoke melody bars
        note_midi = float(round(float(np.median(seg_values))))
        notes.append(
            PitchNote(
                start=round(start_sec, 3),
                end=round(end_sec, 3),
                midi=note_midi,
            )
        )

    for idx, val in enumerate(midi_frames):
        if np.isnan(val):
            flush_segment()
            seg_start_idx = None
            seg_end_idx = None
            seg_values = []
            continue

        fval = float(val)
        if seg_start_idx is None:
            seg_start_idx = idx
            seg_end_idx = idx
            seg_values = [fval]
            continue

        # Allow contiguous frames (no gap) within tolerance of the segment's median pitch
        seg_anchor = float(np.median(seg_values))
        if idx == (seg_end_idx + 1) and abs(fval - seg_anchor) <= MERGE_SEMITONE_TOLERANCE:
            seg_end_idx = idx
            seg_values.append(fval)
        else:
            flush_segment()
            seg_start_idx = idx
            seg_end_idx = idx
            seg_values = [fval]

    flush_segment()
    return notes


def _extract_pitch_guide_sync(audio_path: Path, song_id: str) -> PitchGuideDocument:
    samples = _decode_audio_pcm_sync(audio_path)
    if samples.size == 0:
        return PitchGuideDocument(song_id=song_id, min_midi=48, max_midi=76, notes=[])

    samples = _highpass_80hz(samples)
    f0_frames = _yin_f0_frames(samples)
    if f0_frames.size == 0:
        return PitchGuideDocument(song_id=song_id, min_midi=48, max_midi=76, notes=[])

    midi_frames = np.full_like(f0_frames, np.nan)
    voiced = ~np.isnan(f0_frames) & (f0_frames > 0.0)
    midi_frames[voiced] = 69.0 + 12.0 * np.log2(f0_frames[voiced] / 440.0)

    smoothed = _median_filter_voiced(midi_frames, width=MEDIAN_FILTER_WIDTH)
    smoothed = _suppress_octave_glitches(smoothed)
    smoothed = _bridge_short_unvoiced_gaps(smoothed)
    notes = _merge_frames_to_notes(smoothed)

    if not notes:
        return PitchGuideDocument(song_id=song_id, min_midi=48, max_midi=76, notes=[])

    raw_min = math.floor(min(n.midi for n in notes)) - 3
    raw_max = math.ceil(max(n.midi for n in notes)) + 3
    min_midi = max(36, min(60, raw_min))
    max_midi = max(64, min(92, raw_max))

    return PitchGuideDocument(
        song_id=song_id,
        min_midi=min_midi,
        max_midi=max_midi,
        notes=notes,
    )


async def extract_pitch_guide(audio_path: Path, song_id: str) -> PitchGuideDocument:
    """Extract a vocal melody PitchGuideDocument from an audio/video file via YIN f0."""
    return await asyncio.to_thread(_extract_pitch_guide_sync, Path(audio_path), song_id)
