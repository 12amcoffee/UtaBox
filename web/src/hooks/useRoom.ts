import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { RoomSocketClient, type RoomClientType, type ServerWsMessage } from "../lib/ws";
import type { PlaybackState, QueueItem, RoomState, SongRecord } from "../types";

interface SongProgressPayload {
  song_id: string;
  progress_pct: number;
  message?: string;
}

interface SongReadyPayload {
  song_id: string;
  song?: SongRecord;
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

export function useRoom(clientType: RoomClientType): {
  room: RoomState | null;
  connected: boolean;
  lastSongReadyId: string | null;
  sendPlaybackPatch: (patch: Partial<PlaybackState>) => void;
  refreshRoom: () => Promise<void>;
} {
  const [room, setRoom] = useState<RoomState | null>(null);
  const [connected, setConnected] = useState(false);
  const [lastSongReadyId, setLastSongReadyId] = useState<string | null>(null);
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
    sendPlaybackPatch,
    refreshRoom,
  };
}
