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
        dark: "#000000",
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
        className={`flex flex-col items-center rounded-card border border-line bg-paper-2 p-5 text-center shadow-soft sm:p-6 ${className}`}
      >
        <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-accent">
          <Smartphone className="h-4 w-4" aria-hidden="true" />
          Phone Denmoku remote
        </div>

        <div className="flex h-44 w-44 items-center justify-center overflow-hidden rounded-card border border-line bg-white p-2.5 sm:h-48 sm:w-48">
          {svgMarkup ? (
            <div
              className="h-full w-full [&>svg]:h-full [&>svg]:w-full"
              dangerouslySetInnerHTML={{ __html: svgMarkup }}
            />
          ) : (
            <QrCode className="h-16 w-16 animate-pulse text-ink-3" aria-hidden="true" />
          )}
        </div>

        <p className="mt-3 text-xs text-ink-3">
          Scan with your phone camera on the same Wi-Fi
        </p>

        <div className="mt-3 flex max-w-full items-center gap-2 rounded-control border border-line bg-white px-3 py-1.5">
          <a
            href={remoteUrl}
            target="_blank"
            rel="noreferrer"
            className="truncate font-mono text-xs text-accent transition-colors duration-200 hover:text-accent-strong hover:underline"
          >
            {displayHost}
          </a>
          <button
            type="button"
            onClick={handleCopy}
            title="Copy Remote URL"
            aria-label="Copy remote URL"
            className="shrink-0 rounded-control p-1 text-ink-3 transition-colors duration-200 hover:bg-paper-2 hover:text-ink"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-ink" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </div>

        {connectedClients > 0 ? (
          <div className="mt-3 inline-flex items-center gap-1.5 rounded-pill bg-sage px-2.5 py-1 text-[11px] font-medium text-ink">
            <Users className="h-3 w-3" aria-hidden="true" />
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
        title="Click to enlarge the remote QR code"
        className={`group flex items-center gap-2.5 rounded-card border border-line bg-white p-2 pr-3 text-left shadow-soft transition duration-200 ease-brand hover:border-line-strong hover:bg-paper-2 ${className}`}
      >
        <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-control border border-line bg-white p-1">
          {svgMarkup ? (
            <div
              className="h-full w-full [&>svg]:h-full [&>svg]:w-full"
              dangerouslySetInnerHTML={{ __html: svgMarkup }}
            />
          ) : (
            <QrCode className="h-6 w-6 text-ink-3" aria-hidden="true" />
          )}
        </div>

        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-accent">
            <span>Phone remote</span>
            <span className="inline-flex items-center gap-0.5 rounded-full bg-paper-2 px-1.5 py-0.5 text-[11px] font-bold text-ink">
              <Users className="h-2.5 w-2.5 text-ink-3" aria-hidden="true" />
              {connectedClients}
            </span>
          </div>
          <div className="max-w-[140px] truncate font-mono text-[11px] text-ink-2 group-hover:text-ink">
            {displayHost}
          </div>
        </div>
      </button>

      {modalOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-night/60 p-4"
          onClick={() => setModalOpen(false)}
        >
          <div
            className="relative max-h-full w-full max-w-sm overflow-y-auto rounded-card border border-line bg-paper p-6 text-center shadow-soft"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              aria-label="Close QR modal"
              className="absolute right-4 top-4 rounded-full p-1.5 text-ink-3 transition-colors duration-200 hover:bg-paper-2 hover:text-ink"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>

            <div className="mb-1 inline-flex items-center gap-2 rounded-full border border-accent/30 bg-accent-wash px-3 py-1 text-xs font-semibold text-ink">
              <Smartphone className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
              Scan to control TV
            </div>
            <h3 className="mt-2 text-[17px] font-bold tracking-[-0.01em] text-ink">
              Phone Denmoku remote
            </h3>
            <p className="mt-1 text-sm text-ink-3">
              Connect your phone to the same Wi-Fi and scan below to search &amp; control playback.
            </p>

            <div className="mx-auto mt-5 flex h-56 w-56 items-center justify-center overflow-hidden rounded-card border border-line bg-white p-3">
              {svgMarkup ? (
                <div
                  className="h-full w-full [&>svg]:h-full [&>svg]:w-full"
                  dangerouslySetInnerHTML={{ __html: svgMarkup }}
                />
              ) : (
                <QrCode className="h-20 w-20 animate-pulse text-ink-3" aria-hidden="true" />
              )}
            </div>

            <div className="mt-5 flex items-center justify-center gap-2 rounded-control border border-line bg-paper-2 px-3.5 py-2">
              <span className="min-w-0 truncate font-mono text-xs text-accent">{remoteUrl}</span>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex shrink-0 items-center gap-1 rounded-control bg-accent px-2.5 py-1.5 text-xs font-semibold text-white transition-colors duration-200 hover:bg-accent-strong"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    Copy
                  </>
                )}
              </button>
            </div>

            <div className="mt-3 text-xs text-ink-3">
              Connected clients:{" "}
              <span className="font-semibold text-ink">{connectedClients}</span>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

export default QrBadge;
