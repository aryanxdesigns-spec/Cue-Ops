import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Plus, Pencil, Trash2, X, Package, Power } from "lucide-react";
import api, { inr, formatApiErrorDetail } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import PageState from "@/components/states/PageState";
import PageSkeleton from "@/components/states/PageSkeleton";

const EMPTY_FORM = {
  name: "",
  price: "",
  game_ids: [],
  total_credit_mode: "shared",
  shared_total_hours: "",
  game_total_hours: {},
  daily_limit_mode: "shared",
  shared_daily_minutes: 120,
  game_daily_minutes: {},
  validity_days: 30,
  description: "",
  is_active: true,
};

export default function MembershipPackages() {
  const { can } = useAuth();
  const canManagePackages = can("memberships_manage_packages");
  const [items, setItems] = useState([]);
  const [games, setGames] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [packagesResponse, gamesResponse] = await Promise.all([
        api.get("/membership-admin/packages"),
        api.get("/membership-admin/eligible-games"),
      ]);
      setItems(Array.isArray(packagesResponse.data) ? packagesResponse.data : []);
      setGames(Array.isArray(gamesResponse.data) ? gamesResponse.data : []);
    } catch (e) {
      const message = formatApiErrorDetail(e.response?.data?.detail) || "Could not load packages.";
      setLoadError(message);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const openCreate = () => {
    if (!canManagePackages) return;
    setEditing(null);
    setForm(EMPTY_FORM);
    setModalOpen(true);
  };

  const openEdit = (pkg) => {
    if (!canManagePackages) return;
    setEditing(pkg);
    setForm({
      name: pkg.name || "",
      price: String(pkg.price ?? ""),
      game_ids: Array.isArray(pkg.game_ids) ? pkg.game_ids : [],
      total_credit_mode: pkg.total_credit_mode || "shared",
      shared_total_hours: String(pkg.shared_total_hours ?? ""),
      game_total_hours: pkg.game_total_hours || {},
      daily_limit_mode: pkg.daily_limit_mode || "shared",
      shared_daily_minutes: Number(pkg.shared_daily_minutes ?? 120),
      game_daily_minutes: pkg.game_daily_minutes || {},
      validity_days: Number(pkg.validity_days ?? 30),
      description: pkg.description || "",
      is_active: pkg.is_active !== false,
    });
    setModalOpen(true);
  };

  const updateField = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

  const savePackage = async (event) => {
    event.preventDefault();
    if (!canManagePackages) return;
    const payload = {
      name: form.name.trim(),
      price: Number(form.price),
      game_ids: form.game_ids,
      total_credit_mode: form.total_credit_mode,
      shared_total_hours: form.total_credit_mode === "shared" ? Number(form.shared_total_hours) : null,
      game_total_hours: form.total_credit_mode === "per_game"
        ? Object.fromEntries(form.game_ids.map((id) => [id, Number(form.game_total_hours[id])]))
        : {},
      daily_limit_mode: form.daily_limit_mode,
      shared_daily_minutes: form.daily_limit_mode === "shared" ? Number(form.shared_daily_minutes) : null,
      game_daily_minutes: form.daily_limit_mode === "per_game"
        ? Object.fromEntries(form.game_ids.map((id) => [id, Number(form.game_daily_minutes[id])]))
        : {},
      validity_days: Number(form.validity_days),
      description: form.description.trim(),
      is_active: Boolean(form.is_active),
    };

    if (!payload.name) return toast.error("Package name is required");
    if (!Number.isFinite(payload.price) || payload.price < 0) return toast.error("Enter a valid package price");
    if (!payload.game_ids.length) return toast.error("Select at least one membership-enabled game");
    if (payload.total_credit_mode === "shared") {
      if (!Number.isInteger(payload.shared_total_hours) || payload.shared_total_hours <= 0) return toast.error("Shared total hours must be a positive whole number");
    } else if (payload.game_ids.some((id) => !Number.isInteger(payload.game_total_hours[id]) || payload.game_total_hours[id] <= 0)) {
      return toast.error("Enter positive total hours for every selected game");
    }
    if (payload.daily_limit_mode === "shared") {
      if (!Number.isInteger(payload.shared_daily_minutes) || payload.shared_daily_minutes <= 0) return toast.error("Shared daily limit must be greater than zero");
    } else if (payload.game_ids.some((id) => !Number.isInteger(payload.game_daily_minutes[id]) || payload.game_daily_minutes[id] <= 0)) {
      return toast.error("Enter a positive daily limit for every selected game");
    }
    if (!Number.isInteger(payload.validity_days) || payload.validity_days <= 0) return toast.error("Validity must be a positive whole number of days");

    setSaving(true);
    try {
      if (editing) {
        await api.put(`/membership-admin/packages/${editing.id}`, payload);
        toast.success("Membership package updated");
      } else {
        await api.post("/membership-admin/packages", payload);
        toast.success("Membership package created");
      }
      setModalOpen(false);
      await load();
    } catch (e) {
      toast.error(formatApiErrorDetail(e.response?.data?.detail) || "Could not save package");
    } finally {
      setSaving(false);
    }
  };

  const deletePackage = async (pkg) => {
    if (!canManagePackages) return;
    const confirmed = window.confirm(
      `Delete “${pkg.name}”? This cannot be undone. Packages already assigned to members cannot be deleted; deactivate those instead.`
    );
    if (!confirmed) return;

    setDeletingId(pkg.id);
    try {
      await api.delete(`/membership-admin/packages/${pkg.id}`);
      toast.success("Package deleted");
      await load();
    } catch (e) {
      toast.error(formatApiErrorDetail(e.response?.data?.detail) || "Could not delete package");
    } finally {
      setDeletingId(null);
    }
  };

  const toggleActive = async (pkg) => {
    if (!canManagePackages) return;
    const action = pkg.is_active === false ? "activate" : "deactivate";
    try {
      await api.post(`/membership-admin/packages/${pkg.id}/${action}`);
      toast.success(action === "activate" ? "Package activated" : "Package deactivated");
      await load();
    } catch (e) {
      toast.error(formatApiErrorDetail(e.response?.data?.detail) || `Could not ${action} package`);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs uppercase tracking-[.25em] text-green-500 font-bold mb-2">Membership configuration</p>
          <h2 className="text-3xl font-bold">Membership Packages</h2>
          <p className="text-gray-400 mt-2">Configure eligible games, membership credits, daily limits and package validity.</p>
        </div>
        {canManagePackages && <button onClick={openCreate} className="inline-flex items-center justify-center gap-2 rounded-xl bg-green-500 px-4 py-3 text-sm font-semibold text-black hover:bg-green-400">
          <Plus size={17} /> Add Package
        </button>}
      </div>

      {loading && !items.length ? (
        <PageSkeleton />
      ) : loadError && !items.length ? (
        <PageState type="error" title="Packages unavailable" description={loadError} onRetry={load} />
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#303030] bg-[#111] p-10 text-center">
          <Package className="mx-auto mb-3 text-gray-500" size={30} />
          <p className="font-semibold">No membership packages yet</p>
          <p className="mt-1 text-sm text-gray-500">Create your first package to make it available when adding members.</p>
          {canManagePackages && <button onClick={openCreate} className="mt-5 rounded-lg bg-green-500 px-4 py-2 text-sm font-semibold text-black">Create package</button>}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {items.map((p) => (
            <div key={p.id} className={`rounded-2xl border bg-[#141414] p-5 ${p.is_active === false ? "border-amber-700/40 opacity-75" : "border-[#303030]"}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="text-sm font-semibold text-green-400">{p.name}</div>
                <span className={`rounded-full px-2 py-1 text-[10px] font-semibold ${p.is_active === false ? "bg-amber-500/10 text-amber-400" : "bg-green-500/10 text-green-400"}`}>
                  {p.is_active === false ? "INACTIVE" : "ACTIVE"}
                </span>
              </div>
              <div className="mt-2 text-3xl font-bold">{inr(p.price)}</div>
              <div className="mt-1 text-lg font-semibold">
                {p.total_credit_mode === "per_game" ? "Separate game credits" : `${p.shared_total_hours} shared hours`}
              </div>
              <div className="mt-3 space-y-1 text-sm text-gray-400">
                <div>{(p.game_names ? Object.values(p.game_names) : (p.game_ids || []).map((id) => games.find((g) => g.id === id)?.name).filter(Boolean)).join(" · ") || "No games selected"}</div>
                <div>{p.daily_limit_mode === "per_game" ? "Separate daily limits" : `${p.shared_daily_minutes} min/day shared`}</div>
                <div>{Number(p.validity_days ?? 30)}-day validity</div>
                {p.description ? <div className="pt-2 text-gray-500">{p.description}</div> : null}
              </div>
              <div className="mt-5 flex flex-wrap gap-2 border-t border-white/10 pt-4">
                {canManagePackages && <button onClick={() => openEdit(p)} className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 text-xs text-gray-200 hover:bg-white/5">
                  <Pencil size={13} /> Edit
                </button>}
                {canManagePackages && <button onClick={() => toggleActive(p)} className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 text-xs text-gray-200 hover:bg-white/5">
                  <Power size={13} /> {p.is_active === false ? "Activate" : "Deactivate"}
                </button>}
                {canManagePackages && <button onClick={() => deletePackage(p)} disabled={deletingId === p.id} className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/20 px-3 py-2 text-xs text-red-400 hover:bg-red-500/10 disabled:opacity-50">
                  <Trash2 size={13} /> {deletingId === p.id ? "Deleting…" : "Delete"}
                </button>}
              </div>
            </div>
          ))}
        </div>
      )}
      {modalOpen && canManagePackages && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden bg-black/75 p-3 sm:p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setModalOpen(false);
          }}
        >
          <form
            onSubmit={savePackage}
            className="flex max-h-[calc(100dvh-24px)] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#151515] shadow-2xl sm:max-h-[calc(100dvh-32px)]"
          >
            <div className="flex shrink-0 items-start justify-between gap-4 border-b border-white/5 px-4 py-4 sm:px-6">
              <div className="min-w-0">
                <h3 className="text-xl font-bold">{editing ? "Edit Package" : "Add Membership Package"}</h3>
                <p className="mt-1 text-sm text-gray-500">Set the package price and included play time.</p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="shrink-0 rounded-lg p-2 text-gray-400 hover:bg-white/5 hover:text-white"
                aria-label="Close"
              >
                <X size={19} />
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5">
              <label className="block text-sm text-gray-300">Package name
                <input autoFocus value={form.name} onChange={(e) => updateField("name", e.target.value)} placeholder="e.g. Bronze" maxLength={40} required className="mt-2 w-full rounded-lg border border-white/10 bg-[#0c0c0c] px-3 py-3 text-white outline-none focus:border-green-500" />
              </label>
              <label className="block text-sm text-gray-300">Price (₹)
                <input type="number" min="0" step="0.01" value={form.price} onChange={(e) => updateField("price", e.target.value)} placeholder="1099" required className="mt-2 w-full rounded-lg border border-white/10 bg-[#0c0c0c] px-3 py-3 text-white outline-none focus:border-green-500" />
              </label>

              <section className="rounded-xl border border-white/10 p-3">
                <div className="text-sm font-semibold text-white">Included games</div>
                <p className="mt-1 text-xs text-gray-500">Only games with Membership enabled in Game Management appear here.</p>
                {games.length ? (
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    {games.map((game) => (
                      <label key={game.id} className="flex items-center gap-2 rounded-lg bg-[#0c0c0c] px-3 py-2 text-sm text-gray-300">
                        <input type="checkbox" checked={form.game_ids.includes(game.id)} onChange={(e) => {
                          const checked = e.target.checked;
                          updateField("game_ids", checked ? [...form.game_ids, game.id] : form.game_ids.filter((id) => id !== game.id));
                        }} className="h-4 w-4 accent-green-500" />
                        {game.name}
                      </label>
                    ))}
                  </div>
                ) : <p className="mt-3 text-xs text-amber-400">No active games currently have Membership enabled.</p>}
              </section>

              <section className="rounded-xl border border-white/10 p-3 space-y-3">
                <div>
                  <div className="text-sm font-semibold text-white">Total credit allocation</div>
                  <p className="mt-1 text-xs text-gray-500">Choose whether total membership hours are shared or allocated separately.</p>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => updateField("total_credit_mode", "shared")} className={`rounded-lg border px-3 py-2 text-sm ${form.total_credit_mode === "shared" ? "border-green-500 bg-green-500/10 text-green-400" : "border-white/10 text-gray-400"}`}>Shared total</button>
                  <button type="button" onClick={() => updateField("total_credit_mode", "per_game")} className={`rounded-lg border px-3 py-2 text-sm ${form.total_credit_mode === "per_game" ? "border-green-500 bg-green-500/10 text-green-400" : "border-white/10 text-gray-400"}`}>Per game</button>
                </div>
                {form.total_credit_mode === "shared" ? (
                  <label className="block text-sm text-gray-300">Total hours across all selected games
                    <input type="number" min="1" step="1" value={form.shared_total_hours} onChange={(e) => updateField("shared_total_hours", e.target.value)} placeholder="20" className="mt-2 w-full rounded-lg border border-white/10 bg-[#0c0c0c] px-3 py-3 text-white outline-none focus:border-green-500" />
                  </label>
                ) : form.game_ids.map((id) => {
                  const game = games.find((g) => g.id === id);
                  return <label key={id} className="block text-sm text-gray-300">{game?.name || "Selected game"} total hours
                    <input type="number" min="1" step="1" value={form.game_total_hours[id] ?? ""} onChange={(e) => updateField("game_total_hours", { ...form.game_total_hours, [id]: e.target.value })} placeholder="10" className="mt-2 w-full rounded-lg border border-white/10 bg-[#0c0c0c] px-3 py-2.5 text-white outline-none focus:border-green-500" />
                  </label>;
                })}
              </section>

              <section className="rounded-xl border border-white/10 p-3 space-y-3">
                <div>
                  <div className="text-sm font-semibold text-white">Daily limit allocation</div>
                  <p className="mt-1 text-xs text-gray-500">This setting is independent of total credit allocation.</p>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => updateField("daily_limit_mode", "shared")} className={`rounded-lg border px-3 py-2 text-sm ${form.daily_limit_mode === "shared" ? "border-green-500 bg-green-500/10 text-green-400" : "border-white/10 text-gray-400"}`}>Shared daily limit</button>
                  <button type="button" onClick={() => updateField("daily_limit_mode", "per_game")} className={`rounded-lg border px-3 py-2 text-sm ${form.daily_limit_mode === "per_game" ? "border-green-500 bg-green-500/10 text-green-400" : "border-white/10 text-gray-400"}`}>Per-game limit</button>
                </div>
                {form.daily_limit_mode === "shared" ? (
                  <label className="block text-sm text-gray-300">Daily limit across all selected games (minutes)
                    <input type="number" min="1" step="1" value={form.shared_daily_minutes} onChange={(e) => updateField("shared_daily_minutes", e.target.value)} className="mt-2 w-full rounded-lg border border-white/10 bg-[#0c0c0c] px-3 py-3 text-white outline-none focus:border-green-500" />
                  </label>
                ) : form.game_ids.map((id) => {
                  const game = games.find((g) => g.id === id);
                  return <label key={id} className="block text-sm text-gray-300">{game?.name || "Selected game"} daily limit (minutes)
                    <input type="number" min="1" step="1" value={form.game_daily_minutes[id] ?? ""} onChange={(e) => updateField("game_daily_minutes", { ...form.game_daily_minutes, [id]: e.target.value })} placeholder="120" className="mt-2 w-full rounded-lg border border-white/10 bg-[#0c0c0c] px-3 py-2.5 text-white outline-none focus:border-green-500" />
                  </label>;
                })}
              </section>

              <label className="block text-sm text-gray-300">Validity (days)
                <input type="number" min="1" step="1" value={form.validity_days} onChange={(e) => updateField("validity_days", e.target.value)} required className="mt-2 w-full rounded-lg border border-white/10 bg-[#0c0c0c] px-3 py-3 text-white outline-none focus:border-green-500" />
                <span className="mt-1 block text-xs text-gray-500">Default: 30 days.</span>
              </label>
              <label className="block text-sm text-gray-300">Description (optional)
                <textarea value={form.description} onChange={(e) => updateField("description", e.target.value)} rows={2} maxLength={180} placeholder="Short package details" className="mt-2 w-full resize-none rounded-lg border border-white/10 bg-[#0c0c0c] px-3 py-3 text-white outline-none focus:border-green-500" />
              </label>
              <div className="rounded-xl border border-green-500/20 bg-green-500/[0.06] px-4 py-3">
                <div className="text-[11px] font-bold uppercase tracking-wider text-green-400">Package value preview</div>
                <div className="mt-1 flex items-baseline justify-between gap-3">
                  <span className="text-sm text-gray-400">Included games</span>
                  <span className="text-sm font-bold text-white">{form.game_ids.length} selected</span>
                </div>
                <p className="mt-1 text-xs text-gray-500">{Number(form.validity_days) > 0 ? `${form.validity_days} days validity` : "Set validity"} · {form.total_credit_mode === "shared" ? `${form.shared_total_hours || "—"} shared hours` : "Separate game credits"} · {form.daily_limit_mode === "shared" ? `${form.shared_daily_minutes || "—"} shared min/day` : "Separate daily limits"}</p>
              </div>
              <label className="flex items-start gap-3 text-sm text-gray-300">
                <input type="checkbox" checked={form.is_active} onChange={(e) => updateField("is_active", e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-green-500" />
                <span>Make this package active and available for new members</span>
              </label>
            </div>

            <div className="flex shrink-0 justify-end gap-3 border-t border-white/5 bg-[#151515] px-4 py-3 sm:px-6">
              <button type="button" onClick={() => setModalOpen(false)} className="rounded-lg border border-white/10 px-4 py-2.5 text-sm text-gray-300 hover:bg-white/5">Cancel</button>
              <button type="submit" disabled={saving} className="rounded-lg bg-green-500 px-5 py-2.5 text-sm font-semibold text-black hover:bg-green-400 disabled:cursor-not-allowed disabled:opacity-60">
                {saving ? "Saving…" : editing ? "Save Changes" : "Create Package"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
