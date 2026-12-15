import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  Check,
  Eye,
  EyeOff,
  Flame,
  Heart,
  Languages,
  Link2,
  Loader2,
  Mic,
  Minus,
  Music2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  SkipForward,
  Sliders,
  Sparkles,
  Video,
  Volume2,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { BottomNav } from "../components/BottomNav";
import { QueueDrawer } from "../components/QueueDrawer";
import { SwitchVideoModal } from "../components/SwitchVideoModal";
import { useRoom } from "../hooks/useRoom";
import { api } from "../lib/api";
import type { LyricFont, MicMode, SearchResult, SearchTab, SongRecord } from "../types";

const LYRIC_FONT_OPTIONS: { id: LyricFont; label: string; sub: string }[] = [
  { id: "noto_sans", label: "Sans", sub: "Noto Sans" },
  { id: "noto_serif", label: "Serif", sub: "LIVE DAM" },
  { id: "zen_maru", label: "Zen Maru", sub: "Rounded" },
  { id: "m_plus_rounded", label: "M PLUS", sub: "Pop" },
];

const SEARCH_TABS: { id: SearchTab; label: string }[] = [
  { id: "songs", label: "Songs" },
  { id: "youtube", label: "YouTube" },
  { id: "nicokara", label: "Nicokara" },
];

function formatTime(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec) || sec < 0) return "0:00";
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function formatViews(views: number | null): string | null {
  if (views == null || views <= 0) return null;
  if (views >= 1_000_000) return `${(views / 1_000_000).toFixed(1)}M views`;
  if (views >= 1_000) return `${Math.round(views / 1_000)}K views`;
  return `${views} views`;
}

function isUrlInput(value: string): boolean {
  const trimmed = value.trim().toLowerCase();
  return trimmed.startsWith("http://") || trimmed.startsWith("https://");
}

export function Remote() {
  const {
    room,
    connected,
    lastHdReadyId,
    stage2Progress,
    sendPlaybackPatch,
    refreshRoom,
  } = useRoom("remote");

  // Search state
  const [query, setQuery] = useState("");
  const [activeTab, setActiveTab] = useState<SearchTab>("songs");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [enqueuedFeedback, setEnqueuedFeedback] = useState<
    Record<string, "queue" | "next">
  >({});

  // Now playing song metadata (favorite & lyric offset)
  const [currentSongMeta, setCurrentSongMeta] = useState<SongRecord | null>(
    null
  );
  const [favPending, setFavPending] = useState(false);
  const [offsetPending, setOffsetPending] = useState(false);
  const [skipPending, setSkipPending] = useState(false);
  const [retryPending, setRetryPending] = useState(false);
  const [upgradePending, setUpgradePending] = useState(false);

  // Smooth local guide vocal slider state
  const [guideSlider, setGuideSlider] = useState<number>(0);
  const isDraggingGuideRef = useRef(false);

  // Modals & Drawers
  const [queueOpen, setQueueOpen] = useState(false);
  const [switchModalOpen, setSwitchModalOpen] = useState(false);

  // Toast feedback
  const [toast, setToast] = useState<{
    message: string;
    kind: "success" | "error";
  } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const notify = useCallback(
    (message: string, kind: "success" | "error" = "success") => {
      setToast({ message, kind });
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
      }, 2400);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const nowPlaying = room?.now_playing ?? null;
  const playback = room?.playback;
  const queue = room?.queue ?? [];

  // Keep guide slider synced with room playback when not dragging
  useEffect(() => {
    if (!playback || isDraggingGuideRef.current) return;
    setGuideSlider(Math.round(playback.guide_vocal * 100));
  }, [playback?.guide_vocal, playback]);

  // Fetch full SongRecord whenever nowPlaying.song_id changes or HD finishes
  useEffect(() => {
    const songId = nowPlaying?.song_id;
    if (!songId) {
      setCurrentSongMeta(null);
      return;
    }
    let active = true;
    api
      .getSong(songId)
      .then((song) => {
        if (active) setCurrentSongMeta(song);
      })
      .catch(() => {
        if (active) setCurrentSongMeta(null);
      });
    return () => {
      active = false;
    };
  }, [nowPlaying?.song_id, lastHdReadyId]);

  const trimmedQuery = query.trim();
  const urlMode = isUrlInput(trimmedQuery);

  const runSearch = useCallback(
    async (qText: string, tab: SearchTab) => {
      const q = qText.trim();
      if (!q || isUrlInput(q)) return;
      setSearching(true);
      setSearchError(null);
      setHasSearched(true);
      try {
        const data = await api.search(q, tab, 15);
        setResults(data);
      } catch (err) {
        setSearchError(
          err instanceof Error ? err.message : "Search failed. Please retry."
        );
      } finally {
        setSearching(false);
      }
    },
    []
  );

  const runResolveUrl = useCallback(
    async (rawUrl: string) => {
      const target = rawUrl.trim();
      if (!target) return;
      setResolving(true);
      setSearchError(null);
      setHasSearched(true);
      try {
        const resolved = await api.resolveUrl(target);
        setResults([resolved]);
        notify("Link resolved! Tap + Queue or Play Next.");
      } catch (err) {
        setSearchError(
          err instanceof Error ? err.message : "Could not resolve link"
        );
      } finally {
        setResolving(false);
      }
    },
    [notify]
  );

  // Debounced auto-search when typing non-URL queries
  useEffect(() => {
    if (!trimmedQuery || urlMode || trimmedQuery.length < 2) return;
    const timer = window.setTimeout(() => {
      void runSearch(trimmedQuery, activeTab);
    }, 420);
    return () => window.clearTimeout(timer);
  }, [trimmedQuery, urlMode, activeTab, runSearch]);

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    if (!trimmedQuery) return;
    if (urlMode) {
      void runResolveUrl(trimmedQuery);
    } else {
      void runSearch(trimmedQuery, activeTab);
    }
  }

  function handleTabChange(tab: SearchTab) {
    setActiveTab(tab);
    if (trimmedQuery && !urlMode) {
      void runSearch(trimmedQuery, tab);
    }
  }

  async function handleEnqueue(item: SearchResult, playNext: boolean) {
    try {
      setEnqueuedFeedback((prev) => ({
        ...prev,
        [item.id]: playNext ? "next" : "queue",
      }));
      notify(playNext ? "Added to Play Next!" : "Added to queue!");
      await api.enqueue(item, "Phone", playNext);
      await refreshRoom();
      window.setTimeout(() => {
        setEnqueuedFeedback((prev) => {
          const copy = { ...prev };
          delete copy[item.id];
          return copy;
        });
      }, 1500);
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Failed to add to queue",
        "error"
      );
    }
  }

  async function handleToggleFavorite() {
    if (!nowPlaying || favPending) return;
    const nextFav = !(currentSongMeta?.is_favorite ?? false);
    setFavPending(true);
    try {
      const updated = await api.setFavorite(nowPlaying.song_id, nextFav);
      setCurrentSongMeta(updated);
      notify(nextFav ? "Pinned to Favorites!" : "Removed from Favorites");
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Could not update favorite",
        "error"
      );
    } finally {
      setFavPending(false);
    }
  }

  async function handleLyricOffset(nextOffsetMs: number) {
    if (!nowPlaying || offsetPending) return;
    const clamped = Math.max(-5000, Math.min(5000, nextOffsetMs));
    setOffsetPending(true);
    try {
      const updated = await api.setLyricOffset(nowPlaying.song_id, clamped);
      setCurrentSongMeta(updated);
      notify(
        `Lyric offset: ${clamped > 0 ? `+${clamped}` : clamped} ms`
      );
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Could not save lyric offset",
        "error"
      );
    } finally {
      setOffsetPending(false);
    }
  }

  async function handleRetry() {
    if (!nowPlaying || retryPending) return;
    setRetryPending(true);
    try {
      await api.retryNowPlaying();
      await refreshRoom();
      notify("Retrying video fetch...");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to retry", "error");
    } finally {
      setRetryPending(false);
    }
  }

  async function handleSkip() {
    if (skipPending) return;
    setSkipPending(true);
    try {
      await api.skip();
      await refreshRoom();
      notify("Skipped to next song");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to skip", "error");
    } finally {
      setSkipPending(false);
    }
  }

  async function handleUpgradeHd() {
    if (!nowPlaying || upgradePending) return;
    setUpgradePending(true);
    try {
      await api.triggerHdUpgrade(nowPlaying.song_id);
      notify("Queued HD AI stem & pitch extraction!");
      await refreshRoom();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Could not queue HD upgrade",
        "error"
      );
    } finally {
      setUpgradePending(false);
    }
  }

  const keyShift = playback?.key_shift ?? 0;
  const tempo = playback?.tempo ?? 1.0;
  const showRoman = playback?.show_roman ?? false;
  const hideOverlay = playback?.hide_overlay ?? false;
  const micMode: MicMode = playback?.mic_mode ?? "direct";
  const micLatencyMs = playback?.mic_latency_ms ?? 0;
  const lyricFont: LyricFont = playback?.lyric_font ?? "noto_sans";
  const isPlaying = playback?.is_playing ?? false;
  const positionSec = playback?.position_sec ?? 0;
  const durationSec = playback?.duration_sec ?? 0;
  const progressPct =
    durationSec > 0
      ? Math.min(100, Math.max(0, (positionSec / durationSec) * 100))
      : 0;
  const lyricOffsetMs = currentSongMeta?.lyric_offset_ms ?? 0;
  const isHdReady = Boolean(
    nowPlaying &&
      (nowPlaying.stage === "hd_ready" ||
        nowPlaying.stems_ready ||
        currentSongMeta?.stems_ready)
  );
  const activeStage2 =
    nowPlaying && stage2Progress && stage2Progress.song_id === nowPlaying.song_id
      ? stage2Progress
      : null;

  return (
    <div className="min-h-screen bg-[#0b0b0c] text-slate-100">
      {/* Ambient top glow */}
      <div className="pointer-events-none fixed inset-x-0 top-0 h-64 bg-[radial-gradient(ellipse_at_top,_rgba(56,189,248,0.16),_transparent_70%)]" />

      {/* Toast Banner */}
      {toast && (
        <div className="fixed inset-x-0 top-3 z-50 mx-auto flex max-w-md justify-center px-4">
          <div
            className={`flex items-center gap-2 rounded-full border px-4 py-2 text-xs font-semibold shadow-xl backdrop-blur-xl ${
              toast.kind === "error"
                ? "border-rose-400/40 bg-rose-950/90 text-rose-200"
                : "border-accent/40 bg-[#151517]/95 text-accent"
            }`}
          >
            {toast.kind === "success" && <Check className="h-3.5 w-3.5" />}
            <span>{toast.message}</span>
          </div>
        </div>
      )}

      <main className="relative mx-auto max-w-lg px-3.5 pb-40 pt-3">
        {/* Top Bar */}
        <header className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-accent text-slate-950 ">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <h1 className="text-sm font-bold tracking-tight text-white">
                Denmoku Remote
              </h1>
              <p className="text-[11px] text-slate-400">
                {room?.connected_clients ?? 1} connected
              </p>
            </div>
          </div>

          <div
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
              connected
                ? "border-emerald-400/25 bg-emerald-400/10 text-emerald-300"
                : "border-amber-400/30 bg-amber-400/10 text-amber-300"
            }`}
          >
            {connected ? (
              <Wifi className="h-3 w-3" />
            ) : (
              <WifiOff className="h-3 w-3 animate-pulse" />
            )}
            <span>{connected ? "Live" : "Reconnecting"}</span>
          </div>
        </header>

        {/* Search + URL Resolver */}
        <section className="mb-4 rounded-2xl border border-white/10 bg-[#151517]/75 p-3 shadow-lg backdrop-blur-xl">
          <form onSubmit={handleFormSubmit} className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search songs, artists, or paste URL..."
                className="w-full rounded-xl border border-white/10 bg-[#0b0b0c]/90 py-2.5 pl-9 pr-8 text-sm text-white placeholder-slate-500 outline-none transition focus:border-accent/60 focus:ring-2 focus:ring-accent/20"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setResults([]);
                    setHasSearched(false);
                    setSearchError(null);
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-slate-400 hover:bg-white/10 hover:text-white"
                  aria-label="Clear search"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {urlMode ? (
              <button
                type="submit"
                disabled={resolving}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-accent px-3.5 py-2.5 text-xs font-bold text-slate-950 shadow-md transition hover:brightness-105 disabled:opacity-50"
              >
                {resolving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Link2 className="h-3.5 w-3.5" />
                )}
                <span>Resolve Link</span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={searching || !trimmedQuery}
                className="inline-flex shrink-0 items-center justify-center rounded-xl bg-accent px-3.5 py-2.5 text-xs font-bold text-slate-950 transition hover:brightness-110 disabled:opacity-40"
              >
                {searching ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  "Search"
                )}
              </button>
            )}
          </form>

          {/* 3 Pill Tabs */}
          <div className="mt-2.5 grid grid-cols-3 gap-1.5 rounded-xl bg-[#0b0b0c]/80 p-1">
            {SEARCH_TABS.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleTabChange(tab.id)}
                  className={`rounded-lg py-1.5 text-xs font-semibold transition-all ${
                    active
                      ? "bg-accent text-slate-950 "
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </section>

        {/* Search Results */}
        {(searching || resolving || searchError || hasSearched) && (
          <section className="mb-5 space-y-2.5">
            {searchError && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
                {searchError}
              </div>
            )}

            {searching || resolving ? (
              <div className="flex items-center justify-center gap-2.5 rounded-2xl border border-white/10 bg-[#151517]/60 py-8 text-xs text-slate-300">
                <Loader2 className="h-4 w-4 animate-spin text-accent" />
                <span>
                  {resolving
                    ? "Resolving video link..."
                    : `Searching ${activeTab}...`}
                </span>
              </div>
            ) : results.length === 0 && hasSearched && !searchError ? (
              <div className="rounded-2xl border border-white/10 bg-[#151517]/50 py-6 text-center text-xs text-slate-400">
                No tracks found. Try another tab or paste a direct YouTube /
                Niconico URL.
              </div>
            ) : (
              results.map((item) => {
                const feedback = enqueuedFeedback[item.id];
                const viewsLabel = formatViews(item.view_count);
                return (
                  <div
                    key={item.id}
                    className="flex items-center gap-3 rounded-2xl border border-white/10 bg-[#151517]/80 p-2.5 backdrop-blur-md transition hover:border-white/20"
                  >
                    <div className="relative h-16 w-20 shrink-0 overflow-hidden rounded-xl bg-slate-900">
                      {item.thumbnail_url ? (
                        <img
                          src={item.thumbnail_url}
                          alt={item.title}
                          className="h-full w-full object-cover"
                          loading="lazy"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center bg-slate-900">
                          <Music2 className="h-5 w-5 text-slate-500" />
                        </div>
                      )}
                      {item.duration_sec != null && (
                        <span className="absolute bottom-1 right-1 rounded bg-black/80 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white">
                          {formatTime(item.duration_sec)}
                        </span>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 text-sm font-semibold leading-snug text-white">
                        {item.title}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                        <span className="truncate">
                          {item.artist || item.channel || item.source}
                        </span>
                        {viewsLabel && (
                          <span className="text-slate-500">· {viewsLabel}</span>
                        )}
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        {item.vocal_type === "off_vocal" && (
                          <span className="rounded-full border border-emerald-400/30 bg-emerald-400/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                            OFF VOCAL
                          </span>
                        )}
                        {item.vocal_type === "on_vocal" && (
                          <span className="rounded-full border border-amber-400/30 bg-amber-400/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                            ON VOCAL
                          </span>
                        )}
                        <span className="rounded-full bg-white/5 px-2 py-0.5 text-[10px] text-slate-400">
                          {item.source}
                        </span>
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-col gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleEnqueue(item, false)}
                        className="inline-flex items-center justify-center gap-1 rounded-xl bg-accent px-2.5 py-1.5 text-[11px] font-bold text-slate-950 transition hover:brightness-110 active:scale-95"
                      >
                        {feedback === "queue" ? (
                          <>
                            <Check className="h-3 w-3" />
                            <span>Queued</span>
                          </>
                        ) : (
                          <>
                            <Plus className="h-3 w-3" />
                            <span>Queue</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleEnqueue(item, true)}
                        className="inline-flex items-center justify-center gap-1 rounded-xl border border-accent/40 bg-accent/10 px-2.5 py-1.5 text-[11px] font-semibold text-accent transition hover:bg-accent/20 active:scale-95"
                      >
                        {feedback === "next" ? (
                          <>
                            <Check className="h-3 w-3" />
                            <span>Next!</span>
                          </>
                        ) : (
                          <>
                            <Flame className="h-3 w-3" />
                            <span>Play Next</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </section>
        )}

        {/* Now Playing Control Card */}
        <section className="rounded-3xl border border-white/15 bg-slate-900 p-4 shadow-2xl backdrop-blur-xl">
          <div className="mb-3 flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-accent">
              <Mic className="h-3.5 w-3.5" />
              Now Playing
            </span>
            {nowPlaying && (
              <div className="flex flex-wrap items-center justify-end gap-1.5">
                {isHdReady ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-accent/40 bg-accent px-2 py-0.5 text-[10px] font-bold text-accent">
                    <Sparkles className="h-2.5 w-2.5" />
                    HD AI
                  </span>
                ) : nowPlaying.stage === "stage1_ready" && !activeStage2 ? (
                  <button
                    type="button"
                    disabled={upgradePending}
                    onClick={() => void handleUpgradeHd()}
                    className="inline-flex items-center gap-1 rounded-full border border-accent/40 bg-accent/15 px-2.5 py-1 text-[11px] font-bold text-accent transition hover:bg-accent/25 disabled:opacity-50"
                  >
                    {upgradePending ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Sparkles className="h-3 w-3" />
                    )}
                    <span>Upgrade HD</span>
                  </button>
                ) : null}
                {nowPlaying.vocal_type === "off_vocal" && (
                  <span className="rounded-full border border-emerald-400/30 bg-emerald-400/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                    OFF VOCAL
                  </span>
                )}
                {nowPlaying.vocal_type === "on_vocal" && (
                  <span className="rounded-full border border-amber-400/30 bg-amber-400/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                    ON VOCAL
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setSwitchModalOpen(true)}
                  className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] font-semibold text-slate-200 transition hover:border-accent/40 hover:text-accent"
                >
                  <Video className="h-3 w-3" />
                  <span>Switch Video</span>
                </button>
              </div>
            )}
          </div>

          {!nowPlaying ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-white/10 bg-white/[0.02] py-8 text-center">
              <Music2 className="h-8 w-8 text-slate-500" />
              <p className="text-sm font-semibold text-slate-300">
                Stage is ready
              </p>
              <p className="max-w-xs text-xs text-slate-500">
                Search for a track above or paste a YouTube / Niconico link to
                start singing.
              </p>
            </div>
          ) : (
            <>
              {/* Track Identity + Favorite */}
              <div className="flex items-center gap-3">
                <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-2xl border border-white/10 bg-slate-900">
                  {nowPlaying.thumbnail_url ? (
                    <img
                      src={nowPlaying.thumbnail_url}
                      alt={nowPlaying.title}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center">
                      <Music2 className="h-6 w-6 text-slate-500" />
                    </div>
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-base font-bold text-white">
                    {nowPlaying.title}
                  </h2>
                  <p className="truncate text-xs text-slate-400">
                    {nowPlaying.artist || "Unknown Artist"} ·{" "}
                    {nowPlaying.requested_by}
                  </p>
                  {(nowPlaying.stage === "preparing" ||
                    nowPlaying.stage === "stage2_processing" ||
                    activeStage2 !== null) && (
                    <div className="mt-1.5">
                      <div className="flex items-center justify-between text-[10px] text-accent">
                        <span className="truncate">
                          {activeStage2?.message || nowPlaying.status_message || "Preparing..."}
                        </span>
                        <span className="font-mono font-bold">
                          {activeStage2?.progress_pct ?? nowPlaying.progress_pct}%
                        </span>
                      </div>
                      <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-white/10">
                        <div
                          className="h-full rounded-full bg-accent transition-all"
                          style={{
                            width: `${Math.min(
                              100,
                              Math.max(5, activeStage2?.progress_pct ?? nowPlaying.progress_pct)
                            )}%`,
                          }}
                        />
                      </div>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => void handleToggleFavorite()}
                  disabled={favPending}
                  aria-label="Toggle favorite"
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border transition ${
                    currentSongMeta?.is_favorite
                      ? "border-rose-400/40 bg-rose-500/20 text-rose-400"
                      : "border-white/10 bg-white/5 text-slate-400 hover:text-white"
                  }`}
                >
                  <Heart
                    className={`h-5 w-5 ${
                      currentSongMeta?.is_favorite ? "fill-current" : ""
                    }`}
                  />
                </button>
              </div>

              {nowPlaying.stage === "error" && (
                <div className="mt-3 rounded-2xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-200">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-rose-100">
                        Video fetch failed
                      </p>
                      <p className="mt-0.5 break-words text-[11px] text-rose-200/85">
                        {nowPlaying.status_message ||
                          currentSongMeta?.error_message ||
                          "Could not download or resolve this track."}
                      </p>
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void handleRetry()}
                          disabled={retryPending}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-rose-500 px-3 py-1.5 text-[11px] font-bold text-white transition hover:bg-rose-400 disabled:opacity-50"
                        >
                          {retryPending ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <RotateCcw className="h-3.5 w-3.5" />
                          )}
                          <span>Retry</span>
                        </button>
                        <Link
                          to="/settings"
                          className="inline-flex items-center gap-1 rounded-xl border border-white/15 bg-white/5 px-3 py-1.5 text-[11px] font-semibold text-slate-200 transition hover:bg-white/10"
                        >
                          Proxy Settings
                        </Link>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Progress + Transport */}
              <div className="mt-4">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-accent transition-all duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <div className="mt-1 flex justify-between font-mono text-[10px] text-slate-400">
                  <span>{formatTime(positionSec)}</span>
                  <span>{formatTime(durationSec)}</span>
                </div>

                <div className="mt-2.5 flex items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      sendPlaybackPatch({ position_sec: 0, is_playing: true })
                    }
                    className="flex h-11 w-11 items-center justify-center rounded-2xl border border-white/10 bg-white/5 text-slate-200 transition hover:bg-white/10 active:scale-95"
                    title="Restart from beginning"
                    aria-label="Restart song"
                  >
                    <RotateCcw className="h-4 w-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      sendPlaybackPatch({ is_playing: !isPlaying })
                    }
                    className="flex h-12 flex-1 max-w-[160px] items-center justify-center gap-2 rounded-2xl bg-accent text-sm font-bold text-slate-950  transition hover:brightness-110 active:scale-95"
                    aria-label={isPlaying ? "Pause" : "Play"}
                  >
                    {isPlaying ? (
                      <>
                        <Pause className="h-5 w-5 fill-current" />
                        <span>Pause</span>
                      </>
                    ) : (
                      <>
                        <Play className="h-5 w-5 fill-current" />
                        <span>Play</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleSkip()}
                    disabled={skipPending}
                    className="flex h-11 w-11 items-center justify-center rounded-2xl border border-white/10 bg-white/5 text-slate-200 transition hover:bg-white/10 active:scale-95 disabled:opacity-40"
                    title="Skip song"
                    aria-label="Skip song"
                  >
                    {skipPending ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <SkipForward className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              {/* Key Shift & Tempo Steppers */}
              <div className="mt-4 grid grid-cols-2 gap-2.5">
                {/* Key Shift */}
                <div className="rounded-2xl border border-white/10 bg-[#0b0b0c]/75 p-2.5">
                  <div className="mb-1.5 flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-slate-300">
                      Key Shift
                    </span>
                    <button
                      type="button"
                      onClick={() => sendPlaybackPatch({ key_shift: 0 })}
                      className="text-[10px] font-medium text-accent hover:underline"
                    >
                      Reset 0
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-1">
                    <button
                      type="button"
                      disabled={keyShift <= -6}
                      onClick={() =>
                        sendPlaybackPatch({
                          key_shift: Math.max(-6, keyShift - 1),
                        })
                      }
                      className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-white transition hover:bg-white/10 disabled:opacity-30"
                      aria-label="Lower key"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <span
                      className={`font-mono text-sm font-bold ${
                        keyShift === 0 ? "text-slate-200" : "text-accent"
                      }`}
                    >
                      {keyShift > 0 ? `+${keyShift}` : keyShift}
                    </span>
                    <button
                      type="button"
                      disabled={keyShift >= 6}
                      onClick={() =>
                        sendPlaybackPatch({
                          key_shift: Math.min(6, keyShift + 1),
                        })
                      }
                      className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-white transition hover:bg-white/10 disabled:opacity-30"
                      aria-label="Raise key"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Tempo */}
                <div className="rounded-2xl border border-white/10 bg-[#0b0b0c]/75 p-2.5">
                  <div className="mb-1.5 flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-slate-300">Tempo</span>
                    <button
                      type="button"
                      onClick={() => sendPlaybackPatch({ tempo: 1.0 })}
                      className="text-[10px] font-medium text-accent hover:underline"
                    >
                      1.00x
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-1">
                    <button
                      type="button"
                      disabled={tempo <= 0.75}
                      onClick={() =>
                        sendPlaybackPatch({
                          tempo: Math.max(0.75, Number((tempo - 0.05).toFixed(2))),
                        })
                      }
                      className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-white transition hover:bg-white/10 disabled:opacity-30"
                      aria-label="Decrease tempo"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <span
                      className={`font-mono text-sm font-bold ${
                        Math.abs(tempo - 1) < 0.01
                          ? "text-slate-200"
                          : "text-accent"
                      }`}
                    >
                      {tempo.toFixed(2)}x
                    </span>
                    <button
                      type="button"
                      disabled={tempo >= 1.25}
                      onClick={() =>
                        sendPlaybackPatch({
                          tempo: Math.min(1.25, Number((tempo + 0.05).toFixed(2))),
                        })
                      }
                      className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-white transition hover:bg-white/10 disabled:opacity-30"
                      aria-label="Increase tempo"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Vocal Guide Slider */}
              <div className="mt-3 rounded-2xl border border-white/10 bg-[#0b0b0c]/75 p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                    <Volume2 className="h-3.5 w-3.5 text-accent" />
                    Vocal Guide
                  </span>
                  <span className="font-mono text-xs font-bold text-accent">
                    {guideSlider}%{" "}
                    <span className="font-sans font-normal text-slate-400">
                      {guideSlider <= 5
                        ? "(Off-Vocal)"
                        : guideSlider >= 90
                        ? "(Original)"
                        : "(Guide)"}
                    </span>
                  </span>
                </div>

                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={guideSlider}
                  onPointerDown={() => {
                    isDraggingGuideRef.current = true;
                  }}
                  onPointerUp={() => {
                    isDraggingGuideRef.current = false;
                  }}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setGuideSlider(val);
                    sendPlaybackPatch({ guide_vocal: Number((val / 100).toFixed(2)) });
                  }}
                  className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-slate-800 accent-accent"
                  aria-label="Vocal Guide level"
                />

                <div className="mt-2 grid grid-cols-3 gap-1.5">
                  {[
                    { label: "0% Off-Vocal", val: 0 },
                    { label: "30% Guide", val: 30 },
                    { label: "100% Orig", val: 100 },
                  ].map((preset) => (
                    <button
                      key={preset.val}
                      type="button"
                      onClick={() => {
                        setGuideSlider(preset.val);
                        sendPlaybackPatch({ guide_vocal: preset.val / 100 });
                      }}
                      className={`rounded-lg py-1 text-[11px] font-semibold transition ${
                        Math.abs(guideSlider - preset.val) <= 3
                          ? "bg-accent/20 text-accent ring-1 ring-accent/40"
                          : "bg-white/5 text-slate-400 hover:text-white"
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Toggles + Lyric Offset */}
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() =>
                    sendPlaybackPatch({ show_roman: !showRoman })
                  }
                  className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-semibold transition ${
                    showRoman
                      ? "border-accent/50 bg-accent/15 text-accent"
                      : "border-white/10 bg-white/5 text-slate-300 hover:bg-white/10"
                  }`}
                >
                  <Languages className="h-3.5 w-3.5" />
                  <span>Romaji / Pinyin</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    sendPlaybackPatch({ hide_overlay: !hideOverlay })
                  }
                  className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-semibold transition ${
                    hideOverlay
                      ? "border-accent/50 bg-accent/15 text-accent"
                      : "border-white/10 bg-white/5 text-slate-300 hover:bg-white/10"
                  }`}
                >
                  {hideOverlay ? (
                    <EyeOff className="h-3.5 w-3.5" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" />
                  )}
                  <span>{hideOverlay ? "Lyrics Hidden" : "Hide Lyrics"}</span>
                </button>
              </div>

              {/* Lyric Offset Stepper */}
              <div className="mt-2.5 flex items-center justify-between rounded-2xl border border-white/10 bg-[#0b0b0c]/75 px-3 py-2">
                <div className="flex items-center gap-1.5">
                  <Sliders className="h-3.5 w-3.5 text-accent" />
                  <div>
                    <p className="text-[11px] font-semibold text-slate-200">
                      Lyric Offset
                    </p>
                    <p className="font-mono text-[10px] text-slate-400">
                      {lyricOffsetMs > 0
                        ? `+${lyricOffsetMs}`
                        : lyricOffsetMs}{" "}
                      ms
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={offsetPending}
                    onClick={() => void handleLyricOffset(lyricOffsetMs - 50)}
                    className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-xs font-semibold text-slate-200 transition hover:bg-white/10 disabled:opacity-40"
                  >
                    -50ms
                  </button>
                  <button
                    type="button"
                    disabled={offsetPending || lyricOffsetMs === 0}
                    onClick={() => void handleLyricOffset(0)}
                    className="rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-xs font-semibold text-slate-300 transition hover:bg-white/10 disabled:opacity-40"
                  >
                    0
                  </button>
                  <button
                    type="button"
                    disabled={offsetPending}
                    onClick={() => void handleLyricOffset(lyricOffsetMs + 50)}
                    className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-xs font-semibold text-slate-200 transition hover:bg-white/10 disabled:opacity-40"
                  >
                    +50ms
                  </button>
                </div>
              </div>

              {/* Mic Mode & Pitch Latency Controls */}
              <div className="mt-2.5 rounded-2xl border border-white/10 bg-[#0b0b0c]/75 p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Mic className="h-3.5 w-3.5 text-accent" />
                    <span className="text-[11px] font-semibold text-slate-200">
                      TV Mic Mode
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-900 p-0.5">
                    {(["direct", "mixer"] as MicMode[]).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => sendPlaybackPatch({ mic_mode: mode })}
                        className={`rounded-lg px-2.5 py-1 text-[11px] font-bold capitalize transition ${
                          micMode === mode
                            ? "bg-accent text-slate-950"
                            : "text-slate-400 hover:text-white"
                        }`}
                      >
                        {mode}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="mt-2.5 flex items-center justify-between border-t border-white/10 pt-2.5">
                  <div>
                    <p className="text-[11px] font-semibold text-slate-200">
                      Mic Pitch Latency
                    </p>
                    <p className="font-mono text-[10px] text-slate-400">
                      {micLatencyMs > 0 ? `+${micLatencyMs}` : micLatencyMs} ms
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        sendPlaybackPatch({
                          mic_latency_ms: Math.max(-200, micLatencyMs - 10),
                        })
                      }
                      className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-xs font-semibold text-slate-200 transition hover:bg-white/10"
                    >
                      -10ms
                    </button>
                    <button
                      type="button"
                      disabled={micLatencyMs === 0}
                      onClick={() => sendPlaybackPatch({ mic_latency_ms: 0 })}
                      className="rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-xs font-semibold text-slate-300 transition hover:bg-white/10 disabled:opacity-40"
                    >
                      0
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        sendPlaybackPatch({
                          mic_latency_ms: Math.min(300, micLatencyMs + 10),
                        })
                      }
                      className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-xs font-semibold text-slate-200 transition hover:bg-white/10"
                    >
                      +10ms
                    </button>
                  </div>
                </div>

                {/* Live Karaoke Lyric Font Switcher */}
                <div className="mt-2.5 border-t border-white/10 pt-2.5">
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-slate-200">
                      Lyric Font
                    </span>
                    <span className="text-[10px] text-slate-400">
                      Live TV update
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {LYRIC_FONT_OPTIONS.map((font) => {
                      const active = lyricFont === font.id;
                      return (
                        <button
                          key={font.id}
                          type="button"
                          onClick={() => {
                            sendPlaybackPatch({ lyric_font: font.id });
                            void api
                              .updateSettings({ lyric_font: font.id })
                              .catch(() => {});
                          }}
                          className={`karaoke-font-${font.id} flex flex-col items-center rounded-xl border px-1.5 py-1.5 text-center transition ${
                            active
                              ? "border-accent/60 bg-accent text-slate-950 shadow"
                              : "border-white/10 bg-white/5 text-slate-200 hover:bg-white/10"
                          }`}
                        >
                          <span className="text-[11px] font-bold leading-tight">
                            {font.label}
                          </span>
                          <span
                            className={`text-[9px] leading-tight ${
                              active ? "text-slate-800" : "text-slate-400"
                            }`}
                          >
                            {font.sub}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </>
          )}
        </section>
      </main>

      {/* Up Next Drawer */}
      <QueueDrawer
        queue={queue}
        isOpen={queueOpen}
        onToggle={() => setQueueOpen((o) => !o)}
        onQueueUpdated={() => {
          void refreshRoom();
        }}
        onNotify={notify}
      />

      {/* Switch Video Modal */}
      {nowPlaying && (
        <SwitchVideoModal
          isOpen={switchModalOpen}
          songId={nowPlaying.song_id}
          title={nowPlaying.title}
          artist={nowPlaying.artist}
          currentVideoUrl={nowPlaying.video_url}
          onClose={() => setSwitchModalOpen(false)}
          onSwitched={(updated) => {
            setCurrentSongMeta(updated);
            void refreshRoom();
            notify("Switched video source!");
          }}
        />
      )}

      {/* Bottom Mobile Navigation */}
      <BottomNav queueCount={queue.length} />
    </div>
  );
}
export default Remote;
