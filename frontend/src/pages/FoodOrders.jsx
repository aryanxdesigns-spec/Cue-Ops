import { useEffect, useState } from "react";
import { Play, RefreshCw, Trash2, UtensilsCrossed } from "lucide-react";
import { useNavigate } from "react-router-dom";
import api, { inr, formatApiErrorDetail } from "@/lib/api";
import AddFoodModal from "@/components/AddFoodModal";
import { useAuth } from "@/lib/auth";
import { toast } from "sonner";

export default function FoodOrders() {
  const navigate = useNavigate();
  const { can } = useAuth();
  const canComplete = can("food_orders_complete");
  const canCancel = can("food_orders_cancel");
  const canStartTable = can("food_orders_start_table");

  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [checkoutOrder, setCheckoutOrder] = useState(null);
  const [discount, setDiscount] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState("UPI");
  const [creditCustomers, setCreditCustomers] = useState([]);
  const [creditCustomerId, setCreditCustomerId] = useState("");
  const [creditCustomersLoading, setCreditCustomersLoading] = useState(false);
  const [creditManagementEnabled, setCreditManagementEnabled] = useState(false);
  const [saving, setSaving] = useState(false);
  const [addFoodOpen, setAddFoodOpen] = useState(false);

  useEffect(() => {
    if (!checkoutOrder) return;
    let active = true;
    const loadModuleAccess = async () => {
      try {
        const { data } = await api.get("/club/me");
        const enabled = data?.module_access?.credit_management === true;
        if (!active) return;
        setCreditManagementEnabled(enabled);
        if (!enabled) {
          setPaymentMethod((current) => current === "Credit" ? "UPI" : current);
          setCreditCustomerId("");
          setCreditCustomers([]);
        }
      } catch (e) {
        // Fail closed: never display Credit when feature access cannot be verified.
        if (!active) return;
        setCreditManagementEnabled(false);
        setPaymentMethod((current) => current === "Credit" ? "UPI" : current);
        setCreditCustomerId("");
        setCreditCustomers([]);
      }
    };
    loadModuleAccess();
    return () => { active = false; };
  }, [checkoutOrder]);


  useEffect(() => {
    if (!creditManagementEnabled || paymentMethod !== "Credit") return;
    let active = true;
    const loadCreditCustomers = async () => {
      try {
        setCreditCustomersLoading(true);
        const { data } = await api.get("/credit/customers?limit=250");
        if (active) setCreditCustomers(Array.isArray(data) ? data : []);
      } catch (e) {
        if (active) {
          setCreditCustomers([]);
          toast.error(formatApiErrorDetail(e.response?.data?.detail) || "Unable to load credit customers.");
        }
      } finally {
        if (active) setCreditCustomersLoading(false);
      }
    };
    loadCreditCustomers();
    return () => { active = false; };
  }, [paymentMethod, creditManagementEnabled]);

  const loadOrders = async ({ silent = false } = {}) => {
    try {
      if (!silent) setLoading(true);
      const { data } = await api.get("/food-orders/pending");
      setOrders(data);
      setError("");
    } catch (e) {
      const message =
        formatApiErrorDetail(e.response?.data?.detail) ||
        "Unable to load pending food orders. Please try again.";
      // A failed background refresh must not replace already displayed orders.
      if (!silent && orders.length === 0) {
        setError(message);
      } else if (!silent) {
        toast.error(message);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOrders();
    const interval = setInterval(() => loadOrders({ silent: true }), 20000);
    return () => clearInterval(interval);
  }, []);

  const cancelOrder = async (order) => {
    if (!canCancel) return;
    if (!order?.id) {
      toast.error("This order has no valid ID. Refresh and try again.");
      return;
    }

    const customer = order.customer_name || "Walk-in Customer";
    const orderLabel = order.id.slice(0, 8);
    const confirmed = window.confirm(
      `Cancel this pending order?\n\n${customer}\nOrder #${orderLabel}\nAmount: ${inr(order.total)}\n\nOnly this pending order will be cancelled.`
    );

    if (!confirmed) return;

    try {
      await api.delete(`/food-orders/${encodeURIComponent(order.id)}`);

      // Remove only the exact order whose ID was sent to the API.
      setOrders((current) => current.filter((item) => item.id !== order.id));
      toast.success(`Order #${orderLabel} cancelled`);
    } catch (e) {
      toast.error(
        formatApiErrorDetail(e.response?.data?.detail) ||
          "Unable to cancel this order. Refresh and try again."
      );
    }
  };

  const completeFoodOnly = async () => {
  if (!canComplete || !checkoutOrder) return;
  if (paymentMethod === "Credit" && (!creditManagementEnabled || !creditCustomerId)) {
    toast.error("Select a credit customer first.");
    return;
  }

  try {
    setSaving(true);

    const { data } = await api.post(
      `/food-orders/${checkoutOrder.id}/complete`,
      {
        discount: Number(discount) || 0,
        payment_method: paymentMethod,
        customer_id: paymentMethod === "Credit" ? creditCustomerId : null,
      }
    );

    toast.success(
      `Sale completed · ${inr(data.final_total)}`
    );

    setCheckoutOrder(null);
    setDiscount(0);
    setPaymentMethod("UPI");
    setCreditCustomerId("");

    loadOrders();
  } catch (e) {
    toast.error(
      formatApiErrorDetail(e.response?.data?.detail)
    );
  } finally {
    setSaving(false);
  }
};

  return (
    <>
    <div className="cueops-page space-y-6" data-testid="food-orders-page">

      {/* Header */}
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div>
          <div className="text-xs uppercase tracking-[0.25em] text-green-500 font-bold mb-2">
            Food & Drinks
          </div>

          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">
            Pending Orders
          </h1>

          <p className="text-theme-secondary mt-2 text-sm">
            Food orders waiting to be attached to a table.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setAddFoodOpen(true)}
            className="h-10 px-4 rounded-xl bg-green-700 hover:bg-green-800 text-white text-sm font-semibold flex items-center gap-2"
          >
            <UtensilsCrossed className="w-4 h-4" />
            Add Food
          </button>
          <button
            onClick={loadOrders}
            className="w-10 h-10 rounded-xl bg-theme-card border border-theme hover:bg-theme-raised flex items-center justify-center"
            title="Refresh"
          >
            <RefreshCw
              className={`w-4 h-4 ${
                loading ? "animate-spin" : ""
              }`}
            />
          </button>
        </div>
      </div>

      {/* Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">

        <div className="bg-theme-card border border-theme rounded-2xl p-5">
          <div className="text-xs uppercase tracking-wider text-theme-muted font-bold">
            Pending Orders
          </div>

          <div className="text-3xl font-bold mt-2">
            {orders.length}
          </div>
        </div>

        <div className="bg-theme-card border border-theme rounded-2xl p-5">
          <div className="text-xs uppercase tracking-wider text-theme-muted font-bold">
            Pending Food Value
          </div>

          <div className="text-3xl font-bold text-green-400 mt-2">
            {inr(
              orders.reduce(
                (sum, order) => sum + Number(order.total || 0),
                0
              )
            )}
          </div>
        </div>

      </div>

      {/* Orders */}
      <div className="bg-theme-card border border-theme rounded-2xl overflow-hidden">

        <div className="px-5 py-4 border-b border-theme flex items-center justify-between">
          <div className="font-semibold">
            Orders Waiting for a Table
          </div>

          <div className="text-xs text-theme-muted">
            Auto-refreshes every 20 seconds
          </div>
        </div>

        {loading ? (
          <div className="p-5 space-y-4" aria-label="Loading food orders">
            {Array.from({ length: 3 }).map((_, index) => (
              <div key={index} className="flex flex-col lg:flex-row gap-5 rounded-xl border border-theme p-5 animate-pulse">
                <div className="space-y-2 lg:w-48">
                  <div className="h-4 w-32 rounded bg-theme-raised" />
                  <div className="h-3 w-20 rounded bg-theme-raised" />
                </div>
                <div className="flex-1 flex gap-2">
                  <div className="h-12 w-24 rounded-lg bg-theme-raised" />
                  <div className="h-12 w-24 rounded-lg bg-theme-raised" />
                </div>
                <div className="h-6 w-20 rounded bg-theme-raised" />
                <div className="h-10 w-36 rounded-lg bg-theme-raised" />
              </div>
            ))}
          </div>
        ) : error ? (
          <div className="p-14 text-center">
            <div className="font-semibold text-white">Unable to load food orders</div>
            <div className="text-sm text-theme-secondary mt-2">{error}</div>
            <button
              onClick={() => loadOrders()}
              className="mt-5 h-10 px-5 rounded-xl bg-green-700 hover:bg-green-800 text-white text-sm font-semibold"
            >
              Retry
            </button>
          </div>
        ) : orders.length === 0 ? (
          <div className="p-14 text-center">
            <div className="text-theme-muted">
              No pending food orders
            </div>

            <div className="text-sm text-theme-subtle mt-1">
              New food orders will appear here.
            </div>
          </div>
        ) : (
          <div className="divide-y divide-theme-y">

            {orders.map((order) => (
              <div
                key={order.id}
                className="px-5 py-5 hover:bg-theme-hover-static transition-colors"
              >

                <div className="flex flex-col lg:flex-row lg:items-center gap-5">

                  {/* Customer */}
                  <div className="lg:w-48 shrink-0">

                    <div className="font-semibold">
                      {order.customer_name || "Walk-in Customer"}
                    </div>

                    <div className="text-[11px] text-theme-subtle font-mono mt-1">
                      #{order.id.slice(0, 8)}
                    </div>

                    {order.created_at && (
                      <div className="text-xs text-theme-subtle mt-2">
                        {new Date(
                          order.created_at
                        ).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </div>
                    )}

                  </div>

                  {/* Items */}
                  <div className="flex-1 flex flex-wrap gap-2">

                    {order.items?.map((item, index) => (
                      <div
                        key={`${order.id}-${index}`}
                        className="px-3 py-2 rounded-lg bg-theme-input border border-theme"
                      >
                        <div className="text-sm">
                          {item.name}
                        </div>

                        <div className="text-xs text-theme-muted">
                          × {item.quantity}
                        </div>
                        <div className={`text-[10px] mt-1 font-semibold ${item.fulfillment_type === "preparation" ? "text-amber-400" : "text-green-400"}`}>
                          {item.fulfillment_type === "preparation" ? "Kitchen" : "Instant"}
                        </div>
                      </div>
                    ))}

                  </div>

                  {/* Total */}
                  <div className="lg:w-24 shrink-0">

                    <div className="text-xs text-theme-subtle uppercase tracking-wider">
                      Total
                    </div>

                    <div className="text-xl font-bold text-green-400 mt-1">
                      {inr(order.total)}
                    </div>

                  </div>

                  {/* Actions */}
<div className="flex gap-2 lg:w-auto shrink-0">

  {canComplete && <button
    onClick={() => {
      setCheckoutOrder(order);
      setDiscount(0);
      setPaymentMethod("UPI");
    }}
    className="h-10 px-4 rounded-xl border border-green-700/40 bg-green-700/10 hover:bg-green-700/20 text-green-400 text-sm font-semibold flex items-center justify-center gap-2"
  >
    <UtensilsCrossed className="w-4 h-4" />
    Food Only
  </button>}

  {canStartTable && <button
    onClick={() =>
      navigate(
        `/tables?food_order=${order.id}`
      )
    }
    className="h-10 px-4 rounded-xl bg-green-700 hover:bg-green-800 text-white text-sm font-semibold flex items-center justify-center gap-2"
  >
    <Play className="w-4 h-4" />
    Start Table
  </button>}

  {canCancel && <button
    onClick={() => cancelOrder(order)}
    className="w-10 h-10 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 hover:bg-red-500/20 flex items-center justify-center"
    title="Cancel order"
  >
    <Trash2 className="w-4 h-4" />
  </button>}

</div>

                </div>

              </div>
            ))}

          </div>
        )}
            </div>

      {/* Food Only Checkout */}
      {checkoutOrder && canComplete && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !saving && setCheckoutOrder(null)}
        >
          <div
            className="w-full max-w-md bg-theme-card border border-theme rounded-2xl shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >

            {/* Header */}
            <div className="px-5 py-4 border-b border-theme">
              <div className="text-xs uppercase tracking-[0.2em] text-green-500 font-bold">
                Food Only
              </div>

              <div className="text-xl font-bold mt-1">
                Complete Sale
              </div>

              <div className="text-sm text-theme-muted mt-1">
                {checkoutOrder.customer_name || "Walk-in Customer"}
              </div>
            </div>

            {/* Content */}
            <div className="p-5 space-y-5">

              {/* Order Items */}
              <div>
                <div className="text-xs uppercase tracking-wider text-theme-muted font-bold mb-3">
                  Order
                </div>

                <div className="space-y-2">
                  {checkoutOrder.items?.map((item, index) => (
                    <div
                      key={`${checkoutOrder.id}-${index}`}
                      className="flex justify-between text-sm"
                    >
                      <span className="text-theme-secondary">
                        {item.name} × {item.quantity}
                      </span>

                      <span className="text-theme-secondary">
                        {inr(item.subtotal)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Amount */}
              <div className="bg-theme-input border border-theme rounded-xl p-4 space-y-3">

                <div className="flex justify-between text-sm">
                  <span className="text-theme-secondary">
                    Subtotal
                  </span>

                  <span>
                    {inr(checkoutOrder.total)}
                  </span>
                </div>

                {/* Discount */}
                <div className="flex items-center justify-between">
                  <span className="text-theme-secondary text-sm">
                    Discount
                  </span>

                  <div className="flex items-center gap-2">
                    <span className="text-theme-muted">
                      ₹
                    </span>

                    <input
                      type="number"
                      min="0"
                      max={checkoutOrder.total}
                      value={discount}
                      onChange={(e) => {
                        const value = Number(e.target.value) || 0;

                        setDiscount(
                          Math.min(
                            Math.max(value, 0),
                            Number(checkoutOrder.total)
                          )
                        );
                      }}
                      className="w-24 h-9 px-3 rounded-lg bg-theme-raised border border-theme-strong text-right text-sm text-white focus:outline-none focus:border-green-700"
                    />
                  </div>
                </div>

                {/* Final Total */}
                <div className="border-t border-theme pt-3 flex justify-between">
                  <span className="font-semibold">
                    Total
                  </span>

                  <span className="text-xl font-bold text-green-400">
                    {inr(
                      Math.max(
                        Number(checkoutOrder.total) - discount,
                        0
                      )
                    )}
                  </span>
                </div>

              </div>

              {/* Payment Method */}
              <div>
                <div className="text-xs uppercase tracking-wider text-theme-muted font-bold mb-3">
                  Payment Method
                </div>

                <div className="grid grid-cols-4 gap-2">
                  {["Cash", "UPI", "Card", ...(creditManagementEnabled ? ["Credit"] : [])].map((method) => (
                    <button
                      key={method}
                      type="button"
                      onClick={() => setPaymentMethod(method)}
                      className={`h-11 rounded-xl border text-sm font-semibold ${
                        paymentMethod === method
                          ? "bg-green-700/15 border-green-700 text-green-400"
                          : "bg-theme-input border-theme text-theme-secondary hover:text-white"
                      }`}
                    >
                      {method}
                    </button>
                  ))}
                </div>
                {creditManagementEnabled && paymentMethod === "Credit" && (
                  <div className="mt-3">
                    <label className="block text-xs text-theme-secondary mb-2">Add food bill to customer credit</label>
                    <select
                      value={creditCustomerId}
                      onChange={(e) => setCreditCustomerId(e.target.value)}
                      disabled={creditCustomersLoading}
                      className="w-full h-11 px-3 rounded-xl bg-theme-input border border-theme-strong text-sm text-white focus:outline-none focus:border-green-700"
                    >
                      <option value="">{creditCustomersLoading ? "Loading customers..." : "Select customer"}</option>
                      {creditCustomers.map((customer) => (
                        <option key={customer.id} value={customer.id}>
                          {customer.name} · {customer.mobile} · Due {inr(customer.outstanding || 0)}
                        </option>
                      ))}
                    </select>
                    {creditCustomers.length === 0 && !creditCustomersLoading && (
                      <p className="text-xs text-amber-400 mt-2">No credit customers found. Create a customer in Credit Management first.</p>
                    )}
                  </div>
                )}
              </div>

            </div>

            {/* Footer */}
            <div className="px-5 py-4 border-t border-theme flex gap-3">

              <button
                type="button"
                onClick={() => setCheckoutOrder(null)}
                disabled={saving}
                className="flex-1 h-11 rounded-xl border border-theme-strong text-sm font-semibold text-theme-secondary hover:bg-theme-raised"
              >
                Back
              </button>

              <button
                type="button"
                onClick={completeFoodOnly}
                disabled={saving}
                className="flex-[1.5] h-11 rounded-xl bg-green-700 hover:bg-green-800 disabled:opacity-40 text-sm font-bold"
              >
                {saving
                  ? "Processing..."
                  : `Complete · ${inr(
                      Math.max(
                        Number(checkoutOrder.total) - discount,
                        0
                      )
                    )}`}
              </button>

            </div>

          </div>
        </div>
      )}
    </div>
    <AddFoodModal open={addFoodOpen} onClose={() => setAddFoodOpen(false)} />
  </>
  );
}
      