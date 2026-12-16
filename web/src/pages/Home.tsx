import {
  ArrowRight,
  Library as LibraryIcon,
  Mic2,
  Music2,
  Settings as SettingsIcon,
  Smartphone,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { QrBadge } from "../components/QrBadge";
import { useRoom } from "../hooks/useRoom";
import { api } from "../lib/api";
import type { SystemInfo } from "../types";

function StatusDot({ ok, label, title }: { ok: boolean; label: string; title?: string }) {
  return (
    <span
      title={title}
      className="inline-flex items-center gap-2 rounded-pill border border-line bg-paper-2 px-3 py-1.5 text-xs font-medium text-ink-2"
    >
      <span
        aria-hidden="true"
        className={`h-1.5 w-1.5 shrink-0 rounded-full ${ok ? "bg-sage" : "bg-warn"}`}
      />
      {label}
    </span>
  );
}

const topBarLink =
  "inline-flex items-center gap-1.5 rounded-pill px-2.5 py-2 text-sm font-medium text-ink-2 transition-colors duration-200 hover:bg-paper-2 hover:text-ink sm:px-3";

const cardLink =
  "group flex items-center gap-4 rounded-card border border-line bg-paper-2 p-4 shadow-soft transition duration-200 ease-brand hover:border-line-strong hover:bg-paper-3 sm:p-5";

const steps = ["Search a song", "Video + synced lyrics", "Sing on the TV"];

export function Home() {
  const { room, connected } = useRoom("remote");
  const [systemInfo, setSystemInfo] = useState<SystemInfo | null>(null);

  useEffect(() => {
    let active = true;
    void api
      .getSystemInfo()
      .then((info) => {
        if (active) setSystemInfo(info);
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

  return (
    <div className="min-h-screen bg-paper text-ink">
      <header className="sticky top-0 z-30 border-b border-line bg-paper">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-2 px-5 sm:gap-4 sm:px-8">
          <Link to="/" className="flex items-center gap-2.5 rounded-control">
            <span className="flex h-8 w-8 items-center justify-center rounded-control bg-accent text-white">
              <Mic2 className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="text-[17px] font-semibold tracking-[-0.02em] text-ink">
              LiveKaraoke
            </span>
          </Link>
          <nav aria-label="Primary" className="flex items-center gap-1">
            <Link to="/library" className={topBarLink}>
              <LibraryIcon className="hidden h-4 w-4 sm:block" aria-hidden="true" />
              Library
            </Link>
            <Link to="/settings" className={topBarLink}>
              <SettingsIcon className="hidden h-4 w-4 sm:block" aria-hidden="true" />
              Settings
            </Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-5 pb-16 pt-10 sm:px-8 sm:pt-16">
        <section
          className="grid gap-10 lg:grid-cols-12 lg:items-center lg:gap-12"
          aria-labelledby="home-h"
        >
          <div className="lg:col-span-7">
            <div className="flex flex-wrap items-center gap-2">
              <StatusDot ok={connected} label={connected ? "Room connected" : "Connecting"} />
              <StatusDot
                ok={!!systemInfo?.ffmpeg_available}
                label="ffmpeg"
                title={systemInfo?.ffmpeg_path ?? undefined}
              />
              <StatusDot
                ok={!!systemInfo?.yt_dlp_available}
                label="yt-dlp"
                title={systemInfo?.yt_dlp_path ?? undefined}
              />
            </div>

            <h1
              id="home-h"
              className="mt-6 max-w-2xl text-[28px] font-bold leading-[1.15] tracking-[-0.02em] text-ink sm:text-[34px]"
            >
              Search a song. Sing it on the TV.
            </h1>

            <p className="mt-4 max-w-xl text-sm leading-6 text-ink-2">
              Type a title and the music video, synced lyrics with furigana and a vocal-free mix
              are ready in about five seconds. Pick songs from your phone, then sing on the TV.
            </p>

            <ol className="mt-5 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sm font-medium text-ink-2">
              {steps.map((step, index) => (
                <li key={step} className="flex items-center gap-2">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent-wash text-[11px] font-semibold text-ink">
                    {index + 1}
                  </span>
                  {step}
                  {index < steps.length - 1 ? (
                    <ArrowRight className="h-3.5 w-3.5 text-ink-3" aria-hidden="true" />
                  ) : null}
                </li>
              ))}
            </ol>

            <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
              <Link
                to="/tv"
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-control bg-accent px-5 text-sm font-semibold text-white shadow-soft transition duration-200 ease-brand hover:bg-accent-strong active:scale-[0.98] sm:w-auto"
              >
                Open the TV player
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link
                to="/remote"
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-control border border-line-strong bg-paper px-5 text-sm font-semibold text-ink transition duration-200 ease-brand hover:bg-paper-2 active:scale-[0.98] sm:w-auto"
              >
                <Smartphone className="h-4 w-4" aria-hidden="true" />
                Open the phone remote
              </Link>
            </div>

            {nowPlaying ? (
              <div className="mt-8 max-w-lg rounded-card border border-line bg-paper-2 p-4 shadow-soft sm:p-5">
                <div className="flex items-center gap-2 text-xs font-semibold text-ink-3">
                  <Music2 className="h-4 w-4" aria-hidden="true" />
                  Now playing{queueCount > 0 ? `, ${queueCount} in the queue` : ""}
                </div>
                <div className="mt-1.5 truncate text-[17px] font-semibold text-ink">
                  {nowPlaying.title}
                </div>
                <div className="truncate text-sm text-ink-3">
                  {nowPlaying.artist || nowPlaying.source}
                </div>
              </div>
            ) : null}
          </div>

          <div className="lg:col-span-5">
            <QrBadge
              mode="large"
              systemInfo={systemInfo}
              connectedClients={room?.connected_clients ?? 0}
            />
          </div>
        </section>

        <section aria-labelledby="studio-links-h" className="mt-16 sm:mt-20">
          <h2
            id="studio-links-h"
            className="text-[17px] font-semibold tracking-[-0.01em] text-ink"
          >
            Your studio
          </h2>
          <nav aria-label="Studio" className="mt-4 grid gap-4 sm:grid-cols-2">
            <Link to="/library" className={cardLink}>
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-control border border-line bg-paper text-ink transition-colors duration-200 group-hover:border-line-strong">
                <LibraryIcon className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold text-ink">Song library</span>
                <span className="mt-0.5 block text-sm text-ink-3">
                  Favorites, cached videos, history and scores
                </span>
              </span>
              <ArrowRight
                className="h-4 w-4 shrink-0 text-ink-3 transition duration-200 group-hover:scale-110 group-hover:text-ink"
                aria-hidden="true"
              />
            </Link>
            <Link to="/settings" className={cardLink}>
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-control border border-line bg-paper text-ink transition-colors duration-200 group-hover:border-line-strong">
                <SettingsIcon className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold text-ink">Settings</span>
                <span className="mt-0.5 block text-sm text-ink-3">
                  Cache size, AI keys, proxy, fonts and microphone
                </span>
              </span>
              <ArrowRight
                className="h-4 w-4 shrink-0 text-ink-3 transition duration-200 group-hover:scale-110 group-hover:text-ink"
                aria-hidden="true"
              />
            </Link>
          </nav>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-5 py-6 text-xs text-ink-3 sm:px-8">
          <span>
            On the TV page, press{" "}
            <kbd className="rounded-chip border border-line bg-paper-2 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-ink-2">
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
    </div>
  );
}

export default Home;
