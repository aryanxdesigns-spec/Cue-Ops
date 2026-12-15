import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Users, UserCheck, UserX, IndianRupee, Plus, Clock3 } from "lucide-react";
import api, { inr, formatApiErrorDetail } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { toast } from "sonner";
import PageState from "@/components/states/PageState";
import PageSkeleton from "@/components/states/PageSkeleton";
import { useTranslation } from "react-i18next";

export default function MembershipOverview() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const canCreateMember = can("memberships_create_member");
  const canViewRevenue = can("view_revenue");
  const [data,setData] = useState(null);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState(null);
  const load = async () => { setLoading(true); setError(null); try { const r=await api.get("/membership-admin/overview"); setData(r.data); } catch(e) { const message=formatApiErrorDetail(e.response?.data?.detail) || "Could not load membership overview."; setError(message); toast.error(message); } finally { setLoading(false); } };
  useEffect(()=>{load();},[]);
  if (loading && !data) return <PageSkeleton />;
  if (error && !data) return <PageState type="error" title={t("membership.overviewUnavailable")} description={error} onRetry={load} />;
  const cards = data ? [
    ["Total Members",data.total_members,Users,"text-theme-primary"],
    ["Active Members",data.active_members,UserCheck,"text-green-400"],
    ["Expired Members",data.expired_members,UserX,"text-amber-400"],
    ...(canViewRevenue ? [["New Membership Value",inr(data.monthly_collection),IndianRupee,"text-green-400"]] : []),
  ] : [];
  return <div className="cueops-page space-y-7">
    <div className="flex flex-wrap items-end justify-between gap-4"><div><p className="text-xs uppercase tracking-[.25em] text-green-500 font-bold mb-2">{t("membership.overview")}</p><h2 className="text-3xl font-bold">{t("membership.dashboard")}</h2><p className="text-theme-muted mt-2">{t("membership.track")}</p></div>{canCreateMember && <Link to="/memberships/members?add=1" className="inline-flex items-center gap-2 rounded-lg bg-green-700 hover:bg-green-800 px-4 py-3 font-semibold"><Plus className="w-4 h-4"/> {t("membership.addMember")}</Link>}</div>
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">{cards.map(([label,value,Icon,color])=><div key={label} className="rounded-2xl border border-theme bg-theme-card p-5"><div className="flex justify-between items-center"><span className="text-xs text-theme-subtle uppercase tracking-wider font-bold">{label}</span><Icon className={`w-5 h-5 ${color}`}/></div><div className={`text-3xl font-bold mt-4 ${color}`}>{value}</div></div>)}</div>
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-5"><section className="rounded-2xl border border-theme bg-theme-card p-5"><h3 className="font-bold text-lg mb-4">{t("membership.recentMembers")}</h3>{(data?.recent_members||[]).length ? data.recent_members.map(m=><div key={m.id} className="flex justify-between gap-3 py-3 border-t border-theme"><div><div className="font-medium">{m.member_name}</div><div className="text-xs text-theme-subtle">{m.member_id || m.id} · {m.package_name || m.plan}</div></div><div className="text-xs text-theme-muted">{m.activated_at ? new Date(m.activated_at).toLocaleDateString("en-IN") : "—"}</div></div>) : <p className="text-sm text-theme-subtle">{t("membership.noMembers")}</p>}</section>
    <section className="rounded-2xl border border-theme bg-theme-card p-5"><h3 className="font-bold text-lg mb-4 flex items-center gap-2"><Clock3 className="w-4 h-4 text-amber-400"/> Expiring Soon</h3>{(data?.expiring_soon||[]).length ? data.expiring_soon.map(m=><div key={m.id} className="flex justify-between gap-3 py-3 border-t border-theme"><div><div className="font-medium">{m.member_name}</div><div className="text-xs text-theme-subtle">{m.phone || t("membership.noPhone")}</div></div><div className="text-xs text-amber-400">{new Date(m.expires_at).toLocaleDateString("en-IN")}</div></div>) : <p className="text-sm text-theme-subtle">{t("membership.expiringNext7")}</p>}</section></div>
  </div>;
}
