import { useEffect, useState } from "react";
import api, { inr, formatApiErrorDetail } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { Plus, Search, Pencil, Trash2, X, UtensilsCrossed, ListChecks } from "lucide-react";
import {Select, SelectContent, SelectItem, SelectTrigger, SelectValue,} from "@/components/ui/select";
import { toast } from "sonner";

export default function Snacks() {
  const { can } = useAuth();
  const canCreate = can("snacks_create");
  const canEdit = can("snacks_edit");
  const canDelete = can("snacks_delete");
  const canManageCategories = can("snacks_manage_categories");
  const [snacks, setSnacks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("all");
  const [stockFilter, setStockFilter] = useState("all");
  const [modal, setModal] = useState(null);
  const [categoryModal, setCategoryModal] = useState(false);
  const [categoryName, setCategoryName] = useState("");
  const [categoryEditId, setCategoryEditId] = useState(null);
  const [categories, setCategories] = useState([]);
  const [bulkModal, setBulkModal] = useState(false);
  const [bulkJson, setBulkJson] = useState('{\n  "Beverages": {\n    "Coca Cola": 40,\n    "Water Bottle": 20\n  },\n  "Fast Food": {\n    "Veg Burger": 80,\n    "French Fries": 90\n  }\n}');
  const [bulkPreview, setBulkPreview] = useState(null);
  const [bulkImporting, setBulkImporting] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [selectedSnackIds, setSelectedSnackIds] = useState([]);
  
  const loadCategories = async () => {
    try {
      const { data } = await api.get("/categories");
      setCategories(data);
    } catch (e) {
      toast.error(formatApiErrorDetail(e.response?.data?.detail) || "Unable to load categories");
    }
  };

  const load = async () => {
    try {
      setLoading(true);
      setError("");
      const { data } = await api.get("/snacks");
      setSnacks(data);
    } catch (e) {
      setError(formatApiErrorDetail(e.response?.data?.detail) || "Unable to load snacks. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    loadCategories();
  }, []);

  const filtered = snacks.filter((s) => {
  const matchesSearch =
    !q || s.name.toLowerCase().includes(q.toLowerCase());

  const matchesCategory =
    cat === "all" || s.category === cat;

  const matchesStock =
    stockFilter === "all" ||
    (stockFilter === "in" && s.stock_quantity > 5) ||
    (stockFilter === "low" &&
      s.stock_quantity >= 1 &&
      s.stock_quantity <= 5) ||
    (stockFilter === "out" && s.stock_quantity === 0);

  return matchesSearch && matchesCategory && matchesStock;
});

  const save = async (form) => {
    if (modal?.edit ? !canEdit : !canCreate) return;
    try {
      const body = { ...form, price: Number(form.price), stock_quantity: Number(form.stock_quantity ?? 10) };
      if (modal.edit) await api.put(`/snacks/${modal.edit.id}`, body);
      else await api.post("/snacks", body);
      toast.success("Saved");
      setModal(null); load();
    } catch (e) { toast.error(formatApiErrorDetail(e.response?.data?.detail)); }
  };

  const remove = async (id) => {
    if (!canDelete) return;
    if (!window.confirm("Delete this snack?")) return;
    try {
      await api.delete(`/snacks/${id}`);
      toast.success("Deleted");
      load();
    } catch (e) {
      toast.error(formatApiErrorDetail(e.response?.data?.detail) || "Unable to delete snack");
    }
  };

const saveCategory = async () => {
  if (!canManageCategories) return;
  const name = categoryName.trim();
  if (!name) {
    toast.error("Enter a category name");
    return;
  }

  try {
    if (categoryEditId) {
      await api.put(`/categories/${categoryEditId}`, { name });
      toast.success("Category updated");
    } else {
      await api.post("/categories", { name });
      toast.success("Category added");
    }

    await loadCategories();
    await load();
    setCategoryName("");
    setCategoryEditId(null);
  } catch (e) {
    toast.error(formatApiErrorDetail(e.response?.data?.detail) || "Unable to save category");
  }
};

const editCategory = (category) => {
  if (!canManageCategories) return;
  setCategoryEditId(category.id);
  setCategoryName(category.name);
};

const removeCategory = async (category) => {
  if (!canManageCategories) return;
  if (!window.confirm(`Delete category "${category.name}"? Categories assigned to menu items cannot be deleted.`)) return;

  try {
    await api.delete(`/categories/${category.id}`);
    toast.success("Category deleted");
    await loadCategories();
  } catch (e) {
    toast.error(formatApiErrorDetail(e.response?.data?.detail) || "Unable to delete category");
  }
};

  const validateBulkMenu = () => {
    try {
      const parsed = JSON.parse(bulkJson);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("The JSON root must be an object with categories as keys.");
      const items = [];
      const errors = [];
      const categoryNames = Object.keys(parsed);
      if (!categoryNames.length) throw new Error("Add at least one category.");
      const normalizedCategoryNames = categoryNames.map((name) => name.trim().toLowerCase());
      if (new Set(normalizedCategoryNames).size !== normalizedCategoryNames.length) throw new Error("Category names must be unique, ignoring uppercase/lowercase differences.");
      categoryNames.forEach((rawCategory) => {
        const category = rawCategory.trim();
        const entries = parsed[rawCategory];
        if (!category) { errors.push("Category names cannot be empty."); return; }
        if (!entries || typeof entries !== "object" || Array.isArray(entries)) { errors.push(`\"${category}\" must contain snack names and their details.`); return; }
        Object.entries(entries).forEach(([rawName, details]) => {
          const name = rawName.trim();
          if (!name) { errors.push(`\"${category}\" contains an empty snack name.`); return; }
          if (typeof details !== "number" || !Number.isFinite(details) || details < 0) { errors.push(`\"${category} → ${name}\" must have a valid non-negative numeric price.`); return; }
          items.push({ category, name, price: details });
        });
      });
      if (errors.length) { setBulkPreview(null); toast.error(errors.slice(0, 3).join(" ")); return; }
      if (!items.length) { setBulkPreview(null); toast.error("No valid snacks found in the JSON."); return; }
      const seen = new Set();
      const duplicateInput = items.find((item) => {
        const key = `${item.category.toLowerCase()}::${item.name.toLowerCase()}`;
        if (seen.has(key)) return true;
        seen.add(key);
        return false;
      });
      if (duplicateInput) { setBulkPreview(null); toast.error(`Duplicate snack in JSON: ${duplicateInput.category} → ${duplicateInput.name}`); return; }
      const existingCategories = new Set(categories.map((c) => c.name.trim().toLowerCase()));
      const existingSnacks = new Set(snacks.map((item) => `${(item.category || "").trim().toLowerCase()}::${(item.name || "").trim().toLowerCase()}`));
      const newCategories = [...new Set(items.map((item) => item.category))].filter((name) => !existingCategories.has(name.toLowerCase()));
      const newItems = items.filter((item) => !existingSnacks.has(`${item.category.toLowerCase()}::${item.name.toLowerCase()}`));
      setBulkPreview({ items, newCategories, newItems, skippedItems: items.length - newItems.length });
    } catch (e) {
      setBulkPreview(null);
      toast.error(e instanceof SyntaxError ? "Invalid JSON. Check commas, quotes, and brackets." : e.message);
    }
  };

  const importBulkMenu = async () => {
    if (!canCreate || !canManageCategories || !bulkPreview || bulkImporting) return;
    setBulkImporting(true);
    let categoriesAdded = 0;
    let snacksAdded = 0;
    const skipped = bulkPreview.skippedItems;
    const failed = [];
    const availableCategories = new Map(categories.map((c) => [c.name.trim().toLowerCase(), c.name]));
    try {
      for (const categoryName of bulkPreview.newCategories) {
        try {
          await api.post("/categories", { name: categoryName });
          availableCategories.set(categoryName.toLowerCase(), categoryName);
          categoriesAdded += 1;
        } catch (e) {
          failed.push(`Category \"${categoryName}\": ${formatApiErrorDetail(e.response?.data?.detail) || "creation failed"}`);
        }
      }
      for (const item of bulkPreview.newItems) {
        const category = availableCategories.get(item.category.toLowerCase());
        if (!category) { failed.push(`${item.name}: category \"${item.category}\" could not be created.`); continue; }
        try {
          await api.post("/snacks", { name: item.name, category, price: item.price, stock_quantity: 10, image_url: "" });
          snacksAdded += 1;
        } catch (e) {
          failed.push(`${item.name}: ${formatApiErrorDetail(e.response?.data?.detail) || "creation failed"}`);
        }
      }
      await Promise.all([load(), loadCategories()]);
      if (failed.length) toast.warning(`Added ${snacksAdded} snacks and ${categoriesAdded} categories. ${skipped} existing snacks skipped; ${failed.length} failures.`);
      else toast.success(`Added ${snacksAdded} snacks and ${categoriesAdded} categories. ${skipped} existing snacks skipped.`);
      setBulkModal(false);
      setBulkPreview(null);
    } finally {
      setBulkImporting(false);
    }
  };

  const toggleSnackSelection = (id) => {
    setSelectedSnackIds((current) => current.includes(id) ? current.filter((itemId) => itemId !== id) : [...current, id]);
  };

  const deleteSelectedSnacks = async () => {
    if (!canDelete || !selectedSnackIds.length || bulkDeleting) return;
    const count = selectedSnackIds.length;
    const confirmed = window.confirm(`Delete ${count === snacks.length ? "ALL " : ""}${count} selected menu item(s)? This cannot be undone.`);
    if (!confirmed) return;
    setBulkDeleting(true);
    let deleted = 0;
    const failed = [];
    try {
      for (const id of selectedSnackIds) {
        try {
          await api.delete(`/snacks/${id}`);
          deleted += 1;
        } catch (e) {
          failed.push(formatApiErrorDetail(e.response?.data?.detail) || `Failed to delete item ${id}`);
        }
      }
      setSelectedSnackIds([]);
      await load();
      if (failed.length) toast.warning(`Deleted ${deleted} items; ${failed.length} failed.`);
      else toast.success(`Deleted ${deleted} menu items.`);
    } finally {
      setBulkDeleting(false);
    }
  };

  return (
    <div className="cueops-page space-y-6" data-testid="snacks-page">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-xs uppercase tracking-[0.25em] text-green-500 font-bold mb-2">Menu</div>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">Snacks & Drinks</h1>
          <p className="text-theme-secondary mt-2 text-sm">{snacks.length} items on the menu</p>
        </div>
        {(canCreate || canManageCategories) && (
  <div className="flex items-center gap-2">
    {canCreate && <button
      data-testid="add-snack-btn"
      onClick={() =>
        setModal({
          edit: null,
          form: {
            name: "",
            category: "Snack",
            price: 0,
            stock_quantity: 10,
            image_url: "",
            fulfillment_type: "instant",
            preparation_station: "Kitchen",
          },
        })
      }
      className="h-12 px-5 rounded-xl bg-green-700 hover:bg-green-800 text-white font-semibold flex items-center gap-2"
    >
      <Plus className="w-4 h-4" />
      Add Snack
    </button>}

    {canManageCategories && <button
      data-testid="add-category-btn"
      onClick={() => {
        setCategoryEditId(null);
        setCategoryName("");
        setCategoryModal(true);
      }}
      className="h-12 px-5 rounded-xl bg-blue-700 hover:bg-blue-800 text-white font-semibold flex items-center gap-2"
    >
      <Plus className="w-4 h-4" />
      Category
    </button>}

    {(canCreate || canDelete) && <button
      data-testid="bulk-edit-snacks-btn"
      onClick={() => { setBulkPreview(null); setSelectedSnackIds([]); setBulkModal(true); }}
      className="h-12 px-5 rounded-xl bg-purple-700 hover:bg-purple-800 text-white font-semibold flex items-center gap-2"
    >
      <ListChecks className="w-4 h-4" />
      Bulk Edit
    </button>}
  </div>
)}
      </div>
        <div className="flex items-center gap-3 flex-wrap">
         <div className="relative flex-1 min-w-[240px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-theme-muted" />
          <input data-testid="snacks-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search snacks…" className="w-full h-11 pl-10 pr-4 rounded-lg bg-theme-input border border-theme text-white placeholder-gray-600 focus:outline-none focus:border-green-700" />
        </div>
        <Select
          value={cat}
          onValueChange={setCat}
        >
          <SelectTrigger
            data-testid="snacks-filter-category"
            className="w-[180px] h-11 bg-theme-input border border-theme text-white"
          >
            <SelectValue placeholder="All Categories" />
          </SelectTrigger>

          <SelectContent>
            <SelectItem value="all">All Categories</SelectItem>

            {categories.map((c) => (
              <SelectItem key={c.id} value={c.name}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
<Select
  value={stockFilter}
  onValueChange={setStockFilter}
>
  <SelectTrigger className="w-[180px] h-11 bg-theme-input border border-theme text-white">
    <SelectValue placeholder="All Stock" />
  </SelectTrigger>

  <SelectContent>
    <SelectItem value="all">All Stock</SelectItem>
    <SelectItem value="in">In Stock</SelectItem>
    <SelectItem value="low">Low Stock</SelectItem>
    <SelectItem value="out">Out of Stock</SelectItem>
  </SelectContent>
</Select>
      </div>

      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4" aria-label="Loading snacks">
          {Array.from({ length: 10 }).map((_, index) => (
            <div key={index} className="rounded-2xl bg-theme-card border border-theme overflow-hidden animate-pulse">
              <div className="aspect-square bg-theme-raised" />
              <div className="p-4 space-y-3">
                <div className="h-4 w-3/4 rounded bg-theme-raised" />
                <div className="h-5 w-1/2 rounded-full bg-theme-raised" />
                <div className="h-6 w-2/5 rounded bg-theme-raised" />
              </div>
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-red-500/20 bg-theme-card px-6 py-14 text-center">
          <h3 className="text-lg font-semibold text-white">Unable to load snacks</h3>
          <p className="mt-2 text-sm text-theme-secondary">{error}</p>
          <button onClick={load} className="mt-5 h-10 px-5 rounded-xl bg-green-700 hover:bg-green-800 text-white text-sm font-semibold">
            Retry
          </button>
        </div>
      ) : (
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
        {filtered.length > 0 ? (filtered.map((s) => (
          <div key={s.id} data-testid={`snack-card-${s.name}`} className="rounded-2xl bg-theme-card border border-theme overflow-hidden hover:border-green-700/40 transition-colors">
            <div className="aspect-square bg-theme-input flex items-center justify-center relative overflow-hidden">
              {s.image_url ? <img src={s.image_url} alt={s.name} className="w-full h-full object-cover" /> :
                <UtensilsCrossed className="w-10 h-10 text-theme-subtle" />}
              <span className="absolute top-2 left-2 text-[10px] px-2 py-0.5 rounded-full bg-black/60 backdrop-blur text-theme-secondary uppercase font-bold tracking-wider">{s.category}</span>
            </div>
            <div className="p-4">
              <div className="font-bold text-sm truncate">{s.name}</div>
              <div
                  className={`inline-flex items-center px-2 py-1 mt-1 rounded-full text-[11px] font-semibold border ${
                    s.stock_quantity <= 0
                      ? "bg-red-500/10 text-red-400 border-red-500/30"
                      : s.stock_quantity <= 5
                      ? "bg-yellow-500/10 text-yellow-400 border-yellow-500/30"
                      : "bg-green-500/10 text-green-400 border-green-500/30"
                  }`}
                >
                  {s.stock_quantity <= 0
                    ? "Out of Stock"
                    : s.stock_quantity <= 5
                    ? `Low Stock (${s.stock_quantity})`
                    : `In Stock (${s.stock_quantity})`}
                </div>
              <div className="mt-2 flex items-center justify-between">
                <span className="text-xl font-bold font-mono text-green-400">{inr(s.price)}</span>
                {(canEdit || canDelete) && (
                  <div className="flex gap-1">
                    {canEdit && <button data-testid={`edit-snack-${s.name}`} onClick={() => setModal({ edit: s, form: s })} className="w-8 h-8 rounded-lg bg-theme-raised border border-theme hover:text-white text-theme-secondary flex items-center justify-center"><Pencil className="w-3.5 h-3.5" /></button>}
                    {canDelete && <button data-testid={`delete-snack-${s.name}`} onClick={() => remove(s.id)} className="w-8 h-8 rounded-lg bg-theme-raised border border-theme hover:text-red-400 text-theme-secondary flex items-center justify-center"><Trash2 className="w-3.5 h-3.5" /></button>}
                  </div>
                )}
              </div>
            </div>
          </div>
                ))
      ) : (
        <div className="col-span-full flex items-center justify-center py-20">
          <div className="text-center">
            <h3 className="text-xl font-semibold text-white">
              No results found
            </h3>
            <p className="mt-2 text-theme-secondary">
              Try changing your search or filters.
            </p>
          </div>
        </div>
      )}
      </div>
      )}
      {bulkModal && (canCreate || canDelete) && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => !bulkImporting && !bulkDeleting && setBulkModal(false)}>
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-4xl max-h-[92vh] overflow-y-auto bg-theme-card border border-theme rounded-2xl">
            <div className="flex items-center justify-between p-5 border-b border-theme">
              <div>
                <h3 className="text-lg font-bold">Bulk Edit Menu</h3>
                <p className="text-xs text-theme-secondary mt-1">Add menu items using JSON or select multiple existing items to delete.</p>
              </div>
              <button type="button" disabled={bulkImporting || bulkDeleting} onClick={() => setBulkModal(false)} className="w-8 h-8 rounded-lg hover:bg-theme-raised flex items-center justify-center disabled:opacity-50"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-5 space-y-5">
              {canCreate && canManageCategories && <section className="space-y-3">
                <div>
                  <h4 className="font-semibold">Add snacks by JSON</h4>
                  <p className="text-xs text-theme-secondary mt-1">Enter each snack name with its price. Every newly added snack starts with quantity 10.</p>
                </div>
                <div className="rounded-xl border border-theme bg-theme-input/60 p-3">
                  <p className="text-xs font-semibold mb-2">JSON format</p>
                  <pre className="text-xs text-green-400 overflow-x-auto whitespace-pre">{`{
  "Beverages": {
    "Coca Cola": 40,
    "Water Bottle": 20
  },
  "Fast Food": {
    "Veg Burger": 80
  }
}`}</pre>
                </div>
                <textarea id="bulk-menu-json" data-testid="bulk-menu-json" value={bulkJson} onChange={(e) => { setBulkJson(e.target.value); setBulkPreview(null); }} spellCheck={false} rows={9} placeholder='{"Beverages":{"Coca Cola":40}}' className="w-full min-h-[180px] px-3 py-3 rounded-xl bg-theme-input border border-theme text-white font-mono text-sm focus:outline-none focus:border-purple-500 resize-y" />
                {bulkPreview && <div className="rounded-xl border border-theme p-4 space-y-3">
                  <h4 className="font-semibold text-sm">Import preview</h4>
                  <div className="grid grid-cols-3 gap-2">
                    <div className="rounded-lg bg-theme-input p-3"><div className="text-xl font-bold">{bulkPreview.newCategories.length}</div><div className="text-xs text-theme-secondary">New categories</div></div>
                    <div className="rounded-lg bg-theme-input p-3"><div className="text-xl font-bold">{bulkPreview.newItems.length}</div><div className="text-xs text-theme-secondary">New snacks</div></div>
                    <div className="rounded-lg bg-theme-input p-3"><div className="text-xl font-bold">{bulkPreview.skippedItems}</div><div className="text-xs text-theme-secondary">Already exist</div></div>
                  </div>
                  <div className="max-h-40 overflow-y-auto space-y-2">
                    {bulkPreview.newItems.map((item) => <div key={`${item.category}-${item.name}`} className="flex justify-between gap-3 text-sm"><span className="truncate">{item.category} / {item.name}</span><span className="shrink-0 text-theme-secondary">{inr(item.price)} · Qty 10</span></div>)}
                  </div>
                </div>}
                <div className="flex flex-wrap justify-end gap-2">
                  <button type="button" onClick={validateBulkMenu} disabled={bulkImporting || !bulkJson.trim()} className="h-10 px-4 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold disabled:opacity-50">Validate & Preview</button>
                  {bulkPreview && <button type="button" onClick={importBulkMenu} disabled={bulkImporting || (!bulkPreview.newItems.length && !bulkPreview.newCategories.length)} className="h-10 px-4 rounded-xl bg-purple-700 hover:bg-purple-800 text-white text-sm font-semibold disabled:opacity-50">{bulkImporting ? "Adding…" : "Add Menu Items"}</button>}
                </div>
              </section>}

              {canDelete && <section className="space-y-3 border-t border-theme pt-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h4 className="font-semibold">Delete existing menu items</h4>
                    <p className="text-xs text-theme-secondary mt-1">Select individual snacks or select the entire menu.</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => setSelectedSnackIds(snacks.map((snack) => snack.id))} disabled={!snacks.length || bulkDeleting} className="h-9 px-3 rounded-lg border border-theme text-sm hover:bg-theme-raised disabled:opacity-50">Select all ({snacks.length})</button>
                    <button type="button" onClick={() => setSelectedSnackIds([])} disabled={!selectedSnackIds.length || bulkDeleting} className="h-9 px-3 rounded-lg border border-theme text-sm hover:bg-theme-raised disabled:opacity-50">Clear</button>
                    <button type="button" onClick={deleteSelectedSnacks} disabled={!selectedSnackIds.length || bulkDeleting} className="h-9 px-3 rounded-lg bg-red-700 hover:bg-red-800 text-white text-sm font-semibold disabled:opacity-50">{bulkDeleting ? "Deleting…" : `Delete selected (${selectedSnackIds.length})`}</button>
                  </div>
                </div>
                <div className="max-h-64 overflow-y-auto rounded-xl border border-theme divide-y divide-theme">
                  {snacks.length ? snacks.map((snack) => {
                    const checked = selectedSnackIds.includes(snack.id);
                    return <label key={snack.id} className="flex items-center gap-3 px-3 py-2.5 hover:bg-theme-raised cursor-pointer">
                      <input type="checkbox" checked={checked} onChange={() => toggleSnackSelection(snack.id)} disabled={bulkDeleting} className="h-4 w-4 accent-red-600" />
                      <span className="min-w-0 flex-1"><span className="block text-sm font-medium truncate">{snack.name}</span><span className="block text-xs text-theme-muted">{snack.category}</span></span>
                      <span className="text-sm font-semibold">{inr(snack.price)}</span>
                    </label>;
                  }) : <p className="p-5 text-center text-sm text-theme-muted">No menu items to manage.</p>}
                </div>
                <p className="text-[11px] text-red-400">Deleting all selected items is permanent. Categories are not deleted.</p>
              </section>}
            </div>
          </div>
        </div>
      )}

      {categoryModal && canManageCategories && (
  <div
    className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
    onClick={() => {
      setCategoryModal(false);
      setCategoryEditId(null);
      setCategoryName("");
    }}
  >
    <div
      onClick={(e) => e.stopPropagation()}
      className="w-full max-w-sm bg-theme-card border border-theme rounded-2xl p-5"
    >
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-lg font-bold">Manage Categories</h3>
        <button
          type="button"
          onClick={() => {
            setCategoryEditId(null);
            setCategoryName("");
          }}
          className="text-xs text-blue-400 hover:text-blue-300"
        >
          + New
        </button>
      </div>

      <div className="flex gap-2">
        <input
          value={categoryName}
          onChange={(e) => setCategoryName(e.target.value)}
          placeholder="Category Name"
          className="min-w-0 flex-1 h-11 px-3 rounded-lg bg-theme-input border border-theme text-white focus:outline-none focus:border-blue-700"
        />
        <button
          onClick={saveCategory}
          disabled={!categoryName.trim()}
          className="h-11 px-4 rounded-xl bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white font-semibold"
        >
          {categoryEditId ? "Update" : "Add"}
        </button>
      </div>

      <div className="mt-5 space-y-2 max-h-64 overflow-y-auto">
        {categories.length ? categories.map((category) => (
          <div key={category.id} className="flex items-center justify-between gap-3 rounded-lg border border-theme bg-theme-input px-3 py-2">
            <span className="min-w-0 truncate text-sm text-theme-secondary">{category.name}</span>
            <div className="flex shrink-0 gap-1">
              {canManageCategories && <>
              <button
                type="button"
                aria-label={`Edit ${category.name}`}
                onClick={() => editCategory(category)}
                className="w-8 h-8 rounded-md flex items-center justify-center text-theme-secondary hover:text-white hover:bg-theme-hover-static"
              >
                <Pencil className="w-4 h-4" />
              </button>
              <button
                type="button"
                aria-label={`Delete ${category.name}`}
                onClick={() => removeCategory(category)}
                className="w-8 h-8 rounded-md flex items-center justify-center text-theme-secondary hover:text-red-400 hover:bg-theme-hover-static"
              >
                <Trash2 className="w-4 h-4" />
              </button>
              </>}
            </div>
          </div>
        )) : (
          <p className="py-4 text-center text-sm text-theme-muted">No categories yet.</p>
        )}
      </div>
    </div>
  </div>
)}

      {modal && (modal.edit ? canEdit : canCreate) && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-4" onClick={() => setModal(null)}>
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md bg-theme-card border border-theme rounded-2xl">
            <div className="flex items-center justify-between p-5 border-b border-theme">
              <h3 className="text-lg font-bold">{modal.edit ? "Edit Snack" : "Add Snack"}</h3>
              <button onClick={() => setModal(null)} className="w-8 h-8 rounded-lg hover:bg-theme-raised flex items-center justify-center"><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={(e) => { e.preventDefault(); save(modal.form); }} className="p-5 space-y-3" data-testid="snack-form">
              {[
                ["Name", "name", "text"],
                ["Price (₹)", "price", "number"],
                ["Stock", "stock_quantity", "number"],
                ["Image URL (optional)", "image_url", "url"],
              ].map(([label, k, type]) => (
                <div key={k}>
                  <div className="text-xs uppercase tracking-wider text-theme-secondary font-semibold mb-1.5">{label}</div>
                  <input type={type} min={type === "number" ? 0 : undefined} step={type === "number" ? 1 : undefined} value={modal.form[k] ?? ""} data-testid={`form-${k}`} onChange={(e) => setModal({ ...modal, form: { ...modal.form, [k]: e.target.value } })} className="w-full h-11 px-3 rounded-lg bg-theme-input border border-theme text-white focus:outline-none focus:border-green-700" />
                </div>
              ))}
              <div>
                <div className="text-xs uppercase tracking-wider text-theme-secondary font-semibold mb-1.5">Fulfilment</div>
                <select value={modal.form.fulfillment_type || "instant"} onChange={(e) => setModal({ ...modal, form: { ...modal.form, fulfillment_type: e.target.value } })} className="w-full h-11 px-3 rounded-lg bg-theme-input border border-theme text-white">
                  <option value="instant">Instant — serve directly</option>
                  <option value="preparation">Preparation required — send to kitchen</option>
                </select>
              </div>
              {modal.form.fulfillment_type === "preparation" && <div>
                <div className="text-xs uppercase tracking-wider text-theme-secondary font-semibold mb-1.5">Preparation station</div>
                <input value={modal.form.preparation_station || "Kitchen"} onChange={(e) => setModal({ ...modal, form: { ...modal.form, preparation_station: e.target.value } })} placeholder="Kitchen" className="w-full h-11 px-3 rounded-lg bg-theme-input border border-theme text-white" />
              </div>}
              <div>
                <div className="text-xs uppercase tracking-wider text-theme-secondary font-semibold mb-1.5">
                  Category
                </div>

                <select
                  value={modal.form.category}
                  onChange={(e) =>
                    setModal({
                      ...modal,
                      form: {
                        ...modal.form,
                        category: e.target.value,
                      },
                    })
                  }
                  className="w-full h-11 px-3 rounded-lg bg-theme-input border border-theme text-white focus:outline-none focus:border-green-700"
                >
                  <option value="">Select Category</option>

                  {categories.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <button type="submit" data-testid="snack-submit" className="w-full h-12 rounded-xl bg-green-700 hover:bg-green-800 text-white font-semibold">Save</button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
