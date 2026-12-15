import {
  AlertTriangle,
  Eye,
  Home as HomeIcon,
  Loader2,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Music2,
  Pause,
  Play,
  RotateCcw,
  Search,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { type MouseEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { KaraokeAudioEngine } from "../audio/karaokeAudio";
import { KaraokeMicEngine } from "../audio/micDsp";
import { type PitchFrame, ScoreAccumulator } from "../audio/pitchDetector";
import { KaraokeLyrics } from "../components/KaraokeLyrics";
import { PitchGuideBar } from "../components/PitchGuideBar";
import { QrBadge } from "../components/QrBadge";
import { ScoreOverlay } from "../components/ScoreOverlay";
import { SoloDrawer } from "../components/SoloDrawer";
import { useRoom } from "../hooks/useRoom";
import { api } from "../lib/api";
import type {
  LyricsDocument,
  MicMode,
  PitchGuideDocument,
  PlaybackState,
  SongRecord,
  SystemInfo,
} from "../types";

const DEFAULT_PLAYBACK: PlaybackState = {
  is_playing: false,
  position_sec: 0,
  duration_sec: 0,
  key_shift: 0,
  tempo: 1.0,
  guide_vocal: 0.0,
  hide_overlay: false,
  show_roman: false,
  mic_mode: "direct",
  mic_latency_ms: 0,
  lyric_font: "noto_sans",
  updated_at: 0,
};

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function TvPlayer() {
  const {
    room,
    connected,
    lastSongReadyId,
    lastHdReadyId,
    stage2Progress,
    sendPlaybackPatch,
    refreshRoom,
  } = useRoom("tv");
  const nowPlaying = room?.now_playing ?? null;
  const queue = room?.queue ?? [];
  const playback = room?.playback ?? DEFAULT_PLAYBACK;

  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const engineRef = useRef<KaraokeAudioEngine | null>(null);
  const micEngineRef = useRef<KaraokeMicEngine | null>(null);
  const scoreAccRef = useRef<ScoreAccumulator>(new ScoreAccumulator());

  const endedQueueIdRef = useRef<string | null>(null);
  const lastSyncSentAtRef = useRef<number>(0);
  const lastSyncedPositionRef = useRef<number>(0);
  const autoDualStemQueueIdRef = useRef<string | null>(null);
  const prevRafAtRef = useRef<number>(0);

  const [systemInfo, setSystemInfo] = useState<SystemInfo | null>(null);
  const [currentSongRecord, setCurrentSongRecord] = useState<SongRecord | null>(null);
  const [lyrics, setLyrics] = useState<LyricsDocument | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [pitchGuide, setPitchGuide] = useState<PitchGuideDocument | null>(null);
  const [lyricOffsetMs, setLyricOffsetMs] = useState(0);
  const [offsetToast, setOffsetToast] = useState<string | null>(null);

  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [videoDurationSec, setVideoDurationSec] = useState(0);
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [volume, setVolume] = useState(0.95);
  const [muted, setMuted] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Phase 3 HD Dual-Stem state
  const [dualStemActive, setDualStemActive] = useState(false);
  const [hdBannerSongId, setHdBannerSongId] = useState<string | null>(null);
  const [switchingToHd, setSwitchingToHd] = useState(false);

  // Phase 3 Mic & Pitch Scoring state
  const [micActive, setMicActive] = useState(false);
  const [micPopoverOpen, setMicPopoverOpen] = useState(false);
  const [micDevices, setMicDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedMicId, setSelectedMicId] = useState<string>("");
  const [micVolume, setMicVolume] = useState(0.85);
  const [reverbMix, setReverbMix] = useState(0.25);
  const [micError, setMicError] = useState<string | null>(null);
  const [userPitch, setUserPitch] = useState<PitchFrame | null>(null);
  const [liveScore, setLiveScore] = useState(0);

  // End-of-song Score Overlay state
  const [scoreOverlay, setScoreOverlay] = useState<{
    songId: string;
    title: string;
    artist: string;
    finalScore: number;
    accuracyPct: number;
    previousHighScore: number | null;
  } | null>(null);

  const isMediaReady =
    nowPlaying !== null &&
    (nowPlaying.stage === "stage1_ready" ||
      nowPlaying.stage === "stage2_processing" ||
      nowPlaying.stage === "hd_ready");

  const videoSrc = useMemo(() => {
    if (!nowPlaying || !isMediaReady) return undefined;
    return api.getVideoUrl(nowPlaying.song_id);
  }, [nowPlaying, isMediaReady]);

  // Fetch LAN system info for QR badge
  useEffect(() => {
    let active = true;
    void api
      .getSystemInfo()
      .then((info) => {
        if (active) setSystemInfo(info);
      })
      .catch(() => {
        // Fallback handled inside QrBadge
      });
    return () => {
      active = false;
    };
  }, []);

  // Initialize KaraokeAudioEngine & KaraokeMicEngine once on mount
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (!engineRef.current) {
      engineRef.current = new KaraokeAudioEngine();
    }
    if (!micEngineRef.current) {
      micEngineRef.current = new KaraokeMicEngine();
    }

    const engine = engineRef.current;
    const micEngine = micEngineRef.current;

    void engine
      .attach(video)
      .then(() => {
        setAudioUnlocked(engine.isUnlocked);
      })
      .catch(() => {
        setAudioUnlocked(false);
      });

    return () => {
      micEngine.stop();
      engine.dispose();
      engineRef.current = null;
      micEngineRef.current = null;
    };
  }, []);

  // Sync audio DSP params whenever playback state or song vocal_type changes
  useEffect(() => {
    const engine = engineRef.current;
    const video = videoRef.current;
    if (!engine || !video) return;

    const bypassVocalReduction = nowPlaying?.vocal_type === "off_vocal";
    engine.setGuideVocal(playback.guide_vocal, bypassVocalReduction);
    engine.setKeyShift(playback.key_shift);
    engine.setTempo(video, playback.tempo);
    engine.setVolume(muted ? 0 : volume);
  }, [
    nowPlaying?.vocal_type,
    playback.guide_vocal,
    playback.key_shift,
    playback.tempo,
    volume,
    muted,
  ]);

  // Sync Mic DSP mode, volume, and reverb mix
  useEffect(() => {
    const mic = micEngineRef.current;
    if (!mic) return;
    mic.setMode(playback.mic_mode);
    mic.setMicVolume(micVolume);
    mic.setReverbMix(reverbMix);
  }, [playback.mic_mode, micVolume, reverbMix]);

  // Reset per-song playback/scoring/dual-stem state when active queue item changes
  useEffect(() => {
    const video = videoRef.current;
    const engine = engineRef.current;

    if (video && engine && engine.isDualStemActive) {
      engine.disableDualStems(video);
    }
    setDualStemActive(false);
    setHdBannerSongId(null);
    setScoreOverlay(null);
    autoDualStemQueueIdRef.current = null;
    scoreAccRef.current.reset();
    setLiveScore(0);
    setUserPitch(null);
    setPitchGuide(null);
  }, [nowPlaying?.song_id, nowPlaying?.queue_id]);

  // Load lyrics, SongRecord, and PitchGuide whenever active song changes or finishes Stage 1 / HD Stage 2
  useEffect(() => {
    if (!nowPlaying) {
      setLyrics(null);
      setCurrentSongRecord(null);
      setPitchGuide(null);
      setLyricOffsetMs(0);
      setCurrentTimeSec(0);
      setVideoDurationSec(0);
      return;
    }

    let active = true;
    setLyricsLoading(true);
    endedQueueIdRef.current = null;

    void api
      .getLyrics(nowPlaying.song_id)
      .then((doc) => {
        if (active) setLyrics(doc);
      })
      .catch(() => {
        if (active) setLyrics(null);
      })
      .finally(() => {
        if (active) setLyricsLoading(false);
      });

    void api
      .getSong(nowPlaying.song_id)
      .then((song) => {
        if (!active) return;
        setCurrentSongRecord(song);
        setLyricOffsetMs(song.lyric_offset_ms ?? 0);
      })
      .catch(() => {
        if (!active) return;
        setCurrentSongRecord(null);
        setLyricOffsetMs(0);
      });

    if (
      nowPlaying.has_pitch_guide ||
      nowPlaying.stage === "hd_ready" ||
      lastHdReadyId === nowPlaying.song_id
    ) {
      void api
        .getPitchGuide(nowPlaying.song_id)
        .then((guide) => {
          if (active) setPitchGuide(guide);
        })
        .catch(() => {
          // 404 if not yet generated
        });
    }

    return () => {
      active = false;
    };
  }, [nowPlaying?.song_id, nowPlaying?.queue_id, nowPlaying?.has_pitch_guide, nowPlaying?.stage, lastSongReadyId, lastHdReadyId]);

  const activateDualStems = useCallback(
    async (songId: string) => {
      const video = videoRef.current;
      const engine = engineRef.current;
      if (!video || !engine) return;

      setSwitchingToHd(true);
      try {
        await engine.enableDualStems(
          api.getInstrumentalUrl(songId),
          api.getVocalsUrl(songId),
          video,
        );
        setDualStemActive(engine.isDualStemActive);
        setHdBannerSongId(null);
      } catch {
        setDualStemActive(false);
      } finally {
        setSwitchingToHd(false);
      }
    },
    [],
  );

  // Auto-switch to HD Dual-Stem mode if stems are ready at song start, or offer mid-song banner
  useEffect(() => {
    const video = videoRef.current;
    const engine = engineRef.current;
    if (!nowPlaying || !isMediaReady || !video || !engine) return;
    if (nowPlaying.vocal_type === "off_vocal") return;

    const stemsReady = Boolean(
      nowPlaying.stems_ready || currentSongRecord?.stems_ready,
    );
    if (!stemsReady || engine.isDualStemActive) return;

    const finishedMidSong =
      lastHdReadyId === nowPlaying.song_id && (video.currentTime || 0) > 1.5;

    if (finishedMidSong) {
      setHdBannerSongId(nowPlaying.song_id);
      return;
    }

    if (autoDualStemQueueIdRef.current !== nowPlaying.queue_id) {
      autoDualStemQueueIdRef.current = nowPlaying.queue_id;
      void activateDualStems(nowPlaying.song_id);
    }
  }, [
    activateDualStems,
    currentSongRecord?.stems_ready,
    isMediaReady,
    lastHdReadyId,
    nowPlaying,
  ]);

  // Sync play/pause & remote seek state onto <video> (+ dual stems)
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !isMediaReady) return;

    const now = performance.now();
    const drift = Math.abs(video.currentTime - playback.position_sec);
    const isRemoteRestart = playback.position_sec < 0.25 && video.currentTime > 1.5;
    const isEchoFromSelf =
      now - lastSyncSentAtRef.current < 1600 &&
      Math.abs(playback.position_sec - lastSyncedPositionRef.current) < 1.8;

    if ((isRemoteRestart || (drift > 2.5 && !isEchoFromSelf)) && video.readyState >= 1) {
      video.currentTime = playback.position_sec;
      setCurrentTimeSec(playback.position_sec);
    }

    if (playback.is_playing) {
      if (video.paused) {
        void video.play().catch(() => {
          // Autoplay blocked until user clicks Audio Unlock
          setAudioUnlocked(false);
        });
      }
    } else if (!video.paused) {
      video.pause();
    }

    engineRef.current?.syncDualStems(video);
  }, [isMediaReady, playback.is_playing, playback.position_sec, playback.updated_at]);

  // 60fps requestAnimationFrame loop: dual-stem sync, mic YIN pitch sampling, scoring & 1s WS sync
  useEffect(() => {
    if (!isMediaReady) return;
    let rafId = 0;
    prevRafAtRef.current = performance.now();

    const tick = (now: number) => {
      const dtSec = Math.max(0, Math.min((now - prevRafAtRef.current) / 1000, 0.25));
      prevRafAtRef.current = now;

      const video = videoRef.current;
      const engine = engineRef.current;
      const mic = micEngineRef.current;

      if (video) {
        const pos = video.currentTime || 0;
        const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
        setCurrentTimeSec(pos);
        if (dur > 0) {
          setVideoDurationSec(dur);
        }

        if (engine) {
          engine.syncDualStems(video);
        }

        if (mic && mic.isActive) {
          const pitch = mic.getCurrentPitch();
          setUserPitch(pitch);
          if (!video.paused) {
            const evalTime = pos - playback.mic_latency_ms / 1000;
            scoreAccRef.current.recordFrame(
              evalTime,
              pitch?.midi ?? null,
              pitchGuide?.notes ?? [],
              playback.key_shift,
              dtSec,
            );
            setLiveScore(scoreAccRef.current.getLiveScore());
          }
        }

        if (!video.paused && now - lastSyncSentAtRef.current >= 1000) {
          lastSyncSentAtRef.current = now;
          lastSyncedPositionRef.current = pos;
          sendPlaybackPatch({
            position_sec: Math.round(pos * 100) / 100,
            duration_sec: dur > 0 ? Math.round(dur * 100) / 100 : playback.duration_sec,
          });
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [
    isMediaReady,
    pitchGuide,
    playback.duration_sec,
    playback.key_shift,
    playback.mic_latency_ms,
    sendPlaybackPatch,
  ]);

  // Fullscreen state listener
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const refreshMicDevices = useCallback(async () => {
    const mic = micEngineRef.current;
    if (!mic) return;
    try {
      const devices = await mic.listDevices();
      setMicDevices(devices);
    } catch {
      // Ignore device enumeration errors
    }
  }, []);

  const startMic = useCallback(
    async (deviceId?: string) => {
      const mic = micEngineRef.current;
      if (!mic) return;
      setMicError(null);
      try {
        await mic.start(deviceId || undefined);
        mic.setMode(playback.mic_mode);
        mic.setMicVolume(micVolume);
        mic.setReverbMix(reverbMix);
        setMicActive(mic.isActive);
        await refreshMicDevices();
      } catch (err) {
        setMicActive(false);
        setMicError(err instanceof Error ? err.message : "Could not access microphone");
        setMicPopoverOpen(true);
      }
    },
    [micVolume, playback.mic_mode, refreshMicDevices, reverbMix],
  );

  const stopMic = useCallback(() => {
    const mic = micEngineRef.current;
    if (!mic) return;
    mic.stop();
    setMicActive(false);
    setUserPitch(null);
  }, []);

  const handleToggleMic = useCallback(() => {
    if (micActive) {
      stopMic();
    } else {
      void startMic(selectedMicId);
    }
  }, [micActive, selectedMicId, startMic, stopMic]);

  const handleSelectMicDevice = useCallback(
    (deviceId: string) => {
      setSelectedMicId(deviceId);
      if (micActive) {
        void startMic(deviceId);
      }
    },
    [micActive, startMic],
  );

  const handleSetMicMode = useCallback(
    (mode: MicMode) => {
      micEngineRef.current?.setMode(mode);
      sendPlaybackPatch({ mic_mode: mode });
    },
    [sendPlaybackPatch],
  );

  const showOffsetToast = useCallback((ms: number) => {
    const label = ms > 0 ? `+${ms} ms` : `${ms} ms`;
    setOffsetToast(`Lyric Offset: ${label}`);
    window.setTimeout(() => {
      setOffsetToast((prev) => (prev === `Lyric Offset: ${label}` ? null : prev));
    }, 1800);
  }, []);

  const handleLyricOffsetChange = useCallback(
    (nextMs: number) => {
      setLyricOffsetMs(nextMs);
      showOffsetToast(nextMs);
    },
    [showOffsetToast],
  );

  const toggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await (stageRef.current ?? document.documentElement).requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen denial
    }
  }, []);

  const handleUnlockAudio = useCallback(async () => {
    const video = videoRef.current;
    const engine = engineRef.current;
    if (engine && video) {
      try {
        await engine.attach(video);
        await engine.unlock();
        setAudioUnlocked(engine.isUnlocked);
      } catch {
        setAudioUnlocked(true);
      }
      if (isMediaReady && playback.is_playing && video.paused) {
        void video.play().catch(() => {});
      }
    } else {
      setAudioUnlocked(true);
    }
  }, [isMediaReady, playback.is_playing]);

  // Hotkeys: S = Solo Drawer, Space = Play/Pause, F = Fullscreen, [ / ] = Lyric Offset +/- 50ms
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (isTyping) return;

      if (e.key === "s" || e.key === "S") {
        e.preventDefault();
        setDrawerOpen((prev) => !prev);
      } else if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        void toggleFullscreen();
      } else if (e.code === "Space" && nowPlaying && isMediaReady) {
        e.preventDefault();
        sendPlaybackPatch({ is_playing: !playback.is_playing });
      } else if ((e.key === "[" || e.key === "]") && nowPlaying) {
        e.preventDefault();
        const delta = e.key === "[" ? -50 : 50;
        const nextMs = lyricOffsetMs + delta;
        handleLyricOffsetChange(nextMs);
        void api.setLyricOffset(nowPlaying.song_id, nextMs).catch(() => {});
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    handleLyricOffsetChange,
    isMediaReady,
    lyricOffsetMs,
    nowPlaying,
    playback.is_playing,
    sendPlaybackPatch,
    toggleFullscreen,
  ]);

  const handleVideoLoadedMetadata = () => {
    const video = videoRef.current;
    if (!video) return;
    const dur = Number.isFinite(video.duration) ? video.duration : 0;
    if (dur > 0) setVideoDurationSec(dur);
    if (engineRef.current) {
      engineRef.current.setTempo(video, playback.tempo);
    }
    if (playback.position_sec > 0.5 && Math.abs(video.currentTime - playback.position_sec) > 2) {
      video.currentTime = playback.position_sec;
    }
    if (playback.is_playing) {
      void video.play().catch(() => {
        setAudioUnlocked(false);
      });
    }
    engineRef.current?.syncDualStems(video);
  };

  const handleVideoEnded = () => {
    if (!nowPlaying) return;
    if (endedQueueIdRef.current === nowPlaying.queue_id) return;
    endedQueueIdRef.current = nowPlaying.queue_id;

    const sungSeconds = scoreAccRef.current.getSungSeconds();
    if (sungSeconds >= 5) {
      const finalScore = scoreAccRef.current.getLiveScore();
      const accuracyPct = scoreAccRef.current.getAccuracyPct();
      void api.recordScore(nowPlaying.song_id, finalScore).catch(() => {});
      setScoreOverlay({
        songId: nowPlaying.song_id,
        title: nowPlaying.title,
        artist: nowPlaying.artist,
        finalScore,
        accuracyPct,
        previousHighScore: currentSongRecord?.high_score ?? null,
      });
      return;
    }

    void api.skip().catch(() => {});
  };

  const handleScoreNextSong = useCallback(() => {
    setScoreOverlay(null);
    void api.skip().catch(() => {});
  }, []);

  const handleScoreSingAgain = useCallback(() => {
    const video = videoRef.current;
    setScoreOverlay(null);
    endedQueueIdRef.current = null;
    scoreAccRef.current.reset();
    setLiveScore(0);
    if (video) {
      video.currentTime = 0;
      setCurrentTimeSec(0);
      engineRef.current?.syncDualStems(video);
      void video.play().catch(() => {});
    }
    sendPlaybackPatch({ position_sec: 0, is_playing: true });
  }, [sendPlaybackPatch]);

  const handleProgressBarSeek = (e: MouseEvent<HTMLDivElement>) => {
    const video = videoRef.current;
    const totalDur = videoDurationSec || playback.duration_sec;
    if (!video || !isMediaReady || totalDur <= 0) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const targetSec = ratio * totalDur;
    video.currentTime = targetSec;
    setCurrentTimeSec(targetSec);
    engineRef.current?.syncDualStems(video);
    lastSyncSentAtRef.current = performance.now();
    lastSyncedPositionRef.current = targetSec;
    sendPlaybackPatch({ position_sec: Math.round(targetSec * 100) / 100 });
  };

  const effectiveDuration = videoDurationSec || playback.duration_sec || 0;
  const progressPct =
    effectiveDuration > 0
      ? Math.max(0, Math.min(100, (currentTimeSec / effectiveDuration) * 100))
      : 0;

  const isHdActive = Boolean(
    dualStemActive || nowPlaying?.stage === "hd_ready" || currentSongRecord?.stage === "hd_ready",
  );
  const activeStage2Progress =
    nowPlaying && stage2Progress && stage2Progress.song_id === nowPlaying.song_id
      ? stage2Progress
      : null;

  return (
    <div
      ref={stageRef}
      className="relative h-screen w-screen overflow-hidden bg-[#0b0b0c] text-slate-100 select-none"
    >
      {/* Persistent full-bleed <video> element for single MediaElementAudioSourceNode */}
      <video
        ref={videoRef}
        src={videoSrc}
        crossOrigin="anonymous"
        playsInline
        onLoadedMetadata={handleVideoLoadedMetadata}
        onEnded={handleVideoEnded}
        className={`absolute inset-0 h-full w-full object-contain bg-black transition-opacity duration-500 ${
          isMediaReady ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      />

      {/* Idle / preparing backdrop */}
      {!isMediaReady ? (
        <div className="pointer-events-none absolute inset-0 bg-slate-950" />
      ) : null}

      {/* Top HUD */}
      <header className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-4 bg-gradient-to-b from-black/85 via-black/40 to-transparent p-4 sm:p-6">
        {/* Top-left: Now Playing metadata & DSP badges */}
        <div className="pointer-events-auto flex min-w-0 max-w-md flex-col gap-1.5">
          {nowPlaying ? (
            <div className="rounded-2xl border border-white/10 bg-slate-950/65 px-4 py-2.5 shadow-lg backdrop-blur-md">
              <div className="flex items-center gap-2">
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    connected ? "bg-emerald-400 shadow-[0_0_8px_#34d399]" : "bg-amber-400"
                  }`}
                />
                <h1 className="truncate text-sm font-bold text-white sm:text-base">
                  {nowPlaying.title}
                </h1>
              </div>

              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-300">
                <span className="truncate text-slate-400">
                  {nowPlaying.artist || nowPlaying.source}
                </span>

                {dualStemActive ? (
                  <span className="inline-flex items-center gap-1 rounded-md bg-accent px-1.5 py-0.5 text-[10px] font-bold text-emerald-300 ring-1 ring-emerald-400/35">
                    <Sparkles className="h-2.5 w-2.5" />
                    HD AI STEMS
                  </span>
                ) : isMediaReady && nowPlaying.vocal_type !== "off_vocal" ? (
                  <span className="inline-flex items-center gap-1 rounded-md bg-slate-800/90 px-1.5 py-0.5 text-[10px] font-semibold text-slate-300 ring-1 ring-white/15">
                    {(nowPlaying.stage === "stage2_processing" ||
                      (activeStage2Progress && activeStage2Progress.progress_pct < 100)) && (
                      <Loader2 className="h-2.5 w-2.5 animate-spin text-accent" />
                    )}
                    INSTANT FILTER
                  </span>
                ) : isHdActive ? (
                  <span className="inline-flex items-center gap-1 rounded-md bg-accent px-1.5 py-0.5 text-[10px] font-bold text-accent ring-1 ring-accent/35">
                    <Sparkles className="h-2.5 w-2.5" />
                    HD AI
                  </span>
                ) : null}

                {nowPlaying.vocal_type === "off_vocal" ? (
                  <span className="rounded-md bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300 ring-1 ring-emerald-400/30">
                    OFF VOCAL
                  </span>
                ) : nowPlaying.vocal_type === "on_vocal" ? (
                  <span className="rounded-md bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300 ring-1 ring-amber-400/30">
                    ON VOCAL
                  </span>
                ) : null}

                {playback.key_shift !== 0 ? (
                  <span className="rounded-md bg-accent/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-accent ring-1 ring-accent/30">
                    KEY {playback.key_shift > 0 ? `+${playback.key_shift}` : playback.key_shift}
                  </span>
                ) : null}

                {Math.abs(playback.tempo - 1.0) > 0.01 ? (
                  <span className="rounded-md bg-accent/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-accent ring-1 ring-accent/30">
                    {playback.tempo.toFixed(2)}x
                  </span>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="inline-flex items-center gap-2.5 rounded-2xl border border-white/10 bg-slate-950/70 px-4 py-2 backdrop-blur-md">
              <span
                className={`h-2 w-2 rounded-full ${
                  connected ? "bg-emerald-400 shadow-[0_0_8px_#34d399]" : "bg-amber-400"
                }`}
              />
              <span className="text-sm font-bold tracking-wide text-white">LiveKaraoke TV</span>
              <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-accent">
                Ready
              </span>
            </div>
          )}
        </div>

        {/* Top-right: QrBadge, Volume, Mic Popover, Solo Drawer, Fullscreen, Home */}
        <div className="pointer-events-auto relative flex items-center gap-2">
          <div className="hidden sm:block">
            <QrBadge
              mode="compact"
              systemInfo={systemInfo}
              connectedClients={room?.connected_clients ?? 0}
            />
          </div>

          {/* Volume */}
          <div className="hidden items-center gap-1.5 rounded-2xl border border-white/15 bg-slate-950/75 px-2.5 py-2 backdrop-blur-md md:flex">
            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              title={muted ? "Unmute" : "Mute"}
              className="rounded-lg p-1 text-slate-300 transition hover:bg-white/10 hover:text-white"
            >
              {muted || volume === 0 ? (
                <VolumeX className="h-4 w-4 text-rose-400" />
              ) : (
                <Volume2 className="h-4 w-4 text-accent" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={100}
              value={muted ? 0 : Math.round(volume * 100)}
              onChange={(e) => {
                setMuted(false);
                setVolume(Number(e.target.value) / 100);
              }}
              aria-label="Master Volume"
              className="w-16 accent-accent"
            />
          </div>

          {/* Mic DSP Popover Trigger */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setMicPopoverOpen((open) => !open);
                void refreshMicDevices();
              }}
              title="Microphone & Pitch Scoring Controls"
              className={`inline-flex items-center gap-1.5 rounded-2xl border px-3 py-2.5 text-xs font-semibold shadow-lg backdrop-blur-md transition ${
                micActive
                  ? "border-emerald-400/50 bg-emerald-500/20 text-emerald-200"
                  : "border-white/15 bg-slate-950/75 text-slate-200 hover:border-accent/50 hover:text-white"
              }`}
            >
              {micActive ? (
                <Mic className="h-4 w-4 text-emerald-300" />
              ) : (
                <MicOff className="h-4 w-4 text-slate-400" />
              )}
              <span className="hidden sm:inline">{micActive ? "Mic On" : "Mic"}</span>
              {micActive ? (
                <span className="hidden rounded bg-white/10 px-1.5 py-0.5 text-[9px] text-slate-200 lg:inline">
                  {playback.mic_mode}
                </span>
              ) : null}
            </button>

            {micPopoverOpen ? (
              <div className="absolute right-0 top-12 z-40 w-72 rounded-2xl border border-white/15 bg-slate-950/95 p-4 text-slate-100 shadow-2xl backdrop-blur-xl">
                <div className="mb-3 flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-accent">
                    <Mic className="h-3.5 w-3.5" />
                    Microphone DSP
                  </span>
                  <button
                    type="button"
                    onClick={() => setMicPopoverOpen(false)}
                    className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {/* On / Off Toggle */}
                <button
                  type="button"
                  onClick={handleToggleMic}
                  className={`flex w-full items-center justify-center gap-2 rounded-xl py-2 text-xs font-bold transition ${
                    micActive
                      ? "bg-rose-500/20 text-rose-200 ring-1 ring-rose-400/40 hover:bg-rose-500/30"
                      : "bg-accent text-slate-950 hover:brightness-110"
                  }`}
                >
                  {micActive ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                  {micActive ? "Turn Mic Off" : "Enable Microphone"}
                </button>

                {micError ? (
                  <div className="mt-2 rounded-lg border border-rose-500/30 bg-rose-500/15 px-2.5 py-1.5 text-[11px] text-rose-200">
                    {micError}
                  </div>
                ) : null}

                {/* Input Device Selector */}
                <div className="mt-3">
                  <label className="mb-1 block text-[11px] font-semibold text-slate-400">
                    Input Device
                  </label>
                  <select
                    value={selectedMicId}
                    onChange={(e) => handleSelectMicDevice(e.target.value)}
                    className="w-full rounded-xl border border-white/15 bg-slate-900 px-2.5 py-1.5 text-xs text-white focus:border-accent focus:outline-none"
                  >
                    <option value="">Default System Microphone</option>
                    {micDevices.map((d, idx) => (
                      <option key={d.deviceId || idx} value={d.deviceId}>
                        {d.label || `Microphone ${idx + 1}`}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Direct / Mixer Mode Toggle */}
                <div className="mt-3">
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-slate-400">Monitoring Mode</span>
                    <span className="text-[10px] text-slate-500">
                      {playback.mic_mode === "mixer" ? "Zero TV Passthrough" : "Live Speaker DSP"}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-900 p-1">
                    {(["direct", "mixer"] as MicMode[]).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => handleSetMicMode(mode)}
                        className={`rounded-lg py-1.5 text-xs font-bold capitalize transition ${
                          playback.mic_mode === mode
                            ? "bg-accent text-slate-950"
                            : "text-slate-400 hover:text-white"
                        }`}
                      >
                        {mode}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Mic Volume Slider */}
                <div className="mt-3">
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-slate-400">Mic Volume</span>
                    <span className="font-mono text-accent">
                      {playback.mic_mode === "mixer" ? "Muted (Mixer)" : `${Math.round(micVolume * 100)}%`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    disabled={playback.mic_mode === "mixer"}
                    value={Math.round(micVolume * 100)}
                    onChange={(e) => setMicVolume(Number(e.target.value) / 100)}
                    className="w-full accent-accent disabled:opacity-40"
                  />
                </div>

                {/* Echo / Reverb Slider */}
                <div className="mt-2.5">
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-slate-400">Echo / Reverb</span>
                    <span className="font-mono text-accent">{Math.round(reverbMix * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    disabled={playback.mic_mode === "mixer"}
                    value={Math.round(reverbMix * 100)}
                    onChange={(e) => setReverbMix(Number(e.target.value) / 100)}
                    className="w-full accent-accent disabled:opacity-40"
                  />
                </div>
              </div>
            ) : null}
          </div>

          <button
            type="button"
            onClick={() => setDrawerOpen((prev) => !prev)}
            title="Solo Search & Controls (Hotkey: S)"
            className="inline-flex items-center gap-1.5 rounded-2xl border border-white/15 bg-slate-950/75 px-3.5 py-2.5 text-xs font-semibold text-white shadow-lg backdrop-blur-md transition hover:border-accent/50 hover:bg-slate-900"
          >
            <SlidersHorizontal className="h-4 w-4 text-accent" />
            <span className="hidden sm:inline">Solo</span>
          </button>

          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            title="Toggle Fullscreen (Hotkey: F)"
            className="rounded-2xl border border-white/15 bg-slate-950/75 p-2.5 text-slate-200 shadow-lg backdrop-blur-md transition hover:border-white/30 hover:text-white"
          >
            {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>

          <Link
            to="/"
            title="Back to Launcher"
            className="rounded-2xl border border-white/15 bg-slate-950/75 p-2.5 text-slate-200 shadow-lg backdrop-blur-md transition hover:border-white/30 hover:text-white"
          >
            <HomeIcon className="h-4 w-4" />
          </Link>
        </div>
      </header>

      {/* Upper Stage: 60fps Scrolling Pitch-Guide Bar & Mid-song HD Stem Switch Banner */}
      {nowPlaying && isMediaReady ? (
        <div className="pointer-events-none absolute inset-x-0 top-20 z-20 mx-auto flex max-w-3xl flex-col items-center gap-2 px-4 sm:top-24">
          {!playback.hide_overlay ? (
            <PitchGuideBar
              pitchGuide={pitchGuide}
              currentTimeSec={currentTimeSec}
              isPlaying={playback.is_playing}
              keyShift={playback.key_shift}
              micLatencyMs={playback.mic_latency_ms}
              micActive={micActive}
              userPitch={userPitch}
              liveScore={liveScore}
              stage={nowPlaying.stage}
              stage2Progress={activeStage2Progress}
              onEnableMic={() => void startMic(selectedMicId)}
            />
          ) : null}

          {hdBannerSongId === nowPlaying.song_id && !dualStemActive ? (
            <div className="pointer-events-auto flex items-center gap-2.5 rounded-full border border-accent/40 bg-slate-950/90 px-4 py-1.5 text-xs shadow-xl backdrop-blur-md">
              <Sparkles className="h-3.5 w-3.5 text-accent" />
              <span className="font-semibold text-slate-100">
                HD AI Stems Ready — Switch Now
              </span>
              <button
                type="button"
                disabled={switchingToHd}
                onClick={() => void activateDualStems(nowPlaying.song_id)}
                className="rounded-full bg-accent px-3 py-0.5 text-[11px] font-extrabold text-slate-950 transition hover:brightness-110 disabled:opacity-50"
              >
                {switchingToHd ? "Switching..." : "Switch"}
              </button>
              <button
                type="button"
                onClick={() => setHdBannerSongId(null)}
                aria-label="Dismiss HD stem banner"
                className="rounded-full p-0.5 text-slate-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Center Stage: Idle View OR Preparing View */}
      {!nowPlaying ? (
        <main className="relative z-10 flex h-full w-full flex-col items-center justify-center px-6">
          <div className="flex max-w-3xl flex-col items-center gap-8 md:flex-row md:items-center md:gap-12">
            <div className="flex-1 text-center md:text-left">
              <div className="inline-flex items-center gap-2 rounded-full border border-accent/30 bg-accent/10 px-3 py-1 text-xs font-semibold text-accent">
                <Music2 className="h-3.5 w-3.5" />
                Stage Ready · Queue Empty
              </div>
              <h2 className="mt-4 text-3xl font-black tracking-tight text-white sm:text-5xl">
                Pick a Song to Sing
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-slate-400 sm:text-base">
                Scan the Phone Remote QR code to queue songs from your phone, or open Solo Search
                directly on this Mac.
              </p>

              <div className="mt-6 flex flex-wrap items-center justify-center gap-3 md:justify-start">
                <button
                  type="button"
                  onClick={() => setDrawerOpen(true)}
                  className="inline-flex items-center gap-2 rounded-2xl bg-accent px-5 py-3 text-sm font-extrabold text-slate-950  transition hover:brightness-110"
                >
                  <Search className="h-4 w-4" />
                  Open Solo Search
                </button>
                <Link
                  to="/library"
                  className="inline-flex items-center gap-2 rounded-2xl border border-white/15 bg-white/5 px-4 py-3 text-sm font-semibold text-slate-200 transition hover:bg-white/10"
                >
                  Browse Library
                </Link>
              </div>
            </div>

            <div className="shrink-0">
              <QrBadge
                mode="large"
                systemInfo={systemInfo}
                connectedClients={room?.connected_clients ?? 0}
              />
            </div>
          </div>
        </main>
      ) : !isMediaReady ? (
        <main className="relative z-10 flex h-full w-full flex-col items-center justify-center px-6">
          <div className="w-full max-w-md rounded-3xl border border-white/15 bg-slate-900/75 p-6 text-center shadow-2xl backdrop-blur-xl">
            <div className="relative mx-auto h-40 w-64 overflow-hidden rounded-2xl bg-slate-800 shadow-xl">
              {nowPlaying.thumbnail_url ? (
                <img
                  src={nowPlaying.thumbnail_url}
                  alt={nowPlaying.title}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-slate-500">
                  <Music2 className="h-12 w-12" />
                </div>
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
            </div>

            <h2 className="mt-5 truncate text-xl font-extrabold text-white">{nowPlaying.title}</h2>
            <p className="mt-1 truncate text-sm text-slate-400">
              {nowPlaying.artist || nowPlaying.source}
            </p>

            {nowPlaying.stage === "error" ? (
              <div className="mt-5 space-y-3">
                <div className="flex items-center justify-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/15 p-3 text-xs text-rose-200">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
                  <span>{nowPlaying.status_message || "Failed to prepare track"}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void api.skip()}
                  className="inline-flex items-center gap-2 rounded-xl bg-white/15 px-4 py-2 text-xs font-bold text-white transition hover:bg-white/25"
                >
                  <SkipForward className="h-4 w-4" />
                  Skip to Next Song
                </button>
              </div>
            ) : (
              <div className="mt-5">
                <div className="mb-2 flex items-center justify-between text-xs font-medium">
                  <span className="inline-flex items-center gap-1.5 text-accent">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    {nowPlaying.status_message || "Preparing karaoke track…"}
                  </span>
                  <span className="font-mono font-bold text-accent">
                    {nowPlaying.progress_pct}%
                  </span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full rounded-full bg-accent  transition-all duration-300"
                    style={{ width: `${Math.max(4, nowPlaying.progress_pct)}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        </main>
      ) : null}

      {/* One-click AudioContext Unlock overlay */}
      {!audioUnlocked && isMediaReady ? (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/55 backdrop-blur-sm">
          <button
            type="button"
            onClick={() => void handleUnlockAudio()}
            className="group flex flex-col items-center gap-3 rounded-3xl border border-accent/40 bg-slate-900/90 px-8 py-6 text-center  transition hover:scale-105 hover:border-accent/60"
          >
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-accent text-slate-950 shadow-lg">
              <Volume2 className="h-7 w-7" />
            </div>
            <div className="text-lg font-extrabold text-white">Click to Enable Karaoke Audio</div>
            <div className="text-xs text-slate-300">
              Activates real-time Key Shift, Guide Vocal crossfade &amp; stage audio
            </div>
          </button>
        </div>
      ) : null}

      {/* Offset adjustment toast */}
      {offsetToast ? (
        <div className="pointer-events-none fixed bottom-36 left-1/2 z-30 -translate-x-1/2 rounded-full border border-accent/40 bg-slate-950/90 px-4 py-1.5 font-mono text-xs font-bold text-accent shadow-lg backdrop-blur-md">
          {offsetToast}
        </div>
      ) : null}

      {/* Bottom HUD: KaraokeLyrics + sleek gold-cyan progress bar */}
      {nowPlaying && isMediaReady ? (
        <footer className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-col justify-end bg-gradient-to-t from-black/95 via-black/55 to-transparent pb-4 pt-16 sm:pb-5">
          {playback.hide_overlay ? (
            <div className="pointer-events-auto mb-3 flex justify-end px-5">
              <button
                type="button"
                onClick={() => sendPlaybackPatch({ hide_overlay: false })}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-slate-950/75 px-3 py-1.5 text-xs font-semibold text-slate-300 backdrop-blur-md transition hover:border-accent/40 hover:text-white"
              >
                <Eye className="h-3.5 w-3.5 text-accent" />
                {nowPlaying.vocal_type === "off_vocal"
                  ? "Lyrics Hidden (Nicokara)"
                  : "Lyrics Hidden"}
              </button>
            </div>
          ) : (
            <div className="mb-4">
              <KaraokeLyrics
                lyrics={lyrics}
                currentTimeSec={currentTimeSec}
                lyricOffsetMs={lyricOffsetMs}
                durationSec={effectiveDuration}
                showRoman={playback.show_roman}
                lyricFont={playback.lyric_font ?? "noto_sans"}
                loading={lyricsLoading}
              />
            </div>
          )}

          {/* Progress & quick transport bar */}
          <div className="pointer-events-auto mx-auto flex w-full max-w-5xl items-center gap-3 px-4 sm:px-6">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => sendPlaybackPatch({ is_playing: !playback.is_playing })}
                title={playback.is_playing ? "Pause (Space)" : "Play (Space)"}
                className="rounded-lg bg-white/10 p-1.5 text-white backdrop-blur-md transition hover:bg-white/20"
              >
                {playback.is_playing ? (
                  <Pause className="h-3.5 w-3.5" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => sendPlaybackPatch({ position_sec: 0, is_playing: true })}
                title="Restart"
                className="rounded-lg bg-white/10 p-1.5 text-slate-200 backdrop-blur-md transition hover:bg-white/20 hover:text-white"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => void api.skip()}
                title="Skip"
                className="rounded-lg bg-white/10 p-1.5 text-slate-200 backdrop-blur-md transition hover:bg-white/20 hover:text-white"
              >
                <SkipForward className="h-3.5 w-3.5" />
              </button>
            </div>

            <div
              onClick={handleProgressBarSeek}
              role="slider"
              aria-label="Playback progress"
              aria-valuemin={0}
              aria-valuemax={Math.round(effectiveDuration)}
              aria-valuenow={Math.round(currentTimeSec)}
              className="group relative h-2 flex-1 cursor-pointer overflow-hidden rounded-full bg-white/15 backdrop-blur-sm"
            >
              <div
                className="h-full rounded-full bg-accent "
                style={{ width: `${progressPct}%` }}
              />
            </div>

            <div className="shrink-0 font-mono text-xs font-semibold text-slate-200">
              {formatTime(currentTimeSec)} / {formatTime(effectiveDuration)}
            </div>

            {queue.length > 0 ? (
              <div className="hidden shrink-0 rounded-full border border-white/10 bg-slate-950/75 px-2.5 py-0.5 text-[11px] font-medium text-slate-300 md:block">
                Next: <span className="text-accent">{queue[0].title}</span>
              </div>
            ) : null}
          </div>
        </footer>
      ) : null}

      {/* End-of-Song Final Score Overlay */}
      <ScoreOverlay
        open={scoreOverlay !== null}
        songTitle={scoreOverlay?.title ?? ""}
        songArtist={scoreOverlay?.artist}
        finalScore={scoreOverlay?.finalScore ?? 0}
        accuracyPct={scoreOverlay?.accuracyPct ?? 0}
        previousHighScore={scoreOverlay?.previousHighScore ?? null}
        hasNextSong={queue.length > 0}
        nextSongTitle={queue[0]?.title}
        onNextSong={handleScoreNextSong}
        onSingAgain={handleScoreSingAgain}
      />

      {/* Solo Mac Drawer */}
      <SoloDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        nowPlaying={nowPlaying}
        queue={queue}
        playback={playback}
        lyricOffsetMs={lyricOffsetMs}
        onLyricOffsetChange={handleLyricOffsetChange}
        onSendPlaybackPatch={sendPlaybackPatch}
        onRefreshRoom={refreshRoom}
      />
    </div>
  );
}

export default TvPlayer;
