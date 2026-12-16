import {
  ArrowUp,
  Eye,
  EyeOff,
  Languages,
  Link2,
  ListMusic,
  Loader2,
  Minus,
  Music2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  SkipForward,
  SlidersHorizontal,
  Trash2,
  Volume2,
  X,
} from "lucide-react";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import type { PlaybackState, QueueItem, SearchResult, SearchTab } from "../types";

export interface SoloDrawerProps {
  open: boolean;
  onClose: () => void;
  nowPlaying: QueueItem | null;
  queue: QueueItem[];
  playback: PlaybackState;
  lyricOffsetMs: number;
  onLyricOffsetChange: (nextOffsetMs: number) => void;
  onSendPlaybackPatch: (patch: Partial<PlaybackState>) => void;
  onRefreshRoom: () => Promise<void>;
}

const SEARCH_TABS: { id: SearchTab; label: string }[] = [
  { id: "songs", label: "Songs" },
  { id: "youtube", label: "YouTube" },
  { id: "nicokara", label: "Nicokara" },
];

function formatDuration(sec: number | null): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return "--:--";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function SoloDrawer({
  open,
  onClose,
  nowPlaying,
  queue,
  playback,
  lyricOffsetMs,
  onLyricOffsetChange,
  onSendPlaybackPatch,
  onRefreshRoom,
}: SoloDrawerProps) {
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<SearchTab>("songs");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [busySongId, setBusySongId] = useState<string | null>(null);
  const [section, setSection] = useState<"search" | "controls" | "queue">("search");

  const isUrlInput = useMemo(() => /^https?:\/\//i.test(query.trim()), [query]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2200);
  };

  const runSearch = async (q: string, activeTab: SearchTab) => {
    const trimmed = q.trim();
    if (!trimmed) {
      setResults([]);
      setSearchError(null);
      return;
    }

    setSearching(true);
    setSearchError(null);
    try {
      if (/^https?:\/\//i.test(trimmed)) {
        const resolved = await api.resolveUrl(trimmed);
        setResults([resolved]);
      } else {
        const items = await api.search(trimmed, activeTab, 12);
        setResults(items);
      }
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : "Search failed");
      setResults([]);
    } finally {
      setSearching(false);
    }
  };

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runSearch(query, tab);
  };

  const handleTabChange = (nextTab: SearchTab) => {
    setTab(nextTab);
    if (query.trim() && !isUrlInput) {
      void runSearch(query, nextTab);
    }
  };

  const handleEnqueue = async (item: SearchResult, playNext: boolean) => {
    setBusySongId(item.id);
    try {
      await api.enqueue(item, "Mac Solo", playNext);
      await onRefreshRoom();
      showToast(playNext ? `Playing next: ${item.title}` : `Queued: ${item.title}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to queue song");
    } finally {
      setBusySongId(null);
    }
  };

  const handleOffsetAdjust = async (deltaMs: number) => {
    const nextOffset = deltaMs === 0 ? 0 : lyricOffsetMs + deltaMs;
    onLyricOffsetChange(nextOffset);
    if (!nowPlaying) return;
    try {
      await api.setLyricOffset(nowPlaying.song_id, nextOffset);
    } catch {
      // Keep local offset applied even if DB call fails transiently
    }
  };

  const handleMoveUp = async (idx: number) => {
    if (idx <= 0 || idx >= queue.length) return;
    const ids = queue.map((item) => item.queue_id);
    const prev = ids[idx - 1];
    ids[idx - 1] = ids[idx];
    ids[idx] = prev;
    try {
      await api.reorderQueue(ids);
    } catch {
      // Ignored; room sync reconciles
    }
  };

  const handleRemove = async (queueId: string) => {
    try {
      await api.removeFromQueue(queueId);
    } catch {
      // Ignored
    }
  };

  const handleSkip = async () => {
    try {
      await api.skip();
      showToast("Skipped to next track");
    } catch {
      // Ignored
    }
  };

  const isOffVocal = nowPlaying?.vocal_type === "off_vocal";

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  return (
    <>
      {open ? (
        <div
          className="fixed inset-0 z-40 bg-night/60 transition-opacity"
          onClick={onClose}
        />
      ) : null}

      <aside
        aria-label="Mac Solo Karaoke Drawer"
        className={`glass-dark fixed bottom-0 right-0 top-0 z-50 flex w-full max-w-md flex-col border-l border-white/15 text-white transition-transform duration-300 ease-out [&_button:focus-visible]:outline-accent-bright [&_input:focus-visible]:outline-accent-bright sm:max-w-lg lg:max-w-xl ${
          open ? "translate-x-0" : "invisible pointer-events-none translate-x-full"
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-4 sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control bg-accent-bright/15 text-accent-bright ring-1 ring-white/10">
              <Music2 className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-[17px] font-bold leading-tight tracking-[-0.01em] text-white">
                Solo controls
              </h2>
              <p className="mt-0.5 text-xs text-white/50">
                Press <kbd className="rounded-chip bg-white/10 px-1.5 py-0.5 font-mono text-[11px] text-white/75">S</kbd> to toggle
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Solo Drawer"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-control text-white/55 transition-colors duration-200 hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Sub-navigation tabs */}
        <div className="grid grid-cols-3 gap-1 border-b border-white/10 bg-night-2/60 p-2 sm:gap-1.5">
          <button
            type="button"
            onClick={() => setSection("search")}
            aria-pressed={section === "search"}
            className={`flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-pill border px-2 py-2 text-[11px] font-semibold transition-colors duration-200 sm:text-xs ${
              section === "search"
                ? "border-accent-bright/30 bg-accent-bright/15 text-accent-bright"
                : "border-white/10 text-white/55 hover:border-white/20 hover:bg-white/5 hover:text-white"
            }`}
          >
            <Search className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Search</span>
          </button>
          <button
            type="button"
            onClick={() => setSection("controls")}
            aria-pressed={section === "controls"}
            className={`flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-pill border px-2 py-2 text-[11px] font-semibold transition-colors duration-200 sm:text-xs ${
              section === "controls"
                ? "border-accent-bright/30 bg-accent-bright/15 text-accent-bright"
                : "border-white/10 text-white/55 hover:border-white/20 hover:bg-white/5 hover:text-white"
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Sound &amp; sync</span>
          </button>
          <button
            type="button"
            onClick={() => setSection("queue")}
            aria-pressed={section === "queue"}
            className={`flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-pill border px-2 py-2 text-[11px] font-semibold transition-colors duration-200 sm:text-xs ${
              section === "queue"
                ? "border-accent-bright/30 bg-accent-bright/15 text-accent-bright"
                : "border-white/10 text-white/55 hover:border-white/20 hover:bg-white/5 hover:text-white"
            }`}
          >
            <ListMusic className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Up next ({queue.length})</span>
          </button>
        </div>

        {/* Toast banner */}
        {toast ? (
          <div className="mx-4 mt-3 rounded-control border border-accent-bright/30 bg-accent-bright/10 px-3 py-2 text-xs font-semibold text-accent-bright sm:mx-5">
            {toast}
          </div>
        ) : null}

        {/* Body */}
        <div className="tv-scroll flex-1 overflow-y-auto p-4 sm:p-5">
          {section === "search" ? (
            <div className="space-y-3">
              <form onSubmit={handleSearchSubmit} className="flex gap-2">
                <div className="relative min-w-0 flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/35" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    aria-label="Search songs or paste a link"
                    placeholder="Song, artist, or a YouTube or Nicokara link"
                    className="h-11 w-full rounded-control border border-white/10 bg-night-2 py-2 pl-9 pr-3 text-sm text-white placeholder:text-white/50 transition-colors duration-200 focus:border-accent-bright/50 focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={searching || !query.trim()}
                  className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-control bg-accent-bright px-3.5 py-2 text-xs font-bold text-night transition-colors duration-200 hover:bg-accent-bright-2 disabled:opacity-50"
                >
                  {searching ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : isUrlInput ? (
                    <Link2 className="h-3.5 w-3.5" />
                  ) : null}
                  {isUrlInput ? "Resolve" : "Search"}
                </button>
              </form>

              {/* 3-tab source pills */}
              <div className="flex gap-1.5">
                {SEARCH_TABS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => handleTabChange(t.id)}
                    aria-pressed={tab === t.id}
                    className={`min-h-11 flex-1 rounded-pill border px-2.5 py-1.5 text-xs font-semibold transition-colors duration-200 ${
                      tab === t.id
                        ? "border-accent-bright/30 bg-accent-bright/15 text-accent-bright"
                        : "border-white/10 bg-white/5 text-white/55 hover:border-white/20 hover:bg-white/10 hover:text-white"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {searchError ? (
                <div className="rounded-control border border-accent-bright/30 bg-accent-bright/10 p-3 text-xs text-accent-bright">
                  {searchError}
                </div>
              ) : null}

              {!searching && results.length === 0 && !searchError ? (
                <div className="rounded-card border border-dashed border-white/10 bg-night-2/50 p-6 text-center text-xs leading-5 text-white/50">
                  Search <span className="font-semibold text-white/80">Songs</span>,{" "}
                  <span className="font-semibold text-white/80">YouTube</span>, or{" "}
                  <span className="font-semibold text-white/80">Nicokara</span> off-vocal videos,
                  or paste a direct link above.
                </div>
              ) : null}

              <div className="space-y-2.5">
                {results.map((item) => {
                  const isBusy = busySongId === item.id;
                  return (
                    <div
                      key={item.id}
                      className="flex gap-3 rounded-card border border-white/10 bg-night-2/70 p-2.5 transition-colors duration-200 hover:border-white/20 sm:p-3"
                    >
                      <div className="relative h-14 w-20 shrink-0 overflow-hidden rounded-control bg-night-3 sm:h-16 sm:w-24">
                        {item.thumbnail_url ? (
                          <img
                            src={item.thumbnail_url}
                            alt={item.title}
                            className="h-full w-full object-cover"
                            loading="lazy"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-white/35">
                            <Music2 className="h-5 w-5" />
                          </div>
                        )}
                        <span className="absolute bottom-1 right-1 rounded-chip bg-night/85 px-1 py-0.5 font-mono text-[11px] font-semibold text-white">
                          {formatDuration(item.duration_sec)}
                        </span>
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold text-white" title={item.title}>
                          {item.title}
                        </div>
                        <div className="mt-0.5 truncate text-xs text-white/55">
                          {item.artist || item.channel || item.source}
                        </div>

                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          {item.vocal_type === "off_vocal" ? (
                            <span className="rounded-pill border border-sage/30 bg-sage/15 px-1.5 py-0.5 text-[11px] font-semibold text-sage">
                              Off vocal
                            </span>
                          ) : item.vocal_type === "on_vocal" ? (
                            <span className="rounded-pill border border-accent-bright/30 bg-accent-bright/10 px-1.5 py-0.5 text-[11px] font-semibold text-accent-bright">
                              On vocal
                            </span>
                          ) : null}

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleEnqueue(item, false)}
                            className="ml-auto inline-flex min-h-11 items-center gap-1 rounded-pill bg-accent-bright px-3 py-1 text-[11px] font-semibold text-ink transition-colors duration-200 hover:bg-accent-bright-2 disabled:opacity-50"
                          >
                            <Plus className="h-3 w-3" />
                            Queue
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleEnqueue(item, true)}
                            className="inline-flex min-h-11 items-center gap-1 rounded-pill border border-white/10 bg-white/5 px-3 py-1 text-[11px] font-semibold text-white/75 transition-colors duration-200 hover:bg-white/10 hover:text-white disabled:opacity-50"
                          >
                            Play next
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          {section === "controls" ? (
            <div className="space-y-4">
              {/* Transport */}
              <div className="rounded-card border border-white/10 bg-night-2/70 p-4">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold text-white/55">
                    Playback
                  </span>
                  {nowPlaying ? (
                    <span className="max-w-[200px] truncate text-xs font-semibold text-accent-bright">
                      {nowPlaying.title}
                    </span>
                  ) : null}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    disabled={!nowPlaying}
                    onClick={() => onSendPlaybackPatch({ is_playing: !playback.is_playing })}
                    className="flex items-center justify-center gap-1.5 min-h-11 rounded-pill bg-white/10 py-2 text-xs font-semibold text-white transition-colors duration-200 hover:bg-white/15 disabled:opacity-40"
                  >
                    {playback.is_playing ? (
                      <>
                        <Pause className="h-4 w-4" /> Pause
                      </>
                    ) : (
                      <>
                        <Play className="h-4 w-4" /> Play
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={!nowPlaying}
                    onClick={() => onSendPlaybackPatch({ position_sec: 0, is_playing: true })}
                    className="flex items-center justify-center gap-1.5 min-h-11 rounded-pill bg-white/10 py-2 text-xs font-semibold text-white transition-colors duration-200 hover:bg-white/15 disabled:opacity-40"
                  >
                    <RotateCcw className="h-4 w-4" /> Restart
                  </button>
                  <button
                    type="button"
                    disabled={!nowPlaying}
                    onClick={() => void handleSkip()}
                    className="flex items-center justify-center gap-1.5 min-h-11 rounded-pill bg-accent-bright/15 py-2 text-xs font-semibold text-accent-bright transition-colors duration-200 hover:bg-accent-bright/25 disabled:opacity-40"
                  >
                    <SkipForward className="h-4 w-4" /> Skip
                  </button>
                </div>
              </div>

              {/* Key & Tempo */}
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-card border border-white/10 bg-night-2/70 p-4">
                  <div className="flex items-center justify-between text-xs text-white/55">
                    <span className="font-semibold">Key</span>
                    <button
                      type="button"
                      onClick={() => onSendPlaybackPatch({ key_shift: 0 })}
                      className="text-[11px] font-semibold text-accent-bright hover:underline"
                    >
                      Reset
                    </button>
                  </div>
                  <div className="mt-3 flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() =>
                        onSendPlaybackPatch({ key_shift: Math.max(-6, playback.key_shift - 1) })
                      }
                      aria-label="Decrease key"
                      className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white transition-colors duration-200 hover:bg-white/15"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <span className="font-mono text-base font-bold tabular-nums text-accent-bright">
                      {playback.key_shift > 0 ? `+${playback.key_shift}` : playback.key_shift}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onSendPlaybackPatch({ key_shift: Math.min(6, playback.key_shift + 1) })
                      }
                      aria-label="Increase key"
                      className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white transition-colors duration-200 hover:bg-white/15"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="rounded-card border border-white/10 bg-night-2/70 p-4">
                  <div className="flex items-center justify-between text-xs text-white/55">
                    <span className="font-semibold">Tempo</span>
                    <button
                      type="button"
                      onClick={() => onSendPlaybackPatch({ tempo: 1.0 })}
                      className="text-[11px] font-semibold text-accent-bright hover:underline"
                    >
                      1.0x
                    </button>
                  </div>
                  <div className="mt-3 flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() =>
                        onSendPlaybackPatch({
                          tempo: Math.max(0.75, Math.round((playback.tempo - 0.05) * 100) / 100),
                        })
                      }
                      aria-label="Decrease tempo"
                      className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white transition-colors duration-200 hover:bg-white/15"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <span className="font-mono text-base font-bold tabular-nums text-accent-bright">
                      {playback.tempo.toFixed(2)}x
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onSendPlaybackPatch({
                          tempo: Math.min(1.25, Math.round((playback.tempo + 0.05) * 100) / 100),
                        })
                      }
                      aria-label="Increase tempo"
                      className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white transition-colors duration-200 hover:bg-white/15"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Guide Vocal */}
              <div className="rounded-card border border-white/10 bg-night-2/70 p-4">
                <div className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-white/55">
                    <Volume2 className="h-3.5 w-3.5 text-accent-bright" />
                    Guide vocal
                  </span>
                  <span className="font-mono text-xs font-bold text-white/85">
                    {isOffVocal ? "Off vocal track" : `${Math.round(playback.guide_vocal * 100)}%`}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  aria-label="Guide vocal level"
                  disabled={isOffVocal}
                  value={Math.round(playback.guide_vocal * 100)}
                  onChange={(e) =>
                    onSendPlaybackPatch({ guide_vocal: Number(e.target.value) / 100 })
                  }
                  className="mt-3 w-full accent-accent-bright disabled:opacity-40"
                />
                <div className="mt-2 flex justify-between gap-2">
                  {[
                    { label: "Off (0%)", val: 0 },
                    { label: "Guide (30%)", val: 0.3 },
                    { label: "Original (100%)", val: 1.0 },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      disabled={isOffVocal}
                      onClick={() => onSendPlaybackPatch({ guide_vocal: preset.val })}
                      className="min-h-11 flex-1 rounded-pill bg-white/5 py-1.5 text-[11px] font-semibold text-white/65 transition-colors duration-200 hover:bg-white/10 hover:text-white disabled:opacity-40"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Lyric Offset */}
              <div className="rounded-card border border-white/10 bg-night-2/70 p-4">
                <div className="flex items-center justify-between text-xs text-white/55">
                  <span className="font-semibold">Lyric sync offset</span>
                  <button
                    type="button"
                    onClick={() => void handleOffsetAdjust(0)}
                    className="text-[11px] font-semibold text-accent-bright hover:underline"
                  >
                    Reset to 0 ms
                  </button>
                </div>
                <div className="mt-3 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => void handleOffsetAdjust(-50)}
                    className="min-h-11 flex-1 rounded-pill bg-white/10 py-1.5 text-xs font-semibold text-white transition-colors duration-200 hover:bg-white/15"
                  >
                    -50 ms
                  </button>
                  <span className="min-w-[84px] text-center font-mono text-sm font-bold tabular-nums text-accent-bright">
                    {lyricOffsetMs > 0 ? `+${lyricOffsetMs}` : lyricOffsetMs} ms
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleOffsetAdjust(50)}
                    className="min-h-11 flex-1 rounded-pill bg-white/10 py-1.5 text-xs font-semibold text-white transition-colors duration-200 hover:bg-white/15"
                  >
                    +50 ms
                  </button>
                </div>
              </div>

              {/* Toggles */}
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => onSendPlaybackPatch({ show_roman: !playback.show_roman })}
                  aria-pressed={playback.show_roman}
                  className={`flex min-h-11 items-center justify-center gap-2 rounded-card border px-2 py-3 text-xs font-semibold transition-colors duration-200 ${
                    playback.show_roman
                      ? "border-accent-bright/30 bg-accent-bright/15 text-accent-bright"
                      : "border-white/10 bg-night-2/70 text-white/60 hover:bg-white/10 hover:text-white"
                  }`}
                >
                  <Languages className="h-4 w-4" />
                  Romaji / Pinyin
                </button>

                <button
                  type="button"
                  onClick={() => onSendPlaybackPatch({ hide_overlay: !playback.hide_overlay })}
                  aria-pressed={playback.hide_overlay}
                  className={`flex min-h-11 items-center justify-center gap-2 rounded-card border px-2 py-3 text-xs font-semibold transition-colors duration-200 ${
                    playback.hide_overlay
                      ? "border-accent-bright/30 bg-accent-bright/15 text-accent-bright"
                      : "border-white/10 bg-night-2/70 text-white/60 hover:bg-white/10 hover:text-white"
                  }`}
                >
                  {playback.hide_overlay ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                  {playback.hide_overlay ? "Overlay hidden" : "Hide overlay"}
                </button>
              </div>
            </div>
          ) : null}

          {section === "queue" ? (
            <div className="space-y-2.5">
              {queue.length === 0 ? (
                <div className="rounded-card border border-dashed border-white/10 bg-night-2/50 p-6 text-center text-xs leading-5 text-white/50">
                  Your queue is empty. Search for a song to add it.
                </div>
              ) : (
                queue.map((item, idx) => (
                  <div
                    key={item.queue_id}
                    className="flex items-center gap-2.5 rounded-card border border-white/10 bg-night-2/70 p-2.5 sm:gap-3 sm:p-3"
                  >
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/10 font-mono text-xs font-bold tabular-nums text-white/70">
                      {idx + 1}
                    </span>

                    <div className="h-10 w-14 shrink-0 overflow-hidden rounded-control bg-night-3 sm:h-12 sm:w-16">
                      {item.thumbnail_url ? (
                        <img
                          src={item.thumbnail_url}
                          alt={item.title}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-white/35">
                          <Music2 className="h-4 w-4" />
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold text-white">{item.title}</div>
                      <div className="mt-0.5 flex items-center gap-2 text-xs text-white/55">
                        <span className="truncate">{item.requested_by}</span>
                        <span>·</span>
                        <span className="text-accent-bright">
                          {item.stage === "stage1_ready" || item.stage === "hd_ready"
                            ? "Ready"
                            : item.stage === "error"
                              ? "Error"
                              : `${item.progress_pct}%`}
                        </span>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      {idx > 0 ? (
                        <button
                          type="button"
                          onClick={() => void handleMoveUp(idx)}
                          title="Move up"
                          aria-label={`Move ${item.title} up`}
                          className="rounded-control p-1.5 text-white/50 transition-colors duration-200 hover:bg-white/10 hover:text-white"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => void handleRemove(item.queue_id)}
                        title="Remove from queue"
                        aria-label={`Remove ${item.title} from queue`}
                        className="rounded-control p-1.5 text-white/50 transition-colors duration-200 hover:bg-accent-bright/20 hover:text-accent-bright"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          ) : null}
        </div>
      </aside>
    </>
  );
}

export default SoloDrawer;
