
import { useEffect, useRef, useState, Suspense } from "react";
import { toast } from "sonner";
import api from "@/lib/api";
import { NavLink, Outlet, Link, useNavigate } from "react-router-dom";
import {
  LayoutDashboard,
  CalendarPlus,
  CalendarCheck,
  Gamepad2,
  ArrowLeft,
  LogOut,
  Menu,
  X,
} from "lucide-react";
import { useAuth } from "@/lib/auth";

const links = [
  { to: "/ps5", end: true, label: "Overview", icon: LayoutDashboard },
  { to: "/ps5/bookings", label: "Bookings", icon: CalendarPlus },
  { to: "/ps5/reservations", label: "Reservations", icon: CalendarCheck },
  { to: "/ps5/live", label: "Live Sessions", icon: Gamepad2 },
];

export default function PS5Layout() {
  const { user, logout, can } = useAuth();
  const navigate = useNavigate();
  const audioRef = useRef(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [club, setClub] = useState("Sadda Adda Snooker");

  useEffect(() => {
    const unlock = async () => {
      try {
        const C = window.AudioContext || window.webkitAudioContext;
        if (!C) return;
        if (!audioRef.current || audioRef.current.state === "closed") {
          audioRef.current = new C();
        }
        if (audioRef.current.state !== "running") {
          await audioRef.current.resume();
        }
      } catch (e) {
        console.warn("PS5 alert audio unlock failed", e);
      }
    };

    window.addEventListener("cueops-unlock-timer-audio", unlock);
    return () =>
      window.removeEventListener("cueops-unlock-timer-audio", unlock);
  }, []);

  useEffect(() => {
    if (!user?.id || !can("manage_sessions")) return undefined;

    let alive = true;
    let running = false;

    const sound = () => {
      if (
        localStorage.getItem("cueops_timer_alerts_enabled") === "false" ||
        localStorage.getItem("cueops_timer_alert_sound") === "false"
      ) return;

      const C = window.AudioContext || window.webkitAudioContext;
      if (!C) return;

      try {
        if (!audioRef.current || audioRef.current.state === "closed") {
          audioRef.current = new C();
        }

        const ctx = audioRef.current;

        if (ctx.state !== "running") {
          ctx.resume().catch(() => {});
          return;
        }

        const at = ctx.currentTime;

        [0, 0.22, 0.44].forEach((offset) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();

          osc.type = "sine";
          osc.frequency.value = 880;

          gain.gain.setValueAtTime(0.0001, at + offset);
          gain.gain.exponentialRampToValueAtTime(0.18, at + offset + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.0001, at + offset + 0.17);

          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(at + offset);
          osc.stop(at + offset + 0.18);
        });
      } catch (e) {
        console.warn("PS5 timer alert sound failed", e);
      }
    };

    const deliver = async () => {
      if (
        !alive ||
        running ||
        localStorage.getItem("cueops_timer_alerts_enabled") === "false"
      ) return;

      running = true;

      try {
        const { data } = await api.get("/timer-alerts/pending");

        for (const candidate of data || []) {
          if (
            !alive ||
            localStorage.getItem("cueops_timer_alerts_enabled") === "false"
          ) break;

          const claim = await api.post(
            `/timer-alerts/${candidate.id}/claim`
          );

          if (!claim.data?.claimed || !claim.data?.alert) continue;

          const a = claim.data.alert;
          const title = `Timer Alert – ${a.remaining_display} remaining`;
          const body = [
            `Game: ${a.game_type}`,
            `Station: ${a.table_number}`,
            `Remaining: ${a.remaining_display}`,
            "",
            "Please inform the customer.",
          ].join("\n");

          toast.warning(title, {
            description: body,
            duration: 15000,
          });

          if (
            localStorage.getItem("cueops_timer_alert_desktop") === "true" &&
            "Notification" in window &&
            Notification.permission === "granted"
          ) {
            try {
              const n = new Notification(title, {
                body,
                tag: `cueops-timer-${a.timer_block_id}`,
                renotify: false,
                requireInteraction: true,
              });

              n.onclick = () => {
                window.focus();
                n.close();
              };
            } catch (e) {
              console.warn("PS5 desktop alert failed", e);
            }
          }

          sound();
        }
      } catch (e) {
        // Keep PS5 pages usable while alerts retry.
      } finally {
        running = false;
      }
    };

    deliver();

    const timer = window.setInterval(deliver, 3000);

    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [user?.id, can]);

  useEffect(() => {
    api.get("/club").then((r) => setClub(r.data.name)).catch(() => {});
  }, []);

  const closeMenu = () => setMenuOpen(false);

  const handleLogout = () => {
    logout();
    navigate("/login");
  };

  return (
    <div className="h-dvh w-full flex bg-[#0A0A0A] text-white overflow-hidden">

      {/* Mobile overlay */}
      {menuOpen && (
        <button
          type="button"
          aria-label="Close navigation"
          onClick={closeMenu}
          className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm lg:hidden"
        />
      )}

      {/* Sidebar */}
      <aside
        id="ps5-navigation"
        className={`
          fixed inset-y-0 left-0 z-50
          w-72 max-w-[85vw]
          bg-[#0d0d0d] border-r border-[#1c1c1c]
          flex flex-col
          transition-transform duration-300 ease-in-out
          ${menuOpen ? "translate-x-0" : "-translate-x-full"}
          lg:fixed lg:inset-y-0 lg:left-0 lg:translate-x-0
          lg:w-56 lg:max-w-none lg:shrink-0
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
            PS5 Management
          </div>
        </div>

        <nav className="flex-1 min-h-0 px-3 py-4 space-y-1 overflow-y-auto overscroll-contain">
          {links.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              onClick={closeMenu}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-3 rounded-lg text-sm font-medium ${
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
            onClick={handleLogout}
            className="w-full flex items-center gap-2 px-3 py-3 text-sm text-gray-400 hover:text-red-300 rounded-lg hover:bg-red-900/10"
          >
            <LogOut className="w-4 h-4" />
            Sign out
          </button>
        </div>
      </aside>

      {/* Main content */}
      <div className="flex-1 min-w-0 w-0 h-full min-h-0 flex flex-col lg:ml-56">

        <header className="relative h-16 shrink-0 border-b border-[#1c1c1c] flex items-center gap-3 px-4 sm:px-6 lg:px-8 bg-[#0A0A0A]">
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-label="Open PS5 navigation"
            aria-controls="ps5-navigation"
            aria-expanded={menuOpen}
            className="lg:hidden p-2.5 rounded-lg bg-[#141414] border border-[#262626] hover:bg-[#1c1c1c]"
          >
            <Menu className="w-5 h-5" />
          </button>

          <h1 className="font-bold text-lg sm:text-xl truncate">
            PS5 Management
          </h1>
          <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[calc(100%-220px)] sm:w-auto sm:max-w-[45%] pointer-events-none">
            <div className="text-base sm:text-xl font-bold tracking-tight whitespace-nowrap truncate text-center" aria-label={`Club: ${club}`}>{club}</div>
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
                <span className="text-green-400 font-semibold capitalize">({user?.role || "user"})</span>
              </div>
            </div>
          </div>
        </header>

        <main className="w-full min-w-0 flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain p-4 sm:p-6 lg:p-8">
          <div className="w-full max-w-[1600px] mx-auto min-w-0">
            <Suspense fallback={<div className="space-y-5 animate-pulse py-2" role="status" aria-label="Loading page"><div className="h-7 w-48 rounded-lg bg-[#1c1c1c]"/><div className="h-4 w-72 max-w-full rounded bg-[#1c1c1c]"/><div className="grid grid-cols-2 xl:grid-cols-4 gap-3">{[0,1,2,3].map(i=><div key={i} className="h-28 rounded-xl border border-[#262626] bg-[#111]"/>)}</div><div className="h-64 rounded-xl border border-[#262626] bg-[#111]"/></div>}><Outlet /></Suspense>
          </div>
        </main>
      </div>
    </div>
  );
}
