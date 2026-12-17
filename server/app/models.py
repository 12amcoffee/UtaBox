from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field

SearchTab = Literal["songs", "youtube", "nicokara", "bilibili"]
SongSource = Literal["songs", "youtube", "nicokara", "bilibili", "local"]
RegionMode = Literal["global", "china"]
VocalType = Literal["full", "off_vocal", "on_vocal"]
MicMode = Literal["direct", "mixer"]
LyricFont = Literal["noto_sans", "noto_serif", "zen_maru", "m_plus_rounded"]
MediaStage = Literal[
    "none",
    "preparing",
    "stage1_ready",
    "stage2_processing",
    "hd_ready",
    "error",
]


class SearchResult(BaseModel):
    id: str
    source: SongSource
    title: str
    artist: str = ""
    duration_sec: Optional[float] = None
    thumbnail_url: Optional[str] = None
    video_url: Optional[str] = None
    vocal_type: VocalType = "full"
    default_hide_overlay: bool = False
    language_hint: Optional[str] = None
    channel: Optional[str] = None
    view_count: Optional[int] = None


class LyricToken(BaseModel):
    text: str
    start: float
    end: float
    ruby: Optional[str] = None
    roman: Optional[str] = None


class LyricLine(BaseModel):
    start: float
    end: float
    text: str
    tokens: list[LyricToken] = Field(default_factory=list)


class LyricsDocument(BaseModel):
    song_id: str
    language: str
    source: str
    synced: bool
    has_word_timing: bool
    lines: list[LyricLine] = Field(default_factory=list)


class PitchNote(BaseModel):
    start: float
    end: float
    midi: float


class PitchGuideDocument(BaseModel):
    song_id: str
    min_midi: int = 48
    max_midi: int = 76
    notes: list[PitchNote] = Field(default_factory=list)


class SongRecord(BaseModel):
    id: str
    title: str
    artist: str = ""
    source: SongSource = "songs"
    video_url: Optional[str] = None
    duration_sec: Optional[float] = None
    thumbnail_url: Optional[str] = None
    vocal_type: VocalType = "full"
    default_hide_overlay: bool = False
    language: str = "unknown"
    stage: MediaStage = "none"
    is_favorite: bool = False
    lyric_offset_ms: int = 0
    high_score: Optional[float] = None
    play_count: int = 0
    size_bytes: int = 0
    last_played_at: Optional[str] = None
    created_at: Optional[str] = None
    video_path: Optional[str] = None
    lyrics_path: Optional[str] = None
    instrumental_path: Optional[str] = None
    vocals_path: Optional[str] = None
    pitch_guide_path: Optional[str] = None
    stems_ready: bool = False
    has_pitch_guide: bool = False
    has_word_timing: bool = False
    error_message: Optional[str] = None


class QueueItem(BaseModel):
    queue_id: str
    song_id: str
    title: str
    artist: str = ""
    thumbnail_url: Optional[str] = None
    source: SongSource = "songs"
    video_url: Optional[str] = None
    vocal_type: VocalType = "full"
    default_hide_overlay: bool = False
    requested_by: str = "Guest"
    stage: MediaStage = "none"
    progress_pct: int = 0
    status_message: str = ""
    stems_ready: bool = False
    has_pitch_guide: bool = False


class PlaybackState(BaseModel):
    is_playing: bool = False
    position_sec: float = 0.0
    duration_sec: float = 0.0
    key_shift: int = 0
    tempo: float = 1.0
    guide_vocal: float = 0.0
    hide_overlay: bool = False
    show_roman: bool = False
    show_album_cover: bool = False
    mic_mode: MicMode = "direct"
    mic_latency_ms: int = 0
    lyric_font: LyricFont = "noto_sans"
    updated_at: float = 0.0


class RoomState(BaseModel):
    room_id: str = "main"
    now_playing: Optional[QueueItem] = None
    queue: list[QueueItem] = Field(default_factory=list)
    playback: PlaybackState = Field(default_factory=PlaybackState)
    connected_clients: int = 0


class StorageConfig(BaseModel):
    cache_dir: str = "~/KaraokeLibrary"
    max_cache_gb: float = 5.0


class AIProviderConfig(BaseModel):
    use_shared_key: bool = False
    shared_api_key: str = ""
    stems_provider: Literal["local", "replicate", "fal"] = "local"
    stems_api_key: str = ""
    asr_provider: Literal["local", "groq", "openai", "openai_compat"] = "local"
    asr_api_key: str = ""
    asr_base_url: str = ""
    llm_provider: Literal["local", "gemini", "openai", "opencode_go", "openai_compat"] = "local"
    llm_api_key: str = ""
    llm_base_url: str = ""
    llm_model: str = ""


YtDlpBrowser = Literal["", "chrome", "firefox", "safari", "brave", "edge"]


class AppSettings(BaseModel):
    storage: StorageConfig = Field(default_factory=StorageConfig)
    ai: AIProviderConfig = Field(default_factory=AIProviderConfig)
    network_proxy: str = ""
    ytdlp_cookies_browser: YtDlpBrowser = ""
    ytdlp_cookies_file: str = ""
    video_max_height: int = 1080
    default_mic_mode: MicMode = "direct"
    default_mic_latency_ms: int = 0
    lyric_font: LyricFont = "noto_sans"
    ai_scoring_enabled: bool = False
    region_mode: RegionMode = "global"
    china_show_youtube: bool = False
    china_show_nicokara: bool = False


class StorageStats(BaseModel):
    cache_dir: str
    used_bytes: int
    pinned_bytes: int
    evictable_bytes: int
    max_cache_gb: float
    song_count: int
    pinned_count: int
    disk_free_bytes: int
