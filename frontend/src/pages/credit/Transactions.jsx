
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Search,
  RefreshCw,
} from "lucide-react";
import api, { inr } from "@/lib/api";
import { toast } from "sonner";

const labels = {
  credit_add: "Credit added",
  payment_received: "Payment received",
  advance_created: "Advance created",
  advance_applied: "Advance applied",
  adjustment: "Adjustment",
  reversal: "Reversal",
};

const dateTime = (v) =>
  v
    ? new Date(v).toLocaleString("en-IN", {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "—";

const positiveTypes = [
  "credit_add",
  "advance_created",
  "payment_received",
];

const negativeTypes = ["advance_applied"];

export default function Transactions() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [type, setType] = useState("all");
  const [search, setSearch] = useState("");

  const load = async () => {
    try {
      setLoading(true);
      setLoadError("");

      const r = await api.get("/credit/transactions", {
        params: {
          transaction_type: type,
          customer_search: search.trim() || undefined,
          limit: 500,
        },
      });

      setRows(r.data || []);
    } catch (e) {
      const message =
        e.response?.data?.detail || "Unable to load transactions";

      setLoadError(message);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [type, search]);

  const filtered = rows;

  const getTransactionStyle = (transactionType) => {
    if (transactionType === "credit_add" ||
        transactionType === "advance_created") {
      return {
        color: "text-amber-300",
        icon: <ArrowUpRight className="w-4 h-4 text-amber-300 shrink-0" />,
      };
    }

    return {
      color: "text-green-400",
      icon: <ArrowDownLeft className="w-4 h-4 text-green-400 shrink-0" />,
    };
  };

  const getAmountPrefix = (transactionType) => {
    if (positiveTypes.includes(transactionType)) return "+";
    if (negativeTypes.includes(transactionType)) return "−";
    return "";
  };

  return (
    <div className="cueops-page space-y-4" data-testid="credit-transactions">

      {/* Page heading */}
      <div className="flex flex-wrap justify-between items-start gap-3">
        <div>
          <h2 className="text-xl font-bold text-theme-primary">
            Transaction History
          </h2>
          <p className="text-sm text-theme-subtle mt-1">
            All customer credit and payment activity.
          </p>
        </div>

        <button
          onClick={load}
          disabled={loading}
          className="h-9 px-3 rounded-xl border border-theme-strong
          text-sm text-theme-secondary inline-flex items-center gap-2
          hover:bg-theme-hover transition-colors disabled:opacity-50"
        >
          <RefreshCw
            className={`w-4 h-4 ${loading ? "animate-spin" : ""}`}
          />
          Refresh
        </button>
      </div>

      {/* Search and filter */}
      <div className="rounded-xl border border-theme bg-theme-input p-2 flex flex-col sm:flex-row gap-2">

        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-theme-subtle absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />

          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by customer, mobile or transaction ID"
            className="w-full h-10 pl-9 pr-3 rounded-lg
            bg-theme-raised border border-transparent text-theme-primary
            text-sm outline-none placeholder:text-theme-subtle
            focus:border-green-700/70 focus:bg-[#151515]"
          />
        </div>

        <div className="relative sm:w-56 shrink-0">
          <select
            value={type}
            onChange={(e) => setType(e.target.value)}
            aria-label="Filter transaction type"
            className="w-full h-10 px-3 rounded-lg bg-theme-raised
            border border-theme-strong text-theme-secondary text-sm
            outline-none focus:border-green-700"
          >
            <option value="all">All transactions</option>
            <option value="credit_add">Credits made</option>
            <option value="payment_received">Payments received</option>
            <option value="advance_created">Advance created</option>
            <option value="advance_applied">Advance applied</option>
            <option value="adjustment">Adjustments</option>
            <option value="reversal">Reversals</option>
          </select>
        </div>
      </div>

      {/* Transaction history */}
      <div className="rounded-2xl border border-theme bg-theme-card overflow-hidden">

        {/* List header */}
        <div className="px-4 sm:px-5 py-3 border-b border-theme
        flex items-center justify-between">
          <span className="text-xs font-semibold text-theme-secondary">
            {type === "all" ? "All transactions" : labels[type]}
          </span>

          <span className="text-[11px] text-theme-subtle">
            {filtered.length} records
          </span>
        </div>

        {/* Desktop column headings */}
        <div className="hidden md:grid grid-cols-[1.3fr_1fr_1fr_1fr]
        px-5 py-3 border-b border-theme text-[10px]
        text-theme-subtle uppercase tracking-wider font-bold">
          <span>Customer / Reference</span>
          <span>Transaction</span>
          <span>Date</span>
          <span className="text-right">Amount</span>
        </div>

        {/* Loading */}
        {loading ? (
          <div
            className="divide-y divide-[var(--border-default)] animate-pulse"
            role="status"
            aria-label="Loading transactions"
          >
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="flex items-center justify-between px-4 sm:px-5 py-5"
              >
                <div className="space-y-3">
                  <div className="h-3 w-28 rounded bg-theme-hover" />
                  <div className="h-2 w-24 rounded bg-theme-raised" />
                  <div className="h-2 w-32 rounded bg-theme-raised" />
                </div>
                <div className="h-4 w-20 rounded bg-theme-hover" />
              </div>
            ))}
          </div>

        ) : loadError ? (
          <div className="p-10 text-center" role="alert">
            <p className="font-semibold text-red-300">
              Unable to load transactions
            </p>
            <p className="mt-2 text-sm text-theme-subtle">
              {loadError}
            </p>
            <button
              onClick={load}
              className="mt-4 rounded-lg bg-green-700 px-4 py-2
              text-sm font-semibold text-theme-primary"
            >
              Retry
            </button>
          </div>

        ) : filtered.length ? (

          <div className="divide-y divide-[#262626]">

            {filtered.map((t) => {
              const style = getTransactionStyle(t.type);

              return (
                <div
                  key={t.id}
                  className="px-4 sm:px-5 py-4
                  hover:bg-theme-raised/70 transition-colors"
                >

                  {/* Mobile layout */}
                  <div className="md:hidden">

                    {/* Customer and transaction type */}
                    <div className="flex items-center justify-between gap-2">

                      <div className="min-w-0 flex-1">
                        <Link
                          to={`/credit/customers/${t.customer_id}`}
                          className="font-semibold text-sm text-theme-primary
                          hover:text-green-400 truncate block"
                        >
                          {t.customer?.name || "Customer"}
                        </Link>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {style.icon}
                        <span className="text-xs text-theme-muted">
                          {labels[t.type] || t.type}
                        </span>
                      </div>
                    </div>

                    {/* Transaction ID */}
                    <div className="text-[10px] font-mono text-theme-subtle
                    truncate mt-1">
                      {t.transaction_id || t.id}
                    </div>

                    {/* Date and amount */}
                    <div className="flex items-center justify-between
                    gap-3 mt-3">
                      <span className="text-xs text-theme-subtle">
                        {dateTime(t.created_at)}
                      </span>

                      <span className={`text-sm font-mono font-bold
                      shrink-0 ${style.color}`}>
                        {getAmountPrefix(t.type)}
                        {inr(t.amount)}
                      </span>
                    </div>

                  </div>

                  {/* Desktop layout */}
                  <div className="hidden md:grid
                  grid-cols-[1.3fr_1fr_1fr_1fr] gap-3 items-center">

                    <div className="min-w-0">
                      <Link
                        to={`/credit/customers/${t.customer_id}`}
                        className="font-semibold text-sm text-theme-primary
                        hover:text-green-400 truncate block"
                      >
                        {t.customer?.name || "Customer"}
                      </Link>

                      <div className="text-[10px] font-mono
                      text-theme-subtle truncate mt-1">
                        {t.transaction_id || t.id}
                      </div>
                    </div>

                    <div className="text-xs text-theme-muted flex
                    items-center gap-2">
                      {style.icon}
                      {labels[t.type] || t.type}
                    </div>

                    <div className="text-xs text-theme-subtle">
                      {dateTime(t.created_at)}
                    </div>

                    <div className={`text-right font-mono text-sm
                    font-semibold ${style.color}`}>
                      {getAmountPrefix(t.type)}
                      {inr(t.amount)}
                    </div>

                  </div>

                </div>
              );
            })}

          </div>

        ) : (
          <div className="p-10 text-center text-theme-subtle text-sm">
            No matching transactions.
          </div>
        )}

      </div>
    </div>
  );
}
