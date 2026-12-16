import { Link } from "react-router-dom";
import { Moon, Sun } from "lucide-react";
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
