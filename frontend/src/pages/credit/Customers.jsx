import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import {
  Plus,
  Search,
  Users,
  X,
  ChevronRight,
  Wallet,
  IndianRupee,
  Phone,
  MessageCircle,
  Download,
  Upload,
  FileSpreadsheet,
  AlertCircle,
  CheckCircle2,
} from "lucide-react";
import api, { inr } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { toast } from "sonner";

const EMPTY_FORM = {
  name: "",
  mobile: "",
  initial_type: "advance",
  initial_amount: "",
  initial_method: "cash",
};

const isValidIndianMobile = (mobile) => /^[6-9]\d{9}$/.test(mobile);

export default function Customers() {
  const { can } = useAuth();
  const canCreateCustomer = can("credit_create_customer");
  const [rows, setRows] = useState([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [mobileTouched, setMobileTouched] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [exportFields, setExportFields] = useState(["name", "mobile", "customer_code", "balance"]);
  const [exporting, setExporting] = useState(false);
  const [importFile, setImportFile] = useState(null);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState(null);
  const [importPreviewRows, setImportPreviewRows] = useState([]);
  const [selectedCustomerIds, setSelectedCustomerIds] = useState([]);
  const [whatsAppBatch, setWhatsAppBatch] = useState([]);
  const [whatsAppBatchIndex, setWhatsAppBatchIndex] = useState(0);

  const mobileValid = isValidIndianMobile(form.mobile);
  const openingAmount = Number(form.initial_amount || 0);
  const amountValid =
    form.initial_amount === "" ||
    (Number.isFinite(openingAmount) && openingAmount >= 0);

  const load = async (query = search) => {
    try {
      setLoading(true);
      setLoadError("");
      const response = await api.get("/credit/customers", {
        params: { search: query, limit: 250 },
      });
      setRows(response.data || []);
      const loadedIds = new Set((response.data || []).map((customer) => customer.id));
      setSelectedCustomerIds((current) => current.filter((id) => loadedIds.has(id)));
    } catch (error) {
      const message =
        error.response?.data?.detail || "Unable to load customers";
      setLoadError(message);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => load(search), 250);
    return () => clearTimeout(timer);
  }, [search]);

  const updateForm = (field, value) => {
    setForm((current) => ({ ...current, [field]: value }));
  };

  const getCustomerWhatsAppUrl = (customer) => {
    // Use the mobile number already saved in the customer's profile.
    const digits = String(customer.mobile || "").replace(/\D/g, "");
    const phone = digits.length === 10 ? `91${digits}` : digits;
    if (!/^[1-9]\d{9,14}$/.test(phone)) return null;

    const outstanding = Number(
      customer.outstanding ??
        (customer.balance_type === "outstanding" ? customer.balance : 0) ??
        0,
    );
    const advance = Number(
      customer.advance ??
        (customer.balance_type === "advance" ? customer.balance : 0) ??
        0,
    );
    const message = [
      `Namaste ${customer.name || "there"},`,
      "",
      "Here is a summary of your customer account:",
      `Customer ID: ${customer.customer_code || "—"}`,
      `Outstanding due: ${inr(outstanding)}`,
      `Available advance: ${inr(advance)}`,
      `Lifetime credit: ${inr(customer.lifetime_credit || 0)}`,
      `Lifetime payments: ${inr(customer.lifetime_payments || 0)}`,
      "",
      "Please contact us if you have any questions about this record.",
    ].join("\n");

    return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
  };

  const openCustomerWhatsApp = (customer) => {
    const url = getCustomerWhatsAppUrl(customer);
    if (!url) {
      toast.error("This customer does not have a valid mobile number");
      return;
    }
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const selectableRows = rows.filter((customer) => getCustomerWhatsAppUrl(customer));
  const allVisibleSelected =
    selectableRows.length > 0 &&
    selectableRows.every((customer) => selectedCustomerIds.includes(customer.id));

  const toggleCustomerSelection = (customerId) => {
    setSelectedCustomerIds((current) =>
      current.includes(customerId)
        ? current.filter((id) => id !== customerId)
        : [...current, customerId],
    );
  };

  const toggleSelectAllVisible = () => {
    const visibleIds = selectableRows.map((customer) => customer.id);
    setSelectedCustomerIds((current) =>
      allVisibleSelected
        ? current.filter((id) => !visibleIds.includes(id))
        : [...new Set([...current, ...visibleIds])],
    );
  };

  const startWhatsAppBatch = () => {
    const batch = rows.filter(
      (customer) =>
        selectedCustomerIds.includes(customer.id) &&
        getCustomerWhatsAppUrl(customer),
    );
    if (!batch.length) {
      toast.error("Select at least one customer with a valid mobile number");
      return;
    }
    setWhatsAppBatch(batch);
    setWhatsAppBatchIndex(1);
    openCustomerWhatsApp(batch[0]);
  };

  const openNextWhatsApp = () => {
    const customer = whatsAppBatch[whatsAppBatchIndex];
    if (!customer) return;
    openCustomerWhatsApp(customer);
    setWhatsAppBatchIndex((index) => index + 1);
  };

  const exportOptions = [
    ["name", "Customer Name"],
    ["mobile", "Mobile Number"],
    ["customer_code", "Customer ID"],
    ["balance", "Net Balance"],
    ["balance_type", "Balance Type"],
    ["outstanding", "Outstanding Due"],
    ["advance", "Available Advance"],
    ["created_at", "Created Date"],
    ["lifetime_credit", "Lifetime Credit"],
    ["lifetime_payments", "Lifetime Payments"],
  ];

  const saveExcelResponse = (response, fallbackName) => {
    const blob = new Blob([response.data], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = response.headers?.["content-disposition"]?.match(/filename="?([^";]+)"?/i)?.[1] || fallbackName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
  };

  const getDownloadErrorMessage = async (error, fallback) => {
    const data = error.response?.data;
    if (data instanceof Blob) {
      try {
        const parsed = JSON.parse(await data.text());
        return parsed.detail || fallback;
      } catch {
        return fallback;
      }
    }
    return data?.detail || error.message || fallback;
  };

  const downloadTemplate = async () => {
    try {
      const response = await api.get("/credit/customers/import-template", { responseType: "blob" });
      saveExcelResponse(response, "cueops-customer-import-template.xlsx");
      toast.success("Excel template downloaded");
    } catch (error) {
      toast.error(await getDownloadErrorMessage(error, "Could not download the Excel template"));
    }
  };

  const exportCustomers = async () => {
    if (!exportFields.length) return;
    try {
      setExporting(true);
      const response = await api.get("/credit/customers/export", {
        params: { fields: exportFields.join(","), search },
        responseType: "blob",
      });
      saveExcelResponse(response, "cueops-customers.xlsx");
      toast.success("Customer Excel exported successfully");
      setShowExport(false);
    } catch (error) {
      toast.error("Could not export customers. Please try again.");
    } finally {
      setExporting(false);
    }
  };

  const validateImportRows = (sourceRows) => {
    const seen = new Set();
    return sourceRows.map((row) => {
      const name = String(row.name || "").trim();
      const mobile = String(row.mobile || "").replace(/[\\s-]/g, "");
      const amount = row.amount === "" || row.amount === null ? NaN : Number(row.amount);
      let reason = "";
      if (!name) reason = "Customer name is required.";
      else if (name.length > 120) reason = "Name must be 120 characters or fewer.";
      else if (!isValidIndianMobile(mobile)) reason = "Enter a valid 10-digit Indian mobile number.";
      else if (!["advance", "outstanding"].includes(row.balance_type)) reason = "Choose Advance or Outstanding.";
      else if (!Number.isFinite(amount) || amount < 0) reason = "Enter a valid non-negative amount.";
      else if (seen.has(mobile)) reason = "Duplicate mobile number in this review.";
      else if (row.existing && mobile === row.original_mobile) reason = "This mobile number already belongs to an existing customer.";
      if (isValidIndianMobile(mobile)) seen.add(mobile);
      return { ...row, name, mobile, amount: row.amount === "" ? "" : amount, valid: !reason, reason };
    });
  };

  const updateImportRow = (rowNumber, field, value) => {
    setImportPreviewRows((current) => validateImportRows(current.map((row) => {
      if (row.row !== rowNumber) return row;
      const updated = { ...row, [field]: value };
      if (field === "mobile" && String(value).replace(/[\\s-]/g, "") !== row.original_mobile) {
        updated.existing = false;
      }
      return updated;
    })));
  };

  const previewCustomers = async (event) => {
    event.preventDefault();
    if (!importFile) return;
    try {
      setImporting(true);
      setImportResult(null);
      const response = await api.post("/credit/customers/import", importFile, {
        headers: { "Content-Type": "application/octet-stream" },
      });
      setImportPreviewRows(validateImportRows(response.data.rows || []));
      if (!response.data.rows?.length) toast.info("No customer rows found in this Excel file.");
    } catch (error) {
      toast.error(error.response?.data?.detail || "Could not read this Excel file");
    } finally {
      setImporting(false);
    }
  };

  const confirmImportCustomers = async () => {
    const reviewedRows = validateImportRows(importPreviewRows);
    setImportPreviewRows(reviewedRows);
    const readyRows = reviewedRows.filter((row) => row.valid);
    if (!readyRows.length) {
      toast.error("There are no valid customers ready to import.");
      return;
    }
    try {
      setImporting(true);
      const response = await api.post("/credit/customers/import/confirm", {
        rows: readyRows.map(({ row, name, mobile, balance_type, amount }) => ({
          row, name, mobile, balance_type, amount: Number(amount),
        })),
      });
      setImportResult(response.data);
      setImportPreviewRows([]);
      if (response.data.imported > 0) {
        toast.success(`${response.data.imported} customer${response.data.imported === 1 ? "" : "s"} imported`);
        await load("");
        setSearch("");
      } else {
        toast.info("No customers were imported. Review the skipped rows.");
      }
    } catch (error) {
      toast.error(error.response?.data?.detail || "Could not import reviewed customers");
    } finally {
      setImporting(false);
    }
  };

  const closeImport = () => {
    if (importing) return;
    setShowImport(false);
    setImportFile(null);
    setImportResult(null);
    setImportPreviewRows([]);
  };

  const closeCreate = () => {
    if (saving) return;
    setShowCreate(false);
    setForm(EMPTY_FORM);
    setMobileTouched(false);
  };

  const create = async (event) => {
    event.preventDefault();
    if (!canCreateCustomer) return;

    const name = form.name.trim();
    const mobile = form.mobile.trim();
    const amount = Number(form.initial_amount || 0);

    setMobileTouched(true);

    if (!name) {
      toast.error("Customer name is required");
      return;
    }

    if (!isValidIndianMobile(mobile)) {
      toast.error("Enter a valid 10-digit Indian mobile number");
      return;
    }

    if (!Number.isFinite(amount) || amount < 0) {
      toast.error("Enter a valid opening amount");
      return;
    }

    try {
      setSaving(true);

      await api.post("/credit/customers", {
        name,
        mobile,
        initial_balance_type: form.initial_type,
        initial_amount: amount,
        initial_method:
          amount > 0 && form.initial_type === "advance"
            ? form.initial_method
            : "cash",
      });

      toast.success(
        amount > 0
          ? `Account created with ${inr(amount)} ${form.initial_type === "advance" ? "advance" : "outstanding"}`
          : "Customer account created",
      );

      setForm(EMPTY_FORM);
      setMobileTouched(false);
      setShowCreate(false);
      setSearch("");
      await load("");
    } catch (error) {
      toast.error(error.response?.data?.detail || "Could not create customer");
    } finally {
      setSaving(false);
    }
  };

  const importReadyCount = importPreviewRows.filter((row) => row.valid).length;
  const importReviewCount = importPreviewRows.length - importReadyCount;
  const importAdvanceTotal = importPreviewRows.filter((row) => row.valid && row.balance_type === "advance").reduce((sum, row) => sum + Number(row.amount || 0), 0);
  const importOutstandingTotal = importPreviewRows.filter((row) => row.valid && row.balance_type === "outstanding").reduce((sum, row) => sum + Number(row.amount || 0), 0);

  return (
    <div className="cueops-page space-y-4" data-testid="credit-customers">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Customer Accounts</h2>
          <p className="mt-1 text-sm text-theme-subtle">
            Search and manage each customer's continuous account.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowExport(true)}
            className="inline-flex h-10 items-center gap-2 rounded-xl border border-theme-strong bg-theme-card px-3 text-sm font-semibold text-theme-secondary hover:bg-theme-hover"
          >
            <Download className="h-4 w-4" /> Export
          </button>
          {canCreateCustomer && (
            <>
              <button
                type="button"
                onClick={() => setShowImport(true)}
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-theme-strong bg-theme-card px-3 text-sm font-semibold text-theme-secondary hover:bg-theme-hover"
              >
                <Upload className="h-4 w-4" /> Import Excel
              </button>
              <button
                type="button"
                onClick={() => setShowCreate(true)}
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-green-700 px-4 text-sm font-semibold hover:bg-green-600"
              >
                <Plus className="h-4 w-4" /> Add Customer
              </button>
            </>
          )}
        </div>
      </div>

      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-theme-subtle" />
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search by customer name, mobile or customer ID..."
          className="h-12 w-full rounded-xl border border-theme bg-theme-card pl-10 pr-4 text-theme-primary outline-none focus:border-green-700"
        />
      </div>

      {(selectedCustomerIds.length > 0 || whatsAppBatch.length > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-green-500/25 bg-green-500/5 px-4 py-3">
          {whatsAppBatch.length > 0 ? (
            <>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-theme-primary">
                  WhatsApp batch: {Math.min(whatsAppBatchIndex, whatsAppBatch.length)} of {whatsAppBatch.length} opened
                </div>
                <p className="mt-1 text-xs text-theme-muted">
                  Send the prefilled message in WhatsApp, return here, then open the next customer.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={openNextWhatsApp} disabled={whatsAppBatchIndex >= whatsAppBatch.length}
                  className="inline-flex h-9 items-center gap-2 rounded-lg bg-green-700 px-3 text-xs font-semibold text-white hover:bg-green-600 disabled:cursor-not-allowed disabled:opacity-50">
                  <MessageCircle className="h-4 w-4" />
                  {whatsAppBatchIndex >= whatsAppBatch.length ? "All chats opened" : `Open next (${whatsAppBatch.length - whatsAppBatchIndex})`}
                </button>
                <button type="button" onClick={() => { setWhatsAppBatch([]); setWhatsAppBatchIndex(0); setSelectedCustomerIds([]); }}
                  className="h-9 rounded-lg border border-theme-strong px-3 text-xs font-semibold text-theme-secondary">Finish</button>
              </div>
            </>
          ) : (
            <>
              <div>
                <div className="text-sm font-semibold text-theme-primary">
                  {selectedCustomerIds.length} customer{selectedCustomerIds.length === 1 ? "" : "s"} selected
                </div>
                <p className="mt-1 text-xs text-theme-muted">
                  Only customers with valid saved mobile numbers can be selected.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setSelectedCustomerIds([])}
                  className="h-9 rounded-lg border border-theme-strong px-3 text-xs font-semibold text-theme-secondary">Clear selection</button>
                <button type="button" onClick={startWhatsAppBatch}
                  className="inline-flex h-9 items-center gap-2 rounded-lg bg-green-700 px-3 text-xs font-semibold text-white hover:bg-green-600">
                  <MessageCircle className="h-4 w-4" /> Send WhatsApp ({selectedCustomerIds.length})
                </button>
              </div>
            </>
          )}
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-theme bg-theme-card">
        <div className="overflow-x-auto">
          <div className="min-w-[1040px]">
            <div className="grid grid-cols-[36px_minmax(190px,1.45fr)_minmax(110px,.8fr)_minmax(130px,1fr)_minmax(135px,1fr)_minmax(130px,1fr)_minmax(150px,auto)] items-center gap-4 border-b border-theme px-5 py-3 text-[10px] font-bold uppercase tracking-wider text-theme-subtle">
              <div className="flex items-center justify-center">
                <input type="checkbox" aria-label="Select all customers with valid mobile numbers on this page"
                  checked={allVisibleSelected} onChange={toggleSelectAllVisible} className="h-4 w-4 accent-green-600" />
              </div>
              <span>Customer</span>
              <span>Customer ID</span>
              <span>Mobile</span>
              <span className="text-right">Lifetime Credit</span>
              <span className="text-right">Balance</span>
              <span className="text-right">Actions</span>
            </div>

        {loading ? (
          <div
            className="overflow-x-auto"
            role="status"
            aria-label="Loading customers"
          >
            <div className="min-w-[1040px] divide-y divide-[var(--border-default)] animate-pulse">
            {[1, 2, 3, 4].map((item) => (
              <div
                key={item}
                className="grid min-w-[1040px] grid-cols-[36px_minmax(190px,1.45fr)_minmax(110px,.8fr)_minmax(130px,1fr)_minmax(135px,1fr)_minmax(130px,1fr)_minmax(150px,auto)] items-center gap-4 px-5 py-4"
              >
                <div className="flex justify-center"><div className="h-4 w-4 rounded border border-theme-strong bg-theme-hover" /></div>
                <div className="flex min-w-0 items-center gap-3">
                  <div className="h-9 w-9 rounded-full bg-theme-hover" />
                  <div className="flex-1 space-y-2">
                    <div className="h-3 w-32 rounded bg-theme-hover" />
                    <div className="h-2 w-20 rounded bg-theme-raised" />
                  </div>
                </div>
                <div className="h-3 w-24 rounded bg-theme-raised" />
                <div className="h-3 w-24 rounded bg-theme-raised" />
                <div className="h-3 w-20 justify-self-end rounded bg-theme-raised" />
                <div className="h-3 w-20 justify-self-end rounded bg-theme-raised" />
                <div className="h-3 w-24 justify-self-end rounded bg-theme-raised" />
              </div>
            ))}
            </div>
          </div>
        ) : loadError ? (
          <div className="p-10 text-center" role="alert">
            <div className="font-semibold text-red-300">
              Unable to load customers
            </div>
            <p className="mt-2 text-sm text-theme-subtle">{loadError}</p>
            <button
              type="button"
              onClick={() => load(search)}
              className="mt-4 rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-theme-primary hover:bg-green-600"
            >
              Retry
            </button>
          </div>
        ) : rows.length ? (
          <div className="overflow-x-auto">
            <div className="min-w-[1040px] divide-y divide-[var(--border-default)]">
              {rows.map((customer) => (
                <div
                  key={customer.id}
                  className="grid grid-cols-[36px_minmax(190px,1.45fr)_minmax(110px,.8fr)_minmax(130px,1fr)_minmax(135px,1fr)_minmax(130px,1fr)_minmax(150px,auto)] items-center gap-4 px-5 py-4 transition-colors hover:bg-theme-hover"
                >
                  <div className="flex items-center justify-center">
                    <input type="checkbox" aria-label={`Select ${customer.name} for WhatsApp bulk message`}
                      checked={selectedCustomerIds.includes(customer.id)}
                      disabled={!getCustomerWhatsAppUrl(customer)}
                      onChange={() => toggleCustomerSelection(customer.id)}
                      className="h-4 w-4 accent-green-600 disabled:cursor-not-allowed disabled:opacity-30" />
                  </div>
                  <Link
                    to={`/credit/customers/${customer.id}`}
                    className="flex min-w-0 items-center gap-3"
                  >
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-green-500/10 text-green-500">
                      <Users className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 truncate font-semibold text-theme-primary">
                      {customer.name}
                    </div>
                  </Link>

                  <div className="min-w-0 truncate font-mono text-xs text-theme-muted">
                    {customer.customer_code || "—"}
                  </div>

                  <div className="min-w-0 truncate text-sm tabular-nums text-theme-muted">
                    {customer.mobile || "—"}
                  </div>

                  <div className="text-right font-mono text-sm font-medium tabular-nums text-theme-secondary">
                    {inr(customer.lifetime_credit || 0)}
                  </div>

                  <div className="text-right">
                    <div className={`font-mono text-sm font-semibold tabular-nums ${customer.balance_type === "advance" ? "text-blue-500" : customer.balance_type === "outstanding" ? "text-amber-500" : "text-theme-secondary"}`}>
                      {inr(customer.balance ?? (customer.balance_type === "advance" ? customer.advance : customer.outstanding))}
                    </div>
                    <div className="mt-0.5 text-[10px] text-theme-subtle">
                      {customer.balance_type === "advance" ? "Advance" : customer.balance_type === "outstanding" ? "Outstanding" : "Clear"}
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => openCustomerWhatsApp(customer)}
                      disabled={!customer.mobile}
                      title={customer.mobile ? `Message ${customer.name} on WhatsApp` : "No mobile number saved"}
                      aria-label={`Message ${customer.name} on WhatsApp`}
                      className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-green-500/30 bg-green-500/10 px-3 text-xs font-semibold text-green-600 transition-colors hover:bg-green-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <MessageCircle className="h-4 w-4" />
                      WhatsApp
                    </button>
                    <Link
                      to={`/credit/customers/${customer.id}`}
                      aria-label={`Open ${customer.name} account`}
                      className="inline-flex h-9 w-7 items-center justify-center"
                    >
                      <ChevronRight className="h-4 w-4 text-theme-subtle" />
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="p-10 text-center">
            <Users className="mx-auto h-8 w-8 text-theme-subtle" />
            <div className="mt-3 font-semibold">No customers found</div>
            <p className="mt-1 text-sm text-theme-subtle">
              Add a customer or change your search.
            </p>
          </div>
        )}
          </div>
        </div>
      </div>

      {showExport && createPortal((
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" onClick={() => !exporting && setShowExport(false)}>
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-theme-strong bg-theme-card p-5" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-bold text-theme-primary">Export Customer List</h3>
                <p className="mt-1 text-xs text-theme-subtle">Choose the columns to include in your Excel file.</p>
              </div>
              <button type="button" onClick={() => setShowExport(false)} className="rounded-lg p-2 text-theme-muted hover:bg-white/5" aria-label="Close"><X className="h-4 w-4" /></button>
            </div>
            <div className="flex items-center justify-between border-b border-theme pb-2 text-xs">
              <span className="font-semibold text-theme-secondary">Available columns</span>
              <button type="button" onClick={() => setExportFields(exportFields.length === exportOptions.length ? [] : exportOptions.map(([key]) => key))} className="font-semibold text-green-400">
                {exportFields.length === exportOptions.length ? "Clear all" : "Select all"}
              </button>
            </div>
            <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
              {exportOptions.map(([key, label]) => (
                <label key={key} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-theme-secondary hover:bg-theme-hover">
                  <input type="checkbox" checked={exportFields.includes(key)} onChange={(event) => setExportFields((current) => event.target.checked ? [...current, key] : current.filter((item) => item !== key))} className="h-4 w-4 accent-green-600" />
                  {label}
                </label>
              ))}
            </div>
            <p className="text-xs text-theme-subtle">{search.trim() ? "Export will include customers matching your current search." : "Export will include all active customers."}</p>
            <div className="flex gap-2 pt-1">
              <button type="button" onClick={() => setShowExport(false)} className="h-11 flex-1 rounded-lg border border-theme-strong text-theme-secondary">Cancel</button>
              <button type="button" disabled={exporting || exportFields.length === 0} onClick={exportCustomers} className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-green-700 font-semibold disabled:cursor-not-allowed disabled:opacity-50">
                <Download className="h-4 w-4" /> {exporting ? "Preparing…" : "Export XLSX"}
              </button>
            </div>
          </div>
        </div>
      ), document.body)}

      {showImport && canCreateCustomer && createPortal((
        <div className="fixed inset-0 z-[9999] flex items-stretch justify-center overflow-hidden bg-black/80 p-0 backdrop-blur-sm sm:items-center sm:p-3" onClick={closeImport}>
          <div onClick={(event) => event.stopPropagation()} className={`flex h-[100dvh] max-h-[100dvh] w-full flex-col overflow-hidden border border-theme-strong bg-theme-card p-3 sm:h-auto sm:max-h-[92vh] sm:rounded-2xl sm:p-5 ${importPreviewRows.length ? "sm:max-w-6xl" : "sm:max-w-lg"}`}>
            <div className="mb-3 flex shrink-0 items-start justify-between gap-3 border-b border-theme pb-3 sm:mb-4 sm:border-0 sm:pb-0">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-theme-primary sm:text-lg">
                  {importResult ? "Customer Import Summary" : importPreviewRows.length ? "Review & Edit Customers" : "Import Customers from Excel"}
                </h3>
                <p className="mt-1 text-xs text-theme-subtle">
                  {importResult ? "Import has finished. Check the results below." : importPreviewRows.length ? "Review every row and correct details before creating accounts." : "Upload an .xlsx file to preview customer accounts before importing."}
                </p>
              </div>
              <button type="button" onClick={closeImport} disabled={importing} className="shrink-0 rounded-lg p-2 text-theme-muted hover:bg-white/5" aria-label="Close"><X className="h-4 w-4" /></button>
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain pr-0.5">
            {!importPreviewRows.length && !importResult && (
              <>
                <div className="rounded-xl border border-theme bg-theme-sidebar p-3">
                  <div className="flex items-start gap-3">
                    <FileSpreadsheet className="mt-0.5 h-5 w-5 shrink-0 text-green-400" />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-theme-primary">Use the CueOps Excel template</div>
                      <p className="mt-1 text-xs leading-relaxed text-theme-subtle">Required columns: Customer Name, Mobile Number, Balance Type and Amount. Maximum 5,000 rows and 5 MB per upload.</p>
                      <button type="button" onClick={downloadTemplate} className="mt-2 text-xs font-semibold text-green-400 hover:text-green-300">Download template</button>
                    </div>
                  </div>
                </div>
                <label className="block text-sm font-medium text-theme-secondary">
                  Select Excel file
                  <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(event) => { setImportFile(event.target.files?.[0] || null); setImportResult(null); setImportPreviewRows([]); }} className="mt-2 block w-full rounded-lg border border-theme-strong bg-theme-sidebar p-3 text-xs text-theme-muted file:mr-3 file:rounded-md file:border-0 file:bg-theme-hover file:px-3 file:py-2 file:text-xs file:font-semibold file:text-theme-primary" />
                </label>
                {importFile && <p className="truncate text-xs text-theme-subtle">Selected: {importFile.name}</p>}
                <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 text-xs leading-relaxed text-amber-200">
                  Preview does not create customer accounts or ledger entries. Existing customers are flagged and skipped unless you correct the mobile number.
                </div>
              </>
            )}

            {importPreviewRows.length > 0 && (
              <>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div className="rounded-lg border border-theme bg-theme-sidebar p-3"><div className="text-xs text-theme-subtle">Total rows</div><div className="mt-1 text-lg font-bold text-theme-primary tabular-nums">{importPreviewRows.length}</div></div>
                  <div className="rounded-lg border border-green-500/20 bg-green-500/5 p-3"><div className="text-xs text-theme-subtle">Ready to import</div><div className="mt-1 text-lg font-bold text-green-400 tabular-nums">{importReadyCount}</div></div>
                  <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3"><div className="text-xs text-theme-subtle">Needs attention</div><div className="mt-1 text-lg font-bold text-amber-300 tabular-nums">{importReviewCount}</div></div>
                  <div className="rounded-lg border border-theme bg-theme-sidebar p-3"><div className="text-xs text-theme-subtle">Opening balances</div><div className="mt-1 text-xs font-semibold text-theme-primary">Adv {inr(importAdvanceTotal)}</div><div className="text-xs font-semibold text-theme-primary">Due {inr(importOutstandingTotal)}</div></div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-theme-subtle">Edit cells directly. Rows marked existing or invalid will not be imported until corrected.</p>
                  <button type="button" onClick={() => setImportPreviewRows((current) => validateImportRows([...current, { row: Math.max(1, ...current.map((item) => Number(item.row) || 0)) + 1, name: "", mobile: "", balance_type: "advance", amount: 0, original_mobile: "", existing: false }]))} className="inline-flex h-9 items-center gap-2 rounded-lg border border-theme-strong px-3 text-xs font-semibold text-theme-secondary hover:bg-theme-hover"><Plus className="h-3.5 w-3.5" /> Add row</button>
                </div>
                <div className="hidden overflow-x-auto rounded-xl border border-theme md:block">
                  <table className="w-full min-w-[980px] text-left text-xs">
                    <thead className="bg-theme-sidebar text-[10px] uppercase tracking-wide text-theme-subtle">
                      <tr><th className="px-3 py-3">Excel row</th><th className="px-3 py-3">Customer name</th><th className="px-3 py-3">Mobile number</th><th className="px-3 py-3">Balance type</th><th className="px-3 py-3">Amount (₹)</th><th className="px-3 py-3">Validation</th><th className="px-3 py-3"></th></tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-default)]">
                      {importPreviewRows.map((row) => (
                        <tr key={row.row} className={row.valid ? "" : "bg-amber-500/[0.035]"}>
                          <td className="px-3 py-2.5 font-mono text-theme-muted">{row.row}</td>
                          <td className="px-2 py-2"><input value={row.name} maxLength={120} onChange={(event) => updateImportRow(row.row, "name", event.target.value)} className="h-9 w-full min-w-[160px] rounded-md border border-theme-strong bg-theme-sidebar px-2 text-theme-primary outline-none focus:border-green-600" /></td>
                          <td className="px-2 py-2"><input value={row.mobile} maxLength={10} inputMode="numeric" onChange={(event) => updateImportRow(row.row, "mobile", event.target.value.replace(/\D/g, "").slice(0, 10))} className="h-9 w-full min-w-[125px] rounded-md border border-theme-strong bg-theme-sidebar px-2 font-mono text-theme-primary outline-none focus:border-green-600" /></td>
                          <td className="px-2 py-2"><select value={row.balance_type} onChange={(event) => updateImportRow(row.row, "balance_type", event.target.value)} className="h-9 w-full min-w-[130px] rounded-md border border-theme-strong bg-theme-sidebar px-2 text-theme-primary outline-none focus:border-green-600"><option value="advance">Advance</option><option value="outstanding">Outstanding</option></select></td>
                          <td className="px-2 py-2"><input type="number" min="0" step="0.01" value={row.amount} onChange={(event) => updateImportRow(row.row, "amount", event.target.value)} className="h-9 w-full min-w-[110px] rounded-md border border-theme-strong bg-theme-sidebar px-2 text-right tabular-nums text-theme-primary outline-none focus:border-green-600" /></td>
                          <td className="px-3 py-2"><span className={`inline-flex items-center gap-1 whitespace-nowrap ${row.valid ? "text-green-500" : "text-amber-400"}`}>{row.valid ? <><CheckCircle2 className="h-3.5 w-3.5" /> Ready</> : <><AlertCircle className="h-3.5 w-3.5" /> {row.reason}</>}</span></td>
                          <td className="px-2 py-2"><button type="button" onClick={() => setImportPreviewRows((current) => validateImportRows(current.filter((item) => item.row !== row.row)))} className="rounded-md p-2 text-theme-muted hover:bg-red-500/10 hover:text-red-400" title="Remove row" aria-label={`Remove row ${row.row}`}><X className="h-4 w-4" /></button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="space-y-3 md:hidden">
                  {importPreviewRows.map((row) => (
                    <div key={`mobile-${row.row}`} className={`space-y-3 rounded-xl border p-3 ${row.valid ? "border-theme bg-theme-sidebar" : "border-amber-500/30 bg-amber-500/[0.045]"}`}>
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-theme-subtle">Excel row {row.row}</div>
                        <div className={`inline-flex items-center gap-1 text-[11px] font-semibold ${row.valid ? "text-green-500" : "text-amber-400"}`}>
                          {row.valid ? <><CheckCircle2 className="h-3.5 w-3.5" /> Ready</> : <><AlertCircle className="h-3.5 w-3.5" /> Needs attention</>}
                        </div>
                        <button type="button" onClick={() => setImportPreviewRows((current) => validateImportRows(current.filter((item) => item.row !== row.row)))} className="rounded-lg p-1.5 text-theme-muted hover:bg-red-500/10 hover:text-red-400" title="Remove row" aria-label={`Remove row ${row.row}`}><X className="h-4 w-4" /></button>
                      </div>

                      <label className="block text-xs font-medium text-theme-secondary">
                        Customer name
                        <input value={row.name} maxLength={120} onChange={(event) => updateImportRow(row.row, "name", event.target.value)} placeholder="Enter customer name" className="mt-1.5 h-10 w-full rounded-lg border border-theme-strong bg-theme-card px-3 text-sm text-theme-primary outline-none focus:border-green-600" />
                      </label>

                      <label className="block text-xs font-medium text-theme-secondary">
                        Mobile number
                        <input value={row.mobile} maxLength={10} inputMode="numeric" onChange={(event) => updateImportRow(row.row, "mobile", event.target.value.replace(/\D/g, "").slice(0, 10))} placeholder="10-digit mobile number" className="mt-1.5 h-10 w-full rounded-lg border border-theme-strong bg-theme-card px-3 font-mono text-sm text-theme-primary outline-none focus:border-green-600" />
                      </label>

                      <div className="grid grid-cols-2 gap-2">
                        <label className="block min-w-0 text-xs font-medium text-theme-secondary">
                          Balance type
                          <select value={row.balance_type} onChange={(event) => updateImportRow(row.row, "balance_type", event.target.value)} className="mt-1.5 h-10 w-full rounded-lg border border-theme-strong bg-theme-card px-2 text-sm text-theme-primary outline-none focus:border-green-600"><option value="advance">Advance</option><option value="outstanding">Outstanding</option></select>
                        </label>
                        <label className="block min-w-0 text-xs font-medium text-theme-secondary">
                          Amount (₹)
                          <input type="number" min="0" step="0.01" value={row.amount} onChange={(event) => updateImportRow(row.row, "amount", event.target.value)} className="mt-1.5 h-10 w-full rounded-lg border border-theme-strong bg-theme-card px-2 text-sm tabular-nums text-theme-primary outline-none focus:border-green-600" />
                        </label>
                      </div>

                      {!row.valid && <p className="text-xs leading-relaxed text-amber-400">{row.reason}</p>}
                    </div>
                  ))}
                </div>
                <p className="text-xs text-theme-subtle">Customer IDs are generated automatically. Each advance or outstanding opening balance is recorded in the customer ledger.</p>
              </>
            )}

            {importResult && (
              <div className="space-y-2 rounded-xl border border-theme bg-theme-sidebar p-3">
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  <span className="inline-flex items-center gap-1 text-green-400"><CheckCircle2 className="h-4 w-4" /> {importResult.imported} imported</span>
                  <span className="inline-flex items-center gap-1 text-amber-300"><AlertCircle className="h-4 w-4" /> {importResult.skipped} skipped</span>
                  <span className="text-theme-subtle">{importResult.total_rows} rows reviewed</span>
                </div>
                {importResult.errors?.length > 0 && <div className="max-h-48 space-y-1 overflow-y-auto border-t border-theme pt-2">{importResult.errors.map((item, index) => <div key={`${item.row}-${index}`} className="text-xs text-theme-muted">Row {item.row}: {item.reason}</div>)}</div>}
              </div>
            )}

            </div>
            <div className="sticky bottom-0 mt-3 flex shrink-0 gap-2 border-t border-theme bg-theme-card pt-3 pb-[max(env(safe-area-inset-bottom),0.25rem)] sm:static sm:mt-0 sm:border-0 sm:bg-transparent sm:pt-1 sm:pb-0">
              <button type="button" disabled={importing} onClick={closeImport} className="h-11 flex-1 rounded-lg border border-theme-strong text-theme-secondary">{importResult ? "Done" : "Close"}</button>
              {!importPreviewRows.length && !importResult && (
                <button type="button" disabled={importing || !importFile} onClick={previewCustomers} className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-green-700 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">
                  <Search className="h-4 w-4" /> {importing ? "Reading file…" : "Preview & Edit"}
                </button>
              )}
              {importPreviewRows.length > 0 && (
                <button type="button" disabled={importing || importReadyCount === 0} onClick={confirmImportCustomers} className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-green-700 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">
                  <Upload className="h-4 w-4" /> {importing ? "Importing…" : `Confirm Import (${importReadyCount})`}
                </button>
              )}
            </div>
          </div>
        </div>
      ), document.body)}

      {showCreate && canCreateCustomer && createPortal((
        <div
          className="fixed inset-0 z-[9999] flex items-center justify-center overflow-y-auto bg-black/70 p-4 backdrop-blur-sm"
          onClick={closeCreate}
        >
          <form
            onSubmit={create}
            onClick={(event) => event.stopPropagation()}
            className="my-auto w-full max-w-md space-y-4 rounded-2xl border border-theme-strong bg-theme-card p-5"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-theme-primary">Add Customer</h3>
                <p className="mt-1 text-xs text-theme-subtle">
                  Create a customer account.
                </p>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={closeCreate}
                className="rounded-lg p-2 text-theme-muted hover:bg-white/5 hover:text-theme-primary disabled:opacity-40"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3">
              <label className="block text-sm text-theme-secondary">
                Customer name <span className="text-red-400">*</span>
                <input
                  autoFocus
                  required
                  maxLength={120}
                  value={form.name}
                  onChange={(event) => updateForm("name", event.target.value)}
                  className="mt-1.5 h-11 w-full rounded-lg border border-theme-strong bg-theme-sidebar px-3 text-theme-primary outline-none focus:border-green-700"
                  placeholder="Full name"
                />
              </label>

              <div>
                <label
                  className="block text-sm text-theme-secondary"
                  htmlFor="customer-mobile"
                >
                  Mobile number <span className="text-red-400">*</span>
                </label>
                <div
                  className={`mt-1.5 flex h-11 overflow-hidden rounded-lg border bg-theme-sidebar focus-within:border-green-700 ${
                    mobileTouched && !mobileValid
                      ? "border-red-500/70"
                      : "border-theme-strong"
                  }`}
                >
                  <span className="flex items-center border-r border-theme-strong px-3 text-sm text-theme-muted">
                    +91
                  </span>
                  <input
                    id="customer-mobile"
                    required
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel-national"
                    maxLength={10}
                    minLength={10}
                    pattern="[6-9][0-9]{9}"
                    value={form.mobile}
                    onBlur={() => setMobileTouched(true)}
                    onChange={(event) =>
                      updateForm(
                        "mobile",
                        event.target.value.replace(/\D/g, "").slice(0, 10),
                      )
                    }
                    className="min-w-0 flex-1 bg-transparent px-3 text-theme-primary outline-none"
                    placeholder="10-digit mobile number"
                    aria-invalid={mobileTouched && !mobileValid}
                  />
                </div>
                {mobileTouched && !mobileValid && (
                  <p className="mt-1 text-xs text-red-400">
                    Enter a valid 10-digit mobile number.
                  </p>
                )}
              </div>
            </div>

            <div className="border-t border-theme pt-3">
              <div className="mb-2">
                <div className="text-sm font-semibold text-theme-primary">
                  Add starting balance
                  <span className="ml-2 text-xs font-normal text-theme-subtle">
                    Optional
                  </span>
                </div>
                <p className="mt-1 text-xs text-theme-subtle">
                  {form.initial_type === "advance"
                    ? "Enter money already received. It will be saved as customer advance."
                    : "Enter the amount the customer already owes. It will be saved as outstanding."}
                </p>
              </div>

              <label className="mb-3 block text-sm text-theme-secondary">
                Balance type
                <select
                  value={form.initial_type}
                  onChange={(event) => updateForm("initial_type", event.target.value)}
                  className="mt-1.5 h-11 w-full rounded-lg border border-theme-strong bg-theme-sidebar px-3 text-theme-primary outline-none focus:border-green-700"
                >
                  <option value="advance">Advance (received)</option>
                  <option value="outstanding">Outstanding (due)</option>
                </select>
              </label>

              <div className="flex h-11 items-center rounded-lg border border-theme-strong bg-theme-sidebar focus-within:border-green-700">
                <IndianRupee className="ml-3 h-4 w-4 text-theme-subtle" />
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.initial_amount}
                  onChange={(event) =>
                    updateForm("initial_amount", event.target.value)
                  }
                  className="h-full min-w-0 flex-1 bg-transparent px-2 text-theme-primary outline-none"
                  placeholder="0.00"
                />
              </div>

              {openingAmount > 0 && amountValid && form.initial_type === "advance" && (
                <div className="mt-3">
                  <label className="block text-sm text-theme-secondary">
                    Payment method
                    <select
                      value={form.initial_method}
                      onChange={(event) =>
                        updateForm("initial_method", event.target.value)
                      }
                      className="mt-1.5 h-11 w-full rounded-lg border border-theme-strong bg-theme-sidebar px-3 text-theme-primary outline-none focus:border-green-700"
                    >
                      <option value="cash">Cash</option>
                      <option value="upi">UPI</option>
                      <option value="card">Card</option>
                      <option value="bank">Bank Transfer</option>
                    </select>
                  </label>
                </div>
              )}
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                disabled={saving}
                onClick={closeCreate}
                className="h-11 flex-1 rounded-lg border border-theme-strong text-theme-secondary hover:bg-white/5 disabled:opacity-40"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  saving || !form.name.trim() || !mobileValid || !amountValid
                }
                className="h-11 flex-1 rounded-lg bg-green-700 font-semibold text-theme-primary hover:bg-green-600 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {saving ? "Creating…" : "Create Account"}
              </button>
            </div>
          </form>
        </div>
      ), document.body)}
    </div>
  );
}
