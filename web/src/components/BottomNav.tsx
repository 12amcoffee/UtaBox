import { useEffect, useState, type PointerEvent } from "react";
import { NavLink } from "react-router-dom";
import { Library, Mic2, Settings, Tv } from "lucide-react";
import { api } from "../lib/api";

interface BottomNavProps {
  queueCount?: number;
  /** Keep the bottom navigation bar visible at all viewport widths (not hidden on sm:+). */
  alwaysVisible?: boolean;
}

export function BottomNav({ queueCount, alwaysVisible = true }: BottomNavProps) {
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

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / Math.max(rect.width, 1)) * 100;
    const y = ((e.clientY - rect.top) / Math.max(rect.height, 1)) * 100;
    e.currentTarget.style.setProperty("--lg-x", `${x.toFixed(1)}%`);
    e.currentTarget.style.setProperty("--lg-y", `${y.toFixed(1)}%`);
  };

  return (
    <nav
      aria-label="Mobile navigation"
      className={`pointer-events-none fixed inset-x-0 bottom-0 z-40 px-3 ${
        alwaysVisible ? "" : "sm:hidden"
      }`}
      style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 12px)" }}
    >
      <div
        onPointerMove={handlePointerMove}
        className="glass-pill pointer-events-auto mx-auto flex h-16 max-w-md items-center justify-around gap-1 rounded-pill px-2"
      >
        {navItems.map(({ to, label, icon: Icon, badge }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) =>
              `relative flex h-12 flex-1 flex-col items-center justify-center gap-0.5 rounded-pill px-3 text-[11px] transition-all duration-200 ease-brand ${
                isActive
                  ? "bg-accent-wash font-semibold text-accent shadow-[inset_0_1px_0_rgba(255,255,255,0.45)]"
                  : "font-medium text-ink-2 hover:bg-paper-2/60 hover:text-ink"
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
