import { useTranslation } from "react-i18next";
import i18n from "@/i18n";

import { useEffect, useState } from "react";
import { motion } from "motion/react";
import api, { inr } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import DashboardSkeleton from "@/components/states/DashboardSkeleton";
import {
  IndianRupee,
  Activity,
  Layers,
  UtensilsCrossed,
  TrendingUp,
  Coffee,
  Trophy,
  Play,
  Wallet,
  PlusCircle,
  RotateCcw,
  Receipt,
  Eye,
  EyeOff,
} from "lucide-react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  AreaChart,
  Area,
  PieChart,
  Pie,
  Cell,
  Legend,
} from "recharts";
import { Link } from "react-router-dom";
import AddFoodModal from "@/components/AddFoodModal";
import PageState from "@/components/states/PageState";

const COLORS = ["#15803d", "#f59e0b", "#3b82f6", "#a855f7", "#ef4444"];

const DEFAULT_DATE_TIME_PREFERENCES = {
  timezone: "Asia/Kolkata",
  date_format: "DD/MM/YYYY",
  time_format: "12h",
};

function formatPreferenceDateTime(value, preferences) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";

  const timezone = preferences?.timezone || DEFAULT_DATE_TIME_PREFERENCES.timezone;
  const dateFormat = preferences?.date_format || DEFAULT_DATE_TIME_PREFERENCES.date_format;
  const timeFormat = preferences?.time_format || DEFAULT_DATE_TIME_PREFERENCES.time_format;

  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date).reduce((result, part) => {
      result[part.type] = part.value;
      return result;
    }, {});

    let formattedDate = `${parts.day}/${parts.month}/${parts.year}`;
    if (dateFormat === "MM/DD/YYYY") formattedDate = `${parts.month}/${parts.day}/${parts.year}`;
    if (dateFormat === "YYYY-MM-DD") formattedDate = `${parts.year}-${parts.month}-${parts.day}`;
    if (dateFormat === "DD MMM YYYY") {
      formattedDate = new Intl.DateTimeFormat("en-GB", {
        timeZone: timezone, day: "2-digit", month: "short", year: "numeric",
      }).format(date);
    }
    if (dateFormat === "MMM DD, YYYY") {
      formattedDate = new Intl.DateTimeFormat("en-US", {
        timeZone: timezone, month: "short", day: "2-digit", year: "numeric",
      }).format(date);
    }

    const formattedTime = new Intl.DateTimeFormat("en-IN", {
      timeZone: timezone,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: timeFormat !== "24h",
    }).format(date);

    return `${formattedDate}, ${formattedTime}`;
  } catch {
    return date.toLocaleString();
  }
}


function StatCard({ icon: Icon, label, value, hint, accent = "green", className = "" }) {
  const accentMap = {
    green: {
      icon: "text-green-400",
      tile: "bg-green-500/10 border-green-500/20",
      glow: "bg-green-500/10",
    },
    amber: {
      icon: "text-amber-400",
      tile: "bg-amber-500/10 border-amber-500/20",
      glow: "bg-amber-500/10",
    },
    blue: {
      icon: "text-blue-400",
      tile: "bg-blue-500/10 border-blue-500/20",
      glow: "bg-blue-500/10",
    },
    red: {
      icon: "text-red-400",
      tile: "bg-red-500/10 border-red-500/20",
      glow: "bg-red-500/10",
    },
  };

  const tone = accentMap[accent] || accentMap.green;
  const isAvailability = label === "Available Tables" || label === "Available PS5";

  return (
    <motion.div
      data-testid={`stat-${label.toLowerCase().replace(/\s+/g, "-")}`}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      whileHover={{ y: -2 }}
      transition={{ duration: 0.22, ease: "easeOut" }}
      className={`relative min-w-0 overflow-hidden rounded-xl border border-[var(--border-default)] bg-[var(--surface-card)] p-3.5 sm:p-4 transition-colors duration-200 hover:border-[#3a3a3a] hover:bg-[var(--surface-raised)] flex flex-col justify-between h-full min-h-[116px] ${className}`}
    >
      <div className={`absolute -top-10 -right-10 h-28 w-28 rounded-full blur-2xl pointer-events-none ${tone.glow}`} />

      {isAvailability ? (
        <>
          <div className="relative flex min-w-0 items-center gap-2.5">
            <div className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${tone.tile}`}>
              <Icon className={`w-[17px] h-[17px] ${tone.icon}`} />
            </div>
            <span className="text-[11px] sm:text-xs font-semibold text-theme-secondary leading-tight truncate">
              {label}
            </span>
          </div>

          <div className="relative flex items-baseline gap-1.5 pl-0.5 mt-2">
            <span className="text-[27px] sm:text-[30px] font-semibold tracking-tight font-mono leading-none text-theme-primary tabular-nums">
              {value}
            </span>
            {hint && (
              <span className="text-[10px] sm:text-[11px] text-theme-subtle leading-tight">
                {hint}
              </span>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="relative flex min-w-0 items-center gap-2.5">
            <div className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${tone.tile}`}>
              <Icon className={`w-[17px] h-[17px] ${tone.icon}`} />
            </div>
            <div className="min-w-0">
              <div className="text-[10px] sm:text-[11px] uppercase tracking-[0.12em] text-theme-secondary font-bold leading-tight truncate">
                {label}
              </div>
              {hint && (
                <div className="mt-0.5 text-[10px] text-theme-subtle leading-tight truncate">
                  {hint}
                </div>
              )}
            </div>
          </div>

          <div className="relative min-w-0 mt-3 text-[23px] sm:text-[26px] xl:text-[27px] font-bold tracking-tight font-mono leading-tight text-theme-primary tabular-nums break-words">
            {value}
          </div>
        </>
      )}
    </motion.div>
  );
}

function RevenueHeroCard({ total, detailsVisible }) {
  return (
    <motion.div
      data-testid="stat-todays-revenue"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      whileHover={{ y: -2 }}
      transition={{ duration: 0.28, ease: "easeOut" }}
      className="dashboard-revenue-hero relative min-w-0 overflow-hidden bg-gradient-to-br from-[#0f1f14] via-[#141414] to-[#141414] border border-green-700/30 rounded-2xl p-5 sm:p-6 lg:p-7 hover:border-green-700/50 transition-colors flex flex-col justify-between h-full min-h-[230px] xl:min-h-0"
    >
      <div className="absolute -top-24 -right-20 w-96 h-96 rounded-full bg-gradient-to-br from-green-600/25 to-transparent opacity-40 blur-3xl pointer-events-none" />

      <div className="absolute -bottom-32 -left-20 w-80 h-80 rounded-full bg-gradient-to-tr from-green-700/15 to-transparent opacity-30 blur-3xl pointer-events-none" />

      <div className="flex items-center gap-3 relative min-w-0">
        <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl bg-green-700/15 border border-green-700/40 flex items-center justify-center shrink-0">
          <IndianRupee className="w-5 h-5 sm:w-6 sm:h-6 text-green-400" />
        </div>

        <div className="min-w-0">
          <div className="text-xs sm:text-sm uppercase tracking-[0.16em] sm:tracking-[0.22em] text-green-400 font-bold">
            {i18n.t("dashboard.todaysRevenue")}
          </div>

          <div className="text-[10px] sm:text-xs text-theme-subtle uppercase tracking-wider mt-0.5">
            {i18n.t("dashboard.totalRevenueToday")}
          </div>
        </div>
      </div>

      <div className="relative mt-6 sm:mt-8">
        <div className="text-3xl sm:text-[44px] xl:text-[52px] font-bold tracking-tight font-mono leading-tight text-green-400 tabular-nums break-words">
          {detailsVisible ? inr(total) : "••••••••"}
        </div>

        <div className="mt-3 text-[10px] sm:text-xs text-theme-subtle uppercase tracking-[0.14em] sm:tracking-[0.18em] font-bold">
          {i18n.t("dashboard.salesCredit")}
        </div>
      </div>
    </motion.div>
  );
}

export default function Dashboard() {
  useTranslation();
  const { can, moduleEnabled } = useAuth();

  const [stats, setStats] = useState(null);
  const [charts, setCharts] = useState(null);
  const [recent, setRecent] = useState({ sessions: [], bills: [] });
  const [showAddFood, setShowAddFood] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [detailsVisible, setDetailsVisible] = useState(false);
  const [dateTimePreferences, setDateTimePreferences] = useState(DEFAULT_DATE_TIME_PREFERENCES);

  useEffect(() => {
    let active = true;
    api.get("/settings/preferences")
      .then(({ data }) => {
        if (active) {
          setDateTimePreferences({
            ...DEFAULT_DATE_TIME_PREFERENCES,
            ...(data || {}),
          });
        }
      })
      .catch(() => {
        // Keep the safe defaults if preferences cannot be loaded.
      });

    const handlePreferencesUpdated = (event) => {
      if (event.detail) {
        setDateTimePreferences((current) => ({ ...current, ...event.detail }));
      }
    };
    window.addEventListener("cueops:preferences-updated", handlePreferencesUpdated);
    return () => {
      active = false;
      window.removeEventListener("cueops:preferences-updated", handlePreferencesUpdated);
    };
  }, []);

  // Financial details stay hidden by default. A reveal lasts for 10 seconds.
  useEffect(() => {
    if (!detailsVisible) return undefined;

    const hideTimer = setTimeout(() => {
      setDetailsVisible(false);
    }, 10000);

    return () => clearTimeout(hideTimer);
  }, [detailsVisible]);

  const showRevenue = can("view_revenue");
  const creditManagementEnabled = moduleEnabled("credit_management");
  // Count the compact KPI cards beside Today's Revenue (excluding the hero card).
  const sideKpiCount = 1 + (showRevenue ? 3 + (creditManagementEnabled ? 3 : 0) : 0);
  const useThreeByThreeKpiLayout = sideKpiCount > 4;
  const canCreateFoodOrder = can("food_orders_create");
  const canStartSession = can("sessions_start");
  const canViewTables = can("view_tables");
  const canViewSessions = can("view_sessions");

  const load = async () => {
    try {
      const [s, c, r] = await Promise.all([
        api.get("/dashboard/stats"),
        api.get("/dashboard/charts"),
        api.get("/dashboard/recent"),
      ]);

      setStats(s.data);
      setCharts(c.data);
      setRecent(r.data);
      setLoadError(false);

      return true;
    } catch (error) {
      console.error("Dashboard load failed:", error);

      if (stats === null) {
        setLoadError(true);
      }

      return false;
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    load();

    const interval = setInterval(load, 30000);

    return () => clearInterval(interval);
  }, []);

  if (isLoading) {
    return <DashboardSkeleton />;
  }

  if (loadError && stats === null) {
    return (
      <PageState
        type="error"
        title="Dashboard unavailable"
        description="We couldn't load your dashboard. Check your connection and try again."
        onRetry={load}
        actionLabel="Retry"
      />
    );
  }

  return (
    <div
      className="cueops-page w-full min-w-0 space-y-6 sm:space-y-8 overflow-x-hidden"
      data-testid="dashboard-page"
    >
      {/* Header and Quick Actions */}
      <div className="flex flex-col xl:flex-row xl:items-end xl:justify-between gap-4 min-w-0">
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-4xl lg:text-5xl font-bold tracking-tight">
            {i18n.t("dashboard.title")}
          </h1>

          <p className="text-sm sm:text-base text-theme-muted mt-2">
            {i18n.t("dashboard.subtitle")}
          </p>
        </div>

        {/* Quick actions share the header row on wide screens */}
        <div className="grid grid-cols-2 items-stretch gap-2 sm:flex sm:flex-row sm:items-center sm:gap-3 w-full xl:w-auto xl:shrink-0">
          {showRevenue && (
            <button
              type="button"
              onClick={() => setDetailsVisible((visible) => !visible)}
              aria-label={detailsVisible ? "Hide dashboard financial details" : "Show dashboard financial details for 10 seconds"}
              aria-pressed={detailsVisible}
              title={detailsVisible ? "Hide financial details" : "Show financial details for 10 seconds"}
              data-testid="toggle-dashboard-details"
              className="group w-full sm:flex-1 xl:flex-none sm:w-auto min-h-11 px-3 py-2 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-card)] hover:bg-[var(--surface-hover)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97] active:brightness-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-500/70 text-theme-primary font-semibold flex items-center justify-center gap-2 transition-all duration-150 ease-out motion-reduce:transform-none text-sm"
            >
              {detailsVisible ? <EyeOff className="w-4 h-4 transition-transform duration-200 group-hover:scale-110" /> : <Eye className="w-4 h-4 transition-transform duration-200 group-hover:scale-110" />}
              <span>{detailsVisible ? "Hide details" : "Show details (10s)"}</span>
            </button>
          )}
          {canCreateFoodOrder && <button
            onClick={() => setShowAddFood(true)}
            className="group w-full min-w-0 sm:flex-1 xl:flex-none xl:w-auto xl:min-w-[170px] min-h-12 px-2.5 sm:px-5 py-3 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-card)] hover:bg-[var(--surface-hover)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97] active:brightness-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-500/70 text-theme-primary font-semibold flex items-center justify-center gap-2 transition-all duration-150 ease-out motion-reduce:transform-none text-xs sm:text-base text-center"
            data-testid="add-food-btn"
          >
            <UtensilsCrossed className="w-4 h-4 shrink-0 transition-transform duration-200 group-hover:-rotate-12 group-hover:scale-110" />
            <span>{i18n.t("dashboard.addFood")}</span>
          </button>}

          {canViewTables && canStartSession && <Link
            to="/tables?type=tables"
            className="group w-full min-w-0 sm:flex-1 xl:flex-none xl:w-auto xl:min-w-[170px] min-h-12 px-2.5 sm:px-5 py-3 rounded-xl bg-green-700 hover:bg-green-800 hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97] active:brightness-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-400/80 text-white font-semibold flex items-center justify-center gap-2 transition-all duration-150 ease-out motion-reduce:transform-none text-xs sm:text-base text-center"
            data-testid="quick-start-table-btn"
          >
            <Play className="w-4 h-4 shrink-0 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:scale-110" />
            <span>{i18n.t("dashboard.startSessions")}</span>
          </Link>}

          {canViewSessions && <Link
            to="/sessions"
            className="group w-full min-w-0 sm:flex-1 xl:flex-none xl:w-auto xl:min-w-[170px] min-h-12 px-2.5 sm:px-5 py-3 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-card)] hover:bg-[var(--surface-hover)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97] active:brightness-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-500/70 text-theme-primary font-semibold flex items-center justify-center gap-2 transition-all duration-150 ease-out motion-reduce:transform-none text-xs sm:text-base text-center"
            data-testid="view-sessions-btn"
          >
            <Activity className="w-4 h-4 shrink-0 transition-transform duration-200 group-hover:scale-110" />
            <span>{i18n.t("dashboard.viewSessions")}</span>
          </Link>}
        </div>
      </div>

      {/* KPI Cards */}
      <div
        className={`grid grid-cols-2 sm:grid-cols-3 ${useThreeByThreeKpiLayout ? "xl:grid-cols-5" : "xl:grid-cols-4"} xl:auto-rows-[132px] gap-3 xl:gap-3`}
      >
        {showRevenue && (
          <div className={`col-span-2 sm:col-span-3 xl:col-span-2 ${useThreeByThreeKpiLayout ? "xl:row-span-3" : "xl:row-span-2"} min-w-0`}>
            <RevenueHeroCard total={stats?.today_revenue || 0} detailsVisible={detailsVisible} />
          </div>
        )}

        <StatCard
          icon={Layers}
          label="Available Tables"
          value={stats?.available_tables ?? "—"}
          accent="green"
          hint={`of ${stats?.total_tables ?? 0} tables`}
        />

        {showRevenue && (
          <StatCard
            icon={Trophy}
            label="Game Revenue"
            value={detailsVisible ? inr(
              (stats?.today_revenue || 0) -
              (stats?.snacks_revenue || 0)
            ) : "••••••"}
            accent="green"
            hint="Today's Game Revenue"
          />
        )}

        {showRevenue && (
          <StatCard
            icon={Coffee}
            label="Snack Revenue"
            value={detailsVisible ? inr(stats?.snacks_revenue) : "••••••"}
            accent="amber"
            hint="Today's Snack Revenue"
          />
        )}

        {showRevenue && (
          <StatCard
            icon={Receipt}
            label="Expenses"
            value={detailsVisible ? inr(stats?.today_expenses || 0) : "••••••"}
            accent="red"
            hint="Today's recorded expenses"
          />
        )}

        {showRevenue && creditManagementEnabled && (
          <StatCard
            icon={Wallet}
            label="Cash Collected"
            value={detailsVisible ? inr(stats?.cash_collected || 0) : "••••••"}
            accent="green"
            hint="Actual money received today"
          />
        )}

        {showRevenue && creditManagementEnabled && (
          <StatCard
            icon={PlusCircle}
            label="Credit Added"
            value={detailsVisible ? inr(stats?.credit_added || 0) : "••••••"}
            accent="amber"
            hint="Original value of credit bills created today"
          />
        )}

        {showRevenue && creditManagementEnabled && (
          <StatCard
            icon={RotateCcw}
            label="Credit Recovered"
            value={detailsVisible ? inr(stats?.credit_recovered || 0) : "••••••"}
            accent="blue"
            hint="Old customer credit collected today"
          />
        )}
      </div>

      {/* Revenue Chart and Top Snacks */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6 min-w-0">
        {showRevenue && (
          <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.28, delay: 0.08 }} className="min-w-0 lg:col-span-2 bg-[var(--surface-card)] border border-[var(--border-default)] rounded-2xl p-4 sm:p-6">
            <div className="flex items-center justify-between mb-6 gap-3">
              <div className="min-w-0">
                <h3 className="text-lg font-bold">
                  {i18n.t("dashboard.dailyRevenue")}
                </h3>
                <p className="text-sm text-theme-subtle">
                  {i18n.t("dashboard.revenueTrajectory")}
                </p>
              </div>

              <TrendingUp className="w-5 h-5 text-green-500 shrink-0" />
            </div>

            <div className="h-56 sm:h-64 min-w-0">
              {!detailsVisible ? (
                <div className="h-full flex items-center justify-center rounded-xl border border-dashed border-[var(--border-strong)] text-theme-subtle text-sm">
                  Financial chart hidden. Select “Show details” to reveal it for 10 seconds.
                </div>
              ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={charts?.daily || []}>
                  <defs>
                    <linearGradient id="rev" x1="0" y1="0" x2="0" y2="1">
                      <stop
                        offset="0%"
                        stopColor="#22c55e"
                        stopOpacity={0.5}
                      />
                      <stop
                        offset="100%"
                        stopColor="#22c55e"
                        stopOpacity={0}
                      />
                    </linearGradient>
                  </defs>

                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="var(--chart-grid)"
                  />

                  <XAxis
                    dataKey="date"
                    stroke="var(--chart-axis)"
                    fontSize={12}
                  />

                  <YAxis
                    stroke="var(--chart-axis)"
                    fontSize={12}
                    width={45}
                  />

                  <Tooltip
                    contentStyle={{
                      background: "var(--chart-tooltip-bg)",
                      border: "1px solid var(--chart-tooltip-border)",
                      borderRadius: 12,
                    }}
                    labelStyle={{ color: "var(--text-primary)" }}
                  />

                  <Area
                    isAnimationActive={false}
                    type="monotone"
                    dataKey="revenue"
                    stroke="#22c55e"
                    fill="url(#rev)"
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
              )}
            </div>
          </motion.div>
        )}

        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.28, delay: 0.12 }}
          className={`min-w-0 bg-[var(--surface-card)] border border-[var(--border-default)] rounded-2xl p-4 sm:p-6 ${
            showRevenue ? "" : "lg:col-span-3"
          }`}
        >
          <h3 className="text-lg font-bold mb-2">
            {i18n.t("dashboard.topSnacks")}
          </h3>

          <p className="text-sm text-theme-subtle mb-4">
            {i18n.t("dashboard.bestSellers")}
          </p>

          <div className="h-56 min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  isAnimationActive={false}
                  data={charts?.snack_sales || []}
                  dataKey="qty"
                  nameKey="name"
                  outerRadius={75}
                  innerRadius={45}
                  paddingAngle={3}
                >
                  {(charts?.snack_sales || []).map((_, i) => (
                    <Cell
                      key={i}
                      fill={COLORS[i % COLORS.length]}
                    />
                  ))}
                </Pie>

                <Tooltip
                  contentStyle={{
                    background: "var(--chart-tooltip-bg)",
                    border: "1px solid var(--chart-tooltip-border)",
                    borderRadius: 12,
                  }}
                />

                <Legend
                  wrapperStyle={{
                    fontSize: 11,
                    color: "var(--text-muted)",
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </motion.div>
      </div>

      {/* Peak Hours */}
      <div className="min-w-0 bg-[var(--surface-card)] border border-[var(--border-default)] rounded-2xl p-4 sm:p-6">
        <h3 className="text-lg font-bold mb-2">
          {i18n.t("dashboard.peakHours")}
        </h3>

        <p className="text-sm text-theme-subtle mb-4">
          {i18n.t("dashboard.sessionsByHour")}
        </p>

        <div className="h-52 sm:h-56 min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={charts?.peak_hours || []}>
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="var(--chart-grid)"
              />

              <XAxis
                dataKey="hour"
                stroke="var(--chart-axis)"
                fontSize={11}
              />

              <YAxis
                stroke="var(--chart-axis)"
                fontSize={11}
              />

              <Tooltip
                contentStyle={{
                  background: "var(--chart-tooltip-bg)",
                  border: "1px solid var(--chart-tooltip-border)",
                  borderRadius: 12,
                }}
              />

              <Bar
                isAnimationActive={false}
                dataKey="sessions"
                fill="#15803d"
                radius={[6, 6, 0, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Recent Sessions and Bills */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6 min-w-0">
        <div className="min-w-0 bg-[var(--surface-card)] border border-[var(--border-default)] rounded-2xl p-4 sm:p-6">
          <h3 className="text-lg font-bold mb-4">
            {i18n.t("dashboard.recentSessions")}
          </h3>

          <div className="space-y-2">
            {recent.sessions.length === 0 && (
              <div className="text-theme-subtle text-sm">
                {i18n.t("dashboard.noSessions")}
              </div>
            )}

            {recent.sessions.map((s) => (
              <div
                key={s.id}
                className="flex items-center justify-between gap-3 p-3 rounded-lg bg-[var(--surface-input)] border border-[var(--surface-hover)]"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-sm break-words">
                    Table {s.table_number}{" "}
                    {s.customer_name && (
                      <span className="text-theme-subtle">
                        · {s.customer_name}
                      </span>
                    )}
                  </div>

                  <div className="text-xs text-theme-subtle mt-1">
                    {formatPreferenceDateTime(s.start_time, dateTimePreferences)}
                  </div>
                </div>

                <span
                  className={`shrink-0 text-xs px-2 py-1 rounded-full uppercase font-bold ${
                    s.status === "active"
                      ? "bg-amber-500/10 text-amber-400"
                      : "bg-green-500/10 text-green-400"
                  }`}
                >
                  {s.status}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="min-w-0 bg-[var(--surface-card)] border border-[var(--border-default)] rounded-2xl p-4 sm:p-6">
          <h3 className="text-lg font-bold mb-4">
            {i18n.t("dashboard.recentBills")}
          </h3>

          <div className="space-y-2">
            {!showRevenue && (
              <div className="text-theme-subtle text-sm">
                Financial info hidden. Ask an admin for the "View Revenue"
                permission.
              </div>
            )}

            {showRevenue && recent.bills.length === 0 && (
              <div className="text-theme-subtle text-sm">
                {i18n.t("dashboard.noBills")}
              </div>
            )}

            {showRevenue &&
              recent.bills.map((s) => (
                <Link
                  to={`/bill/${s.id}`}
                  key={s.id}
                  className="flex items-center justify-between gap-3 p-3 rounded-lg bg-[var(--surface-input)] border border-[var(--surface-hover)] hover:border-green-700/40 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-sm font-mono">
                      {s.invoice_no}
                    </div>

                    <div className="text-xs text-theme-subtle mt-1">
                      Table {s.table_number} · {s.duration_minutes} min
                    </div>
                  </div>

                  <div className="shrink-0 font-bold font-mono text-sm sm:text-base text-green-400">
                    {detailsVisible ? inr(s.grand_total) : "••••••"}
                  </div>
                </Link>
              ))}
          </div>
        </div>
      </div>

      {/* Add Food Modal */}
      {canCreateFoodOrder && <AddFoodModal
        open={showAddFood}
        onClose={() => setShowAddFood(false)}
      />}
    </div>
  );
}
