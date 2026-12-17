import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Moon, Power, Sun } from "lucide-react";
import { api } from "../lib/api";
import { useTheme } from "../lib/theme";

interface AppHeaderProps {
  /** Match the page content width so the wordmark and page line stay on one edge. */
  maxWidth?: string;
  /** Deprecated: top navigation links are now always omitted in favor of BottomNav. */
  hideNav?: boolean;
}

/** Shared masthead for the four pages that sit outside the TV stage. */
export function AppHeader({ maxWidth = "max-w-5xl" }: AppHeaderProps) {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === "dark";
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [quitting, setQuitting] = useState(false);
  const [stopped, setStopped] = useState(false);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!confirmOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setConfirmOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setConfirmOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [confirmOpen]);

  const handleQuitServer = async () => {
    if (quitting || stopped) return;
    setQuitting(true);
    try {
      await api.quitServer();
      setStopped(true);
      setConfirmOpen(false);
    } catch {
      // Server may close the connection immediately on exit
      setStopped(true);
      setConfirmOpen(false);
    } finally {
      setQuitting(false);
    }
  };

  return (
    <header className="glass-bar sticky top-0 z-30">
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>
      <div
        className={`mx-auto flex h-16 items-center justify-between gap-3 px-5 sm:px-8 ${maxWidth}`}
      >
        <Link
          to="/"
          aria-label="UtaBox home"
          className="flex shrink-0 items-center gap-2.5 rounded-control"
        >
          <img
            src="/logo.svg"
            alt=""
            className="h-8 w-8 shrink-0 rounded-control object-cover shadow-soft"
          />
          <span className="text-[17px] font-semibold tracking-[-0.02em] text-ink">
            UtaBox
          </span>
        </Link>

        <div className="flex items-center gap-2">
          <div ref={popoverRef} className="relative">
            <button
              type="button"
              disabled={quitting || stopped}
              onClick={() => setConfirmOpen((prev) => !prev)}
              aria-expanded={confirmOpen}
              aria-label={stopped ? "Server stopped" : "Quit server"}
              title={stopped ? "Server stopped" : "Quit server"}
              className={`inline-flex h-9 items-center gap-1.5 rounded-full border border-line bg-paper-2/80 px-3 text-[12px] font-semibold transition duration-200 ease-brand hover:border-line-strong active:scale-95 disabled:opacity-60 ${
                stopped ? "text-ink-3" : "text-ink-2 hover:text-ink"
              }`}
            >
              <Power className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">{stopped ? "Stopped" : "Quit"}</span>
            </button>

            {confirmOpen ? (
              <div
                role="dialog"
                aria-label="Confirm server shutdown"
                className="absolute right-0 top-full z-40 mt-2 w-56 rounded-card border border-line bg-paper-2/95 p-3 shadow-soft backdrop-blur-xl"
              >
                <p className="text-[12px] font-semibold text-ink">Stop UtaBox server?</p>
                <p className="mt-1 text-[11px] leading-snug text-ink-3">
                  This kills the local terminal process.
                </p>
                <div className="mt-3 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmOpen(false)}
                    className="rounded-pill px-2.5 py-1 text-[11px] font-semibold text-ink-3 transition hover:bg-paper hover:text-ink"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={quitting}
                    onClick={() => void handleQuitServer()}
                    className="rounded-pill bg-accent px-3 py-1 text-[11px] font-semibold text-white transition hover:brightness-110 disabled:opacity-60"
                  >
                    {quitting ? "Stopping…" : "Quit"}
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
            title={isDark ? "Switch to light mode" : "Switch to dark mode"}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-line bg-paper-2/80 text-ink-2 transition duration-200 ease-brand hover:border-line-strong hover:text-ink active:scale-95"
          >
            {isDark ? (
              <Sun className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Moon className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
    </header>
  );
}

export default AppHeader;
