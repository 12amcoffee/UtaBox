import { Check, Copy, QrCode, Smartphone, Users, X } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import type { SystemInfo } from "../types";

export interface QrBadgeProps {
  mode?: "compact" | "large";
  systemInfo?: SystemInfo | null;
  connectedClients?: number;
  className?: string;
}

export function QrBadge({
  mode = "compact",
  systemInfo: externalInfo,
  connectedClients = 0,
  className = "",
}: QrBadgeProps) {
  const [fetchedInfo, setFetchedInfo] = useState<SystemInfo | null>(null);
  const [svgMarkup, setSvgMarkup] = useState<string>("");
  const [modalOpen, setModalOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const info = externalInfo ?? fetchedInfo;

  useEffect(() => {
    if (externalInfo !== undefined) {
      return;
    }
    let active = true;
    void api
      .getSystemInfo()
      .then((res) => {
        if (active) {
          setFetchedInfo(res);
        }
      })
      .catch(() => {
        // Fallback to window.location.origin
      });
    return () => {
      active = false;
    };
  }, [externalInfo]);

  const remoteUrl = useMemo(() => {
    const base = info?.remote_url?.trim() || window.location.origin;
    return `${base.replace(/\/+$/, "")}/remote`;
  }, [info?.remote_url]);

  const displayHost = useMemo(() => {
    return remoteUrl.replace(/^https?:\/\//, "");
  }, [remoteUrl]);

  useEffect(() => {
    let active = true;
    void QRCode.toString(remoteUrl, {
      type: "svg",
      margin: 1,
      width: mode === "large" ? 220 : 180,
      errorCorrectionLevel: "M",
      color: {
        dark: "#060912",
        light: "#ffffff",
      },
    })
      .then((svg) => {
        if (active) {
          setSvgMarkup(svg);
        }
      })
      .catch(() => {
        if (active) {
          setSvgMarkup("");
        }
      });

    return () => {
      active = false;
    };
  }, [remoteUrl, mode]);

  useEffect(() => {
    if (!modalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setModalOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [modalOpen]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(remoteUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures on non-HTTPS origins
    }
  };

  if (mode === "large") {
    return (
      <div
        className={`flex flex-col items-center rounded-2xl border border-white/15 bg-slate-900/75 p-5 text-center shadow-2xl backdrop-blur-xl ${className}`}
      >
        <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-sky-300">
          <Smartphone className="h-4 w-4" />
          Phone Denmoku Remote
        </div>

        <div className="flex h-44 w-44 items-center justify-center overflow-hidden rounded-2xl bg-white p-2.5 shadow-[0_0_32px_rgba(56,189,248,0.2)] sm:h-48 sm:w-48">
          {svgMarkup ? (
            <div
              className="h-full w-full [&>svg]:h-full [&>svg]:w-full"
              dangerouslySetInnerHTML={{ __html: svgMarkup }}
            />
          ) : (
            <QrCode className="h-16 w-16 animate-pulse text-slate-400" />
          )}
        </div>

        <p className="mt-3 text-xs text-slate-300">
          Scan with your phone camera on the same Wi-Fi
        </p>

        <div className="mt-2.5 flex max-w-full items-center gap-2 rounded-xl border border-white/10 bg-slate-950/80 px-3 py-1.5">
          <a
            href={remoteUrl}
            target="_blank"
            rel="noreferrer"
            className="truncate font-mono text-xs text-sky-300 hover:text-sky-200 hover:underline"
          >
            {displayHost}
          </a>
          <button
            type="button"
            onClick={handleCopy}
            title="Copy Remote URL"
            className="shrink-0 rounded-md p-1 text-slate-400 transition hover:bg-white/10 hover:text-white"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
          </button>
        </div>

        {connectedClients > 0 ? (
          <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
            <Users className="h-3 w-3" />
            {connectedClients} {connectedClients === 1 ? "device" : "devices"} connected
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setModalOpen(true)}
        title="Click to enlarge Remote QR code"
        className={`group flex items-center gap-2.5 rounded-2xl border border-white/15 bg-slate-950/75 p-2 pr-3 text-left shadow-lg backdrop-blur-md transition hover:border-sky-400/50 hover:bg-slate-900/85 ${className}`}
      >
        <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white p-1 shadow-sm">
          {svgMarkup ? (
            <div
              className="h-full w-full [&>svg]:h-full [&>svg]:w-full"
              dangerouslySetInnerHTML={{ __html: svgMarkup }}
            />
          ) : (
            <QrCode className="h-6 w-6 text-slate-700" />
          )}
        </div>

        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-sky-300">
            <span>Phone Remote</span>
            <span className="inline-flex items-center gap-0.5 rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] font-bold text-white">
              <Users className="h-2.5 w-2.5 text-emerald-400" />
              {connectedClients}
            </span>
          </div>
          <div className="max-w-[140px] truncate font-mono text-[11px] text-slate-200 group-hover:text-white">
            {displayHost}
          </div>
        </div>
      </button>

      {modalOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
          onClick={() => setModalOpen(false)}
        >
          <div
            className="relative w-full max-w-sm rounded-3xl border border-white/15 bg-slate-900/95 p-6 text-center shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              aria-label="Close QR modal"
              className="absolute right-4 top-4 rounded-full p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>

            <div className="mb-1 inline-flex items-center gap-2 rounded-full border border-sky-400/30 bg-sky-500/10 px-3 py-1 text-xs font-semibold text-sky-300">
              <Smartphone className="h-3.5 w-3.5" />
              Scan to Control TV
            </div>
            <h3 className="mt-2 text-lg font-bold text-white">Phone Denmoku Remote</h3>
            <p className="mt-1 text-xs text-slate-400">
              Connect your phone to the same Wi-Fi and scan below to search &amp; control playback.
            </p>

            <div className="mx-auto mt-5 flex h-56 w-56 items-center justify-center overflow-hidden rounded-2xl bg-white p-3 shadow-[0_0_40px_rgba(56,189,248,0.25)]">
              {svgMarkup ? (
                <div
                  className="h-full w-full [&>svg]:h-full [&>svg]:w-full"
                  dangerouslySetInnerHTML={{ __html: svgMarkup }}
                />
              ) : (
                <QrCode className="h-20 w-20 text-slate-400" />
              )}
            </div>

            <div className="mt-5 flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-slate-950/90 px-3.5 py-2">
              <span className="truncate font-mono text-xs text-sky-300">{remoteUrl}</span>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 text-xs font-medium text-white transition hover:bg-white/20"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copy
                  </>
                )}
              </button>
            </div>

            <div className="mt-3 text-xs text-slate-400">
              Connected clients:{" "}
              <span className="font-semibold text-emerald-300">{connectedClients}</span>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

export default QrBadge;
