import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  Clock,
  FolderSearch,
  HardDrive,
  Heart,
  History,
  Loader2,
  Music2,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Trophy,
  X,
  type LucideIcon,
} from "lucide-react";
import { AppHeader } from "../components/AppHeader";
import { BottomNav } from "../components/BottomNav";
import { api } from "../lib/api";
import type {
  HighScoreEntry,
  HistoryEntry,
  SearchResult,
  SongRecord,
} from "../types";

type LibraryFilter = "all" | "favorites" | "history" | "scores";

const FILTERS: { id: LibraryFilter; label: string }[] = [
  { id: "all", label: "All songs" },
  { id: "favorites", label: "Favorites" },
  { id: "history", label: "History" },
  { id: "scores", label: "High scores" },
];

function songToSearchResult(song: SongRecord): SearchResult {
  return {
    id: song.id,
    source: song.source,
    title: song.title,
    artist: song.artist,
    duration_sec: song.duration_sec,
    thumbnail_url: song.thumbnail_url,
    video_url: song.video_url,
    vocal_type: song.vocal_type,
    default_hide_overlay: song.default_hide_overlay,
    language_hint: song.language !== "unknown" ? song.language : null,
    channel: null,
    view_count: null,
  };
}

function formatMb(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 MB";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDuration(sec: number | null): string | null {
  if (sec == null || !Number.isFinite(sec) || sec <= 0) return null;
  const total = Math.round(sec);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

function formatDate(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const STAGE_PILL =
  "inline-flex h-6 items-center rounded-pill border px-2 text-[11px] font-semibold leading-[16px]";

function StagePill({ song }: { song: SongRecord }) {
  if (song.stage === "hd_ready") {
    return (
      <span className={`${STAGE_PILL} border-sage bg-sage text-ink`}>
        Studio AI
      </span>
    );
  }
  if (song.stage === "stage1_ready") {
    return (
      <span className={`${STAGE_PILL} border-accent/25 bg-accent-soft text-ink`}>
        Cached
      </span>
    );
  }
  if (song.stage === "stage2_processing" || song.stage === "preparing") {
    return (
      <span className={`${STAGE_PILL} border-warn/25 bg-warn-wash text-warn`}>
        Preparing
      </span>
    );
  }
  if (song.stage === "error") {
    return (
      <span className={`${STAGE_PILL} border-accent/30 bg-accent-wash text-accent`}>
        Error
      </span>
    );
  }
  return (
    <span className={`${STAGE_PILL} border-line bg-paper text-ink-3`}>
      Metadata
    </span>
  );
}

function EmptyState({
  icon: Icon,
  title,
  description,
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-card border border-line bg-paper-2 px-6 py-16 text-center shadow-soft">
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-paper text-ink-3 shadow-soft">
        <Icon className="h-5 w-5" aria-hidden="true" />
      </div>
      <h2 className="mt-4 text-[17px] font-semibold leading-[24px] tracking-[-0.01em] text-ink">
        {title}
      </h2>
      {description && (
        <p className="mt-2 max-w-sm text-[14px] leading-[20px] text-ink-3">
          {description}
        </p>
      )}
    </div>
  );
}

export function Library() {
  const [filter, setFilter] = useState<LibraryFilter>("all");
  const [searchText, setSearchText] = useState("");
  const [songs, setSongs] = useState<SongRecord[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [scores, setScores] = useState<HighScoreEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [queuedIds, setQueuedIds] = useState<Record<string, boolean>>({});
  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({});
  const [toast, setToast] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const toastRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastRef.current) window.clearTimeout(toastRef.current);
    toastRef.current = window.setTimeout(() => setToast(null), 2200);
  }, []);

  useEffect(() => {
    return () => {
      if (toastRef.current) window.clearTimeout(toastRef.current);
    };
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (filter === "all" || filter === "favorites") {
        const list = await api.getSongs({
          favoritesOnly: filter === "favorites",
          q: searchText.trim() || undefined,
          limit: 200,
        });
        setSongs(list);
      } else if (filter === "history") {
        const rows = await api.getHistory(100);
        setHistory(rows);
      } else {
        const rows = await api.getHighScores(undefined, 100);
        setScores(rows);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load your library");
    } finally {
      setLoading(false);
    }
  }, [filter, searchText]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData();
    }, 180);
    return () => window.clearTimeout(timer);
  }, [loadData]);

  const filteredHistory = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return history;
    return history.filter(
      (h) =>
        (h.title ?? "").toLowerCase().includes(q) ||
        (h.artist ?? "").toLowerCase().includes(q) ||
        h.song_id.toLowerCase().includes(q)
    );
  }, [history, searchText]);

  const filteredScores = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return scores;
    return scores.filter(
      (s) =>
        (s.title ?? "").toLowerCase().includes(q) ||
        (s.artist ?? "").toLowerCase().includes(q) ||
        s.song_id.toLowerCase().includes(q)
    );
  }, [scores, searchText]);

  async function handleScanFolder() {
    if (scanning) return;
    setScanning(true);
    try {
      const res = await api.scanLibrary();
      await loadData();
      if (res.added > 0 || res.updated > 0) {
        showToast(
          `Found ${res.scanned} ${res.scanned === 1 ? "track" : "tracks"} (${res.added} new, ${res.updated} updated)`
        );
      } else {
        showToast(
          `Scanned ${res.scanned} ${res.scanned === 1 ? "track" : "tracks"} — all up to date`
        );
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not scan folder");
    } finally {
      setScanning(false);
    }
  }

  async function handleQueueSong(song: SongRecord) {
    try {
      setQueuedIds((prev) => ({ ...prev, [song.id]: true }));
      showToast("Added to queue");
      await api.enqueue(songToSearchResult(song), "Phone", false);
      window.setTimeout(() => {
        setQueuedIds((prev) => {
          const copy = { ...prev };
          delete copy[song.id];
          return copy;
        });
      }, 1500);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not add to queue");
    }
  }

  async function handleQueueById(songId: string) {
    try {
      setQueuedIds((prev) => ({ ...prev, [songId]: true }));
      const song = await api.getSong(songId);
      await api.enqueue(songToSearchResult(song), "Phone", false);
      showToast("Added to queue");
      window.setTimeout(() => {
        setQueuedIds((prev) => {
          const copy = { ...prev };
          delete copy[songId];
          return copy;
        });
      }, 1500);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not add to queue");
    }
  }

  async function handleToggleFavorite(song: SongRecord) {
    if (busyIds[song.id]) return;
    setBusyIds((prev) => ({ ...prev, [song.id]: true }));
    try {
      const updated = await api.setFavorite(song.id, !song.is_favorite);
      setSongs((prev) => {
        if (filter === "favorites" && !updated.is_favorite) {
          return prev.filter((item) => item.id !== song.id);
        }
        return prev.map((item) => (item.id === song.id ? updated : item));
      });
      showToast(
        updated.is_favorite ? "Added to favorites" : "Removed from favorites"
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Could not update favorite"
      );
    } finally {
      setBusyIds((prev) => {
        const copy = { ...prev };
        delete copy[song.id];
        return copy;
      });
    }
  }

  async function handleClearCache(song: SongRecord) {
    if (busyIds[song.id]) return;
    setBusyIds((prev) => ({ ...prev, [song.id]: true }));
    try {
      await api.clearSongCache(song.id);
      setSongs((prev) =>
        prev.map((item) =>
          item.id === song.id
            ? {
                ...item,
                stage: "none",
                size_bytes: 0,
                video_path: null,
                stems_ready: false,
              }
            : item
        )
      );
      showToast("Cache cleared");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not clear the cache");
    } finally {
      setBusyIds((prev) => {
        const copy = { ...prev };
        delete copy[song.id];
        return copy;
      });
    }
  }

  const isSongFilter = filter === "all" || filter === "favorites";
  const summaryLabel = isSongFilter
    ? `Showing ${songs.length} ${songs.length === 1 ? "song" : "songs"}`
    : filter === "history"
      ? `Showing ${filteredHistory.length} ${filteredHistory.length === 1 ? "play" : "plays"}`
      : `Showing ${filteredScores.length} ${filteredScores.length === 1 ? "high score" : "high scores"}`;

  return (
    <div className="relative z-0 min-h-screen bg-transparent text-ink">
      <AppHeader />

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed inset-x-0 top-20 z-50 mx-auto flex max-w-md justify-center px-4"
        >
          <div className="glass-pill flex items-center gap-2 rounded-pill px-4 py-2 text-[13px] font-semibold text-ink">
            <Check className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
            <span>{toast}</span>
          </div>
        </div>
      )}

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-5xl px-5 pb-32 pt-8 sm:px-8 sm:pt-12"
      >
        <header className="mb-6 flex flex-wrap items-end justify-between gap-x-4 gap-y-2 sm:mb-8">
          <div className="min-w-0">
            <h1 className="text-[32px] font-bold leading-[1.1] tracking-[-0.025em] text-ink sm:text-[38px]">
              Library
            </h1>
            <p className="mt-2 max-w-xl text-[14px] leading-[20px] text-ink-3">
              Cached tracks, pinned favorites, play history and high scores.
            </p>
          </div>
          <div className="flex items-center gap-3 pb-1">
            {!loading && (
              <p
                className="text-[12px] font-semibold tabular-nums text-ink-3"
                aria-live="polite"
              >
                {summaryLabel}
              </p>
            )}
            <button
              type="button"
              disabled={scanning}
              onClick={() => void handleScanFolder()}
              className="inline-flex h-8 items-center gap-1.5 rounded-pill border border-line bg-paper-2/85 px-3 text-[12px] font-semibold text-ink-2 transition duration-200 ease-brand hover:border-line-strong hover:text-ink active:scale-95 disabled:opacity-60"
            >
              {scanning ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" aria-hidden="true" />
              ) : (
                <FolderSearch className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{scanning ? "Scanning…" : "Scan folder"}</span>
            </button>
          </div>
        </header>

        <section className="glass-light sticky top-[4.5rem] z-20 mb-6 flex flex-col gap-2.5 rounded-card p-3 md:flex-row md:items-center md:justify-between md:p-3.5">
          <div className="relative w-full md:max-w-sm">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Filter your library by title or artist…"
              aria-label="Filter library by title or artist"
              className="min-h-10 w-full rounded-pill border border-line-strong bg-paper/90 py-2 pl-10 pr-10 text-[14px] leading-5 text-ink outline-none transition duration-200 placeholder:text-ink-4 focus:border-accent focus:bg-paper focus:ring-2 focus:ring-accent/20"
            />
            {searchText && (
              <button
                type="button"
                onClick={() => setSearchText("")}
                className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-ink-3 transition duration-200 ease-out hover:bg-paper-2 hover:text-ink"
                aria-label="Clear filter"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>

          <div
            className="grid grid-cols-4 gap-1 rounded-pill bg-paper-2/90 p-1 sm:flex sm:flex-wrap"
            role="group"
            aria-label="Library filters"
          >
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                aria-pressed={filter === f.id}
                className={`inline-flex h-9 items-center justify-center whitespace-nowrap rounded-pill px-3.5 text-[12px] font-semibold transition duration-200 ease-brand active:scale-[0.98] ${
                  filter === f.id
                    ? "bg-paper text-accent shadow-soft"
                    : "text-ink-3 hover:text-ink"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </section>

        {error && (
          <div
            role="alert"
            className="mb-4 flex items-start gap-2 rounded-card border border-accent/30 bg-accent-wash px-4 py-3 text-[13px] text-ink"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {loading ? (
          <div
            role="status"
            className="flex flex-col items-center justify-center gap-3 rounded-card border border-line bg-paper-2 px-6 py-20 text-center"
          >
            <Loader2 className="h-6 w-6 animate-spin text-accent" aria-hidden="true" />
            <span className="text-[14px] text-ink-3">Loading your library…</span>
          </div>
        ) : isSongFilter ? (
          songs.length === 0 ? (
            <EmptyState
              icon={Music2}
              title={
                filter === "favorites"
                  ? "No pinned favorites yet"
                  : "No songs in your library yet"
              }
              description="Search and queue songs from Remote to build your library."
            />
          ) : (
            <ul className="divide-y divide-line border-y border-line bg-paper/75">
              {songs.map((song) => {
                const hasCache =
                  song.size_bytes > 0 || Boolean(song.video_path);
                const duration = formatDuration(song.duration_sec);
                return (
                  <li
                    key={song.id}
                    className="flex items-center gap-3.5 py-3 transition-colors duration-150 hover:bg-paper-2/70 sm:px-2 sm:py-3.5"
                  >
                    <div className="h-14 w-14 shrink-0 overflow-hidden rounded-control bg-paper-2 shadow-soft">
                      <img
                        src={song.thumbnail_url || "/studio-art.svg"}
                        alt={song.title}
                        className="h-full w-full object-cover"
                        loading="lazy"
                      />
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <h2 className="truncate text-[15px] font-semibold leading-snug tracking-[-0.01em] text-ink">
                          {song.title}
                        </h2>
                        <StagePill song={song} />
                        {song.high_score != null && (
                          <span className="hidden items-center gap-1 rounded-chip bg-accent-soft px-1.5 py-0.5 text-[11px] font-semibold leading-none text-ink sm:inline-flex">
                            <Trophy className="h-3 w-3 text-accent" aria-hidden="true" />
                            <span className="sr-only">High score </span>
                            {song.high_score.toFixed(1)}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12px] leading-[16px] text-ink-3">
                        <span className="truncate">
                          {song.artist || "Unknown artist"}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{song.source}</span>
                        {duration && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">{duration}</span>
                          </>
                        )}
                        <span aria-hidden="true" className="hidden sm:inline">·</span>
                        <span className="hidden items-center gap-1 sm:inline-flex">
                          <HardDrive className="h-3 w-3" aria-hidden="true" />
                          {formatMb(song.size_bytes)}
                        </span>
                        {song.lyric_offset_ms !== 0 && (
                          <span className="hidden font-mono text-[11px] sm:inline">
                            · {song.lyric_offset_ms > 0 ? `+${song.lyric_offset_ms}` : song.lyric_offset_ms}ms
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => void handleToggleFavorite(song)}
                        disabled={Boolean(busyIds[song.id])}
                        aria-label={`Toggle favorite for ${song.title}`}
                        aria-pressed={song.is_favorite}
                        className={`btn-glyph disabled:opacity-40 ${
                          song.is_favorite
                            ? "btn-glyph-accent bg-accent-wash"
                            : ""
                        }`}
                      >
                        <Heart
                          className={`h-4.5 w-4.5 ${song.is_favorite ? "fill-current" : ""}`}
                          aria-hidden="true"
                        />
                      </button>

                      {song.stage === "stage1_ready" && (
                        <button
                          type="button"
                          onClick={async () => {
                            setBusyIds((prev) => ({ ...prev, [song.id]: true }));
                            try {
                              await api.triggerHdUpgrade(song.id);
                              setSongs((prev) =>
                                prev.map((s) =>
                                  s.id === song.id ? { ...s, stage: "stage2_processing" } : s,
                                ),
                              );
                            } catch (err) {
                              setError(
                                err instanceof Error ? err.message : "Could not queue Studio AI",
                              );
                            } finally {
                              setBusyIds((prev) => {
                                const copy = { ...prev };
                                delete copy[song.id];
                                return copy;
                              });
                            }
                          }}
                          disabled={Boolean(busyIds[song.id])}
                          aria-label={`Upgrade ${song.title} to Studio AI`}
                          title="Upgrade to Studio AI"
                          className="btn-glyph hover:text-accent disabled:opacity-40"
                        >
                          <Sparkles className="h-4 w-4" aria-hidden="true" />
                        </button>
                      )}

                      {hasCache && (
                        <button
                          type="button"
                          onClick={() => void handleClearCache(song)}
                          disabled={Boolean(busyIds[song.id])}
                          aria-label={`Clear cache for ${song.title}`}
                          title="Clear cache"
                          className="btn-glyph hover:text-accent disabled:opacity-40"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => void handleQueueSong(song)}
                        aria-label={`Queue ${song.title}`}
                        title="Add to queue"
                        className={`btn-glyph btn-glyph-accent ${
                          queuedIds[song.id] ? "bg-accent-wash" : ""
                        }`}
                      >
                        {queuedIds[song.id] ? (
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
          )
        ) : filter === "history" ? (
          filteredHistory.length === 0 ? (
            <EmptyState
              icon={History}
              title="No play history yet"
              description="Songs you play will show up here."
            />
          ) : (
            <div className="overflow-hidden rounded-card border border-line bg-paper-2 shadow-soft">
              <ul className="divide-y divide-line">
                {filteredHistory.map((entry, idx) => (
                  <li
                    key={`${entry.song_id}-${entry.id ?? idx}`}
                    className="flex items-center gap-3 px-4 py-3 transition duration-200 ease-out hover:bg-paper sm:px-5"
                  >
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-paper text-ink-3 shadow-soft">
                      <Clock className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14px] font-semibold leading-[20px] text-ink">
                        {entry.title || entry.song_id}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] leading-[16px] text-ink-3">
                        <span>{entry.artist || "Unknown artist"}</span>
                        <span aria-hidden="true" className="text-line-strong">
                          ·
                        </span>
                        <span>{formatDate(entry.played_at)}</span>
                        {entry.score != null && (
                          <span className="inline-flex h-6 items-center rounded-pill bg-paper px-2 text-[11px] font-semibold leading-[16px] text-accent">
                            {Number(entry.score).toFixed(1)} pts
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleQueueById(entry.song_id)}
                      className="inline-flex h-11 shrink-0 items-center gap-2 rounded-pill bg-accent px-4 text-[13px] font-semibold text-white transition duration-200 ease-out hover:bg-accent-strong active:scale-[0.98]"
                    >
                      {queuedIds[entry.song_id] ? (
                        <>
                          <Check className="h-4 w-4" aria-hidden="true" />
                          <span>Queued</span>
                        </>
                      ) : (
                        <>
                          <Plus className="h-4 w-4" aria-hidden="true" />
                          <span>Queue</span>
                        </>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )
        ) : filteredScores.length === 0 ? (
          <EmptyState
            icon={Trophy}
            title="No high scores recorded yet"
            description="Play a song to set your first score."
          />
        ) : (
          <div className="overflow-hidden rounded-card border border-line bg-paper-2 shadow-soft">
            <ol className="divide-y divide-line">
              {filteredScores.map((entry, idx) => (
                <li
                  key={`${entry.song_id}-${entry.id ?? idx}`}
                  className="flex items-center gap-3 px-4 py-3 transition duration-200 ease-out hover:bg-paper sm:px-5"
                >
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full border text-[12px] font-bold tabular-nums ${
                      idx === 0
                        ? "border-accent bg-accent text-white"
                        : idx === 1
                          ? "border-line-strong bg-paper text-ink"
                          : idx === 2
                            ? "border-warn/30 bg-warn-wash text-warn"
                            : "border-line bg-paper text-ink-3"
                    }`}
                  >
                    #{idx + 1}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14px] font-semibold leading-[20px] text-ink">
                      {entry.title || entry.song_id}
                    </p>
                    <p className="mt-1 truncate text-[12px] leading-[16px] text-ink-3">
                      {entry.artist || "Unknown artist"}
                      {entry.achieved_at
                        ? ` · ${formatDate(entry.achieved_at)}`
                        : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="inline-flex h-8 items-center gap-1 rounded-pill bg-accent-soft px-3 text-[12px] font-bold tabular-nums text-ink">
                      <Trophy className="h-3 w-3 text-accent" aria-hidden="true" />
                      <span className="sr-only">High score </span>
                      {entry.score.toFixed(1)}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleQueueById(entry.song_id)}
                      className="flex h-11 w-11 items-center justify-center rounded-full bg-accent text-white transition duration-200 ease-out hover:bg-accent-strong active:scale-95"
                      aria-label={`Queue ${entry.title ?? entry.song_id}`}
                    >
                      {queuedIds[entry.song_id] ? (
                        <Check className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Plus className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        )}
      </main>

      <BottomNav />
    </div>
  );
}
export default Library;
