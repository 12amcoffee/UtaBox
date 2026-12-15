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

  return (
    <>
      {open ? (
        <div
          className="fixed inset-0 z-40 bg-black/45 backdrop-blur-[2px] transition-opacity"
          onClick={onClose}
        />
      ) : null}

      <aside
        aria-label="Mac Solo Karaoke Drawer"
        className={`fixed bottom-0 right-0 top-0 z-50 flex w-full max-w-md flex-col border-l border-white/15 bg-slate-950/92 text-slate-100 shadow-2xl backdrop-blur-xl transition-transform duration-300 ease-out ${
          open ? "translate-x-0" : "pointer-events-none translate-x-full"
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-yellow-400/20 to-sky-400/20 text-sky-300 ring-1 ring-white/15">
              <Music2 className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold tracking-wide text-white">Solo Mac Console</h2>
              <p className="text-[11px] text-slate-400">
                Press <kbd className="rounded bg-white/10 px-1 py-0.5 font-mono text-[10px] text-slate-200">S</kbd> to toggle
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Solo Drawer"
            className="rounded-xl p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Sub-navigation tabs */}
        <div className="grid grid-cols-3 gap-1 border-b border-white/10 bg-slate-900/50 p-2">
          <button
            type="button"
            onClick={() => setSection("search")}
            className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition ${
              section === "search"
                ? "bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/40"
                : "text-slate-400 hover:bg-white/5 hover:text-slate-200"
            }`}
          >
            <Search className="h-3.5 w-3.5" />
            Search
          </button>
          <button
            type="button"
            onClick={() => setSection("controls")}
            className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition ${
              section === "controls"
                ? "bg-yellow-400/20 text-yellow-300 ring-1 ring-yellow-400/40"
                : "text-slate-400 hover:bg-white/5 hover:text-slate-200"
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            DSP &amp; Sync
          </button>
          <button
            type="button"
            onClick={() => setSection("queue")}
            className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition ${
              section === "queue"
                ? "bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/40"
                : "text-slate-400 hover:bg-white/5 hover:text-slate-200"
            }`}
          >
            <ListMusic className="h-3.5 w-3.5" />
            Up Next ({queue.length})
          </button>
        </div>

        {/* Toast banner */}
        {toast ? (
          <div className="mx-4 mt-3 rounded-xl border border-sky-400/30 bg-sky-500/15 px-3 py-2 text-xs font-medium text-sky-200">
            {toast}
          </div>
        ) : null}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4">
          {section === "search" ? (
            <div className="space-y-3">
              <form onSubmit={handleSearchSubmit} className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Song, artist, or paste YouTube/Nico URL..."
                    className="w-full rounded-xl border border-white/15 bg-slate-900/90 py-2 pl-9 pr-3 text-sm text-white placeholder:text-slate-500 focus:border-sky-400/60 focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={searching || !query.trim()}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-yellow-400 to-sky-400 px-3.5 py-2 text-xs font-bold text-slate-950 transition hover:brightness-110 disabled:opacity-50"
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
                    className={`flex-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                      tab === t.id
                        ? "bg-white/15 text-white ring-1 ring-white/25"
                        : "bg-white/5 text-slate-400 hover:bg-white/10 hover:text-slate-200"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {searchError ? (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
                  {searchError}
                </div>
              ) : null}

              {!searching && results.length === 0 && !searchError ? (
                <div className="rounded-2xl border border-dashed border-white/10 bg-slate-900/40 p-6 text-center text-xs text-slate-400">
                  Search <span className="font-semibold text-slate-200">Songs</span>,{" "}
                  <span className="font-semibold text-slate-200">YouTube</span>, or{" "}
                  <span className="font-semibold text-slate-200">Nicokara</span> off-vocal videos,
                  or paste a direct link above.
                </div>
              ) : null}

              <div className="space-y-2.5">
                {results.map((item) => {
                  const isBusy = busySongId === item.id;
                  return (
                    <div
                      key={item.id}
                      className="flex gap-3 rounded-2xl border border-white/10 bg-slate-900/75 p-2.5 transition hover:border-white/20"
                    >
                      <div className="relative h-14 w-20 shrink-0 overflow-hidden rounded-xl bg-slate-800">
                        {item.thumbnail_url ? (
                          <img
                            src={item.thumbnail_url}
                            alt={item.title}
                            className="h-full w-full object-cover"
                            loading="lazy"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-slate-500">
                            <Music2 className="h-5 w-5" />
                          </div>
                        )}
                        <span className="absolute bottom-1 right-1 rounded bg-black/80 px-1 py-0.5 font-mono text-[10px] font-semibold text-white">
                          {formatDuration(item.duration_sec)}
                        </span>
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-bold text-white" title={item.title}>
                          {item.title}
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-slate-400">
                          {item.artist || item.channel || item.source}
                        </div>

                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          {item.vocal_type === "off_vocal" ? (
                            <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase text-emerald-300">
                              OFF VOCAL
                            </span>
                          ) : item.vocal_type === "on_vocal" ? (
                            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase text-amber-300">
                              ON VOCAL
                            </span>
                          ) : null}

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleEnqueue(item, false)}
                            className="ml-auto inline-flex items-center gap-1 rounded-lg bg-sky-500/20 px-2.5 py-1 text-[11px] font-semibold text-sky-300 transition hover:bg-sky-500/30 disabled:opacity-50"
                          >
                            <Plus className="h-3 w-3" />
                            Queue
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleEnqueue(item, true)}
                            className="inline-flex items-center gap-1 rounded-lg bg-yellow-400/20 px-2.5 py-1 text-[11px] font-semibold text-yellow-300 transition hover:bg-yellow-400/30 disabled:opacity-50"
                          >
                            Play Next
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
              <div className="rounded-2xl border border-white/10 bg-slate-900/75 p-3.5">
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Transport
                  </span>
                  {nowPlaying ? (
                    <span className="max-w-[200px] truncate text-xs font-medium text-sky-300">
                      {nowPlaying.title}
                    </span>
                  ) : null}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    disabled={!nowPlaying}
                    onClick={() => onSendPlaybackPatch({ is_playing: !playback.is_playing })}
                    className="flex items-center justify-center gap-1.5 rounded-xl bg-white/10 py-2 text-xs font-semibold text-white transition hover:bg-white/20 disabled:opacity-40"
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
                    className="flex items-center justify-center gap-1.5 rounded-xl bg-white/10 py-2 text-xs font-semibold text-white transition hover:bg-white/20 disabled:opacity-40"
                  >
                    <RotateCcw className="h-4 w-4" /> Restart
                  </button>
                  <button
                    type="button"
                    disabled={!nowPlaying}
                    onClick={() => void handleSkip()}
                    className="flex items-center justify-center gap-1.5 rounded-xl bg-rose-500/20 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/30 disabled:opacity-40"
                  >
                    <SkipForward className="h-4 w-4" /> Skip
                  </button>
                </div>
              </div>

              {/* Key & Tempo */}
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-2xl border border-white/10 bg-slate-900/75 p-3">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span className="font-semibold uppercase tracking-wider">Key</span>
                    <button
                      type="button"
                      onClick={() => onSendPlaybackPatch({ key_shift: 0 })}
                      className="text-[11px] text-sky-400 hover:underline"
                    >
                      Reset
                    </button>
                  </div>
                  <div className="mt-2.5 flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() =>
                        onSendPlaybackPatch({ key_shift: Math.max(-6, playback.key_shift - 1) })
                      }
                      className="rounded-lg bg-white/10 p-1.5 text-white transition hover:bg-white/20"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <span className="font-mono text-base font-bold text-yellow-300">
                      {playback.key_shift > 0 ? `+${playback.key_shift}` : playback.key_shift}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onSendPlaybackPatch({ key_shift: Math.min(6, playback.key_shift + 1) })
                      }
                      className="rounded-lg bg-white/10 p-1.5 text-white transition hover:bg-white/20"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="rounded-2xl border border-white/10 bg-slate-900/75 p-3">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span className="font-semibold uppercase tracking-wider">Tempo</span>
                    <button
                      type="button"
                      onClick={() => onSendPlaybackPatch({ tempo: 1.0 })}
                      className="text-[11px] text-sky-400 hover:underline"
                    >
                      1.0x
                    </button>
                  </div>
                  <div className="mt-2.5 flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() =>
                        onSendPlaybackPatch({
                          tempo: Math.max(0.75, Math.round((playback.tempo - 0.05) * 100) / 100),
                        })
                      }
                      className="rounded-lg bg-white/10 p-1.5 text-white transition hover:bg-white/20"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <span className="font-mono text-base font-bold text-sky-300">
                      {playback.tempo.toFixed(2)}x
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onSendPlaybackPatch({
                          tempo: Math.min(1.25, Math.round((playback.tempo + 0.05) * 100) / 100),
                        })
                      }
                      className="rounded-lg bg-white/10 p-1.5 text-white transition hover:bg-white/20"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Guide Vocal */}
              <div className="rounded-2xl border border-white/10 bg-slate-900/75 p-3.5">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
                    <Volume2 className="h-3.5 w-3.5 text-sky-400" />
                    Guide Vocal
                  </span>
                  <span className="font-mono text-xs font-bold text-white">
                    {isOffVocal ? "OFF VOCAL TRACK" : `${Math.round(playback.guide_vocal * 100)}%`}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  disabled={isOffVocal}
                  value={Math.round(playback.guide_vocal * 100)}
                  onChange={(e) =>
                    onSendPlaybackPatch({ guide_vocal: Number(e.target.value) / 100 })
                  }
                  className="mt-3 w-full accent-sky-400 disabled:opacity-40"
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
                      className="flex-1 rounded-lg bg-white/5 py-1 text-[11px] font-medium text-slate-300 transition hover:bg-white/15 disabled:opacity-40"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Lyric Offset */}
              <div className="rounded-2xl border border-white/10 bg-slate-900/75 p-3.5">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span className="font-semibold uppercase tracking-wider">Lyric Sync Offset</span>
                  <button
                    type="button"
                    onClick={() => void handleOffsetAdjust(0)}
                    className="text-[11px] text-sky-400 hover:underline"
                  >
                    Reset 0ms
                  </button>
                </div>
                <div className="mt-2.5 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => void handleOffsetAdjust(-50)}
                    className="flex-1 rounded-xl bg-white/10 py-1.5 text-xs font-semibold text-white transition hover:bg-white/20"
                  >
                    -50 ms
                  </button>
                  <span className="min-w-[84px] text-center font-mono text-sm font-bold text-yellow-300">
                    {lyricOffsetMs > 0 ? `+${lyricOffsetMs}` : lyricOffsetMs} ms
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleOffsetAdjust(50)}
                    className="flex-1 rounded-xl bg-white/10 py-1.5 text-xs font-semibold text-white transition hover:bg-white/20"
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
                  className={`flex items-center justify-center gap-2 rounded-2xl border py-3 text-xs font-semibold transition ${
                    playback.show_roman
                      ? "border-sky-400/50 bg-sky-500/20 text-sky-200"
                      : "border-white/10 bg-slate-900/75 text-slate-300 hover:bg-white/10"
                  }`}
                >
                  <Languages className="h-4 w-4" />
                  Romaji / Pinyin
                </button>

                <button
                  type="button"
                  onClick={() => onSendPlaybackPatch({ hide_overlay: !playback.hide_overlay })}
                  className={`flex items-center justify-center gap-2 rounded-2xl border py-3 text-xs font-semibold transition ${
                    playback.hide_overlay
                      ? "border-yellow-400/50 bg-yellow-400/20 text-yellow-200"
                      : "border-white/10 bg-slate-900/75 text-slate-300 hover:bg-white/10"
                  }`}
                >
                  {playback.hide_overlay ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                  {playback.hide_overlay ? "Overlay Hidden" : "Hide Overlay"}
                </button>
              </div>
            </div>
          ) : null}

          {section === "queue" ? (
            <div className="space-y-2.5">
              {queue.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-white/10 bg-slate-900/40 p-6 text-center text-xs text-slate-400">
                  Queue is empty. Search a song to queue it up!
                </div>
              ) : (
                queue.map((item, idx) => (
                  <div
                    key={item.queue_id}
                    className="flex items-center gap-2.5 rounded-2xl border border-white/10 bg-slate-900/75 p-2.5"
                  >
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-white/10 font-mono text-xs font-bold text-slate-300">
                      {idx + 1}
                    </span>

                    <div className="h-10 w-14 shrink-0 overflow-hidden rounded-lg bg-slate-800">
                      {item.thumbnail_url ? (
                        <img
                          src={item.thumbnail_url}
                          alt={item.title}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-slate-500">
                          <Music2 className="h-4 w-4" />
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-bold text-white">{item.title}</div>
                      <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-400">
                        <span className="truncate">{item.requested_by}</span>
                        <span>·</span>
                        <span className="text-sky-300">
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
                          className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => void handleRemove(item.queue_id)}
                        title="Remove from queue"
                        className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-500/20 hover:text-rose-300"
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
