import { Loader2, Mic, Sparkles } from "lucide-react";
import { useEffect, useRef } from "react";
import {
  findActivePitchNote,
  octaveInvariantDistance,
  type PitchFrame,
} from "../audio/pitchDetector";
import type { MediaStage, PitchGuideDocument, PitchNote } from "../types";

export interface PitchGuideBarProps {
  pitchGuide: PitchGuideDocument | null;
  currentTimeSec: number;
  isPlaying: boolean;
  keyShift: number;
  micLatencyMs: number;
  micActive: boolean;
  userPitch: PitchFrame | null;
  liveScore: number;
  stage?: MediaStage;
  stage2Progress?: { progress_pct: number; message: string } | null;
  onEnableMic?: () => void;
  className?: string;
}

interface TrailSample {
  time: number;
  midi: number;
  hit: boolean;
}

interface SparkleParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  alpha: number;
  radius: number;
  color: string;
}

const PLAYHEAD_RATIO = 0.28;
const WINDOW_SEC = 6.4;
const MAX_TRAIL_AGE_SEC = 2.4;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function foldMidiToReference(midi: number, refMidi: number): number {
  let folded = midi;
  while (folded - refMidi > 6) folded -= 12;
  while (refMidi - folded > 6) folded += 12;
  return folded;
}

function findNearestRefMidi(
  notes: PitchNote[],
  timeSec: number,
  shift: number,
  fallbackMidi: number,
): number {
  if (notes.length === 0) return fallbackMidi;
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
      return note.midi + shift;
    }
  }
  const prev = hi >= 0 ? notes[hi] : null;
  const next = lo < notes.length ? notes[lo] : null;
  if (prev && next) {
    return (timeSec - prev.end <= next.start - timeSec ? prev.midi : next.midi) + shift;
  }
  if (prev) return prev.midi + shift;
  if (next) return next.midi + shift;
  return fallbackMidi;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

export function PitchGuideBar({
  pitchGuide,
  currentTimeSec,
  isPlaying,
  keyShift,
  micLatencyMs,
  micActive,
  userPitch,
  liveScore,
  stage,
  stage2Progress,
  onEnableMic,
  className = "",
}: PitchGuideBarProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sizeRef = useRef({ width: 640, height: 84, dpr: 1 });

  // Latest reactive props stored in refs for zero-rebind 60fps canvas loop
  const stateRef = useRef({
    pitchGuide,
    currentTimeSec,
    isPlaying,
    keyShift,
    micLatencyMs,
    micActive,
    userPitch,
  });
  stateRef.current = {
    pitchGuide,
    currentTimeSec,
    isPlaying,
    keyShift,
    micLatencyMs,
    micActive,
    userPitch,
  };

  const trailRef = useRef<TrailSample[]>([]);
  const sparklesRef = useRef<SparkleParticle[]>([]);
  const prevPitchTimeRef = useRef<number>(-1);
  const smoothedMidiRef = useRef<number | null>(null);
  const lastSparkleAtRef = useRef<number>(0);

  // Clear trail when pitch guide changes (new song)
  useEffect(() => {
    trailRef.current = [];
    sparklesRef.current = [];
    prevPitchTimeRef.current = -1;
    smoothedMidiRef.current = null;
  }, [pitchGuide?.song_id]);

  // Retina DPR ResizeObserver
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const updateSize = () => {
      const rect = container.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const width = Math.max(200, Math.round(rect.width));
      const height = Math.max(64, Math.round(rect.height));
      sizeRef.current = { width, height, dpr };
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(container);
    window.addEventListener("resize", updateSize);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", updateSize);
    };
  }, []);

  // 60fps Canvas Render Loop
  useEffect(() => {
    let rafId = 0;

    const render = () => {
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext("2d");
        if (ctx) {
          const { width, height, dpr } = sizeRef.current;
          const {
            pitchGuide: guide,
            currentTimeSec: tNow,
            isPlaying: playing,
            keyShift: shift,
            micLatencyMs: latencyMs,
            micActive: isMicOn,
            userPitch: pitch,
          } = stateRef.current;

          ctx.save();
          ctx.scale(dpr, dpr);
          ctx.clearRect(0, 0, width, height);

          const playheadX = width * PLAYHEAD_RATIO;
          const pxPerSec = width / WINDOW_SEC;
          const padY = 12;
          const usableH = Math.max(24, height - padY * 2);

          const rawMin = (guide?.min_midi ?? 48) + shift - 2;
          const rawMax = (guide?.max_midi ?? 76) + shift + 2;
          const minMidi = rawMin;
          const maxMidi = Math.max(rawMin + 14, rawMax);
          const midiSpan = maxMidi - minMidi;

          const midiToY = (midi: number) => {
            const norm = (clamp(midi, minMidi, maxMidi) - minMidi) / midiSpan;
            return padY + (1 - norm) * usableH;
          };

          // Subtle horizontal pitch staff lines
          ctx.lineWidth = 1;
          ctx.strokeStyle = "rgba(255, 255, 255, 0.055)";
          const firstGrid = Math.ceil(minMidi / 4) * 4;
          for (let m = firstGrid; m <= maxMidi; m += 4) {
            const y = Math.round(midiToY(m)) + 0.5;
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(width, y);
            ctx.stroke();
          }

          const pitchEvalTime = tNow - latencyMs / 1000;

          // Clear trail on large backward/forward seeks
          if (
            prevPitchTimeRef.current >= 0 &&
            Math.abs(pitchEvalTime - prevPitchTimeRef.current) > 0.65
          ) {
            trailRef.current = [];
          }

          // Update trail buffer
          const notes: PitchNote[] = guide?.notes ?? [];
          const activeNoteAtEval = findActivePitchNote(notes, pitchEvalTime);
          const activeNoteAtPlayhead = findActivePitchNote(notes, tNow);
          const refMidi = findNearestRefMidi(
            notes,
            pitchEvalTime,
            shift,
            (minMidi + maxMidi) / 2,
          );

          let currentFoldedMidi: number | null = null;
          let currentIsHit = false;

          if (isMicOn && pitch && Number.isFinite(pitch.midi)) {
            const rawFolded = foldMidiToReference(pitch.midi, refMidi);
            if (
              smoothedMidiRef.current !== null &&
              Math.abs(rawFolded - smoothedMidiRef.current) < 7
            ) {
              smoothedMidiRef.current = smoothedMidiRef.current * 0.45 + rawFolded * 0.55;
            } else {
              smoothedMidiRef.current = rawFolded;
            }
            currentFoldedMidi = smoothedMidiRef.current;
            if (activeNoteAtEval) {
              const dist = octaveInvariantDistance(
                pitch.midi,
                activeNoteAtEval.midi + shift,
              );
              currentIsHit = dist <= 0.85;
            }
          } else {
            smoothedMidiRef.current = null;
          }

          if (playing && pitchEvalTime !== prevPitchTimeRef.current) {
            if (currentFoldedMidi !== null) {
              trailRef.current.push({
                time: tNow,
                midi: currentFoldedMidi,
                hit: currentIsHit,
              });
            }
            prevPitchTimeRef.current = pitchEvalTime;
          } else if (!playing && currentFoldedMidi !== null && isMicOn) {
            // Keep prevPitchTime synced when paused
            prevPitchTimeRef.current = pitchEvalTime;
          }

          // Prune old trail points
          const minTrailTime = tNow - MAX_TRAIL_AGE_SEC;
          while (
            trailRef.current.length > 0 &&
            trailRef.current[0].time < minTrailTime
          ) {
            trailRef.current.shift();
          }

          // Draw target melody bars
          if (notes.length > 0) {
            const winStart = tNow - WINDOW_SEC * PLAYHEAD_RATIO - 0.5;
            const winEnd = tNow + WINDOW_SEC * (1 - PLAYHEAD_RATIO) + 0.5;
            const barHeight = clamp(usableH / 8.5, 6, 10);

            for (let i = 0; i < notes.length; i += 1) {
              const note = notes[i];
              if (note.end < winStart) continue;
              if (note.start > winEnd) break;

              const x1 = playheadX + (note.start - tNow) * pxPerSec;
              const x2 = playheadX + (note.end - tNow) * pxPerSec;
              const barW = Math.max(4, x2 - x1);
              const y = midiToY(note.midi + shift) - barHeight / 2;

              const isCurrent = note === activeNoteAtPlayhead || note === activeNoteAtEval;
              const isPast = note.end < tNow;

              ctx.save();
              if (isCurrent && currentIsHit) {
                ctx.shadowColor = "rgba(250, 204, 21, 0.75)";
                ctx.shadowBlur = 12;
                ctx.fillStyle = "#7dd3fc";
              } else if (isCurrent) {
                ctx.shadowColor = "rgba(56, 189, 248, 0.65)";
                ctx.shadowBlur = 10;
                ctx.fillStyle = "#38bdf8";
              } else if (isPast) {
                ctx.fillStyle = "rgba(56, 189, 248, 0.36)";
              } else {
                ctx.fillStyle = "rgba(56, 189, 248, 0.82)";
              }

              drawRoundedRect(ctx, x1, y, barW, barHeight, barHeight / 2);
              ctx.fill();

              if (isCurrent && currentIsHit) {
                ctx.lineWidth = 1.5;
                ctx.strokeStyle = "rgba(250, 204, 21, 0.9)";
                ctx.stroke();
              }
              ctx.restore();
            }
          }

          // Draw glowing vertical gold playhead at ~28% width
          ctx.save();
          const phGrad = ctx.createLinearGradient(0, 0, 0, height);
          phGrad.addColorStop(0, "rgba(250, 204, 21, 0.05)");
          phGrad.addColorStop(0.2, "rgba(250, 204, 21, 0.9)");
          phGrad.addColorStop(0.5, "#fef08a");
          phGrad.addColorStop(0.8, "rgba(250, 204, 21, 0.9)");
          phGrad.addColorStop(1, "rgba(250, 204, 21, 0.05)");
          ctx.strokeStyle = phGrad;
          ctx.lineWidth = 2;
          ctx.shadowColor = "rgba(250, 204, 21, 0.75)";
          ctx.shadowBlur = 10;
          ctx.beginPath();
          ctx.moveTo(playheadX, 4);
          ctx.lineTo(playheadX, height - 4);
          ctx.stroke();
          ctx.restore();

          // Draw glowing gold live pitch trail
          const trail = trailRef.current;
          if (trail.length > 1) {
            ctx.save();
            ctx.lineCap = "round";
            ctx.lineJoin = "round";
            ctx.lineWidth = 3;
            ctx.strokeStyle = "#facc15";
            ctx.shadowColor = "rgba(250, 204, 21, 0.85)";
            ctx.shadowBlur = 10;

            let inPath = false;
            for (let i = 0; i < trail.length; i += 1) {
              const pt = trail[i];
              const x = playheadX + (pt.time - tNow) * pxPerSec;
              const y = midiToY(pt.midi);
              const prev = i > 0 ? trail[i - 1] : null;
              const gapTooBig =
                prev !== null &&
                (pt.time - prev.time > 0.16 || Math.abs(pt.midi - prev.midi) > 7);

              if (!inPath || gapTooBig) {
                if (inPath) ctx.stroke();
                ctx.beginPath();
                ctx.moveTo(x, y);
                inPath = true;
              } else {
                ctx.lineTo(x, y);
              }
            }
            if (inPath) ctx.stroke();
            ctx.restore();
          }

          // Draw live user pitch cursor dot & spawn hit sparkles
          if (isMicOn && currentFoldedMidi !== null) {
            const dotX = clamp(playheadX, 8, width - 8);
            const dotY = midiToY(currentFoldedMidi);

            ctx.save();
            ctx.fillStyle = currentIsHit ? "#fef08a" : "#facc15";
            ctx.shadowColor = currentIsHit
              ? "rgba(250, 204, 21, 1)"
              : "rgba(250, 204, 21, 0.7)";
            ctx.shadowBlur = currentIsHit ? 16 : 8;
            ctx.beginPath();
            ctx.arc(dotX, dotY, currentIsHit ? 5.5 : 4.2, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();

            const nowMs = performance.now();
            if (currentIsHit && playing && nowMs - lastSparkleAtRef.current > 45) {
              lastSparkleAtRef.current = nowMs;
              for (let s = 0; s < 2; s += 1) {
                const angle = Math.random() * Math.PI * 2;
                const speed = 0.6 + Math.random() * 1.4;
                sparklesRef.current.push({
                  x: dotX,
                  y: dotY,
                  vx: Math.cos(angle) * speed - 0.5,
                  vy: Math.sin(angle) * speed,
                  alpha: 1,
                  radius: 1.5 + Math.random() * 2,
                  color: Math.random() > 0.35 ? "#facc15" : "#38bdf8",
                });
              }
            }
          }

          // Animate & draw sparkles
          const sparkles = sparklesRef.current;
          for (let i = sparkles.length - 1; i >= 0; i -= 1) {
            const sp = sparkles[i];
            sp.x += sp.vx;
            sp.y += sp.vy;
            sp.alpha -= 0.035;
            if (sp.alpha <= 0) {
              sparkles.splice(i, 1);
              continue;
            }
            ctx.save();
            ctx.globalAlpha = sp.alpha;
            ctx.fillStyle = sp.color;
            ctx.shadowColor = sp.color;
            ctx.shadowBlur = 6;
            ctx.beginPath();
            ctx.arc(sp.x, sp.y, sp.radius, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }

          ctx.restore();
        }
      }

      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  const isBuildingPitch =
    !pitchGuide &&
    (stage === "stage2_processing" ||
      (stage2Progress !== null && stage2Progress !== undefined));

  return (
    <div
      ref={containerRef}
      className={`relative h-[74px] w-full overflow-hidden rounded-card border border-white/10 bg-night/70 shadow-soft backdrop-blur-md sm:h-[88px] lg:h-[96px] ${className}`}
    >
      <canvas ref={canvasRef} className="block h-full w-full" />

      {/* Left status pill */}
      <div className="pointer-events-none absolute left-2.5 top-2 flex items-center gap-1.5">
        {!micActive ? (
          <button
            type="button"
            onClick={onEnableMic}
            className="pointer-events-auto inline-flex items-center gap-1.5 rounded-pill border border-accent-bright/40 bg-night-2/90 px-2.5 py-1 text-[11px] font-semibold text-accent-bright shadow-soft transition duration-200 hover:border-accent-bright/70 hover:bg-night-3"
          >
            <Mic className="h-3 w-3" />
            <span>Enable mic to score</span>
          </button>
        ) : isBuildingPitch ? (
          <div className="inline-flex items-center gap-1.5 rounded-pill border border-accent-bright/25 bg-night-2/85 px-2.5 py-1 text-[11px] font-normal text-accent-bright">
            <Loader2 className="h-3 w-3 animate-spin" />
            <span>
              Building pitch bar…
              {stage2Progress ? ` ${Math.round(stage2Progress.progress_pct)}%` : ""}
            </span>
          </div>
        ) : !pitchGuide ? (
          <div className="inline-flex items-center gap-1.5 rounded-pill border border-white/10 bg-night-2/85 px-2.5 py-1 text-[11px] font-normal text-white/70">
            <Mic className="h-3 w-3 text-sage" />
            <span>Mic active · pitch tracking</span>
          </div>
        ) : null}

        {micActive && isBuildingPitch && null}
      </div>

      {/* Building pitch pill when mic is off and pitch bar is still processing */}
      {!micActive && isBuildingPitch ? (
        <div className="pointer-events-none absolute bottom-2 left-2.5 inline-flex items-center gap-1.5 rounded-pill border border-accent-bright/25 bg-night-2/85 px-2.5 py-0.5 text-[11px] font-normal text-accent-bright">
          <Loader2 className="h-2.5 w-2.5 animate-spin" />
          <span>
            Building pitch bar…
            {stage2Progress ? ` ${Math.round(stage2Progress.progress_pct)}%` : ""}
          </span>
        </div>
      ) : null}

      {/* Top-right score badge */}
      <div className="pointer-events-none absolute right-2.5 top-2 inline-flex items-center gap-1.5 rounded-pill border border-accent-bright/30 bg-night/80 px-3 py-1 shadow-soft">
        <Sparkles className="h-3 w-3 text-accent-bright-2" />
        <span className="font-mono text-xs font-semibold tracking-wider text-accent-bright">
          SCORE {liveScore.toFixed(1)}
        </span>
      </div>
    </div>
  );
}

export default PitchGuideBar;
