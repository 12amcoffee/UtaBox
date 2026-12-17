import { Download, RotateCcw, SkipForward, Sparkles, Trophy } from "lucide-react";
import { useEffect, useState } from "react";
import type { MicExportMode } from "../audio/performanceRecorder";

export interface RecordedTake {
  url: string;
  filename: string;
  mode: MicExportMode;
}

export interface ScoreOverlayProps {
  open: boolean;
  songTitle: string;
  songArtist?: string;
  finalScore: number;
  accuracyPct: number;
  previousHighScore: number | null;
  hasNextSong: boolean;
  nextSongTitle?: string;
  recordedTake?: RecordedTake | null;
  onNextSong: () => void;
  onSingAgain: () => void;
}

const AUTO_ADVANCE_SEC = 8;

export function ScoreOverlay({
  open,
  songTitle,
  songArtist,
  finalScore,
  accuracyPct,
  previousHighScore,
  hasNextSong,
  nextSongTitle,
  recordedTake,
  onNextSong,
  onSingAgain,
}: ScoreOverlayProps) {
  const [displayScore, setDisplayScore] = useState(0);
  const [countdown, setCountdown] = useState(AUTO_ADVANCE_SEC);
  const [countdownPaused, setCountdownPaused] = useState(false);

  const clampedScore = Math.max(0, Math.min(100, finalScore));
  const clampedAccuracy = Math.max(0, Math.min(100, Math.round(accuracyPct)));
  const isNewHighScore =
    clampedScore > 0 &&
    (previousHighScore === null || clampedScore > previousHighScore);

  // Smooth score count-up animation
  useEffect(() => {
    if (!open) {
      setDisplayScore(0);
      return;
    }

    let rafId = 0;
    const durationMs = 1100;
    const startMs = performance.now();

    const step = (now: number) => {
      const elapsed = now - startMs;
      const t = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplayScore(clampedScore * eased);
      if (t < 1) {
        rafId = window.requestAnimationFrame(step);
      }
    };

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [open, clampedScore]);

  // 8s auto-advance countdown
  useEffect(() => {
    if (!open) {
      setCountdown(AUTO_ADVANCE_SEC);
      setCountdownPaused(false);
      return;
    }
    setCountdown(AUTO_ADVANCE_SEC);
    setCountdownPaused(false);
  }, [open]);

  useEffect(() => {
    if (!open || countdownPaused) {
      return;
    }

    const interval = window.setInterval(() => {
      setCountdown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);

    return () => window.clearInterval(interval);
  }, [open, countdownPaused]);

  useEffect(() => {
    if (open && countdown === 0) {
      onNextSong();
    }
  }, [open, countdown, onNextSong]);

  if (!open) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-night/80 px-4 backdrop-blur-xl">
      <div className="glass-dark relative w-full max-w-md overflow-hidden rounded-card p-6 text-center sm:p-8">

        <div className="relative">
          <div className="mx-auto inline-flex items-center gap-2 rounded-pill border border-white/10 bg-white/5 px-3.5 py-1 text-xs font-semibold text-accent-bright">
            <Sparkles className="h-3.5 w-3.5 text-accent-bright" />
            Performance complete
          </div>

          <h2 className="mt-3 truncate text-2xl font-bold text-white sm:text-3xl">
            {songTitle}
          </h2>
          {songArtist ? (
            <p className="mt-1 truncate text-xs text-white/70">{songArtist}</p>
          ) : null}

          {isNewHighScore ? (
            <div className="mt-4 inline-flex items-center gap-1.5 rounded-pill border border-accent-bright/40 bg-accent-bright/10 px-4 py-1 text-xs font-semibold text-accent-bright">
              <Trophy className="h-3.5 w-3.5" />
              New high score
            </div>
          ) : null}

          <div className="mt-5">
            <div className="font-mono text-6xl font-bold tracking-tight text-accent-bright sm:text-7xl">
              {displayScore.toFixed(1)}
            </div>
            <div className="mt-2 flex items-center justify-center gap-4 text-xs text-white/70">
              <span>
                Pitch accuracy:{" "}
                <strong className="font-mono text-accent-bright">{clampedAccuracy}%</strong>
              </span>
              {previousHighScore !== null ? (
                <span>
                  Best:{" "}
                  <strong className="font-mono text-accent-bright">
                    {Math.max(previousHighScore, clampedScore).toFixed(1)}
                  </strong>
                </span>
              ) : null}
            </div>
          </div>

          <div className="mt-7 grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={onSingAgain}
              className="inline-flex items-center justify-center gap-2 rounded-pill border border-white/10 bg-white/5 px-4 py-3 text-sm font-semibold text-white transition duration-200 hover:bg-white/15 active:scale-[0.98]"
            >
              <RotateCcw className="h-4 w-4" />
              Sing again
            </button>
            <button
              type="button"
              onClick={onNextSong}
              className="inline-flex items-center justify-center gap-2 rounded-pill bg-accent-bright px-4 py-3 text-sm font-semibold text-ink transition duration-200 hover:brightness-110 active:scale-[0.98]"
            >
              <SkipForward className="h-4 w-4" />
              {countdownPaused ? "Next song" : `Next song (${countdown}s)`}
            </button>
          </div>

          {recordedTake ? (
            <a
              href={recordedTake.url}
              download={recordedTake.filename}
              onClick={() => setCountdownPaused(true)}
              className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-pill border border-white/15 bg-white/5 px-4 py-2.5 text-xs font-semibold text-white transition duration-200 hover:border-accent-bright/40 hover:bg-white/10"
            >
              <Download className="h-3.5 w-3.5 text-accent-bright" />
              Download recording ({recordedTake.mode === "mixed" ? "Mixed" : "Vocal only"})
            </a>
          ) : null}

          {hasNextSong && nextSongTitle ? (
            <p className="mt-3 truncate text-xs text-white/70">
              Up next: <span className="font-semibold text-accent-bright">{nextSongTitle}</span>
            </p>
          ) : (
            <p className="mt-3 text-xs text-white/70">
              Advancing automatically in {countdown}s
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

export default ScoreOverlay;
