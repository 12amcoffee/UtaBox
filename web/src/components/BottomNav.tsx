import { useEffect, useState } from "react";
import { NavLink } from "react-router-dom";
import { Library, Mic2, Settings, Tv } from "lucide-react";
import { api } from "../lib/api";

interface BottomNavProps {
  queueCount?: number;
  /** Keep the bottom navigation bar visible at all viewport widths (not hidden on sm:+). */
  alwaysVisible?: boolean;
}

export function BottomNav({ queueCount, alwaysVisible = false }: BottomNavProps) {
  const [fetchedCount, setFetchedCount] = useState<number>(0);

  useEffect(() => {
    if (queueCount !== undefined) return;
    let active = true;
    api
      .getRoom()
      .then((room) => {
        if (active) setFetchedCount(room.queue.length);
      })
      .catch(() => {
        // Ignore transient network errors in nav badge
      });
    return () => {
      active = false;
    };
  }, [queueCount]);

  const badgeCount = queueCount !== undefined ? queueCount : fetchedCount;

  const navItems = [
    {
      to: "/remote",
      label: "Remote",
      icon: Mic2,
      badge: badgeCount > 0 ? badgeCount : undefined,
    },
    {
      to: "/library",
      label: "Library",
      icon: Library,
    },
    {
      to: "/settings",
      label: "Settings",
      icon: Settings,
    },
    {
      to: "/tv",
      label: "TV",
      icon: Tv,
    },
  ];

  return (
    <nav
      aria-label="Mobile navigation"
      className={`pointer-events-none fixed inset-x-0 bottom-0 z-40 px-3 ${
        alwaysVisible ? "" : "sm:hidden"
      }`}
      style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 12px)" }}
    >
      <div className="pointer-events-auto mx-auto flex h-16 max-w-md items-center justify-around gap-1 rounded-pill border border-line bg-paper px-2 shadow-soft">
        {navItems.map(({ to, label, icon: Icon, badge }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) =>
              `relative flex h-12 flex-1 flex-col items-center justify-center gap-0.5 rounded-pill px-3 text-[11px] transition-colors duration-200 ease-brand ${
                isActive
                  ? "bg-accent-wash font-semibold text-accent"
                  : "font-medium text-ink-3 hover:bg-paper-2 hover:text-ink"
              }`
            }
          >
            {({ isActive }) => (
              <>
                <div className="relative">
                  <Icon
                    className={`h-5 w-5 transition-transform duration-200 ${isActive ? "scale-110" : ""}`}
                    aria-hidden="true"
                  />
                  {badge !== undefined && (
                    <span className="absolute -right-2.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[11px] font-bold leading-none text-white shadow-soft">
                      {badge > 99 ? "99+" : badge}
                    </span>
                  )}
                </div>
                <span>{label}</span>
              </>
            )}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}
export default BottomNav;
