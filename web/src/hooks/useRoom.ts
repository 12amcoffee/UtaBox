import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { RoomSocketClient, type RoomClientType, type ServerWsMessage } from "../lib/ws";
import type { MediaStage, PlaybackState, QueueItem, RoomState, SongRecord } from "../types";

interface SongProgressPayload {
  song_id: string;
  progress_pct: number;
  message?: string;
}

interface SongReadyPayload {
  song_id: string;
  song?: SongRecord;
}

export interface Stage2ProgressPayload {
  song_id: string;
  stage: MediaStage;
  progress_pct: number;
  message: string;
}

interface SongHdReadyPayload {
  song_id: string;
  stems_ready: boolean;
  has_pitch_guide: boolean;
  has_word_timing: boolean;
}

function updateItemProgress(
  item: QueueItem,
  songId: string,
  pct: number,
  message: string,
): QueueItem {
  if (item.song_id !== songId) {
    return item;
  }
  const clampedPct = Math.max(0, Math.min(100, Math.round(pct)));
  const nextStage =
    clampedPct < 100 &&
    item.stage !== "stage1_ready" &&
    item.stage !== "hd_ready" &&
    item.stage !== "error"
      ? "preparing"
      : item.stage;
  return {
    ...item,
    progress_pct: clampedPct,
    status_message: message,
    stage: nextStage,
  };
}

function updateItemStage2Progress(
  item: QueueItem,
  payload: Stage2ProgressPayload,
): QueueItem {
  if (item.song_id !== payload.song_id) {
    return item;
  }
  const clampedPct = Math.max(0, Math.min(100, Math.round(payload.progress_pct)));
  return {
    ...item,
    stage: payload.stage ?? item.stage,
    progress_pct: clampedPct,
    status_message: payload.message ?? item.status_message,
  };
}

function updateItemHdReady(
  item: QueueItem,
  payload: SongHdReadyPayload,
): QueueItem {
  if (item.song_id !== payload.song_id) {
    return item;
  }
  return {
    ...item,
    stage: "hd_ready",
    progress_pct: 100,
    status_message: "HD Karaoke ready",
    stems_ready: Boolean(payload.stems_ready),
    has_pitch_guide: Boolean(payload.has_pitch_guide),
  };
}

export function useRoom(clientType: RoomClientType): {
  room: RoomState | null;
  connected: boolean;
  lastSongReadyId: string | null;
  lastHdReadyId: string | null;
  lyricsUpdatedVersion: number;
  stage2Progress: Stage2ProgressPayload | null;
  sendPlaybackPatch: (patch: Partial<PlaybackState>) => void;
  refreshRoom: () => Promise<void>;
} {
  const [room, setRoom] = useState<RoomState | null>(null);
  const [connected, setConnected] = useState(false);
  const [lastSongReadyId, setLastSongReadyId] = useState<string | null>(null);
  const [lastHdReadyId, setLastHdReadyId] = useState<string | null>(null);
  const [lyricsUpdatedVersion, setLyricsUpdatedVersion] = useState(0);
  const [stage2Progress, setStage2Progress] = useState<Stage2ProgressPayload | null>(null);
  const socketRef = useRef<RoomSocketClient | null>(null);

  const refreshRoom = useCallback(async () => {
    try {
      const state = await api.getRoom();
      setRoom(state);
    } catch {
      // Initial or fallback fetch failed; WebSocket reconnect will resync
    }
  }, []);

  useEffect(() => {
    let active = true;

    void api
      .getRoom()
      .then((state) => {
        if (active) {
          setRoom((prev) => prev ?? state);
        }
      })
      .catch(() => {
        // Ignore; WS will provide initial room:state
      });

    const handleMessage = (msg: ServerWsMessage) => {
      if (!active) return;

      switch (msg.type) {
        case "room:state": {
          const nextState = msg.payload as RoomState;
          if (nextState && typeof nextState === "object") {
            setRoom(nextState);
          }
          break;
        }
        case "playback:update": {
          const playback = msg.payload as PlaybackState;
          if (playback && typeof playback === "object") {
            setRoom((prev) => (prev ? { ...prev, playback } : prev));
          }
          break;
        }
        case "song:progress": {
          const payload = msg.payload as SongProgressPayload;
          if (!payload || typeof payload.song_id !== "string") break;
          const pct = typeof payload.progress_pct === "number" ? payload.progress_pct : 0;
          const statusMsg = typeof payload.message === "string" ? payload.message : "";
          setRoom((prev) => {
            if (!prev) return prev;
            const nowPlaying = prev.now_playing
              ? updateItemProgress(prev.now_playing, payload.song_id, pct, statusMsg)
              : null;
            const queue = prev.queue.map((q) =>
              updateItemProgress(q, payload.song_id, pct, statusMsg),
            );
            return {
              ...prev,
              now_playing: nowPlaying,
              queue,
            };
          });
          break;
        }
        case "song:ready": {
          const payload = msg.payload as SongReadyPayload;
          if (payload && typeof payload.song_id === "string") {
            setLastSongReadyId(payload.song_id);
          }
          void refreshRoom();
          break;
        }
        case "song:stage2_progress": {
          const payload = msg.payload as Stage2ProgressPayload;
          if (!payload || typeof payload.song_id !== "string") break;
          const normalized: Stage2ProgressPayload = {
            song_id: payload.song_id,
            stage: payload.stage ?? "stage2_processing",
            progress_pct: typeof payload.progress_pct === "number" ? payload.progress_pct : 0,
            message: typeof payload.message === "string" ? payload.message : "",
          };
          setStage2Progress(normalized);
          setRoom((prev) => {
            if (!prev) return prev;
            const nowPlaying = prev.now_playing
              ? updateItemStage2Progress(prev.now_playing, normalized)
              : null;
            const queue = prev.queue.map((q) => updateItemStage2Progress(q, normalized));
            return {
              ...prev,
              now_playing: nowPlaying,
              queue,
            };
          });
          break;
        }
        case "song:hd_ready": {
          const payload = msg.payload as SongHdReadyPayload;
          if (payload && typeof payload.song_id === "string") {
            setLastHdReadyId(payload.song_id);
            setStage2Progress((prev) =>
              prev && prev.song_id === payload.song_id ? null : prev,
            );
            setRoom((prev) => {
              if (!prev) return prev;
              const nowPlaying = prev.now_playing
                ? updateItemHdReady(prev.now_playing, payload)
                : null;
              const queue = prev.queue.map((q) => updateItemHdReady(q, payload));
              return {
                ...prev,
                now_playing: nowPlaying,
                queue,
              };
            });
          }
          void refreshRoom();
          break;
        }
        case "lyrics:updated": {
          setLyricsUpdatedVersion((v) => v + 1);
          break;
        }
        default:
          break;
      }
    };

    const client = new RoomSocketClient({
      clientType,
      onMessage: handleMessage,
      onStatusChange: (isConnected) => {
        if (active) {
          setConnected(isConnected);
        }
      },
    });
    socketRef.current = client;
    client.connect();

    return () => {
      active = false;
      socketRef.current = null;
      client.close();
    };
  }, [clientType, refreshRoom]);

  const sendPlaybackPatch = useCallback((patch: Partial<PlaybackState>) => {
    setRoom((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        playback: {
          ...prev.playback,
          ...patch,
          updated_at: Date.now() / 1000,
        },
      };
    });

    const sent = socketRef.current?.send("playback:update", patch as Record<string, unknown>);
    if (!sent) {
      void api
        .updatePlayback(patch)
        .then((playback) => {
          setRoom((prev) => (prev ? { ...prev, playback } : prev));
        })
        .catch(() => {
          // Ignore transient network errors; room sync will reconcile
        });
    }
  }, []);

  return {
    room,
    connected,
    lastSongReadyId,
    lastHdReadyId,
    lyricsUpdatedVersion,
    stage2Progress,
    sendPlaybackPatch,
    refreshRoom,
  };
}
