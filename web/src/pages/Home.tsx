import {
  ArrowRight,
  CheckCircle2,
  Library as LibraryIcon,
  Mic2,
  Settings as SettingsIcon,
  XCircle,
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
      className="inline-flex items-center gap-1.5 rounded-full border border-white/10 px-3 py-1 text-[13px] font-medium text-slate-300"
    >
      {ok ? (
        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
      ) : (
        <XCircle className="h-3.5 w-3.5 text-rose-400" />
      )}
      {label}
    </span>
  );
}

const rowLink =
  "group flex min-h-16 items-center justify-between gap-4 border-t border-white/10 px-1 py-4 transition-colors hover:bg-white/[0.03] focus-visible:bg-white/[0.03]";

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
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-white/10">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-6 sm:px-10">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent text-slate-950">
              <Mic2 className="h-4 w-4" />
            </span>
            <span className="text-[17px] font-semibold tracking-tight text-white">
              LiveKaraoke
            </span>
          </div>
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
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-14 sm:px-10 sm:py-20">
        <section className="grid gap-12 lg:grid-cols-12 lg:items-center" aria-labelledby="home-h">
          <div className="lg:col-span-7">
            <h1
              id="home-h"
              className="max-w-xl text-4xl font-semibold leading-[1.08] tracking-tight text-white sm:text-5xl"
            >
              Home karaoke for any song you can search
            </h1>
            <p className="mt-5 max-w-lg text-[17px] leading-relaxed text-slate-300">
              Type a title and the music video, synced lyrics with furigana and a vocal-free mix
              are ready in about five seconds. Pick songs from your phone, sing on the TV.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link
                to="/tv"
                className="inline-flex h-12 items-center gap-2 rounded-xl bg-accent px-6 text-base font-semibold text-slate-950 transition hover:brightness-110 active:scale-[0.985]"
              >
                Open the TV player
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                to="/remote"
                className="inline-flex h-12 items-center rounded-xl border border-white/15 px-6 text-base font-semibold text-white transition hover:bg-white/5 active:scale-[0.985]"
              >
                Open the phone remote
              </Link>
            </div>

            {nowPlaying ? (
              <div className="mt-10 max-w-lg rounded-2xl border border-white/10 p-4">
                <div className="text-[13px] font-medium text-slate-400">
                  Now playing{queueCount > 0 ? `, ${queueCount} in the queue` : ""}
                </div>
                <div className="mt-1 truncate text-base font-semibold text-white">
                  {nowPlaying.title}
                </div>
                <div className="truncate text-sm text-slate-400">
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

        <nav aria-label="Studio" className="mt-16 max-w-2xl border-b border-white/10">
          <Link to="/library" className={rowLink}>
            <span className="flex items-center gap-4">
              <LibraryIcon className="h-5 w-5 text-slate-400" />
              <span>
                <span className="block text-base font-semibold text-white">Song library</span>
                <span className="block text-sm text-slate-400">
                  Favorites, cached videos, history and scores
                </span>
              </span>
            </span>
            <ArrowRight className="h-4 w-4 text-slate-500 transition group-hover:translate-x-[3px] group-hover:text-white" />
          </Link>
          <Link to="/settings" className={rowLink}>
            <span className="flex items-center gap-4">
              <SettingsIcon className="h-5 w-5 text-slate-400" />
              <span>
                <span className="block text-base font-semibold text-white">Settings</span>
                <span className="block text-sm text-slate-400">
                  Cache size, AI keys, proxy, fonts and microphone
                </span>
              </span>
            </span>
            <ArrowRight className="h-4 w-4 text-slate-500 transition group-hover:translate-x-[3px] group-hover:text-white" />
          </Link>
        </nav>
      </main>

      <footer className="border-t border-white/10">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-6 py-5 text-[13px] text-slate-400 sm:px-10">
          <span>
            On the TV page, press <kbd className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-slate-200">S</kbd> for solo search.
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
