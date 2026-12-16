import { ArrowRight, Music2, Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AppHeader } from "../components/AppHeader";
import { BottomNav } from "../components/BottomNav";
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
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <AppHeader />

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-5xl flex-1 px-5 pb-28 pt-10 sm:px-8 sm:pb-16 sm:pt-16"
      >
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
              Karaoke for any song you can search
            </h1>

            <p className="mt-4 max-w-xl text-sm leading-6 text-ink-2">
              Search a title and get the music video, synced lyrics with furigana and a
              vocal-free mix in about five seconds. Pick songs from your phone, then sing on
              the TV.
            </p>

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

      </main>

      <footer className="border-t border-line pb-28 sm:pb-0">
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

      <BottomNav queueCount={queueCount} />
    </div>
  );
}

export default Home;
