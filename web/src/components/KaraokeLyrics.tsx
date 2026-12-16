import { type CSSProperties, useEffect, useMemo, useRef } from "react";
import { FALLBACK_COVER_ACCENT, hexToRgba } from "../lib/coverColor";
import type { LyricFont, LyricLine, LyricToken, LyricsDocument } from "../types";

export interface KaraokeLyricsProps {
  lyrics: LyricsDocument | null;
  currentTimeSec: number;
  lyricOffsetMs?: number;
  durationSec?: number;
  showRoman?: boolean;
  lyricFont?: LyricFont;
  loading?: boolean;
  className?: string;
  /** Solid accent derived from the current cover art. Defaults to the warm fallback. */
  accentColor?: string | null;
}

// The sweep stays legible over bright video while remaining a flat colour.
const SWEEP_TEXT_SHADOW = "0 1px 4px rgba(0, 0, 0, 0.55), 0 0 8px rgba(0, 0, 0, 0.35)";

const FURIGANA_BASE_STYLE: CSSProperties = {
  WebkitTextStroke: "2px rgba(4, 8, 18, 0.96)",
  paintOrder: "stroke fill",
  paddingBottom: "0.24em",
  fontSize: "0.42em",
  lineHeight: 1.15,
};

function furiganaSweepStyle(accentColor: string): CSSProperties {
  return {
    color: accentColor,
    WebkitTextStroke: "0px transparent",
    textShadow: SWEEP_TEXT_SHADOW,
    paddingBottom: "0.24em",
    fontSize: "0.42em",
    lineHeight: 1.15,
  };
}

function countdownDotStyle(accentColor: string): CSSProperties {
  return {
    background: accentColor,
    boxShadow: `0 0 16px ${hexToRgba(accentColor, 0.75)}`,
  };
}

function getLineTokens(line: LyricLine): LyricToken[] {
  if (line.tokens && line.tokens.length > 0) {
    return line.tokens;
  }
  return [
    {
      text: line.text,
      start: line.start,
      end: line.end,
      ruby: null,
      roman: null,
    },
  ];
}

function computeTokenProgressPct(token: LyricToken, effectiveTime: number): number {
  if (effectiveTime <= token.start) {
    return 0;
  }
  if (effectiveTime >= token.end) {
    return 100;
  }
  const span = token.end - token.start;
  if (span <= 0.001) {
    return 100;
  }
  const pct = ((effectiveTime - token.start) / span) * 100;
  return Math.max(0, Math.min(100, pct));
}

interface ActiveLineCalculation {
  activeLine: LyricLine | null;
  nextLine: LyricLine | null;
  timeUntilNext: number | null;
  isInterlude: boolean;
}

function resolveSyncedLines(lines: LyricLine[], effectiveTime: number): ActiveLineCalculation {
  if (lines.length === 0) {
    return { activeLine: null, nextLine: null, timeUntilNext: null, isInterlude: false };
  }

  // Before the very first line
  if (effectiveTime < lines[0].start) {
    return {
      activeLine: null,
      nextLine: lines[0],
      timeUntilNext: lines[0].start - effectiveTime,
      isInterlude: true,
    };
  }

  let lastStartedIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].start <= effectiveTime) {
      lastStartedIdx = i;
    } else {
      break;
    }
  }

  if (lastStartedIdx < 0) {
    return {
      activeLine: null,
      nextLine: lines[0],
      timeUntilNext: lines[0].start - effectiveTime,
      isInterlude: true,
    };
  }

  const current = lines[lastStartedIdx];
  const next = lastStartedIdx + 1 < lines.length ? lines[lastStartedIdx + 1] : null;
  const lineEnd = Math.max(current.end, current.start + 0.15);

  if (next) {
    const gap = next.start - lineEnd;
    // Stay on current line briefly after it finishes, or hold through short gaps <= 6s
    if (effectiveTime <= lineEnd + 0.45 || (gap <= 6.0 && effectiveTime < next.start - 0.1)) {
      return {
        activeLine: current,
        nextLine: next,
        timeUntilNext: null,
        isInterlude: false,
      };
    }
    // Long instrumental break (> 6s)
    return {
      activeLine: null,
      nextLine: next,
      timeUntilNext: next.start - effectiveTime,
      isInterlude: true,
    };
  }

  // Final line of song
  if (effectiveTime <= lineEnd + 3.0) {
    return {
      activeLine: current,
      nextLine: null,
      timeUntilNext: null,
      isInterlude: false,
    };
  }

  return {
    activeLine: null,
    nextLine: null,
    timeUntilNext: null,
    isInterlude: false,
  };
}

function ActiveTokenView({
  token,
  pct,
  showRoman,
  accentColor,
}: {
  token: LyricToken;
  pct: number;
  showRoman: boolean;
  accentColor: string;
}) {
  const showSweep = pct > 0.2;
  const clipRight = Math.max(0, 100 - pct);

  return (
    <span className="inline-flex flex-col items-center align-bottom">
      <span className="relative inline-block whitespace-pre leading-none">
        {/* Base white + thick high-contrast stroke */}
        <ruby className="karaoke-ruby karaoke-stroke font-bold tracking-wide text-white">
          {token.text}
          {token.ruby ? <rt style={FURIGANA_BASE_STYLE}>{token.ruby}</rt> : null}
        </ruby>

        {/* Left-to-right karaoke sweep fill (or full-line highlight when clipRight is 0) */}
        {showSweep ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 select-none whitespace-pre leading-none"
            style={
              clipRight > 0
                ? { clipPath: `inset(0 ${clipRight.toFixed(2)}% 0 0)` }
                : undefined
            }
          >
            <ruby
              className="karaoke-ruby font-bold tracking-wide"
              style={{
                WebkitTextStroke: "0px transparent",
                textShadow: "none",
              }}
            >
              <span style={{ color: accentColor, textShadow: SWEEP_TEXT_SHADOW }}>
                {token.text}
              </span>
              {token.ruby ? (
                <rt style={furiganaSweepStyle(accentColor)}>{token.ruby}</rt>
              ) : null}
            </ruby>
          </span>
        ) : null}
      </span>

      {showRoman && token.roman ? (
        <span
          className="karaoke-stroke-sm mt-1.5 px-0.5 text-xs font-bold tracking-wide sm:text-sm md:text-base"
          style={{
            color: pct > 10 ? accentColor : "rgba(255, 255, 255, 0.9)",
          }}
        >
          {token.roman}
        </span>
      ) : null}
    </span>
  );
}

function PreviewLineView({
  line,
  showRoman,
}: {
  line: LyricLine;
  showRoman: boolean;
}) {
  const tokens = getLineTokens(line);

  return (
    <div className="flex flex-wrap items-end justify-center gap-x-0.5 gap-y-2 pt-3 text-center text-xl font-bold tracking-wide text-white/90 sm:text-2xl lg:text-3xl">
      {tokens.map((token, idx) => (
        <span key={idx} className="inline-flex flex-col items-center align-bottom">
          <ruby className="karaoke-ruby karaoke-stroke-sm whitespace-pre leading-none">
            {token.text}
            {token.ruby ? (
              <rt
                style={{
                  WebkitTextStroke: "1.5px rgba(4, 8, 18, 0.95)",
                  paintOrder: "stroke fill",
                  paddingBottom: "0.2em",
                  fontSize: "0.42em",
                  lineHeight: 1.15,
                  color: "rgba(255, 255, 255, 0.9)",
                }}
              >
                {token.ruby}
              </rt>
            ) : null}
          </ruby>
          {showRoman && token.roman ? (
            <span className="karaoke-stroke-sm mt-1 px-0.5 text-[11px] font-semibold text-white/70 sm:text-xs">
              {token.roman}
            </span>
          ) : null}
        </span>
      ))}
    </div>
  );
}

function CountdownDots({
  timeUntilNext,
  accentColor,
}: {
  timeUntilNext: number;
  accentColor: string;
}) {
  // Lights up 3 -> 2 -> 1 dots over the ~3.2s lead-in window
  const activeCount = timeUntilNext <= 1.0 ? 3 : timeUntilNext <= 2.1 ? 2 : 1;

  return (
    <div
      className="flex items-center justify-center gap-3 py-1"
      aria-label="Upcoming lyric countdown"
    >
      {[1, 2, 3].map((dot) => {
        const lit = dot <= activeCount;
        return (
          <span
            key={dot}
            className={`h-3.5 w-3.5 rounded-full border border-night transition-all duration-200 sm:h-4 sm:w-4 ${
              lit ? "scale-110" : "scale-95 bg-white/30"
            }`}
            style={lit ? countdownDotStyle(accentColor) : undefined}
          />
        );
      })}
    </div>
  );
}

function UnsyncedLyricsView({
  lines,
  effectiveTime,
  durationSec,
  showRoman,
}: {
  lines: LyricLine[];
  effectiveTime: number;
  durationSec: number;
  showRoman: boolean;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const activeLineRef = useRef<HTMLDivElement | null>(null);

  const estimatedIdx = useMemo(() => {
    if (lines.length === 0) return 0;
    if (durationSec > 5) {
      const ratio = Math.max(0, Math.min(0.999, effectiveTime / durationSec));
      return Math.floor(ratio * lines.length);
    }
    return Math.min(lines.length - 1, Math.max(0, Math.floor(effectiveTime / 4.2)));
  }, [durationSec, effectiveTime, lines.length]);

  useEffect(() => {
    if (activeLineRef.current) {
      activeLineRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [estimatedIdx]);

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col items-center">
      <div className="mb-2 inline-flex items-center gap-2 rounded-pill border border-white/10 bg-night/70 px-3 py-1 text-xs font-normal text-white/70 backdrop-blur-md">
        <span className="h-1.5 w-1.5 rounded-full bg-accent-bright" />
        Unsynced lyrics · auto-scroll
      </div>
      <div
        ref={containerRef}
        className="max-h-52 w-full overflow-y-auto rounded-card border border-white/10 bg-night/55 px-6 py-5 text-center backdrop-blur-md [mask-image:linear-gradient(to_bottom,transparent,black_18%,black_82%,transparent)] sm:max-h-64"
      >
        <div className="space-y-4 py-8">
          {lines.map((line, idx) => {
            const isFocus = idx === estimatedIdx;
            const tokens = getLineTokens(line);
            return (
              <div
                key={idx}
                ref={isFocus ? activeLineRef : null}
                className={`transition-all duration-300 ${
                  isFocus
                    ? "scale-[1.03] text-2xl font-bold text-accent-bright-2 sm:text-3xl"
                    : "text-lg font-semibold text-white/75 sm:text-xl"
                }`}
              >
                <div className="flex flex-wrap items-end justify-center gap-x-0.5 gap-y-2 pt-2">
                  {tokens.map((token, tIdx) => (
                    <span
                      key={tIdx}
                      className="inline-flex flex-col items-center align-bottom"
                    >
                      <ruby className="karaoke-ruby karaoke-stroke-sm whitespace-pre leading-none">
                        {token.text}
                        {token.ruby ? (
                          <rt
                            style={{
                              WebkitTextStroke: "1.5px rgba(4, 8, 18, 0.95)",
                              paintOrder: "stroke fill",
                              paddingBottom: "0.2em",
                              fontSize: "0.42em",
                            }}
                          >
                            {token.ruby}
                          </rt>
                        ) : null}
                      </ruby>
                      {showRoman && token.roman ? (
                        <span className="karaoke-stroke-sm mt-1 text-xs font-normal text-white/70">
                          {token.roman}
                        </span>
                      ) : null}
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function KaraokeLyrics({
  lyrics,
  currentTimeSec,
  lyricOffsetMs = 0,
  durationSec = 0,
  showRoman = false,
  lyricFont = "noto_sans",
  loading = false,
  className = "",
  accentColor = null,
}: KaraokeLyricsProps) {
  const effectiveTime = currentTimeSec + lyricOffsetMs / 1000;
  const fontClass = `karaoke-font-${lyricFont}`;
  const accent = accentColor ?? FALLBACK_COVER_ACCENT;

  if (loading && !lyrics) {
    return (
      <div className={`flex flex-col items-center justify-center py-4 ${className}`}>
        <div className="rounded-pill border border-white/10 bg-night/70 px-4 py-1.5 text-sm font-normal text-white/70 backdrop-blur-md">
          Loading lyrics &amp; furigana…
        </div>
      </div>
    );
  }

  if (!lyrics || lyrics.lines.length === 0) {
    return (
      <div className={`flex flex-col items-center justify-center py-3 ${className}`}>
        <div className="rounded-pill border border-white/10 bg-night/65 px-4 py-1.5 text-xs font-normal tracking-wide text-white/70 backdrop-blur-md">
          ♪ Instrumental · no lyrics found
        </div>
      </div>
    );
  }

  if (!lyrics.synced) {
    return (
      <div className={`w-full px-4 ${fontClass} ${className}`}>
        <UnsyncedLyricsView
          lines={lyrics.lines}
          effectiveTime={effectiveTime}
          durationSec={durationSec}
          showRoman={showRoman}
        />
      </div>
    );
  }

  const { activeLine, nextLine, timeUntilNext, isInterlude } = resolveSyncedLines(
    lyrics.lines,
    effectiveTime,
  );
  const showCountdown =
    isInterlude && timeUntilNext !== null && timeUntilNext > 0.05 && timeUntilNext <= 3.5;

  return (
    <div
      className={`mx-auto flex w-full max-w-5xl flex-col items-center justify-end px-4 select-none ${fontClass} ${className}`}
    >
      {/* Countdown dots (~3s before first line or after >6s instrumental break) */}
      {showCountdown && timeUntilNext !== null ? (
        <div className="mb-2 flex flex-col items-center gap-1.5">
          <CountdownDots timeUntilNext={timeUntilNext} accentColor={accent} />
        </div>
      ) : isInterlude && nextLine ? (
        <div className="mb-3 rounded-pill border border-white/10 bg-night/60 px-3.5 py-1 text-xs font-normal tracking-wider text-white/70 backdrop-blur-md">
          ♪ {effectiveTime < lyrics.lines[0].start ? "Intro" : "Instrumental break"} ♪
        </div>
      ) : null}

      {/* Active line: word-by-word sweep when word timing is available, full-line highlight otherwise */}
      {activeLine ? (
        <div className="flex flex-wrap items-end justify-center gap-x-0.5 gap-y-3 pt-4 text-center text-3xl leading-snug sm:text-4xl lg:text-5xl">
          {getLineTokens(activeLine).map((token, idx) => (
            <ActiveTokenView
              key={`${activeLine.start}-${idx}`}
              token={token}
              pct={
                lyrics.has_word_timing
                  ? computeTokenProgressPct(token, effectiveTime)
                  : 100
              }
              showRoman={showRoman}
              accentColor={accent}
            />
          ))}
        </div>
      ) : null}

      {/* Next preview line */}
      {nextLine ? (
        <div className={activeLine ? "mt-3.5 sm:mt-5" : "mt-1"}>
          <PreviewLineView line={nextLine} showRoman={showRoman} />
        </div>
      ) : null}
    </div>
  );
}

export default KaraokeLyrics;
