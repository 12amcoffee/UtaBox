import { useEffect, useState } from "react";
import { NavLink } from "react-router-dom";
import { Library, Mic2, Settings, Tv } from "lucide-react";
import { api } from "../lib/api";

interface BottomNavProps {
  queueCount?: number;
}

export function BottomNav({ queueCount }: BottomNavProps) {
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
      className="fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-[#080d18]/90 backdrop-blur-xl"
      style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
    >
      <div className="mx-auto flex h-16 max-w-lg items-center justify-around px-2">
        {navItems.map(({ to, label, icon: Icon, badge }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) =>
              `relative flex min-w-[68px] flex-col items-center justify-center gap-1 rounded-xl px-3 py-1.5 text-[11px] font-medium transition-all ${
                isActive
                  ? "bg-sky-400/15 text-[#38bdf8] shadow-[0_0_20px_rgba(56,189,248,0.18)]"
                  : "text-slate-400 hover:bg-white/5 hover:text-slate-200"
              }`
            }
          >
            {({ isActive }) => (
              <>
                <div className="relative">
                  <Icon
                    className={`h-5 w-5 transition-transform ${
                      isActive ? "scale-110 text-[#38bdf8]" : ""
                    }`}
                  />
                  {badge !== undefined && (
                    <span className="absolute -right-2.5 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#facc15] px-1 text-[10px] font-bold leading-none text-slate-950 shadow">
                      {badge > 99 ? "99+" : badge}
                    </span>
                  )}
                </div>
                <span className={isActive ? "font-semibold" : ""}>{label}</span>
              </>
            )}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}
export default BottomNav;
