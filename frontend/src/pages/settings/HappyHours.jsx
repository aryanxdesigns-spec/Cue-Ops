import { useCallback, useEffect, useState } from "react";
import { Plus, Pencil, Trash2, Clock3, Tag, X } from "lucide-react";
import { toast } from "sonner";
import api, { formatApiErrorDetail } from "@/lib/api";
import { useAuth } from "@/lib/auth";

const DAYS = [
  { value: 0, label: "Mon" }, { value: 1, label: "Tue" },
  { value: 2, label: "Wed" }, { value: 3, label: "Thu" },
  { value: 4, label: "Fri" }, { value: 5, label: "Sat" },
  { value: 6, label: "Sun" },
];
const EMPTY = {
  name: "", game_ids: [], discount_type: "percent", discount_value: 10,
  weekdays: [0, 1, 2, 3, 4, 5, 6], start_time: "14:00", end_time: "17:00", is_active: true,
};
const inputClass = "w-full rounded-lg border border-theme bg-[var(--surface-input)] px-3 py-2.5 text-sm text-white outline-none focus:border-green-600";
const buttonClass = "inline-flex items-center justify-center gap-2 rounded-lg border border-theme px-3 py-2 text-sm hover:bg-white/5 disabled:opacity-50";

function errorMessage(error) {
  return formatApiErrorDetail?.(error) || error?.response?.data?.detail || error?.message || "Something went wrong";
}

export default function HappyHours() {
  const { can } = useAuth();
  const canCreate = can("happy_hours_create");
  const canEdit = can("happy_hours_edit");
  const canDelete = can("happy_hours_delete");
  const [packages, setPackages] = useState([]);
  const [games, setGames] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [editingId, setEditingId] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [packageRes, gameRes] = await Promise.all([api.get("/happy-hours"), api.get("/happy-hours/options")]);
      setPackages(Array.isArray(packageRes.data) ? packageRes.data : []);
      setGames(Array.isArray(gameRes.data?.games) ? gameRes.data.games : []);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const closeForm = () => { setShowForm(false); setEditingId(null); setForm(EMPTY); };
  const set = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  const beginEdit = (item) => {
    setEditingId(item.id);
    setForm({
      name: item.name || "", game_ids: item.game_ids || [],
      discount_type: item.discount_type || "percent", discount_value: item.discount_value ?? 10,
      weekdays: item.weekdays || [], start_time: item.start_time || "14:00",
      end_time: item.end_time || "17:00", is_active: item.is_active !== false,
    });
    setShowForm(true);
  };

  const save = async (event) => {
    event.preventDefault();
    if (!form.name.trim()) return toast.error("Enter a package name");
    if (!form.game_ids.length) return toast.error("Select at least one game");
    if (!form.weekdays.length) return toast.error("Select at least one day");
    if (form.start_time >= form.end_time) return toast.error("End time must be later than start time");
    if (!(Number(form.discount_value) > 0)) return toast.error("Enter a valid discount");
    if (form.discount_type === "percent" && Number(form.discount_value) > 100) return toast.error("Percentage cannot exceed 100%");
    setSaving(true);
    try {
      const payload = { ...form, name: form.name.trim(), discount_value: Number(form.discount_value) };
      if (editingId) await api.put(`/happy-hours/${editingId}`, payload);
      else await api.post("/happy-hours", payload);
      toast.success(editingId ? "Happy Hours package updated" : "Happy Hours package created");
      closeForm();
      await load();
    } catch (error) { toast.error(errorMessage(error)); }
    finally { setSaving(false); }
  };

  const remove = async (item) => {
    if (!window.confirm(`Delete “${item.name}”?`)) return;
    try {
      await api.delete(`/happy-hours/${item.id}`);
      toast.success("Package deleted");
      await load();
    } catch (error) { toast.error(errorMessage(error)); }
  };

  const toggleGame = (id) => set("game_ids", form.game_ids.includes(id)
    ? form.game_ids.filter((value) => value !== id) : [...form.game_ids, id]);
  const toggleDay = (day) => set("weekdays", form.weekdays.includes(day)
    ? form.weekdays.filter((value) => value !== day) : [...form.weekdays, day].sort((a, b) => a - b));
  const dayNames = (values = []) => values.map((day) => DAYS.find((item) => item.value === day)?.label).filter(Boolean).join(", ");

  return (
    <main className="cueops-page min-h-full space-y-5 bg-[var(--app-bg)] p-4 text-white md:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-xl font-semibold">Happy Hours</h1><p className="mt-1 text-sm text-theme-muted">Schedule discounts for selected games and days.</p></div>
        {canCreate && <button className="inline-flex items-center gap-2 rounded-lg bg-green-600 px-4 py-2.5 text-sm font-medium hover:bg-green-500" onClick={() => { setForm(EMPTY); setEditingId(null); setShowForm(true); }}><Plus size={17} /> Add Package</button>}
      </header>

      {showForm && (editingId ? canEdit : canCreate) && <form onSubmit={save} className="space-y-5 rounded-xl border border-theme bg-[var(--surface-input)] p-4 md:p-5">
        <div className="flex items-center justify-between"><h2 className="font-semibold">{editingId ? "Edit package" : "New package"}</h2><button type="button" onClick={closeForm} className="rounded-md p-1 text-theme-muted hover:bg-white/10" aria-label="Close"><X size={18} /></button></div>
        <label className="block space-y-1.5"><span className="text-sm text-theme-secondary">Package name</span><input className={inputClass} maxLength={80} value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="Afternoon Happy Hours" required /></label>
        <fieldset className="space-y-2"><legend className="text-sm text-theme-secondary">Applicable games</legend><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{games.map((game) => <label key={game.id} className="flex items-center gap-2 rounded-lg border border-theme px-3 py-2 text-sm"><input type="checkbox" checked={form.game_ids.includes(game.id)} onChange={() => toggleGame(game.id)} />{game.name}</label>)}</div>{games.length === 0 && <p className="text-xs text-amber-400">Create and activate a game in Game Management first.</p>}</fieldset>
        <div className="grid gap-3 sm:grid-cols-2"><label className="space-y-1.5"><span className="text-sm text-theme-secondary">Discount type</span><select className={inputClass} value={form.discount_type} onChange={(e) => set("discount_type", e.target.value)}><option value="percent">Percentage</option><option value="fixed">Fixed amount (₹)</option></select></label><label className="space-y-1.5"><span className="text-sm text-theme-secondary">Discount value {form.discount_type === "percent" ? "(%)" : "(₹)"}</span><input className={inputClass} type="number" min="0.01" max={form.discount_type === "percent" ? 100 : undefined} step="0.01" value={form.discount_value} onChange={(e) => set("discount_value", e.target.value)} required /></label></div>
        <fieldset className="space-y-2"><legend className="text-sm text-theme-secondary">Days</legend><div className="flex flex-wrap gap-2">{DAYS.map((day) => <label key={day.value} className={`cursor-pointer rounded-lg border px-3 py-2 text-sm ${form.weekdays.includes(day.value) ? "border-green-600 bg-green-600/10 text-green-400" : "border-theme text-theme-muted"}`}><input className="sr-only" type="checkbox" checked={form.weekdays.includes(day.value)} onChange={() => toggleDay(day.value)} />{day.label}</label>)}</div></fieldset>
        <div className="grid gap-3 sm:grid-cols-2"><label className="space-y-1.5"><span className="text-sm text-theme-secondary">Start time</span><input className={inputClass} type="time" value={form.start_time} onChange={(e) => set("start_time", e.target.value)} required /></label><label className="space-y-1.5"><span className="text-sm text-theme-secondary">End time</span><input className={inputClass} type="time" value={form.end_time} onChange={(e) => set("end_time", e.target.value)} required /></label></div>
        <label className="flex items-center gap-2 text-sm text-theme-secondary"><input type="checkbox" checked={form.is_active} onChange={(e) => set("is_active", e.target.checked)} /> Package active</label>
        <div className="flex flex-wrap gap-2"><button disabled={saving} className="rounded-lg bg-green-600 px-4 py-2.5 text-sm font-medium disabled:opacity-50">{saving ? "Saving…" : editingId ? "Save Changes" : "Create Package"}</button><button type="button" className={buttonClass} onClick={closeForm}>Cancel</button></div>
      </form>}

      {loading ? <p className="py-8 text-center text-sm text-theme-muted">Loading packages…</p> : packages.length === 0 ? <div className="rounded-xl border border-dashed border-theme p-10 text-center"><Tag className="mx-auto mb-3 text-theme-subtle" size={26} /><p className="font-medium">No Happy Hours packages yet</p><p className="mt-1 text-sm text-theme-subtle">Create a package to configure its games, discount and schedule.</p></div> : <section className="grid gap-3 lg:grid-cols-2">{packages.map((item) => <article key={item.id} className="rounded-xl border border-theme bg-[var(--surface-input)] p-4"><div className="flex items-start justify-between gap-3"><div><h3 className="font-semibold">{item.name}</h3><p className="mt-1 text-sm text-theme-muted">{(item.game_ids || []).map((id) => games.find((game) => game.id === id)?.name || "Unavailable game").join(", ")}</p></div><span className={`rounded-full px-2.5 py-1 text-xs ${item.is_active ? "bg-green-500/10 text-green-400" : "bg-white/10 text-theme-muted"}`}>{item.is_active ? "Active" : "Inactive"}</span></div><div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm text-theme-secondary"><span className="inline-flex items-center gap-1.5"><Tag size={15} />{item.discount_type === "percent" ? `${item.discount_value}% off` : `₹${item.discount_value} off`}</span><span className="inline-flex items-center gap-1.5"><Clock3 size={15} />{item.start_time}–{item.end_time}</span></div><p className="mt-2 text-xs text-theme-subtle">{dayNames(item.weekdays)}</p><div className="mt-4 flex gap-2">{canEdit && <button className={buttonClass} onClick={() => beginEdit(item)}><Pencil size={14} /> Edit</button>}{canDelete && <button className={`${buttonClass} text-red-400 hover:bg-red-500/10`} onClick={() => remove(item)}><Trash2 size={14} /> Delete</button>}</div></article>)}</section>}
    </main>
  );
}
