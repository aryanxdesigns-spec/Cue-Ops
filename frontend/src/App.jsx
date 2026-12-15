import React from "react";
import "@/App.css";
import "@/index.css";
import { lazy, Suspense } from "react";
import { SpeedInsights } from "@vercel/speed-insights/react";
import AppLoadingScreen from "@/components/states/AppLoadingScreen";
import PageState from "@/components/states/PageState";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { Toaster } from "sonner";
import { useCallback, useEffect, useRef, useState } from "react";
import { Wrench, ShieldCheck, Clock3, RefreshCw } from "lucide-react";
import api, { getStoredToken } from "@/lib/api";
import { AuthProvider, useAuth } from "@/lib/auth";
import AppLayout from "@/components/AppLayout";
import Login from "@/pages/Login";

const Dashboard = lazy(() => import("@/pages/Dashboard"));
const Tables = lazy(() => import("@/pages/Tables"));
const Sessions = lazy(() => import("@/pages/Sessions"));
const Snacks = lazy(() => import("@/pages/Snacks"));
const FoodOrders = lazy(() => import("@/pages/FoodOrders"));
const Reports = lazy(() => import("@/pages/Reports"));
const ReportsLayout = lazy(() => import("@/pages/ReportsLayout"));
const Expenses = lazy(() => import("@/pages/Expenses"));
const Staff = lazy(() => import("@/pages/Staff"));

const Settings = lazy(() => import("@/pages/settings/Settings"));
const GameManagement = lazy(() => import("@/pages/settings/GameManagement"));
const TableManagement = lazy(() => import("@/pages/settings/TableManagement"));
const SettingsLayout = lazy(() => import("@/pages/settings/SettingsLayout"));
const DeveloperSettings = lazy(() => import("@/pages/settings/DeveloperSettings"));

const Bill = lazy(() => import("@/pages/Bill"));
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

const PS5Layout = lazy(() => import("@/pages/ps5/PS5Layout"));
const PS5Overview = lazy(() => import("@/pages/ps5/PS5Overview"));
const PS5BookingPage = lazy(() => import("@/pages/ps5/PS5BookingPage"));
const PS5Reservations = lazy(() => import("@/pages/ps5/PS5Reservations"));
const PS5LiveSessions = lazy(() => import("@/pages/ps5/PS5LiveSessions"));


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

      <section className="maintenance-card" aria-labelledby="maintenance-title">
        <div className="maintenance-brand">
          <div className="maintenance-brand-mark">
            <img src="/logo.png" alt="" />
          </div>
          <span>CUE<span>OPS</span></span>
        </div>

        <div className="maintenance-illustration" aria-hidden="true">
          <div className="maintenance-illustration-ring maintenance-ring-outer" />
          <div className="maintenance-illustration-ring maintenance-ring-inner" />
          <div className="maintenance-tool-icon">
            <Wrench size={35} strokeWidth={1.6} />
          </div>
          <span className="maintenance-spark maintenance-spark-one" />
          <span className="maintenance-spark maintenance-spark-two" />
          <span className="maintenance-spark maintenance-spark-three" />
        </div>

        <p className="maintenance-eyebrow">WE'LL BE RIGHT BACK</p>
        <h1 id="maintenance-title">A little tune-up<br />is in progress.</h1>
        <p className="maintenance-message">
          {maintenance?.message ||
            "We're making a few improvements to CueOps. Your club data is safe, and we'll be back shortly."}
        </p>

        <div className="maintenance-divider" />

        <div className="maintenance-countdown-label">
          <Clock3 size={15} />
          <span>{hasEndTime ? "ESTIMATED TIME REMAINING" : "WE'RE WORKING ON IT"}</span>
        </div>

        {hasEndTime ? (
          <div className="maintenance-countdown" aria-live="off" aria-label={`Time remaining ${countdown}`}>
            {countdown.split(":").map((part, index) => (
              <React.Fragment key={index}>
                <div className="maintenance-time-unit">
                  <span className="maintenance-time-value">{part}</span>
                  <span className="maintenance-time-caption">
                    {["HOURS", "MINUTES", "SECONDS"][index]}
                  </span>
                </div>
                {index < 2 && (
                  <span className="maintenance-time-separator" aria-hidden="true">:</span>
                )}
              </React.Fragment>
            ))}
          </div>
        ) : (
          <div className="maintenance-no-estimate">Back online as soon as possible</div>
        )}

        {timerFinished && (
          <p className="maintenance-expired-note">
            The estimated time has passed. We're checking whether service is available.
          </p>
        )}

        <div className="maintenance-footer">
          <div className="maintenance-safe-note">
            <ShieldCheck size={17} />
            <span>Your data remains safe and secure</span>
          </div>
          <button className="maintenance-retry" type="button" onClick={onRetry}>
            <RefreshCw size={15} />
            Check again
          </button>
        </div>
      </section>

      <p className="maintenance-bottom-note">
        THANK YOU FOR YOUR PATIENCE <span>•</span> POWERED BY CUEOPS
      </p>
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
      <div className="min-h-screen flex items-center justify-center bg-[#0A0A0A]">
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

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Toaster theme="dark" position="top-right" richColors closeButton />
        <SpeedInsights />
        <MaintenanceGate>
          <Suspense fallback={<AppLoadingScreen />}>
            <Routes>
            <Route path="/login" element={<Login />} />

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

              <Route
                path="/snacks"
                element={
                  <Protected perm="view_snacks">
                    <Snacks />
                  </Protected>
                }
              />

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

              <Route path="/bill/:id" element={<Bill />} />

              <Route
                path="/food-orders"
                element={
                  <Protected perm="view_food_orders">
                    <FoodOrders />
                  </Protected>
                }
              />
            </Route>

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
              <Route index element={<Navigate to="timer-alerts" replace />} />
              <Route path="timer-alerts" element={<Settings />} />
              <Route path="game-management" element={<GameManagement />} />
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
