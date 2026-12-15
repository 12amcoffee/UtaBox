import {
  ArrowRight,
  CheckCircle2,
  Library as LibraryIcon,
  Mic2,
  MonitorPlay,
  Music2,
  Radio,
  Settings as SettingsIcon,
  Smartphone,
  Tv,
  XCircle,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { QrBadge } from "../components/QrBadge";
import { useRoom } from "../hooks/useRoom";
import { api } from "../lib/api";
import type { SystemInfo } from "../types";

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
    <div className="relative min-h-screen overflow-x-hidden bg-[#070b14] text-slate-100">
      {/* Ambient Stage Backdrop */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -left-32 -top-32 h-[28rem] w-[28rem] rounded-full bg-sky-500/12 blur-[130px]" />
        <div className="absolute -bottom-32 -right-32 h-[28rem] w-[28rem] rounded-full bg-yellow-400/10 blur-[130px]" />
      </div>

      <div className="relative z-10 mx-auto max-w-6xl px-5 py-8 sm:px-8 sm:py-12">
        {/* Top Bar */}
        <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3.5">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-yellow-400 to-sky-400 text-slate-950 shadow-[0_0_28px_rgba(56,189,248,0.28)]">
              <Mic2 className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-xl font-black tracking-tight text-white sm:text-2xl">
                LiveKaraoke <span className="text-sky-400">Home Studio</span>
              </h1>
              <p className="text-xs text-slate-400 sm:text-sm">
                Option 3 Hybrid Stage · Real-time Key/Tempo DSP &amp; Furigana Lyrics
              </p>
            </div>
          </div>

          {/* Live Connection & Dependency Badges */}
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
                connected
                  ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-300"
                  : "border-amber-400/30 bg-amber-500/10 text-amber-300"
              }`}
            >
              <Radio className="h-3.5 w-3.5" />
              {connected ? "Room Live" : "Connecting…"}
            </span>

            <span
              title={systemInfo?.ffmpeg_path ?? "ffmpeg status"}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${
                systemInfo?.ffmpeg_available
                  ? "border-white/10 bg-slate-900/80 text-slate-200"
                  : "border-rose-500/30 bg-rose-500/10 text-rose-300"
              }`}
            >
              {systemInfo?.ffmpeg_available ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <XCircle className="h-3.5 w-3.5 text-rose-400" />
              )}
              ffmpeg
            </span>

            <span
              title={systemInfo?.yt_dlp_path ?? "yt-dlp status"}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${
                systemInfo?.yt_dlp_available
                  ? "border-white/10 bg-slate-900/80 text-slate-200"
                  : "border-rose-500/30 bg-rose-500/10 text-rose-300"
              }`}
            >
              {systemInfo?.yt_dlp_available ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <XCircle className="h-3.5 w-3.5 text-rose-400" />
              )}
              yt-dlp
            </span>
          </div>
        </header>

        {/* Live Session Banner (if a song is currently loaded) */}
        {nowPlaying ? (
          <div className="mt-6 flex flex-col justify-between gap-4 rounded-2xl border border-sky-400/25 bg-slate-900/70 p-4 backdrop-blur-xl sm:flex-row sm:items-center">
            <div className="flex min-w-0 items-center gap-3.5">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-300">
                <Music2 className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-bold uppercase tracking-wider text-yellow-300">
                  Now Playing {queueCount > 0 ? `· ${queueCount} in queue` : ""}
                </div>
                <div className="truncate text-sm font-bold text-white">{nowPlaying.title}</div>
                <div className="truncate text-xs text-slate-400">
                  {nowPlaying.artist || nowPlaying.source}
                </div>
              </div>
            </div>

            <Link
              to="/tv"
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-yellow-400 to-sky-400 px-4 py-2 text-xs font-extrabold text-slate-950 transition hover:brightness-110"
            >
              Open TV Stage
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        ) : null}

        {/* Main Hero Grid: Primary Launch Cards + Scannable QR */}
        <div className="mt-8 grid gap-6 lg:grid-cols-12">
          <div className="grid gap-5 sm:grid-cols-2 lg:col-span-8">
            {/* TV Player Card */}
            <Link
              to="/tv"
              className="group relative flex flex-col justify-between overflow-hidden rounded-3xl border border-white/15 bg-gradient-to-br from-slate-900/90 via-slate-900/75 to-sky-950/50 p-6 shadow-xl backdrop-blur-xl transition hover:-translate-y-0.5 hover:border-sky-400/50"
            >
              <div>
                <div className="flex items-center justify-between">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/30">
                    <Tv className="h-6 w-6" />
                  </div>
                  <span className="rounded-full bg-sky-400/15 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-sky-300">
                    Mac / HDMI TV
                  </span>
                </div>

                <h2 className="mt-5 text-2xl font-black text-white">TV Player Stage</h2>
                <p className="mt-2 text-sm leading-relaxed text-slate-400">
                  Fullscreen 16:9 karaoke MV player with gold-to-cyan sweep furigana lyrics,
                  real-time Key/Tempo DSP, and Solo Search drawer.
                </p>
              </div>

              <div className="mt-6 inline-flex items-center gap-2 text-sm font-bold text-sky-300 transition group-hover:translate-x-1">
                Launch TV Player
                <ArrowRight className="h-4 w-4" />
              </div>
            </Link>

            {/* Phone Remote Card */}
            <Link
              to="/remote"
              className="group relative flex flex-col justify-between overflow-hidden rounded-3xl border border-white/15 bg-gradient-to-br from-slate-900/90 via-slate-900/75 to-amber-950/35 p-6 shadow-xl backdrop-blur-xl transition hover:-translate-y-0.5 hover:border-yellow-400/50"
            >
              <div>
                <div className="flex items-center justify-between">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-yellow-400/20 text-yellow-300 ring-1 ring-yellow-400/30">
                    <Smartphone className="h-6 w-6" />
                  </div>
                  <span className="rounded-full bg-yellow-400/15 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-yellow-300">
                    Denmoku Remote
                  </span>
                </div>

                <h2 className="mt-5 text-2xl font-black text-white">Phone Remote</h2>
                <p className="mt-2 text-sm leading-relaxed text-slate-400">
                  Search Songs, YouTube &amp; Nicokara off-vocal tracks, manage the Up Next queue,
                  and control Key, Tempo &amp; Guide Vocal live.
                </p>
              </div>

              <div className="mt-6 inline-flex items-center gap-2 text-sm font-bold text-yellow-300 transition group-hover:translate-x-1">
                Open Remote UI
                <ArrowRight className="h-4 w-4" />
              </div>
            </Link>

            {/* Quick Links: Library & Settings */}
            <Link
              to="/library"
              className="group flex items-center justify-between rounded-2xl border border-white/10 bg-slate-900/65 p-5 backdrop-blur-md transition hover:border-white/25 hover:bg-slate-900/90"
            >
              <div className="flex items-center gap-3.5">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 text-sky-300">
                  <LibraryIcon className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Song Library</h3>
                  <p className="text-xs text-slate-400">
                    Favorites, cached MVs, history &amp; scores
                  </p>
                </div>
              </div>
              <ArrowRight className="h-4 w-4 text-slate-400 transition group-hover:translate-x-1 group-hover:text-white" />
            </Link>

            <Link
              to="/settings"
              className="group flex items-center justify-between rounded-2xl border border-white/10 bg-slate-900/65 p-5 backdrop-blur-md transition hover:border-white/25 hover:bg-slate-900/90"
            >
              <div className="flex items-center gap-3.5">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 text-yellow-300">
                  <SettingsIcon className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Studio Settings</h3>
                  <p className="text-xs text-slate-400">
                    Smart cache quota, AI keys &amp; mic defaults
                  </p>
                </div>
              </div>
              <ArrowRight className="h-4 w-4 text-slate-400 transition group-hover:translate-x-1 group-hover:text-white" />
            </Link>
          </div>

          {/* Right Column: Large Scannable QR */}
          <div className="flex flex-col justify-center lg:col-span-4">
            <QrBadge
              mode="large"
              systemInfo={systemInfo}
              connectedClients={room?.connected_clients ?? 0}
              className="h-full justify-center"
            />
          </div>
        </div>

        {/* Footer Hint */}
        <footer className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-5 text-xs text-slate-500">
          <div className="flex items-center gap-2">
            <MonitorPlay className="h-3.5 w-3.5 text-sky-400" />
            <span>
              Tip: Open <span className="font-mono text-slate-300">/tv</span> on your Mac/TV and
              press <kbd className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-slate-300">S</kbd>{" "}
              anytime for solo search.
            </span>
          </div>
          {systemInfo ? (
            <div className="font-mono text-slate-400">
              LAN: {systemInfo.lan_ip}:{systemInfo.port}
            </div>
          ) : null}
        </footer>
      </div>
    </div>
  );
}

export default Home;
