import type { PitchNote } from "../types";

export interface PitchFrame {
  hz: number;
  midi: number;
  clarity: number;
  rms: number;
}

const RMS_GATE = 0.012;
const YIN_THRESHOLD = 0.15;
const MIN_VOCAL_HZ = 75;
const MAX_VOCAL_HZ = 1100;

/**
 * Pure TypeScript real-time YIN pitch detector for vocal audio frames.
 * Evaluates 75–1100 Hz using RMS energy gating, CMNDF thresholding, and parabolic interpolation.
 */
export function detectPitchYin(
  buf: Float32Array,
  sampleRate: number,
  prevMidi?: number | null,
): PitchFrame | null {
  const n = buf.length;
  if (n < 64 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return null;
  }

  let sumSq = 0;
  for (let i = 0; i < n; i += 1) {
    const s = buf[i];
    sumSq += s * s;
  }
  const rms = Math.sqrt(sumSq / n);
  if (rms < RMS_GATE) {
    return null;
  }

  const halfN = Math.floor(n / 2);
  const minTau = Math.max(2, Math.floor(sampleRate / MAX_VOCAL_HZ));
  const maxTau = Math.min(halfN - 1, Math.ceil(sampleRate / MIN_VOCAL_HZ));
  if (maxTau <= minTau) {
    return null;
  }

  const diff = new Float32Array(maxTau + 1);
  const cmndf = new Float32Array(maxTau + 1);
  cmndf[0] = 1;

  let runningSum = 0;
  for (let tau = 1; tau <= maxTau; tau += 1) {
    let d = 0;
    for (let j = 0; j < halfN; j += 1) {
      const delta = buf[j] - buf[j + tau];
      d += delta * delta;
    }
    diff[tau] = d;
    runningSum += d;
    cmndf[tau] = runningSum > 0 ? (d * tau) / runningSum : 1;
  }

  let tauEstimate = -1;
  for (let tau = minTau; tau <= maxTau; tau += 1) {
    if (cmndf[tau] < YIN_THRESHOLD) {
      while (tau + 1 <= maxTau && cmndf[tau + 1] < cmndf[tau]) {
        tau += 1;
      }
      tauEstimate = tau;
      break;
    }
  }

  // Octave-continuity check: if we have a previous vocal pitch, check if 2*tau
  // (octave down) or round(tau/2) (octave up) is also a clear dip and much closer.
  if (tauEstimate !== -1 && prevMidi !== undefined && prevMidi !== null && Number.isFinite(prevMidi)) {
    const estMidi = 69 + 12 * Math.log2(sampleRate / tauEstimate / 440);
    if (Math.abs(estMidi - prevMidi) > 8.5) {
      const candidates = [tauEstimate * 2, Math.round(tauEstimate / 2)];
      for (const cand of candidates) {
        if (cand >= minTau && cand <= maxTau && cmndf[cand] < 0.22) {
          let localMin = cand;
          while (localMin + 1 <= maxTau && cmndf[localMin + 1] < cmndf[localMin]) {
            localMin += 1;
          }
          while (localMin - 1 >= minTau && cmndf[localMin - 1] < cmndf[localMin]) {
            localMin -= 1;
          }
          const candMidi = 69 + 12 * Math.log2(sampleRate / localMin / 440);
          if (Math.abs(candMidi - prevMidi) < Math.abs(estMidi - prevMidi) - 4.0) {
            tauEstimate = localMin;
            break;
          }
        }
      }
    }
  }

  if (tauEstimate === -1) {
    return null;
  }

  let betterTau = tauEstimate;
  if (tauEstimate > minTau && tauEstimate < maxTau) {
    const s0 = cmndf[tauEstimate - 1];
    const s1 = cmndf[tauEstimate];
    const s2 = cmndf[tauEstimate + 1];
    const denom = 2 * (2 * s1 - s2 - s0);
    if (Math.abs(denom) > 1e-12) {
      const shift = (s2 - s0) / denom;
      if (Math.abs(shift) < 1) {
        betterTau = tauEstimate + shift;
      }
    }
  }

  if (betterTau <= 0) {
    return null;
  }

  const hz = sampleRate / betterTau;
  if (!Number.isFinite(hz) || hz < MIN_VOCAL_HZ || hz > MAX_VOCAL_HZ) {
    return null;
  }

  const midi = 69 + 12 * Math.log2(hz / 440);
  const clarity = Math.max(0, Math.min(1, 1 - cmndf[tauEstimate]));

  return { hz, midi, clarity, rms };
}

/**
 * Temporal median + octave-glitch filter for live vocal pitch frames.
 */
export class PitchSmoother {
  private window: number[] = [];
  private lastMidi: number | null = null;
  private missedFrames = 0;

  push(frame: PitchFrame | null): PitchFrame | null {
    if (!frame) {
      this.missedFrames += 1;
      if (this.missedFrames > 8) {
        this.window = [];
        this.lastMidi = null;
      }
      return null;
    }
    this.missedFrames = 0;

    // Reject isolated 1-frame octave spikes unless clarity is very high
    if (
      this.lastMidi !== null &&
      Math.abs(frame.midi - this.lastMidi) > 9.0 &&
      frame.clarity < 0.92
    ) {
      return null;
    }

    this.window.push(frame.midi);
    if (this.window.length > 3) {
      this.window.shift();
    }

    const sorted = [...this.window].sort((a, b) => a - b);
    const smoothedMidi = sorted[Math.floor(sorted.length / 2)];
    this.lastMidi = smoothedMidi;

    return {
      ...frame,
      midi: smoothedMidi,
      hz: 440 * Math.pow(2, (smoothedMidi - 69) / 12),
    };
  }

  getLastMidi(): number | null {
    return this.lastMidi;
  }

  reset(): void {
    this.window = [];
    this.lastMidi = null;
    this.missedFrames = 0;
  }
}

/**
 * Octave-invariant semitone distance in [0, 6].
 */
export function octaveInvariantDistance(midiA: number, midiB: number): number {
  let diff = Math.abs(midiA - midiB) % 12;
  if (diff > 6) {
    diff = 12 - diff;
  }
  return diff;
}

/**
 * Finds the active target pitch note at timeSec using binary search (notes sorted by start).
 */
export function findActivePitchNote(
  notes: PitchNote[],
  timeSec: number,
): PitchNote | null {
  if (notes.length === 0) {
    return null;
  }
  let lo = 0;
  let hi = notes.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const note = notes[mid];
    if (timeSec < note.start) {
      hi = mid - 1;
    } else if (timeSec > note.end) {
      lo = mid + 1;
    } else {
      return note;
    }
  }
  return null;
}

/**
 * Accumulates real-time karaoke pitch accuracy and overall score (0.0..100.0).
 */
export class ScoreAccumulator {
  private earnedWeight = 0;
  private totalWeight = 0;
  private hitCreditFrames = 0;
  private voicedTargetFrames = 0;
  private sungSeconds = 0;

  recordFrame(
    timeSec: number,
    userMidi: number | null,
    targetNotes: PitchNote[],
    keyShift: number,
    dtSec: number,
  ): void {
    const dt = Math.max(0, Math.min(Number.isFinite(dtSec) ? dtSec : 0, 0.25));
    if (dt <= 0) {
      return;
    }

    const hasUserPitch = userMidi !== null && Number.isFinite(userMidi);
    if (hasUserPitch) {
      this.sungSeconds += dt;
    }

    const activeNote = findActivePitchNote(targetNotes, timeSec);
    if (!activeNote) {
      return;
    }

    // 60ms attack grace window for natural vocal scoop (shakuri)
    const noteDuration = activeNote.end - activeNote.start;
    if (noteDuration > 0.14 && timeSec - activeNote.start < 0.06) {
      return;
    }

    if (hasUserPitch) {
      const targetMidi = activeNote.midi + keyShift;
      const dist = octaveInvariantDistance(userMidi, targetMidi);
      this.totalWeight += dt;
      this.voicedTargetFrames += 1;

      if (dist <= 0.5) {
        this.earnedWeight += dt;
        this.hitCreditFrames += 1;
      } else if (dist <= 1.0) {
        this.earnedWeight += dt * 0.65;
        this.hitCreditFrames += 0.65;
      } else if (dist <= 1.5) {
        this.earnedWeight += dt * 0.25;
        this.hitCreditFrames += 0.25;
      }
    } else if (this.sungSeconds > 0.5) {
      // Gently penalize dropped phrases once the singer has started singing
      this.totalWeight += dt * 0.25;
    }
  }

  getLiveScore(): number {
    if (this.totalWeight <= 0) {
      return 0;
    }
    const raw = (this.earnedWeight / this.totalWeight) * 100;
    return Math.round(Math.max(0, Math.min(100, raw)) * 10) / 10;
  }

  getAccuracyPct(): number {
    if (this.voicedTargetFrames <= 0) {
      return 0;
    }
    const raw = (this.hitCreditFrames / this.voicedTargetFrames) * 100;
    return Math.round(Math.max(0, Math.min(100, raw)));
  }

  getSungSeconds(): number {
    return this.sungSeconds;
  }

  reset(): void {
    this.earnedWeight = 0;
    this.totalWeight = 0;
    this.hitCreditFrames = 0;
    this.voicedTargetFrames = 0;
    this.sungSeconds = 0;
  }
}
