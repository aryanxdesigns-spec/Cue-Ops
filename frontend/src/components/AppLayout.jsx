import { Outlet, NavLink, Link, useNavigate } from "react-router-dom";
import { useAuth } from "@/lib/auth";
import {
  LayoutDashboard,
  Grid3x3,
  Timer,
  Gamepad2,
  UtensilsCrossed,
  ClipboardList,
  BarChart3,
  Users,
  LogOut,
  Menu,
  X,
  Wallet,
  CreditCard,
  Settings,
} from "lucide-react";

import { useState, useEffect, useRef } from "react";
import api, { getStoredToken } from "@/lib/api";
import { toast } from "sonner";
import PageSkeleton from "@/components/states/PageSkeleton";
import { Suspense } from "react";

const navItems = [
  { to: "/dashboard", icon: LayoutDashboard, label: "Dashboard", perm: "view_dashboard" },
  { to: "/tables", icon: Grid3x3, label: "Tables", perm: "view_tables" },
  { to: "/ps5", icon: Gamepad2, label: "Bookings", perm: "view_ps5" },
  { to: "/memberships", icon: Users, label: "Membership", perm: "view_memberships" },
  { to: "/sessions", icon: Timer, label: "Sessions", perm: "view_sessions" },
  { to: "/snacks", icon: UtensilsCrossed, label: "Snacks", perm: "view_snacks" },
  { to: "/food-orders", icon: ClipboardList, label: "Food Orders", perm: "view_food_orders" },
  { to: "/expenses", icon: Wallet, label: "Expenses", perm: "view_expenses" },
  { to: "/credit", icon: CreditCard, label: "Credit Management", perm: "view_credit" },
  { to: "/reports", icon: BarChart3, label: "Reports", perm: "view_reports" },
  { to: "/staff", icon: Users, label: "Staff", perm: "view_staff" },
  { to: "/settings", icon: Settings, label: "Settings", perm: "view_settings" },
];

export default function AppLayout() {
  const { user, logout, can, moduleEnabled } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const clubCacheKey = `cueops_club_name:${user?.club_id || user?.club?.id || user?.tenant_id || user?.id || user?.email || "current"}`;
  const [club, setClub] = useState(() => {
    try {
      return localStorage.getItem(clubCacheKey) || "";
    } catch {
      return "";
    }
  });

  const audioContextRef = useRef(null);

  useEffect(() => {
    const unlockAudio = async () => {
      try {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) return;
        if (!audioContextRef.current || audioContextRef.current.state === "closed") {
          audioContextRef.current = new AudioContextClass();
        }
        if (audioContextRef.current.state !== "running") await audioContextRef.current.resume();
      } catch (error) {
        console.warn("Could not unlock timer alert audio", error);
      }
    };
    window.addEventListener("cueops-unlock-timer-audio", unlockAudio);
    return () => window.removeEventListener("cueops-unlock-timer-audio", unlockAudio);
  }, []);

  const playTimerAlertSound = () => {
    if (localStorage.getItem("cueops_timer_alerts_enabled") === "false") return;
    if (localStorage.getItem("cueops_timer_alert_sound") === "false") return;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    try {
      if (!audioContextRef.current || audioContextRef.current.state === "closed") {
        audioContextRef.current = new AudioContextClass();
      }
      const ctx = audioContextRef.current;
      if (ctx.state !== "running") {
        ctx.resume().catch(() => {});
        return;
      }
      const startAt = ctx.currentTime;
      [0, 0.22, 0.44].forEach((offset) => {
        const oscillator = ctx.createOscillator();
        const gain = ctx.createGain();
        oscillator.type = "sine";
        oscillator.frequency.value = 880;
        gain.gain.setValueAtTime(0.0001, startAt + offset);
        gain.gain.exponentialRampToValueAtTime(0.18, startAt + offset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, startAt + offset + 0.17);
        oscillator.connect(gain);
        gain.connect(ctx.destination);
        oscillator.start(startAt + offset);
        oscillator.stop(startAt + offset + 0.18);
      });
    } catch (error) {
      console.warn("Timer alert sound could not play", error);
    }
  };

  // Realtime listener: timer warnings and session-ended alerts are pushed by
  // the backend to every authorized device. No periodic HTTP polling is used.
  useEffect(() => {
    if (!user?.id || !can("view_sessions")) return undefined;

    let alive = true;
    let socket = null;
    let reconnectTimer = null;
    let reconnectDelay = 1000;

    const showDesktopNotification = (title, body, tag) => {
      if (
        localStorage.getItem("cueops_timer_alert_desktop") === "true" &&
        "Notification" in window && Notification.permission === "granted"
      ) {
        try {
          const notification = new Notification(title, {
            body,
            tag,
            renotify: false,
            requireInteraction: true,
          });
          notification.onclick = () => { window.focus(); notification.close(); };
        } catch (error) {
          console.warn("Desktop alert could not be shown", error);
        }
      }
    };

    const handleAlert = (message) => {
      const alert = message?.alert;
      if (!alert) return;

      if (message.type === "timer_warning") {
        if (localStorage.getItem("cueops_timer_alerts_enabled") === "false") return;
        const stableId = alert.timer_block_id || alert.id;
        const seenKey = `cueops_seen_timer_alert_${stableId}`;
        if (stableId && localStorage.getItem(seenKey) === "true") return;
        if (stableId) localStorage.setItem(seenKey, "true");

        const title = `Timer Alert – ${alert.remaining_display} remaining`;
        const body = [
          `Game: ${alert.game_type}`,
          `Table: ${alert.table_number}`,
          `Frame: ${alert.frame_number || "—"}`,
          `Remaining: ${alert.remaining_display}`,
          "",
          "Please inform the customer.",
        ].join("\n");
        toast.warning(title, { description: body, duration: 15000 });
        showDesktopNotification(title, body, `cueops-timer-${stableId}`);
        playTimerAlertSound();
        return;
      }

      if (message.type === "session_ended") {
        const stableId = alert.session_id || alert.id;
        const seenKey = `cueops_seen_session_end_${stableId}`;
        if (stableId && localStorage.getItem(seenKey) === "true") return;
        if (stableId) localStorage.setItem(seenKey, "true");

        const title = `Session Ended – ${alert.game_type || "Session"}`;
        const body = [
          `Table: ${alert.table_number}`,
          `Customer: ${alert.customer_name}`,
          `Total: ₹${Number(alert.grand_total || 0).toLocaleString("en-IN")}`,
        ].join("\n");
        toast.success(title, { description: body, duration: 15000 });
        showDesktopNotification(title, body, `cueops-session-ended-${stableId}`);
      }
    };

    const connect = () => {
      if (!alive) return;
      const token = getStoredToken();
      if (!token) return;

      const backendUrl = process.env.REACT_APP_BACKEND_URL || window.location.origin;
      const wsUrl = new URL("/api/ws/alerts", backendUrl);
      wsUrl.protocol = wsUrl.protocol === "https:" ? "wss:" : "ws:";

      socket = new WebSocket(wsUrl.toString());
      socket.onopen = () => {
        reconnectDelay = 1000;
        socket?.send(JSON.stringify({ type: "authenticate", token }));
      };
      socket.onmessage = (event) => {
        try { handleAlert(JSON.parse(event.data)); }
        catch (error) { console.warn("Invalid realtime alert payload", error); }
      };
      socket.onerror = () => socket?.close();
      socket.onclose = (event) => {
        if (!alive || event.code === 4401 || event.code === 4403) return;
        reconnectTimer = window.setTimeout(connect, reconnectDelay);
        reconnectDelay = Math.min(reconnectDelay * 2, 30000);
      };
    };

    const handleOnline = () => {
      if (socket?.readyState === WebSocket.CLOSED) {
        if (reconnectTimer) window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
        connect();
      }
    };
    window.addEventListener("online", handleOnline);
    connect();

    return () => {
      alive = false;
      window.removeEventListener("online", handleOnline);
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (socket && socket.readyState < WebSocket.CLOSING) socket.close();
    };
  }, [user?.id, can]);

  useEffect(() => {
    // Restore this tenant's last confirmed name immediately, avoiding a
    // temporary display of a hardcoded name while the API request is pending.
    try {
      setClub(localStorage.getItem(clubCacheKey) || "");
    } catch {
      setClub("");
    }

    let active = true;

    api.get("/club/me")
      .then((r) => {
        const name = r.data.club?.name || r.data.club_name;
        if (!active || typeof name !== "string" || !name.trim()) return;

        const confirmedName = name.trim();
        setClub(confirmedName);

        try {
          localStorage.setItem(clubCacheKey, confirmedName);
        } catch {
          // The live API value still updates the header if storage is unavailable.
        }
      })
      .catch(() => {
        // Keep the last confirmed cached name if the request temporarily fails.
      });

    return () => {
      active = false;
    };
  }, [clubCacheKey]);

  const items = navItems.filter((i) => {
    if (i.to === "/ps5" && !moduleEnabled("bookings")) return false;
    if (i.to === "/memberships" && !moduleEnabled("memberships")) return false;
    if (i.to === "/credit" && !moduleEnabled("credit_management")) return false;
    return !i.perm || can(i.perm);
  });
  const handleLogout = () => { logout(); navigate("/login"); };
  const closeMenu = () => setOpen(false);

  return (
    <div className="min-h-screen flex bg-[#0A0A0A] text-white">
      <aside
        id="mobile-navigation"
        data-testid="sidebar"
        aria-label="Main navigation"
        className={`fixed lg:sticky top-0 left-0 z-40 h-screen w-56 bg-[#0d0d0d] border-r border-[#1c1c1c] flex flex-col transition-transform ${open ? "translate-x-0" : "-translate-x-full"} lg:translate-x-0`}
      >
        <Link to="/dashboard" onClick={closeMenu} aria-label="Cue Ops - Go to dashboard" className="p-4 flex items-center gap-3 border-b border-[#1c1c1c] cursor-pointer hover:bg-[#111111] transition-colors">
          <div className="relative w-9 h-9 rounded-full bg-white flex items-center justify-center shadow-[0_0_18px_rgba(21,128,61,0.4)] shrink-0">
            <img src="logo.png" alt="Cue Ops" className="w-7 h-7 object-contain" />
          </div>
          <div className="min-w-0"><div className="text-[25px] uppercase tracking-[0.05em] text-white font-bold">Cue Ops</div></div>
        </Link>

        <nav aria-label="Primary navigation" className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {items.map(({ to, icon: Icon, label }) => (
            <NavLink key={to} to={to} data-testid={`nav-${label.toLowerCase()}`} onClick={closeMenu}
              className={({ isActive }) => `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all ${isActive ? "bg-green-700/15 text-green-400 border border-green-700/30" : "text-gray-400 hover:bg-[#1c1c1c] hover:text-white border border-transparent"}`}>
              <Icon aria-hidden="true" className="w-5 h-5 shrink-0" />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="p-3 border-t border-[#1c1c1c]">
          <button type="button" data-testid="logout-btn" aria-label="Sign out" onClick={handleLogout} className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg bg-[#1c1c1c] hover:bg-red-900/30 hover:text-red-300 text-gray-300 text-sm font-medium transition-all border border-[#262626] hover:border-red-900/50">
            <LogOut aria-hidden="true" className="w-4 h-4" /><span>Sign out</span>
          </button>
        </div>
      </aside>

      {open && <button type="button" aria-label="Close navigation menu" data-testid="mobile-menu-overlay" className="fixed inset-0 bg-black/60 z-30 lg:hidden cursor-default" onClick={closeMenu} />}

      <div className="flex-1 flex flex-col min-w-0">
        <header className="relative sticky top-0 z-20 bg-[#0A0A0A]/90 backdrop-blur border-b border-[#1c1c1c] px-4 lg:px-8 py-3 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button type="button" data-testid="mobile-menu" aria-label={open ? "Close navigation menu" : "Open navigation menu"} aria-expanded={open} aria-controls="mobile-navigation" onClick={() => setOpen(!open)} className="lg:hidden p-2 rounded-lg bg-[#141414] border border-[#262626] hover:bg-[#1c1c1c] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-500 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0A0A0A]">
              {open ? <X aria-hidden="true" className="w-5 h-5" /> : <Menu aria-hidden="true" className="w-5 h-5" />}
            </button>
          </div>
          <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[calc(100%-140px)] sm:w-auto sm:max-w-[50%] pointer-events-none">
            <div className="text-base sm:text-2xl font-bold tracking-tight whitespace-nowrap truncate text-center" aria-label={`Club: ${club}`}>{club}</div>
          </div>
          <div className="relative ml-auto min-w-0 flex items-center justify-end">
            <div className="hidden sm:flex items-center gap-2 sm:gap-3 rounded-xl border border-[#262626] bg-[#141414] px-2.5 sm:px-3 py-2 max-w-[46vw]" aria-label={`Signed in as ${user?.name || "user"}, ${user?.role || "user"}`}>
              <div className="w-8 h-8 rounded-full bg-green-700/15 border border-green-700/30 flex items-center justify-center shrink-0 text-green-400 text-xs font-bold">
                {(user?.name || "U").trim().charAt(0).toUpperCase()}
              </div>
              <div className="min-w-0 text-right leading-tight">
                <div className="text-[10px] sm:text-xs text-gray-300 whitespace-nowrap">Hi, <span className="text-white font-semibold">{user?.name || "there"}</span> <span className="text-green-400 font-semibold capitalize">({user?.role || "user"})</span></div>
              </div>
            </div>

            <button
              type="button"
              className="sm:hidden w-9 h-9 rounded-full bg-green-700/15 border border-green-700/30 flex items-center justify-center text-green-400 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-500"
              aria-label={`Profile: ${user?.name || "user"}, ${user?.role || "user"}`}
              aria-expanded={profileOpen}
              onClick={() => setProfileOpen((value) => !value)}
            >
              {(user?.name || "U").trim().charAt(0).toUpperCase()}
            </button>

            {profileOpen && (
              <div className="sm:hidden absolute right-0 top-full mt-2 z-50 min-w-[180px] rounded-xl border border-[#303030] bg-[#171717] p-3 shadow-xl">
                <div className="text-sm font-semibold text-white">{user?.name || "there"}</div>
                <div className="mt-1 text-xs text-green-400 capitalize">{user?.role || "user"}</div>
              </div>
            )}
          </div>
        </header>

        <main id="main-content" className="flex-1 p-4 sm:p-6 lg:p-10 max-w-[1600px] w-full mx-auto">
          <Suspense fallback={<PageSkeleton />}><Outlet /></Suspense>
        </main>
      </div>
    </div>
  );
}
