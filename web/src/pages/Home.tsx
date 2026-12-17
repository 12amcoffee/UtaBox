import { ArrowRight, Check, Music2, Plus, Smartphone, Tv } from "lucide-react";
import { useEffect, useState } from "react";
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
    if (savingRegion || next === regionMode) return;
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
      setRegionMode(regionMode);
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
            <select
              aria-label="Region mode"
              value={regionMode}
              disabled={savingRegion}
              onChange={(e) => void handleRegionChange(e.target.value as RegionMode)}
              className="cursor-pointer rounded-pill border border-ink/10 bg-paper-2/90 px-3 py-1.5 text-[12px] font-semibold text-ink shadow-soft transition hover:bg-paper focus:border-accent focus:outline-none disabled:opacity-60"
            >
              <option value="global">🌐 Global</option>
              <option value="china">🇨🇳 China</option>
            </select>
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
