import { useEffect, useState } from "react";
import api, { formatApiErrorDetail } from "@/lib/api";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import { Plus, Pencil, Trash2, X } from "lucide-react";

export default function TableManagement() {
  const { can } = useAuth();
  const canCreate = can("table_types_create");
  const canEdit = can("table_types_edit");
  const canDelete = can("table_types_delete");
  const canAssignGames = can("table_types_assign_games");
  const [types, setTypes] = useState([]);
  const [games, setGames] = useState([]);
  const [sizes, setSizes] = useState([]);
  const [sizeForm, setSizeForm] = useState(null);
  const [form, setForm] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    try {
      const [typeResponse, gameResponse, sizeResponse] = await Promise.all([
        api.get("/table-types"),
        api.get("/games"),
        api.get("/table-sizes"),
      ]);

      setTypes(
        Array.isArray(typeResponse.data) ? typeResponse.data : []
      );

      setGames(
        Array.isArray(gameResponse.data)
          ? gameResponse.data.filter((game) => game.status !== "inactive")
          : []
      );
      setSizes(Array.isArray(sizeResponse.data) ? sizeResponse.data : []);
    } catch (e) {
      toast.error(
        formatApiErrorDetail(e.response?.data?.detail)
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const save = async (e) => {
    e.preventDefault();

    try {
      // Persist one canonical game key format regardless of whether an
      // existing table type was saved with spaces or underscores.
      const selectedGameKeys = new Set(
        (form.supported_games || [])
          .map((value) => String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_"))
          .filter(Boolean)
      );
      // Resolve selections against the currently loaded active Game Management
      // records. This drops stale legacy values that no longer have a game.
      const supportedGames = [...new Set(
        games
          .map((game) => (game.normalized_name || game.name || "").trim().toLowerCase().replace(/[\s-]+/g, "_"))
          .filter((gameKey) => gameKey && selectedGameKeys.has(gameKey))
      )];

      const payload = {
        name: form.name.trim(),
        size: form.size,
        supported_games: supportedGames,
        status: form.status || "active",
      };

      if (!payload.name || !payload.supported_games.length) {
        return toast.error(
          "Enter a name and select at least one game"
        );
      }

      if (form.id) {
        if (!canEdit) return toast.error("You do not have permission to edit table configurations.");
        await api.put(`/table-types/${form.id}`, payload);
      } else {
        if (!canCreate || !canAssignGames) return toast.error("Creating a table configuration requires create and assign-games permissions.");
        await api.post("/table-types", payload);
      }

      toast.success(
        form.id ? "Table type updated" : "Table type created"
      );

      setForm(null);
      await load();
    } catch (e) {
      toast.error(
        formatApiErrorDetail(e.response?.data?.detail)
      );
    }
  };

  const remove = async (item) => {
    if (!window.confirm(`Deactivate or delete ${item.name}?`)) {
      return;
    }

    try {
      if (!canDelete) return toast.error("You do not have permission to delete table configurations.");
      await api.delete(`/table-types/${item.id}`);
      toast.success("Table type updated");
      await load();
    } catch (e) {
      toast.error(
        formatApiErrorDetail(e.response?.data?.detail)
      );
    }
  };

  return (
    <div className="cueops-page space-y-6" data-testid="table-management-page">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold">Table Management</h1>
          <p className="mt-2 text-sm text-theme-muted">
            Configure reusable physical table and station types.
          </p>
        </div>

        {canCreate && canAssignGames && <button
          onClick={() =>
            setForm({
              name: "",
              size: sizes[0]?.key || "",
              supported_games: [],
              status: "active",
            })
          }
          className="h-11 px-4 rounded-xl bg-green-700 hover:bg-green-800 font-semibold flex items-center gap-2"
        >
          <Plus className="w-4 h-4" />
          Add Table Type
        </button>}
      </div>

      <section className="rounded-xl border border-theme bg-[var(--surface-card)] p-4">
        <div className="mb-3 flex items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold">Physical sizes / categories</h2>
            <p className="text-xs text-theme-muted">Manage the size labels used by table types.</p>
          </div>
          {canCreate && <button type="button" onClick={() => setSizeForm({ id: null, name: "" })} className="inline-flex items-center gap-2 rounded-lg bg-green-700 px-3 py-2 text-sm font-semibold text-white"><Plus className="h-4 w-4" /> Add size</button>}
        </div>
        {sizes.length ? <div className="flex flex-wrap gap-2">{sizes.map((item) => <div key={item.id} className="flex items-center gap-2 rounded-lg border border-theme px-3 py-2 text-sm"><span>{item.name}</span>{canEdit && <button type="button" aria-label={`Edit ${item.name}`} onClick={() => setSizeForm({ id: item.id, name: item.name })} className="text-theme-secondary hover:text-white"><Pencil className="h-3.5 w-3.5" /></button>}</div>)}</div> : <p className="text-sm text-theme-subtle">No sizes configured yet.</p>}
      </section>

      {loading ? (
        <p className="text-theme-muted">Loading table types…</p>
      ) : types.length === 0 ? (
        <div className="rounded-xl border border-theme bg-[var(--surface-card)] p-8 text-center text-theme-muted">
          No table types configured yet.
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {types.map((t) => (
            <div
              key={t.id}
              className="rounded-xl border border-theme bg-[var(--surface-card)] p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-semibold text-white">
                    {t.name}
                  </h2>
                  <p className="mt-1 text-xs uppercase tracking-wider text-theme-subtle">
                    {sizes.find((item) => item.key === t.size)?.name || t.size} · {t.status}
                  </p>
                </div>

                <div className="flex gap-2">
                  {canEdit && <button
                    aria-label={`Edit ${t.name}`}
                    onClick={() =>
                      setForm({
                        ...t,
                        supported_games: t.supported_games || [],
                      })
                    }
                    className="rounded-lg border border-theme p-2 text-theme-secondary hover:text-white"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>}

                  {canDelete && <button
                    aria-label={`Deactivate ${t.name}`}
                    onClick={() => remove(t)}
                    className="rounded-lg border border-theme p-2 text-theme-secondary hover:text-red-400"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>}
                </div>
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                {(t.supported_games || []).map((g) => (
                  <span
                    key={g}
                    className="rounded-full bg-[var(--surface-raised)] px-3 py-1 text-xs text-theme-secondary"
                  >
                    {games.find(
                      (game) =>
                        (game.normalized_name || game.name)
                          .trim()
                          .toLowerCase()
                          .replace(/\s+/g, "_") ===
                        String(g).trim().toLowerCase().replace(/\s+/g, "_")
                    )?.name || g}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {form && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onClick={() => setForm(null)}
        >
          <form
            onSubmit={save}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg space-y-4 rounded-2xl border border-theme bg-[var(--surface-card)] p-5"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">
                {form.id ? "Edit Table Type" : "Add Table Type"}
              </h2>

              <button
                type="button"
                onClick={() => setForm(null)}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <label className="block text-sm text-theme-secondary">
              Type Name
              <input
                required
                value={form.name}
                onChange={(e) =>
                  setForm({ ...form, name: e.target.value })
                }
                className="mt-2 h-11 w-full rounded-lg border border-theme bg-[var(--surface-input)] px-3 text-white"
                placeholder="e.g. Professional Snooker Table"
              />
            </label>

            <label className="block text-sm text-theme-secondary">
              Physical Size / Category
              <select
                required
                value={form.size || ""}
                onChange={(e) => setForm({ ...form, size: e.target.value })}
                className="mt-2 h-11 w-full rounded-lg border border-theme bg-[var(--surface-input)] px-3 text-white"
              >
                <option value="" disabled>Select a configured size</option>
                {sizes.map((item) => (
                  <option key={item.id} value={item.key}>{item.name}</option>
                ))}
              </select>
              {!sizes.length && <p className="mt-2 text-xs text-amber-400">Create a size below before saving a table type.</p>}
            </label>

            <div>
              <p className="mb-2 text-sm text-theme-secondary">
                Supported Games
              </p>

              {games.length === 0 ? (
                <p className="rounded-lg border border-theme p-3 text-sm text-theme-subtle">
                  No active games found. Create games in Game
                  Management first.
                </p>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  {games.map((game) => {
                    const gameKey = (game.normalized_name || game.name)
                      .trim()
                      .toLowerCase()
                      .replace(/\s+/g, "_");
                    const selectedGameKeys = (form.supported_games || []).map(
                      (value) => String(value).trim().toLowerCase().replace(/\s+/g, "_")
                    );

                    return (
                      <label
                        key={game.id}
                        className="flex items-center gap-2 rounded-lg border border-theme p-3 text-sm text-theme-secondary"
                      >
                        <input
                          type="checkbox"
                          checked={selectedGameKeys.includes(gameKey)}
                          disabled={!canAssignGames}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              supported_games: e.target.checked
                                ? [
                                    ...(form.supported_games || []),
                                    gameKey,
                                  ]
                                : (form.supported_games || []).filter(
                                    (value) => String(value).trim().toLowerCase().replace(/\s+/g, "_") !== gameKey
                                  ),
                            })
                          }
                        />
                        {game.name}
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            <label className="block text-sm text-theme-secondary">
              Status
              <select
                value={form.status || "active"}
                onChange={(e) =>
                  setForm({ ...form, status: e.target.value })
                }
                className="mt-2 h-11 w-full rounded-lg border border-theme bg-[var(--surface-input)] px-3 text-white"
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </label>

            <button className="h-11 w-full rounded-xl bg-green-700 font-semibold text-white hover:bg-green-800">
              Save Table Type
            </button>
          </form>
        </div>
      )}
      {sizeForm && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4" onClick={() => setSizeForm(null)}>
          <form className="w-full max-w-sm space-y-4 rounded-2xl border border-theme bg-[var(--surface-card)] p-5" onClick={(e) => e.stopPropagation()} onSubmit={async (e) => {
            e.preventDefault();
            try {
              const payload = { name: sizeForm.name.trim() };
              if (!payload.name) return toast.error("Enter a size name");
              if (sizeForm.id) await api.put(`/table-sizes/${sizeForm.id}`, payload);
              else await api.post("/table-sizes", payload);
              toast.success(sizeForm.id ? "Size updated" : "Size created");
              setSizeForm(null);
              await load();
            } catch (error) { toast.error(formatApiErrorDetail(error.response?.data?.detail)); }
          }}>
            <div className="flex items-center justify-between"><h3 className="font-semibold">{sizeForm.id ? "Edit size" : "Add size"}</h3><button type="button" onClick={() => setSizeForm(null)}><X className="h-5 w-5" /></button></div>
            <label className="block text-sm text-theme-secondary">Size name<input autoFocus required value={sizeForm.name} onChange={(e) => setSizeForm({ ...sizeForm, name: e.target.value })} placeholder="e.g. Tournament size" className="mt-2 h-11 w-full rounded-lg border border-theme bg-[var(--surface-input)] px-3 text-white" /></label>
            <button className="h-11 w-full rounded-xl bg-green-700 font-semibold text-white">{sizeForm.id ? "Save changes" : "Add size"}</button>
          </form>
        </div>
      )}

    </div>
  );
}
