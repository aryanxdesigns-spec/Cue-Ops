import { useEffect, useState } from "react";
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

  return (
    <div className="space-y-4" data-testid="credit-customers">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Customer Accounts</h2>
          <p className="mt-1 text-sm text-gray-500">
            Search and manage each customer's continuous account.
          </p>
        </div>

        {canCreateCustomer && (
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-green-700 px-4 text-sm font-semibold hover:bg-green-600"
          >
            <Plus className="h-4 w-4" />
            Add Customer
          </button>
        )}
      </div>

      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search by customer name, mobile or customer ID..."
          className="h-12 w-full rounded-xl border border-[#292929] bg-[#141414] pl-10 pr-4 text-white outline-none focus:border-green-700"
        />
      </div>

      <div className="overflow-hidden rounded-2xl border border-[#262626] bg-[#141414]">
        <div className="hidden grid-cols-[1.5fr_1fr_1fr_1fr_40px] gap-3 border-b border-[#262626] px-5 py-3 text-[10px] font-bold uppercase tracking-wider text-gray-500 md:grid">
          <span>Customer</span>
          <span>Mobile</span>
          <span>Outstanding</span>
          <span>Advance</span>
          <span />
        </div>

        {loading ? (
          <div
            className="divide-y divide-[#222] animate-pulse"
            role="status"
            aria-label="Loading customers"
          >
            {[1, 2, 3, 4].map((item) => (
              <div
                key={item}
                className="grid grid-cols-2 items-center gap-3 px-4 py-4 sm:px-5 md:grid-cols-[1.5fr_1fr_1fr_1fr_40px]"
              >
                <div className="col-span-2 flex items-center gap-3 md:col-span-1">
                  <div className="h-9 w-9 rounded-full bg-[#252525]" />
                  <div className="flex-1 space-y-2">
                    <div className="h-3 w-32 rounded bg-[#252525]" />
                    <div className="h-2 w-20 rounded bg-[#202020]" />
                  </div>
                </div>
                <div className="h-3 w-24 rounded bg-[#202020]" />
                <div className="h-3 w-20 rounded bg-[#202020]" />
                <div className="h-3 w-20 rounded bg-[#202020]" />
              </div>
            ))}
          </div>
        ) : loadError ? (
          <div className="p-10 text-center" role="alert">
            <div className="font-semibold text-red-300">
              Unable to load customers
            </div>
            <p className="mt-2 text-sm text-gray-500">{loadError}</p>
            <button
              type="button"
              onClick={() => load(search)}
              className="mt-4 rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-600"
            >
              Retry
            </button>
          </div>
        ) : rows.length ? (
          <div className="divide-y divide-[#222]">
            {rows.map((customer) => (
              <Link
                key={customer.id}
                to={`/credit/customers/${customer.id}`}
                className="grid grid-cols-2 items-center gap-x-3 gap-y-2 px-4 py-4 transition-colors hover:bg-[#1a1a1a] sm:px-5 md:grid-cols-[1.5fr_1fr_1fr_1fr_40px]"
              >
                <div className="col-span-2 flex min-w-0 items-center gap-3 md:col-span-1">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-green-500/10 text-green-400">
                    <Users className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-white">
                      {customer.name}
                    </div>
                    <div className="font-mono text-[10px] text-gray-600">
                      {customer.customer_code}
                    </div>
                  </div>
                </div>

                <div className="col-span-2 min-w-0 text-sm text-gray-400 md:col-span-1">
                  {customer.mobile || "—"}
                </div>

                <div>
                  <div className="text-[10px] uppercase text-gray-600 md:hidden">
                    Outstanding
                  </div>
                  <div
                    className={`font-mono text-sm font-semibold ${
                      customer.outstanding > 0
                        ? "text-amber-300"
                        : "text-gray-300"
                    }`}
                  >
                    {inr(customer.outstanding)}
                  </div>
                </div>

                <div>
                  <div className="text-[10px] uppercase text-gray-600 md:hidden">
                    Advance
                  </div>
                  <div className="font-mono text-sm text-blue-300">
                    {inr(customer.advance)}
                  </div>
                </div>

                <ChevronRight className="hidden h-4 w-4 text-gray-600 md:block" />
              </Link>
            ))}
          </div>
        ) : (
          <div className="p-10 text-center">
            <Users className="mx-auto h-8 w-8 text-gray-700" />
            <div className="mt-3 font-semibold">No customers found</div>
            <p className="mt-1 text-sm text-gray-500">
              Add a customer or change your search.
            </p>
          </div>
        )}
      </div>

      {showCreate && canCreateCustomer && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center overflow-y-auto bg-black/70 p-4 backdrop-blur-sm"
          onClick={closeCreate}
        >
          <form
            onSubmit={create}
            onClick={(event) => event.stopPropagation()}
            className="my-auto w-full max-w-md space-y-4 rounded-2xl border border-[#303030] bg-[#151515] p-5"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-white">Add Customer</h3>
                <p className="mt-1 text-xs text-gray-500">
                  Create a customer account.
                </p>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={closeCreate}
                className="rounded-lg p-2 text-gray-400 hover:bg-white/5 hover:text-white disabled:opacity-40"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3">
              <label className="block text-sm text-gray-300">
                Customer name <span className="text-red-400">*</span>
                <input
                  autoFocus
                  required
                  maxLength={120}
                  value={form.name}
                  onChange={(event) => updateForm("name", event.target.value)}
                  className="mt-1.5 h-11 w-full rounded-lg border border-[#303030] bg-[#0d0d0d] px-3 text-white outline-none focus:border-green-700"
                  placeholder="Full name"
                />
              </label>

              <div>
                <label
                  className="block text-sm text-gray-300"
                  htmlFor="customer-mobile"
                >
                  Mobile number <span className="text-red-400">*</span>
                </label>
                <div
                  className={`mt-1.5 flex h-11 overflow-hidden rounded-lg border bg-[#0d0d0d] focus-within:border-green-700 ${
                    mobileTouched && !mobileValid
                      ? "border-red-500/70"
                      : "border-[#303030]"
                  }`}
                >
                  <span className="flex items-center border-r border-[#303030] px-3 text-sm text-gray-400">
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
                    className="min-w-0 flex-1 bg-transparent px-3 text-white outline-none"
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

            <div className="border-t border-[#292929] pt-3">
              <div className="mb-2">
                <div className="text-sm font-semibold text-white">
                  Add starting balance
                  <span className="ml-2 text-xs font-normal text-gray-500">
                    Optional
                  </span>
                </div>
                <p className="mt-1 text-xs text-gray-500">
                  {form.initial_type === "advance"
                    ? "Enter money already received. It will be saved as customer advance."
                    : "Enter the amount the customer already owes. It will be saved as outstanding."}
                </p>
              </div>

              <label className="mb-3 block text-sm text-gray-300">
                Balance type
                <select
                  value={form.initial_type}
                  onChange={(event) => updateForm("initial_type", event.target.value)}
                  className="mt-1.5 h-11 w-full rounded-lg border border-[#303030] bg-[#0d0d0d] px-3 text-white outline-none focus:border-green-700"
                >
                  <option value="advance">Advance (received)</option>
                  <option value="outstanding">Outstanding (due)</option>
                </select>
              </label>

              <div className="flex h-11 items-center rounded-lg border border-[#303030] bg-[#0d0d0d] focus-within:border-green-700">
                <IndianRupee className="ml-3 h-4 w-4 text-gray-500" />
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.initial_amount}
                  onChange={(event) =>
                    updateForm("initial_amount", event.target.value)
                  }
                  className="h-full min-w-0 flex-1 bg-transparent px-2 text-white outline-none"
                  placeholder="0.00"
                />
              </div>

              {openingAmount > 0 && amountValid && form.initial_type === "advance" && (
                <div className="mt-3">
                  <label className="block text-sm text-gray-300">
                    Payment method
                    <select
                      value={form.initial_method}
                      onChange={(event) =>
                        updateForm("initial_method", event.target.value)
                      }
                      className="mt-1.5 h-11 w-full rounded-lg border border-[#303030] bg-[#0d0d0d] px-3 text-white outline-none focus:border-green-700"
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
                className="h-11 flex-1 rounded-lg border border-[#333] text-gray-300 hover:bg-white/5 disabled:opacity-40"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  saving || !form.name.trim() || !mobileValid || !amountValid
                }
                className="h-11 flex-1 rounded-lg bg-green-700 font-semibold text-white hover:bg-green-600 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {saving ? "Creating…" : "Create Account"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
