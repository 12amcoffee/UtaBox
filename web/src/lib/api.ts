import type {
  HighScoreEntry,
  HistoryEntry,
  LyricsDocument,
  PitchGuideDocument,
  PlaybackState,
  PublicSettings,
  QueueItem,
  RoomState,
  SearchResult,
  SearchTab,
  SongRecord,
  StorageStats,
  SystemInfo,
} from "../types";

export class ApiError extends Error {
  status: number;
  detail: string;

  constructor(status: number, detail: string) {
    super(detail);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(path, {
    ...init,
    headers,
  });

  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data && typeof data.detail === "string") {
        detail = data.detail;
      } else if (data && typeof data.message === "string") {
        detail = data.message;
      }
    } catch {
      const text = await res.text().catch(() => "");
      if (text) {
        detail = text;
      }
    }
    throw new ApiError(res.status, detail);
  }

  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}

function buildQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      qs.set(key, String(value));
    }
  }
  const encoded = qs.toString();
  return encoded ? `?${encoded}` : "";
}

export const api = {
  search(q: string, tab: SearchTab = "songs", limit = 12): Promise<SearchResult[]> {
    return request<SearchResult[]>(
      `/api/search${buildQuery({ q, tab, limit })}`,
    );
  },

  searchAlternatives(title: string, artist = "", limit = 6): Promise<SearchResult[]> {
    return request<SearchResult[]>(
      `/api/search/alternatives${buildQuery({ title, artist, limit })}`,
    );
  },

  resolveUrl(url: string): Promise<SearchResult> {
    return request<SearchResult>("/api/search/resolve-url", {
      method: "POST",
      body: JSON.stringify({ url }),
    });
  },

  getRoom(): Promise<RoomState> {
    return request<RoomState>("/api/room");
  },

  enqueue(
    result: SearchResult,
    requestedBy = "Guest",
    playNext = false,
    upgradeHd = false,
  ): Promise<QueueItem> {
    return request<QueueItem>("/api/room/queue", {
      method: "POST",
      body: JSON.stringify({
        result,
        requested_by: requestedBy,
        play_next: playNext,
        upgrade_hd: upgradeHd,
      }),
    });
  },

  removeFromQueue(queueId: string): Promise<RoomState> {
    return request<RoomState>(`/api/room/queue/${encodeURIComponent(queueId)}`, {
      method: "DELETE",
    });
  },

  reorderQueue(queueIds: string[]): Promise<RoomState> {
    return request<RoomState>("/api/room/queue/reorder", {
      method: "PUT",
      body: JSON.stringify({ queue_ids: queueIds }),
    });
  },

  skip(): Promise<RoomState> {
    return request<RoomState>("/api/room/skip", {
      method: "POST",
    });
  },

  retryNowPlaying(): Promise<RoomState> {
    return request<RoomState>("/api/room/retry", {
      method: "POST",
    });
  },

  updatePlayback(patch: Partial<PlaybackState>): Promise<PlaybackState> {
    return request<PlaybackState>("/api/room/playback", {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  switchVideo(
    songId: string,
    videoUrl: string,
    thumbnailUrl?: string | null,
  ): Promise<SongRecord> {
    return request<SongRecord>(
      `/api/room/songs/${encodeURIComponent(songId)}/switch-video`,
      {
        method: "POST",
        body: JSON.stringify({
          video_url: videoUrl,
          thumbnail_url: thumbnailUrl ?? null,
        }),
      },
    );
  },

  getSongs(opts?: {
    favoritesOnly?: boolean;
    q?: string;
    limit?: number;
  }): Promise<SongRecord[]> {
    return request<SongRecord[]>(
      `/api/library/songs${buildQuery({
        favorites_only: opts?.favoritesOnly ? "true" : undefined,
        q: opts?.q,
        limit: opts?.limit,
      })}`,
    );
  },

  getSong(songId: string): Promise<SongRecord> {
    return request<SongRecord>(`/api/library/songs/${encodeURIComponent(songId)}`);
  },

  setFavorite(songId: string, isFavorite: boolean): Promise<SongRecord> {
    return request<SongRecord>(
      `/api/library/songs/${encodeURIComponent(songId)}/favorite`,
      {
        method: "PUT",
        body: JSON.stringify({ is_favorite: isFavorite }),
      },
    );
  },

  setLyricOffset(songId: string, offsetMs: number): Promise<SongRecord> {
    return request<SongRecord>(
      `/api/library/songs/${encodeURIComponent(songId)}/offset`,
      {
        method: "PUT",
        body: JSON.stringify({ offset_ms: offsetMs }),
      },
    );
  },

  recordScore(songId: string, score: number): Promise<unknown> {
    return request<unknown>(`/api/library/songs/${encodeURIComponent(songId)}/score`, {
      method: "POST",
      body: JSON.stringify({ score }),
    });
  },

  clearSongCache(songId: string): Promise<{ cleared: boolean; song_id: string }> {
    return request<{ cleared: boolean; song_id: string }>(
      `/api/library/songs/${encodeURIComponent(songId)}/cache`,
      {
        method: "DELETE",
      },
    );
  },

  scanLibrary(path?: string): Promise<{
    ok: boolean;
    cache_dir: string;
    scanned: number;
    added: number;
    updated: number;
    unchanged: number;
  }> {
    return request("/api/library/scan", {
      method: "POST",
      body: JSON.stringify(path ? { path } : {}),
    });
  },

  getHistory(limit = 50): Promise<HistoryEntry[]> {
    return request<HistoryEntry[]>(`/api/library/history${buildQuery({ limit })}`);
  },

  getHighScores(songId?: string, limit = 50): Promise<HighScoreEntry[]> {
    return request<HighScoreEntry[]>(
      `/api/library/scores${buildQuery({ song_id: songId, limit })}`,
    );
  },

  getLyrics(songId: string, forceFetch = false): Promise<LyricsDocument> {
    return request<LyricsDocument>(
      `/api/media/${encodeURIComponent(songId)}/lyrics${buildQuery({
        force_fetch: forceFetch ? "true" : undefined,
      })}`,
    );
  },

  polishFurigana(
    songId: string,
  ): Promise<{ ok: boolean; corrections: number; message: string }> {
    return request<{ ok: boolean; corrections: number; message: string }>(
      `/api/media/${encodeURIComponent(songId)}/polish-furigana`,
      { method: "POST" },
    );
  },

  getVideoUrl(songId: string): string {
    return `/api/media/${encodeURIComponent(songId)}/video`;
  },

  getInstrumentalUrl(songId: string): string {
    return `/api/media/${encodeURIComponent(songId)}/instrumental`;
  },

  getVocalsUrl(songId: string): string {
    return `/api/media/${encodeURIComponent(songId)}/vocals`;
  },

  getPitchGuide(songId: string): Promise<PitchGuideDocument> {
    return request<PitchGuideDocument>(
      `/api/media/${encodeURIComponent(songId)}/pitch-guide`,
    );
  },

  triggerHdUpgrade(songId: string): Promise<{ queued: boolean; song_id: string }> {
    return request<{ queued: boolean; song_id: string }>(
      `/api/room/songs/${encodeURIComponent(songId)}/upgrade-hd`,
      {
        method: "POST",
      },
    );
  },

  getSettings(): Promise<PublicSettings> {
    return request<PublicSettings>("/api/settings");
  },

  updateSettings(patch: Record<string, unknown>): Promise<PublicSettings> {
    return request<PublicSettings>("/api/settings", {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  testProviderKey(
    provider: string,
    apiKey: string,
    opts?: { baseUrl?: string; model?: string; role?: string },
  ): Promise<{ ok: boolean; provider: string; message: string; status_code?: number }> {
    return request<{ ok: boolean; provider: string; message: string; status_code?: number }>(
      "/api/settings/test-key",
      {
        method: "POST",
        body: JSON.stringify({
          provider,
          api_key: apiKey,
          base_url: opts?.baseUrl,
          model: opts?.model,
          role: opts?.role,
        }),
      },
    );
  },

  testProxy(
    proxyUrl: string,
  ): Promise<{ ok: boolean; proxy: string; message: string; latency_ms?: number; status_code?: number }> {
    return request<{ ok: boolean; proxy: string; message: string; latency_ms?: number; status_code?: number }>(
      "/api/settings/test-proxy",
      {
        method: "POST",
        body: JSON.stringify({ proxy_url: proxyUrl }),
      },
    );
  },

  uploadCookiesFile(
    content: string,
  ): Promise<{ ok: boolean; path: string; settings: PublicSettings }> {
    return request<{ ok: boolean; path: string; settings: PublicSettings }>(
      "/api/settings/cookies-file",
      {
        method: "POST",
        body: JSON.stringify({ content }),
      },
    );
  },

  clearCookiesFile(): Promise<{ ok: boolean; settings: PublicSettings }> {
    return request<{ ok: boolean; settings: PublicSettings }>(
      "/api/settings/cookies-file",
      {
        method: "DELETE",
      },
    );
  },

  startYoutubeSignin(): Promise<{ ok: boolean; browser: string; port: number }> {
    return request<{ ok: boolean; browser: string; port: number }>(
      "/api/settings/youtube-signin/start",
      {
        method: "POST",
      },
    );
  },

  finishYoutubeSignin(): Promise<{
    ok: boolean;
    path: string;
    cookie_count: number;
    settings: PublicSettings;
  }> {
    return request<{
      ok: boolean;
      path: string;
      cookie_count: number;
      settings: PublicSettings;
    }>("/api/settings/youtube-signin/finish", {
      method: "POST",
    });
  },

  cancelYoutubeSignin(): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>("/api/settings/youtube-signin/cancel", {
      method: "POST",
    });
  },

  getStorageStats(): Promise<StorageStats> {
    return request<StorageStats>("/api/storage/stats");
  },

  pruneStorage(): Promise<{ evicted_song_ids: string[]; freed_bytes: number }> {
    return request<{ evicted_song_ids: string[]; freed_bytes: number }>(
      "/api/storage/prune",
      {
        method: "POST",
      },
    );
  },

  getSystemInfo(): Promise<SystemInfo> {
    return request<SystemInfo>("/api/system/info");
  },

  quitServer(): Promise<{ ok: boolean; message: string }> {
    return request<{ ok: boolean; message: string }>("/api/system/quit", {
      method: "POST",
    });
  },
};
