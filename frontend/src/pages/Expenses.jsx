import { useEffect, useMemo, useState } from "react";
import api, { inr, formatApiErrorDetail } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { Plus, Search, Trash2, Pencil, X, Building2, RefreshCw, Play, Wallet, MoreVertical, Archive,} from "lucide-react";
import { toast } from "sonner";

const TABS = [
  { key: "list", label: "Expense List" },
  { key: "add", label: "Add Expense", permission: "create" },
  { key: "categories", label: "Categories", permission: "setup" },
];

export default function Expenses() {
  const { can } = useAuth();
  const canCreate = can("expenses_create");
  const canEdit = can("expenses_edit");
  const canDelete = can("expenses_delete");
  const canManageSetup = can("expenses_manage_setup");
  const [tab, setTab] = useState("list");

  return (
    <div className="cueops-page space-y-6" data-testid="expenses-page">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-xs uppercase tracking-[0.25em] text-green-500 font-bold mb-2">Books</div>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">Expenses</h1>
          <p className="text-theme-secondary mt-2 text-sm">Track every rupee going out with organized categories.</p>
        </div>
      </div>

      <div className="flex gap-2 flex-wrap border-b border-theme">
        {TABS.filter((t) => t.key === "list" || (t.permission === "create" && canCreate) || (t.permission === "setup" && canManageSetup)).map((t) => (
          <button key={t.key} onClick={() => setTab(t.key)} data-testid={`exp-tab-${t.key}`}
            className={`px-4 py-2.5 text-sm font-semibold rounded-t-lg -mb-px border-b-2 transition-all ${tab === t.key ? "border-green-600 text-theme-primary" : "border-transparent text-theme-muted hover:text-theme-secondary"}`}>{t.label}</button>
        ))}
      </div>

      {tab === "list" && <ExpenseList canEdit={canEdit} canDelete={canDelete} />}
      {tab === "add" && canCreate && <AddExpense canCreate={canCreate} onSaved={() => setTab("list")} />}
      {tab === "categories" && canManageSetup && <Categories canManageSetup={canManageSetup} />}
    </div>
  );
}

/* ---------- Expense List ---------- */
function ExpenseList({ canEdit, canDelete }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [cats, setCats] = useState({});
  const [edit, setEdit] = useState(null);

  const load = async () => {
    try {
      setLoading(true);
      setError("");
      const params = {};
      if (cat) params.category = cat;
      const { data } = await api.get("/expenses", { params });
      setItems(data);
    } catch (err) {
      setError(formatApiErrorDetail(err.response?.data?.detail) || "Unable to load expenses. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [cat]);
  useEffect(() => {
    api.get("/expenses/categories")
      .then((r) => setCats(r.data.categories || {}))
      .catch((err) => toast.error(formatApiErrorDetail(err.response?.data?.detail) || "Unable to load expense categories"));
  }, []);

  const filtered = items.filter((e) => !q || `${e.category} ${e.subcategory} ${e.vendor_name} ${e.notes}`.toLowerCase().includes(q.toLowerCase()));
  const total = filtered.reduce((s, e) => s + Number(e.amount || 0), 0);

  const remove = async (id) => {
    if (!canDelete) return;
    if (!window.confirm("Delete this expense?")) return;
    try {
      await api.delete(`/expenses/${id}`);
      toast.success("Deleted");
      load();
    } catch (err) {
      toast.error(formatApiErrorDetail(err.response?.data?.detail) || "Unable to delete expense");
    }
  };

  return (
    <div className="space-y-4" data-testid="expense-list">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-theme-muted" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" data-testid="exp-search" className="w-full h-11 pl-10 pr-4 rounded-lg bg-theme-input border border-theme text-theme-primary placeholder-gray-600 focus:outline-none focus:border-green-700" />
        </div>
        <select value={cat} onChange={(e) => setCat(e.target.value)} data-testid="exp-filter-cat" className="h-11 px-4 rounded-lg bg-theme-input border border-theme text-theme-primary focus:outline-none focus:border-green-700">
          <option value="">All categories</option>
          {Object.keys(cats).map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatBox label="Total" value={inr(total)} />
        <StatBox label="Entries" value={filtered.length} />
        <StatBox label="Categories" value={new Set(filtered.map((x) => x.category)).size} />
        <StatBox label="Vendors" value={new Set(filtered.map((x) => x.vendor_name).filter(Boolean)).size} />
      </div>

      {loading ? (
        <div className="rounded-2xl border border-theme bg-theme-card p-5 space-y-3" aria-label="Loading expenses">
          <div className="grid grid-cols-6 gap-4 border-b border-theme pb-3">
            {Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-3 rounded bg-theme-hover-static animate-pulse" />)}
          </div>
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="grid grid-cols-6 gap-4 py-3 border-b border-theme">
              {Array.from({ length: 6 }).map((__, j) => <div key={j} className="h-4 rounded bg-theme-raised animate-pulse" />)}
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-red-500/20 bg-theme-card px-6 py-12 text-center">
          <h3 className="text-lg font-semibold text-theme-primary">Unable to load expenses</h3>
          <p className="mt-2 text-sm text-theme-secondary">{error}</p>
          <button onClick={load} className="mt-5 h-10 px-5 rounded-xl bg-green-700 hover:bg-green-800 text-theme-primary text-sm font-semibold">Retry</button>
        </div>
      ) : (
      <>
      <div className="bg-theme-card border border-theme rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wider text-theme-muted font-bold border-b border-theme">
                <th className="py-3 px-4">Date</th><th className="py-3 px-4">Category</th><th className="py-3 px-4">Vendor</th><th className="py-3 px-4">Method</th><th className="py-3 px-4 text-right">Amount</th><th className="py-3 px-4"></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((e) => (
                <tr key={e.id} className="border-b border-theme hover:bg-theme-input">
                  <td className="py-2.5 px-4 text-theme-secondary">{new Date(e.date).toLocaleDateString()}</td>
                  <td className="py-2.5 px-4"><div className="font-semibold">{e.category}</div><div className="text-xs text-theme-muted">{e.subcategory}</div></td>
                  <td className="py-2.5 px-4 text-theme-secondary">{e.vendor_name || "—"}</td>
                  <td className="py-2.5 px-4"><span className="text-xs uppercase px-2 py-0.5 rounded-full bg-theme-raised border border-theme tracking-wider font-bold">{e.payment_method}</span></td>
                  <td className="py-2.5 px-4 text-right font-bold font-mono text-red-400">−{inr(e.amount)}</td>
                  <td className="py-2.5 px-4 text-right">
                    {(canEdit || canDelete) && (
                      <div className="flex gap-1 justify-end">
                        {canEdit && <button onClick={() => setEdit(e)} data-testid={`edit-exp-${e.id}`} className="w-8 h-8 rounded-lg bg-theme-raised border border-theme cueops-hover-text-primary text-theme-secondary flex items-center justify-center"><Pencil className="w-3.5 h-3.5" /></button>}
                        {canDelete && <button onClick={() => remove(e.id)} data-testid={`del-exp-${e.id}`} className="w-8 h-8 rounded-lg bg-theme-raised border border-theme hover:text-red-400 text-theme-secondary flex items-center justify-center"><Trash2 className="w-3.5 h-3.5" /></button>}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && <tr><td colSpan="6" className="text-center py-10 text-theme-muted">No expenses recorded yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {edit && canEdit && <EditExpenseModal expense={edit} categories={cats} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
      </>
      )}
    </div>
  );
}

/* ---------- Add Expense ---------- */
function AddExpense({ canCreate, onSaved }) {
  const [cats, setCats] = useState({});
  const [categoriesLoading, setCategoriesLoading] = useState(true);
  const [categoriesError, setCategoriesError] = useState("");
  const [f, setF] = useState({
  date: new Date().toISOString().slice(0, 10),
  category: "",
  subcategory: "",
  amount: "",
  payment_method: "cash",
  notes: "",
  bill_url: "",
  recurring: false,
  recurring_frequency: "monthly",
});

  const loadExpenseCategories = async () => {
    try {
      setCategoriesLoading(true);
      setCategoriesError("");
      const { data } = await api.get("/expenses/categories");
      setCats(data.categories || {});
    } catch (err) {
      setCategoriesError(formatApiErrorDetail(err.response?.data?.detail) || "Unable to load expense categories.");
    } finally {
      setCategoriesLoading(false);
    }
  };

  useEffect(() => {
    loadExpenseCategories();
  }, []);
  const subcats = f.category ? (cats[f.category] || []) : [];

  const submit = async (e) => {
    e.preventDefault();
    if (!canCreate) return;
    if (!f.category || !f.amount) return toast.error("Category and amount are required");
    try {
      await api.post("/expenses", { ...f, amount: parseFloat(f.amount) });
      toast.success("Expense recorded");
      setF({ ...f, amount: "", notes: "", bill_url: "" });
      onSaved?.();
    } catch (e) { toast.error(formatApiErrorDetail(e.response?.data?.detail)); }
  };

  return (
    <form onSubmit={submit} className="grid min-w-0 grid-cols-1 md:grid-cols-2 gap-4 bg-theme-card border border-theme rounded-2xl p-4 sm:p-6" data-testid="add-expense-form">
      <Field label="Date"><input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} className="form-input min-w-0" style={{ boxSizing: "border-box", minWidth: 0, width: "100%" }} data-testid="exp-date" required /></Field>
      <Field label="Amount (₹)"><input type="number" step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} className="form-input" data-testid="exp-amount" required /></Field>
      <Field label="Category">
        {categoriesError ? (
          <div className="space-y-2">
            <p className="text-sm text-red-400">{categoriesError}</p>
            <button type="button" onClick={loadExpenseCategories} className="text-sm font-semibold text-green-400 hover:text-green-300">Retry loading categories</button>
          </div>
        ) : (
          <select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value, subcategory: "" })} data-testid="exp-category" className="form-input" required disabled={categoriesLoading}>
            <option value="">{categoriesLoading ? "Loading categories…" : "Select…"}</option>
            {Object.keys(cats).map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        )}
      </Field>
      <Field label="Sub-category">
        <select value={f.subcategory} onChange={(e) => setF({ ...f, subcategory: e.target.value })} data-testid="exp-subcat" className="form-input" disabled={!subcats.length}>
          <option value="">—</option>
          {subcats.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </Field>
      <Field label="Payment Method">
        <select value={f.payment_method} onChange={(e) => setF({ ...f, payment_method: e.target.value })} data-testid="exp-method" className="form-input">
          {["cash", "upi", "card", "bank", "credit"].map((m) => <option key={m} value={m}>{m.toUpperCase()}</option>)}
        </select>
      </Field>
      
      <Field label="Bill URL (optional)"><input type="url" value={f.bill_url} onChange={(e) => setF({ ...f, bill_url: e.target.value })} data-testid="exp-bill" className="form-input" placeholder="https://…" /></Field>
      <Field label="Notes"><input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} data-testid="exp-notes" className="form-input" /></Field>
      <div className="md:col-span-2 flex items-center gap-3">
        <label className="flex items-center gap-2 text-sm text-theme-secondary">
          <input type="checkbox" checked={f.recurring} onChange={(e) => setF({ ...f, recurring: e.target.checked })} data-testid="exp-recurring" className="w-4 h-4 accent-green-600" /> Mark this as a recurring expense
        </label>
        {f.recurring && (
          <select value={f.recurring_frequency} onChange={(e) => setF({ ...f, recurring_frequency: e.target.value })} className="h-10 px-3 rounded-lg bg-theme-input border border-theme text-theme-primary">
            <option value="monthly">Monthly</option><option value="weekly">Weekly</option><option value="yearly">Yearly</option>
          </select>
        )}
      </div>
      <div className="md:col-span-2">
        <button type="submit" data-testid="save-expense" className="h-12 px-6 rounded-xl bg-green-700 hover:bg-green-800 disabled:opacity-40 text-theme-primary font-semibold">Save Expense</button>
      </div>
      <style>{`.form-input{display:block;box-sizing:border-box;width:100%;min-width:0;max-width:100%;height:44px;padding:0 14px;border-radius:10px;background:#0f0f0f;border:1px solid #262626;color:#fff;outline:none}.form-input:focus{border-color:#15803d}`}</style>
    </form>
  );
}

/* ---------- Categories ---------- */
function Categories({ canManageSetup }) {
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");

  const [showAddCategory, setShowAddCategory] = useState(false);
  const [showAddSubcategory, setShowAddSubcategory] = useState(null);

  const [editingCategory, setEditingCategory] = useState(null);
  const [editingSubcategory, setEditingSubcategory] = useState(null);

  const [categoryName, setCategoryName] = useState("");
  const [subcategoryName, setSubcategoryName] = useState("");

  const [menuOpen, setMenuOpen] = useState(null);

  async function loadCategories() {
    try {
      setLoading(true);
      setError("");
      const { data } = await api.get("/expenses/category-management");
      setCategories(data.categories || []);
    } catch (err) {
      setError(formatApiErrorDetail(err.response?.data?.detail) || err.message || "Failed to load categories. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadCategories();
  }, []);

  async function addCategory() {
    if (!canManageSetup) return;
    const name = categoryName.trim();

    if (!name) {
      toast.error("Enter a category name");
      return;
    }

    try {
      await api.post("/expenses/categories", {
        name,
      });

      toast.success("Category added");

      setCategoryName("");
      setShowAddCategory(false);

      await loadCategories();
    } catch (err) {
      toast.error(err.message || "Failed to add category");
    }
  }

  async function updateCategory() {
    if (!canManageSetup) return;
    const name = categoryName.trim();

    if (!name) {
      toast.error("Enter a category name");
      return;
    }

    try {
      await api.put(
        `/expenses/categories/${editingCategory.id}`,
        {
          name,
        }
      );

      toast.success("Category updated");

      setEditingCategory(null);
      setCategoryName("");

      await loadCategories();
    } catch (err) {
      toast.error(err.message || "Failed to update category");
    }
  }

  async function archiveCategory(category) {
    if (!canManageSetup) return;
    const confirmed = window.confirm(
      `Archive "${category.name}"?\n\nExisting expenses will remain safe, but this category will no longer appear for new expenses.`
    );

    if (!confirmed) return;

    try {
      await api.delete(
        `/expenses/categories/${category.id}`
      );

      toast.success("Category archived");

      setMenuOpen(null);

      await loadCategories();
    } catch (err) {
      toast.error(err.message || "Failed to archive category");
    }
  }

  async function addSubcategory() {
    if (!canManageSetup) return;
    const name = subcategoryName.trim();

    if (!name) {
      toast.error("Enter a sub-category name");
      return;
    }

    try {
      await api.post(
        `/expenses/categories/${showAddSubcategory.id}/subcategories`,
        {
          name,
        }
      );

      toast.success("Sub-category added");

      setSubcategoryName("");
      setShowAddSubcategory(null);

      await loadCategories();
    } catch (err) {
      toast.error(err.message || "Failed to add sub-category");
    }
  }

  async function updateSubcategory() {
    if (!canManageSetup) return;
    const name = subcategoryName.trim();

    if (!name) {
      toast.error("Enter a sub-category name");
      return;
    }

    try {
      await api.put(
        `/expenses/categories/${editingSubcategory.categoryId}/subcategories/${editingSubcategory.id}`,
        {
          name,
        }
      );

      toast.success("Sub-category updated");

      setEditingSubcategory(null);
      setSubcategoryName("");

      await loadCategories();
    } catch (err) {
      toast.error(
        err.message || "Failed to update sub-category"
      );
    }
  }

  async function archiveSubcategory(category, subcategory) {
    if (!canManageSetup) return;
    const confirmed = window.confirm(
      `Archive "${subcategory.name}"?`
    );

    if (!confirmed) return;

    try {
      await api.delete(
        `/expenses/categories/${category.id}/subcategories/${subcategory.id}`
      );

      toast.success("Sub-category archived");

      setMenuOpen(null);

      await loadCategories();
    } catch (err) {
      toast.error(
        err.message || "Failed to archive sub-category"
      );
    }
  }

  function openEditCategory(category) {
    if (!canManageSetup) return;
    setEditingCategory(category);
    setCategoryName(category.name);
    setMenuOpen(null);
  }

  function openEditSubcategory(category, subcategory) {
    if (!canManageSetup) return;
    setEditingSubcategory({
      ...subcategory,
      categoryId: category.id,
    });

    setSubcategoryName(subcategory.name);
    setMenuOpen(null);
  }

  const filteredCategories = categories.filter((category) => {
    const query = search.trim().toLowerCase();

    if (!query) return true;

    if (category.name.toLowerCase().includes(query)) {
      return true;
    }

    return category.subcategories?.some((sub) =>
      sub.name.toLowerCase().includes(query)
    );
  });

  if (loading) {
    return (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2" aria-label="Loading expense categories">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="rounded-2xl border border-slate-800 bg-theme-card/40 p-5 animate-pulse space-y-4">
            <div className="h-5 w-2/5 rounded bg-theme-raised" />
            <div className="h-3 w-1/4 rounded bg-theme-raised" />
            <div className="h-10 rounded-xl bg-theme-card" />
            <div className="h-10 rounded-xl bg-theme-card" />
          </div>
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-2xl border border-red-500/20 bg-theme-card px-6 py-12 text-center">
        <h3 className="text-lg font-semibold text-theme-primary">Unable to load categories</h3>
        <p className="mt-2 text-sm text-theme-secondary">{error}</p>
        <button onClick={loadCategories} className="mt-5 h-10 px-5 rounded-xl bg-green-700 hover:bg-green-800 text-theme-primary text-sm font-semibold">Retry</button>
      </div>
    );
  }

  return (
    <div className="space-y-5">

      {/* Header */}
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-theme-primary">
            Categories
          </h2>

          <p className="mt-1 text-sm text-theme-secondary">
            Manage expense categories and sub-categories.
          </p>
        </div>

        {canManageSetup && <button
          type="button"
          onClick={() => {
            setCategoryName("");
            setShowAddCategory(true);
          }}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-violet-600 px-4 py-2.5 text-sm font-medium text-theme-primary hover:bg-violet-500"
        >
          <Plus size={16} />
          Add Category
        </button>}
      </div>

      {/* Search */}
      <div className="relative">
        <Search
          size={17}
          className="absolute left-3 top-1/2 -translate-y-1/2 text-theme-muted"
        />

        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search categories or sub-categories..."
          className="w-full rounded-xl border border-slate-800 bg-theme-app/60 py-2.5 pl-10 pr-4 text-sm text-theme-primary outline-none placeholder:text-theme-subtle focus:border-violet-500"
        />
      </div>

      {/* Category grid */}
      {filteredCategories.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 py-16 text-center">
          <p className="text-sm text-theme-muted">
            No categories found.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {filteredCategories.map((category) => {
            const activeSubs =
              category.subcategories?.filter(
                (sub) => sub.active !== false
              ) || [];

            return (
              <div
                key={category.id}
                className="rounded-2xl border border-slate-800 bg-theme-card/40 p-5"
              >
                {/* Category header */}
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="truncate text-base font-semibold text-theme-primary">
                      {category.name}
                    </h3>

                    <p className="mt-1 text-xs text-theme-muted">
                      {activeSubs.length}{" "}
                      {activeSubs.length === 1
                        ? "sub-category"
                        : "sub-categories"}
                    </p>
                  </div>

                  <div className="relative">
                    {canManageSetup && <button
                      type="button"
                      onClick={() =>
                        setMenuOpen(
                          menuOpen === category.id
                            ? null
                            : category.id
                        )
                      }
                      className="rounded-lg p-2 text-theme-muted hover:bg-theme-raised cueops-hover-text-primary"
                    >
                      <MoreVertical size={17} />
                    </button>}

                    {canManageSetup && menuOpen === category.id && (
                      <div className="absolute right-0 z-20 mt-1 w-44 overflow-hidden rounded-xl border border-slate-800 bg-theme-app shadow-xl">
                        <button
                          type="button"
                          onClick={() =>
                            openEditCategory(category)
                          }
                          className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm text-theme-secondary hover:bg-theme-card cueops-hover-text-primary"
                        >
                          <Pencil size={15} />
                          Edit category
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setShowAddSubcategory(category);
                            setSubcategoryName("");
                            setMenuOpen(null);
                          }}
                          className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm text-theme-secondary hover:bg-theme-card cueops-hover-text-primary"
                        >
                          <Plus size={15} />
                          Add sub-category
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            archiveCategory(category)
                          }
                          className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm text-red-400 hover:bg-red-500/10"
                        >
                          <Archive size={15} />
                          Archive category
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Subcategories */}
                <div className="mt-4 space-y-2">
                  {activeSubs.length === 0 ? (
                    <p className="text-sm text-theme-subtle">
                      No sub-categories yet.
                    </p>
                  ) : (
                    activeSubs.map((subcategory) => (
                      <div
                        key={subcategory.id}
                        className="group flex items-center justify-between rounded-xl border border-slate-800/80 bg-theme-app/40 px-3 py-2"
                      >
                        <span className="text-sm text-theme-secondary">
                          {subcategory.name}
                        </span>

                        {canManageSetup && <div className="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                          <button
                            type="button"
                            onClick={() =>
                              openEditSubcategory(
                                category,
                                subcategory
                              )
                            }
                            className="rounded-lg p-1.5 text-theme-muted hover:bg-theme-raised cueops-hover-text-primary"
                            title="Edit"
                          >
                            <Pencil size={14} />
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              archiveSubcategory(
                                category,
                                subcategory
                              )
                            }
                            className="rounded-lg p-1.5 text-theme-muted hover:bg-red-500/10 hover:text-red-400"
                            title="Archive"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>}
                      </div>
                    ))
                  )}
                </div>

                {/* Add subcategory */}
                {canManageSetup && <button
                  type="button"
                  onClick={() => {
                    setShowAddSubcategory(category);
                    setSubcategoryName("");
                  }}
                  className="mt-4 flex items-center gap-2 text-sm font-medium text-violet-400 hover:text-violet-300"
                >
                  <Plus size={15} />
                  Add sub-category
                </button>}
              </div>
            );
          })}
        </div>
      )}

      {/* Add Category Modal */}
      {showAddCategory && canManageSetup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-theme-app p-5 shadow-2xl">
            <h3 className="text-lg font-semibold text-theme-primary">
              Add Category
            </h3>

            <p className="mt-1 text-sm text-theme-muted">
              Create a new expense category.
            </p>

            <input
              autoFocus
              value={categoryName}
              onChange={(e) =>
                setCategoryName(e.target.value)
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  addCategory();
                }
              }}
              placeholder="Category name"
              className="mt-5 w-full rounded-xl border border-slate-800 bg-theme-card px-3 py-2.5 text-sm text-theme-primary outline-none placeholder:text-theme-subtle focus:border-violet-500"
            />

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() =>
                  setShowAddCategory(false)
                }
                className="rounded-xl px-4 py-2.5 text-sm text-theme-secondary hover:bg-theme-card cueops-hover-text-primary"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={addCategory}
                className="rounded-xl bg-violet-600 px-4 py-2.5 text-sm font-medium text-theme-primary hover:bg-violet-500"
              >
                Add Category
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Category Modal */}
      {editingCategory && canManageSetup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-theme-app p-5 shadow-2xl">
            <h3 className="text-lg font-semibold text-theme-primary">
              Edit Category
            </h3>

            <p className="mt-1 text-sm text-theme-muted">
              Renaming this category also updates existing
              expenses.
            </p>

            <input
              autoFocus
              value={categoryName}
              onChange={(e) =>
                setCategoryName(e.target.value)
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  updateCategory();
                }
              }}
              className="mt-5 w-full rounded-xl border border-slate-800 bg-theme-card px-3 py-2.5 text-sm text-theme-primary outline-none focus:border-violet-500"
            />

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditingCategory(null);
                  setCategoryName("");
                }}
                className="rounded-xl px-4 py-2.5 text-sm text-theme-secondary hover:bg-theme-card cueops-hover-text-primary"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={updateCategory}
                className="rounded-xl bg-violet-600 px-4 py-2.5 text-sm font-medium text-theme-primary hover:bg-violet-500"
              >
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Subcategory Modal */}
      {showAddSubcategory && canManageSetup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-theme-app p-5 shadow-2xl">
            <h3 className="text-lg font-semibold text-theme-primary">
              Add Sub-category
            </h3>

            <p className="mt-1 text-sm text-theme-muted">
              Add to{" "}
              <span className="text-theme-secondary">
                {showAddSubcategory.name}
              </span>
              .
            </p>

            <input
              autoFocus
              value={subcategoryName}
              onChange={(e) =>
                setSubcategoryName(e.target.value)
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  addSubcategory();
                }
              }}
              placeholder="Sub-category name"
              className="mt-5 w-full rounded-xl border border-slate-800 bg-theme-card px-3 py-2.5 text-sm text-theme-primary outline-none placeholder:text-theme-subtle focus:border-violet-500"
            />

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() =>
                  setShowAddSubcategory(null)
                }
                className="rounded-xl px-4 py-2.5 text-sm text-theme-secondary hover:bg-theme-card cueops-hover-text-primary"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={addSubcategory}
                className="rounded-xl bg-violet-600 px-4 py-2.5 text-sm font-medium text-theme-primary hover:bg-violet-500"
              >
                Add Sub-category
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Subcategory Modal */}
      {editingSubcategory && canManageSetup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-theme-app p-5 shadow-2xl">
            <h3 className="text-lg font-semibold text-theme-primary">
              Edit Sub-category
            </h3>

            <p className="mt-1 text-sm text-theme-muted">
              Renaming this also updates existing expenses.
            </p>

            <input
              autoFocus
              value={subcategoryName}
              onChange={(e) =>
                setSubcategoryName(e.target.value)
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  updateSubcategory();
                }
              }}
              className="mt-5 w-full rounded-xl border border-slate-800 bg-theme-card px-3 py-2.5 text-sm text-theme-primary outline-none focus:border-violet-500"
            />

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditingSubcategory(null);
                  setSubcategoryName("");
                }}
                className="rounded-xl px-4 py-2.5 text-sm text-theme-secondary hover:bg-theme-card cueops-hover-text-primary"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={updateSubcategory}
                className="rounded-xl bg-violet-600 px-4 py-2.5 text-sm font-medium text-theme-primary hover:bg-violet-500"
              >
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Field({ label, children, cls = "" }) {
  return <div className={cls}><div className="text-xs uppercase tracking-wider text-theme-secondary font-semibold mb-1.5">{label}</div>{children}</div>;
}
function StatBox({ label, value }) {
  return <div className="bg-theme-card border border-theme rounded-2xl p-4"><div className="text-xs uppercase tracking-wider text-theme-muted font-bold">{label}</div><div className="text-xl font-bold font-mono mt-1">{value}</div></div>;
}

function EditExpenseModal({ expense, categories, onClose, onSaved }) {
  const [f, setF] = useState({
    date: (expense.date || "").slice(0, 10),
    category: expense.category, subcategory: expense.subcategory || "",
    amount: expense.amount, payment_method: expense.payment_method || "cash",
    vendor_name: expense.vendor_name || "", notes: expense.notes || "", bill_url: expense.bill_url || "",
  });
  const subcats = f.category ? (categories[f.category] || []) : [];
  const save = async (e) => {
    e.preventDefault();
    try { await api.put(`/expenses/${expense.id}`, { ...f, amount: parseFloat(f.amount) }); toast.success("Updated"); onSaved(); }
    catch (err) { toast.error(formatApiErrorDetail(err.response?.data?.detail)); }
  };
  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="w-full max-w-lg bg-theme-card border border-theme rounded-2xl">
        <div className="flex items-center justify-between p-5 border-b border-theme"><h3 className="text-lg font-bold flex items-center gap-2"><Wallet className="w-4 h-4 text-green-400" /> Edit Expense</h3><button onClick={onClose} className="w-8 h-8 rounded-lg cueops-hover-surface flex items-center justify-center"><X className="w-4 h-4" /></button></div>
        <form onSubmit={save} className="p-5 grid grid-cols-2 gap-3" data-testid="edit-expense-form">
          <Field label="Date"><input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} className="form-input" /></Field>
          <Field label="Amount"><input type="number" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} className="form-input" /></Field>
          <Field label="Category"><select value={f.category} onChange={(e) =>
  setF({
    ...f,
    category: e.target.value,
    subcategory: "",
  })
} className="form-input">{Object.keys(categories).map((c) => <option key={c}>{c}</option>)}</select></Field>
          <Field label="Sub-category"><select value={f.subcategory} onChange={(e) => setF({ ...f, subcategory: e.target.value })} className="form-input"><option value="">—</option>{subcats.map((s) => <option key={s}>{s}</option>)}</select></Field>
          <Field label="Payment"><select value={f.payment_method} onChange={(e) => setF({ ...f, payment_method: e.target.value })} className="form-input">{["cash", "upi", "card", "bank", "credit"].map((m) => <option key={m}>{m}</option>)}</select></Field>
          <Field label="Vendor"><input value={f.vendor_name} onChange={(e) => setF({ ...f, vendor_name: e.target.value })} className="form-input" /></Field>
          <Field label="Notes" cls="col-span-2"><input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} className="form-input" /></Field>
          <div className="col-span-2"><button type="submit" data-testid="update-exp" className="w-full h-12 rounded-xl bg-green-700 hover:bg-green-800 text-theme-primary font-semibold">Update</button></div>
          <style>{`.form-input{width:100%;height:44px;padding:0 12px;border-radius:10px;background:#0f0f0f;border:1px solid #262626;color:#fff;outline:none}.form-input:focus{border-color:#15803d}`}</style>
        </form>
      </div>
    </div>
  );
}
