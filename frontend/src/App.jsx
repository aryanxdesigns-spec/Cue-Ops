import React from "react";
import { SpeedInsights } from "@vercel/speed-insights/react";
import "@/App.css";
import "@/index.css";
import { lazy, Suspense } from "react";
import AppLoadingScreen from "@/components/states/AppLoadingScreen";
import PageState from "@/components/states/PageState";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { Toaster, toast } from "sonner";
import { useCallback, useEffect, useRef, useState } from "react";
import { Wrench, ShieldCheck, Clock3, RefreshCw } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import api, { BACKEND_URL, getStoredToken } from "@/lib/api";
import { AuthProvider, useAuth } from "@/lib/auth";
import AppLayout from "@/components/AppLayout";
import Login from "@/pages/Login";
import RegisterClub from "@/pages/RegisterClub";

const ForgotPassword = lazy(() => import("@/pages/ForgotPassword"));
const ResetPassword = lazy(() => import("@/pages/ResetPassword"));

const Dashboard = lazy(() => import("@/pages/Dashboard"));
const Tables = lazy(() => import("@/pages/Tables"));
const Sessions = lazy(() => import("@/pages/Sessions"));
const Snacks = lazy(() => import("@/pages/Snacks"));
const FoodOrders = lazy(() => import("@/pages/FoodOrders"));
const CafeLayout = lazy(() => import("@/pages/cafe/CafeLayout"));
const Kitchen = lazy(() => import("@/pages/cafe/Kitchen"));
const Reports = lazy(() => import("@/pages/Reports"));
const ReportsLayout = lazy(() => import("@/pages/ReportsLayout"));
const Expenses = lazy(() => import("@/pages/Expenses"));
const Staff = lazy(() => import("@/pages/Staff"));
const ActivityLog = lazy(() => import("@/pages/ActivityLog"));

const Settings = lazy(() => import("@/pages/settings/Settings"));
const ProfileSettings = lazy(() => import("@/pages/settings/ProfileSettings"));
const PreferencesSettings = lazy(() => import("@/pages/settings/PreferencesSettings"));
const GameManagement = lazy(() => import("@/pages/settings/GameManagement"));
const HappyHours = lazy(() => import("@/pages/settings/HappyHours"));
const TableManagement = lazy(() => import("@/pages/settings/TableManagement"));
const SettingsLayout = lazy(() => import("@/pages/settings/SettingsLayout"));
const DeveloperSettings = lazy(() => import("@/pages/settings/DeveloperSettings"));

const Bill = lazy(() => import("@/pages/Bill"));
const PublicTableQR = lazy(() => import("@/pages/PublicTableQR"));
const CreditLayout = lazy(() => import("@/pages/credit/CreditLayout"));
const CreditOverview = lazy(() => import("@/pages/credit/CreditOverview"));
const Customers = lazy(() => import("@/pages/credit/Customers"));
const CustomerDetails = lazy(() => import("@/pages/credit/CustomerDetails"));
const Transactions = lazy(() => import("@/pages/credit/Transactions"));
const PaymentReceipts = lazy(() => import("@/pages/credit/PaymentReceipts"));
const CreditReceipt = lazy(() => import("@/pages/credit/CreditReceipt"));

const MembershipLayout = lazy(
  () => import("@/pages/memberships/MembershipLayout"),
);
const MembershipOverview = lazy(
  () => import("@/pages/memberships/MembershipOverview"),
);
const MembershipPackages = lazy(
  () => import("@/pages/memberships/MembershipPackages"),
);
const MembershipMembers = lazy(
  () => import("@/pages/memberships/MembershipMembers"),
);
const MembershipGameRecords = lazy(
  () => import("@/pages/memberships/MembershipGameRecords"),
);

const LiveTVLayout = lazy(() => import("@/pages/live-tv/LiveTVLayout"));
const LiveTVOverview = lazy(() => import("@/pages/live-tv/LiveTVOverview"));
const LiveTVManage = lazy(() => import("@/pages/live-tv/LiveTVManage"));
const LiveTVSettings = lazy(() => import("@/pages/live-tv/LiveTVSettings"));

const PS5Layout = lazy(() => import("@/pages/ps5/PS5Layout"));
const PS5Overview = lazy(() => import("@/pages/ps5/PS5Overview"));
const PS5BookingPage = lazy(() => import("@/pages/ps5/PS5BookingPage"));
const PS5Reservations = lazy(() => import("@/pages/ps5/PS5Reservations"));
const PS5LiveSessions = lazy(() => import("@/pages/ps5/PS5LiveSessions"));

function GlobalTimerAlerts() {
  const { user, can } = useAuth();
  const audioContextRef = useRef(null);

  useEffect(() => {
    const unlockAudio = async () => {
      try {
        const AudioContextClass =
          window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) return;
        if (
          !audioContextRef.current ||
          audioContextRef.current.state === "closed"
        ) {
          audioContextRef.current = new AudioContextClass();
        }
        if (audioContextRef.current.state !== "running")
          await audioContextRef.current.resume();
      } catch (error) {
        console.warn("Could not unlock timer alert audio", error);
      }
    };
    window.addEventListener("cueops-unlock-timer-audio", unlockAudio);
    return () =>
      window.removeEventListener("cueops-unlock-timer-audio", unlockAudio);
  }, []);

  const playTimerAlertSound = () => {
    if (localStorage.getItem("cueops_timer_alerts_enabled") === "false") return;
    if (localStorage.getItem("cueops_timer_alert_sound") === "false") return;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    try {
      if (
        !audioContextRef.current ||
        audioContextRef.current.state === "closed"
      ) {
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
        "Notification" in window &&
        Notification.permission === "granted"
      ) {
        try {
          const notification = new Notification(title, {
            body,
            tag,
            renotify: false,
            requireInteraction: true,
          });
          notification.onclick = () => {
            window.focus();
            notification.close();
          };
        } catch (error) {
          console.warn("Desktop alert could not be shown", error);
        }
      }
    };

    const handleAlert = (message) => {
      const alert = message?.alert;
      if (!alert) return;

      if (message.type === "timer_warning") {
        if (localStorage.getItem("cueops_timer_alerts_enabled") === "false")
          return;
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
        showDesktopNotification(
          title,
          body,
          `cueops-session-ended-${stableId}`,
        );
      }
    };

    const connect = () => {
      if (!alive) return;
      const token = getStoredToken();
      if (!token) return;

      const wsUrl = new URL("/api/ws/alerts", BACKEND_URL);
      wsUrl.protocol = wsUrl.protocol === "https:" ? "wss:" : "ws:";

      socket = new WebSocket(wsUrl.toString());
      socket.onopen = () => {
        reconnectDelay = 1000;
        socket?.send(JSON.stringify({ type: "authenticate", token }));
      };
      socket.onmessage = (event) => {
        try {
          handleAlert(JSON.parse(event.data));
        } catch (error) {
          console.warn("Invalid realtime alert payload", error);
        }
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

  return null;
}

function CafeDefaultRedirect() {
  const { can } = useAuth();
  return <Navigate to={can("view_snacks") ? "menu" : "orders"} replace />;
}

function formatMaintenanceCountdown(endsAt, now) {
  if (!endsAt) return null;
  const endTime = new Date(endsAt).getTime();
  if (!Number.isFinite(endTime)) return null;

  const remainingSeconds = Math.max(0, Math.floor((endTime - now) / 1000));
  const hours = Math.floor(remainingSeconds / 3600);
  const minutes = Math.floor((remainingSeconds % 3600) / 60);
  const seconds = remainingSeconds % 60;

  return [hours, minutes, seconds]
    .map((value) => String(value).padStart(2, "0"))
    .join(":");
}

function MaintenanceScreen({ maintenance, onRetry }) {
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, []);

  const countdown = formatMaintenanceCountdown(maintenance?.ends_at, now);
  const hasEndTime = Boolean(countdown);
  const timerFinished = hasEndTime && countdown === "00:00:00";

  return (
    <main className="maintenance-screen" role="main">
      <div className="maintenance-orb maintenance-orb-one" aria-hidden="true" />
      <div className="maintenance-orb maintenance-orb-two" aria-hidden="true" />
      <div className="maintenance-ambient-glow" aria-hidden="true" />

      <motion.section
        className="maintenance-card"
        aria-labelledby="maintenance-title"
        initial={{ opacity: 0, y: 24, scale: 0.975, filter: "blur(8px)" }}
        animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
        transition={{ duration: 0.75, ease: [0.22, 1, 0.36, 1] }}
      >
        <motion.div
          className="maintenance-brand"
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.12, duration: 0.5 }}
        >
          <div className="maintenance-brand-mark">
            <img src="/logo.png" alt="" />
          </div>
          <span>CUE<span>OPS</span></span>
        </motion.div>

        <motion.div
          className="maintenance-illustration"
          aria-hidden="true"
          initial={{ opacity: 0, scale: 0.72, y: 10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ delay: 0.2, duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="maintenance-illustration-halo" />
          <div className="maintenance-illustration-ring maintenance-ring-outer" />
          <div className="maintenance-illustration-ring maintenance-ring-inner" />
          <motion.div
            className="maintenance-tool-icon"
            animate={{ y: [0, -4, 0], rotate: [-8, -2, -8] }}
            transition={{ duration: 4.8, repeat: Infinity, ease: "easeInOut" }}
          >
            <Wrench size={35} strokeWidth={1.6} />
          </motion.div>
          <span className="maintenance-spark maintenance-spark-one" />
          <span className="maintenance-spark maintenance-spark-two" />
          <span className="maintenance-spark maintenance-spark-three" />
          <span className="maintenance-spark maintenance-spark-four" />
        </motion.div>

        <motion.p
          className="maintenance-eyebrow"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.32, duration: 0.45 }}
        >WE'LL BE RIGHT BACK</motion.p>
        <motion.h1
          id="maintenance-title"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.4, duration: 0.55 }}
        >A little tune-up<br />is in progress.</motion.h1>
        <motion.p
          className="maintenance-message"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.49, duration: 0.5 }}
        >
          {maintenance?.message ||
            "We're making a few improvements to CueOps. Your club data is safe, and we'll be back shortly."}
        </motion.p>

        <motion.div
          className="maintenance-divider"
          initial={{ opacity: 0, scaleX: 0.7 }}
          animate={{ opacity: 1, scaleX: 1 }}
          transition={{ delay: 0.58, duration: 0.6 }}
        />

        <motion.div
          className="maintenance-countdown-label"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.62, duration: 0.45 }}
        >
          <Clock3 size={15} />
          <span>{hasEndTime ? "ESTIMATED TIME REMAINING" : "WE'RE WORKING ON IT"}</span>
        </motion.div>

        {hasEndTime ? (
          <motion.div
            className="maintenance-countdown"
            aria-live="off"
            aria-label={`Time remaining ${countdown}`}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.68, duration: 0.45 }}
          >
            {countdown.split(":").map((part, index) => (
              <React.Fragment key={index}>
                <div className="maintenance-time-unit">
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.span
                      key={`${index}-${part}`}
                      className="maintenance-time-value"
                      initial={{ opacity: 0, y: 7, filter: "blur(4px)" }}
                      animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                      exit={{ opacity: 0, y: -7, filter: "blur(4px)" }}
                      transition={{ duration: 0.18 }}
                    >{part}</motion.span>
                  </AnimatePresence>
                  <span className="maintenance-time-caption">
                    {["HOURS", "MINUTES", "SECONDS"][index]}
                  </span>
                </div>
                {index < 2 && (
                  <span className="maintenance-time-separator" aria-hidden="true">:</span>
                )}
              </React.Fragment>
            ))}
          </motion.div>
        ) : (
          <motion.div
            className="maintenance-no-estimate"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.68, duration: 0.45 }}
          >Back online as soon as possible</motion.div>
        )}

        {timerFinished && (
          <p className="maintenance-expired-note">
            The estimated time has passed. We're checking whether service is available.
          </p>
        )}

        <motion.div
          className="maintenance-footer"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.78, duration: 0.5 }}
        >
          <div className="maintenance-safe-note">
            <ShieldCheck size={17} />
            <span>Your data remains safe and secure</span>
          </div>
          <motion.button
            className="maintenance-retry"
            type="button"
            onClick={onRetry}
            whileHover={{ y: -2, scale: 1.025 }}
            whileTap={{ scale: 0.975 }}
            transition={{ type: "spring", stiffness: 420, damping: 24 }}
          >
            <RefreshCw size={15} />
            Check again
          </motion.button>
        </motion.div>
      </motion.section>

      <motion.p
        className="maintenance-bottom-note"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 1, duration: 0.8 }}
      >
        THANK YOU FOR YOUR PATIENCE <span>•</span> POWERED BY CUEOPS
      </motion.p>
    </main>
  );
}

function MaintenanceGate({ children }) {
  const { authStatus, refresh } = useAuth();
  const [maintenance, setMaintenance] = useState(null);
  const [checked, setChecked] = useState(false);
  const wasUnderMaintenance = useRef(false);

  const checkMaintenance = useCallback(async () => {
    try {
      const { data } = await api.get("/maintenance/status");
      const active = data?.maintenance === true;
      setMaintenance(active ? data : null);

      if (active) {
        wasUnderMaintenance.current = true;
      } else if (wasUnderMaintenance.current) {
        wasUnderMaintenance.current = false;
        if (getStoredToken()) {
          await refresh();
        }
      }
    } catch (error) {
      const payload = error?.response?.data;
      if (payload?.maintenance === true) {
        setMaintenance({
          maintenance: true,
          scope: payload.scope,
          message: payload.detail || payload.message,
          ends_at: payload.ends_at,
        });
        wasUnderMaintenance.current = true;
      }
      // A temporary status-check failure should not lock users out of the app.
    } finally {
      setChecked(true);
    }
  }, [refresh]);

  useEffect(() => {
    checkMaintenance();
    const interval = window.setInterval(checkMaintenance, 10000);
    return () => window.clearInterval(interval);
  }, [checkMaintenance, authStatus]);

  if (maintenance?.maintenance) {
    return (
      <MaintenanceScreen
        maintenance={maintenance}
        onRetry={checkMaintenance}
      />
    );
  }

  if (!checked) return <AppLoadingScreen />;
  return children;
}

function Protected({ children, perm, module }) {
  const { user, authStatus, can, moduleEnabled, refresh } = useAuth();

  if (authStatus === "checking") return <AppLoadingScreen />;

  if (authStatus === "unavailable")
    return (
      <div className="cueops-page min-h-screen flex items-center justify-center bg-theme-app">
        <PageState
          type="error"
          title="Unable to connect"
          description="We couldn't verify your login. Check your internet connection and try again."
          onRetry={refresh}
          actionLabel="Retry connection"
        />
      </div>
    );

  if (!user) return <Navigate to="/login" replace />;
  if (module && !moduleEnabled(module)) return <Navigate to="/dashboard" replace />;
  if (perm && !can(perm)) return <Navigate to="/dashboard" replace />;

  return children;
}

function getResolvedCueOpsTheme() {
  const savedTheme = localStorage.getItem("cueops_theme") || document.documentElement.dataset.theme || "dark";
  if (savedTheme === "system") {
    return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  }
  return savedTheme === "light" ? "light" : "dark";
}

export default function App() {
  const [toastTheme, setToastTheme] = useState(getResolvedCueOpsTheme);

  useEffect(() => {
    const syncTheme = (event) => {
      const requestedTheme = event?.detail?.theme || localStorage.getItem("cueops_theme") || document.documentElement.dataset.theme || "dark";
      setToastTheme(requestedTheme === "system"
        ? (window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark")
        : (requestedTheme === "light" ? "light" : "dark"));
    };
    const media = window.matchMedia("(prefers-color-scheme: light)");
    const handleSystemChange = () => {
      if (localStorage.getItem("cueops_theme") === "system") syncTheme();
    };
    window.addEventListener("cueops:theme-changed", syncTheme);
    window.addEventListener("cueops:preferences-updated", syncTheme);
    media.addEventListener?.("change", handleSystemChange);
    return () => {
      window.removeEventListener("cueops:theme-changed", syncTheme);
      window.removeEventListener("cueops:preferences-updated", syncTheme);
      media.removeEventListener?.("change", handleSystemChange);
    };
  }, []);

  return (
    <AuthProvider>
      <BrowserRouter>
        <Toaster theme={toastTheme} position="top-right" richColors closeButton />
        <SpeedInsights />
        <MaintenanceGate>
          <GlobalTimerAlerts />
          <Suspense fallback={<AppLoadingScreen />}>
            <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/register" element={<RegisterClub />} />
            <Route path="/table/:token" element={<PublicTableQR />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
            <Route path="/reset-password" element={<ResetPassword />} />

            <Route
              element={
                <Protected>
                  <AppLayout />
                </Protected>
              }
            >
              <Route path="/" element={<Navigate to="/dashboard" replace />} />

              <Route
                path="/dashboard"
                element={
                  <Protected perm="view_dashboard">
                    <Dashboard />
                  </Protected>
                }
              />

              <Route
                path="/tables"
                element={
                  <Protected perm="view_tables">
                    <Tables />
                  </Protected>
                }
              />

              <Route
                path="/sessions"
                element={
                  <Protected perm="view_sessions">
                    <Sessions />
                  </Protected>
                }
              />

              <Route path="/cafe" element={<CafeLayout />}>
                <Route
                  index
                  element={<CafeDefaultRedirect />}
                />
                <Route
                  path="menu"
                  element={
                    <Protected perm="view_snacks">
                      <Snacks />
                    </Protected>
                  }
                />
                <Route
                  path="orders"
                  element={
                    <Protected perm="view_food_orders">
                      <FoodOrders />
                    </Protected>
                  }
                />
                <Route
                  path="kitchen"
                  element={
                    <Protected perm="view_food_orders">
                      <Kitchen />
                    </Protected>
                  }
                />
              </Route>
              {/* Keep old links and bookmarks working after the Café navigation update. */}
              <Route path="/snacks" element={<Navigate to="/cafe/menu" replace />} />
              <Route path="/food-orders" element={<Navigate to="/cafe/orders" replace />} />

              <Route
                path="/expenses"
                element={
                  <Protected perm="view_expenses">
                    <Expenses />
                  </Protected>
                }
              />

              <Route
                path="/staff"
                element={
                  <Protected perm="view_staff">
                    <Staff />
                  </Protected>
                }
              />

              <Route
                path="/activity-log"
                element={
                  <Protected perm="view_activity_log">
                    <ActivityLog />
                  </Protected>
                }
              />

              <Route path="/bill/:id" element={<Bill />} />

            </Route>

            {/* Live TV is a standalone module with its own sidebar, like Credit and Bookings. */}
            <Route
              path="/live-tv"
              element={
                <Protected>
                  <LiveTVLayout />
                </Protected>
              }
            >
              <Route index element={<LiveTVOverview />} />
              <Route path="manage" element={<LiveTVManage />} />
              <Route path="settings" element={<LiveTVSettings />} />
            </Route>

            {/* Legacy URLs: keep profile and preferences inside SettingsLayout. */}
            <Route path="/profile" element={<Navigate to="/settings/profile" replace />} />
            <Route path="/preferences" element={<Navigate to="/settings/preferences" replace />} />

            <Route
              path="/reports"
              element={
                <Protected perm="view_reports">
                  <ReportsLayout />
                </Protected>
              }
            >
              <Route index element={<Navigate to="overview" replace />} />
              <Route
                path=":section"
                element={
                  <Protected perm="view_reports">
                    <Reports />
                  </Protected>
                }
              />
            </Route>

            <Route
              path="/credit"
              element={
                <Protected perm="view_credit" module="credit_management">
                  <CreditLayout />
                </Protected>
              }
            >
              <Route index element={<CreditOverview />} />
              <Route path="customers" element={<Customers />} />
              <Route path="customers/:id" element={<CustomerDetails />} />
              <Route path="transactions" element={<Transactions />} />
              <Route path="receipts" element={<PaymentReceipts />} />
              <Route path="receipts/:id" element={<CreditReceipt />} />
            </Route>

            <Route
              path="/bookings"
              element={
                <Protected perm="view_bookings" module="bookings">
                  <PS5Layout />
                </Protected>
              }
            >
              <Route index element={<PS5Overview />} />
              <Route path="bookings" element={<PS5BookingPage />} />
              <Route path="reservations" element={<PS5Reservations />} />
              <Route path="live" element={<PS5LiveSessions />} />
            </Route>

            <Route path="/ps5" element={<Navigate to="/bookings" replace />} />
            <Route path="/ps5/bookings" element={<Navigate to="/bookings/bookings" replace />} />
            <Route path="/ps5/reservations" element={<Navigate to="/bookings/reservations" replace />} />
            <Route path="/ps5/live" element={<Navigate to="/sessions" replace />} />
            <Route path="/ps5-bookings" element={<Navigate to="/bookings/bookings" replace />} />

            <Route
              path="/memberships"
              element={
                <Protected perm="view_memberships" module="memberships">
                  <MembershipLayout />
                </Protected>
              }
            >
              <Route index element={<MembershipOverview />} />
              <Route path="packages" element={<MembershipPackages />} />
              <Route path="members" element={<MembershipMembers />} />
              <Route path="game-records" element={<MembershipGameRecords />} />
            </Route>

            <Route
              path="/settings"
              element={
                <Protected perm="view_settings">
                  <SettingsLayout />
                </Protected>
              }
            >
              <Route index element={<Navigate to="/settings/timer-alerts" replace />} />
              <Route path="profile" element={<ProfileSettings />} />
              <Route path="preferences" element={<PreferencesSettings />} />
              <Route path="timer-alerts" element={<Settings />} />
              <Route path="game-management" element={<GameManagement />} />
              <Route path="happy-hours" element={<Protected perm="settings_update"><HappyHours /></Protected>} />
              <Route path="table-management" element={<TableManagement />} />
              <Route path="developer" element={<Protected perm="settings_update"><DeveloperSettings /></Protected>} />
            </Route>

            <Route path="*" element={<Navigate to="/dashboard" replace />} />
            </Routes>
          </Suspense>
        </MaintenanceGate>
      </BrowserRouter>
    </AuthProvider>
  );
}
