import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Clock,
  HardDrive,
  Heart,
  History,
  Loader2,
  Music2,
  Plus,
  Search,
  Trash2,
  Trophy,
  X,
} from "lucide-react";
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
  { id: "all", label: "All Songs" },
  { id: "favorites", label: "Favorites" },
  { id: "history", label: "History" },
  { id: "scores", label: "High Scores" },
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

function StagePill({ song }: { song: SongRecord }) {
  if (song.stage === "hd_ready") {
    return (
      <span className="rounded-full border border-emerald-400/30 bg-emerald-400/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
        HD Cached
      </span>
    );
  }
  if (song.stage === "stage1_ready") {
    return (
      <span className="rounded-full border border-[#38bdf8]/30 bg-[#38bdf8]/15 px-2 py-0.5 text-[10px] font-bold text-[#38bdf8]">
        Cached
      </span>
    );
  }
  if (song.stage === "stage2_processing" || song.stage === "preparing") {
    return (
      <span className="rounded-full border border-amber-400/30 bg-amber-400/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
        Preparing
      </span>
    );
  }
  if (song.stage === "error") {
    return (
      <span className="rounded-full border border-rose-400/30 bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-300">
        Error
      </span>
    );
  }
  return (
    <span className="rounded-full bg-white/5 px-2 py-0.5 text-[10px] text-slate-400">
      Metadata
    </span>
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
      setError(err instanceof Error ? err.message : "Failed to load library");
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

  async function handleQueueSong(song: SongRecord) {
    try {
      setQueuedIds((prev) => ({ ...prev, [song.id]: true }));
      showToast("Added to queue!");
      await api.enqueue(songToSearchResult(song), "Phone", false);
      window.setTimeout(() => {
        setQueuedIds((prev) => {
          const copy = { ...prev };
          delete copy[song.id];
          return copy;
        });
      }, 1500);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to enqueue");
    }
  }

  async function handleQueueById(songId: string) {
    try {
      setQueuedIds((prev) => ({ ...prev, [songId]: true }));
      const song = await api.getSong(songId);
      await api.enqueue(songToSearchResult(song), "Phone", false);
      showToast("Added to queue!");
      window.setTimeout(() => {
        setQueuedIds((prev) => {
          const copy = { ...prev };
          delete copy[songId];
          return copy;
        });
      }, 1500);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to enqueue");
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
        updated.is_favorite ? "Pinned to Favorites!" : "Removed from Favorites"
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
      showToast("Song cache cleared");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to clear cache");
    } finally {
      setBusyIds((prev) => {
        const copy = { ...prev };
        delete copy[song.id];
        return copy;
      });
    }
  }

  return (
    <div className="min-h-screen bg-[#080d18] text-slate-100">
      <div className="pointer-events-none fixed inset-x-0 top-0 h-56 bg-[radial-gradient(ellipse_at_top,_rgba(56,189,248,0.12),_transparent_70%)]" />

      {toast && (
        <div className="fixed inset-x-0 top-3 z-50 mx-auto flex max-w-md justify-center px-4">
          <div className="flex items-center gap-2 rounded-full border border-[#38bdf8]/40 bg-[#0f172a]/95 px-4 py-2 text-xs font-semibold text-[#38bdf8] shadow-xl backdrop-blur-xl">
            <Check className="h-3.5 w-3.5" />
            <span>{toast}</span>
          </div>
        </div>
      )}

      <main className="relative mx-auto max-w-lg px-3.5 pb-24 pt-4">
        <header className="mb-3">
          <h1 className="text-lg font-bold tracking-tight text-white">
            Song Library
          </h1>
          <p className="text-xs text-slate-400">
            Cached tracks, pinned favorites, play history & scores
          </p>
        </header>

        {/* Search + Filter Pills */}
        <section className="mb-4 space-y-2.5 rounded-2xl border border-white/10 bg-[#0f172a]/75 p-3 backdrop-blur-xl">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Filter library by title or artist..."
              className="w-full rounded-xl border border-white/10 bg-[#080d18]/90 py-2 pl-9 pr-8 text-sm text-white placeholder-slate-500 outline-none focus:border-[#38bdf8]/60"
            />
            {searchText && (
              <button
                type="button"
                onClick={() => setSearchText("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-slate-400 hover:text-white"
                aria-label="Clear filter"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-4 gap-1.5 rounded-xl bg-[#080d18]/80 p-1">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={`rounded-lg px-1.5 py-1.5 text-[11px] font-semibold transition ${
                  filter === f.id
                    ? "bg-[#38bdf8] text-slate-950 shadow"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </section>

        {error && (
          <div className="mb-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
            {error}
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-14 text-xs text-slate-400">
            <Loader2 className="h-5 w-5 animate-spin text-[#38bdf8]" />
            <span>Loading library...</span>
          </div>
        ) : filter === "all" || filter === "favorites" ? (
          songs.length === 0 ? (
            <div className="rounded-2xl border border-white/10 bg-[#0f172a]/50 py-12 text-center">
              <Music2 className="mx-auto mb-2 h-8 w-8 text-slate-500" />
              <p className="text-sm font-medium text-slate-300">
                {filter === "favorites"
                  ? "No pinned favorites yet"
                  : "No songs in library yet"}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Search and queue songs from Remote to build your library.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {songs.map((song) => {
                const hasCache =
                  song.size_bytes > 0 || Boolean(song.video_path);
                return (
                  <article
                    key={song.id}
                    className="rounded-2xl border border-white/10 bg-[#0f172a]/80 p-3 backdrop-blur-md"
                  >
                    <div className="flex items-start gap-3">
                      <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-slate-900">
                        {song.thumbnail_url ? (
                          <img
                            src={song.thumbnail_url}
                            alt={song.title}
                            className="h-full w-full object-cover"
                            loading="lazy"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center">
                            <Music2 className="h-5 w-5 text-slate-500" />
                          </div>
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h2 className="truncate text-sm font-bold text-white">
                              {song.title}
                            </h2>
                            <p className="truncate text-xs text-slate-400">
                              {song.artist || "Unknown artist"} · {song.source}
                            </p>
                          </div>

                          <button
                            type="button"
                            onClick={() => void handleToggleFavorite(song)}
                            disabled={Boolean(busyIds[song.id])}
                            aria-label={`Toggle favorite for ${song.title}`}
                            className={`rounded-xl border p-1.5 transition ${
                              song.is_favorite
                                ? "border-rose-400/40 bg-rose-500/15 text-rose-400"
                                : "border-white/10 bg-white/5 text-slate-400 hover:text-white"
                            }`}
                          >
                            <Heart
                              className={`h-4 w-4 ${
                                song.is_favorite ? "fill-current" : ""
                              }`}
                            />
                          </button>
                        </div>

                        {/* Metadata Badges */}
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          <StagePill song={song} />
                          <span className="inline-flex items-center gap-1 rounded-full bg-white/5 px-2 py-0.5 font-mono text-[10px] text-slate-300">
                            <HardDrive className="h-2.5 w-2.5 text-slate-400" />
                            {formatMb(song.size_bytes)}
                          </span>
                          {song.high_score != null && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-[#facc15]/30 bg-[#facc15]/10 px-2 py-0.5 font-mono text-[10px] font-bold text-[#facc15]">
                              <Trophy className="h-2.5 w-2.5" />
                              {song.high_score.toFixed(1)}
                            </span>
                          )}
                          {song.lyric_offset_ms !== 0 && (
                            <span className="rounded-full border border-sky-400/25 bg-sky-400/10 px-2 py-0.5 font-mono text-[10px] text-sky-300">
                              Offset{" "}
                              {song.lyric_offset_ms > 0
                                ? `+${song.lyric_offset_ms}`
                                : song.lyric_offset_ms}
                              ms
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="mt-3 flex items-center justify-end gap-2 border-t border-white/5 pt-2.5">
                      {hasCache && (
                        <button
                          type="button"
                          onClick={() => void handleClearCache(song)}
                          disabled={Boolean(busyIds[song.id])}
                          className="inline-flex items-center gap-1 rounded-xl border border-rose-500/25 bg-rose-500/10 px-3 py-1.5 text-[11px] font-semibold text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Clear Cache</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleQueueSong(song)}
                        className="inline-flex items-center gap-1 rounded-xl bg-[#38bdf8] px-3.5 py-1.5 text-[11px] font-bold text-slate-950 transition hover:brightness-110 active:scale-95"
                      >
                        {queuedIds[song.id] ? (
                          <>
                            <Check className="h-3.5 w-3.5" />
                            <span>Queued</span>
                          </>
                        ) : (
                          <>
                            <Plus className="h-3.5 w-3.5" />
                            <span>Queue</span>
                          </>
                        )}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )
        ) : filter === "history" ? (
          filteredHistory.length === 0 ? (
            <div className="rounded-2xl border border-white/10 bg-[#0f172a]/50 py-12 text-center">
              <History className="mx-auto mb-2 h-8 w-8 text-slate-500" />
              <p className="text-sm font-medium text-slate-300">
                No play history yet
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {filteredHistory.map((entry, idx) => (
                <div
                  key={`${entry.song_id}-${entry.id ?? idx}`}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#0f172a]/80 p-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-white">
                      {entry.title || entry.song_id}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                      <span>{entry.artist || "Unknown artist"}</span>
                      <span className="inline-flex items-center gap-1 text-slate-500">
                        <Clock className="h-3 w-3" />
                        {formatDate(entry.played_at)}
                      </span>
                      {entry.score != null && (
                        <span className="rounded-full bg-[#facc15]/15 px-2 py-0.5 font-mono text-[10px] font-bold text-[#facc15]">
                          {Number(entry.score).toFixed(1)} pts
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleQueueById(entry.song_id)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-[#38bdf8] px-3 py-1.5 text-[11px] font-bold text-slate-950"
                  >
                    {queuedIds[entry.song_id] ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Plus className="h-3.5 w-3.5" />
                    )}
                    <span>Queue</span>
                  </button>
                </div>
              ))}
            </div>
          )
        ) : filteredScores.length === 0 ? (
          <div className="rounded-2xl border border-white/10 bg-[#0f172a]/50 py-12 text-center">
            <Trophy className="mx-auto mb-2 h-8 w-8 text-slate-500" />
            <p className="text-sm font-medium text-slate-300">
              No high scores recorded yet
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {filteredScores.map((entry, idx) => (
              <div
                key={`${entry.song_id}-${entry.id ?? idx}`}
                className="flex items-center gap-3 rounded-2xl border border-white/10 bg-[#0f172a]/80 p-3"
              >
                <div
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl font-mono text-sm font-bold ${
                    idx === 0
                      ? "bg-[#facc15]/20 text-[#facc15] ring-1 ring-[#facc15]/40"
                      : idx === 1
                      ? "bg-slate-300/15 text-slate-200"
                      : idx === 2
                      ? "bg-amber-600/20 text-amber-300"
                      : "bg-white/5 text-slate-400"
                  }`}
                >
                  #{idx + 1}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-white">
                    {entry.title || entry.song_id}
                  </p>
                  <p className="truncate text-xs text-slate-400">
                    {entry.artist || "Unknown artist"}
                    {entry.achieved_at
                      ? ` · ${formatDate(entry.achieved_at)}`
                      : ""}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="rounded-xl border border-[#facc15]/30 bg-[#facc15]/10 px-2.5 py-1 font-mono text-xs font-bold text-[#facc15]">
                    {entry.score.toFixed(1)}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleQueueById(entry.song_id)}
                    className="rounded-xl bg-[#38bdf8] p-2 text-slate-950"
                    aria-label={`Queue ${entry.title ?? entry.song_id}`}
                  >
                    {queuedIds[entry.song_id] ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Plus className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      <BottomNav />
    </div>
  );
}
export default Library;
