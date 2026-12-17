import {
  AlertTriangle,
  Disc3,
  Eye,
  Film,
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
import { PerformanceRecorder, type MicExportMode } from "../audio/performanceRecorder";
import { type PitchFrame, ScoreAccumulator } from "../audio/pitchDetector";
import { KaraokeLyrics } from "../components/KaraokeLyrics";
import { PitchGuideBar } from "../components/PitchGuideBar";
import { QrBadge } from "../components/QrBadge";
import { type RecordedTake, ScoreOverlay } from "../components/ScoreOverlay";
import { SoloDrawer } from "../components/SoloDrawer";
import { useRoom } from "../hooks/useRoom";
import { api } from "../lib/api";
import { extractCoverAccent } from "../lib/coverColor";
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
  show_album_cover: false,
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
    lyricsUpdatedVersion,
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
  const recorderRef = useRef<PerformanceRecorder | null>(null);
  const recordingQueueIdRef = useRef<string | null>(null);
  const scoreAccRef = useRef<ScoreAccumulator | null>(null);
  const stage2ScoringTriggerSongRef = useRef<string | null>(null);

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
  const [aiScoringEnabled, setAiScoringEnabled] = useState(false);
  const [aiScoringEnabling, setAiScoringEnabling] = useState(false);
  const [micExportMode, setMicExportMode] = useState<MicExportMode>(() => {
    try {
      return window.localStorage.getItem("utabox_mic_export_mode") === "vocal" ? "vocal" : "mixed";
    } catch {
      return "mixed";
    }
  });

  // End-of-song Score Overlay state
  const [scoreOverlay, setScoreOverlay] = useState<{
    songId: string;
    title: string;
    artist: string;
    finalScore: number;
    accuracyPct: number;
    previousHighScore: number | null;
    recordedTake: RecordedTake | null;
  } | null>(null);

  // Solid lyric accent derived from the current cover art. The URL is stored
  // alongside the colour so a previous song's accent is never reused while the
  // next cover is still being sampled.
  const thumbnailUrl = nowPlaying?.thumbnail_url ?? null;
  const [coverAccent, setCoverAccent] = useState<{
    url: string;
    color: string | null;
  } | null>(null);
  const coverAccentColor =
    thumbnailUrl && coverAccent?.url === thumbnailUrl ? coverAccent.color : null;

  useEffect(() => {
    if (!thumbnailUrl) return;
    let cancelled = false;
    void extractCoverAccent(thumbnailUrl)
      .then((accent) => {
        if (!cancelled) {
          setCoverAccent({ url: thumbnailUrl, color: accent });
        }
      })
      .catch(() => {
        // Keep the fallback accent; cover extraction is best-effort only.
      });
    return () => {
      cancelled = true;
    };
  }, [thumbnailUrl]);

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

  // Load the persisted AI scoring setting and keep it fresh while the TV is visible
  useEffect(() => {
    let active = true;
    let requestId = 0;

    const load = () => {
      const id = ++requestId;
      void api
        .getSettings()
        .then((settings) => {
          if (active && id === requestId) {
            setAiScoringEnabled(Boolean(settings.ai_scoring_enabled));
          }
        })
        .catch(() => {
          // Keep the last known value; the next poll retries.
        });
    };

    load();
    const onFocus = () => load();
    window.addEventListener("focus", onFocus);
    const pollId = window.setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, 5000);

    return () => {
      active = false;
      window.clearInterval(pollId);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  // Initialize KaraokeAudioEngine once on mount. The mic/scoring engine is created lazily.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (!engineRef.current) {
      engineRef.current = new KaraokeAudioEngine();
    }

    const engine = engineRef.current;

    void engine
      .attach(video)
      .then(() => {
        setAudioUnlocked(engine.isUnlocked);
      })
      .catch(() => {
        setAudioUnlocked(false);
      });

    return () => {
      micEngineRef.current?.stop();
      recorderRef.current?.abort();
      engine.dispose();
      engineRef.current = null;
      micEngineRef.current = null;
      recorderRef.current = null;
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
    setScoreOverlay((prev) => {
      if (prev?.recordedTake?.url) {
        URL.revokeObjectURL(prev.recordedTake.url);
      }
      return null;
    });
    recorderRef.current?.abort();
    recordingQueueIdRef.current = null;
    autoDualStemQueueIdRef.current = null;
    stage2ScoringTriggerSongRef.current = null;
    scoreAccRef.current?.reset();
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
      aiScoringEnabled &&
      (nowPlaying.has_pitch_guide ||
        nowPlaying.stage === "hd_ready" ||
        lastHdReadyId === nowPlaying.song_id)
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
  }, [aiScoringEnabled, nowPlaying?.song_id, nowPlaying?.queue_id, nowPlaying?.has_pitch_guide, nowPlaying?.stage, lastSongReadyId, lastHdReadyId, lyricsUpdatedVersion]);

  // Lazily create (and discard) the scoring accumulator only while AI scoring is enabled
  useEffect(() => {
    if (!aiScoringEnabled) {
      scoreAccRef.current = null;
      stage2ScoringTriggerSongRef.current = null;
      setPitchGuide(null);
      setLiveScore(0);
      setUserPitch(null);
      setScoreOverlay(null);
      return;
    }
    if (!scoreAccRef.current) {
      scoreAccRef.current = new ScoreAccumulator();
    }
  }, [aiScoringEnabled]);

  // Enabling AI scoring for a stage1-only song queues its Stage 2 pitch guide build once
  useEffect(() => {
    if (!aiScoringEnabled || !nowPlaying) return;
    if (nowPlaying.stage !== "stage1_ready" || nowPlaying.has_pitch_guide) return;
    if (stage2ScoringTriggerSongRef.current === nowPlaying.song_id) return;
    stage2ScoringTriggerSongRef.current = nowPlaying.song_id;
    void api.triggerHdUpgrade(nowPlaying.song_id).catch(() => {
      // Keep the per-song guard so room updates do not spam the upgrade endpoint.
    });
  }, [aiScoringEnabled, nowPlaying]);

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

        if (mic && mic.isActive && aiScoringEnabled && scoreAccRef.current) {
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
    aiScoringEnabled,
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

  const ensureMicEngine = useCallback((): KaraokeMicEngine => {
    if (!micEngineRef.current) {
      micEngineRef.current = new KaraokeMicEngine();
    }
    return micEngineRef.current;
  }, []);

  const refreshMicDevices = useCallback(async () => {
    const mic = ensureMicEngine();
    try {
      const devices = await mic.listDevices();
      setMicDevices(devices);
    } catch {
      // Ignore device enumeration errors
    }
  }, [ensureMicEngine]);

  const startMic = useCallback(
    async (deviceId?: string) => {
      const mic = ensureMicEngine();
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
    [ensureMicEngine, micVolume, playback.mic_mode, refreshMicDevices, reverbMix],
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
      ensureMicEngine().setMode(mode);
      sendPlaybackPatch({ mic_mode: mode });
    },
    [ensureMicEngine, sendPlaybackPatch],
  );

  const showOffsetToast = useCallback((ms: number) => {
    const label = ms > 0 ? `+${ms} ms` : `${ms} ms`;
    setOffsetToast(`Lyric offset: ${label}`);
    window.setTimeout(() => {
      setOffsetToast((prev) => (prev === `Lyric offset: ${label}` ? null : prev));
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

  const handleSetMicExportMode = useCallback((mode: MicExportMode) => {
    setMicExportMode(mode);
    try {
      window.localStorage.setItem("utabox_mic_export_mode", mode);
    } catch {
      // Ignore storage errors
    }
    recorderRef.current?.setExportMode(mode);
  }, []);

  // Start recording automatically when singing with mic & AI scoring enabled
  useEffect(() => {
    if (!aiScoringEnabled || !micActive || !isMediaReady || !nowPlaying || !playback.is_playing || scoreOverlay) {
      return;
    }
    if (recordingQueueIdRef.current === nowPlaying.queue_id && recorderRef.current?.isRecording) {
      return;
    }
    const micStream = micEngineRef.current?.getRecordStream();
    if (!micStream) {
      return;
    }
    const trackStream = engineRef.current?.getRecordStream() ?? null;
    if (!recorderRef.current) {
      recorderRef.current = new PerformanceRecorder();
    }
    recorderRef.current.start(micStream, trackStream, micExportMode);
    recordingQueueIdRef.current = nowPlaying.queue_id;
  }, [aiScoringEnabled, micActive, isMediaReady, nowPlaying, playback.is_playing, scoreOverlay, micExportMode]);

  const handleVideoEnded = async () => {
    if (!nowPlaying) return;
    if (endedQueueIdRef.current === nowPlaying.queue_id) return;
    endedQueueIdRef.current = nowPlaying.queue_id;

    let recordedTake: RecordedTake | null = null;
    if (recorderRef.current?.isRecording) {
      const rec = await recorderRef.current.stop();
      recordingQueueIdRef.current = null;
      if (rec) {
        const safeTitle = (nowPlaying.title || "karaoke").replace(/[\\/:*?"<>|]+/g, "_").trim() || "karaoke";
        const suffix = rec.mode === "mixed" ? "mixed" : "vocal-only";
        recordedTake = {
          url: URL.createObjectURL(rec.blob),
          filename: `${safeTitle} - ${suffix}.${rec.extension}`,
          mode: rec.mode,
        };
      }
    }

    const acc = scoreAccRef.current;
    if (!aiScoringEnabled || !acc) {
      if (recordedTake) URL.revokeObjectURL(recordedTake.url);
      void api.skip().catch(() => {});
      return;
    }

    const sungSeconds = acc.getSungSeconds();
    if (sungSeconds >= 5) {
      const finalScore = acc.getLiveScore();
      const accuracyPct = acc.getAccuracyPct();
      void api.recordScore(nowPlaying.song_id, finalScore).catch(() => {});
      setScoreOverlay({
        songId: nowPlaying.song_id,
        title: nowPlaying.title,
        artist: nowPlaying.artist,
        finalScore,
        accuracyPct,
        previousHighScore: currentSongRecord?.high_score ?? null,
        recordedTake,
      });
      return;
    }

    if (recordedTake) URL.revokeObjectURL(recordedTake.url);
    void api.skip().catch(() => {});
  };

  const handleScoreNextSong = useCallback(() => {
    setScoreOverlay((prev) => {
      if (prev?.recordedTake?.url) {
        URL.revokeObjectURL(prev.recordedTake.url);
      }
      return null;
    });
    void api.skip().catch(() => {});
  }, []);

  const handleScoreSingAgain = useCallback(() => {
    const video = videoRef.current;
    setScoreOverlay((prev) => {
      if (prev?.recordedTake?.url) {
        URL.revokeObjectURL(prev.recordedTake.url);
      }
      return null;
    });
    recorderRef.current?.abort();
    recordingQueueIdRef.current = null;
    endedQueueIdRef.current = null;
    scoreAccRef.current?.reset();
    setLiveScore(0);
    if (video) {
      video.currentTime = 0;
      setCurrentTimeSec(0);
      engineRef.current?.syncDualStems(video);
      void video.play().catch(() => {});
    }
    sendPlaybackPatch({ position_sec: 0, is_playing: true });
  }, [sendPlaybackPatch]);

  const handleEnableAiScoring = useCallback(async () => {
    setAiScoringEnabling(true);
    try {
      await api.updateSettings({ ai_scoring_enabled: true });
      setAiScoringEnabled(true);
    } catch {
      // Stay off; the settings poll will pick up a phone-side change later.
    } finally {
      setAiScoringEnabling(false);
    }
  }, []);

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
      className="relative h-screen w-screen overflow-hidden bg-night text-white select-none"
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
          isMediaReady && !playback.show_album_cover
            ? "opacity-100"
            : "pointer-events-none opacity-0"
        }`}
      />

      {/* Album cover stage when MV is toggled off */}
      {isMediaReady && playback.show_album_cover && nowPlaying ? (
        <div className="pointer-events-none absolute inset-0 overflow-hidden bg-night">
          {nowPlaying.thumbnail_url ? (
            <img
              src={nowPlaying.thumbnail_url}
              alt=""
              aria-hidden="true"
              className="h-full w-full scale-110 object-cover opacity-45 blur-3xl saturate-150"
            />
          ) : null}
          <div
            className="absolute inset-0"
            style={{
              background: coverAccentColor
                ? `radial-gradient(circle at 50% 38%, ${coverAccentColor}33 0%, rgba(10, 12, 18, 0.88) 72%)`
                : "radial-gradient(circle at 50% 38%, rgba(255,255,255,0.06) 0%, rgba(10, 12, 18, 0.92) 72%)",
            }}
          />
          <div className="relative z-10 flex h-full w-full flex-col items-center justify-start px-6 pt-28 sm:pt-32">
            <div className="h-44 w-44 overflow-hidden rounded-2xl border border-white/15 bg-night-2 shadow-2xl sm:h-56 sm:w-56 lg:h-64 lg:w-64">
              {nowPlaying.thumbnail_url ? (
                <img
                  src={nowPlaying.thumbnail_url}
                  alt={nowPlaying.title}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-white/5 text-white/40">
                  <Music2 className="h-14 w-14" aria-hidden="true" />
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* Idle / preparing backdrop */}
      {!isMediaReady ? (
        <div className="pointer-events-none absolute inset-0 bg-night" />
      ) : null}

      {/* Top HUD */}
      <header className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-4 bg-gradient-to-b from-black/85 via-black/40 to-transparent p-4 sm:p-6 lg:p-8">
        {/* Top-left: Now Playing metadata & DSP badges */}
        <div className="pointer-events-auto flex min-w-0 max-w-md flex-col gap-1.5">
          {nowPlaying ? (
            <div className="glass-dark rounded-card px-4 py-2.5">
              <div className="flex items-center gap-2">
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    connected ? "bg-sage" : "bg-accent-bright-2"
                  }`}
                />
                <h1 className="truncate text-sm font-bold text-white sm:text-base">
                  {nowPlaying.title}
                </h1>
              </div>

              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-white/70">
                <span className="truncate text-white/70">
                  {nowPlaying.artist || nowPlaying.source}
                </span>

                {dualStemActive ? (
                  <span className="inline-flex items-center gap-1 rounded-chip bg-sage px-1.5 py-0.5 text-[11px] font-semibold text-ink">
                    <Sparkles className="h-2.5 w-2.5" />
                    HD AI stems
                  </span>
                ) : isMediaReady && nowPlaying.vocal_type !== "off_vocal" ? (
                  <span className="inline-flex items-center gap-1 rounded-chip border border-white/10 bg-white/10 px-1.5 py-0.5 text-[11px] font-semibold text-white/70">
                    {(nowPlaying.stage === "stage2_processing" ||
                      (activeStage2Progress && activeStage2Progress.progress_pct < 100)) && (
                      <Loader2 className="h-2.5 w-2.5 animate-spin text-accent-bright" />
                    )}
                    Quick vocal filter
                  </span>
                ) : isHdActive ? (
                  <span className="inline-flex items-center gap-1 rounded-chip bg-accent-bright px-1.5 py-0.5 text-[11px] font-semibold text-ink">
                    <Sparkles className="h-2.5 w-2.5" />
                    HD AI
                  </span>
                ) : null}

                {nowPlaying.vocal_type === "off_vocal" ? (
                  <span className="rounded-chip bg-sage px-1.5 py-0.5 text-[11px] font-semibold text-ink">
                    Off vocal
                  </span>
                ) : nowPlaying.vocal_type === "on_vocal" ? (
                  <span className="rounded-chip border border-accent-bright-2/30 bg-accent-bright-2/10 px-1.5 py-0.5 text-[11px] font-semibold text-accent-bright-2">
                    On vocal
                  </span>
                ) : null}

                {playback.key_shift !== 0 ? (
                  <span className="rounded-chip border border-accent-bright/25 bg-accent-bright/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-accent-bright">
                    Key {playback.key_shift > 0 ? `+${playback.key_shift}` : playback.key_shift}
                  </span>
                ) : null}

                {Math.abs(playback.tempo - 1.0) > 0.01 ? (
                  <span className="rounded-chip border border-accent-bright/25 bg-accent-bright/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-accent-bright">
                    {playback.tempo.toFixed(2)}x
                  </span>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="glass-dark inline-flex items-center gap-2.5 rounded-pill px-4 py-2">
              <span
                className={`h-2 w-2 rounded-full ${
                  connected ? "bg-sage" : "bg-accent-bright-2"
                }`}
              />
              <span className="truncate whitespace-nowrap text-sm font-bold tracking-wide text-white">
                UtaBox TV
              </span>
              <span className="hidden rounded-pill bg-white/10 px-2 py-0.5 text-[11px] font-semibold text-accent-bright sm:inline">
                Ready
              </span>
            </div>
          )}
        </div>

        {/* Top-right: QrBadge, Volume, Mic Popover, Solo Drawer, Fullscreen, Home */}
        <div className="pointer-events-auto relative flex shrink-0 items-center gap-2">
          <div className="hidden sm:block">
            <QrBadge
              mode="compact"
              systemInfo={systemInfo}
              connectedClients={room?.connected_clients ?? 0}
            />
          </div>

          {/* Volume */}
          <div className="glass-dark hidden items-center gap-1.5 rounded-pill px-2.5 py-2 md:flex">
            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              title={muted ? "Unmute" : "Mute"}
              aria-label={muted ? "Unmute" : "Mute"}
              className="rounded-full p-1 text-white/70 transition duration-200 hover:bg-white/10 hover:text-white"
            >
              {muted || volume === 0 ? (
                <VolumeX className="h-4 w-4 text-accent-bright" />
              ) : (
                <Volume2 className="h-4 w-4 text-accent-bright" />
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
              aria-label="Master volume"
              className="w-16 accent-accent-bright"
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
              title="Microphone and pitch scoring controls"
              aria-expanded={micPopoverOpen}
              className={`inline-flex items-center gap-1.5 rounded-pill border px-3 py-2.5 text-xs font-semibold backdrop-blur-md transition duration-200 ${
                micActive
                  ? "border-sage bg-sage text-ink"
                  : "border-white/10 bg-night/75 text-white hover:border-accent-bright/50 hover:text-white"
              }`}
            >
              {micActive ? (
                <Mic className="h-4 w-4 text-ink" />
              ) : (
                <MicOff className="h-4 w-4 text-white/70" />
              )}
              <span className="hidden sm:inline">{micActive ? "Mic on" : "Mic"}</span>
              {micActive ? (
                <span className="hidden rounded-chip bg-black/10 px-1.5 py-0.5 text-[11px] text-ink lg:inline">
                  {playback.mic_mode}
                </span>
              ) : null}
            </button>

            {micPopoverOpen ? (
              <div className="glass-dark absolute right-0 top-12 z-40 w-72 rounded-card p-4 text-white">
                <div className="mb-3 flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-accent-bright">
                    <Mic className="h-3.5 w-3.5" />
                    Microphone settings
                  </span>
                  <button
                    type="button"
                    onClick={() => setMicPopoverOpen(false)}
                    aria-label="Close microphone settings"
                    className="inline-flex h-11 w-11 items-center justify-center rounded-full text-white/70 hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {/* On / Off Toggle */}
                <button
                  type="button"
                  onClick={handleToggleMic}
                  className={`flex min-h-11 w-full items-center justify-center gap-2 rounded-control py-2 text-xs font-semibold transition duration-200 ${
                    micActive
                      ? "border border-accent-bright/30 bg-accent-bright/10 text-accent-bright hover:bg-accent-bright/20"
                      : "bg-accent-bright text-ink hover:brightness-110"
                  }`}
                >
                  {micActive ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                  {micActive ? "Turn mic off" : "Enable microphone"}
                </button>

                {micError ? (
                  <div className="mt-2 rounded-control border border-accent-bright/30 bg-accent-bright/10 px-2.5 py-1.5 text-[11px] text-accent-bright">
                    {micError}
                  </div>
                ) : null}

                {/* Input device Selector */}
                <div className="mt-3">
                  <label
                    htmlFor="tv-mic-device"
                    className="mb-1 block text-[11px] font-semibold text-white/70"
                  >
                    Input device
                  </label>
                  <select
                    id="tv-mic-device"
                    value={selectedMicId}
                    onChange={(e) => handleSelectMicDevice(e.target.value)}
                    className="w-full rounded-control border border-white/10 bg-night-3 px-2.5 py-1.5 text-xs text-white focus:border-accent-bright focus:outline-none"
                  >
                    <option value="">Default system microphone</option>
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
                    <span className="font-semibold text-white/70">Monitoring mode</span>
                    <span className="text-[11px] text-white/70">
                      {playback.mic_mode === "mixer" ? "Muted on TV" : "Plays through TV"}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 rounded-control bg-night-3 p-1">
                    {(["direct", "mixer"] as MicMode[]).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => handleSetMicMode(mode)}
                        aria-pressed={playback.mic_mode === mode}
                        className={`min-h-11 rounded-control py-1.5 text-xs font-bold capitalize transition ${
                          playback.mic_mode === mode
                            ? "bg-accent-bright/15 text-accent-bright ring-1 ring-accent-bright/30"
                            : "text-white/70 hover:text-white"
                        }`}
                      >
                        {mode}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Mic volume Slider */}
                <div className="mt-3">
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-white/70">Mic volume</span>
                    <span className="font-mono text-accent-bright">
                      {playback.mic_mode === "mixer" ? "Muted (Mixer)" : `${Math.round(micVolume * 100)}%`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    disabled={playback.mic_mode === "mixer"}
                    aria-label="Mic volume"
                    value={Math.round(micVolume * 100)}
                    onChange={(e) => setMicVolume(Number(e.target.value) / 100)}
                    className="w-full accent-accent-bright disabled:opacity-40"
                  />
                </div>

                {/* Echo / reverb Slider */}
                <div className="mt-2.5">
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-white/70">Echo / reverb</span>
                    <span className="font-mono text-accent-bright">{Math.round(reverbMix * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    disabled={playback.mic_mode === "mixer"}
                    aria-label="Echo and reverb"
                    value={Math.round(reverbMix * 100)}
                    onChange={(e) => setReverbMix(Number(e.target.value) / 100)}
                    className="w-full accent-accent-bright disabled:opacity-40"
                  />
                </div>

                {/* AI Scoring Recording Export Toggle */}
                <div className="mt-3 border-t border-white/10 pt-3">
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-white/70">Recording export</span>
                    <span className="text-[11px] text-white/70">
                      {micExportMode === "mixed" ? "Host mix" : "Mic only"}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 rounded-control bg-night-3 p-1">
                    {(
                      [
                        { id: "vocal", label: "Track only" },
                        { id: "mixed", label: "Mixed (host)" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handleSetMicExportMode(opt.id)}
                        aria-pressed={micExportMode === opt.id}
                        className={`min-h-9 rounded-control py-1.5 text-xs font-bold transition ${
                          micExportMode === opt.id
                            ? "bg-accent-bright/15 text-accent-bright ring-1 ring-accent-bright/30"
                            : "text-white/70 hover:text-white"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}
          </div>

          {nowPlaying && isMediaReady ? (
            <button
              type="button"
              onClick={() =>
                sendPlaybackPatch({ show_album_cover: !playback.show_album_cover })
              }
              title={
                playback.show_album_cover
                  ? "Switch to music video"
                  : "Switch to album cover"
              }
              aria-pressed={Boolean(playback.show_album_cover)}
              className="glass-dark inline-flex items-center gap-1.5 rounded-pill px-3 py-2.5 text-xs font-semibold text-white transition duration-200 hover:border-accent-bright/50"
            >
              {playback.show_album_cover ? (
                <Disc3 className="h-4 w-4 text-accent-bright" aria-hidden="true" />
              ) : (
                <Film className="h-4 w-4 text-accent-bright" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">
                {playback.show_album_cover ? "Cover" : "MV"}
              </span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => setDrawerOpen((prev) => !prev)}
            title="Solo search and controls (hotkey S)"
            aria-expanded={drawerOpen}
            className="glass-dark inline-flex items-center gap-1.5 rounded-pill px-3.5 py-2.5 text-xs font-semibold text-white transition duration-200 hover:border-accent-bright/50"
          >
            <SlidersHorizontal className="h-4 w-4 text-accent-bright" />
            <span className="hidden sm:inline">Solo</span>
          </button>

          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            title="Toggle fullscreen (hotkey F)"
            className="glass-dark rounded-full p-2.5 text-white transition duration-200 hover:border-white/25"
          >
            {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>

          <Link
            to="/"
            title="Back to home"
            className="glass-dark hidden rounded-full p-2.5 text-white transition duration-200 hover:border-white/25 sm:inline-flex"
          >
            <HomeIcon className="h-4 w-4" />
          </Link>
        </div>
      </header>

      {/* Upper Stage: 60fps Scrolling Pitch-Guide Bar & Mid-song HD Stem Switch Banner */}
      {nowPlaying && isMediaReady ? (
        <div className="pointer-events-none absolute inset-x-0 top-20 z-20 mx-auto flex max-w-3xl flex-col items-center gap-2 px-4 sm:top-24 lg:max-w-4xl">
          {!playback.hide_overlay ? (
            aiScoringEnabled ? (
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
            ) : (
              <button
                type="button"
                role="switch"
                aria-checked={false}
                aria-label="Enable AI scoring"
                disabled={aiScoringEnabling}
                onClick={() => void handleEnableAiScoring()}
                className="pointer-events-auto inline-flex min-h-11 items-center gap-2 rounded-pill border border-white/10 bg-night/75 px-4 py-2 text-xs font-semibold text-white/70 backdrop-blur-md transition duration-200 hover:border-accent-bright/40 hover:text-white disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5 text-accent-bright" />
                <span>{aiScoringEnabling ? "Turning on AI scoring…" : "AI scoring off"}</span>
                <span className="rounded-pill bg-accent-bright/15 px-2 py-0.5 text-[11px] font-semibold text-accent-bright">
                  Turn on
                </span>
              </button>
            )
          ) : null}

          {hdBannerSongId === nowPlaying.song_id && !dualStemActive ? (
            <div className="pointer-events-auto flex items-center gap-2.5 rounded-pill border border-accent-bright/40 bg-night/90 px-4 py-1.5 text-xs backdrop-blur-md">
              <Sparkles className="h-3.5 w-3.5 text-accent-bright" />
              <span className="font-semibold text-white">
                HD AI stems are ready
              </span>
              <button
                type="button"
                disabled={switchingToHd}
                onClick={() => void activateDualStems(nowPlaying.song_id)}
                className="min-h-11 rounded-pill bg-accent-bright px-4 py-1 text-[11px] font-semibold text-ink transition duration-200 hover:brightness-110 disabled:opacity-50"
              >
                {switchingToHd ? "Switching..." : "Switch"}
              </button>
              <button
                type="button"
                onClick={() => setHdBannerSongId(null)}
                aria-label="Dismiss HD stem banner"
                className="inline-flex h-11 w-11 items-center justify-center rounded-full text-white/70 hover:bg-white/10 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Center Stage: Idle View OR Preparing View */}
      {!nowPlaying ? (
        <main
          id="main-content"
          tabIndex={-1}
          className="relative z-10 flex h-full w-full flex-col items-center justify-center px-5 sm:px-8"
        >
          <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
            <img
              src="/tv-standby.jpg"
              alt=""
              className="h-full w-full object-cover opacity-80"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-black/80 via-black/55 to-black/45" />
          </div>
          <div className="flex max-w-4xl flex-col items-center gap-10 md:flex-row md:items-center md:gap-16">
            <div className="flex-1 text-center md:text-left">
              <div className="inline-flex items-center gap-2 rounded-pill border border-accent-bright/30 bg-accent-bright/10 px-3 py-1 text-xs font-semibold text-accent-bright">
                <Music2 className="h-3.5 w-3.5" />
                Stage ready · queue empty
              </div>
              <h2 className="mt-5 text-[30px] font-bold leading-[1.05] tracking-[-0.02em] text-white sm:text-[44px] lg:text-[48px]">
                Pick a song to sing
              </h2>
              <p className="mx-auto mt-4 max-w-lg text-sm leading-relaxed text-white/70 sm:text-base md:mx-0">
                Scan the QR code to queue songs from your phone, or open solo search on this Mac.
              </p>

              <div className="mt-7 flex flex-wrap items-center justify-center gap-3 md:justify-start">
                <button
                  type="button"
                  onClick={() => setDrawerOpen(true)}
                  className="inline-flex items-center gap-2 rounded-pill bg-accent-bright px-5 py-3 text-sm font-semibold text-ink transition duration-200 hover:brightness-110 active:scale-[0.98]"
                >
                  <Search className="h-4 w-4" />
                  Open solo search
                </button>
                <Link
                  to="/library"
                  className="inline-flex items-center gap-2 rounded-pill border border-white/10 bg-white/5 px-4 py-3 text-sm font-semibold text-white transition duration-200 hover:bg-white/10"
                >
                  Browse library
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
        <main
          id="main-content"
          tabIndex={-1}
          className="relative z-10 flex h-full w-full flex-col items-center justify-center px-5 sm:px-8"
        >
          <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
            <img
              src="/tv-standby.jpg"
              alt=""
              className="h-full w-full object-cover opacity-80"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-black/80 via-black/55 to-black/45" />
          </div>
          <div className="glass-dark w-full max-w-md rounded-card p-6 text-center sm:p-8">
            <div className="relative mx-auto h-40 w-64 overflow-hidden rounded-card bg-night-3">
              <img
                src={nowPlaying.thumbnail_url || "/studio-art.svg"}
                alt={nowPlaying.title}
                className="h-full w-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
            </div>

            <h2 className="mt-5 truncate text-2xl font-bold text-white">{nowPlaying.title}</h2>
            <p className="mt-1 truncate text-sm text-white/70">
              {nowPlaying.artist || nowPlaying.source}
            </p>

            {nowPlaying.stage === "error" ? (
              <div className="mt-5 space-y-3">
                <div className="flex items-center justify-center gap-2 rounded-control border border-accent-bright/30 bg-accent-bright/10 p-3 text-xs text-accent-bright">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-accent-bright" />
                  <span>{nowPlaying.status_message || "Failed to prepare track"}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void api.skip()}
                  className="inline-flex items-center gap-2 rounded-pill bg-white/15 px-4 py-2 text-xs font-semibold text-white transition duration-200 hover:bg-white/25"
                >
                  <SkipForward className="h-4 w-4" />
                  Skip to next song
                </button>
              </div>
            ) : (
              <div className="mt-5">
                <div className="mb-2 flex items-center justify-between text-xs font-normal">
                  <span className="inline-flex items-center gap-1.5 text-accent-bright">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    {nowPlaying.status_message || "Preparing karaoke track…"}
                  </span>
                  <span className="font-mono font-bold text-accent-bright">
                    {nowPlaying.progress_pct}%
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-accent-bright transition-all duration-300"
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
            className="group flex flex-col items-center gap-3 rounded-card border border-accent-bright/40 bg-night-2/90 px-8 py-7 text-center shadow-soft transition duration-200 hover:scale-[1.02] hover:border-accent-bright/60"
          >
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-accent-bright text-ink">
              <Volume2 className="h-7 w-7" />
            </div>
            <div className="text-lg font-bold text-white">Enable karaoke audio</div>
            <div className="text-xs text-white/70">
              Turns on key shift, guide vocal and TV sound.
            </div>
          </button>
        </div>
      ) : null}

      {/* Offset adjustment toast */}
      {offsetToast ? (
        <div className="pointer-events-none fixed bottom-36 left-1/2 z-30 -translate-x-1/2 rounded-pill border border-accent-bright/40 bg-night/90 px-4 py-1.5 font-mono text-xs font-semibold text-accent-bright shadow-soft backdrop-blur-md">
          {offsetToast}
        </div>
      ) : null}

      {/* Bottom HUD: KaraokeLyrics + progress bar */}
      {nowPlaying && isMediaReady ? (
        <footer className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-col justify-end bg-gradient-to-t from-black/95 via-black/55 to-transparent pb-5 pt-20 sm:pb-6">
          {playback.hide_overlay ? (
            <div className="pointer-events-auto mb-3 flex justify-end px-5">
              <button
                type="button"
                onClick={() => sendPlaybackPatch({ hide_overlay: false })}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-pill border border-white/10 bg-night/75 px-3 py-1.5 text-xs font-semibold text-white/70 backdrop-blur-md transition duration-200 hover:border-accent-bright/40 hover:text-white"
              >
                <Eye className="h-3.5 w-3.5 text-accent-bright" />
                {nowPlaying.vocal_type === "off_vocal"
                  ? "Lyrics hidden (Nicokara)"
                  : "Lyrics hidden"}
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
                accentColor={coverAccentColor}
              />
            </div>
          )}

          {/* Progress & quick transport bar */}
          <div className="pointer-events-auto mx-auto flex w-full max-w-5xl items-center gap-3 px-4 sm:px-6 lg:px-8">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => sendPlaybackPatch({ is_playing: !playback.is_playing })}
                title={playback.is_playing ? "Pause (Space)" : "Play (Space)"}
                className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white transition duration-200 hover:bg-white/20"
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
                className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white transition duration-200 hover:bg-white/20 hover:text-white"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => void api.skip()}
                title="Skip"
                className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white transition duration-200 hover:bg-white/20 hover:text-white"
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
              className="group relative h-2 flex-1 cursor-pointer overflow-hidden rounded-full bg-white/15"
            >
              <div
                className="h-full rounded-full bg-accent-bright "
                style={{ width: `${progressPct}%` }}
              />
            </div>

            <div className="shrink-0 font-mono text-xs font-semibold text-white/70">
              {formatTime(currentTimeSec)} / {formatTime(effectiveDuration)}
            </div>

            {queue.length > 0 ? (
              <div className="hidden shrink-0 rounded-pill border border-white/10 bg-night/75 px-2.5 py-0.5 text-[11px] font-normal text-white/70 md:block">
                Next: <span className="text-accent-bright">{queue[0].title}</span>
              </div>
            ) : null}
          </div>
        </footer>
      ) : null}

      {/* End-of-Song Final Score Overlay */}
      <ScoreOverlay
        open={aiScoringEnabled && scoreOverlay !== null}
        songTitle={scoreOverlay?.title ?? ""}
        songArtist={scoreOverlay?.artist}
        finalScore={scoreOverlay?.finalScore ?? 0}
        accuracyPct={scoreOverlay?.accuracyPct ?? 0}
        previousHighScore={scoreOverlay?.previousHighScore ?? null}
        hasNextSong={queue.length > 0}
        nextSongTitle={queue[0]?.title}
        recordedTake={scoreOverlay?.recordedTake ?? null}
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
