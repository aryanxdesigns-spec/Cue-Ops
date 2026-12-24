import { useCallback, useEffect, useState } from "react";
import { ChefHat, RefreshCw, Check, Clock3 } from "lucide-react";
import api, { formatApiErrorDetail } from "@/lib/api";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";

const stages = [
  { key: "preparing", title: "Preparing", next: "ready", action: "Mark ready" },
  { key: "ready", title: "Ready", next: "served", action: "Mark served" },
];

export default function Kitchen() {
  const { can } = useAuth();
  const canUpdate = can("kitchen_update_status");
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const load = useCallback(async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      const { data } = await api.get("/food-orders/kitchen");
      setOrders(Array.isArray(data) ? data : []);
    } catch (e) {
      toast.error(formatApiErrorDetail(e.response?.data?.detail) || "Unable to load kitchen orders");
    } finally { setLoading(false); }
  }, []);
  useEffect(() => {
    load();
    const timer = setInterval(() => load(true), 12000);
    return () => clearInterval(timer);
  }, [load]);

  const move = async (order, item, status) => {
    const key = `${order.id}:${item.line_id}`;
    if (!canUpdate || !item.line_id) return;
    try {
      setBusy(key);
      await api.patch(`/food-orders/${encodeURIComponent(order.id)}/items/${encodeURIComponent(item.line_id)}/kitchen-status`, { status, source_type: order.source_type || "food_order" });
      await load(true);
    } catch (e) {
      toast.error(formatApiErrorDetail(e.response?.data?.detail) || "Unable to update kitchen item");
    } finally { setBusy(""); }
  };

  const grouped = Object.fromEntries(stages.map(stage => [stage.key, orders.flatMap(order => (order.items || []).filter(item => (item.prep_status || "new") === stage.key).map(item => ({ order, item })))]));

  return <div className="space-y-5" data-testid="cafe-kitchen-page">
    <div className="flex items-center justify-between gap-3 flex-wrap">
      <div><div className="flex items-center gap-2 text-green-500 text-xs font-bold uppercase tracking-widest"><ChefHat className="w-4 h-4"/> Kitchen Display</div><h1 className="text-2xl font-bold mt-1">Preparation Queue</h1><p className="text-sm text-theme-secondary mt-1">Only preparation-required items appear here.</p></div>
      <button onClick={() => load()} className="h-10 px-3 rounded-xl border border-theme bg-theme-card flex items-center gap-2 text-sm"><RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`}/> Refresh</button>
    </div>
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      {stages.map(stage => <section key={stage.key} className="min-w-0 rounded-2xl border border-theme bg-theme-card overflow-hidden">
        <header className="px-4 py-3 border-b border-theme flex justify-between items-center"><h2 className="font-semibold">{stage.title}</h2><span className="text-xs rounded-full px-2 py-1 bg-theme-raised">{grouped[stage.key].length}</span></header>
        <div className="p-3 space-y-3 min-h-32">
          {loading ? <div className="text-sm text-theme-muted p-4">Loading…</div> : grouped[stage.key].length === 0 ? <div className="text-sm text-theme-muted text-center py-8">Nothing here</div> : grouped[stage.key].map(({order,item}) => {
            const key = `${order.id}:${item.line_id}`;
            return <article key={key} className="rounded-xl border border-theme bg-theme-input p-3">
              <div className="flex justify-between gap-2"><div className="font-semibold">{item.name} <span className="text-theme-muted">×{item.quantity}</span></div><span className="text-[10px] text-theme-muted font-mono">#{order.id.slice(0,6)}</span></div>
              <div className="text-xs text-theme-secondary mt-2">{order.source_type === "session_snack" ? `Table ${order.table_id || "Session"}` : (order.customer_name || "Walk-in Customer")} · {item.preparation_station || "Kitchen"}</div>
              <div className="text-[11px] text-theme-muted mt-1 flex items-center gap-1"><Clock3 className="w-3 h-3"/>{order.created_at ? new Date(order.created_at).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"}) : ""}</div>
              {canUpdate && <button disabled={busy === key} onClick={() => move(order,item,stage.next)} className="mt-3 w-full h-9 rounded-lg bg-green-700 hover:bg-green-800 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-2">{stage.next === "served" ? <Check className="w-4 h-4"/> : null}{busy === key ? "Updating…" : stage.action}</button>}
            </article>;
          })}
        </div>
      </section>)}
    </div>
  </div>;
}
