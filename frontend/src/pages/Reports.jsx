import { useEffect, useState, useRef } from "react";
import api, { inr, formatApiErrorDetail } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  Calendar,
  Download,
  TrendingUp,
  TrendingDown,
  Wallet,
  IndianRupee,
  PieChart as PieIcon,
} from "lucide-react";
import { DayPicker } from "react-day-picker";
import "react-day-picker/style.css";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  PieChart,
  Pie,
  Cell,
  Legend,
  LineChart,
  Line,
} from "recharts";
import { toast } from "sonner";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const PERIODS = [
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "weekly", label: "Last 7 Days" },
  { key: "monthly", label: "Last 30 Days" },
];
const COLORS = [
  "#15803d",
  "#f59e0b",
  "#3b82f6",
  "#a855f7",
  "#ef4444",
  "#10b981",
  "#eab308",
  "#0ea5e9",
];

function DatePicker({
  value,
  onChange,
  placeholder = "dd-mm-yyyy",
  minDate,
  maxDate,
}) {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef(null);

  const selectedDate = value ? new Date(`${value}T00:00:00`) : undefined;

  useEffect(() => {
    function handleClickOutside(event) {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target)) {
        setOpen(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  function formatDisplayDate(dateString) {
    if (!dateString) return placeholder;

    const [year, month, day] = dateString.split("-");

    return `${day}-${month}-${year}`;
  }

  function handleSelect(date) {
    if (!date) return;

    if (minDate && date < minDate) {
      toast.error("To date cannot be before the From date.");
      return;
    }

    if (maxDate && date > maxDate) {
      toast.error("From date cannot be after the To date.");
      return;
    }

    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");

    onChange(`${year}-${month}-${day}`);
    setOpen(false);
  }

  function clearDate() {
    onChange("");
    setOpen(false);
  }

  function selectToday() {
    const today = new Date();

    const year = today.getFullYear();
    const month = String(today.getMonth() + 1).padStart(2, "0");
    const day = String(today.getDate()).padStart(2, "0");

    onChange(`${year}-${month}-${day}`);
    setOpen(false);
  }

  return (
    <div ref={wrapperRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={`h-11 w-[155px] px-3 rounded-xl bg-[#0f0f0f] border border-[#262626] hover:border-[#3a3a3a] transition-colors flex items-center justify-between gap-2 text-sm ${
          value ? "text-white" : "text-gray-500"
        }`}
      >
        <span className="truncate">{formatDisplayDate(value)}</span>

        <Calendar className="w-4 h-4 text-gray-500 shrink-0" />
      </button>

      {open && (
        <div className="absolute left-0 top-[calc(100%+8px)] z-[100] w-[350px] rounded-2xl border border-[#2a2a2a] bg-[#111111] shadow-2xl shadow-black/60 p-4">
          <DayPicker
            mode="single"
            selected={selectedDate}
            onSelect={handleSelect}
            disabled={{
              ...(minDate ? { before: minDate } : {}),
              ...(maxDate ? { after: maxDate } : {}),
            }}
            showOutsideDays
            classNames={{
              root: "w-full",
              months: "w-full",
              month: "w-full",

              month_caption: "flex items-center justify-between h-10 mb-3",

              caption_label: "text-[15px] font-bold text-white",

              nav: "flex items-center gap-1",

              button_previous:
                "h-8 w-8 rounded-lg flex items-center justify-center text-gray-400 hover:text-white hover:bg-[#262626] transition-colors",

              button_next:
                "h-8 w-8 rounded-lg flex items-center justify-center text-gray-400 hover:text-white hover:bg-[#262626] transition-colors",

              month_grid: "w-full table-fixed border-collapse",

              weekdays: "w-full",

              weekday:
                "text-[11px] font-semibold text-gray-500 text-center h-9 p-0",

              weeks: "w-full",

              week: "w-full",

              day: "p-0 text-center",

              day_button:
                "mx-auto h-9 w-9 rounded-lg flex items-center justify-center text-sm text-gray-300 hover:bg-[#262626] hover:text-white transition-all disabled:text-[#333333] disabled:opacity-40 disabled:cursor-not-allowed disabled:pointer-events-none",

              selected:
                "bg-green-600 text-white hover:bg-green-600 hover:text-white",

              today: "text-green-400 font-bold",

              outside: "text-gray-700 hover:text-gray-500 hover:bg-transparent",

              disabled:
                "text-gray-600 cursor-not-allowed pointer-events-none hover:bg-transparent",
            }}
          />

          <div className="flex items-center justify-between border-t border-[#262626] pt-3 mt-2">
            <button
              type="button"
              onClick={clearDate}
              className="text-xs font-semibold text-gray-500 hover:text-white transition-colors"
            >
              Clear
            </button>

            <button
              type="button"
              onClick={selectToday}
              className="text-xs font-semibold text-green-400 hover:text-green-300 transition-colors"
            >
              Today
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function Reports() {
  const { can } = useAuth();
  const tabs = [
    { key: "overview", label: "Overview", perm: "view_reports" },
    { key: "revenue", label: "Revenue", perm: "view_revenue" },
    { key: "expenses", label: "Expenses", perm: "view_expenses" },
    { key: "pnl", label: "Profit & Loss", perm: "view_profit" },
    { key: "payments", label: "Payments", perm: "view_revenue" },
    { key: "snacks", label: "Snacks", perm: "view_revenue" },
  ].filter((t) => can(t.perm));

  const [tab, setTab] = useState(tabs[0]?.key || "overview");
  const [period, setPeriod] = useState("monthly");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");

  const params = () => {
    const p = { period };

    if (start) p.start = start;
    if (end) p.end = end;

    return p;
  };

  return (
    <div className="space-y-6" data-testid="reports-page">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-xs uppercase tracking-[0.25em] text-green-500 font-bold mb-2">
            Analytics
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">
            Reports
          </h1>
          <p className="text-gray-400 mt-2 text-sm">
            Financial and operational analytics — tap a tab to switch view.
          </p>
        </div>
      </div>

      <div className="flex gap-2 flex-wrap border-b border-[#262626]">
        {tabs.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            data-testid={`rep-tab-${t.key}`}
            className={`px-4 py-2.5 text-sm font-semibold rounded-t-lg -mb-px border-b-2 transition-all ${tab === t.key ? "border-green-600 text-white" : "border-transparent text-gray-500 hover:text-gray-300"}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex gap-2 flex-wrap">
          {PERIODS.map((p) => (
            <button
              key={p.key}
              onClick={() => {
                setPeriod(p.key);
                setStart("");
                setEnd("");
              }}
              data-testid={`period-${p.key}`}
              className={`h-11 px-4 rounded-xl border text-sm font-semibold ${period === p.key && !start ? "bg-green-700 border-green-700 text-white" : "bg-[#141414] border-[#262626] text-gray-400 hover:text-white"}`}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-gray-400">From:</span>

            <DatePicker
              value={start}
              onChange={setStart}
              placeholder="dd-mm-yyyy"
              maxDate={end ? new Date(`${end}T00:00:00`) : new Date()}
            />
          </div>

          <span className="text-gray-500 px-1">→</span>

          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-gray-400">To:</span>

            <DatePicker
              value={end}
              onChange={setEnd}
              placeholder="dd-mm-yyyy"
              minDate={start ? new Date(`${start}T00:00:00`) : undefined}
            />
          </div>
        </div>
      </div>

      {tab === "overview" && <OverviewTab params={params()} />}
      {tab === "revenue" && <RevenueTab params={params()} />}
      {tab === "expenses" && <ExpensesTab params={params()} />}
      {tab === "pnl" && <PnlTab params={params()} />}
      {tab === "payments" && <PaymentsTab params={params()} />}
      {tab === "snacks" && <SnacksTab params={params()} />}
    </div>
  );
}

/* --- Tabs --- */
function useReport(url, params) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [retryCount, setRetryCount] = useState(0);
  const paramsKey = JSON.stringify(params);

  useEffect(() => {
    let cancelled = false;

    setLoading(true);
    setError(null);
    setData(null);

    api
      .get(url, { params })
      .then((response) => {
        if (!cancelled) setData(response.data);
      })
      .catch((requestError) => {
        if (!cancelled) setError(requestError);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [url, paramsKey, retryCount]);

  const retry = () => setRetryCount((count) => count + 1);

  return { data, loading, error, retry };
}

function ReportSkeleton() {
  return (
    <div className="space-y-6 animate-pulse" aria-label="Loading report">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <div
            key={index}
            className="h-28 rounded-2xl border border-[#262626] bg-[#141414] p-5"
          >
            <div className="h-3 w-24 rounded bg-[#292929]" />
            <div className="h-7 w-32 max-w-full rounded bg-[#292929] mt-5" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {Array.from({ length: 2 }).map((_, index) => (
          <div
            key={index}
            className="h-72 rounded-2xl border border-[#262626] bg-[#141414] p-6"
          >
            <div className="h-4 w-36 rounded bg-[#292929] mb-7" />
            <div className="h-48 rounded-xl bg-[#1d1d1d]" />
          </div>
        ))}
      </div>
    </div>
  );
}

function ReportError({ error, onRetry }) {
  const detail = formatApiErrorDetail(error?.response?.data?.detail);
  const message =
    typeof detail === "string" && detail.trim()
      ? detail
      : "Unable to load this report. Check your connection and try again.";

  return (
    <div
      className="min-h-[280px] flex flex-col items-center justify-center text-center rounded-2xl border border-red-500/20 bg-[#141414] px-6 py-10"
      role="alert"
    >
      <div className="w-11 h-11 rounded-full bg-red-500/10 text-red-400 flex items-center justify-center text-xl font-bold mb-4">
        !
      </div>
      <h3 className="text-white font-semibold text-base">Report could not be loaded</h3>
      <p className="text-sm text-gray-400 mt-2 max-w-md">{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-5 h-10 px-5 rounded-xl bg-green-700 hover:bg-green-600 text-white text-sm font-semibold transition-colors"
      >
        Retry
      </button>
    </div>
  );
}

function ReportContentState({ loading, error, retry, children }) {
  if (loading) return <ReportSkeleton />;
  if (error) return <ReportError error={error} onRetry={retry} />;
  return children;
}

function KpiCard({ icon: Icon, label, value, accent = "green", sub }) {
  const cls = {
    green: "text-green-400",
    red: "text-red-400",
    blue: "text-blue-400",
    amber: "text-amber-400",
    fuchsia: "text-fuchsia-400",
  }[accent];

  const valueLength = String(value ?? "").length;

  const valueSize =
    valueLength <= 10
      ? "text-2xl sm:text-3xl"
      : valueLength <= 12
        ? "text-xl sm:text-2xl"
        : valueLength <= 14
          ? "text-lg sm:text-xl"
          : "text-base sm:text-lg";

  return (
    <div className="bg-[#141414] border border-[#262626] rounded-2xl p-5 min-w-0">
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs uppercase tracking-wider text-gray-500 font-bold truncate">
          {label}
        </div>

        {Icon && <Icon className={`w-4 h-4 ${cls} shrink-0`} />}
      </div>

      <div
        className={`${valueSize} font-bold font-mono mt-3 ${cls} whitespace-nowrap tracking-tight`}
        title={String(value ?? "")}
      >
        {value}
      </div>

      {sub && <div className="text-xs text-gray-500 mt-1">{sub}</div>}
    </div>
  );
}

function Panel({ title, children }) {
  return (
    <div className="bg-[#141414] border border-[#262626] rounded-2xl p-6">
      <h3 className="text-lg font-bold mb-4">{title}</h3>
      {children}
    </div>
  );
}

function exportCSV(rows, filename) {
  const csv = rows
    .map((r) =>
      r.map((x) => `"${String(x ?? "").replace(/"/g, '""')}"`).join(","),
    )
    .join("\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/* Overview */
function OverviewTab({ params }) {
  const { data: d, loading, error, retry } = useReport("/reports", params);
  const { can } = useAuth();
  if (loading || error || !d) {
    return <ReportContentState loading={loading || (!error && !d)} error={error} retry={retry} />;
  }
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {can("view_revenue") && (
          <KpiCard
            icon={IndianRupee}
            label="Revenue"
            value={inr(d.total_revenue)}
          />
        )}
        <KpiCard label="Sessions" value={d.total_sessions} accent="blue" />
        {can("view_revenue") && (
          <KpiCard
            label="Snack Revenue"
            value={inr(d.snack_revenue)}
            accent="amber"
          />
        )}
        <KpiCard
          label="Avg Duration"
          value={`${d.avg_duration_min}m`}
          accent="blue"
        />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {can("view_revenue") && (
          <Panel title="Best Tables">
            <div className="h-64">
              <ResponsiveContainer>
                <BarChart data={d.best_tables}>
                  <CartesianGrid stroke="#262626" />
                  <XAxis dataKey="table" stroke="#737373" fontSize={11} />
                  <YAxis stroke="#737373" fontSize={11} />
                  <Tooltip
                    contentStyle={{
                      background: "#0a0a0a",
                      border: "1px solid #262626",
                      borderRadius: 12,
                    }}
                  />
                  <Bar dataKey="revenue" fill="#15803d" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Panel>
        )}
        <Panel title="Best-Selling Snacks">
          <div className="h-64">
            <ResponsiveContainer>
              <BarChart data={d.best_snacks} layout="vertical">
                <CartesianGrid stroke="#262626" />
                <XAxis type="number" stroke="#737373" fontSize={11} />
                <YAxis
                  type="category"
                  dataKey="name"
                  stroke="#737373"
                  fontSize={11}
                  width={90}
                />
                <Tooltip
                  contentStyle={{
                    background: "#0a0a0a",
                    border: "1px solid #262626",
                    borderRadius: 12,
                  }}
                />
                <Bar dataKey="qty" fill="#f59e0b" radius={[0, 6, 6, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>
    </div>
  );
}

/* Revenue */
function RevenueTab({ params }) {
  const { data: d, loading, error, retry } = useReport("/reports", params);

  const [sortOrder, setSortOrder] = useState("newest");
  const [billingFilter, setBillingFilter] = useState("all");
  const sortedSessions = [...(d?.sessions || [])]
    .filter((session) =>
      billingFilter === "all" ||
      (billingFilter === "paid" && session.billing_type !== "credit") ||
      (billingFilter === "credit" && session.billing_type === "credit")
    )
    .sort((a, b) =>
      sortOrder === "newest"
        ? new Date(b.ended_at) - new Date(a.ended_at)
        : new Date(a.ended_at) - new Date(b.ended_at)
    );
  if (loading || error || !d) {
    return <ReportContentState loading={loading || (!error && !d)} error={error} retry={retry} />;
  }
  const rows = [
    [
      "Invoice",
      "Date",
      "Start",
      "End",
      "Duration",
      "Table",
      "Billing Type",
      "Credit Customer",
      "Game Revenue",
      "Snack Revenue",
      "Total",
    ],
    ...sortedSessions.map((s) => [
      s.invoice_no,
      new Date(s.ended_at).toLocaleDateString(),
      new Date(s.start_time).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      }),
      new Date(s.end_time).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      }),
      `${Math.floor(s.duration_minutes / 60)}h ${s.duration_minutes % 60}m`,
      s.table_number,
      s.billing_type === "credit" ? "Credit" : "Paid",
      s.credit_customer_name || "",
      s.table_amount,
      s.snacks_amount,
      s.grand_total,
    ]),
  ];
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <KpiCard
          icon={IndianRupee}
          label="Total Revenue"
          value={inr(d.total_revenue)}
        />
        <KpiCard
          label="Table Revenue"
          value={inr(d.table_revenue)}
          accent="blue"
        />
        <KpiCard
          label="Snack Revenue"
          value={inr(d.snack_revenue)}
          accent="amber"
        />
        <KpiCard
          label="Membership Revenue"
          value={inr(d.membership_revenue || 0)}
          accent="fuchsia"
        />
        <KpiCard
          label="Customer Credit Payments"
          value={inr(d.customer_credit_revenue || 0)}
          accent="green"
          sub="Money actually received"
        />
      </div>
      <div className="flex items-center justify-between">
        <div className="flex gap-2">
          <button
            onClick={() => exportCSV(rows, `revenue-${Date.now()}.csv`)}
            data-testid="export-rev-csv"
            className="h-11 px-5 rounded-xl bg-[#1c1c1c] hover:bg-[#262626] border border-[#262626] text-white font-semibold flex items-center gap-2"
          >
            <Download className="w-4 h-4" />
            Excel
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="w-44">
            <Select value={sortOrder} onValueChange={setSortOrder}>
              <SelectTrigger className="bg-[#141414] border-[#262626]">
                <SelectValue placeholder="Sort by date" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="newest">Newest First</SelectItem>
                <SelectItem value="oldest">Oldest First</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="w-44">
            <Select value={billingFilter} onValueChange={setBillingFilter}>
              <SelectTrigger className="bg-[#141414] border-[#262626]">
                <SelectValue placeholder="Billing type" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All billing types</SelectItem>
                <SelectItem value="paid">Paid</SelectItem>
                <SelectItem value="credit">Credit</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>
      <Panel title="Bills">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wider text-gray-500 font-bold border-b border-[#262626]">
                <th className="py-3 px-2">Invoice</th>
                <th className="py-3 px-2">Date</th>
                <th className="py-3 px-2">Start</th>
                <th className="py-3 px-2">End</th>
                <th className="py-3 px-2">Duration</th>
                <th className="py-3 px-2">Table</th>
                <th className="py-3 px-2">Billing Type</th>
                <th className="py-3 px-2 text-right">Game Revenue</th>
                <th className="py-3 px-2 text-right">Snack Revenue</th>
                <th className="py-3 px-2 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {sortedSessions.map((s) => (
                <tr key={s.id} className="border-b border-[#1c1c1c]">
                  <td className="py-2.5 px-2 font-mono text-xs">
                    {s.invoice_no}
                  </td>

                  <td className="py-2.5 px-2">
                    {new Date(s.ended_at).toLocaleDateString()}
                  </td>

                  <td className="py-2.5 px-2 font-mono">
                    {new Date(s.start_time).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </td>

                  <td className="py-2.5 px-2 font-mono">
                    {new Date(s.end_time).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </td>

                  <td className="py-2.5 px-2 font-mono">
                    {Math.floor(s.duration_minutes / 60)}h{" "}
                    {s.duration_minutes % 60}m
                  </td>

                  <td className="py-2.5 px-2">{s.table_number}</td>

                  <td className="py-2.5 px-2">
                    {s.billing_type === "credit" ? (
                      <span className="inline-flex items-center rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs font-semibold text-amber-300" title={s.credit_customer_name ? `Added to credit for ${s.credit_customer_name}` : "Added to customer credit"}>
                        Credit{s.credit_customer_name ? ` · ${s.credit_customer_name}` : ""}
                      </span>
                    ) : (
                      <span className="inline-flex items-center rounded-full border border-green-500/30 bg-green-500/10 px-2.5 py-1 text-xs font-semibold text-green-300">Paid</span>
                    )}
                  </td>

                  <td className="py-2.5 px-2 text-right font-mono text-blue-400">
                    {inr(s.table_amount)}
                  </td>

                  <td className="py-2.5 px-2 text-right font-mono text-amber-400">
                    {inr(s.snacks_amount)}
                  </td>

                  <td className="py-2.5 px-2 text-right font-bold text-green-400 font-mono">
                    {inr(s.grand_total)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="Credit Bills — Added to Customer Credit">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs uppercase tracking-wider text-gray-500 font-bold border-b border-[#262626]">
              <th className="py-3 px-2">Credit Reference</th><th className="py-3 px-2">Date</th><th className="py-3 px-2">Customer</th><th className="py-3 px-2">Description</th><th className="py-3 px-2">Status</th><th className="py-3 px-2 text-right">Bill Amount</th><th className="py-3 px-2 text-right">Remaining</th>
            </tr></thead>
            <tbody>
              {(d.credit_bills || []).map((bill) => (
                <tr key={bill.id} className="border-b border-[#1c1c1c]">
                  <td className="py-2.5 px-2 font-mono text-xs">{bill.credit_reference}</td>
                  <td className="py-2.5 px-2 text-gray-400">{new Date(bill.created_at).toLocaleString()}</td>
                  <td className="py-2.5 px-2 font-semibold">{bill.customer_name}</td>
                  <td className="py-2.5 px-2 text-amber-400">Added to Credit — {bill.customer_name}</td>
                  <td className="py-2.5 px-2 capitalize">{bill.status || "open"}</td>
                  <td className="py-2.5 px-2 text-right font-mono">{inr(bill.amount)}</td>
                  <td className="py-2.5 px-2 text-right font-mono text-amber-400">{inr(bill.remaining)}</td>
                </tr>
              ))}
              {(d.credit_bills || []).length === 0 && <tr><td colSpan={7} className="text-center py-8 text-gray-500">No customer credit bills in this period.</td></tr>}
            </tbody>
          </table>
        </div>
      </Panel>
      <Panel title="Customer Credit Payments Received">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs uppercase tracking-wider text-gray-500 font-bold border-b border-[#262626]">
              <th className="py-3 px-2">Date</th><th className="py-3 px-2">Customer</th><th className="py-3 px-2">Receipt</th><th className="py-3 px-2">Method</th><th className="py-3 px-2 text-right">Received</th>
            </tr></thead>
            <tbody>
              {(d.customer_credit_payments || []).map((payment) => (
                <tr key={payment.id} className="border-b border-[#1c1c1c]">
                  <td className="py-2.5 px-2 text-gray-400">{new Date(payment.created_at).toLocaleString()}</td>
                  <td className="py-2.5 px-2 font-semibold">{payment.customer_name || "Customer"}</td>
                  <td className="py-2.5 px-2 font-mono text-xs">{payment.invoice_no}</td>
                  <td className="py-2.5 px-2 uppercase">{payment.method}</td>
                  <td className="py-2.5 px-2 text-right font-bold text-green-400">{inr(payment.amount)}</td>
                </tr>
              ))}
              {(d.customer_credit_payments || []).length === 0 && <tr><td colSpan={5} className="text-center py-8 text-gray-500">No customer credit repayments in this period.</td></tr>}
            </tbody>
          </table>
        </div>
      </Panel>
      <Panel title="Membership Payments">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wider text-gray-500 font-bold border-b border-[#262626]">
                <th className="py-3 px-2">Invoice</th>
                <th className="py-3 px-2">Date</th>
                <th className="py-3 px-2">Member</th>
                <th className="py-3 px-2">Package</th>
                <th className="py-3 px-2">Payment Method</th>
                <th className="py-3 px-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {[...(d.membership_payments || [])]
                .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
                .map((payment) => (
                  <tr key={payment.id} className="border-b border-[#1c1c1c]">
                    <td className="py-2.5 px-2 font-mono text-xs">{payment.invoice_no}</td>
                    <td className="py-2.5 px-2 text-gray-400">
                      {new Date(payment.created_at).toLocaleDateString()}
                    </td>
                    <td className="py-2.5 px-2">{payment.customer_name}</td>
                    <td className="py-2.5 px-2">{payment.package_name || "Membership"}</td>
                    <td className="py-2.5 px-2 uppercase">{payment.method}</td>
                    <td className="py-2.5 px-2 text-right font-bold text-green-400 font-mono">
                      {inr(payment.amount)}
                    </td>
                  </tr>
                ))}
              {(d.membership_payments || []).length === 0 && (
                <tr>
                  <td colSpan={6} className="text-center py-8 text-gray-500">
                    No membership payments in this period.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

/* Expenses */
function ExpensesTab({ params }) {
  const { data: d, loading, error, retry } = useReport("/reports/expenses", params);
  if (loading || error || !d) {
    return <ReportContentState loading={loading || (!error && !d)} error={error} retry={retry} />;
  }
  const rows = [
    ["Date", "Category", "Sub", "Vendor", "Method", "Amount", "Notes"],
    ...d.expenses.map((e) => [
      e.date,
      e.category,
      e.subcategory,
      e.vendor_name,
      e.payment_method,
      e.amount,
      e.notes,
    ]),
  ];
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          icon={Wallet}
          label="Total Expenses"
          value={inr(d.total)}
          accent="red"
        />
        <KpiCard label="Entries" value={d.count} accent="blue" />
        <KpiCard
          label="Categories"
          value={d.by_category.length}
          accent="amber"
        />
        <KpiCard
          label="Vendors"
          value={d.vendor_spending.length}
          accent="fuchsia"
        />
      </div>
      <div className="flex gap-2">
        <button
          onClick={() => exportCSV(rows, `expenses-${Date.now()}.csv`)}
          data-testid="export-exp-csv"
          className="h-11 px-5 rounded-xl bg-[#1c1c1c] hover:bg-[#262626] border border-[#262626] text-white font-semibold flex items-center gap-2"
        >
          <Download className="w-4 h-4" /> Excel
        </button>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Panel title="By Category">
          <div className="h-64">
            <ResponsiveContainer>
              <PieChart>
                <Pie
                  data={d.by_category}
                  dataKey="amount"
                  nameKey="category"
                  outerRadius={80}
                  innerRadius={45}
                  paddingAngle={2}
                >
                  {d.by_category.map((_, i) => (
                    <Cell key={i} fill={COLORS[i % COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{
                    background: "#0a0a0a",
                    border: "1px solid #262626",
                    borderRadius: 12,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 11, color: "#a3a3a3" }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </Panel>
        <Panel title="Monthly Trend">
          <div className="h-64">
            <ResponsiveContainer>
              <LineChart data={d.monthly_trend}>
                <CartesianGrid stroke="#262626" />
                <XAxis dataKey="month" stroke="#737373" fontSize={11} />
                <YAxis stroke="#737373" fontSize={11} />
                <Tooltip
                  contentStyle={{
                    background: "#0a0a0a",
                    border: "1px solid #262626",
                    borderRadius: 12,
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="amount"
                  stroke="#ef4444"
                  strokeWidth={2}
                  dot={{ fill: "#ef4444" }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>
      <Panel title="Top Vendors">
        <div className="space-y-2">
          {d.vendor_spending.map((v) => (
            <div
              key={v.vendor}
              className="flex items-center justify-between p-3 rounded-lg bg-[#0f0f0f] border border-[#1c1c1c]"
            >
              <span>{v.vendor}</span>
              <span className="font-bold font-mono text-red-400">
                {inr(v.amount)}
              </span>
            </div>
          ))}
          {d.vendor_spending.length === 0 && (
            <div className="text-gray-500 text-sm">No vendor spending yet.</div>
          )}
        </div>
      </Panel>
      <Panel title="Largest Expenses">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wider text-gray-500 font-bold border-b border-[#262626]">
                <th className="py-3 px-2">Date</th>
                <th className="py-3 px-2">Category</th>
                <th className="py-3 px-2">Vendor</th>
                <th className="py-3 px-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {d.largest.map((e) => (
                <tr key={e.id} className="border-b border-[#1c1c1c]">
                  <td className="py-2.5 px-2 text-gray-400">
                    {new Date(e.date).toLocaleDateString()}
                  </td>
                  <td className="py-2.5 px-2">
                    {e.category}{" "}
                    <span className="text-gray-500">· {e.subcategory}</span>
                  </td>
                  <td className="py-2.5 px-2 text-gray-400">
                    {e.vendor_name || "—"}
                  </td>
                  <td className="py-2.5 px-2 text-right font-bold text-red-400 font-mono">
                    −{inr(e.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

/* P&L */
function PnlTab({ params }) {
  const { data: d, loading, error, retry } = useReport("/reports/pnl", params);
  if (loading || error || !d) {
    return <ReportContentState loading={loading || (!error && !d)} error={error} retry={retry} />;
  }
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          icon={TrendingUp}
          label="Gross Revenue"
          value={inr(d.gross_revenue)}
        />
        <KpiCard
          icon={TrendingDown}
          label="Total Expenses"
          value={inr(d.total_expenses)}
          accent="red"
        />
        <KpiCard
          label="Net Profit"
          value={inr(d.net_profit)}
          accent={d.net_profit >= 0 ? "green" : "red"}
        />
        <KpiCard
          icon={PieIcon}
          label="Margin"
          value={`${d.margin_percent}%`}
          accent={d.margin_percent >= 0 ? "green" : "red"}
        />
      </div>
      <Panel title="Revenue Composition">
        <div className="grid grid-cols-2 gap-4 text-sm">
          <Row label="Table Revenue" value={inr(d.table_revenue)} />
          <Row label="Snack Revenue" value={inr(d.snack_revenue)} />
          <Row label="Membership Revenue" value={inr(d.membership_revenue || 0)} />
          <Row label="Customer Credit Payments" value={inr(d.customer_credit_revenue || 0)} />
          <Row label="Other Income" value={inr(d.other_income)} />
          <Row label="Gross Revenue" value={inr(d.gross_revenue)} bold />
        </div>
      </Panel>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Panel title="Revenue vs Expenses">
          <div className="h-64">
            <ResponsiveContainer>
              <BarChart data={d.monthly_trend}>
                <CartesianGrid stroke="#262626" />
                <XAxis dataKey="month" stroke="#737373" fontSize={11} />
                <YAxis stroke="#737373" fontSize={11} />
                <Tooltip
                  contentStyle={{
                    background: "#0a0a0a",
                    border: "1px solid #262626",
                    borderRadius: 12,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="revenue" fill="#15803d" radius={[4, 4, 0, 0]} />
                <Bar dataKey="expenses" fill="#ef4444" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
        <Panel title="Monthly Profit">
          <div className="h-64">
            <ResponsiveContainer>
              <LineChart data={d.monthly_trend}>
                <CartesianGrid stroke="#262626" />
                <XAxis dataKey="month" stroke="#737373" fontSize={11} />
                <YAxis stroke="#737373" fontSize={11} />
                <Tooltip
                  contentStyle={{
                    background: "#0a0a0a",
                    border: "1px solid #262626",
                    borderRadius: 12,
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="profit"
                  stroke="#22c55e"
                  strokeWidth={3}
                  dot={{ fill: "#22c55e" }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Panel>
        <Panel title="Expense Breakdown">
          <div className="h-64">
            <ResponsiveContainer>
              <PieChart>
                <Pie
                  data={d.expense_breakdown}
                  dataKey="amount"
                  nameKey="category"
                  outerRadius={80}
                  innerRadius={45}
                >
                  {d.expense_breakdown.map((_, i) => (
                    <Cell key={i} fill={COLORS[i % COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{
                    background: "#0a0a0a",
                    border: "1px solid #262626",
                    borderRadius: 12,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 11, color: "#a3a3a3" }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </Panel>
        <Panel title="Revenue Sources">
          <div className="h-64">
            <ResponsiveContainer>
              <PieChart>
                <Pie
                  data={d.revenue_sources}
                  dataKey="value"
                  nameKey="name"
                  outerRadius={80}
                  innerRadius={45}
                >
                  {d.revenue_sources.map((_, i) => (
                    <Cell key={i} fill={COLORS[i % COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{
                    background: "#0a0a0a",
                    border: "1px solid #262626",
                    borderRadius: 12,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 11, color: "#a3a3a3" }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>
    </div>
  );
}

/* Payments */
function PaymentsTab({ params }) {
  const { data: d, loading, error, retry } = useReport("/reports/payments", params);
  const [sortOrder, setSortOrder] = useState("newest");

  const sortedPayments = [...(d?.payments || [])].sort((a, b) => {
    const dateA = new Date(a.created_at);
    const dateB = new Date(b.created_at);

    return sortOrder === "newest" ? dateB - dateA : dateA - dateB;
  });

  const rows = [
    ["Date", "Invoice", "Table", "Method", "Amount"],
    ...sortedPayments.map((p) => [
      new Date(p.created_at).toLocaleString(),
      p.invoice_no,
      p.table_number,
      p.method,
      p.amount,
    ]),
  ];

  if (loading || error || !d) {
    return <ReportContentState loading={loading || (!error && !d)} error={error} retry={retry} />;
  }
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <KpiCard label="Total" value={inr(d.total)} />
        {Object.entries(d.by_method || {})
          .filter(([method, amount]) => Number(amount) > 0)
          .map(([method, amount]) => (
            <KpiCard
              key={method}
              label={method.toUpperCase()}
              value={inr(amount)}
              accent={
                method === "cash"
                  ? "green"
                  : method === "upi"
                    ? "blue"
                    : method === "card"
                      ? "amber"
                      : method === "credit"
                        ? "red"
                        : "fuchsia"
              }
            />
          ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Panel title="Payment Method Split">
          <div className="h-64">
            <ResponsiveContainer>
              <PieChart>
                <Pie
                  data={Object.entries(d.by_method || {}).map(
                    ([method, amount]) => ({
                      method,
                      amount: Number(amount),
                    }),
                  )}
                  dataKey="amount"
                  nameKey="method"
                  outerRadius={80}
                  innerRadius={45}
                >
                  {Object.entries(d.by_method || {}).map(([method], i) => (
                    <Cell key={method} fill={COLORS[i % COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{
                    background: "#0a0a0a",
                    border: "1px solid #262626",
                    borderRadius: 12,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 11, color: "#a3a3a3" }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </Panel>
        <Panel title="Daily Collection (14d)">
          <div className="h-64">
            <ResponsiveContainer>
              <BarChart data={d.daily}>
                <CartesianGrid stroke="#262626" />
                <XAxis dataKey="date" stroke="#737373" fontSize={10} />
                <YAxis stroke="#737373" fontSize={11} />
                <Tooltip
                  contentStyle={{
                    background: "#0a0a0a",
                    border: "1px solid #262626",
                    borderRadius: 12,
                  }}
                />
                <Bar dataKey="amount" fill="#15803d" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>
      <div className="flex items-center justify-between">
        <div className="flex gap-2">
          <button
            onClick={() => exportCSV(rows, `payments-${Date.now()}.csv`)}
            data-testid="export-payments-csv"
            className="h-11 px-5 rounded-xl bg-[#1c1c1c] hover:bg-[#262626] border border-[#262626] text-white font-semibold flex items-center gap-2"
          >
            <Download className="w-4 h-4" />
            Excel
          </button>
        </div>

        <div className="w-52">
          <Select value={sortOrder} onValueChange={setSortOrder}>
            <SelectTrigger className="bg-[#141414] border-[#262626]">
              <SelectValue placeholder="Sort" />
            </SelectTrigger>

            <SelectContent>
              <SelectItem value="newest">Newest First</SelectItem>
              <SelectItem value="oldest">Oldest First</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      <Panel title={`Payments (${d.payments?.length || 0})`}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wider text-gray-500 font-bold border-b border-[#262626]">
                <th className="py-3 px-2">Date</th>
                <th className="py-3 px-2">Invoice</th>
                <th className="py-3 px-2">Table</th>
                <th className="py-3 px-2">Method</th>
                <th className="py-3 px-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {sortedPayments.map((p) => (
                <tr key={p.id} className="border-b border-[#1c1c1c]">
                  <td className="py-2.5 px-2 text-gray-400">
                    {new Date(p.created_at).toLocaleString()}
                  </td>
                  <td className="py-2.5 px-2 font-mono text-xs">
                    {p.invoice_no}
                  </td>
                  <td className="py-2.5 px-2">{p.table_number}</td>
                  <td className="py-2.5 px-2">
                    <span className="text-xs uppercase px-2 py-0.5 rounded-full bg-[#1c1c1c] border border-[#262626] font-bold">
                      {p.method}
                    </span>
                  </td>
                  <td className="py-2.5 px-2 text-right font-bold text-green-400 font-mono">
                    {inr(p.amount)}
                  </td>
                </tr>
              ))}
              {sortedPayments.length === 0 && (
                <tr>
                  <td colSpan="5" className="text-center py-8 text-gray-500">
                    No payments in this period.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

/* Snacks */

function SnacksTab({ params }) {
  const { data: d, loading, error, retry } = useReport("/reports", params);
  const [sortOrder, setSortOrder] = useState("newest");

  if (loading || error || !d) {
    return <ReportContentState loading={loading || (!error && !d)} error={error} retry={retry} />;
  }

  const sortedSnackDetails = [...(d?.snack_details || [])].sort((a, b) => {
    const dateA = new Date(a.sold_at || 0);
    const dateB = new Date(b.sold_at || 0);

    return sortOrder === "newest" ? dateB - dateA : dateA - dateB;
  });

  const rows = [
    ["Date", "Source", "Table", "Snacks", "Total Qty", "Revenue"],
    ...sortedSnackDetails.map((item) => [
      item.sold_at ? new Date(item.sold_at).toLocaleString() : "",
      item.source === "food_only" ? "Food Only" : "Table",
      item.source === "food_only" ? "Food Only" : item.table_number || "",
      (item.snacks || [])
        .map((snack) => `${snack.name} x${snack.quantity}`)
        .join("; "),
      item.total_qty,
      item.revenue,
    ]),
  ];
  return (
    <div className="space-y-6">
      {/* Best-Selling Snacks */}
      <Panel title="Best-Selling Snacks">
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={d.best_snacks || []}>
              <CartesianGrid stroke="#262626" />

              <XAxis dataKey="name" stroke="#737373" fontSize={11} />

              <YAxis stroke="#737373" fontSize={11} />

              <Tooltip
                contentStyle={{
                  background: "#0a0a0a",
                  border: "1px solid #262626",
                  borderRadius: 12,
                }}
              />

              <Bar dataKey="qty" fill="#f59e0b" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Panel>

      {/* Detailed Snack Sales */}

      <div className="flex items-center justify-between mb-4">
        {/* Excel */}
        <button
          onClick={() => exportCSV(rows, `snacks-${Date.now()}.csv`)}
          data-testid="export-snacks-csv"
          className="h-11 px-5 rounded-xl bg-[#1c1c1c] hover:bg-[#262626] border border-[#262626] text-white font-semibold flex items-center gap-2"
        >
          <Download className="w-4 h-4" />
          Excel
        </button>

        {/* Sorting */}
        <div className="w-52">
          <Select value={sortOrder} onValueChange={setSortOrder}>
            <SelectTrigger className="bg-[#141414] border-[#262626]">
              <SelectValue placeholder="Sort" />
            </SelectTrigger>

            <SelectContent>
              <SelectItem value="newest">Newest First</SelectItem>

              <SelectItem value="oldest">Oldest First</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <Panel title="Snack Sales Details">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[#262626] text-gray-500">
                <th className="text-left py-3 px-3">Date</th>

                <th className="text-left py-3 px-3">Source</th>

                <th className="text-left py-3 px-3">Table</th>

                <th className="text-left py-3 px-3">Snacks</th>

                <th className="text-right py-3 px-3">Total Qty</th>

                <th className="text-right py-3 px-3">Revenue</th>
              </tr>
            </thead>

            <tbody>
              {sortedSnackDetails.map((item, index) => (
                <tr
                  key={`${item.sold_at}-${item.table_number}-${index}`}
                  className="border-b border-[#1c1c1c] hover:bg-[#171717]"
                >
                  {/* Date */}
                  <td className="py-3 px-3 text-gray-400 whitespace-nowrap">
                    {item.sold_at
                      ? new Date(item.sold_at).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })
                      : "—"}
                  </td>

                  {/* Source */}
                  <td className="py-3 px-3">
                    <span
                      className={`inline-flex items-center gap-2 px-2.5 py-1 rounded-full text-xs font-semibold ${
                        item.source === "food_only"
                          ? "bg-amber-500/10 text-amber-400"
                          : "bg-green-500/10 text-green-400"
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full ${
                          item.source === "food_only"
                            ? "bg-orange-400"
                            : "bg-green-400"
                        }`}
                      />

                      {item.source === "food_only" ? "Food Only" : "Table"}
                    </span>
                  </td>

                  {/* Table */}
                  <td className="py-3 px-3 font-semibold text-white">
                    {item.source === "food_only"
                      ? "Food Only"
                      : item.table_number || "—"}
                  </td>

                  {/* Snacks */}
                  <td className="py-3 px-3 text-white">
                    <div className="flex flex-wrap gap-x-2 gap-y-1">
                      {(item.snacks || []).map((snack, snackIndex) => (
                        <span key={snackIndex} className="whitespace-nowrap">
                          {snack.name} ×{snack.quantity}
                          {snackIndex < item.snacks.length - 1 && (
                            <span className="text-gray-600 ml-2">·</span>
                          )}
                        </span>
                      ))}
                    </div>
                  </td>

                  {/* Total Qty */}
                  <td className="py-3 px-3 text-right font-semibold text-gray-300">
                    {item.total_qty}
                  </td>

                  {/* Revenue */}
                  <td className="py-3 px-3 text-right font-semibold text-green-400 whitespace-nowrap">
                    ₹{Number(item.revenue || 0).toFixed(2)}
                  </td>
                </tr>
              ))}

              {sortedSnackDetails.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-gray-500">
                    No snack sales found for this period.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
function Row({ label, value, bold }) {
  return (
    <div
      className={`flex items-center justify-between p-3 rounded-lg bg-[#0f0f0f] border border-[#1c1c1c] ${bold ? "border-green-700/40 bg-green-700/5" : ""}`}
    >
      <span className="text-gray-400">{label}</span>
      <span className={`font-mono ${bold ? "font-bold text-green-400" : ""}`}>
        {value}
      </span>
    </div>
  );
}
