import { useCallback, useEffect, useState } from "react";
import api from "@/lib/api";
import { Activity, Search, RefreshCw, ChevronLeft, ChevronRight, ChevronDown } from "lucide-react";

const categories = ["all", "sessions", "bookings", "billing", "customers", "food", "memberships", "staff", "settings", "tables", "expenses", "system"];

const label = (value) => String(value || "Unknown").replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase());
const formatDate = (value) => value ? new Date(value).toLocaleString() : "—";
const safeValue = (value) => {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "object") return JSON.stringify(value, null, 2);
  return String(value);
};

export default function ActivityLog() {
  const [items, setItems] = useState([]);
  const [actors, setActors] = useState([]);
  const [category, setCategory] = useState("all");
  const [actor, setActor] = useState("all");
  const [search, setSearch] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [expanded, setExpanded] = useState({});
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const limit = 30;

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [logRes, actorRes] = await Promise.all([
        api.get("/activity-log", { params: {
          page, limit, category, actor_id: actor,
          search: search.trim() || undefined,
          start_date: startDate ? `${startDate}T00:00:00` : undefined,
          end_date: endDate ? `${endDate}T23:59:59.999` : undefined,
        } }),
        api.get("/activity-log/actors"),
      ]);
      setItems(logRes.data.items || []);
      setTotal(logRes.data.total || 0);
      setActors(actorRes.data || []);
    } catch (err) {
      setItems([]);
      setTotal(0);
      setError(err?.response?.data?.detail || "Unable to load activity records.");
    } finally {
      setLoading(false);
    }
  }, [page, category, actor, search, startDate, endDate]);

  useEffect(() => { load(); }, [load]);
  const pages = Math.max(1, Math.ceil(total / limit));
  const updateFilter = (setter) => (value) => { setPage(1); setter(value); };

  return (
    <div className="space-y-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-theme-primary">Activity Log</h1>
          <p className="mt-1 text-sm text-theme-muted">Review recorded actions across your club.</p>
        </div>
        <button onClick={load} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-[var(--border-default)] px-3 py-2 text-sm text-theme-primary hover:bg-[var(--surface-hover)] disabled:opacity-50">
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 rounded-xl border border-[var(--border-default)] bg-[var(--surface-card)] p-3 sm:grid-cols-2 lg:grid-cols-5">
        <label className="relative sm:col-span-2 lg:col-span-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-theme-muted" />
          <input value={search} onChange={(e) => updateFilter(setSearch)(e.target.value)} placeholder="Search activity..." className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--app-bg)] py-2 pl-9 pr-3 text-sm text-theme-primary" />
        </label>
        <select value={category} onChange={(e) => updateFilter(setCategory)(e.target.value)} aria-label="Filter by category" className="rounded-lg border border-[var(--border-default)] bg-[var(--app-bg)] px-3 py-2 text-sm text-theme-primary">
          {categories.map((value) => <option key={value} value={value}>{value === "all" ? "All categories" : label(value)}</option>)}
        </select>
        <select value={actor} onChange={(e) => updateFilter(setActor)(e.target.value)} aria-label="Filter by user" className="rounded-lg border border-[var(--border-default)] bg-[var(--app-bg)] px-3 py-2 text-sm text-theme-primary">
          <option value="all">All users</option>
          {actors.map((item) => <option key={item.id} value={item.id}>{item.name}{item.role ? ` · ${label(item.role)}` : ""}</option>)}
        </select>
        <input type="date" aria-label="Start date" value={startDate} max={endDate || undefined} onChange={(e) => updateFilter(setStartDate)(e.target.value)} className="rounded-lg border border-[var(--border-default)] bg-[var(--app-bg)] px-3 py-2 text-sm text-theme-primary" />
        <input type="date" aria-label="End date" value={endDate} min={startDate || undefined} onChange={(e) => updateFilter(setEndDate)(e.target.value)} className="rounded-lg border border-[var(--border-default)] bg-[var(--app-bg)] px-3 py-2 text-sm text-theme-primary" />
      </div>

      <div className="overflow-hidden rounded-xl border border-[var(--border-default)] bg-[var(--surface-card)]">
        {loading ? <div className="p-8 text-center text-sm text-theme-muted">Loading activity...</div> : error ? (
          <div className="p-8 text-center text-sm text-red-500">{error}</div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 p-10 text-center text-theme-muted"><Activity className="h-7 w-7" /><p className="text-sm">No activity records found.</p></div>
        ) : <div className="divide-y divide-[var(--border-default)]">
          {items.map((item) => {
            const isExpanded = Boolean(expanded[item.id]);
            const details = item.details && typeof item.details === "object" ? item.details : {};
            const hasDetails = Object.keys(details).length > 0;
            return <div key={item.id} className="px-4 py-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-theme-primary">{item.description || label(item.action)}</span>
                    <span className="rounded-md bg-[var(--surface-hover)] px-2 py-0.5 text-[11px] text-theme-secondary">{label(item.category)}</span>
                  </div>
                  <p className="mt-1 text-xs text-theme-muted">{item.actor_name || "Unknown user"} · {label(item.actor_role || "staff")}</p>
                </div>
                <div className="flex shrink-0 items-center justify-between gap-3 sm:justify-end">
                  <time className="text-xs text-theme-muted">{formatDate(item.created_at)}</time>
                  {hasDetails && <button onClick={() => setExpanded((current) => ({ ...current, [item.id]: !current[item.id] }))} aria-expanded={isExpanded} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-theme-secondary hover:bg-[var(--surface-hover)]"><span>{isExpanded ? "Hide details" : "Details"}</span><ChevronDown className={`h-3.5 w-3.5 transition-transform ${isExpanded ? "rotate-180" : ""}`} /></button>}
                </div>
              </div>
              {isExpanded && <div className="mt-3 rounded-lg bg-[var(--app-bg)] p-3 text-xs">
                <p className="mb-2 text-theme-muted">Action: <span className="text-theme-primary">{item.action || "—"}</span></p>
                {details.before !== undefined || details.old_values !== undefined ? <div className="mb-2"><p className="mb-1 font-medium text-theme-secondary">Previous values</p><pre className="overflow-x-auto whitespace-pre-wrap break-words text-theme-primary">{safeValue(details.before ?? details.old_values)}</pre></div> : null}
                {details.after !== undefined || details.new_values !== undefined ? <div className="mb-2"><p className="mb-1 font-medium text-theme-secondary">Updated values</p><pre className="overflow-x-auto whitespace-pre-wrap break-words text-theme-primary">{safeValue(details.after ?? details.new_values)}</pre></div> : null}
                <pre className="overflow-x-auto whitespace-pre-wrap break-words text-theme-primary">{safeValue(details)}</pre>
              </div>}
            </div>;
          })}
        </div>}
        <div className="flex items-center justify-between border-t border-[var(--border-default)] px-4 py-3 text-xs text-theme-muted">
          <span>{total} records · Page {page} of {pages}</span>
          <div className="flex gap-2">
            <button disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)} aria-label="Previous page" className="rounded-md border border-[var(--border-default)] p-1.5 disabled:opacity-40"><ChevronLeft className="h-4 w-4" /></button>
            <button disabled={page >= pages || loading} onClick={() => setPage((p) => p + 1)} aria-label="Next page" className="rounded-md border border-[var(--border-default)] p-1.5 disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>
          </div>
        </div>
      </div>
    </div>
  );
}
