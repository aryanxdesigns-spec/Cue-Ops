
import { useState, useEffect } from "react";
import { Outlet, NavLink, Link, useNavigate } from "react-router-dom";
import { useAuth } from "@/lib/auth";
import api from "@/lib/api";
import {
  ArrowLeft,
  Bell,
  Settings2,
  Table2,
  Code2,
  LogOut,
  Menu,
  X,
} from "lucide-react";

const links = [
  { to: "/settings/timer-alerts", label: "Timer Alerts", icon: Bell },
  { to: "/settings/game-management", label: "Game Management", icon: Settings2 },
  { to: "/settings/table-management", label: "Table Management", icon: Table2 },
  { to: "/settings/developer", label: "Developer Settings", icon: Code2 },
];

export default function SettingsLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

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

  const handleLogout = () => {
    logout();
    navigate("/login");
  };

  const visibleLinks = links.filter(
    (link) =>
      link.to !== "/settings/developer" || developerAccessAllowed
  );

  return (
    <div className="h-dvh w-full flex bg-[#0A0A0A] text-white overflow-hidden">
      {menuOpen && (
        <button
          type="button"
          aria-label="Close navigation"
          onClick={closeMenu}
          className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm lg:hidden"
        />
      )}

      <aside
        id="settings-navigation"
        className={`
          fixed inset-y-0 left-0 z-50
          w-72 max-w-[85vw]
          bg-[#0d0d0d] border-r border-[#1c1c1c]
          flex flex-col
          transition-transform duration-300 ease-in-out
          ${menuOpen ? "translate-x-0" : "-translate-x-full"}
          lg:fixed lg:inset-y-0 lg:left-0 lg:translate-x-0
          lg:w-64 lg:max-w-none lg:shrink-0
          lg:h-dvh lg:min-h-0
        `}
      >
        <div className="p-3 border-b border-[#1c1c1c] flex items-center gap-2">
          <Link
            to="/dashboard"
            onClick={closeMenu}
            className="flex-1 flex items-center gap-2 text-sm font-medium text-gray-300 hover:text-white px-3 py-3 rounded-lg bg-[#1c1c1c] hover:bg-[#252525]"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Home
          </Link>

          <button
            type="button"
            onClick={closeMenu}
            aria-label="Close menu"
            className="lg:hidden p-3 rounded-lg bg-[#1c1c1c] text-gray-300"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 border-b border-[#1c1c1c]">
          <div className="text-xl font-bold">CUE OPS</div>
          <div className="text-xs text-green-500 uppercase tracking-[.2em] mt-1">
            Settings
          </div>
        </div>

        <nav
          aria-label="Settings navigation"
          className="flex-1 min-h-0 px-3 py-4 space-y-1 overflow-y-auto overscroll-contain"
        >
          {visibleLinks.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              onClick={closeMenu}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-3 rounded-xl text-sm font-medium transition-all ${
                  isActive
                    ? "bg-green-700/15 text-green-400 border border-green-700/30"
                    : "text-gray-400 hover:bg-[#1c1c1c] hover:text-white border border-transparent"
                }`
              }
            >
              <Icon className="w-5 h-5 shrink-0" />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="p-3 border-t border-[#1c1c1c] space-y-2">
          <div className="text-xs text-gray-500 px-3">
            Signed in as {user?.name || "User"}
          </div>

          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-2 px-3 py-3 text-sm text-gray-400 hover:text-red-300 rounded-lg hover:bg-red-900/10"
          >
            <LogOut className="w-4 h-4" />
            Sign out
          </button>
        </div>
      </aside>

      <div className="flex-1 min-w-0 w-0 h-full min-h-0 flex flex-col lg:ml-64">
        <header className="relative h-16 shrink-0 border-b border-[#1c1c1c] flex items-center gap-3 px-4 sm:px-6 lg:px-8 bg-[#0A0A0A]">
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-label="Open settings navigation"
            aria-controls="settings-navigation"
            aria-expanded={menuOpen}
            className="lg:hidden p-2.5 rounded-lg bg-[#141414] border border-[#262626] hover:bg-[#1c1c1c]"
          >
            <Menu className="w-5 h-5" />
          </button>

          <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none">
            <div className="text-base sm:text-xl font-bold tracking-tight whitespace-nowrap">
              Settings
            </div>
          </div>

          <div
            className="hidden sm:flex items-center gap-2 sm:gap-3 rounded-xl border border-[#262626] bg-[#141414] px-2.5 sm:px-3 py-2 max-w-[46vw] ml-auto"
            aria-label={`Signed in as ${user?.name || "user"}, ${user?.role || "user"}`}
          >
            <div className="w-8 h-8 rounded-full bg-green-700/15 border border-green-700/30 flex items-center justify-center shrink-0 text-green-400 text-xs font-bold">
              {(user?.name || "U").trim().charAt(0).toUpperCase()}
            </div>

            <div className="min-w-0 text-right leading-tight">
              <div className="text-[10px] sm:text-xs text-gray-300 whitespace-nowrap">
                Hi, <span className="text-white font-semibold">{user?.name || "there"}</span>{" "}
                <span className="text-green-400 font-semibold capitalize">
                  ({user?.role || "user"})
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
