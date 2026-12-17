import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Cpu,
  Globe,
  HardDrive,
  KeyRound,
  Loader2,
  Mic,
  Save,
  Sparkles,
  Trash2,
  Upload,
  Video,
} from "lucide-react";
import { AppHeader } from "../components/AppHeader";
import { BottomNav } from "../components/BottomNav";
import { api } from "../lib/api";
import type {
  LyricFont,
  MicMode,
  PublicSettings,
  RegionMode,
  StorageStats,
  SystemInfo,
  YtDlpBrowser,
} from "../types";

const LYRIC_FONT_PRESETS: {
  id: LyricFont;
  name: string;
  style: string;
  desc: string;
}[] = [
  {
    id: "noto_sans",
    name: "Noto Sans CJK / Source Han Sans",
    style: "Clean Gothic",
    desc: "Crisp modern readability across JP / CN / EN",
  },
  {
    id: "noto_serif",
    name: "Noto Serif CJK / Source Han Serif",
    style: "Classic Mincho",
    desc: "Traditional LIVE DAM karaoke look",
  },
  {
    id: "zen_maru",
    name: "Zen Maru Gothic / Kosugi Maru",
    style: "Rounded Gothic",
    desc: "Soft J-Pop & anime styling",
  },
  {
    id: "m_plus_rounded",
    name: "M PLUS Rounded 1c",
    style: "Pop Rounded",
    desc: "Friendly pop look with Chinese fallback",
  },
];

const QUOTA_PRESETS: { label: string; gb: number }[] = [
  { label: "2 GB", gb: 2 },
  { label: "5 GB", gb: 5 },
  { label: "10 GB", gb: 10 },
  { label: "25 GB", gb: 25 },
  { label: "Unlimited (0)", gb: 0 },
];

const DEFAULT_OPENCODE_GO_BASE_URL = "https://opencode.ai/zen/go/v1";
const DEFAULT_OPENCODE_GO_MODEL = "deepseek-v4.1-flash";

type ProviderRole = "stems" | "asr" | "llm";

interface KeyTestResult {
  ok: boolean;
  message: string;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

function isMaskedOrEmpty(value: string): boolean {
  const s = value.trim();
  if (!s) return true;
  return s.includes("***") || s.includes("••");
}

export function Settings() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [pruning, setPruning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [publicSettings, setPublicSettings] = useState<PublicSettings | null>(
    null
  );
  const [stats, setStats] = useState<StorageStats | null>(null);
  const [sysInfo, setSysInfo] = useState<SystemInfo | null>(null);

  // Editable form state
  const [cacheDir, setCacheDir] = useState("~/KaraokeLibrary");
  const [scanningFolder, setScanningFolder] = useState(false);
  const [scanNotice, setScanNotice] = useState<string | null>(null);
  const [maxCacheGb, setMaxCacheGb] = useState<number>(5);

  const [useSharedKey, setUseSharedKey] = useState(false);
  const [sharedKeyInput, setSharedKeyInput] = useState("");

  const [stemsProvider, setStemsProvider] = useState<
    "local" | "replicate" | "fal"
  >("local");
  const [asrProvider, setAsrProvider] = useState<
    "local" | "groq" | "openai" | "openai_compat"
  >("local");
  const [asrBaseUrl, setAsrBaseUrl] = useState("");
  const [llmProvider, setLlmProvider] = useState<
    "local" | "gemini" | "openai" | "opencode_go" | "openai_compat"
  >("local");
  const [llmBaseUrl, setLlmBaseUrl] = useState("");
  const [llmModel, setLlmModel] = useState("");

  // New API key inputs (kept empty unless user types a new key)
  const [stemsKeyInput, setStemsKeyInput] = useState("");
  const [asrKeyInput, setAsrKeyInput] = useState("");
  const [llmKeyInput, setLlmKeyInput] = useState("");

  const [testingRole, setTestingRole] = useState<ProviderRole | null>(null);
  const [testResults, setTestResults] = useState<
    Partial<Record<ProviderRole, KeyTestResult>>
  >({});

  const [networkProxy, setNetworkProxy] = useState("");
  const [testingProxy, setTestingProxy] = useState(false);
  const [proxyTestResult, setProxyTestResult] = useState<KeyTestResult | null>(null);
  const [ytdlpCookiesBrowser, setYtdlpCookiesBrowser] = useState<YtDlpBrowser>("");
  const [ytdlpCookiesFile, setYtdlpCookiesFile] = useState("");
  const [cookiesStatus, setCookiesStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [cookiesUploading, setCookiesUploading] = useState(false);
  const [ytSigninOpen, setYtSigninOpen] = useState(false);
  const [ytSigninBusy, setYtSigninBusy] = useState(false);
  const cookiesFileInputRef = useRef<HTMLInputElement | null>(null);

  const [videoMaxHeight, setVideoMaxHeight] = useState<number>(1080);
  const [defaultMicMode, setDefaultMicMode] = useState<MicMode>("direct");
  const [defaultMicLatency, setDefaultMicLatency] = useState<number>(0);
  const [lyricFont, setLyricFont] = useState<LyricFont>("noto_sans");
  const [aiScoringEnabled, setAiScoringEnabled] = useState(false);
  const [regionMode, setRegionMode] = useState<RegionMode>("global");
  const [chinaShowYoutube, setChinaShowYoutube] = useState(false);
  const [chinaShowNicokara, setChinaShowNicokara] = useState(false);

  const [toast, setToast] = useState<{
    message: string;
    kind: "success" | "error";
  } | null>(null);
  const toastRef = useRef<number | null>(null);

  const showToast = useCallback(
    (message: string, kind: "success" | "error" = "success") => {
      setToast({ message, kind });
      if (toastRef.current) window.clearTimeout(toastRef.current);
      toastRef.current = window.setTimeout(() => setToast(null), 2600);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (toastRef.current) window.clearTimeout(toastRef.current);
    };
  }, []);

  const applyPublicSettings = useCallback((s: PublicSettings) => {
    setPublicSettings(s);
    setCacheDir(s.storage.cache_dir);
    setMaxCacheGb(s.storage.max_cache_gb);
    setUseSharedKey(Boolean(s.ai.use_shared_key));
    setStemsProvider(s.ai.stems_provider);
    setAsrProvider(s.ai.asr_provider);
    setAsrBaseUrl(s.ai.asr_base_url ?? "");
    setLlmProvider(s.ai.llm_provider);
    setLlmBaseUrl(s.ai.llm_base_url ?? "");
    setLlmModel(s.ai.llm_model ?? "");
    setNetworkProxy(s.network_proxy ?? "");
    setYtdlpCookiesBrowser(s.ytdlp_cookies_browser ?? "");
    setYtdlpCookiesFile(s.ytdlp_cookies_file ?? "");
    setVideoMaxHeight(s.video_max_height);
    setDefaultMicMode(s.default_mic_mode);
    setDefaultMicLatency(s.default_mic_latency_ms);
    setLyricFont(s.lyric_font ?? "noto_sans");
    setAiScoringEnabled(s.ai_scoring_enabled ?? false);
    setRegionMode(s.region_mode ?? "global");
    setChinaShowYoutube(Boolean(s.china_show_youtube));
    setChinaShowNicokara(Boolean(s.china_show_nicokara));
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [settingsRes, statsRes, infoRes] = await Promise.all([
        api.getSettings(),
        api.getStorageStats(),
        api.getSystemInfo().catch(() => null),
      ]);
      applyPublicSettings(settingsRes);
      setStats(statsRes);
      if (infoRes) setSysInfo(infoRes);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load settings"
      );
    } finally {
      setLoading(false);
    }
  }, [applyPublicSettings]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handlePrune() {
    if (pruning) return;
    setPruning(true);
    try {
      const res = await api.pruneStorage();
      const updatedStats = await api.getStorageStats();
      setStats(updatedStats);
      showToast(
        `Pruned ${res.evicted_song_ids.length} song(s), freed ${formatBytes(
          res.freed_bytes
        )}`
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Failed to prune cache",
        "error"
      );
    } finally {
      setPruning(false);
    }
  }

  function handleApplyOpenCodeGoPreset() {
    setUseSharedKey(true);
    setStemsProvider("local");
    setAsrProvider("local");
    setLlmProvider("opencode_go");
    setLlmBaseUrl((prev) => prev.trim() || DEFAULT_OPENCODE_GO_BASE_URL);
    setLlmModel((prev) => prev.trim() || DEFAULT_OPENCODE_GO_MODEL);
    setTestResults({});
    showToast("OpenCode Go preset applied. Paste your key, then test and save.");
  }

  async function handleTestKey(
    role: ProviderRole,
    provider: string,
    keyValue: string,
    opts?: { baseUrl?: string; model?: string; hasSavedRoleKey?: boolean }
  ) {
    if (testingRole) return;
    const effectiveKey = !isMaskedOrEmpty(keyValue)
      ? keyValue.trim()
      : useSharedKey && !isMaskedOrEmpty(sharedKeyInput)
      ? sharedKeyInput.trim()
      : "";
    const canUseSavedOnServer =
      Boolean(opts?.hasSavedRoleKey) ||
      (useSharedKey && Boolean(publicSettings?.ai.has_shared_key));

    if (provider !== "local" && !effectiveKey && !canUseSavedOnServer) {
      setTestResults((prev) => ({
        ...prev,
        [role]: {
          ok: false,
          message: "Enter an API key above (or in the Shared Key box) to test.",
        },
      }));
      return;
    }

    setTestingRole(role);
    try {
      const res = await api.testProviderKey(
        provider,
        provider === "local" ? "" : effectiveKey,
        {
          baseUrl: opts?.baseUrl?.trim() || undefined,
          model: opts?.model?.trim() || undefined,
          role,
        }
      );
      setTestResults((prev) => ({
        ...prev,
        [role]: { ok: res.ok, message: res.message },
      }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [role]: {
          ok: false,
          message: err instanceof Error ? err.message : "Key test failed",
        },
      }));
    } finally {
      setTestingRole(null);
    }
  }

  async function handleSave() {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const aiPatch: Record<string, unknown> = {
        use_shared_key: useSharedKey,
        stems_provider: stemsProvider,
        asr_provider: asrProvider,
        asr_base_url: asrBaseUrl.trim(),
        llm_provider: llmProvider,
        llm_base_url: llmBaseUrl.trim(),
        llm_model: llmModel.trim(),
      };
      // Leave existing API keys untouched if input is blank or masked
      if (!isMaskedOrEmpty(sharedKeyInput)) {
        aiPatch.shared_api_key = sharedKeyInput.trim();
      }
      if (!isMaskedOrEmpty(stemsKeyInput)) {
        aiPatch.stems_api_key = stemsKeyInput.trim();
      }
      if (!isMaskedOrEmpty(asrKeyInput)) {
        aiPatch.asr_api_key = asrKeyInput.trim();
      }
      if (!isMaskedOrEmpty(llmKeyInput)) {
        aiPatch.llm_api_key = llmKeyInput.trim();
      }

      const updated = await api.updateSettings({
        storage: {
          cache_dir: cacheDir.trim() || "~/KaraokeLibrary",
          max_cache_gb: maxCacheGb,
        },
        ai: aiPatch,
        network_proxy: networkProxy.trim(),
        ytdlp_cookies_browser: ytdlpCookiesBrowser,
        ytdlp_cookies_file: ytdlpCookiesFile.trim(),
        video_max_height: videoMaxHeight,
        default_mic_mode: defaultMicMode,
        default_mic_latency_ms: defaultMicLatency,
        lyric_font: lyricFont,
        ai_scoring_enabled: aiScoringEnabled,
        region_mode: regionMode,
        china_show_youtube: chinaShowYoutube,
        china_show_nicokara: chinaShowNicokara,
      });

      applyPublicSettings(updated);
      setSharedKeyInput("");
      setStemsKeyInput("");
      setAsrKeyInput("");
      setLlmKeyInput("");
      const updatedStats = await api.getStorageStats();
      setStats(updatedStats);
      showToast("Settings saved");
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed to save settings";
      setError(msg);
      showToast(msg, "error");
    } finally {
      setSaving(false);
    }
  }

  // Storage bar math
  const quotaBytes =
    stats && stats.max_cache_gb > 0
      ? stats.max_cache_gb * 1024 * 1024 * 1024
      : stats
      ? Math.max(stats.used_bytes + stats.disk_free_bytes, 1)
      : 1;
  const pinnedPct = stats
    ? Math.min(100, (stats.pinned_bytes / quotaBytes) * 100)
    : 0;
  const evictablePct = stats
    ? Math.min(100 - pinnedPct, (stats.evictable_bytes / quotaBytes) * 100)
    : 0;

  return (
    <div className="relative z-0 min-h-screen bg-transparent text-ink">
      <AppHeader maxWidth="max-w-4xl" />

      {toast && (
        <div className="pointer-events-none fixed inset-x-0 top-20 z-50 mx-auto flex max-w-md justify-center px-4">
          <div
            className={`flex items-center gap-2 rounded-pill px-4 py-2 text-xs font-semibold ${
              toast.kind === "error"
                ? "border border-accent/30 bg-accent-wash text-ink shadow-soft"
                : "glass-pill text-ink"
            }`}
          >
            {toast.kind === "success" && (
              <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-sage text-ink">
                <Check className="h-3 w-3" aria-hidden="true" />
              </span>
            )}
            <span>{toast.message}</span>
          </div>
        </div>
      )}

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-4xl px-5 pb-32 pt-6 sm:px-8 sm:pt-10"
      >
        <header className="mb-6 flex flex-col gap-4 sm:mb-8 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <h1 className="text-[32px] font-bold leading-[1.1] tracking-[-0.025em] text-ink sm:text-[38px]">
              Studio settings
            </h1>
            <p className="mt-2 max-w-xl text-sm text-ink-3">
              Set your cache quota, cloud AI keys, and the audio defaults for
              your room.
            </p>
          </div>
          {sysInfo && (
            <div className="flex min-w-0 flex-col gap-1 rounded-card bg-paper-2/85 px-3.5 py-2.5 text-xs text-ink-3 shadow-soft sm:items-end">
              <p className="max-w-full truncate font-mono text-accent">
                {sysInfo.remote_url}
              </p>
              <p className="whitespace-nowrap">
                ffmpeg: {sysInfo.ffmpeg_available ? "OK" : "Missing"} · yt-dlp:{" "}
                {sysInfo.yt_dlp_available ? "OK" : "Missing"}
              </p>
            </div>
          )}
        </header>

        {error && (
          <div className="mb-4 flex items-center gap-2 rounded-card border border-accent/30 bg-accent-wash px-4 py-3 text-[13px] text-ink">
            <AlertCircle className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-16 text-sm text-ink-3">
            <Loader2 className="h-5 w-5 animate-spin text-accent" aria-hidden="true" />
            <span>Loading studio settings...</span>
          </div>
        ) : (
          <div className="space-y-6">
            {/* 1. Storage & smart cache */}
            <section className="rounded-card bg-paper-2/85 p-4 shadow-soft sm:p-6">
              <SectionHeading
                icon={<HardDrive className="h-4 w-4" aria-hidden="true" />}
                title="Storage & smart cache"
                description="Choose where your library lives and how much room it can use."
              />

              <div className="mt-5 grid gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="settings-cache-dir"
                    className="mb-1.5 block text-[13px] font-semibold text-ink-2"
                  >
                    Cache directory
                  </label>
                  <input
                    id="settings-cache-dir"
                    type="text"
                    value={cacheDir}
                    onChange={(e) => setCacheDir(e.target.value)}
                    className="field w-full font-mono"
                  />
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={scanningFolder}
                      onClick={async () => {
                        setScanningFolder(true);
                        setScanNotice(null);
                        try {
                          const res = await api.scanLibrary(cacheDir.trim() || undefined);
                          setScanNotice(
                            `Scanned ${res.scanned} ${res.scanned === 1 ? "track" : "tracks"} (${res.added} new, ${res.updated} updated).`
                          );
                        } catch (err) {
                          setScanNotice(
                            err instanceof Error ? err.message : "Could not scan folder."
                          );
                        } finally {
                          setScanningFolder(false);
                        }
                      }}
                      className="inline-flex h-8 items-center gap-1.5 rounded-pill border border-line bg-paper px-3 text-[12px] font-semibold text-ink-2 transition hover:border-line-strong hover:text-ink disabled:opacity-60"
                    >
                      {scanningFolder ? "Scanning…" : "Scan folder for tracks"}
                    </button>
                    {scanNotice && (
                      <span className="text-[12px] text-ink-3">{scanNotice}</span>
                    )}
                  </div>
                </div>

                <div>
                  <h3 className="mb-2 block text-[13px] font-semibold tracking-normal text-ink-2">
                    Smart cache quota
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    {QUOTA_PRESETS.map((preset) => {
                      const active = maxCacheGb === preset.gb;
                      return (
                        <button
                          key={preset.gb}
                          type="button"
                          onClick={() => setMaxCacheGb(preset.gb)}
                          aria-pressed={active}
                          className={`${pillClass(active)} px-3 py-1.5`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {stats && (
                <div className="mt-4 rounded-control bg-paper p-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <span className="text-[13px] font-semibold text-ink">
                      Used: {formatBytes(stats.used_bytes)}
                      {stats.max_cache_gb > 0
                        ? ` / ${stats.max_cache_gb} GB`
                        : " (Unlimited)"}
                    </span>
                    <span className="text-xs text-ink-3">
                      Mac free: {formatBytes(stats.disk_free_bytes)}
                    </span>
                  </div>

                  {/* Segmented disk usage bar */}
                  <div className="mt-3 flex h-2.5 w-full overflow-hidden rounded-full bg-line">
                    <div
                      className="h-full bg-accent transition-all duration-200"
                      style={{ width: `${pinnedPct}%` }}
                      title="Pinned favorites"
                    />
                    <div
                      className="h-full bg-accent-soft transition-all duration-200"
                      style={{ width: `${evictablePct}%` }}
                      title="Evictable cache"
                    />
                  </div>

                  <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-ink-3">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2 w-2 shrink-0 rounded-full bg-accent" />
                        Pinned favorites: {formatBytes(stats.pinned_bytes)} (
                        {stats.pinned_count})
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2 w-2 shrink-0 rounded-full border border-accent/30 bg-accent-soft" />
                        Evictable: {formatBytes(stats.evictable_bytes)}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => void handlePrune()}
                      disabled={pruning}
                      className="btn-glass-secondary shrink-0 self-start px-4 text-xs disabled:opacity-40 sm:self-auto"
                    >
                      {pruning ? (
                        <Loader2
                          className="h-3.5 w-3.5 animate-spin"
                          aria-hidden="true"
                        />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>Prune cache now</span>
                    </button>
                  </div>
                </div>
              )}
            </section>

            {/* 2. Hybrid AI providers */}
            <section className="rounded-card bg-paper-2/85 p-4 shadow-soft sm:p-6">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <SectionHeading
                  icon={<Sparkles className="h-4 w-4" aria-hidden="true" />}
                  title="Hybrid AI providers"
                  description="Pick a provider for each job. Local is free; cloud providers need an API key."
                />
                <button
                  type="button"
                  onClick={handleApplyOpenCodeGoPreset}
                  className="inline-flex min-h-11 shrink-0 items-center justify-center self-start rounded-pill border border-accent/30 bg-paper px-3.5 py-1.5 text-xs font-semibold text-ink transition duration-200 hover:bg-accent-wash active:scale-[0.98]"
                >
                  Apply OpenCode Go preset
                </button>
              </div>

              {/* One-key quick setup */}
              <div className="mt-5 space-y-3 rounded-card bg-paper p-4">
                <label className="flex cursor-pointer items-start justify-between gap-4">
                  <span className="min-w-0">
                    <span className="block text-[13px] font-semibold text-ink">
                      Use one shared API key across cloud providers
                    </span>
                    <span className="mt-0.5 block text-xs text-ink-3">
                      Paste your single key once instead of on every card.
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    checked={useSharedKey}
                    onChange={(e) => setUseSharedKey(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-accent"
                  />
                </label>

                {useSharedKey && (
                  <div className="space-y-2">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <input
                        type="password"
                        value={sharedKeyInput}
                        onChange={(e) => setSharedKeyInput(e.target.value)}
                        placeholder={
                          publicSettings?.ai.has_shared_key
                            ? `Saved (${publicSettings.ai.shared_api_key_masked || "***"}). Leave blank to keep`
                            : "Paste your OpenCode Go (oc_sk_...) or shared API key..."
                        }
                        autoComplete="off"
                        className="field min-w-0 flex-1 font-mono"
                      />
                      {publicSettings?.ai.has_shared_key && (
                        <span className="inline-flex max-w-full shrink-0 items-center self-start truncate rounded-pill bg-sage px-2.5 py-1 font-mono text-[11px] font-semibold text-ink sm:self-auto">
                          {publicSettings.ai.shared_api_key_masked || "***"}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                <p className="rounded-control border border-line bg-paper-2 px-3 py-2.5 text-xs leading-relaxed text-ink-2">
                  <strong className="font-semibold text-accent">OpenCode Go</strong>{" "}
                  is a text-LLM service (great for{" "}
                  <strong className="font-semibold text-ink">Smart furigana</strong>{" "}
                  and poetic kanji readings). Vocal stem separation and Whisper
                  word timing use audio models not hosted by OpenCode Go, so keep
                  those two on{" "}
                  <strong className="font-semibold text-ink">local</strong> (free
                  on your Mac). You only need your single OpenCode Go key.
                </p>
              </div>

              <div className="mt-4 space-y-4">
                <ProviderCard
                  title="Stem separation"
                  subtitle="Vocal and instrumental separation"
                  icon={<Cpu className="h-3.5 w-3.5 text-accent" />}
                  options={[
                    { value: "local", label: "Local" },
                    { value: "replicate", label: "Replicate" },
                    { value: "fal", label: "fal.ai" },
                  ]}
                  selected={stemsProvider}
                  onSelect={(v) =>
                    setStemsProvider(v as "local" | "replicate" | "fal")
                  }
                  hasKey={
                    (publicSettings?.ai.has_stems_key ?? false) ||
                    (useSharedKey && (publicSettings?.ai.has_shared_key ?? false))
                  }
                  maskedKey={
                    publicSettings?.ai.stems_api_key_masked ||
                    (useSharedKey
                      ? publicSettings?.ai.shared_api_key_masked ?? ""
                      : "")
                  }
                  usingSharedKey={useSharedKey && isMaskedOrEmpty(stemsKeyInput)}
                  keyInput={stemsKeyInput}
                  onKeyInputChange={setStemsKeyInput}
                  testing={testingRole === "stems"}
                  testResult={testResults.stems}
                  onTest={() =>
                    void handleTestKey("stems", stemsProvider, stemsKeyInput, {
                      hasSavedRoleKey: publicSettings?.ai.has_stems_key,
                    })
                  }
                />
  
                {/* Card 2: Word Timing ASR */}
                <ProviderCard
                  title="Word timing ASR"
                  subtitle="Forced alignment & syllable sweep"
                  icon={<Mic className="h-3.5 w-3.5 text-accent" />}
                  options={[
                    { value: "local", label: "Local" },
                    { value: "groq", label: "Groq" },
                    { value: "openai", label: "OpenAI" },
                  ]}
                  selected={asrProvider}
                  onSelect={(v) =>
                    setAsrProvider(
                      v as "local" | "groq" | "openai" | "openai_compat"
                    )
                  }
                  hasKey={
                    (publicSettings?.ai.has_asr_key ?? false) ||
                    (useSharedKey && (publicSettings?.ai.has_shared_key ?? false))
                  }
                  maskedKey={
                    publicSettings?.ai.asr_api_key_masked ||
                    (useSharedKey
                      ? publicSettings?.ai.shared_api_key_masked ?? ""
                      : "")
                  }
                  usingSharedKey={useSharedKey && isMaskedOrEmpty(asrKeyInput)}
                  keyInput={asrKeyInput}
                  onKeyInputChange={setAsrKeyInput}
                  testing={testingRole === "asr"}
                  testResult={testResults.asr}
                  onTest={() =>
                    void handleTestKey("asr", asrProvider, asrKeyInput, {
                      baseUrl: asrBaseUrl,
                      hasSavedRoleKey: publicSettings?.ai.has_asr_key,
                    })
                  }
                />
  
                {/* Card 3: Smart Furigana LLM */}
                <ProviderCard
                  title="Smart furigana LLM"
                  subtitle="Context-aware ruby & romaji"
                  icon={<KeyRound className="h-3.5 w-3.5 text-accent" />}
                  options={[
                    { value: "local", label: "Local" },
                    { value: "opencode_go", label: "OpenCode Go" },
                    { value: "gemini", label: "Gemini" },
                    { value: "openai", label: "OpenAI" },
                    { value: "openai_compat", label: "Custom URL" },
                  ]}
                  selected={llmProvider}
                  onSelect={(v) => {
                    const next = v as
                      | "local"
                      | "gemini"
                      | "openai"
                      | "opencode_go"
                      | "openai_compat";
                    setLlmProvider(next);
                    if (next === "opencode_go") {
                      setLlmBaseUrl((prev) =>
                        prev.trim() || DEFAULT_OPENCODE_GO_BASE_URL
                      );
                      setLlmModel((prev) =>
                        prev.trim() || DEFAULT_OPENCODE_GO_MODEL
                      );
                    }
                  }}
                  hasKey={
                    (publicSettings?.ai.has_llm_key ?? false) ||
                    (useSharedKey && (publicSettings?.ai.has_shared_key ?? false))
                  }
                  maskedKey={
                    publicSettings?.ai.llm_api_key_masked ||
                    (useSharedKey
                      ? publicSettings?.ai.shared_api_key_masked ?? ""
                      : "")
                  }
                  usingSharedKey={useSharedKey && isMaskedOrEmpty(llmKeyInput)}
                  keyInput={llmKeyInput}
                  onKeyInputChange={setLlmKeyInput}
                  showCustomEndpoint={
                    llmProvider === "opencode_go" ||
                    llmProvider === "openai_compat"
                  }
                  baseUrl={llmBaseUrl}
                  onBaseUrlChange={setLlmBaseUrl}
                  baseUrlPlaceholder={
                    llmProvider === "opencode_go"
                      ? DEFAULT_OPENCODE_GO_BASE_URL
                      : "https://your-endpoint/v1"
                  }
                  modelName={llmModel}
                  onModelNameChange={setLlmModel}
                  modelPlaceholder={
                    llmProvider === "opencode_go"
                      ? DEFAULT_OPENCODE_GO_MODEL
                      : "Model ID (optional)"
                  }
                  testing={testingRole === "llm"}
                  testResult={testResults.llm}
                  onTest={() =>
                    void handleTestKey("llm", llmProvider, llmKeyInput, {
                      baseUrl: llmBaseUrl,
                      model: llmModel,
                      hasSavedRoleKey: publicSettings?.ai.has_llm_key,
                    })
                  }
                />
              </div>
            </section>

            {/* 2.5 Network proxy */}
            <section className="rounded-card bg-paper-2/85 p-4 shadow-soft sm:p-6">
              <SectionHeading
                icon={<Globe className="h-4 w-4" aria-hidden="true" />}
                title="Network proxy"
                description="Used by YouTube search and downloads, lyrics lookup, and cloud AI key checks when your local VPN or proxy isn't routing terminal traffic automatically."
              />

              <div className="mt-5 flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  value={networkProxy}
                  onChange={(e) => setNetworkProxy(e.target.value)}
                  placeholder="http://127.0.0.1:7890 (leave blank for direct)"
                  className="field min-w-0 flex-1 font-mono"
                />
                <button
                  type="button"
                  disabled={testingProxy}
                  onClick={() => {
                    if (testingProxy) return;
                    setTestingProxy(true);
                    void api
                      .testProxy(networkProxy.trim())
                      .then((res) =>
                        setProxyTestResult({ ok: res.ok, message: res.message })
                      )
                      .catch((err) =>
                        setProxyTestResult({
                          ok: false,
                          message:
                            err instanceof Error
                              ? err.message
                              : "Proxy test failed",
                        })
                      )
                      .finally(() => setTestingProxy(false));
                  }}
                  className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-pill border border-line-strong bg-paper px-4 py-2 text-xs font-semibold text-ink transition duration-200 hover:bg-paper-3 active:scale-[0.98] disabled:opacity-40"
                >
                  {testingProxy ? (
                    <Loader2
                      className="h-3.5 w-3.5 animate-spin"
                      aria-hidden="true"
                    />
                  ) : null}
                  <span>Test YouTube</span>
                </button>
              </div>

              <div className="mt-3 flex flex-wrap gap-2">
                {[
                  { label: "7890 (Clash)", value: "http://127.0.0.1:7890" },
                  { label: "7897 (Verge)", value: "http://127.0.0.1:7897" },
                  { label: "1087 (Surge/V2Ray)", value: "http://127.0.0.1:1087" },
                  { label: "Direct (clear)", value: "" },
                ].map((preset) => {
                  const active = networkProxy.trim() === preset.value;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        setNetworkProxy(preset.value);
                        setProxyTestResult(null);
                      }}
                      aria-pressed={active}
                      className={`${pillClass(active)} px-3 py-1.5`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              {proxyTestResult && (
                <div
                  className={`mt-3 flex items-center gap-1.5 rounded-control border px-3 py-2 text-xs ${
                    proxyTestResult.ok
                      ? "border-sage bg-sage text-ink"
                      : "border-accent/30 bg-accent-wash text-ink"
                  }`}
                >
                  {proxyTestResult.ok ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <AlertCircle
                      className="h-3.5 w-3.5 shrink-0 text-accent"
                      aria-hidden="true"
                    />
                  )}
                  <span>{proxyTestResult.message}</span>
                </div>
              )}
            </section>

            {/* 2.55 Region & search sources */}
            <section className="rounded-card bg-paper-2/85 p-4 shadow-soft sm:p-6">
              <SectionHeading
                icon={<Globe className="h-4 w-4" aria-hidden="true" />}
                title="Region & search sources"
                description="Switch to China mode to use iTunes + Bilibili without a proxy and hide YouTube/Nicokara by default."
              />

              <div className="mt-5 space-y-4">
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      { id: "global", label: "🌐 Global" },
                      { id: "china", label: "🇨🇳 China" },
                    ] as const
                  ).map((opt) => {
                    const active = regionMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setRegionMode(opt.id);
                          if (opt.id === "china") {
                            setChinaShowYoutube(false);
                            setChinaShowNicokara(false);
                          }
                        }}
                        aria-pressed={active}
                        className={`${pillClass(active)} px-3.5 py-2`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>

                {regionMode === "china" ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="flex cursor-pointer items-center justify-between rounded-card bg-paper px-3.5 py-3 text-xs font-semibold text-ink">
                      <span>Show YouTube tab</span>
                      <input
                        type="checkbox"
                        checked={chinaShowYoutube}
                        onChange={(e) => setChinaShowYoutube(e.target.checked)}
                        className="h-4 w-4 accent-accent"
                      />
                    </label>
                    <label className="flex cursor-pointer items-center justify-between rounded-card bg-paper px-3.5 py-3 text-xs font-semibold text-ink">
                      <span>Show Nicokara tab</span>
                      <input
                        type="checkbox"
                        checked={chinaShowNicokara}
                        onChange={(e) => setChinaShowNicokara(e.target.checked)}
                        className="h-4 w-4 accent-accent"
                      />
                    </label>
                  </div>
                ) : null}
              </div>
            </section>

            {/* 2.6 YouTube cookies */}
            <section className="rounded-card bg-paper-2/85 p-4 shadow-soft sm:p-6">
              <SectionHeading
                icon={<KeyRound className="h-4 w-4" aria-hidden="true" />}
                title="YouTube cookies"
                description="Fixes “Sign in to confirm you’re not a bot” on flagged proxy/VPN IPs without touching your personal browser or Keychain."
              />

              <div className="mt-5 space-y-4">
                {/* Primary: Option 2 - cookies.txt upload / path */}
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="ytdlp-cookies-file"
                      className="block text-xs font-semibold text-ink"
                    >
                      cookies.txt file (recommended — use a throwaway account)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        ref={cookiesFileInputRef}
                        type="file"
                        accept=".txt,text/plain"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          e.target.value = "";
                          if (!file) return;
                          setCookiesUploading(true);
                          setCookiesStatus(null);
                          try {
                            const text = await file.text();
                            const res = await api.uploadCookiesFile(text);
                            setYtdlpCookiesFile(res.path);
                            setPublicSettings(res.settings);
                            setCookiesStatus({ ok: true, message: "Saved cookies.txt to UtaBox storage." });
                          } catch (err) {
                            setCookiesStatus({
                              ok: false,
                              message: err instanceof Error ? err.message : "Failed to save cookies.txt",
                            });
                          } finally {
                            setCookiesUploading(false);
                          }
                        }}
                      />
                      <button
                        type="button"
                        disabled={cookiesUploading}
                        onClick={() => cookiesFileInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 rounded-pill bg-paper px-3 py-1.5 text-xs font-semibold text-ink ring-1 ring-ink/10 transition hover:bg-paper-3 disabled:opacity-50"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        {cookiesUploading ? "Saving…" : "Upload cookies.txt"}
                      </button>
                      {ytdlpCookiesFile ? (
                        <button
                          type="button"
                          onClick={async () => {
                            setCookiesStatus(null);
                            try {
                              const res = await api.clearCookiesFile();
                              setYtdlpCookiesFile("");
                              setPublicSettings(res.settings);
                              setCookiesStatus({ ok: true, message: "Cleared cookies.txt." });
                            } catch (err) {
                              setCookiesStatus({
                                ok: false,
                                message: err instanceof Error ? err.message : "Failed to clear cookies.txt",
                              });
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded-pill px-2.5 py-1.5 text-xs font-semibold text-ink-3 transition hover:bg-paper hover:text-ink"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Clear
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <input
                    id="ytdlp-cookies-file"
                    type="text"
                    value={ytdlpCookiesFile}
                    onChange={(e) => setYtdlpCookiesFile(e.target.value)}
                    placeholder="Upload a cookies.txt file above, or paste a local path (e.g. ~/cookies.txt)"
                    className="field mt-2 w-full font-mono"
                  />
                </div>

                {/* Backup: Option 4 - Isolated sign-in window */}
                <div className="rounded-card bg-paper p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-ink">
                        Or sign in with an isolated window (backup)
                      </p>
                      <p className="mt-0.5 text-[11px] text-ink-3">
                        Opens a separate temporary browser profile — never reads your personal browser or Keychain.
                      </p>
                    </div>
                    {!ytSigninOpen ? (
                      <button
                        type="button"
                        disabled={ytSigninBusy}
                        onClick={async () => {
                          setYtSigninBusy(true);
                          setCookiesStatus(null);
                          try {
                            const res = await api.startYoutubeSignin();
                            setYtSigninOpen(true);
                            setCookiesStatus({
                              ok: true,
                              message: `Sign in to YouTube in the ${res.browser} window, then click “Save cookies”.`,
                            });
                          } catch (err) {
                            setCookiesStatus({
                              ok: false,
                              message: err instanceof Error ? err.message : "Could not open sign-in window",
                            });
                          } finally {
                            setYtSigninBusy(false);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 rounded-pill bg-accent-bright px-3 py-1.5 text-xs font-semibold text-ink transition hover:brightness-110 disabled:opacity-50"
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                        {ytSigninBusy ? "Opening…" : "Open sign-in window"}
                      </button>
                    ) : (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={ytSigninBusy}
                          onClick={async () => {
                            setYtSigninBusy(true);
                            setCookiesStatus(null);
                            try {
                              const res = await api.finishYoutubeSignin();
                              setYtSigninOpen(false);
                              setYtdlpCookiesFile(res.path);
                              setPublicSettings(res.settings);
                              setCookiesStatus({
                                ok: true,
                                message: `Saved ${res.cookie_count} YouTube cookies to ${res.path}.`,
                              });
                            } catch (err) {
                              setCookiesStatus({
                                ok: false,
                                message: err instanceof Error ? err.message : "Failed to save cookies",
                              });
                            } finally {
                              setYtSigninBusy(false);
                            }
                          }}
                          className="inline-flex items-center gap-1.5 rounded-pill bg-accent-bright px-3 py-1.5 text-xs font-semibold text-ink transition hover:brightness-110 disabled:opacity-50"
                        >
                          <Check className="h-3.5 w-3.5" />
                          {ytSigninBusy ? "Saving…" : "Save cookies"}
                        </button>
                        <button
                          type="button"
                          disabled={ytSigninBusy}
                          onClick={async () => {
                            await api.cancelYoutubeSignin().catch(() => {});
                            setYtSigninOpen(false);
                            setCookiesStatus(null);
                          }}
                          className="rounded-pill px-2.5 py-1.5 text-xs font-semibold text-ink-3 hover:bg-paper-2 hover:text-ink"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {cookiesStatus ? (
                  <p
                    className={`flex items-center gap-1.5 text-xs ${
                      cookiesStatus.ok ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                    }`}
                  >
                    {cookiesStatus.ok ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>{cookiesStatus.message}</span>
                  </p>
                ) : null}

                {/* Advanced fallback: local browser cookies */}
                <details className="rounded-card bg-paper/60 px-3.5 py-2.5">
                  <summary className="cursor-pointer text-xs font-semibold text-ink-2">
                    Advanced: read cookies from an existing local browser
                  </summary>
                  <div className="mt-3">
                    <div className="flex flex-wrap gap-2">
                      {(
                        [
                          { label: "None", value: "" },
                          { label: "Firefox", value: "firefox" },
                          { label: "Chrome", value: "chrome" },
                          { label: "Safari", value: "safari" },
                          { label: "Brave", value: "brave" },
                          { label: "Edge", value: "edge" },
                        ] as { label: string; value: YtDlpBrowser }[]
                      ).map((opt) => {
                        const active = ytdlpCookiesBrowser === opt.value;
                        return (
                          <button
                            key={opt.label}
                            type="button"
                            onClick={() => setYtdlpCookiesBrowser(opt.value)}
                            aria-pressed={active}
                            className={`${pillClass(active)} px-3 py-1.5`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                    <p className="mt-2 text-xs text-ink-soft">
                      Note: Chrome/Brave/Edge on macOS will trigger a Keychain prompt; Safari requires Full Disk Access.
                    </p>
                  </div>
                </details>
              </div>
            </section>

            {/* 3. Video & mic defaults */}
            <section className="rounded-card bg-paper-2/85 p-4 shadow-soft sm:p-6">
              <SectionHeading
                icon={<Video className="h-4 w-4" aria-hidden="true" />}
                title="Video & mic defaults"
                description="Set your lyric styling, video quality, and microphone starting point."
              />

              <div className="mt-5 space-y-5">
                <div className="rounded-card bg-paper p-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <h3 className="text-[13px] font-semibold text-ink">
                        AI scoring
                      </h3>
                      <p className="mt-1 text-xs leading-relaxed text-ink-3">
                        Pitch tracking and live score on the TV. Off by default
                        so songs load faster. Turning it on also runs the Stage
                        2 stems, pitch guide and word timing.
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="text-xs font-semibold text-ink-2">
                        {aiScoringEnabled ? "On" : "Off"}
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={aiScoringEnabled}
                        aria-label="AI scoring"
                        onClick={() =>
                          setAiScoringEnabled((prev) => !prev)
                        }
                        className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-pill"
                      >
                        <span
                          className={`relative flex h-6 w-11 items-center rounded-full border transition-colors duration-200 ${
                            aiScoringEnabled
                              ? "border-accent bg-accent"
                              : "border-line-strong bg-paper-3"
                          }`}
                        >
                          <span
                            className={`absolute h-5 w-5 rounded-full bg-white shadow-soft transition-transform duration-200 ${
                              aiScoringEnabled
                                ? "translate-x-[22px]"
                                : "translate-x-[2px]"
                            }`}
                          />
                        </span>
                      </button>
                    </div>
                  </div>
                </div>

                <div>
                  <h3 className="mb-2 block text-[13px] font-semibold tracking-normal text-ink-2">
                    Karaoke lyric font
                  </h3>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {LYRIC_FONT_PRESETS.map((preset) => {
                      const active = lyricFont === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => setLyricFont(preset.id)}
                          aria-pressed={active}
                          className={`karaoke-font-${preset.id} min-h-11 rounded-card border p-3 text-left transition duration-200 active:scale-[0.99] ${
                            active
                              ? "border-accent/30 bg-accent-wash"
                              : "border-line bg-paper hover:border-line-strong hover:bg-paper-3"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="text-[13px] font-semibold text-ink">
                              {preset.name}
                            </span>
                            <span
                              className={`shrink-0 rounded-pill px-2 py-0.5 text-[11px] font-semibold ${
                                active
                                  ? "bg-accent-soft text-accent"
                                  : "bg-paper-2 text-ink-3"
                              }`}
                            >
                              {preset.style}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-ink-3">{preset.desc}</p>
                        </button>
                      );
                    })}
                  </div>
                  <div
                    className={`karaoke-font-${lyricFont} mt-3 rounded-card bg-paper px-4 py-5 text-center`}
                  >
                    <p className="text-[11px] font-semibold text-ink-3">
                      Preview
                    </p>
                    <p className="mt-2 text-lg font-bold tracking-wide text-ink">
                      <span className="text-accent">沈むように</span>{" "}
                      <span className="text-accent">溶けて</span>ゆく · 晴天 · Live
                    </p>
                  </div>
                </div>

                <div className="grid gap-5 sm:grid-cols-2">
                  <div>
                    <h3 className="mb-2 block text-[13px] font-semibold tracking-normal text-ink-2">
                      Max video resolution
                    </h3>
                    <div className="grid grid-cols-2 gap-2">
                      {[720, 1080].map((height) => (
                        <button
                          key={height}
                          type="button"
                          onClick={() => setVideoMaxHeight(height)}
                          aria-pressed={videoMaxHeight === height}
                          className={`${pillClass(videoMaxHeight === height)} w-full px-3 py-2`}
                        >
                          {height}p
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <h3 className="mb-2 block text-[13px] font-semibold tracking-normal text-ink-2">
                      Default mic mode
                    </h3>
                    <div className="grid grid-cols-2 gap-2">
                      {[
                        { mode: "direct" as MicMode, label: "Direct USB mic" },
                        { mode: "mixer" as MicMode, label: "External mixer" },
                      ].map((item) => (
                        <button
                          key={item.mode}
                          type="button"
                          onClick={() => setDefaultMicMode(item.mode)}
                          aria-pressed={defaultMicMode === item.mode}
                          className={`${pillClass(defaultMicMode === item.mode)} w-full px-3 py-2`}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div>
                  <div className="mb-2 flex items-center justify-between gap-3">
                    <h3 className="text-[13px] font-semibold tracking-normal text-ink-2">
                      Default mic latency compensation
                    </h3>
                    <span className="font-mono text-xs font-semibold text-accent">
                      {defaultMicLatency} ms
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={500}
                    step={5}
                    value={defaultMicLatency}
                    onChange={(e) => setDefaultMicLatency(Number(e.target.value))}
                    className="w-full cursor-pointer accent-accent"
                    aria-label="Default Mic Latency"
                  />
                  <div className="mt-1 flex justify-between font-mono text-[11px] text-ink-3">
                    <span>0 ms</span>
                    <span>250 ms</span>
                    <span>500 ms</span>
                  </div>
                </div>
              </div>
            </section>

            {/* Floating Liquid Glass Save action bar */}
            <div className="glass-light sticky bottom-24 z-20 flex flex-col-reverse gap-3 rounded-card p-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5 sm:py-3.5">
              <p className="text-xs text-ink-2">
                Your changes apply to new songs and the TV player.
              </p>
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={saving}
                className="btn-glass-primary w-full px-5 text-[13px] disabled:opacity-50 sm:w-auto"
              >
                {saving ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Save className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{saving ? "Saving settings..." : "Save settings"}</span>
              </button>
            </div>
          </div>
        )}
      </main>

      <BottomNav />
    </div>
  );
}

interface ProviderCardProps {
  title: string;
  subtitle: string;
  icon: ReactNode;
  options: { value: string; label: string }[];
  selected: string;
  onSelect: (val: string) => void;
  hasKey: boolean;
  maskedKey: string;
  usingSharedKey?: boolean;
  keyInput: string;
  onKeyInputChange: (val: string) => void;
  showCustomEndpoint?: boolean;
  baseUrl?: string;
  onBaseUrlChange?: (val: string) => void;
  baseUrlPlaceholder?: string;
  modelName?: string;
  onModelNameChange?: (val: string) => void;
  modelPlaceholder?: string;
  testing: boolean;
  testResult?: KeyTestResult;
  onTest: () => void;
}

function SectionHeading({
  icon,
  title,
  description,
}: {
  icon: ReactNode;
  title: string;
  description?: string;
}) {
  return (
    <div className="flex min-w-0 flex-1 items-start gap-3 border-b border-line pb-3.5">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-accent-wash text-accent">
        {icon}
      </span>
      <div className="min-w-0">
        <h2 className="text-[17px] font-semibold leading-snug tracking-[-0.01em] text-ink">
          {title}
        </h2>
        {description && (
          <p className="mt-0.5 text-[13px] leading-snug text-ink-3">{description}</p>
        )}
      </div>
    </div>
  );
}

function pillClass(active: boolean): string {
  return `inline-flex min-h-11 items-center justify-center rounded-pill border text-xs font-semibold transition duration-200 active:scale-[0.97] ${
    active
      ? "border-accent/35 bg-accent-wash text-accent shadow-soft"
      : "border-line bg-paper-2/70 text-ink-2 hover:bg-paper-3 hover:text-ink"
  }`;
}

function ProviderCard({
  title,
  subtitle,
  icon,
  options,
  selected,
  onSelect,
  hasKey,
  maskedKey,
  usingSharedKey,
  keyInput,
  onKeyInputChange,
  showCustomEndpoint,
  baseUrl,
  onBaseUrlChange,
  baseUrlPlaceholder,
  modelName,
  onModelNameChange,
  modelPlaceholder,
  testing,
  testResult,
  onTest,
}: ProviderCardProps) {
  return (
    <div className="rounded-card bg-paper p-4">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-control bg-accent-wash text-accent">
            {icon}
          </span>
          <div className="min-w-0">
            <h3 className="text-[13px] font-semibold text-ink">{title}</h3>
            <p className="mt-0.5 text-xs text-ink-3">{subtitle}</p>
          </div>
        </div>

        {hasKey ? (
          <span className="inline-flex max-w-[60%] items-center truncate rounded-pill bg-sage px-2.5 py-1 font-mono text-[11px] font-semibold text-ink">
            Key: {maskedKey || "***"}
          </span>
        ) : (
          <span className="shrink-0 rounded-pill border border-line bg-paper-2 px-2.5 py-1 text-[11px] text-ink-3">
            No key saved
          </span>
        )}
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        {options.map((opt) => (
          <button
            key={opt.value}
            type="button"
            onClick={() => onSelect(opt.value)}
            aria-pressed={selected === opt.value}
            className={`min-w-[84px] flex-1 ${pillClass(selected === opt.value)} px-3 py-2`}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {showCustomEndpoint && (
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <input
            type="text"
            value={baseUrl ?? ""}
            onChange={(e) => onBaseUrlChange?.(e.target.value)}
            placeholder={baseUrlPlaceholder ?? "https://api.example.com/v1"}
            className="field w-full font-mono"
            aria-label={`${title} Base URL`}
          />
          <input
            type="text"
            value={modelName ?? ""}
            onChange={(e) => onModelNameChange?.(e.target.value)}
            placeholder={modelPlaceholder ?? "Model ID"}
            className="field w-full font-mono"
            aria-label={`${title} Model ID`}
          />
        </div>
      )}

      <div className="mt-3 flex items-center gap-2">
        <input
          type="password"
          value={keyInput}
          onChange={(e) => onKeyInputChange(e.target.value)}
          placeholder={
            usingSharedKey
              ? "Using shared API key (or override here)"
              : hasKey
              ? `Saved (${maskedKey || "***"}). Leave blank to keep`
              : selected === "local"
              ? "Optional for local mode"
              : "Paste API key..."
          }
          autoComplete="off"
          className="field min-w-0 flex-1 font-mono"
        />
        <button
          type="button"
          onClick={onTest}
          disabled={testing}
          className="btn-glass-secondary shrink-0 px-4 text-xs disabled:opacity-40"
        >
          {testing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : null}
          <span>Test key</span>
        </button>
      </div>

      {testResult && (
        <div
          className={`mt-3 flex items-center gap-1.5 rounded-control border px-3 py-2 text-xs ${
            testResult.ok
              ? "border-sage bg-sage text-ink"
              : "border-accent/30 bg-accent-wash text-ink"
          }`}
        >
          {testResult.ok ? (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <AlertCircle
              className="h-3.5 w-3.5 shrink-0 text-accent"
              aria-hidden="true"
            />
          )}
          <span>{testResult.message}</span>
        </div>
      )}
    </div>
  );
}

export default Settings;
