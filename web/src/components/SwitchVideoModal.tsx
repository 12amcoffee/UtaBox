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
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink/40 p-0 sm:items-center sm:p-6"
      onClick={() => {
        if (!switchingId) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="switch-video-title"
    >
      <div
        className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-t-card border border-line bg-paper shadow-soft sm:max-w-3xl sm:rounded-card"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-4 sm:px-6 sm:py-5">
          <div className="min-w-0">
            <h2
              id="switch-video-title"
              className="text-[17px] font-bold tracking-[-0.01em] text-ink"
            >
              Switch video source
            </h2>
            <p className="mt-0.5 truncate text-xs text-ink-3">
              {title}
              {artist ? ` · ${artist}` : ""}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadAlternatives()}
              disabled={loading || Boolean(switchingId)}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-line bg-paper text-ink-3 transition-colors duration-200 hover:bg-paper-2 hover:text-ink disabled:opacity-40"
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
              className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-line bg-paper text-ink-3 transition-colors duration-200 hover:bg-paper-2 hover:text-ink disabled:opacity-40"
              aria-label="Close modal"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          {error && (
            <div className="mb-3 flex items-center gap-2 rounded-control border border-accent/30 bg-accent-wash px-3 py-2.5 text-xs text-accent">
              <AlertCircle className="h-4 w-4 shrink-0 text-accent" />
              <span className="flex-1">{error}</span>
            </div>
          )}

          {loading ? (
            <div className="flex flex-col items-center justify-center gap-3 py-16 text-ink-3 sm:py-20">
              <Loader2 className="h-7 w-7 animate-spin text-accent" />
              <p className="text-sm">Searching alternative MVs and off-vocals...</p>
            </div>
          ) : results.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-16 text-center sm:py-20">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-paper-2">
                <Music2 className="h-6 w-6 text-ink-3" />
              </div>
              <p className="text-sm font-semibold text-ink-2">
                No alternative videos found
              </p>
              <p className="max-w-xs text-xs leading-5 text-ink-3">
                Try refreshing, or paste a direct link in the search bar.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 sm:gap-3">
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
                    className={`group flex w-full items-center gap-3 rounded-card border p-2.5 text-left transition duration-200 ease-out hover:-translate-y-0.5 sm:p-3 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-y-0 ${
                      isCurrent
                        ? "border-accent/40 bg-accent-wash"
                        : "border-line bg-paper hover:border-line-strong hover:bg-paper-2"
                    }`}
                  >
                    <div className="relative h-16 w-28 shrink-0 overflow-hidden rounded-control bg-paper-2">
                      {item.thumbnail_url ? (
                        <img
                          src={item.thumbnail_url}
                          alt={item.title}
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                          loading="lazy"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center bg-paper-2">
                          <Music2 className="h-5 w-5 text-ink-3" />
                        </div>
                      )}
                      <span className="absolute bottom-1 right-1 rounded-chip bg-ink/80 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-white">
                        {formatDuration(item.duration_sec)}
                      </span>
                    </div>

                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 text-sm font-semibold leading-snug text-ink">
                        {item.title}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-ink-3">
                        <span className="truncate">
                          {item.channel || item.artist || item.source}
                        </span>
                        {item.vocal_type === "off_vocal" && (
                          <span className="rounded-pill border border-sage bg-sage px-1.5 py-0.5 text-[11px] font-semibold text-ink">
                            Off vocal
                          </span>
                        )}
                        {item.vocal_type === "on_vocal" && (
                          <span className="rounded-pill border border-warn/30 bg-warn-wash px-1.5 py-0.5 text-[11px] font-semibold text-warn">
                            On vocal
                          </span>
                        )}
                        {isCurrent && (
                          <span className="inline-flex items-center gap-1 rounded-pill border border-accent/30 bg-accent-soft px-1.5 py-0.5 text-[11px] font-semibold text-ink">
                            <CheckCircle2 className="h-3 w-3" />
                            Current
                          </span>
                        )}
                      </div>
                    </div>

                    {isSwitching && (
                      <Loader2 className="h-5 w-5 shrink-0 animate-spin text-accent" />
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
