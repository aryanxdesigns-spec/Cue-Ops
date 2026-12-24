import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Monitor, Plus, Copy, ExternalLink, Trash2, RefreshCw, Tv, Pencil, X, Check, LayoutGrid, Sparkles } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import api from "@/lib/api";
import { useAuth } from "@/lib/auth";

const DISPLAY_OPTIONS = [
  { key: "available_tables", title: "Available tables", description: "Show tables customers can play on." },
  { key: "running_sessions", title: "Running sessions", description: "Show tables currently in use." },
  { key: "game_pricing", title: "Game pricing", description: "Show configured game rates." },
  { key: "snacks_menu", title: "Snacks & menu", description: "Show active menu items and prices." },
  { key: "membership_packages", title: "Membership packages", description: "Show active membership plans." },
  { key: "happy_hours", title: "Happy Hours & offers", description: "Show discounts active right now." },
];
const SESSION_FIELDS = [
  { key: "table_name", label: "Table name" }, { key: "game_type", label: "Game type" },
  { key: "duration", label: "Session duration" }, { key: "customer_name", label: "Customer name" },
  { key: "session_amount", label: "Session amount" },
];
const defaultDisplay = Object.fromEntries(DISPLAY_OPTIONS.map(x => [x.key, ["available_tables", "running_sessions"].includes(x.key)]));
const defaultFields = { table_name: true, game_type: true, duration: true, customer_name: false, session_amount: false };


function Skeleton({ className = "" }) {
  return <div aria-hidden="true" className={`animate-pulse rounded-lg bg-theme-raised ${className}`} />;
}

function TvCardsSkeleton() {
  return <div className="grid gap-3 xl:grid-cols-2" role="status" aria-label="Loading saved TVs">
    {Array.from({ length: 4 }).map((_, index) => <div key={index} className="rounded-2xl border border-[var(--border-default)] bg-[var(--surface-card)] p-4 sm:p-5">
      <div className="flex gap-3"><Skeleton className="h-11 w-11 shrink-0 rounded-xl" /><div className="min-w-0 flex-1 space-y-2"><div className="flex gap-2"><Skeleton className="h-4 w-28" /><Skeleton className="h-5 w-14" /><Skeleton className="h-5 w-14" /></div><Skeleton className="h-3 w-40 max-w-full" /><Skeleton className="h-3 w-full" /></div></div>
      <div className="mt-4 flex flex-wrap gap-2 border-t border-[var(--border-default)] pt-3"><Skeleton className="h-8 w-20" /><Skeleton className="h-8 w-24" /><Skeleton className="h-8 w-16" /><Skeleton className="h-8 w-28" /></div>
    </div>)}
  </div>;
}

function ConfigEditor({ tv, onClose, onSaved }) {
  const [options, setOptions] = useState({ games: [], tables: [] });
  const [name, setName] = useState(tv?.name || "");
  const [games, setGames] = useState(tv?.games || []);
  const [tableIds, setTableIds] = useState(tv?.table_ids || []);
  const [display, setDisplay] = useState({ ...defaultDisplay, ...(tv?.display || {}) });
  const [fields, setFields] = useState({ ...defaultFields, ...(tv?.session_fields || {}) });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  useEffect(() => { api.get("/live-tv/options").then(({data}) => setOptions({games:data?.games || [], tables:data?.tables || []})).catch(e => toast.error(e?.response?.data?.detail || "Couldn't load club games and tables.")).finally(() => setLoading(false)); }, []);
  const eligible = useMemo(() => options.tables.filter(t => (t.supported_games || []).some(g => games.includes(String(g).toLowerCase()))), [options.tables, games]);
  const toggleGame = value => {
    const next = games.includes(value) ? games.filter(x => x !== value) : [...games, value];
    setGames(next);
    const eligibleIds = new Set(options.tables.filter(t => (t.supported_games || []).some(g => next.includes(String(g).toLowerCase()))).map(t => t.id));
    setTableIds(current => current.filter(id => eligibleIds.has(id)));
  };
  const submit = async e => {
    e.preventDefault();
    if (!name.trim() || !games.length || !tableIds.length) return toast.error("Enter a name and select at least one game and table.");
    setSaving(true);
    try {
      await api.put(`/live-tv/${tv.id}`, { name: name.trim(), games, table_ids: tableIds, display, session_fields: fields });
      toast.success("TV configuration updated. Its public link remains unchanged.");
      onSaved();
    } catch (error) { toast.error(error?.response?.data?.detail || "Couldn't update this TV."); }
    finally { setSaving(false); }
  };
  return <div className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto bg-black/70 p-3 backdrop-blur-sm sm:p-6" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
    <form onSubmit={submit} className="my-auto w-full max-w-3xl overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-card)] shadow-2xl">
      <div className="flex items-start justify-between border-b border-[var(--border-default)] px-5 py-4 sm:px-6"><div><div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-green-500"><Pencil size={14}/> Edit display · {tv.tv_number}</div><h2 className="mt-1 text-xl font-bold text-theme-primary">Edit TV configuration</h2><p className="mt-1 text-sm text-theme-muted">Update every part of this screen's configuration.</p></div><button type="button" onClick={onClose} className="rounded-lg p-2 text-theme-muted hover:bg-[var(--surface-hover)]"><X size={19}/></button></div>
      <div className="max-h-[70vh] space-y-6 overflow-y-auto px-5 py-5 sm:px-6">
        <section className="grid gap-3 sm:grid-cols-2"><div><label className="mb-1.5 block text-sm font-medium text-theme-secondary">TV number</label><input readOnly value={tv.tv_number} className="w-full rounded-xl border border-[var(--border-default)] bg-[var(--surface-raised)] px-3.5 py-2.5 text-sm text-theme-muted"/></div><div><label className="mb-1.5 block text-sm font-medium text-theme-secondary">TV name</label><input value={name} onChange={e=>setName(e.target.value)} maxLength={60} className="w-full rounded-xl border border-[var(--border-default)] bg-[var(--surface-raised)] px-3.5 py-2.5 text-sm text-theme-primary outline-none focus:border-green-600"/></div></section>
        <section><h3 className="text-sm font-semibold text-theme-primary">Games to display</h3><p className="mt-1 mb-3 text-xs text-theme-muted">Only games configured in this club are available.</p><div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{options.games.map(g => {const active=games.includes(g.value);return <button key={g.value} type="button" onClick={()=>toggleGame(g.value)} className={`flex items-center justify-between rounded-xl border px-3 py-3 text-sm ${active?"border-green-600/50 bg-green-600/10 text-green-500":"border-[var(--border-default)] bg-[var(--surface-raised)] text-theme-secondary"}`}>{g.label}{active&&<Check size={15}/>}</button>})}</div></section>
        <section><div className="mb-3 flex justify-between"><div><h3 className="text-sm font-semibold text-theme-primary">Tables to display</h3><p className="text-xs text-theme-muted">Tables created in this club that support selected games.</p></div><span className="text-xs text-theme-subtle">{tableIds.length} selected</span></div>{loading?<div className="grid gap-2 sm:grid-cols-2" role="status" aria-label="Loading tables">{Array.from({length:4}).map((_,i)=><div key={i} className="rounded-xl border border-[var(--border-default)] p-3 space-y-2"><Skeleton className="h-4 w-28"/><Skeleton className="h-3 w-40"/></div>)}</div>:<div className="grid gap-2 sm:grid-cols-2">{eligible.map(t=>{const active=tableIds.includes(t.id);return <button key={t.id} type="button" onClick={()=>setTableIds(cur=>cur.includes(t.id)?cur.filter(x=>x!==t.id):[...cur,t.id])} className={`flex items-center justify-between rounded-xl border px-3 py-3 text-left ${active?"border-green-600/50 bg-green-600/10":"border-[var(--border-default)] bg-[var(--surface-raised)]"}`}><span><b className="block text-sm text-theme-primary">{t.table_name || `Table ${t.table_number}`}</b><small className="text-theme-muted">#{t.table_number} · {(t.supported_games||[]).join(", ")}</small></span>{active&&<Check size={16} className="text-green-500"/>}</button>})}{!eligible.length&&<div className="col-span-full rounded-xl border border-dashed border-[var(--border-strong)] p-5 text-center text-sm text-theme-muted"><LayoutGrid className="mx-auto mb-2"/>No matching tables. Create tables in Table Management first.</div>}</div>}</section>
        <section><h3 className="mb-1 text-sm font-semibold text-theme-primary">What should appear?</h3><p className="mb-3 text-xs text-theme-muted">Choose the sections shown on this TV.</p><div className="grid gap-2 sm:grid-cols-2">{DISPLAY_OPTIONS.map(x=><label key={x.key} className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--border-default)] bg-[var(--surface-card)] px-4 py-3"><span><b className="block text-sm text-theme-primary">{x.title}</b><small className="text-xs text-theme-muted">{x.description}</small></span><input type="checkbox" checked={Boolean(display[x.key])} onChange={e=>setDisplay(cur=>({...cur,[x.key]:e.target.checked}))} className="h-4 w-4 accent-green-600"/></label>)}</div></section>
        {display.running_sessions&&<section><h3 className="mb-1 text-sm font-semibold text-theme-primary">Running session details</h3><p className="mb-3 text-xs text-theme-muted">Customer names and amounts remain hidden unless enabled.</p><div className="grid gap-2 sm:grid-cols-2">{SESSION_FIELDS.map(x=><label key={x.key} className="flex items-center gap-3 rounded-xl border border-[var(--border-default)] px-3.5 py-3 text-sm text-theme-secondary"><input type="checkbox" checked={Boolean(fields[x.key])} onChange={e=>setFields(cur=>({...cur,[x.key]:e.target.checked}))} className="h-4 w-4 accent-green-600"/>{x.label}</label>)}</div></section>}
      </div><div className="flex flex-col-reverse gap-2 border-t border-[var(--border-default)] bg-[var(--surface-raised)]/50 px-5 py-4 sm:flex-row sm:justify-end"><button type="button" onClick={onClose} className="rounded-xl border border-[var(--border-default)] px-4 py-2.5 text-sm font-semibold text-theme-secondary">Cancel</button><button disabled={saving||loading} className="rounded-xl bg-green-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-green-500 disabled:opacity-50">{saving?"Saving…":"Save changes"}</button></div>
    </form>
  </div>;
}

export default function LiveTVManage() {
  const { can } = useAuth();
  const canEdit = can("live_tv_edit");
  const canDelete = can("live_tv_delete");
  const canRotate = can("live_tv_rotate_link");
  const navigate = useNavigate();
  const [tvs, setTvs] = useState([]); const [loading, setLoading] = useState(true); const [busyId, setBusyId] = useState(""); const [editing, setEditing] = useState(null);
  const hasLoaded = useRef(false);
  const load = useCallback(async () => { if (!hasLoaded.current) setLoading(true); try { const {data}=await api.get("/live-tv"); setTvs(Array.isArray(data)?data:[]); } catch(e) { toast.error(e?.response?.data?.detail||"Couldn't load TVs."); } finally { hasLoaded.current = true; setLoading(false); } }, []);
  useEffect(()=>{load();},[load]);
  const copyLink=async url=>{try{await navigator.clipboard.writeText(url);toast.success("Public TV link copied.");}catch{toast.error("Clipboard access failed. Open the link instead.");}};
  const removeTv=async tv=>{if(!window.confirm(`Delete ${tv.tv_number} – ${tv.name}? Its public link will stop working.`))return;setBusyId(tv.id);try{await api.delete(`/live-tv/${tv.id}`);setTvs(cur=>cur.filter(x=>x.id!==tv.id));toast.success("TV deleted and public link revoked.");}catch(e){toast.error(e?.response?.data?.detail||"Couldn't delete this TV.");}finally{setBusyId("");}};
  const rotateLink=async tv=>{if(!window.confirm(`Generate a new public link for ${tv.tv_number}? The old link will stop working.`))return;setBusyId(tv.id);try{const {data}=await api.post(`/live-tv/${tv.id}/rotate-link`);setTvs(cur=>cur.map(x=>x.id===tv.id?{...x,public_url:data.public_url}:x));await copyLink(data.public_url);}catch(e){toast.error(e?.response?.data?.detail||"Couldn't regenerate the link.");}finally{setBusyId("");}};
  return <div className="space-y-5">
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><div><div className="flex items-center gap-2 text-sm text-theme-muted"><Tv size={16}/> Club displays</div><h1 className="mt-2 text-2xl font-bold text-theme-primary">Manage TVs</h1><p className="mt-1 text-sm text-theme-muted">Edit complete screen configurations and manage public access links.</p></div><div className="flex gap-2"><button onClick={load} disabled={loading} className="inline-flex items-center gap-2 rounded-xl border border-[var(--border-default)] px-3 py-2.5 text-sm font-semibold text-theme-secondary"><RefreshCw size={15} className={loading?"animate-spin":""}/>Refresh</button>{can("live_tv_create") && <button onClick={()=>navigate("/live-tv")} className="inline-flex items-center gap-2 rounded-xl bg-green-600 px-4 py-2.5 text-sm font-semibold text-white"><Plus size={16}/>Create TV</button>}</div></div>
    {loading?<TvCardsSkeleton/>:tvs.length?<div className="grid gap-3 xl:grid-cols-2">{tvs.map(tv=><article key={tv.id} className="rounded-2xl border border-[var(--border-default)] bg-[var(--surface-card)] p-4 sm:p-5"><div className="flex items-start gap-3"><div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-raised)] text-theme-secondary"><Tv size={21}/></div><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold text-theme-primary">{tv.name}</h3><span className="rounded-md bg-[var(--surface-raised)] px-2 py-0.5 text-xs text-theme-muted">{tv.tv_number}</span><span className="rounded-md bg-green-600/10 px-2 py-0.5 text-xs font-medium text-green-500">{tv.status}</span></div><p className="mt-1 text-xs capitalize text-theme-muted">{(tv.games||[]).join(" · ")} · {(tv.table_ids||[]).length} selected tables</p><p className="mt-2 break-all text-xs text-theme-subtle">{tv.public_url}</p></div></div><div className="mt-4 flex flex-wrap gap-2 border-t border-[var(--border-default)] pt-3">{canEdit && <button title="Edit complete configuration" onClick={()=>setEditing(tv)} className="inline-flex items-center gap-2 rounded-lg bg-green-600 px-3 py-2 text-xs font-semibold text-white hover:bg-green-500"><Pencil size={14}/>Edit TV</button>}<button onClick={()=>copyLink(tv.public_url)} className="inline-flex items-center gap-2 rounded-lg border border-[var(--border-default)] px-3 py-2 text-xs font-semibold text-theme-secondary"><Copy size={14}/>Copy URL</button><button onClick={()=>window.open(tv.public_url,"_blank","noopener,noreferrer")} className="inline-flex items-center gap-2 rounded-lg border border-[var(--border-default)] px-3 py-2 text-xs font-semibold text-theme-secondary"><ExternalLink size={14}/>Open</button>{canRotate && <button disabled={busyId===tv.id} onClick={()=>rotateLink(tv)} className="inline-flex items-center gap-2 rounded-lg border border-amber-700/30 px-3 py-2 text-xs font-semibold text-amber-500 disabled:opacity-50"><RefreshCw size={14}/>Regenerate link</button>}{canDelete && <button disabled={busyId===tv.id} onClick={()=>removeTv(tv)} className="inline-flex items-center gap-2 rounded-lg border border-red-700/30 px-3 py-2 text-xs font-semibold text-red-400 disabled:opacity-50"><Trash2 size={14}/>Delete</button>}</div></article>)}</div>:<div className="rounded-2xl border border-[var(--border-default)] bg-[var(--surface-card)] px-5 py-14 text-center"><Monitor size={26} className="mx-auto text-theme-secondary"/><h3 className="mt-4 font-semibold text-theme-primary">No saved TVs yet</h3><p className="mt-1 text-sm text-theme-muted">Create a TV configuration to generate its public display URL.</p>{can("live_tv_create") && <button onClick={()=>navigate("/live-tv")} className="mt-5 inline-flex items-center gap-2 rounded-xl bg-green-600 px-4 py-2.5 text-sm font-semibold text-white"><Plus size={16}/>Create TV</button>}</div>}
    {editing&&<ConfigEditor tv={editing} onClose={()=>setEditing(null)} onSaved={async()=>{setEditing(null);await load();}}/>}
  </div>;
}
