import { useState } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ListMusic,
  Loader2,
  Music2,
  Trash2,
} from "lucide-react";
import { api } from "../lib/api";
import type { QueueItem, RoomState } from "../types";

interface QueueDrawerProps {
  queue: QueueItem[];
  isOpen: boolean;
  onToggle: () => void;
  onQueueUpdated?: (room: RoomState) => void;
  onNotify?: (message: string, kind?: "success" | "error") => void;
  /** Offset above a persistent bottom navigation bar at all screen sizes. */
  aboveBottomNav?: boolean;
}

function StageBadge({ item }: { item: QueueItem }) {
  if (item.stage === "preparing" || item.stage === "stage2_processing") {
    return (
      <div className="mt-2">
        <div className="flex items-center justify-between gap-2 text-[11px] text-accent">
          <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
            <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
            <span className="truncate">{item.status_message || "Preparing media..."}</span>
          </span>
          <span className="shrink-0 font-mono font-semibold tabular-nums">
            {item.progress_pct}%
          </span>
        </div>
        <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-line">
          <div
            className="h-full rounded-full bg-accent transition-all duration-300"
            style={{ width: `${Math.min(100, Math.max(4, item.progress_pct))}%` }}
          />
        </div>
      </div>
    );
  }

  if (item.stage === "stage1_ready" || item.stage === "hd_ready") {
    return (
      <span className="mt-1.5 inline-flex items-center gap-1 rounded-pill border border-sage bg-sage px-2 py-0.5 text-[11px] font-semibold text-ink">
        <CheckCircle2 className="h-3 w-3" />
        {item.stage === "hd_ready" ? "HD Ready" : "Ready"}
      </span>
    );
  }

  if (item.stage === "error") {
    return (
      <span className="mt-1.5 inline-flex max-w-full items-center gap-1 rounded-pill border border-accent/30 bg-accent-wash px-2 py-0.5 text-[11px] font-semibold text-accent">
        <AlertCircle className="h-3 w-3 shrink-0" />
        <span className="truncate">{item.status_message || "Error"}</span>
      </span>
    );
  }

  return (
    <span className="mt-1.5 inline-block text-[11px] text-ink-3">
      {item.status_message || "Queued"}
    </span>
  );
}

export function QueueDrawer({
  queue,
  isOpen,
  onToggle,
  onQueueUpdated,
  onNotify,
  aboveBottomNav = true,
}: QueueDrawerProps) {
  const [busyId, setBusyId] = useState<string | null>(null);

  async function handleMove(index: number, delta: -1 | 1) {
    const targetIndex = index + delta;
    if (targetIndex < 0 || targetIndex >= queue.length || busyId) return;

    const nextIds = queue.map((item) => item.queue_id);
    const [moved] = nextIds.splice(index, 1);
    nextIds.splice(targetIndex, 0, moved);

    setBusyId(moved);
    try {
      const updated = await api.reorderQueue(nextIds);
      onQueueUpdated?.(updated);
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : "Failed to reorder queue",
        "error"
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleRemove(queueId: string) {
    if (busyId) return;
    setBusyId(queueId);
    try {
      const updated = await api.removeFromQueue(queueId);
      onQueueUpdated?.(updated);
      onNotify?.("Removed from queue", "success");
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : "Failed to remove item",
        "error"
      );
    } finally {
      setBusyId(null);
    }
  }

  const nextItem = queue[0];

  return (
    <>
      {isOpen && (
        <div
          className="fixed inset-0 z-40 bg-ink/25"
          onClick={onToggle}
          aria-hidden="true"
        />
      )}

      <section
        aria-label="Up Next Queue"
        className={`pointer-events-none fixed inset-x-0 mx-auto w-full px-3 transition-[max-width] duration-200 ${
          isOpen ? "z-50 max-w-2xl" : "z-40 max-w-md"
        } ${aboveBottomNav ? "bottom-[5.25rem]" : "bottom-20 sm:bottom-6"}`}
        style={{ marginBottom: "env(safe-area-inset-bottom, 0px)" }}
      >
        <div className="pointer-events-auto overflow-hidden rounded-card border border-line bg-paper shadow-soft">
          {/* Drawer handle / collapsed preview bar */}
          <button
            type="button"
            onClick={onToggle}
            className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors duration-200 hover:bg-paper-3"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-accent text-white">
                <ListMusic className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[15px] font-semibold tracking-[-0.01em] text-ink">
                    Up next
                  </span>
                  <span className="rounded-pill bg-accent-soft px-2 py-0.5 text-[11px] font-bold tabular-nums text-ink">
                    {queue.length}
                  </span>
                </div>
                <p className="truncate text-xs text-ink-3">
                  {nextItem
                    ? `Next: ${nextItem.title}${
                        nextItem.artist ? ` — ${nextItem.artist}` : ""
                      }`
                    : "Queue is empty — add a song above"}
                </p>
              </div>
            </div>
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-control bg-paper-2 text-ink-3">
              {isOpen ? (
                <ChevronDown className="h-4 w-4" />
              ) : (
                <ChevronUp className="h-4 w-4" />
              )}
            </div>
          </button>

          {/* Expanded Queue List */}
          {isOpen && (
            <div className="max-h-[55vh] overflow-y-auto border-t border-line px-3 py-3 sm:max-h-[60vh] sm:px-4">
              {queue.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-full bg-paper-2">
                    <Music2 className="h-5 w-5 text-ink-3" />
                  </div>
                  <p className="text-sm font-semibold text-ink-2">
                    No upcoming songs
                  </p>
                  <p className="max-w-xs text-xs leading-5 text-ink-3">
                    Search songs, YouTube, or Nicokara to build your setlist.
                  </p>
                </div>
              ) : (
                <ul className="space-y-2">
                  {queue.map((item, idx) => {
                    const isBusy = busyId === item.queue_id;
                    return (
                      <li
                        key={item.queue_id}
                        className="flex items-center gap-2.5 rounded-control border border-line bg-paper-2 p-2.5 transition-colors duration-200 hover:border-line-strong sm:gap-3 sm:p-3"
                      >
                        <span className="w-5 shrink-0 text-center font-mono text-xs font-bold tabular-nums text-accent">
                          #{idx + 1}
                        </span>

                        <div className="h-12 w-16 shrink-0 overflow-hidden rounded-control bg-line sm:h-14 sm:w-20">
                          {item.thumbnail_url ? (
                            <img
                              src={item.thumbnail_url}
                              alt={item.title}
                              className="h-full w-full object-cover"
                              loading="lazy"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center bg-line">
                              <Music2 className="h-4 w-4 text-ink-3" />
                            </div>
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <p className="truncate text-sm font-semibold text-ink">
                              {item.title}
                            </p>
                            {item.vocal_type === "off_vocal" && (
                              <span className="shrink-0 rounded-chip border border-sage bg-sage px-1.5 py-0.5 text-[11px] font-semibold text-ink">
                                Off vocal
                              </span>
                            )}
                          </div>
                          <p className="truncate text-xs text-ink-3">
                            {item.artist || "Unknown artist"} · by{" "}
                            {item.requested_by}
                          </p>
                          <StageBadge item={item} />
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void handleMove(idx, -1)}
                            disabled={idx === 0 || Boolean(busyId)}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-control border border-line bg-paper text-ink-2 transition-colors duration-200 hover:bg-paper-3 hover:text-ink disabled:opacity-30"
                            title="Move up"
                            aria-label={`Move ${item.title} up`}
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleMove(idx, 1)}
                            disabled={
                              idx === queue.length - 1 || Boolean(busyId)
                            }
                            className="inline-flex h-8 w-8 items-center justify-center rounded-control border border-line bg-paper text-ink-2 transition-colors duration-200 hover:bg-paper-3 hover:text-ink disabled:opacity-30"
                            title="Move down"
                            aria-label={`Move ${item.title} down`}
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleRemove(item.queue_id)}
                            disabled={Boolean(busyId)}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-control border border-accent/25 bg-accent-wash text-accent transition-colors duration-200 hover:bg-accent-soft hover:text-accent-strong disabled:opacity-30"
                            title="Remove from queue"
                            aria-label={`Remove ${item.title}`}
                          >
                            {isBusy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </div>
      </section>
    </>
  );
}
export default QueueDrawer;
