
import { useEffect, useState } from "react";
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
  Gamepad2,
  Wallet,
  PlusCircle,
  RotateCcw,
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
    <div
      data-testid={`stat-${label.toLowerCase().replace(/\s+/g, "-")}`}
      className={`relative min-w-0 overflow-hidden rounded-xl border border-[#292929] bg-[#151515] p-3 sm:p-3.5 transition-all duration-200 hover:border-[#3a3a3a] hover:bg-[#181818] fade-up flex flex-col justify-between h-full min-h-[104px] ${className}`}
    >
      <div className={`absolute -top-10 -right-10 h-28 w-28 rounded-full blur-2xl pointer-events-none ${tone.glow}`} />

      {isAvailability ? (
        <>
          <div className="relative flex min-w-0 items-center gap-2.5">
            <div className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${tone.tile}`}>
              <Icon className={`w-[17px] h-[17px] ${tone.icon}`} />
            </div>
            <span className="text-[11px] sm:text-xs font-semibold text-gray-200 leading-tight truncate">
              {label}
            </span>
          </div>

          <div className="relative flex items-baseline gap-1.5 pl-0.5 mt-2">
            <span className="text-[27px] sm:text-[30px] font-semibold tracking-tight font-mono leading-none text-white tabular-nums">
              {value}
            </span>
            {hint && (
              <span className="text-[10px] sm:text-[11px] text-gray-500 leading-tight">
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
              <div className="text-[10px] sm:text-[11px] uppercase tracking-[0.12em] text-gray-300 font-bold leading-tight truncate">
                {label}
              </div>
              {hint && (
                <div className="mt-0.5 text-[10px] text-gray-500 leading-tight truncate">
                  {hint}
                </div>
              )}
            </div>
          </div>

          <div className="relative min-w-0 mt-3 text-[23px] sm:text-[26px] xl:text-[27px] font-bold tracking-tight font-mono leading-tight text-white tabular-nums break-words">
            {value}
          </div>
        </>
      )}
    </div>
  );
}

function RevenueHeroCard({ total }) {
  return (
    <div
      data-testid="stat-todays-revenue"
      className="relative min-w-0 overflow-hidden bg-gradient-to-br from-[#0f1f14] via-[#141414] to-[#141414] border border-green-700/30 rounded-2xl p-5 sm:p-6 lg:p-7 hover:border-green-700/50 transition-colors fade-up flex flex-col justify-between h-full min-h-[230px] xl:min-h-0"
    >
      <div className="absolute -top-24 -right-20 w-96 h-96 rounded-full bg-gradient-to-br from-green-600/25 to-transparent opacity-40 blur-3xl pointer-events-none" />

      <div className="absolute -bottom-32 -left-20 w-80 h-80 rounded-full bg-gradient-to-tr from-green-700/15 to-transparent opacity-30 blur-3xl pointer-events-none" />

      <div className="flex items-center gap-3 relative min-w-0">
        <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl bg-green-700/15 border border-green-700/40 flex items-center justify-center shrink-0">
          <IndianRupee className="w-5 h-5 sm:w-6 sm:h-6 text-green-400" />
        </div>

        <div className="min-w-0">
          <div className="text-xs sm:text-sm uppercase tracking-[0.16em] sm:tracking-[0.22em] text-green-400 font-bold">
            Today's Revenue
          </div>

          <div className="text-[10px] sm:text-xs text-gray-500 uppercase tracking-wider mt-0.5">
            Total Revenue Today
          </div>
        </div>
      </div>

      <div className="relative mt-6 sm:mt-8">
        <div className="text-3xl sm:text-[44px] xl:text-[52px] font-bold tracking-tight font-mono leading-tight text-green-400 tabular-nums break-words">
          {inr(total)}
        </div>

        <div className="mt-3 text-[10px] sm:text-xs text-gray-500 uppercase tracking-[0.14em] sm:tracking-[0.18em] font-bold">
          Total sales value, including customer credit
        </div>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const { can } = useAuth();

  const [stats, setStats] = useState(null);
  const [charts, setCharts] = useState(null);
  const [recent, setRecent] = useState({ sessions: [], bills: [] });
  const [showAddFood, setShowAddFood] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const showRevenue = can("view_revenue");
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
      className="w-full min-w-0 space-y-6 sm:space-y-8 overflow-x-hidden"
      data-testid="dashboard-page"
    >
      {/* Header and Quick Actions */}
      <div className="flex flex-col gap-5 min-w-0">
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-4xl lg:text-5xl font-bold tracking-tight">
            Today's Performance
          </h1>

          <p className="text-sm sm:text-base text-gray-400 mt-2">
            Live snapshot of your club. Auto-refreshes every 30s.
          </p>
        </div>

        {/* Responsive Quick Actions */}
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-2 sm:gap-3 w-full">
          {canCreateFoodOrder && <button
            onClick={() => setShowAddFood(true)}
            className="w-full min-w-0 h-auto min-h-12 px-2 sm:px-5 py-3 rounded-xl border border-[#333] bg-[#141414] hover:bg-[#1c1c1c] text-white font-semibold flex items-center justify-center gap-2 transition-all text-xs sm:text-base text-center"
            data-testid="add-food-btn"
          >
            <UtensilsCrossed className="w-4 h-4 shrink-0" />
            <span>Add Food</span>
          </button>}

          {canViewTables && canStartSession && <Link
            to="/tables?type=tables"
            className="w-full min-w-0 min-h-12 px-2 sm:px-5 py-3 rounded-xl bg-green-700 hover:bg-green-800 text-white font-semibold flex items-center justify-center gap-2 transition-all text-xs sm:text-base text-center"
            data-testid="quick-start-table-btn"
          >
            <Play className="w-4 h-4 shrink-0" />
            <span>Start Table</span>
          </Link>}

          {canViewTables && canStartSession && <Link
            to="/tables?type=ps5"
            className="w-full min-w-0 min-h-12 px-2 sm:px-5 py-3 rounded-xl bg-blue-700 hover:bg-blue-800 text-white font-semibold flex items-center justify-center gap-2 transition-all text-xs sm:text-base text-center"
            data-testid="quick-start-ps5-btn"
          >
            <Gamepad2 className="w-4 h-4 shrink-0" />
            <span>Start PS5</span>
          </Link>}

          {canViewSessions && <Link
            to="/sessions"
            className="w-full min-w-0 min-h-12 px-2 sm:px-5 py-3 rounded-xl border border-[#333] bg-[#141414] hover:bg-[#1c1c1c] text-white font-semibold flex items-center justify-center gap-2 transition-all text-xs sm:text-base text-center"
            data-testid="view-sessions-btn"
          >
            <Activity className="w-4 h-4 shrink-0" />
            <span>View Sessions</span>
          </Link>}
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 xl:auto-rows-[120px] gap-3 xl:gap-3">
        {showRevenue && (
          <div className="col-span-2 sm:col-span-3 xl:col-span-2 xl:row-span-3 min-w-0">
            <RevenueHeroCard total={stats?.today_revenue || 0} />
          </div>
        )}

        <StatCard
          icon={Layers}
          label="Available Tables"
          value={stats?.available_tables ?? "—"}
          accent="green"
          hint={`of ${stats?.total_tables ?? 0} tables`}
          className="xl:col-start-3 xl:row-start-1"
        />

        <StatCard
          icon={Layers}
          label="Available PS5"
          value={stats?.available_ps5 ?? "—"}
          accent="blue"
          hint={`of ${stats?.total_ps5 ?? 0} PS5 stations`}
          className="xl:col-start-4 xl:row-start-1"
        />

        {showRevenue && (
          <StatCard
            icon={Trophy}
            label="Game Revenue"
            value={inr(
              (stats?.today_revenue || 0) -
              (stats?.snacks_revenue || 0)
            )}
            accent="green"
            hint="Today's Game Revenue"
            className="xl:col-start-5 xl:row-start-1"
          />
        )}

        {showRevenue && (
          <StatCard
            icon={Coffee}
            label="Snack Revenue"
            value={inr(stats?.snacks_revenue)}
            accent="amber"
            hint="Today's Snack Revenue"
            className="xl:col-start-3 xl:row-start-2"
          />
        )}

        {showRevenue && (
          <StatCard
            icon={Wallet}
            label="Cash Collected"
            value={inr(stats?.cash_collected || 0)}
            accent="green"
            hint="Actual money received today"
            className="xl:col-start-4 xl:row-start-2"
          />
        )}

        {showRevenue && (
          <StatCard
            icon={PlusCircle}
            label="Credit Added"
            value={inr(stats?.credit_added || 0)}
            accent="amber"
            hint="Original value of credit bills created today"
            className="xl:col-start-5 xl:row-start-2"
          />
        )}

        {showRevenue && (
          <StatCard
            icon={RotateCcw}
            label="Credit Recovered"
            value={inr(stats?.credit_recovered || 0)}
            accent="blue"
            hint="Old customer credit collected today"
            className="xl:col-start-3 xl:row-start-3"
          />
        )}
      </div>

      {/* Revenue Chart and Top Snacks */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6 min-w-0">
        {showRevenue && (
          <div className="min-w-0 lg:col-span-2 bg-[#141414] border border-[#262626] rounded-2xl p-4 sm:p-6">
            <div className="flex items-center justify-between mb-6 gap-3">
              <div className="min-w-0">
                <h3 className="text-lg font-bold">
                  Daily Revenue · 7-day
                </h3>
                <p className="text-sm text-gray-500">
                  Revenue trajectory in ₹
                </p>
              </div>

              <TrendingUp className="w-5 h-5 text-green-500 shrink-0" />
            </div>

            <div className="h-56 sm:h-64 min-w-0">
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
                    stroke="#262626"
                  />

                  <XAxis
                    dataKey="date"
                    stroke="#737373"
                    fontSize={12}
                  />

                  <YAxis
                    stroke="#737373"
                    fontSize={12}
                    width={45}
                  />

                  <Tooltip
                    contentStyle={{
                      background: "#0a0a0a",
                      border: "1px solid #262626",
                      borderRadius: 12,
                    }}
                    labelStyle={{ color: "#fff" }}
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
            </div>
          </div>
        )}

        <div
          className={`min-w-0 bg-[#141414] border border-[#262626] rounded-2xl p-4 sm:p-6 ${
            showRevenue ? "" : "lg:col-span-3"
          }`}
        >
          <h3 className="text-lg font-bold mb-2">
            Top Snacks
          </h3>

          <p className="text-sm text-gray-500 mb-4">
            Best sellers all-time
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
                    background: "#0a0a0a",
                    border: "1px solid #262626",
                    borderRadius: 12,
                  }}
                />

                <Legend
                  wrapperStyle={{
                    fontSize: 11,
                    color: "#a3a3a3",
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Peak Hours */}
      <div className="min-w-0 bg-[#141414] border border-[#262626] rounded-2xl p-4 sm:p-6">
        <h3 className="text-lg font-bold mb-2">
          Peak Hours
        </h3>

        <p className="text-sm text-gray-500 mb-4">
          Sessions started by hour
        </p>

        <div className="h-52 sm:h-56 min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={charts?.peak_hours || []}>
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="#262626"
              />

              <XAxis
                dataKey="hour"
                stroke="#737373"
                fontSize={11}
              />

              <YAxis
                stroke="#737373"
                fontSize={11}
              />

              <Tooltip
                contentStyle={{
                  background: "#0a0a0a",
                  border: "1px solid #262626",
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
        <div className="min-w-0 bg-[#141414] border border-[#262626] rounded-2xl p-4 sm:p-6">
          <h3 className="text-lg font-bold mb-4">
            Recent Sessions
          </h3>

          <div className="space-y-2">
            {recent.sessions.length === 0 && (
              <div className="text-gray-500 text-sm">
                No sessions yet.
              </div>
            )}

            {recent.sessions.map((s) => (
              <div
                key={s.id}
                className="flex items-center justify-between gap-3 p-3 rounded-lg bg-[#0f0f0f] border border-[#1c1c1c]"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-sm break-words">
                    Table {s.table_number}{" "}
                    {s.customer_name && (
                      <span className="text-gray-500">
                        · {s.customer_name}
                      </span>
                    )}
                  </div>

                  <div className="text-xs text-gray-500 mt-1">
                    {new Date(s.start_time).toLocaleString()}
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

        <div className="min-w-0 bg-[#141414] border border-[#262626] rounded-2xl p-4 sm:p-6">
          <h3 className="text-lg font-bold mb-4">
            Recent Bills
          </h3>

          <div className="space-y-2">
            {!showRevenue && (
              <div className="text-gray-500 text-sm">
                Financial info hidden. Ask an admin for the "View Revenue"
                permission.
              </div>
            )}

            {showRevenue && recent.bills.length === 0 && (
              <div className="text-gray-500 text-sm">
                No bills yet.
              </div>
            )}

            {showRevenue &&
              recent.bills.map((s) => (
                <Link
                  to={`/bill/${s.id}`}
                  key={s.id}
                  className="flex items-center justify-between gap-3 p-3 rounded-lg bg-[#0f0f0f] border border-[#1c1c1c] hover:border-green-700/40 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-sm font-mono">
                      {s.invoice_no}
                    </div>

                    <div className="text-xs text-gray-500 mt-1">
                      Table {s.table_number} · {s.duration_minutes} min
                    </div>
                  </div>

                  <div className="shrink-0 font-bold font-mono text-sm sm:text-base text-green-400">
                    {inr(s.grand_total)}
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
