import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Music2,
  RefreshCw,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import type { SearchResult, SongRecord } from "../types";

interface SwitchVideoModalProps {
  isOpen: boolean;
  songId: string;
  title: string;
  artist: string;
  currentVideoUrl?: string | null;
  onClose: () => void;
  onSwitched?: (updatedSong: SongRecord) => void;
}

function formatDuration(sec: number | null): string {
  if (sec == null || !Number.isFinite(sec) || sec <= 0) return "--:--";
  const total = Math.round(sec);
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return `${mins}:${rem.toString().padStart(2, "0")}`;
}

export function SwitchVideoModal({
  isOpen,
  songId,
  title,
  artist,
  currentVideoUrl,
  onClose,
  onSwitched,
}: SwitchVideoModalProps) {
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [switchingId, setSwitchingId] = useState<string | null>(null);

  const loadAlternatives = useCallback(async () => {
    if (!title) return;
    setLoading(true);
    setError(null);
    try {
      const items = await api.searchAlternatives(title, artist, 8);
      setResults(items);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load alternative videos"
      );
    } finally {
      setLoading(false);
    }
  }, [title, artist]);

  useEffect(() => {
    if (!isOpen) return;
    setSwitchingId(null);
    void loadAlternatives();
  }, [isOpen, loadAlternatives]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !switchingId) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, switchingId, onClose]);

  if (!isOpen) return null;

  async function handleSelect(item: SearchResult) {
    if (!item.video_url || switchingId) return;
    setSwitchingId(item.id);
    setError(null);
    try {
      const updated = await api.switchVideo(
        songId,
        item.video_url,
        item.thumbnail_url
      );
      onSwitched?.(updated);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not switch video source"
      );
      setSwitchingId(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={() => {
        if (!switchingId) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="switch-video-title"
    >
      <div
        className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-white/15 bg-[#0f172a]/95 shadow-2xl backdrop-blur-xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-white/10 px-5 py-4">
          <div className="min-w-0">
            <h2
              id="switch-video-title"
              className="text-base font-bold text-white"
            >
              Switch Video Source
            </h2>
            <p className="truncate text-xs text-slate-400">
              {title}
              {artist ? ` · ${artist}` : ""}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void loadAlternatives()}
              disabled={loading || Boolean(switchingId)}
              className="rounded-xl border border-white/10 bg-white/5 p-2 text-slate-300 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
              title="Refresh alternatives"
            >
              <RefreshCw
                className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}
              />
            </button>
            <button
              type="button"
              onClick={onClose}
              disabled={Boolean(switchingId)}
              className="rounded-xl border border-white/10 bg-white/5 p-2 text-slate-300 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
              aria-label="Close modal"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4">
          {error && (
            <div className="mb-3 flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-200">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
              <span className="flex-1">{error}</span>
            </div>
          )}

          {loading ? (
            <div className="flex flex-col items-center justify-center gap-3 py-12 text-slate-400">
              <Loader2 className="h-7 w-7 animate-spin text-[#38bdf8]" />
              <p className="text-sm">Searching alternative MVs & off-vocals...</p>
            </div>
          ) : results.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-center text-slate-400">
              <Music2 className="h-8 w-8 text-slate-500" />
              <p className="text-sm font-medium text-slate-300">
                No alternative videos found
              </p>
              <p className="text-xs text-slate-500">
                Try refreshing or resolving a direct URL from the search bar.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {results.map((item) => {
                const isCurrent =
                  Boolean(currentVideoUrl) &&
                  item.video_url === currentVideoUrl;
                const isSwitching = switchingId === item.id;
                const disabled = !item.video_url || Boolean(switchingId);

                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => void handleSelect(item)}
                    className={`group flex w-full items-center gap-3 rounded-2xl border p-2.5 text-left transition-all ${
                      isCurrent
                        ? "border-[#38bdf8]/50 bg-[#38bdf8]/10"
                        : "border-white/10 bg-white/[0.03] hover:border-[#38bdf8]/40 hover:bg-white/[0.07]"
                    } disabled:cursor-not-allowed disabled:opacity-60`}
                  >
                    <div className="relative h-16 w-28 shrink-0 overflow-hidden rounded-xl bg-slate-900">
                      {item.thumbnail_url ? (
                        <img
                          src={item.thumbnail_url}
                          alt={item.title}
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                          loading="lazy"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-slate-800 to-slate-900">
                          <Music2 className="h-5 w-5 text-slate-500" />
                        </div>
                      )}
                      <span className="absolute bottom-1 right-1 rounded bg-black/80 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                        {formatDuration(item.duration_sec)}
                      </span>
                    </div>

                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 text-sm font-semibold leading-snug text-white">
                        {item.title}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                        <span className="truncate">
                          {item.channel || item.artist || item.source}
                        </span>
                        {item.vocal_type === "off_vocal" && (
                          <span className="rounded-full border border-emerald-400/30 bg-emerald-400/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                            OFF VOCAL
                          </span>
                        )}
                        {item.vocal_type === "on_vocal" && (
                          <span className="rounded-full border border-amber-400/30 bg-amber-400/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                            ON VOCAL
                          </span>
                        )}
                        {isCurrent && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#38bdf8]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#38bdf8]">
                            <CheckCircle2 className="h-3 w-3" />
                            Current
                          </span>
                        )}
                      </div>
                    </div>

                    {isSwitching && (
                      <Loader2 className="h-5 w-5 shrink-0 animate-spin text-[#38bdf8]" />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
export default SwitchVideoModal;
