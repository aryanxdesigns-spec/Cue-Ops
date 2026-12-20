import { Outlet, NavLink, Link, useNavigate } from "react-router-dom";
import { useAuth } from "@/lib/auth";
import {
  LayoutDashboard,
  Grid3x3,
  Tv,
  Timer,
  Gamepad2,
  UtensilsCrossed,
  BarChart3,
  Users,
  LogOut,
  Menu,
  X,
  Wallet,
  CreditCard,
  Settings,
  UserRound,
  SlidersHorizontal,
  ChevronDown,
  CalendarDays,
  Clock3,
  Crown,
} from "lucide-react";

import { useState, useEffect, useRef } from "react";
import api, { getStoredToken } from "@/lib/api";
import { toast } from "sonner";
import PageSkeleton from "@/components/states/PageSkeleton";
import FoodApprovalNotifications from "@/components/FoodApprovalNotifications";
import { Suspense } from "react";
import { motion, AnimatePresence } from "motion/react";
import { useTranslation } from "react-i18next";
import i18n, { applyLanguageDirection, normalizeLanguage } from "@/i18n";

const navItems = [
  { to: "/dashboard", icon: LayoutDashboard, label: "Dashboard", labelKey: "nav.dashboard", perm: "view_dashboard" },
  { to: "/tables", icon: Grid3x3, label: "Tables", labelKey: "nav.tables", perm: "view_tables" },
  { to: "/live-tv", icon: Tv, label: "Live TV" },
  { to: "/ps5", icon: Gamepad2, label: "Bookings", labelKey: "nav.bookings", perm: "view_ps5" },
  { to: "/memberships", icon: Users, label: "Membership", labelKey: "nav.membership", perm: "view_memberships" },
  { to: "/sessions", icon: Timer, label: "Sessions", labelKey: "nav.sessions", perm: "view_sessions" },
  { to: "/cafe", icon: UtensilsCrossed, label: "Café Management" },
  { to: "/expenses", icon: Wallet, label: "Expenses", labelKey: "nav.expenses", perm: "view_expenses" },
  { to: "/credit", icon: CreditCard, label: "Credit Management", labelKey: "nav.credit", perm: "view_credit" },
  { to: "/reports", icon: BarChart3, label: "Reports", labelKey: "nav.reports", perm: "view_reports" },
  { to: "/staff", icon: Users, label: "Staff", labelKey: "nav.staff", perm: "view_staff" },
  { to: "/settings", icon: Settings, label: "Settings", labelKey: "nav.settings", perm: "view_settings" },
];

function getZonedParts(date, timezone) {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone || "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    }).formatToParts(date).reduce((parts, part) => { parts[part.type] = part.value; return parts; }, {});
  } catch {
    return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(date).reduce((parts, part) => { parts[part.type] = part.value; return parts; }, {});
  }
}

function formatProfileDate(date, preferences) {
  const p = getZonedParts(date, preferences?.timezone);
  const format = preferences?.date_format || "DD/MM/YYYY";
  if (format === "MM/DD/YYYY") return `${p.month}/${p.day}/${p.year}`;
  if (format === "YYYY-MM-DD") return `${p.year}-${p.month}-${p.day}`;
  if (format === "DD MMM YYYY") return new Intl.DateTimeFormat("en-GB", { timeZone: preferences?.timezone || "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" }).format(date);
  if (format === "MMM DD, YYYY") return new Intl.DateTimeFormat("en-US", { timeZone: preferences?.timezone || "Asia/Kolkata", month: "short", day: "2-digit", year: "numeric" }).format(date);
  return `${p.day}/${p.month}/${p.year}`;
}

function formatProfileTime(date, preferences) {
  try {
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: preferences?.timezone || "Asia/Kolkata",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
      hour12: preferences?.time_format !== "24h",
    }).format(date);
  } catch { return date.toLocaleTimeString(); }
}

function subscriptionLabel(account) {
  return account?.status_label || "Checking";
}
function subscriptionBadgeClass(account) {
  const label = subscriptionLabel(account);
  if (label === "Lifetime" || label === "Active") return "bg-green-900/40 text-green-300";
  if (label === "Trial") return "bg-amber-900/40 text-amber-300";
  if (label === "Expired" || label === "Suspended") return "bg-red-900/40 text-red-300";
  return "bg-[var(--border-default)] text-theme-secondary";
}
function subscriptionHeadline(account) {
  return account?.headline || "Subscription details unavailable";
}
function subscriptionDetail(account) {
  return account?.detail || "Checking subscription with CueOps";
}

export default function AppLayout() {
  const { t } = useTranslation();
  const { user, logout, can, moduleEnabled } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  // Keep the two high-use navigation groups expanded by default.
  const [expandedNavGroups, setExpandedNavGroups] = useState({
    operations: true,
    management: true,
  });
  const [accountInfo, setAccountInfo] = useState(null);
  const [preferences, setPreferences] = useState({ timezone: "Asia/Kolkata", date_format: "DD/MM/YYYY", time_format: "12h" });
  const [now, setNow] = useState(() => new Date());
  const profileMenuRef = useRef(null);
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

  // One-shot restaurant service bell for newly received kitchen food approvals.
  // Shares the existing Timer Alerts enable/sound preferences.
  const playKitchenBellSound = () => {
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
      // Short, bright bell tone with decaying harmonic partials.
      [880, 1320, 1760].forEach((frequency, index) => {
        const oscillator = ctx.createOscillator();
        const gain = ctx.createGain();
        oscillator.type = "sine";
        oscillator.frequency.setValueAtTime(frequency, startAt);
        gain.gain.setValueAtTime(0.0001, startAt);
        gain.gain.exponentialRampToValueAtTime(index === 0 ? 0.20 : 0.075, startAt + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.85);
        oscillator.connect(gain);
        gain.connect(ctx.destination);
        oscillator.start(startAt);
        oscillator.stop(startAt + 0.9);
      });
    } catch (error) {
      console.warn("Kitchen order bell could not play", error);
    }
  };

  useEffect(() => {
    const handleKitchenBell = () => playKitchenBellSound();
    window.addEventListener("cueops:play-kitchen-bell", handleKitchenBell);
    return () => window.removeEventListener("cueops:play-kitchen-bell", handleKitchenBell);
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
        if (!active) return;
        const name = r.data.club?.name || r.data.club_name;
        if (typeof name !== "string" || !name.trim()) return;
        const confirmedName = name.trim();
        setClub(confirmedName);
        try { localStorage.setItem(clubCacheKey, confirmedName); } catch { /* optional cache */ }
      })
      .catch(() => { /* Keep the last confirmed cached name if the request temporarily fails. */ });

    api.get("/club/subscription")
      .then((r) => {
        if (!active) return;
        setAccountInfo(r.data || null);
      })
      .catch(() => {
        if (active) setAccountInfo(null);
      });

    api.get("/settings/preferences")
      .then((r) => {
        if (!active) return;
        const next = { timezone: "Asia/Kolkata", date_format: "DD/MM/YYYY", time_format: "12h", theme: "dark", ...(r.data || {}), language: normalizeLanguage(r.data?.language) };
        setPreferences(next);
        if (i18n.language !== next.language) {
          i18n.changeLanguage(next.language);
          applyLanguageDirection(next.language);
        }
        const selectedTheme = next.theme || localStorage.getItem("cueops_theme") || "dark";
        const resolvedTheme = selectedTheme === "system"
          ? (window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark")
          : selectedTheme;
        document.documentElement.dataset.theme = resolvedTheme;
        localStorage.setItem("cueops_theme", selectedTheme);
      })
      .catch(() => { /* Defaults remain usable if preferences cannot be loaded. */ });

    const handlePreferencesUpdated = (event) => {
      const next = event.detail || {};
      setPreferences((current) => ({ ...current, ...next }));
      if (next.language) next.language = normalizeLanguage(next.language);
      if (next.language && i18n.language !== next.language) {
        i18n.changeLanguage(next.language);
        applyLanguageDirection(next.language);
      }
      const selectedTheme = next.theme || "dark";
      document.documentElement.dataset.theme = selectedTheme === "system"
        ? (window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark")
        : selectedTheme;
    };
    const handleClubUpdated = (event) => {
      const name = event.detail?.name;
      if (typeof name === "string" && name.trim()) {
        setClub(name.trim());
        setAccountInfo((current) => ({ ...(current || {}), club: { ...(current?.club || {}), ...event.detail, name: name.trim() } }));
        try { localStorage.setItem(clubCacheKey, name.trim()); } catch {}
      }
    };
    window.addEventListener("cueops:preferences-updated", handlePreferencesUpdated);
    window.addEventListener("cueops:club-updated", handleClubUpdated);

    return () => {
      active = false;
      window.removeEventListener("cueops:preferences-updated", handlePreferencesUpdated);
      window.removeEventListener("cueops:club-updated", handleClubUpdated);
    };
  }, [clubCacheKey]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!profileOpen) return undefined;
    const closeOnOutside = (event) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(event.target)) setProfileOpen(false);
    };
    const closeOnEscape = (event) => { if (event.key === "Escape") setProfileOpen(false); };
    document.addEventListener("mousedown", closeOnOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeOnOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [profileOpen]);

  const visibleNavItems = navItems.filter((i) => {
    if (i.to === "/cafe") return can("view_snacks") || can("view_food_orders");
    if (i.to === "/ps5" && !moduleEnabled("bookings")) return false;
    if (i.to === "/memberships" && !moduleEnabled("memberships")) return false;
    if (i.to === "/credit" && !moduleEnabled("credit_management")) return false;
    return !i.perm || can(i.perm);
  });

  const navGroups = [
    {
      id: "main",
      label: "Main",
      collapsible: false,
      items: visibleNavItems.filter((item) =>
        ["/dashboard", "/tables", "/live-tv"].includes(item.to)
      ),
    },
    {
      id: "operations",
      label: "Operations",
      collapsible: true,
      items: visibleNavItems.filter((item) =>
        ["/ps5", "/sessions", "/cafe"].includes(item.to)
      ),
    },
    {
      id: "management",
      label: "Business Management",
      collapsible: true,
      items: visibleNavItems.filter((item) =>
        ["/memberships", "/expenses", "/credit", "/reports", "/staff"].includes(item.to)
      ),
    },
  ].filter((group) => group.items.length > 0);

  const settingsItem = visibleNavItems.find((item) => item.to === "/settings");
  const handleLogout = () => { logout(); navigate("/login"); };
  const closeMenu = () => setOpen(false);
  const toggleNavGroup = (groupId) => {
    setExpandedNavGroups((current) => ({
      ...current,
      [groupId]: !current[groupId],
    }));
  };

  return (
    <div dir="ltr" className="cueops-app-shell min-h-screen flex bg-[var(--app-bg)] text-theme-primary">
      <FoodApprovalNotifications />
      <aside
        id="mobile-navigation"
        data-testid="sidebar"
        aria-label="Main navigation"
        className={`fixed lg:sticky top-0 left-0 z-40 h-screen w-56 bg-[var(--surface-sidebar)] border-r border-[var(--border-default)] flex flex-col transition-transform ${open ? "translate-x-0" : "-translate-x-full"} lg:translate-x-0`}
      >
        <Link to="/dashboard" onClick={closeMenu} aria-label="Cue Ops - Go to dashboard" className="px-3 py-3 flex items-center gap-2.5 border-b border-[var(--border-default)] cursor-pointer hover:bg-[var(--surface-card)] transition-colors shrink-0">
          <div className="relative w-8 h-8 rounded-full bg-white flex items-center justify-center shadow-[0_0_18px_rgba(21,128,61,0.4)] shrink-0">
            <img src="logo.png" alt="Cue Ops" className="w-6 h-6 object-contain" />
          </div>
          <div className="min-w-0"><div className="text-[22px] uppercase tracking-[0.05em] text-theme-primary font-bold">Cue Ops</div></div>
        </Link>

        <nav
          aria-label="Primary navigation"
          className="flex-1 min-h-0 px-2.5 py-2.5 overflow-y-auto lg:overflow-hidden"
        >
          <div className="flex flex-col gap-1">
            {navGroups.map((group) => {
              const isExpanded = !group.collapsible || expandedNavGroups[group.id];
              return (
                <section key={group.id} aria-label={group.label} className="min-w-0">
                  {group.collapsible ? (
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      aria-controls={`sidebar-group-${group.id}`}
                      onClick={() => toggleNavGroup(group.id)}
                      className="w-full flex items-center justify-between px-2.5 pt-2 pb-1 text-[10px] font-bold uppercase tracking-[0.12em] text-theme-subtle hover:text-theme-secondary transition-colors"
                    >
                      <span>{group.label}</span>
                      <ChevronDown
                        aria-hidden="true"
                        className={`h-3.5 w-3.5 transition-transform duration-200 ${
                          isExpanded ? "rotate-0" : "-rotate-90"
                        }`}
                      />
                    </button>
                  ) : (
                    <div className="px-2.5 pt-1 pb-1 text-[10px] font-bold uppercase tracking-[0.12em] text-theme-subtle">
                      {group.label}
                    </div>
                  )}

                  <AnimatePresence initial={false}>
                    {isExpanded && (
                      <motion.div
                        id={`sidebar-group-${group.id}`}
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.18, ease: "easeInOut" }}
                        className="overflow-hidden"
                      >
                        <div className="flex flex-col gap-0.5">
                          {group.items.map(({ to, icon: Icon, label, labelKey }) => (
                            <NavLink
                              key={to}
                              to={to}
                              data-testid={`nav-${label.toLowerCase().replace(/\s+/g, "-")}`}
                              onClick={closeMenu}
                              className={({ isActive }) => `relative isolate flex min-h-[35px] items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[13px] font-medium border border-transparent transition-colors duration-150 ${
                                isActive
                                  ? "text-green-400"
                                  : "text-theme-muted hover:bg-[var(--surface-hover)] hover:text-theme-primary"
                              }`}
                            >
                              {({ isActive }) => (
                                <>
                                  {isActive && (
                                    <motion.span
                                      layoutId="sidebar-active-indicator"
                                      aria-hidden="true"
                                      className="absolute inset-0 -z-10 rounded-lg border border-green-700/30 bg-green-700/15"
                                      transition={{ type: "spring", stiffness: 420, damping: 34 }}
                                    />
                                  )}
                                  <Icon aria-hidden="true" className="w-[18px] h-[18px] shrink-0" />
                                  <span className="truncate">{labelKey ? t(labelKey) : label}</span>
                                </>
                              )}
                            </NavLink>
                          ))}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </section>
              );
            })}
          </div>
        </nav>

        <div className="shrink-0 border-t border-[var(--border-default)] px-2.5 pt-2 pb-2">
          {settingsItem && (
            <NavLink
              to={settingsItem.to}
              data-testid="nav-settings"
              onClick={closeMenu}
              className={({ isActive }) => `relative isolate mb-1 flex min-h-[35px] items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[13px] font-medium border border-transparent transition-colors duration-150 ${
                isActive
                  ? "text-green-400"
                  : "text-theme-muted hover:bg-[var(--surface-hover)] hover:text-theme-primary"
              }`}
            >
              {({ isActive }) => (
                <>
                  {isActive && (
                    <motion.span
                      layoutId="sidebar-active-indicator"
                      aria-hidden="true"
                      className="absolute inset-0 -z-10 rounded-lg border border-green-700/30 bg-green-700/15"
                      transition={{ type: "spring", stiffness: 420, damping: 34 }}
                    />
                  )}
                  <Settings aria-hidden="true" className="w-[18px] h-[18px] shrink-0" />
                  <span>{settingsItem.labelKey ? t(settingsItem.labelKey) : settingsItem.label}</span>
                </>
              )}
            </NavLink>
          )}
          <div
            data-testid="sidebar-subscription-card"
            className="rounded-lg border border-[var(--border-default)] bg-[var(--surface-card)] px-2.5 py-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold text-theme-secondary">
                <Crown className="h-3 w-3 text-amber-400" /> Subscription
              </span>
              <span className={`rounded-full px-1.5 py-0.5 text-[9px] font-semibold ${subscriptionBadgeClass(accountInfo)}`}>
                {subscriptionLabel(accountInfo)}
              </span>
            </div>
            <div className="mt-0.5 text-xs font-bold text-theme-primary">{subscriptionHeadline(accountInfo)}</div>
            <div className="text-[10px] text-theme-subtle truncate">{subscriptionDetail(accountInfo)}</div>
          </div>
        </div>
      </aside>

      {open && <button type="button" aria-label="Close navigation menu" data-testid="mobile-menu-overlay" className="fixed inset-0 bg-black/60 z-30 lg:hidden cursor-default" onClick={closeMenu} />}

      <div className="flex-1 flex flex-col min-w-0">
        <header className="relative sticky top-0 z-20 bg-[var(--app-bg)]/90 backdrop-blur border-b border-[var(--border-default)] px-4 lg:px-8 py-3 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button type="button" data-testid="mobile-menu" aria-label={open ? "Close navigation menu" : "Open navigation menu"} aria-expanded={open} aria-controls="mobile-navigation" onClick={() => setOpen(!open)} className="lg:hidden p-2 rounded-lg bg-[var(--surface-card)] border border-[var(--border-default)] hover:bg-[var(--surface-hover)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-500 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--app-bg)]">
              {open ? <X aria-hidden="true" className="w-5 h-5" /> : <Menu aria-hidden="true" className="w-5 h-5" />}
            </button>
          </div>
          <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[calc(100%-140px)] sm:w-auto sm:max-w-[50%] pointer-events-none">
            <div className="text-base sm:text-2xl font-bold tracking-tight whitespace-nowrap truncate text-center" aria-label={`Club: ${club}`}>{club}</div>
          </div>
          <div
            className="relative ml-auto min-w-0 flex items-center justify-end"
            ref={profileMenuRef}
            onMouseEnter={() => setProfileOpen(true)}
            onMouseLeave={() => setProfileOpen(false)}
          >
            <motion.button
              type="button"
              data-testid="profile-menu-trigger"
              onClick={() => setProfileOpen(true)}
              aria-label="Open profile menu"
              aria-expanded={profileOpen}
              aria-haspopup="menu"
              whileHover={{ y: -1 }}
              whileTap={{ scale: 0.98 }}
              className="flex items-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-card)] px-2.5 py-2 hover:border-green-700/50 hover:bg-[var(--surface-raised)] transition-colors max-w-[min(78vw,280px)]"
            >
              <span className="w-8 h-8 rounded-full bg-green-700/15 border border-green-700/30 flex items-center justify-center shrink-0 text-green-400 text-xs font-bold">
                {(user?.name || "U").trim().charAt(0).toUpperCase()}
              </span>
              <span className="min-w-0 text-left leading-tight">
                <span className="block text-xs text-theme-secondary whitespace-nowrap">{t("profile.greeting", { name: (user?.name || "there").trim().split(/\s+/)[0] })}</span>
              </span>
              <ChevronDown className={`w-4 h-4 text-theme-muted transition-transform ${profileOpen ? "rotate-180" : ""}`} />
            </motion.button>

            <AnimatePresence>
              {profileOpen && (
              <motion.div data-testid="profile-menu" role="menu"
                initial={{ opacity: 0, y: -6, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -4, scale: 0.985 }}
                transition={{ duration: 0.16, ease: "easeOut" }}
                className="absolute right-0 top-full mt-0 z-50 w-[min(92vw,340px)] rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-card)] p-3 shadow-2xl shadow-black/50 origin-top-right">
                <div className="flex items-center gap-3 px-1 pb-3">
                  <div className="w-11 h-11 rounded-full bg-green-700/15 border border-green-700/30 flex items-center justify-center text-green-400 font-bold">
                    {(user?.name || "U").trim().charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold text-theme-primary">{user?.name || "User"}</div>
                    <div className="truncate text-xs text-theme-muted">{user?.email || ""}</div>
                    <div className="mt-0.5 text-[11px] text-green-400 capitalize">{user?.role || "Staff"}</div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 rounded-xl border border-[var(--border-default)] bg-[var(--surface-sidebar)] p-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wide text-theme-subtle"><CalendarDays className="h-3.5 w-3.5"/> {t("profile.date")}</div>
                    <div className="mt-1 text-xs font-semibold text-theme-secondary">{formatProfileDate(now, preferences)}</div>
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wide text-theme-subtle"><Clock3 className="h-3.5 w-3.5"/> {t("profile.localTime")}</div>
                    <div className="mt-1 text-xs font-semibold tabular-nums text-theme-secondary">{formatProfileTime(now, preferences)}</div>
                    <div className="text-[10px] text-theme-subtle truncate">{preferences.timezone}</div>
                  </div>
                </div>

                <div className="mt-2 grid gap-1">
                  <Link role="menuitem" to="/profile" onClick={() => setProfileOpen(false)} className="flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm text-theme-secondary hover:bg-[var(--surface-hover)] hover:text-theme-primary"><UserRound className="h-4 w-4"/> {t("profile.myProfile")}</Link>
                  <Link role="menuitem" to="/preferences" onClick={() => setProfileOpen(false)} className="flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm text-theme-secondary hover:bg-[var(--surface-hover)] hover:text-theme-primary"><SlidersHorizontal className="h-4 w-4"/> {t("profile.preferences")}</Link>
                </div>
                <div className="mt-2 border-t border-[var(--border-default)] pt-2">
                  <button type="button" role="menuitem" data-testid="logout-btn" onClick={handleLogout} className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-sm font-semibold text-red-300 hover:bg-red-950/40"><LogOut className="h-4 w-4"/> {t("profile.logout")}</button>
                </div>
              </motion.div>
              )}
            </AnimatePresence>
          </div>
        </header>

        <main id="main-content" dir="ltr" className="flex-1 p-4 sm:p-6 lg:p-10 max-w-[1600px] w-full mx-auto">
          <Suspense fallback={<PageSkeleton />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
    </div>
  );
}
