export type SearchTab = "songs" | "youtube" | "nicokara" | "bilibili";
export type SongSource = SearchTab | "local";
export type RegionMode = "global" | "china";

export type VocalType = "full" | "off_vocal" | "on_vocal";

export type MicMode = "direct" | "mixer";

export type LyricFont = "noto_sans" | "noto_serif" | "zen_maru" | "m_plus_rounded";

export type MediaStage =
  | "none"
  | "preparing"
  | "stage1_ready"
  | "stage2_processing"
  | "hd_ready"
  | "error";

export interface SearchResult {
  id: string;
  source: SongSource;
  title: string;
  artist: string;
  duration_sec: number | null;
  thumbnail_url: string | null;
  video_url: string | null;
  vocal_type: VocalType;
  default_hide_overlay: boolean;
  language_hint: string | null;
  channel: string | null;
  view_count: number | null;
}

export interface LyricToken {
  text: string;
  start: number;
  end: number;
  ruby: string | null;
  roman: string | null;
}

export interface LyricLine {
  start: number;
  end: number;
  text: string;
  tokens: LyricToken[];
}

export interface LyricsDocument {
  song_id: string;
  language: string;
  source: string;
  synced: boolean;
  has_word_timing: boolean;
  lines: LyricLine[];
}

export interface PitchNote {
  start: number;
  end: number;
  midi: number;
}

export interface PitchGuideDocument {
  song_id: string;
  min_midi: number;
  max_midi: number;
  notes: PitchNote[];
}

export interface SongRecord {
  id: string;
  title: string;
  artist: string;
  source: SongSource;
  video_url: string | null;
  duration_sec: number | null;
  thumbnail_url: string | null;
  vocal_type: VocalType;
  default_hide_overlay: boolean;
  language: string;
  stage: MediaStage;
  is_favorite: boolean;
  lyric_offset_ms: number;
  high_score: number | null;
  play_count: number;
  size_bytes: number;
  last_played_at: string | null;
  created_at: string | null;
  video_path: string | null;
  lyrics_path: string | null;
  instrumental_path?: string | null;
  vocals_path?: string | null;
  pitch_guide_path?: string | null;
  stems_ready: boolean;
  has_pitch_guide: boolean;
  has_word_timing: boolean;
  error_message: string | null;
}

export interface QueueItem {
  queue_id: string;
  song_id: string;
  title: string;
  artist: string;
  thumbnail_url: string | null;
  source: SongSource;
  video_url: string | null;
  vocal_type: VocalType;
  default_hide_overlay: boolean;
  requested_by: string;
  stage: MediaStage;
  progress_pct: number;
  status_message: string;
  stems_ready: boolean;
  has_pitch_guide: boolean;
}

export interface PlaybackState {
  is_playing: boolean;
  position_sec: number;
  duration_sec: number;
  key_shift: number;
  tempo: number;
  guide_vocal: number;
  hide_overlay: boolean;
  show_roman: boolean;
  show_album_cover?: boolean;
  mic_mode: MicMode;
  mic_latency_ms: number;
  lyric_font?: LyricFont;
  updated_at: number;
}

export interface RoomState {
  room_id: string;
  now_playing: QueueItem | null;
  queue: QueueItem[];
  playback: PlaybackState;
  connected_clients: number;
}

export type YtDlpBrowser = "" | "chrome" | "firefox" | "safari" | "brave" | "edge";

export interface PublicSettings {
  storage: {
    cache_dir: string;
    max_cache_gb: number;
  };
  ai: {
    use_shared_key: boolean;
    shared_api_key_masked: string;
    has_shared_key: boolean;
    stems_provider: "local" | "replicate" | "fal";
    stems_api_key_masked: string;
    has_stems_key: boolean;
    asr_provider: "local" | "groq" | "openai" | "openai_compat";
    asr_api_key_masked: string;
    has_asr_key: boolean;
    asr_base_url: string;
    llm_provider: "local" | "gemini" | "openai" | "opencode_go" | "openai_compat";
    llm_api_key_masked: string;
    has_llm_key: boolean;
    llm_base_url: string;
    llm_model: string;
  };
  network_proxy: string;
  ytdlp_cookies_browser: YtDlpBrowser;
  ytdlp_cookies_file: string;
  video_max_height: number;
  default_mic_mode: MicMode;
  default_mic_latency_ms: number;
  lyric_font?: LyricFont;
  ai_scoring_enabled: boolean;
  region_mode?: RegionMode;
  china_show_youtube?: boolean;
  china_show_nicokara?: boolean;
}

export interface StorageStats {
  cache_dir: string;
  used_bytes: number;
  pinned_bytes: number;
  evictable_bytes: number;
  max_cache_gb: number;
  song_count: number;
  pinned_count: number;
  disk_free_bytes: number;
}

export interface SystemInfo {
  lan_ip: string;
  port: number;
  remote_url: string;
  ffmpeg_available: boolean;
  yt_dlp_available: boolean;
  ffmpeg_path: string | null;
  yt_dlp_path: string | null;
  demucs_available: boolean;
  faster_whisper_available: boolean;
  mps_available: boolean;
}

export interface HistoryEntry {
  id?: number;
  song_id: string;
  title?: string;
  artist?: string;
  score?: number | null;
  played_at: string;
  [key: string]: unknown;
}

export interface HighScoreEntry {
  id?: number;
  song_id: string;
  title?: string;
  artist?: string;
  score: number;
  achieved_at?: string;
  [key: string]: unknown;
}
