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
  Video,
} from "lucide-react";
import { BottomNav } from "../components/BottomNav";
import { api } from "../lib/api";
import type {
  LyricFont,
  MicMode,
  PublicSettings,
  StorageStats,
  SystemInfo,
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

  const [videoMaxHeight, setVideoMaxHeight] = useState<number>(1080);
  const [defaultMicMode, setDefaultMicMode] = useState<MicMode>("direct");
  const [defaultMicLatency, setDefaultMicLatency] = useState<number>(0);
  const [lyricFont, setLyricFont] = useState<LyricFont>("noto_sans");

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
    setVideoMaxHeight(s.video_max_height);
    setDefaultMicMode(s.default_mic_mode);
    setDefaultMicLatency(s.default_mic_latency_ms);
    setLyricFont(s.lyric_font ?? "noto_sans");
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
    showToast("OpenCode Go preset applied — paste your key, Test Key & Save!");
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
        video_max_height: videoMaxHeight,
        default_mic_mode: defaultMicMode,
        default_mic_latency_ms: defaultMicLatency,
        lyric_font: lyricFont,
      });

      applyPublicSettings(updated);
      setSharedKeyInput("");
      setStemsKeyInput("");
      setAsrKeyInput("");
      setLlmKeyInput("");
      const updatedStats = await api.getStorageStats();
      setStats(updatedStats);
      showToast("Settings saved!");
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
    <div className="min-h-screen bg-[#0b0b0c] text-slate-100">
      <div className="pointer-events-none fixed inset-x-0 top-0 h-56 bg-[radial-gradient(ellipse_at_top,_rgba(56,189,248,0.12),_transparent_70%)]" />

      {toast && (
        <div className="fixed inset-x-0 top-3 z-50 mx-auto flex max-w-md justify-center px-4">
          <div
            className={`flex items-center gap-2 rounded-full border px-4 py-2 text-xs font-semibold shadow-xl backdrop-blur-xl ${
              toast.kind === "error"
                ? "border-rose-400/40 bg-rose-950/90 text-rose-200"
                : "border-accent/40 bg-[#151517]/95 text-accent"
            }`}
          >
            {toast.kind === "success" && <Check className="h-3.5 w-3.5" />}
            <span>{toast.message}</span>
          </div>
        </div>
      )}

      <main className="relative mx-auto max-w-lg space-y-4 px-3.5 pb-28 pt-4">
        <header className="flex items-center justify-between">
          <div>
            <h1 className="text-lg font-bold tracking-tight text-white">
              Studio Settings
            </h1>
            <p className="text-xs text-slate-400">
              Smart cache quota, hybrid AI keys & audio defaults
            </p>
          </div>
          {sysInfo && (
            <div className="text-right text-[10px] text-slate-400">
              <p className="font-mono text-accent">{sysInfo.remote_url}</p>
              <p>
                ffmpeg: {sysInfo.ffmpeg_available ? "OK" : "Missing"} · yt-dlp:{" "}
                {sysInfo.yt_dlp_available ? "OK" : "Missing"}
              </p>
            </div>
          )}
        </header>

        {error && (
          <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
            <span>{error}</span>
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-16 text-xs text-slate-400">
            <Loader2 className="h-5 w-5 animate-spin text-accent" />
            <span>Loading studio settings...</span>
          </div>
        ) : (
          <>
            {/* 1. Storage & Smart Cache */}
            <section className="space-y-3 rounded-3xl border border-white/10 bg-[#151517]/80 p-4 backdrop-blur-xl">
              <div className="flex items-center gap-2">
                <HardDrive className="h-4 w-4 text-accent" />
                <h2 className="text-sm font-bold text-white">
                  Storage & Smart Cache
                </h2>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Cache Directory
                </label>
                <input
                  type="text"
                  value={cacheDir}
                  onChange={(e) => setCacheDir(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-[#0b0b0c]/90 px-3 py-2 font-mono text-xs text-white outline-none focus:border-accent/60"
                />
              </div>

              <div>
                <span className="mb-1.5 block text-xs font-medium text-slate-300">
                  Smart Cache Quota
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {QUOTA_PRESETS.map((preset) => {
                    const active = maxCacheGb === preset.gb;
                    return (
                      <button
                        key={preset.gb}
                        type="button"
                        onClick={() => setMaxCacheGb(preset.gb)}
                        className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                          active
                            ? "bg-accent text-slate-950 shadow"
                            : "border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10"
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {stats && (
                <div className="rounded-2xl border border-white/10 bg-[#0b0b0c]/75 p-3">
                  <div className="mb-2 flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-200">
                      Used: {formatBytes(stats.used_bytes)}
                      {stats.max_cache_gb > 0
                        ? ` / ${stats.max_cache_gb} GB`
                        : " (Unlimited)"}
                    </span>
                    <span className="text-[11px] text-slate-400">
                      Mac free: {formatBytes(stats.disk_free_bytes)}
                    </span>
                  </div>

                  {/* Segmented disk usage bar */}
                  <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full bg-accent transition-all"
                      style={{ width: `${pinnedPct}%` }}
                      title="Pinned favorites"
                    />
                    <div
                      className="h-full bg-accent transition-all"
                      style={{ width: `${evictablePct}%` }}
                      title="Evictable cache"
                    />
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                    <div className="flex items-center gap-3">
                      <span className="inline-flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-accent" />
                        Pinned favorites: {formatBytes(stats.pinned_bytes)} (
                        {stats.pinned_count})
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-accent" />
                        Evictable: {formatBytes(stats.evictable_bytes)}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => void handlePrune()}
                      disabled={pruning}
                      className="inline-flex items-center gap-1 rounded-xl border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] font-semibold text-slate-200 transition hover:bg-white/10 disabled:opacity-40"
                    >
                      {pruning ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Trash2 className="h-3 w-3" />
                      )}
                      <span>Prune Cache Now</span>
                    </button>
                  </div>
                </div>
              )}
            </section>

            {/* 2. Pluggable Hybrid AI Providers */}
            <section className="space-y-3 rounded-3xl border border-white/10 bg-[#151517]/80 p-4 backdrop-blur-xl">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-accent" />
                  <h2 className="text-sm font-bold text-white">
                    Pluggable Hybrid AI Providers
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={handleApplyOpenCodeGoPreset}
                  className="rounded-xl border border-accent/40 bg-accent/15 px-2.5 py-1 text-[11px] font-semibold text-accent transition hover:bg-accent/25"
                >
                  Apply OpenCode Go Preset
                </button>
              </div>

              {/* One-Key Quick Setup */}
              <div className="space-y-2.5 rounded-2xl border border-accent/25 bg-[#0b0b0c]/85 p-3">
                <label className="flex cursor-pointer items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold text-white">
                      Use one shared API key across cloud providers
                    </p>
                    <p className="text-[11px] text-slate-400">
                      Paste your single key once instead of per card
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={useSharedKey}
                    onChange={(e) => setUseSharedKey(e.target.checked)}
                    className="h-4 w-4 rounded accent-accent"
                  />
                </label>

                {useSharedKey && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <input
                        type="password"
                        value={sharedKeyInput}
                        onChange={(e) => setSharedKeyInput(e.target.value)}
                        placeholder={
                          publicSettings?.ai.has_shared_key
                            ? `Saved (${publicSettings.ai.shared_api_key_masked || "***"}) — leave blank to keep`
                            : "Paste your OpenCode Go (oc_sk_...) or shared API key..."
                        }
                        autoComplete="off"
                        className="min-w-0 flex-1 rounded-xl border border-white/10 bg-[#151517] px-3 py-2 text-xs text-white placeholder-slate-500 outline-none focus:border-accent/60"
                      />
                      {publicSettings?.ai.has_shared_key && (
                        <span className="shrink-0 rounded-full border border-emerald-400/30 bg-emerald-400/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
                          {publicSettings.ai.shared_api_key_masked || "***"}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                <p className="rounded-xl border border-white/5 bg-white/[0.03] px-2.5 py-2 text-[11px] leading-relaxed text-slate-300">
                  <strong className="text-accent">OpenCode Go</strong> is a
                  text-LLM service (great for{" "}
                  <strong className="text-white">Smart Furigana</strong> &amp;
                  poetic kanji readings). Vocal Stem Separation and Whisper Word
                  Timing use audio models not hosted by OpenCode Go, so keep
                  those two on <strong className="text-white">Local</strong>{" "}
                  (free on your Mac) — you only need your single OpenCode Go key.
                </p>
              </div>

              {/* Card 1: Stem Separation */}
              <ProviderCard
                title="Stem Separation"
                subtitle="Phase 3 vocal/instrumental isolation"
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
                title="Word Timing ASR"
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
                title="Smart Furigana LLM"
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
            </section>

            {/* 2.5 Network Proxy (YouTube & Cloud AI) */}
            <section className="space-y-3 rounded-3xl border border-white/10 bg-[#151517]/80 p-4 backdrop-blur-xl">
              <div className="flex items-center gap-2">
                <Globe className="h-4 w-4 text-accent" />
                <h2 className="text-sm font-bold text-white">
                  Network Proxy (YouTube &amp; Cloud AI)
                </h2>
              </div>

              <p className="text-[11px] leading-relaxed text-slate-400">
                Used by YouTube search/downloads, lyrics lookup, and Cloud AI
                key checks when your local VPN/proxy isn&apos;t routing Terminal
                traffic automatically.
              </p>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={networkProxy}
                  onChange={(e) => setNetworkProxy(e.target.value)}
                  placeholder="http://127.0.0.1:7890 (leave blank for direct)"
                  className="min-w-0 flex-1 rounded-xl border border-white/10 bg-[#0b0b0c]/90 px-3 py-2 font-mono text-xs text-white placeholder-slate-500 outline-none focus:border-accent/60"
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
                  className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:bg-white/10 disabled:opacity-40"
                >
                  {testingProxy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : null}
                  <span>Test YouTube</span>
                </button>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {[
                  { label: "7890 (Clash)", value: "http://127.0.0.1:7890" },
                  { label: "7897 (Verge)", value: "http://127.0.0.1:7897" },
                  { label: "1087 (Surge/V2Ray)", value: "http://127.0.0.1:1087" },
                  { label: "Direct (Clear)", value: "" },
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
                      className={`rounded-xl px-2.5 py-1 text-[11px] font-semibold transition ${
                        active
                          ? "bg-accent text-slate-950"
                          : "border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10"
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              {proxyTestResult && (
                <div
                  className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] ${
                    proxyTestResult.ok
                      ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-300"
                      : "border-rose-400/30 bg-rose-500/10 text-rose-300"
                  }`}
                >
                  {proxyTestResult.ok ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>{proxyTestResult.message}</span>
                </div>
              )}
            </section>

            {/* 3. Video & Mic Defaults */}
            <section className="space-y-3 rounded-3xl border border-white/10 bg-[#151517]/80 p-4 backdrop-blur-xl">
              <div className="flex items-center gap-2">
                <Video className="h-4 w-4 text-accent" />
                <h2 className="text-sm font-bold text-white">
                  Video & Mic Defaults
                </h2>
              </div>

              <div>
                <span className="mb-1.5 block text-xs font-medium text-slate-300">
                  Karaoke Lyric Font
                </span>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {LYRIC_FONT_PRESETS.map((preset) => {
                    const active = lyricFont === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => setLyricFont(preset.id)}
                        className={`karaoke-font-${preset.id} rounded-2xl border p-2.5 text-left transition ${
                          active
                            ? "border-accent bg-accent/15 text-white shadow"
                            : "border-white/10 bg-[#0b0b0c]/75 text-slate-300 hover:bg-white/5"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-white">
                            {preset.name}
                          </span>
                          <span
                            className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              active
                                ? "bg-accent text-slate-950"
                                : "bg-white/10 text-slate-300"
                            }`}
                          >
                            {preset.style}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-slate-400">
                          {preset.desc}
                        </p>
                      </button>
                    );
                  })}
                </div>
                <div
                  className={`karaoke-font-${lyricFont} mt-2.5 rounded-2xl border border-white/10 bg-[#0b0b0c] px-3 py-3 text-center`}
                >
                  <p className="karaoke-stroke text-lg font-extrabold tracking-wide text-white">
                    <span className="text-accent">沈むように</span>{" "}
                    <span className="text-accent">溶けて</span>ゆく · 晴天 · Live
                  </p>
                </div>
              </div>

              <div>
                <span className="mb-1.5 block text-xs font-medium text-slate-300">
                  Max Video Resolution
                </span>
                <div className="grid grid-cols-2 gap-2">
                  {[720, 1080].map((height) => (
                    <button
                      key={height}
                      type="button"
                      onClick={() => setVideoMaxHeight(height)}
                      className={`rounded-xl py-2 text-xs font-semibold transition ${
                        videoMaxHeight === height
                          ? "bg-accent text-slate-950 shadow"
                          : "border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10"
                      }`}
                    >
                      {height}p
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className="mb-1.5 block text-xs font-medium text-slate-300">
                  Default Mic Mode
                </span>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { mode: "direct" as MicMode, label: "Direct USB Mic" },
                    { mode: "mixer" as MicMode, label: "External Mixer" },
                  ].map((item) => (
                    <button
                      key={item.mode}
                      type="button"
                      onClick={() => setDefaultMicMode(item.mode)}
                      className={`rounded-xl py-2 text-xs font-semibold transition ${
                        defaultMicMode === item.mode
                          ? "bg-accent text-slate-950 shadow"
                          : "border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10"
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-300">
                    Default Mic Latency Compensation
                  </span>
                  <span className="font-mono font-bold text-accent">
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
                  className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-slate-800 accent-accent"
                  aria-label="Default Mic Latency"
                />
                <div className="mt-1 flex justify-between font-mono text-[10px] text-slate-500">
                  <span>0 ms</span>
                  <span>250 ms</span>
                  <span>500 ms</span>
                </div>
              </div>
            </section>

            {/* Save Button */}
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-accent py-3.5 text-sm font-bold text-slate-950  transition hover:brightness-110 active:scale-[0.99] disabled:opacity-50"
            >
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Save className="h-4 w-4" />
              )}
              <span>{saving ? "Saving Settings..." : "Save Settings"}</span>
            </button>
          </>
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
    <div className="rounded-2xl border border-white/10 bg-[#0b0b0c]/75 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          {icon}
          <div>
            <p className="text-xs font-bold text-white">{title}</p>
            <p className="text-[11px] text-slate-400">{subtitle}</p>
          </div>
        </div>

        {hasKey ? (
          <span className="rounded-full border border-emerald-400/30 bg-emerald-400/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
            Key: {maskedKey || "***"}
          </span>
        ) : (
          <span className="rounded-full bg-white/5 px-2 py-0.5 text-[10px] text-slate-400">
            No key saved
          </span>
        )}
      </div>

      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {options.map((opt) => (
          <button
            key={opt.value}
            type="button"
            onClick={() => onSelect(opt.value)}
            className={`min-w-[84px] flex-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold transition ${
              selected === opt.value
                ? "bg-accent text-slate-950"
                : "border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10"
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {showCustomEndpoint && (
        <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <input
            type="text"
            value={baseUrl ?? ""}
            onChange={(e) => onBaseUrlChange?.(e.target.value)}
            placeholder={baseUrlPlaceholder ?? "https://api.example.com/v1"}
            className="w-full rounded-xl border border-white/10 bg-[#151517] px-3 py-1.5 font-mono text-[11px] text-white placeholder-slate-500 outline-none focus:border-accent/60"
            aria-label={`${title} Base URL`}
          />
          <input
            type="text"
            value={modelName ?? ""}
            onChange={(e) => onModelNameChange?.(e.target.value)}
            placeholder={modelPlaceholder ?? "Model ID"}
            className="w-full rounded-xl border border-white/10 bg-[#151517] px-3 py-1.5 font-mono text-[11px] text-white placeholder-slate-500 outline-none focus:border-accent/60"
            aria-label={`${title} Model ID`}
          />
        </div>
      )}

      <div className="mt-2.5 flex items-center gap-2">
        <input
          type="password"
          value={keyInput}
          onChange={(e) => onKeyInputChange(e.target.value)}
          placeholder={
            usingSharedKey
              ? "Using shared API key (or override here)"
              : hasKey
              ? `Saved (${maskedKey || "***"}) — leave blank to keep`
              : selected === "local"
              ? "Optional for local mode"
              : "Paste API key..."
          }
          autoComplete="off"
          className="min-w-0 flex-1 rounded-xl border border-white/10 bg-[#151517] px-3 py-2 text-xs text-white placeholder-slate-500 outline-none focus:border-accent/60"
        />
        <button
          type="button"
          onClick={onTest}
          disabled={testing}
          className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:bg-white/10 disabled:opacity-40"
        >
          {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
          <span>Test Key</span>
        </button>
      </div>

      {testResult && (
        <div
          className={`mt-2 flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] ${
            testResult.ok
              ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-300"
              : "border-rose-400/30 bg-rose-500/10 text-rose-300"
          }`}
        >
          {testResult.ok ? (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          )}
          <span>{testResult.message}</span>
        </div>
      )}
    </div>
  );
}
export default Settings;
