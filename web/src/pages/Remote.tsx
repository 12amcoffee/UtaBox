import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  Check,
  Disc3,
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
  X,
} from "lucide-react";
import { AppHeader } from "../components/AppHeader";
import { BottomNav } from "../components/BottomNav";
import { QueueDrawer } from "../components/QueueDrawer";
import { SwitchVideoModal } from "../components/SwitchVideoModal";
import { useRoom } from "../hooks/useRoom";
import { api } from "../lib/api";
import type { LyricFont, MicMode, RegionMode, SearchResult, SearchTab, SongRecord } from "../types";

const LYRIC_FONT_OPTIONS: { id: LyricFont; label: string; sub: string }[] = [
  { id: "noto_sans", label: "Sans", sub: "Noto Sans" },
  { id: "noto_serif", label: "Serif", sub: "LIVE DAM" },
  { id: "zen_maru", label: "Zen Maru", sub: "Rounded" },
  { id: "m_plus_rounded", label: "M PLUS", sub: "Pop" },
];

const ALL_SEARCH_TABS: { id: SearchTab; label: string }[] = [
  { id: "songs", label: "Songs" },
  { id: "bilibili", label: "Bilibili" },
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

function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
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
  const [regionMode, setRegionMode] = useState<RegionMode>("global");
  const [chinaShowYoutube, setChinaShowYoutube] = useState(false);
  const [chinaShowNicokara, setChinaShowNicokara] = useState(false);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [enqueuedFeedback, setEnqueuedFeedback] = useState<
    Record<string, "queue" | "next" | "studio_ai">
  >({});

  // Now playing song metadata (favorite & lyric offset)
  const [currentSongMeta, setCurrentSongMeta] = useState<SongRecord | null>(
    null
  );
  const [favPending, setFavPending] = useState(false);
  const [offsetPending, setOffsetPending] = useState(false);
  const [polishingFurigana, setPolishingFurigana] = useState(false);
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

  const visibleTabs = useMemo(() => {
    if (regionMode !== "china") {
      return ALL_SEARCH_TABS.filter((t) => t.id !== "bilibili");
    }
    return ALL_SEARCH_TABS.filter((t) => {
      if (t.id === "songs" || t.id === "bilibili") return true;
      if (t.id === "youtube") return chinaShowYoutube;
      if (t.id === "nicokara") return chinaShowNicokara;
      return false;
    });
  }, [regionMode, chinaShowYoutube, chinaShowNicokara]);

  useEffect(() => {
    let active = true;
    const loadRegionSettings = () => {
      void api
        .getSettings()
        .then((s) => {
          if (!active) return;
          setRegionMode(s.region_mode ?? "global");
          setChinaShowYoutube(Boolean(s.china_show_youtube));
          setChinaShowNicokara(Boolean(s.china_show_nicokara));
        })
        .catch(() => {});
    };
    loadRegionSettings();
    window.addEventListener("focus", loadRegionSettings);
    return () => {
      active = false;
      window.removeEventListener("focus", loadRegionSettings);
    };
  }, []);

  useEffect(() => {
    if (!visibleTabs.some((t) => t.id === activeTab)) {
      setActiveTab("songs");
    }
  }, [visibleTabs, activeTab]);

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
        notify("Link resolved. Tap Queue or Play next.");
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

  async function handleEnqueue(item: SearchResult, playNext: boolean, upgradeHd = false) {
    try {
      setEnqueuedFeedback((prev) => ({
        ...prev,
        [item.id]: upgradeHd ? "studio_ai" : playNext ? "next" : "queue",
      }));
      notify(
        upgradeHd
          ? "Added with Studio AI"
          : playNext
            ? "Added to play next"
            : "Added to queue",
      );
      await api.enqueue(item, "Phone", playNext, upgradeHd);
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
      notify(nextFav ? "Pinned to favorites" : "Removed from favorites");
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

  async function handlePolishFurigana() {
    if (!nowPlaying || polishingFurigana) return;
    setPolishingFurigana(true);
    try {
      const res = await api.polishFurigana(nowPlaying.song_id);
      notify(res.message || "Furigana polished");
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Could not polish furigana",
        "error"
      );
    } finally {
      setPolishingFurigana(false);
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
      notify("Queued Studio AI stems & lyric sync");
      await refreshRoom();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Could not queue Studio AI",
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
  const showAlbumCover = playback?.show_album_cover ?? false;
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
  const connectedClientCount = room?.connected_clients ?? 1;

  return (
    <div className="relative z-0 min-h-screen bg-transparent text-ink">
      <AppHeader maxWidth="max-w-3xl" hideNav />

      {/* Toast banner */}
      {toast && (
        <div className="pointer-events-none fixed inset-x-0 top-20 z-50 flex justify-center px-4">
          <div
            role="status"
            className={cx(
              "pointer-events-auto flex items-center gap-2 rounded-pill border px-4 py-2 text-[12px] font-semibold shadow-soft",
              toast.kind === "error"
                ? "border-accent/30 bg-accent-wash text-ink"
                : "border-sage bg-sage text-ink"
            )}
          >
            {toast.kind === "success" && (
              <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{toast.message}</span>
          </div>
        </div>
      )}

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto max-w-3xl px-5 pb-48 pt-6 sm:px-8 sm:pt-10"
        style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 12rem)" }}
      >
        {/* Page header */}
        <header className="mb-6 flex items-baseline justify-between gap-2 sm:mb-8 sm:gap-3">
          <div className="min-w-0">
            <h1 className="text-[32px] font-bold leading-[1.1] tracking-[-0.025em] text-ink sm:text-[38px]">
              Remote
            </h1>
            <p className="mt-1 text-[13px] text-ink-3">
              {connectedClientCount}{" "}
              {connectedClientCount === 1 ? "device" : "devices"} connected
            </p>
          </div>

          <span
            className={cx(
              "shrink-0 text-[12px] font-semibold",
              connected ? "text-ink-3" : "text-warn"
            )}
          >
            {connected ? "Room live" : "Reconnecting…"}
          </span>
        </header>

        {/* Sticky Liquid Glass Search + URL resolver */}
        <section className="glass-light sticky top-[4.5rem] z-20 mb-6 rounded-card p-3 sm:p-4">
          <form
            onSubmit={handleFormSubmit}
            className="flex flex-col gap-2 sm:flex-row sm:items-center"
          >
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3"
                aria-hidden="true"
              />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search songs, artists, or paste a link"
                aria-label="Search songs, artists, or paste a link"
                className="min-h-11 w-full rounded-pill border border-line-strong bg-paper/90 py-2 pl-10 pr-11 text-[14px] leading-5 text-ink outline-none transition duration-200 placeholder:text-ink-4 focus:border-accent focus:bg-paper focus:ring-2 focus:ring-accent/20"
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
                  className="absolute right-0.5 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-ink-3 transition duration-200 hover:bg-line hover:text-ink"
                  aria-label="Clear search"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            {urlMode ? (
              <button
                type="submit"
                disabled={resolving}
                className="btn-glass-primary w-full shrink-0 px-5 text-[13px] disabled:opacity-50 sm:w-auto"
              >
                {resolving ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Link2 className="h-4 w-4" aria-hidden="true" />
                )}
                <span>Resolve link</span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={searching || !trimmedQuery}
                className="btn-glass-primary w-full shrink-0 px-6 text-[13px] disabled:opacity-40 sm:w-auto"
              >
                {searching ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  "Search"
                )}
              </button>
            )}
          </form>

          {/* Search source tabs */}
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <div
              className="grid flex-1 gap-1 rounded-pill bg-paper-2/90 p-1 sm:max-w-md"
              style={{ gridTemplateColumns: `repeat(${visibleTabs.length}, minmax(0, 1fr))` }}
            >
              {visibleTabs.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => handleTabChange(tab.id)}
                    aria-pressed={active}
                    className={cx(
                      "flex min-h-9 items-center justify-center rounded-pill px-3 py-1.5 text-[12px] font-semibold transition duration-200 ease-brand",
                      active
                        ? "bg-paper text-accent shadow-soft"
                        : "text-ink-3 hover:text-ink"
                    )}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
            {regionMode === "china" && (!chinaShowYoutube || !chinaShowNicokara) ? (
              <Link
                to="/settings"
                className="rounded-pill px-2.5 py-1.5 text-[11px] font-semibold text-ink-3 transition hover:bg-paper-2 hover:text-ink"
              >
                + Sources
              </Link>
            ) : null}
          </div>
        </section>

        {/* Search results */}
        {(searching || resolving || searchError || hasSearched) && (
          <section className="mb-6">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2 px-1">
              <h2 className="text-[17px] font-semibold text-ink">Results</h2>
              {!searching && !resolving && results.length > 0 && (
                <span className="text-[12px] text-ink-3">
                  {results.length} {results.length === 1 ? "track" : "tracks"}
                </span>
              )}
            </div>

            {searchError && (
              <div
                role="alert"
                className="mb-3 flex items-start gap-2 rounded-card border border-accent/30 bg-accent-wash px-4 py-3 text-[13px] text-ink"
              >
                <AlertCircle
                  className="mt-0.5 h-4 w-4 shrink-0 text-accent"
                  aria-hidden="true"
                />
                <span className="min-w-0 break-words">{searchError}</span>
              </div>
            )}

            {searching || resolving ? (
              <div className="flex items-center justify-center gap-2.5 rounded-card border border-line bg-paper-2 py-10 text-[13px] text-ink-3">
                <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
                <span>
                  {resolving
                    ? "Resolving video link..."
                    : "Searching " + activeTab + "..."}
                </span>
              </div>
            ) : results.length === 0 && hasSearched && !searchError ? (
              <div className="rounded-card border border-dashed border-line-strong bg-paper-2 px-5 py-10 text-center">
                <Music2 className="mx-auto h-5 w-5 text-ink-3" aria-hidden="true" />
                <p className="mx-auto mt-2 max-w-sm text-[13px] leading-relaxed text-ink-2">
                  No tracks found. Try another tab or paste a direct YouTube /
                  Niconico URL.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-line border-y border-line bg-paper/75">
                {results.map((item) => {
                  const feedback = enqueuedFeedback[item.id];
                  const viewsLabel = formatViews(item.view_count);
                  return (
                    <li
                      key={item.id}
                      className="flex items-center gap-3.5 py-3 transition-colors duration-150 hover:bg-paper-2/70 sm:px-2 sm:py-3.5"
                    >
                      <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-control bg-paper-2 shadow-soft">
                        <img
                          src={item.thumbnail_url || "/studio-art.svg"}
                          alt={item.title}
                          className="h-full w-full object-cover"
                          loading="lazy"
                        />
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <p className="truncate text-[15px] font-semibold leading-snug tracking-[-0.01em] text-ink">
                            {item.title}
                          </p>
                          {item.vocal_type === "off_vocal" && (
                            <span className="shrink-0 rounded-chip bg-sage px-1.5 py-0.5 text-[11px] font-semibold leading-none text-ink">
                              Off vocal
                            </span>
                          )}
                          {item.vocal_type === "on_vocal" && (
                            <span className="shrink-0 rounded-chip bg-warn-wash px-1.5 py-0.5 text-[11px] font-semibold leading-none text-warn">
                              On vocal
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12px] text-ink-3">
                          <span className="truncate">
                            {item.artist || item.channel || item.source}
                          </span>
                          {item.duration_sec != null && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                {formatTime(item.duration_sec)}
                              </span>
                            </>
                          )}
                          {viewsLabel && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{viewsLabel}</span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => void handleEnqueue(item, false, true)}
                          className={cx(
                            "btn-glyph",
                            feedback === "studio_ai" && "bg-accent-wash text-accent"
                          )}
                          title="Add & process Studio AI"
                          aria-label={`Queue ${item.title} with Studio AI`}
                        >
                          {feedback === "studio_ai" ? (
                            <Check className="h-4.5 w-4.5" aria-hidden="true" />
                          ) : (
                            <Sparkles className="h-4.5 w-4.5" aria-hidden="true" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleEnqueue(item, true)}
                          className={cx(
                            "btn-glyph",
                            feedback === "next" && "bg-accent-wash text-accent"
                          )}
                          title="Play next"
                          aria-label={`Play ${item.title} next`}
                        >
                          {feedback === "next" ? (
                            <Check className="h-4.5 w-4.5" aria-hidden="true" />
                          ) : (
                            <Flame className="h-4.5 w-4.5" aria-hidden="true" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleEnqueue(item, false)}
                          className={cx(
                            "btn-glyph btn-glyph-accent",
                            feedback === "queue" && "bg-accent-wash"
                          )}
                          title="Add to queue"
                          aria-label={`Queue ${item.title}`}
                        >
                          {feedback === "queue" ? (
                            <Check className="h-5 w-5" aria-hidden="true" />
                          ) : (
                            <Plus className="h-5 w-5" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}

        {/* Now playing control card */}
        <section className="relative overflow-hidden rounded-card border border-line bg-paper-2 p-4 shadow-soft sm:p-6">
          {nowPlaying?.thumbnail_url && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-12 -top-12 h-64 w-64 rounded-full opacity-20 blur-3xl dark:opacity-25"
            >
              <img
                src={nowPlaying.thumbnail_url}
                alt=""
                className="h-full w-full object-cover"
              />
            </div>
          )}
          <div className="relative flex flex-wrap items-center justify-between gap-3">
            <span className="inline-flex items-center gap-1.5 text-ink-3">
              <Mic className="h-4 w-4 text-accent" aria-hidden="true" />
              <span className="text-[12px] font-semibold">Now playing</span>
            </span>

            {nowPlaying && (
              <div className="flex flex-wrap items-center justify-end gap-2">
                {isHdReady ? (
                  <span className="inline-flex items-center gap-1 rounded-pill bg-sage px-2.5 py-1 text-[11px] font-semibold text-ink">
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    Studio AI
                  </span>
                ) : nowPlaying.stage === "stage1_ready" && !activeStage2 ? (
                  <button
                    type="button"
                    disabled={upgradePending}
                    onClick={() => void handleUpgradeHd()}
                    className="btn-glass-secondary px-3.5 text-[12px] text-accent disabled:opacity-50"
                  >
                    {upgradePending ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>Studio AI</span>
                  </button>
                ) : null}
                {nowPlaying.vocal_type === "off_vocal" && (
                  <span className="rounded-pill bg-sage px-2.5 py-1 text-[11px] font-semibold text-ink">
                    Off vocal
                  </span>
                )}
                {nowPlaying.vocal_type === "on_vocal" && (
                  <span className="rounded-pill bg-warn-wash px-2.5 py-1 text-[11px] font-semibold text-warn">
                    On vocal
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setSwitchModalOpen(true)}
                  className="btn-glass-secondary px-3.5 text-[12px]"
                >
                  <Video className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Switch video</span>
                </button>
              </div>
            )}
          </div>

          {!nowPlaying ? (
            <div className="mt-4 flex flex-col items-center justify-center gap-2 rounded-card border border-dashed border-line-strong bg-paper px-4 py-12 text-center">
              <Music2 className="h-8 w-8 text-ink-3" aria-hidden="true" />
              <p className="text-[14px] font-semibold text-ink">Stage is ready</p>
              <p className="max-w-xs text-[12px] leading-relaxed text-ink-3">
                Search for a track above or paste a YouTube / Niconico link to
                start singing.
              </p>
            </div>
          ) : (
            <>
              {/* Track identity + favorite */}
              <div className="mt-4 flex items-start gap-3 sm:gap-4">
                <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-card border border-line bg-paper sm:h-24 sm:w-24">
                  {nowPlaying.thumbnail_url ? (
                    <img
                      src={nowPlaying.thumbnail_url}
                      alt={nowPlaying.title}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center">
                      <Music2 className="h-6 w-6 text-ink-3" aria-hidden="true" />
                    </div>
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-[17px] font-semibold leading-tight text-ink sm:text-[20px]">
                    {nowPlaying.title}
                  </h2>
                  <p className="mt-1 truncate text-[12px] text-ink-3">
                    {nowPlaying.artist || "Unknown Artist"} ·{" "}
                    {nowPlaying.requested_by}
                  </p>
                  {(nowPlaying.stage === "preparing" ||
                    nowPlaying.stage === "stage2_processing" ||
                    activeStage2 !== null) && (
                    <div className="mt-2">
                      <div className="flex items-center justify-between gap-2 text-[11px] text-ink-3">
                        <span className="truncate">
                          {activeStage2?.message || nowPlaying.status_message || "Preparing..."}
                        </span>
                        <span className="font-mono font-semibold text-accent">
                          {activeStage2?.progress_pct ?? nowPlaying.progress_pct}%
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-line">
                        <div
                          className="h-full rounded-full bg-accent transition-all duration-300"
                          style={{
                            width:
                              Math.min(
                                100,
                                Math.max(5, activeStage2?.progress_pct ?? nowPlaying.progress_pct)
                              ) + "%",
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
                  className={cx(
                    "btn-glyph",
                    currentSongMeta?.is_favorite && "btn-glyph-accent bg-accent-wash"
                  )}
                >
                  <Heart
                    className={cx("h-5 w-5", currentSongMeta?.is_favorite && "fill-current")}
                    aria-hidden="true"
                  />
                </button>
              </div>

              {nowPlaying.stage === "error" && (
                <div className="mt-4 rounded-card border border-accent/30 bg-accent-wash p-3 sm:p-4">
                  <div className="flex items-start gap-2.5">
                    <AlertCircle
                      className="mt-0.5 h-4 w-4 shrink-0 text-accent"
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-semibold text-ink">Video fetch failed</p>
                      <p className="mt-0.5 break-words text-[12px] leading-relaxed text-ink-2">
                        {nowPlaying.status_message ||
                          currentSongMeta?.error_message ||
                          "Could not download or resolve this track."}
                      </p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void handleRetry()}
                          disabled={retryPending}
                          className="inline-flex min-h-11 items-center gap-1.5 rounded-pill bg-accent px-4 py-2 text-[12px] font-semibold text-white transition duration-200 hover:bg-accent-strong active:scale-[0.98] disabled:opacity-50 sm:min-h-0"
                        >
                          {retryPending ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>Retry</span>
                        </button>
                        <Link
                          to="/settings"
                          className="inline-flex min-h-11 items-center gap-1.5 rounded-pill border border-line-strong bg-paper px-4 py-2 text-[12px] font-semibold text-ink transition duration-200 hover:border-accent hover:text-accent sm:min-h-0"
                        >
                          Proxy settings
                        </Link>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Progress + transport */}
              <div className="mt-5">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-line">
                  <div
                    className="h-full rounded-full bg-accent transition-all duration-300"
                    style={{ width: progressPct + "%" }}
                  />
                </div>
                <div className="mt-1.5 flex justify-between font-mono text-[11px] text-ink-3">
                  <span>{formatTime(positionSec)}</span>
                  <span>{formatTime(durationSec)}</span>
                </div>

                <div className="mt-3 flex items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      sendPlaybackPatch({ position_sec: 0, is_playing: true })
                    }
                    className="flex h-11 w-11 items-center justify-center rounded-full border border-line-strong bg-paper text-ink-2 transition duration-200 hover:border-accent hover:text-accent active:scale-95"
                    title="Restart from beginning"
                    aria-label="Restart song"
                  >
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      sendPlaybackPatch({ is_playing: !isPlaying })
                    }
                    className="flex h-12 min-w-0 flex-1 max-w-[200px] items-center justify-center gap-2 rounded-pill bg-accent px-6 text-[14px] font-semibold text-white shadow-soft transition duration-200 hover:bg-accent-strong active:scale-[0.98]"
                    aria-label={isPlaying ? "Pause" : "Play"}
                  >
                    {isPlaying ? (
                      <>
                        <Pause className="h-5 w-5 fill-current" aria-hidden="true" />
                        <span>Pause</span>
                      </>
                    ) : (
                      <>
                        <Play className="h-5 w-5 fill-current" aria-hidden="true" />
                        <span>Play</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleSkip()}
                    disabled={skipPending}
                    className="flex h-11 w-11 items-center justify-center rounded-full border border-line-strong bg-paper text-ink-2 transition duration-200 hover:border-accent hover:text-accent active:scale-95 disabled:opacity-40"
                    title="Skip song"
                    aria-label="Skip song"
                  >
                    {skipPending ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <SkipForward className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              {/* Performance controls */}
              <div className="mt-5 grid gap-3 md:grid-cols-2">
                {/* Key shift */}
                <div className="rounded-card border border-line bg-paper p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-[12px] font-semibold text-ink-2">Key shift</span>
                    <button
                      type="button"
                      onClick={() => sendPlaybackPatch({ key_shift: 0 })}
                      disabled={keyShift === 0}
                      className="inline-flex min-h-11 items-center rounded-control px-2 text-[11px] font-semibold text-accent transition duration-200 hover:underline disabled:text-ink-4 disabled:hover:no-underline sm:min-h-0 sm:px-0"
                    >
                      Reset
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      disabled={keyShift <= -6}
                      onClick={() =>
                        sendPlaybackPatch({
                          key_shift: Math.max(-6, keyShift - 1),
                        })
                      }
                      className="flex h-11 w-11 items-center justify-center rounded-full border border-line-strong bg-paper-2 text-ink transition duration-200 hover:bg-line active:scale-95 disabled:opacity-30 sm:h-9 sm:w-9"
                      aria-label="Lower key"
                    >
                      <Minus className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <span
                      className={cx(
                        "font-mono text-[14px] font-bold",
                        keyShift === 0 ? "text-ink-2" : "text-accent"
                      )}
                    >
                      {keyShift > 0 ? "+" + keyShift : keyShift}
                    </span>
                    <button
                      type="button"
                      disabled={keyShift >= 6}
                      onClick={() =>
                        sendPlaybackPatch({
                          key_shift: Math.min(6, keyShift + 1),
                        })
                      }
                      className="flex h-11 w-11 items-center justify-center rounded-full border border-line-strong bg-paper-2 text-ink transition duration-200 hover:bg-line active:scale-95 disabled:opacity-30 sm:h-9 sm:w-9"
                      aria-label="Raise key"
                    >
                      <Plus className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {/* Tempo */}
                <div className="rounded-card border border-line bg-paper p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-[12px] font-semibold text-ink-2">Tempo</span>
                    <button
                      type="button"
                      onClick={() => sendPlaybackPatch({ tempo: 1.0 })}
                      disabled={Math.abs(tempo - 1) < 0.01}
                      className="inline-flex min-h-11 items-center rounded-control px-2 text-[11px] font-semibold text-accent transition duration-200 hover:underline disabled:text-ink-4 disabled:hover:no-underline sm:min-h-0 sm:px-0"
                    >
                      Reset
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      disabled={tempo <= 0.75}
                      onClick={() =>
                        sendPlaybackPatch({
                          tempo: Math.max(0.75, Number((tempo - 0.05).toFixed(2))),
                        })
                      }
                      className="flex h-11 w-11 items-center justify-center rounded-full border border-line-strong bg-paper-2 text-ink transition duration-200 hover:bg-line active:scale-95 disabled:opacity-30 sm:h-9 sm:w-9"
                      aria-label="Decrease tempo"
                    >
                      <Minus className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <span
                      className={cx(
                        "font-mono text-[14px] font-bold",
                        Math.abs(tempo - 1) < 0.01 ? "text-ink-2" : "text-accent"
                      )}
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
                      className="flex h-11 w-11 items-center justify-center rounded-full border border-line-strong bg-paper-2 text-ink transition duration-200 hover:bg-line active:scale-95 disabled:opacity-30 sm:h-9 sm:w-9"
                      aria-label="Increase tempo"
                    >
                      <Plus className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {/* Vocal guide */}
                <div className="rounded-card border border-line bg-paper p-3 sm:p-4 md:col-span-2">
                  <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-ink-2">
                      <Volume2 className="h-4 w-4 text-accent" aria-hidden="true" />
                      Vocal guide
                    </span>
                    <span className="font-mono text-[12px] font-semibold text-accent">
                      {guideSlider}%{" "}
                      <span className="font-sans font-normal text-ink-3">
                        {guideSlider <= 5
                          ? "(Off-vocal)"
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
                    className="h-6 w-full cursor-pointer accent-accent"
                    aria-label="Vocal Guide level"
                  />

                  <div className="mt-1 grid grid-cols-3 gap-1.5">
                    {[
                      { label: "0% off-vocal", val: 0 },
                      { label: "30% guide", val: 30 },
                      { label: "100% original", val: 100 },
                    ].map((preset) => (
                      <button
                        key={preset.val}
                        type="button"
                        onClick={() => {
                          setGuideSlider(preset.val);
                          sendPlaybackPatch({ guide_vocal: preset.val / 100 });
                        }}
                        className={cx(
                          "min-h-11 rounded-pill px-2 py-1.5 text-[11px] font-semibold transition duration-200 sm:min-h-0",
                          Math.abs(guideSlider - preset.val) <= 3
                            ? "bg-accent text-white"
                            : "bg-paper-2 text-ink-3 hover:text-ink"
                        )}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Display toggles */}
                <div className="grid h-full grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => sendPlaybackPatch({ show_roman: !showRoman })}
                    className={cx(
                      "flex min-h-11 items-center justify-center gap-1.5 rounded-control border px-3 py-2.5 text-[12px] font-semibold transition duration-200",
                      showRoman
                        ? "border-accent/50 bg-accent-wash text-ink"
                        : "border-line bg-paper text-ink-2 hover:border-line-strong"
                    )}
                  >
                    <Languages className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Romaji / Pinyin</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      sendPlaybackPatch({ hide_overlay: !hideOverlay })
                    }
                    className={cx(
                      "flex min-h-11 items-center justify-center gap-1.5 rounded-control border px-3 py-2.5 text-[12px] font-semibold transition duration-200",
                      hideOverlay
                        ? "border-accent/50 bg-accent-wash text-ink"
                        : "border-line bg-paper text-ink-2 hover:border-line-strong"
                    )}
                  >
                    {hideOverlay ? (
                      <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>{hideOverlay ? "Lyrics hidden" : "Hide lyrics"}</span>
                  </button>

                  {(!currentSongMeta ||
                    currentSongMeta.language === "ja" ||
                    currentSongMeta.language === "mixed") && (
                    <button
                      type="button"
                      disabled={polishingFurigana}
                      onClick={() => void handlePolishFurigana()}
                      className="col-span-2 flex min-h-11 items-center justify-center gap-1.5 rounded-control border border-line bg-paper px-3 py-2.5 text-[12px] font-semibold text-ink-2 transition duration-200 hover:border-line-strong hover:text-ink disabled:opacity-50"
                    >
                      {polishingFurigana ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" aria-hidden="true" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                      )}
                      <span>
                        {polishingFurigana ? "Polishing furigana…" : "Polish furigana (AI)"}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      sendPlaybackPatch({ show_album_cover: !showAlbumCover })
                    }
                    className={cx(
                      "col-span-2 flex min-h-11 items-center justify-center gap-1.5 rounded-control border px-3 py-2.5 text-[12px] font-semibold transition duration-200",
                      showAlbumCover
                        ? "border-accent/50 bg-accent-wash text-ink"
                        : "border-line bg-paper text-ink-2 hover:border-line-strong"
                    )}
                  >
                    {showAlbumCover ? (
                      <Disc3 className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                    ) : (
                      <Video className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>
                      {showAlbumCover ? "Stage: Album cover" : "Stage: Music video"}
                    </span>
                  </button>
                </div>

                {/* Lyric offset */}
                <div className="rounded-card border border-line bg-paper px-3 py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Sliders className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                      <div>
                        <p className="text-[12px] font-semibold text-ink-2">Lyric offset</p>
                        <p className="font-mono text-[11px] text-ink-3">
                          {lyricOffsetMs > 0 ? "+" + lyricOffsetMs : lyricOffsetMs} ms
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={offsetPending}
                        onClick={() => void handleLyricOffset(lyricOffsetMs - 50)}
                        className="min-h-11 rounded-control border border-line-strong bg-paper-2 px-2.5 py-1 text-[12px] font-semibold text-ink transition duration-200 hover:bg-line sm:min-h-0 disabled:opacity-40"
                      >
                        -50ms
                      </button>
                      <button
                        type="button"
                        disabled={offsetPending || lyricOffsetMs === 0}
                        onClick={() => void handleLyricOffset(0)}
                        className="min-h-11 rounded-control border border-line-strong bg-paper-2 px-2 py-1 text-[12px] font-semibold text-ink transition duration-200 hover:bg-line disabled:opacity-40 sm:min-h-0"
                      >
                        0
                      </button>
                      <button
                        type="button"
                        disabled={offsetPending}
                        onClick={() => void handleLyricOffset(lyricOffsetMs + 50)}
                        className="min-h-11 rounded-control border border-line-strong bg-paper-2 px-2.5 py-1 text-[12px] font-semibold text-ink transition duration-200 hover:bg-line sm:min-h-0 disabled:opacity-40"
                      >
                        +50ms
                      </button>
                    </div>
                  </div>
                </div>

                {/* Mic controls + lyric font */}
                <div className="rounded-card border border-line bg-paper p-3 sm:p-4 md:col-span-2">
                  <div className="grid gap-3 md:grid-cols-2 md:gap-6">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Mic className="h-4 w-4 text-accent" aria-hidden="true" />
                        <span className="text-[12px] font-semibold text-ink-2">TV mic mode</span>
                      </div>
                      <div className="grid grid-cols-2 gap-1 rounded-pill border border-line bg-paper-2 p-1">
                        {(["direct", "mixer"] as MicMode[]).map((mode) => (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => sendPlaybackPatch({ mic_mode: mode })}
                            className={cx(
                              "min-h-11 rounded-pill px-2.5 py-1 text-[11px] font-semibold capitalize transition duration-200 sm:min-h-0",
                              micMode === mode
                                ? "bg-accent text-white"
                                : "text-ink-3 hover:text-ink"
                            )}
                          >
                            {mode}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 md:border-l md:border-t-0 md:pl-6 md:pt-0">
                      <div>
                        <p className="text-[12px] font-semibold text-ink-2">
                          Mic pitch latency
                        </p>
                        <p className="font-mono text-[11px] text-ink-3">
                          {micLatencyMs > 0 ? "+" + micLatencyMs : micLatencyMs} ms
                        </p>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            sendPlaybackPatch({
                              mic_latency_ms: Math.max(-200, micLatencyMs - 10),
                            })
                          }
                          className="min-h-11 rounded-control border border-line-strong bg-paper-2 px-2.5 py-1 text-[12px] font-semibold text-ink transition duration-200 hover:bg-line sm:min-h-0"
                        >
                          -10ms
                        </button>
                        <button
                          type="button"
                          disabled={micLatencyMs === 0}
                          onClick={() => sendPlaybackPatch({ mic_latency_ms: 0 })}
                          className="min-h-11 rounded-control border border-line-strong bg-paper-2 px-2 py-1 text-[12px] font-semibold text-ink transition duration-200 hover:bg-line disabled:opacity-40 sm:min-h-0"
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
                          className="min-h-11 rounded-control border border-line-strong bg-paper-2 px-2.5 py-1 text-[12px] font-semibold text-ink transition duration-200 hover:bg-line sm:min-h-0"
                        >
                          +10ms
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Live karaoke lyric font switcher */}
                  <div className="mt-3 border-t border-line pt-3">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-[12px] font-semibold text-ink-2">Lyric font</span>
                      <span className="text-[11px] text-ink-3">Live TV update</span>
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
                            className={cx(
                              "karaoke-font-" + font.id,
                              "flex flex-col items-center gap-0.5 rounded-control border px-1.5 py-2 text-center transition duration-200",
                              active
                                ? "border-accent bg-accent text-white shadow-soft"
                                : "border-line bg-paper-2 text-ink-2 hover:border-line-strong"
                            )}
                          >
                            <span className="text-[12px] font-semibold leading-tight">
                              {font.label}
                            </span>
                            <span
                              className={cx(
                                "text-[11px] leading-tight",
                                active ? "text-white" : "text-ink-3"
                              )}
                            >
                              {font.sub}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}
        </section>
      </main>

      {/* Up next drawer */}
      <QueueDrawer
        queue={queue}
        isOpen={queueOpen}
        onToggle={() => setQueueOpen((o) => !o)}
        onQueueUpdated={() => {
          void refreshRoom();
        }}
        onNotify={notify}
        aboveBottomNav
      />

      {/* Switch video modal */}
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
            notify("Switched video source");
          }}
        />
      )}

      {/* Bottom mobile navigation */}
      <BottomNav queueCount={queue.length} alwaysVisible />
    </div>
  );
}
export default Remote;
