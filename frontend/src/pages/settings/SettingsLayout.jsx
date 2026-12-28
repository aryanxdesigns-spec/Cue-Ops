
import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Outlet, NavLink, Link } from "react-router-dom";
import { useAuth } from "@/lib/auth";
import api from "@/lib/api";
import { motion } from "motion/react";
import {
  ArrowLeft,
  Bell,
  UserRound,
  SlidersHorizontal,
  Settings2,
  Table2,
  Code2,
  Menu,
  X,
  Clock3,
  Timer,
} from "lucide-react";

const links = [
  { to: "/settings/profile", label: "My Profile", labelHi: "मेरी प्रोफ़ाइल", icon: UserRound },
  { to: "/settings/preferences", label: "Preferences", labelHi: "प्राथमिकताएँ", icon: SlidersHorizontal },
  { to: "/settings/timer-alerts", label: "Timer Alerts", labelHi: "टाइमर अलर्ट", icon: Bell },
  { to: "/settings/game-management", label: "Game Management", labelHi: "गेम प्रबंधन", icon: Settings2 },
  { to: "/settings/happy-hours", label: "Happy Hours", labelHi: "हैप्पी आवर्स", icon: Clock3 },
  { to: "/settings/table-management", label: "Table Management", labelHi: "टेबल प्रबंधन", icon: Table2 },
  { to: "/settings/delayed-timer-extension", label: "Delayed Timer Extension", labelHi: "देरी से टाइमर एक्सटेंशन", icon: Timer },
  { to: "/settings/developer", label: "Developer Settings", labelHi: "डेवलपर सेटिंग्स", icon: Code2 },
];

export default function SettingsLayout() {
  const { user } = useAuth();
  const { i18n } = useTranslation();
  const isHindi = (i18n.resolvedLanguage || i18n.language || "en").toLowerCase().startsWith("hi");

  const [menuOpen, setMenuOpen] = useState(false);
  const [developerAccessAllowed, setDeveloperAccessAllowed] = useState(false);

  useEffect(() => {
    let mounted = true;

    const checkDeveloperAccess = async () => {
      try {
        const response = await api.get("/settings/developer-timing");

        if (mounted) {
          setDeveloperAccessAllowed(
            response?.data?.access_allowed === true
          );
        }
      } catch (error) {
        // Fail closed: hide Developer Settings if access cannot be verified.
        if (mounted) {
          setDeveloperAccessAllowed(false);
        }
      }
    };

    checkDeveloperAccess();

    return () => {
      mounted = false;
    };
  }, []);

  const closeMenu = () => setMenuOpen(false);


  const visibleLinks = links.filter(
    (link) =>
      link.to !== "/settings/developer" || developerAccessAllowed
  );

  return (
    <div className="cueops-page h-dvh w-full flex bg-theme-app text-theme-primary overflow-hidden">
      {menuOpen && (
        <button
          type="button"
          aria-label={isHindi ? "नेविगेशन बंद करें" : "Close navigation"}
          onClick={closeMenu}
          className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm lg:hidden"
        />
      )}

      <aside
        id="settings-navigation"
        className={`
          fixed inset-y-0 left-0 z-50
          w-72 max-w-[85vw]
          bg-theme-sidebar border-r border-theme
          flex flex-col
          transition-transform duration-300 ease-in-out
          ${menuOpen ? "translate-x-0" : "-translate-x-full"}
          lg:fixed lg:inset-y-0 lg:left-0 lg:translate-x-0
          lg:w-64 lg:max-w-none lg:shrink-0
          lg:h-dvh lg:min-h-0
        `}
      >
        <div className="p-3 border-b border-theme flex items-center gap-2">
          <Link
            to="/dashboard"
            onClick={closeMenu}
            className="flex-1 flex items-center gap-2 text-sm font-medium text-theme-secondary hover:text-theme-primary px-3 py-3 rounded-lg bg-theme-raised hover:bg-theme-hover transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            {isHindi ? "होम पर वापस जाएँ" : "Back to Home"}
          </Link>

          <button
            type="button"
            onClick={closeMenu}
            aria-label={isHindi ? "मेन्यू बंद करें" : "Close menu"}
            className="lg:hidden p-3 rounded-lg bg-[var(--surface-raised)] text-theme-secondary"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 border-b border-theme">
          <div className="text-xl font-bold">CUE OPS</div>
          <div className="text-xs text-green-500 uppercase tracking-[.2em] mt-1">
            {isHindi ? "सेटिंग्स" : "Settings"}
          </div>
        </div>

        <nav
          aria-label="Settings navigation"
          className="flex-1 min-h-0 px-3 py-4 space-y-1 overflow-y-auto overscroll-contain"
        >
          {visibleLinks.map(({ to, label, labelHi, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              onClick={closeMenu}
              className={({ isActive }) =>
                `relative isolate flex items-center gap-3 px-3 py-3 rounded-xl text-sm font-medium border border-transparent transition-colors duration-150 ${
                  isActive ? "text-green-400" : "text-theme-muted hover:bg-theme-hover hover:text-theme-primary"
                }`
              }
            >
              {({ isActive }) => (
                <>
                  {isActive && (
                    <motion.span
                      layoutId="sidebar-active-indicator"
                      aria-hidden="true"
                      className="absolute inset-0 -z-10 rounded-xl border border-green-700/30 bg-green-700/15"
                      transition={{ type: "spring", stiffness: 420, damping: 34 }}
                    />
                  )}
                  <Icon className="w-5 h-5 shrink-0" />
                  <span>{isHindi ? labelHi : label}</span>
                </>
              )}
            </NavLink>
          ))}
        </nav>

        <div className="border-t border-theme p-4">
          <div className="flex items-center gap-3 rounded-xl border border-theme bg-[var(--surface-input)] p-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-green-700/30 bg-green-700/10 text-sm font-bold text-green-400">
              {(user?.name || "U").trim().charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-theme-primary">{user?.name || "User"}</div>
              <div className="truncate text-xs capitalize text-theme-subtle">{user?.role || "Staff"} {isHindi ? "खाता" : "account"}</div>
            </div>
          </div>
        </div>
      </aside>

      <div className="flex-1 min-w-0 w-0 h-full min-h-0 flex flex-col lg:ml-64">
        <header className="relative h-16 shrink-0 border-b border-theme flex items-center gap-3 px-4 sm:px-6 lg:px-8 bg-[var(--app-bg)]">
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-label={isHindi ? "सेटिंग्स नेविगेशन खोलें" : "Open settings navigation"}
            aria-controls="settings-navigation"
            aria-expanded={menuOpen}
            className="lg:hidden p-2.5 rounded-lg bg-[var(--surface-card)] border border-theme hover:bg-[var(--surface-raised)]"
          >
            <Menu className="w-5 h-5" />
          </button>

          <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none">
            <div className="text-base sm:text-xl font-bold tracking-tight whitespace-nowrap">
              {isHindi ? "सेटिंग्स" : "Settings"}
            </div>
          </div>

          <div
            className="hidden sm:flex items-center gap-2 sm:gap-3 rounded-xl border border-theme bg-[var(--surface-card)] px-2.5 sm:px-3 py-2 max-w-[46vw] ml-auto"
            aria-label={`Signed in as ${user?.name || "user"}, ${user?.role || "user"}`}
          >
            <div className="w-8 h-8 rounded-full bg-green-700/15 border border-green-700/30 flex items-center justify-center shrink-0 text-green-400 text-xs font-bold">
              {(user?.name || "U").trim().charAt(0).toUpperCase()}
            </div>

            <div className="min-w-0 text-right leading-tight">
              <div className="text-[10px] sm:text-xs text-theme-secondary whitespace-nowrap">
                {isHindi ? "नमस्ते, " : "Hi, "}<span className="text-white font-semibold">{user?.name || "there"}</span>{" "}
                <span className="text-green-400 font-semibold capitalize">
                  ({isHindi ? (user?.role === "admin" ? "एडमिन" : user?.role === "staff" ? "स्टाफ" : (user?.role || "user")) : (user?.role || "user")})
                </span>
              </div>
            </div>
          </div>
        </header>

        <main
          id="settings-content"
          className="w-full min-w-0 flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain p-4 sm:p-6 lg:p-10"
        >
          <Outlet />
        </main>
      </div>
    </div>
  );
}
