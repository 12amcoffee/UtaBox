import { ArrowRight, Check, ChevronDown, Music2, Plus, Smartphone, Tv } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { AmbientBackdrop } from "../components/AmbientBackdrop";
import { AppHeader } from "../components/AppHeader";
import { BottomNav } from "../components/BottomNav";
import { QrBadge } from "../components/QrBadge";
import { useRoom } from "../hooks/useRoom";
import { api } from "../lib/api";
import type { RegionMode, SearchResult, SongRecord, SystemInfo } from "../types";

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

export function Home() {
  const { room, connected } = useRoom("remote");
  const [systemInfo, setSystemInfo] = useState<SystemInfo | null>(null);
  const [recentSongs, setRecentSongs] = useState<SongRecord[]>([]);
  const [queuedId, setQueuedId] = useState<string | null>(null);
  const [regionMode, setRegionMode] = useState<RegionMode>("global");
  const [savingRegion, setSavingRegion] = useState(false);
  const [regionMenuOpen, setRegionMenuOpen] = useState(false);
  const regionDropdownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!regionMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (regionDropdownRef.current && !regionDropdownRef.current.contains(e.target as Node)) {
        setRegionMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setRegionMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [regionMenuOpen]);

  useEffect(() => {
    let active = true;
    void api
      .getSettings()
      .then((s) => {
        if (active && s.region_mode) {
          setRegionMode(s.region_mode);
        }
      })
      .catch(() => {
        // Ignore transient network errors
      });
    void api
      .getSystemInfo()
      .then((info) => {
        if (active) setSystemInfo(info);
      })
      .catch(() => {
        // Ignore transient network errors
      });
    void api
      .getSongs({ limit: 6 })
      .then((songs) => {
        if (active) setRecentSongs(songs.slice(0, 6));
      })
      .catch(() => {
        // Ignore transient network errors
      });
    return () => {
      active = false;
    };
  }, []);

  const nowPlaying = room?.now_playing ?? null;
  const queueCount = room?.queue.length ?? 0;
  const ambientArt =
    nowPlaying?.thumbnail_url ||
    recentSongs.find((s) => s.thumbnail_url)?.thumbnail_url ||
    "/studio-art.svg";

  const handleRegionChange = async (next: RegionMode) => {
    setRegionMenuOpen(false);
    if (savingRegion || next === regionMode) return;
    const prev = regionMode;
    setRegionMode(next);
    setSavingRegion(true);
    try {
      const patch =
        next === "china"
          ? { region_mode: "china", china_show_youtube: false, china_show_nicokara: false }
          : { region_mode: "global" };
      await api.updateSettings(patch);
    } catch {
      // Revert if save fails
      setRegionMode(prev);
    } finally {
      setSavingRegion(false);
    }
  };

  const handleQuickQueue = async (song: SongRecord) => {
    try {
      await api.enqueue(songToSearchResult(song), "Studio");
      setQueuedId(song.id);
      window.setTimeout(() => {
        setQueuedId((prev) => (prev === song.id ? null : prev));
      }, 1500);
    } catch {
      // Ignore transient queue failures on quick-pick
    }
  };

  return (
    <div className="relative z-0 flex min-h-screen flex-col bg-transparent text-ink">
      <AmbientBackdrop imageUrl={ambientArt} />
      <AppHeader />

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-5xl flex-1 px-5 pb-10 pt-8 sm:px-8 sm:pt-12"
      >
        {/* Editorial Studio Header */}
        <div className="mb-6 flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-[32px] font-bold leading-[1.1] tracking-[-0.025em] text-ink sm:text-[40px]">
            {nowPlaying ? "Now Playing" : "Studio"}
          </h1>
          <div className="flex items-center gap-3">
            <div ref={regionDropdownRef} className="relative">
              <button
                type="button"
                aria-haspopup="listbox"
                aria-expanded={regionMenuOpen}
                aria-label="Region mode"
                disabled={savingRegion}
                onClick={() => setRegionMenuOpen((prev) => !prev)}
                className="inline-flex h-9 items-center gap-2 rounded-pill border border-line bg-paper-2/80 px-3.5 text-[12px] font-semibold text-ink shadow-soft backdrop-blur-md transition duration-200 ease-brand hover:border-line-strong hover:bg-paper-2 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-line-strong disabled:opacity-60"
              >
                <span aria-hidden="true">{regionMode === "china" ? "🇨🇳" : "🌐"}</span>
                <span>{regionMode === "china" ? "China" : "Global"}</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 text-ink-3 transition-transform duration-200 ease-brand ${
                    regionMenuOpen ? "rotate-180" : ""
                  }`}
                  aria-hidden="true"
                />
              </button>

              {regionMenuOpen ? (
                <div
                  role="listbox"
                  aria-label="Select region mode"
                  className="absolute right-0 top-full z-30 mt-2 w-52 overflow-hidden rounded-card border border-line bg-paper-2/95 p-1.5 shadow-soft backdrop-blur-xl"
                >
                  {(
                    [
                      { id: "global", flag: "🌐", label: "Global", sub: "Songs, YouTube, Nicokara" },
                      { id: "china", flag: "🇨🇳", label: "China", sub: "iTunes + Bilibili" },
                    ] as const
                  ).map((opt) => {
                    const selected = regionMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        onClick={() => void handleRegionChange(opt.id)}
                        className={`flex w-full items-center justify-between gap-2.5 rounded-control px-3 py-2 text-left transition duration-150 ease-brand ${
                          selected
                            ? "bg-paper text-ink shadow-soft"
                            : "text-ink-2 hover:bg-paper/60 hover:text-ink"
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span className="text-sm leading-none" aria-hidden="true">
                            {opt.flag}
                          </span>
                          <div className="min-w-0">
                            <div className="text-[12px] font-semibold leading-tight text-ink">
                              {opt.label}
                            </div>
                            <div className="truncate text-[11px] text-ink-3">{opt.sub}</div>
                          </div>
                        </div>
                        {selected ? (
                          <Check className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>
            <span className="text-[13px] font-medium text-ink-3">
              {connected
                ? queueCount > 0
                  ? `${queueCount} in queue`
                  : "Room live"
                : "Connecting…"}
            </span>
          </div>
        </div>

        {/* Media-First Stage + QR Join */}
        <section
          className="grid gap-6 lg:grid-cols-12 lg:items-stretch"
          aria-label="Studio stage"
        >
          <div className="flex flex-col justify-between rounded-card bg-paper-2/85 p-5 shadow-soft sm:p-7 lg:col-span-7">
            {nowPlaying ? (
              <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
                <div className="h-24 w-24 shrink-0 overflow-hidden rounded-control bg-paper-3 shadow-soft sm:h-28 sm:w-28">
                  <img
                    src={nowPlaying.thumbnail_url || "/studio-art.svg"}
                    alt={nowPlaying.title}
                    className="h-full w-full object-cover"
                  />
                </div>

                <div className="min-w-0 flex-1">
                  <div className="text-[12px] font-semibold uppercase tracking-[0.04em] text-accent">
                    On TV now
                  </div>
                  <h2 className="mt-1 truncate text-[22px] font-bold leading-tight tracking-[-0.02em] text-ink">
                    {nowPlaying.title}
                  </h2>
                  <p className="mt-1 truncate text-[15px] text-ink-2">
                    {nowPlaying.artist || nowPlaying.source}
                  </p>
                  {nowPlaying.requested_by && (
                    <p className="mt-1 text-[13px] text-ink-3">
                      Queued by {nowPlaying.requested_by}
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div>
                <h2 className="text-[22px] font-bold leading-tight tracking-[-0.02em] text-ink sm:text-[26px]">
                  The stage is ready
                </h2>
                <p className="mt-2 max-w-md text-[15px] leading-6 text-ink-2">
                  Launch the TV player on your big screen, then queue songs from any phone on your
                  Wi-Fi.
                </p>
              </div>
            )}

            <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
              <Link
                to="/tv"
                className="btn-glass-primary w-full px-6 text-[14px] sm:w-auto"
              >
                <Tv className="h-4 w-4" aria-hidden="true" />
                Open TV player
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link
                to="/remote"
                className="btn-glass-secondary w-full px-6 text-[14px] sm:w-auto"
              >
                <Smartphone className="h-4 w-4" aria-hidden="true" />
                {nowPlaying ? "Open phone remote" : "Pick a song"}
              </Link>
            </div>
          </div>

          <div className="lg:col-span-5">
            <QrBadge
              mode="large"
              systemInfo={systemInfo}
              connectedClients={room?.connected_clients ?? 0}
              className="h-full justify-center"
            />
          </div>
        </section>

        {/* Jump Back In — Recent Library Artwork Shelf */}
        {recentSongs.length > 0 && (
          <section className="mt-10" aria-labelledby="recent-heading">
            <div className="mb-4 flex items-baseline justify-between gap-3">
              <h2
                id="recent-heading"
                className="text-[20px] font-bold tracking-[-0.02em] text-ink sm:text-[22px]"
              >
                Jump back in
              </h2>
              <Link
                to="/library"
                className="text-[13px] font-semibold text-accent transition-colors hover:text-accent-strong"
              >
                See all
              </Link>
            </div>

            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
              {recentSongs.map((song) => {
                const isQueued = queuedId === song.id;
                return (
                  <div key={song.id} className="group flex flex-col">
                    <div className="relative aspect-square w-full overflow-hidden rounded-control bg-paper-2 shadow-soft">
                      <img
                        src={song.thumbnail_url || "/studio-art.svg"}
                        alt={song.title}
                        loading="lazy"
                        className="h-full w-full object-cover transition-transform duration-300 ease-brand group-hover:scale-[1.03]"
                      />
                      <button
                        type="button"
                        onClick={() => void handleQuickQueue(song)}
                        aria-label={`Queue ${song.title}`}
                        className="glass-pill absolute bottom-2 right-2 flex h-9 w-9 items-center justify-center rounded-full text-ink transition duration-200 hover:scale-105 active:scale-95"
                      >
                        {isQueued ? (
                          <Check className="h-4 w-4 text-accent" aria-hidden="true" />
                        ) : (
                          <Plus className="h-4 w-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                    <div className="mt-2 truncate text-[14px] font-semibold leading-snug text-ink">
                      {song.title}
                    </div>
                    <div className="truncate text-[12px] text-ink-3">
                      {song.artist || song.source}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </main>

      <footer className="pb-28">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-5 py-6 text-xs text-ink-3 sm:px-8">
          <span>
            On the TV page, press{" "}
            <kbd className="rounded-chip bg-paper-2 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-ink-2">
              S
            </kbd>{" "}
            for solo search.
          </span>
          {systemInfo ? (
            <span className="font-mono">
              {systemInfo.lan_ip}:{systemInfo.port}
            </span>
          ) : null}
        </div>
      </footer>

      <BottomNav queueCount={queueCount} />
    </div>
  );
}

export default Home;
