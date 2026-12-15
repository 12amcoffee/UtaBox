import { RotateCcw, SkipForward, Sparkles, Trophy } from "lucide-react";
import { useEffect, useState } from "react";

export interface ScoreOverlayProps {
  open: boolean;
  songTitle: string;
  songArtist?: string;
  finalScore: number;
  accuracyPct: number;
  previousHighScore: number | null;
  hasNextSong: boolean;
  nextSongTitle?: string;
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
  onNextSong,
  onSingAgain,
}: ScoreOverlayProps) {
  const [displayScore, setDisplayScore] = useState(0);
  const [countdown, setCountdown] = useState(AUTO_ADVANCE_SEC);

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
      return;
    }
    setCountdown(AUTO_ADVANCE_SEC);

    const interval = window.setInterval(() => {
      setCountdown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);

    return () => window.clearInterval(interval);
  }, [open]);

  useEffect(() => {
    if (open && countdown === 0) {
      onNextSong();
    }
  }, [open, countdown, onNextSong]);

  if (!open) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#0b0b0c]/80 px-4 backdrop-blur-xl">
      <div className="relative w-full max-w-md overflow-hidden rounded-3xl border border-white/15 bg-slate-900 p-7 text-center ">

        <div className="relative">
          <div className="mx-auto inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3.5 py-1 text-xs font-semibold text-accent">
            <Sparkles className="h-3.5 w-3.5 text-accent" />
            Performance Complete
          </div>

          <h2 className="mt-3 truncate text-xl font-extrabold text-white">
            {songTitle}
          </h2>
          {songArtist ? (
            <p className="mt-0.5 truncate text-xs text-slate-400">{songArtist}</p>
          ) : null}

          {isNewHighScore ? (
            <div className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-accent/50 bg-accent/20 px-4 py-1 text-xs font-extrabold text-accent ">
              <Trophy className="h-3.5 w-3.5" />
              NEW HIGH SCORE!
            </div>
          ) : null}

          <div className="mt-5">
            <div className="font-mono text-6xl font-black tracking-tight text-accent sm:text-7xl">
              {displayScore.toFixed(1)}
            </div>
            <div className="mt-2 flex items-center justify-center gap-4 text-xs text-slate-300">
              <span>
                Pitch Accuracy:{" "}
                <strong className="font-mono text-accent">{clampedAccuracy}%</strong>
              </span>
              {previousHighScore !== null ? (
                <span>
                  Best:{" "}
                  <strong className="font-mono text-accent">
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
              className="inline-flex items-center justify-center gap-2 rounded-2xl border border-white/15 bg-white/5 px-4 py-3 text-sm font-bold text-white transition hover:bg-white/15"
            >
              <RotateCcw className="h-4 w-4" />
              Sing Again
            </button>
            <button
              type="button"
              onClick={onNextSong}
              className="inline-flex items-center justify-center gap-2 rounded-2xl bg-accent px-4 py-3 text-sm font-extrabold text-slate-950  transition hover:brightness-110"
            >
              <SkipForward className="h-4 w-4" />
              Next Song ({countdown}s)
            </button>
          </div>

          {hasNextSong && nextSongTitle ? (
            <p className="mt-3 truncate text-xs text-slate-400">
              Up Next: <span className="font-semibold text-accent">{nextSongTitle}</span>
            </p>
          ) : (
            <p className="mt-3 text-xs text-slate-500">
              Advancing automatically in {countdown}s
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

export default ScoreOverlay;
