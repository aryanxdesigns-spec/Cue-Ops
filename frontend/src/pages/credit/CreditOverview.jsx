import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, ArrowDownLeft, Users, Wallet, RefreshCw, Plus } from "lucide-react";
import api, { inr } from "@/lib/api";
import { toast } from "sonner";

const money = (v) => inr(Number(v || 0));
const dateLabel = (v) => v ? new Date(v).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—";
const typeLabel = { credit_add: "Credit added", payment_received: "Payment received", advance_created: "Advance created", advance_applied: "Advance used", adjustment: "Adjustment", reversal: "Reversal" };

function Metric({ label, value, note, icon: Icon, tone = "green" }) {
  const tones = { green: "text-green-400 bg-green-500/10 border-green-500/20", blue: "text-blue-400 bg-blue-500/10 border-blue-500/20", amber: "text-amber-300 bg-amber-500/10 border-amber-500/20", purple: "text-purple-300 bg-purple-500/10 border-purple-500/20" };
  return <div className="rounded-2xl border border-[#262626] bg-[#141414] p-4 sm:p-5">
    <div className="flex items-start justify-between gap-3"><div className="text-xs uppercase tracking-wider text-gray-500 font-bold">{label}</div><div className={`w-9 h-9 rounded-xl border flex items-center justify-center ${tones[tone]}`}><Icon className="w-4 h-4" /></div></div>
    <div className="text-2xl sm:text-3xl font-bold font-mono text-white mt-3">{value}</div><div className="text-xs text-gray-500 mt-1">{note}</div>
  </div>;
}

export default function CreditOverview() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const load = async () => { try { setLoading(true); setLoadError(""); const r = await api.get("/credit/overview"); setData(r.data); } catch (e) { const message = e.response?.data?.detail || "Unable to load credit overview"; setLoadError(message); toast.error(message); } finally { setLoading(false); } };
  useEffect(() => { load(); }, []);
  if (loading && !data) return <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">{[1,2,3,4].map(x => <div key={x} className="h-32 rounded-2xl bg-[#141414] border border-[#262626] animate-pulse" />)}</div>;
  if (!data) return <div className="rounded-xl border border-red-900/40 bg-[#141414] p-8 text-center" role="alert"><div className="font-semibold text-red-300">Unable to load credit overview</div><p className="mt-2 text-sm text-gray-400">{loadError || "No overview data available."}</p><button onClick={load} className="mt-4 rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-600">Retry</button></div>;
  const grossOutstanding = Number(data.gross_outstanding ?? (Number(data.total_outstanding || 0) + Number(data.total_advance || 0)));
  return <div className="space-y-5" data-testid="credit-overview">
    <div className="flex justify-end"><button onClick={load} className="inline-flex items-center gap-2 h-9 px-3 rounded-lg border border-[#303030] text-sm text-gray-300 hover:text-white"><RefreshCw className="w-4 h-4"/>Refresh</button></div>
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
      <Metric label="Total Outstanding" value={money(data.total_outstanding)} note={`Gross dues ${money(grossOutstanding)} less advance ${money(data.total_advance)} · ${data.outstanding_customers || 0} customers with pending dues`} icon={ArrowUpRight} tone="amber" />
      <Metric label="Total Advance" value={money(data.total_advance)} note="Unused portion of payments already received" icon={Wallet} tone="blue" />
      <Metric label="Credit Added Today" value={money(data.credit_added_today)} note={`This month: ${money(data.credit_added_month)}`} icon={ArrowDownLeft} tone="purple" />
      <Metric label="Payments Today" value={money(data.payments_received_today)} note={`This month: ${money(data.payments_received_month)} · includes amounts kept as advance`} icon={Users} tone="green" />
    </div>
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      <div className="lg:col-span-2 rounded-2xl border border-[#262626] bg-[#141414] overflow-hidden">
        <div className="flex items-center justify-between gap-3 p-5 border-b border-[#262626]"><div><h2 className="font-bold text-lg">Recent Transactions</h2><p className="text-xs text-gray-500 mt-1">Latest credit and payment activity</p></div><Link to="/credit/transactions" className="text-sm text-green-400 hover:text-green-300">View all</Link></div>
        {data.recent_transactions?.length ? <div className="divide-y divide-[#222]">{data.recent_transactions.map((t) => <div key={t.id} className="flex items-center justify-between gap-3 p-4"><div className="min-w-0"><div className="font-semibold text-sm text-white truncate">{t.customer?.name || "Customer"}</div><div className="text-xs text-gray-500 mt-1">{typeLabel[t.type] || t.type} · {dateLabel(t.created_at)}</div>{t.type === "payment_received" && (Number(t.advance_added || 0) > 0 || Number(t.applied_amount || 0) > 0) && <div className="text-[11px] text-gray-500 mt-1">Applied to dues: {money(t.applied_amount)}{Number(t.advance_added || 0) > 0 ? ` · Advance added: ${money(t.advance_added)}` : ""}</div>}</div><div className={`font-mono font-semibold text-sm whitespace-nowrap ${t.type === "credit_add" ? "text-amber-300" : "text-green-400"}`}>{t.type === "credit_add" || t.type === "payment_received" ? "+" : ""}{money(t.amount)}</div></div>)}</div> : <div className="p-8 text-center text-sm text-gray-500">No transactions yet.</div>}
      </div>
      <div className="rounded-2xl border border-[#262626] bg-[#141414] p-5 flex flex-col">
        <div><h2 className="font-bold text-lg">Customer Accounts</h2><p className="text-xs text-gray-500 mt-1">All active customer accounts</p></div>
        <div className="text-4xl font-bold font-mono mt-7">{data.customer_count || 0}</div><div className="text-sm text-gray-500 mt-1">Customers registered</div>
        <Link to="/credit/customers" className="mt-auto pt-8"><span className="h-11 w-full rounded-xl bg-green-700 hover:bg-green-600 flex items-center justify-center gap-2 text-sm font-semibold"><Plus className="w-4 h-4"/>Manage Customers</span></Link>
      </div>
    </div>
  </div>;
}
