import { Link, NavLink } from "react-router-dom";
import { Mic2 } from "lucide-react";

const NAV_ITEMS = [
  { to: "/remote", label: "Remote" },
  { to: "/library", label: "Library" },
  { to: "/settings", label: "Settings" },
  { to: "/tv", label: "TV player" },
];

interface AppHeaderProps {
  /** Match the page content width so the wordmark and page line stay on one edge. */
  maxWidth?: string;
  /** Hide the top navigation links (e.g. on mobile-first pages using BottomNav at all widths). */
  hideNav?: boolean;
}

/** Shared masthead for the four pages that sit outside the TV stage. */
export function AppHeader({ maxWidth = "max-w-5xl", hideNav = false }: AppHeaderProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-paper">
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>
      <div
        className={`mx-auto flex h-16 items-center justify-between gap-3 px-5 sm:px-8 ${maxWidth}`}
      >
        <Link
          to="/"
          aria-label="LiveKaraoke home"
          className="flex shrink-0 items-center gap-2.5 rounded-control"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-control bg-accent text-white">
            <Mic2 className="h-4 w-4" aria-hidden="true" />
          </span>
          <span className="text-[17px] font-semibold tracking-[-0.02em] text-ink">
            LiveKaraoke
          </span>
        </Link>

        {!hideNav && (
          <nav aria-label="Primary" className="hidden items-center gap-0.5 sm:flex">
            {NAV_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `rounded-pill px-3 py-2 text-[14px] transition-colors duration-200 ${
                    isActive
                      ? "bg-accent-wash font-semibold text-accent"
                      : "font-medium text-ink-3 hover:bg-paper-2 hover:text-ink"
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
        )}
      </div>
    </header>
  );
}

export default AppHeader;
