import React, { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { API } from "@/lib/api";
import { toast } from "sonner";
import { LockKeyhole, RefreshCw, ShoppingBag, Plus, X, Search, Users } from "lucide-react";

const fmt = (seconds) => {
  if (seconds == null) return "—";
  const value = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(value / 3600);
  const m = Math.floor((value % 3600) / 60);
  const s = value % 60;
  return [h, m, s].map((x) => String(x).padStart(2, "0")).join(":");
};

const getSnackStatus = (item) => {
  if (item.approval_status === "pending_approval") return "Awaiting kitchen approval";
  if (item.approval_status === "rejected") return "Rejected by kitchen";
  if (item.approval_status === "accepted" && item.prep_status === "preparing") return "Preparing";
  if (item.approval_status === "accepted" && item.prep_status === "served") return "Served";
  if (item.approval_status === "accepted") return "Accepted";
  return item.prep_status || "Status unavailable";
};

export default function PublicTableQR() {
  const { token } = useParams();
  const storageKey = `cueops_table_customer_${token}`;
  const [table, setTable] = useState(null);
  const [timerSnapshot, setTimerSnapshot] = useState(null);
  const [clockNow, setClockNow] = useState(Date.now());
  const [error, setError] = useState("");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [restoringAccess, setRestoringAccess] = useState(true);
  const [customerToken, setCustomerToken] = useState("");
  const [customer, setCustomer] = useState(null);
  const [menu, setMenu] = useState([]);
  const [showSnackMenu, setShowSnackMenu] = useState(false);
  const [notice, setNotice] = useState("");
  const [cart, setCart] = useState({});
  const [placingOrder, setPlacingOrder] = useState(false);
  const [snackSearch, setSnackSearch] = useState("");

  const loadStatus = useCallback(async () => {
    try {
      const response = await fetch(`${API}/public/table-qr/${encodeURIComponent(token)}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || "This table QR is unavailable");
      setTable(data);
      setTimerSnapshot({
        duration: data.session_duration_seconds,
        remaining: data.time_left_seconds,
        rate: Number(data.timer_rate) > 0 ? Number(data.timer_rate) : 1,
        receivedAt: Date.now(),
        status: data.status,
      });
      setError("");
    } catch (e) {
      setError(e.message || "Unable to load table status");
    }
  }, [token]);

  useEffect(() => {
    loadStatus();
    const timer = window.setInterval(loadStatus, 5000);
    return () => window.clearInterval(timer);
  }, [loadStatus]);

  useEffect(() => {
    const timer = window.setInterval(() => setClockNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const isTimerRunning = timerSnapshot?.status === "running";
  const timerElapsedSeconds = timerSnapshot?.duration == null
    ? null
    : Math.max(0, Math.floor(Number(timerSnapshot.duration) || 0) +
      (isTimerRunning ? Math.floor(((clockNow - timerSnapshot.receivedAt) / 1000) * (timerSnapshot.rate || 1)) : 0));
  const timerRemainingSeconds = timerSnapshot?.remaining == null
    ? null
    : Math.max(0, Math.floor(Number(timerSnapshot.remaining) || 0) -
      (isTimerRunning ? Math.floor(((clockNow - timerSnapshot.receivedAt) / 1000) * (timerSnapshot.rate || 1)) : 0));

  const loadCustomerData = useCallback(async (accessToken) => {
    const headers = { Authorization: `Bearer ${accessToken}` };
    const [sessionResponse, menuResponse] = await Promise.all([
      fetch(`${API}/public/table-customer/me`, { headers }),
      fetch(`${API}/public/table-customer/menu`, { headers }),
    ]);
    const sessionData = await sessionResponse.json();
    const menuData = await menuResponse.json();
    if (!sessionResponse.ok) throw new Error(sessionData.detail || "Customer access is no longer valid");
    if (!menuResponse.ok) throw new Error(menuData.detail || "Unable to load snacks");
    setCustomer(sessionData);
    setMenu(Array.isArray(menuData) ? menuData : []);
  }, []);

  // Restore the eight-hour customer access token after a page refresh in this tab.
  useEffect(() => {
    let active = true;
    const restore = async () => {
      const savedToken = window.sessionStorage.getItem(storageKey);
      if (!savedToken) {
        if (active) setRestoringAccess(false);
        return;
      }
      try {
        await loadCustomerData(savedToken);
        if (active) setCustomerToken(savedToken);
      } catch (e) {
        window.sessionStorage.removeItem(storageKey);
        if (active) {
          setCustomerToken("");
          setCustomer(null);
          setNotice("Your customer access expired. Please enter the table PIN again.");
        }
      } finally {
        if (active) setRestoringAccess(false);
      }
    };
    restore();
    return () => { active = false; };
  }, [storageKey, loadCustomerData]);

  useEffect(() => {
    if (customerToken) window.sessionStorage.setItem(storageKey, customerToken);
  }, [customerToken, storageKey]);

  const customerRequest = async (path, options = {}) => {
    const response = await fetch(`${API}/public/table-customer/${path}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${customerToken}`,
        ...(options.headers || {}),
      },
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || "Request failed");
    return data;
  };

  useEffect(() => {
    if (!customerToken) return undefined;
    let active = true;
    let refreshing = false;
    const refresh = async () => {
      if (refreshing) return;
      refreshing = true;
      try {
        const response = await fetch(`${API}/public/table-customer/me`, {
          headers: { Authorization: `Bearer ${customerToken}` },
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.detail || "Unable to refresh your session");
        if (active) setCustomer(data);
      } catch (e) {
        if (active && (e.message?.includes("expired") || e.message?.includes("ended") || e.message?.includes("no longer valid"))) {
          window.sessionStorage.removeItem(storageKey);
          setCustomerToken("");
          setCustomer(null);
          setNotice("Your customer access has ended. Please scan the QR and enter the PIN again.");
        }
      } finally {
        refreshing = false;
      }
    };
    const timer = window.setInterval(refresh, 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [customerToken, storageKey]);

  const verifyPin = async (event) => {
    event.preventDefault();
    if (pin.length !== 4) return;
    setBusy(true);
    setNotice("");
    try {
      const response = await fetch(`${API}/public/table-qr/${encodeURIComponent(token)}/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || "PIN verification failed");
      await loadCustomerData(data.access_token);
      window.sessionStorage.setItem(storageKey, data.access_token);
      setCustomerToken(data.access_token);
    } catch (e) {
      setNotice("");
      toast.error(e.message || "Incorrect PIN. Please try again.", {
        description: "Check the four-digit PIN shared by the staff.",
        duration: 4500,
      });
    } finally {
      setBusy(false);
    }
  };

  const updateCartQuantity = (item, nextQuantity) => {
    const quantity = Math.max(0, Math.min(20, Number(nextQuantity) || 0));
    setCart((current) => {
      const next = { ...current };
      if (quantity === 0) delete next[item.id];
      else next[item.id] = quantity;
      return next;
    });
  };

  const cartItems = menu
    .filter((item) => Number(cart[item.id] || 0) > 0)
    .map((item) => ({ ...item, quantity: Number(cart[item.id]), subtotal: Number(item.price || 0) * Number(cart[item.id]) }));
  const cartTotal = cartItems.reduce((sum, item) => sum + item.subtotal, 0);

  const placeOrder = async () => {
    if (!cartItems.length || placingOrder) return;
    setPlacingOrder(true);
    setNotice("");
    try {
      await customerRequest("snacks", {
        method: "POST",
        body: JSON.stringify({ items: cartItems.map((item) => ({ snack_id: item.id, quantity: item.quantity })) }),
      });
      setCart({});
      await loadCustomerData(customerToken);
      setNotice("Your complete order has been sent to staff for approval.");
    } catch (e) {
      setNotice(e.message || "Unable to place order. Please try again.");
    } finally {
      setPlacingOrder(false);
    }
  };

  const playerNames = Array.isArray(customer?.player_names)
    ? customer.player_names.map((name) => String(name || "").trim()).filter(Boolean)
    : [];
  const playerCount = Number(customer?.player_count || playerNames.length || (customer?.customer_name ? 1 : 0));
  const displayedPlayerName = playerNames.length
    ? playerNames.join(", ")
    : (customer?.customer_name || "Not provided");
  const normalizedSnackSearch = snackSearch.trim().toLowerCase();
  const filteredMenu = menu.filter((item) =>
    !normalizedSnackSearch || String(item.name || "").toLowerCase().includes(normalizedSnackSearch)
  );

  if (error) return <main className="min-h-screen bg-[#0b0b0b] text-white flex items-center justify-center p-6"><div className="max-w-sm text-center"><h1 className="text-xl font-bold">Table QR unavailable</h1><p className="mt-2 text-sm text-zinc-400">{error}</p></div></main>;
  if (!table || restoringAccess) return <main className="min-h-screen bg-[#0b0b0b] text-white flex items-center justify-center"><RefreshCw className="animate-spin" /></main>;

  return (
    <main className="min-h-screen bg-[#0b0b0b] text-white px-4 py-8">
      <div className="mx-auto w-full max-w-md space-y-5">
        <header className="text-center">
          <div className="text-xs font-semibold tracking-[0.25em] text-zinc-500 uppercase">CueOps · Table</div>
          <h1 className="mt-2 text-3xl font-bold">{table.table_name}</h1>
          <p className="mt-1 text-sm text-zinc-400">Table {table.table_number}</p>
        </header>
        <section className="rounded-2xl border border-white/10 bg-[#151515] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-xs uppercase tracking-wider text-zinc-400">Table status</span>
            <span className={`rounded-full px-3 py-1 text-xs font-bold uppercase ${table.status === "running" ? "bg-amber-500/15 text-amber-300" : table.status === "available" ? "bg-emerald-500/15 text-emerald-300" : table.status === "paused" ? "bg-sky-500/15 text-sky-300" : "bg-zinc-500/15 text-zinc-300"}`}>{table.status}</span>
          </div>
          {(table.status === "running" || table.status === "paused") && (
            <div className="grid grid-cols-2 gap-3 border-t border-white/10 pt-4">
              <div><div className="text-[10px] uppercase text-zinc-500">Session duration</div><div className="mt-1 font-mono text-lg font-semibold">{fmt(timerElapsedSeconds)}</div></div>
              <div><div className="text-[10px] uppercase text-zinc-500">Time left</div><div className="mt-1 font-mono text-lg font-semibold">{fmt(timerRemainingSeconds)}</div></div>
            </div>
          )}
          {table.status === "paused" && <p className="text-xs text-sky-300">Session timer is paused.</p>}
        </section>
        {!customer ? (
          <section className="rounded-2xl border border-white/10 bg-[#151515] p-5">
            <div className="flex items-center gap-2 font-semibold"><LockKeyhole className="h-4 w-4 text-zinc-400" /> Customer access</div>
            <p className="mt-2 text-sm text-zinc-400">Enter the four-digit PIN given to you by the staff to view your bill and order snacks.</p>
            <form onSubmit={verifyPin} className="mt-4 space-y-3">
              <input inputMode="numeric" autoComplete="one-time-code" maxLength={4} value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                placeholder="Enter 4-digit PIN"
                className="h-12 w-full rounded-xl border border-white/15 bg-black px-4 text-center text-xl tracking-[0.35em] outline-none focus:border-emerald-500" />
              <button disabled={busy || pin.length !== 4 || table.status !== "running"} className="h-12 w-full rounded-xl bg-emerald-700 font-semibold disabled:opacity-40">
                {busy ? "Verifying..." : "Continue with PIN"}
              </button>
            </form>
          </section>
        ) : (
          <>
            <section className="rounded-2xl border border-white/10 bg-[#151515] p-5">
              <div className="flex items-center gap-2 font-semibold"><ShoppingBag className="h-4 w-4 text-emerald-400" /> Current bill</div>
              <div className="mt-3 text-3xl font-bold">₹{Number(customer.current_subtotal || 0).toFixed(2)}</div>
              <div className="mt-3 flex justify-between text-sm text-zinc-400"><span>Table</span><span>₹{Number(customer.table_amount || 0).toFixed(2)}</span></div>
              <div className="mt-1 flex justify-between text-sm text-zinc-400"><span>Snacks</span><span>₹{Number(customer.snacks_amount || 0).toFixed(2)}</span></div>
            </section>
            <section className="rounded-xl border border-white/10 bg-[#151515] p-4">
              <div className="flex items-center gap-2 font-semibold"><Users className="h-4 w-4 text-emerald-400" /> Players</div>
              <div className="mt-2 flex items-center justify-between gap-3 text-sm">
                <span className="text-zinc-400">Player name</span>
                <span className="text-right font-medium">{displayedPlayerName}</span>
              </div>
              <div className="mt-1 flex items-center justify-between text-sm">
                <span className="text-zinc-400">Number of players</span>
                <span className="font-semibold">{playerCount || "—"}</span>
              </div>
            </section>
            <section className="space-y-3">
              <button type="button" onClick={() => setShowSnackMenu((value) => !value)}

                className="flex w-full items-center justify-between rounded-xl border border-green-600 bg-green-700 hover:bg-green-800 p-4 font-semibold text-white transition-colors">
                <span className="flex items-center gap-2"><Plus className="h-4 w-4 text-white" /> Add Snacks</span>
                {showSnackMenu ? <X className="h-4 w-4 text-white" /> : <span className="text-xs text-green-100">{menu.length} available</span>}
              </button>
              {showSnackMenu && (
                <div className="space-y-2 rounded-xl border border-white/10 bg-[#151515] p-3">
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-500" />
                    <input
                      type="search"
                      value={snackSearch}
                      onChange={(event) => setSnackSearch(event.target.value)}
                      placeholder="Search snacks..."
                      aria-label="Search snacks"
                      className="h-10 w-full rounded-lg border border-white/10 bg-black pl-9 pr-3 text-sm text-white outline-none placeholder:text-zinc-500 focus:border-green-600"
                    />
                  </div>
                  {filteredMenu.map((item) => (
                    <div key={item.id} className="flex items-center justify-between gap-3 border-b border-white/5 py-2 last:border-0">
                      <div><div className="font-medium">{item.name}</div><div className="text-sm text-zinc-400">₹{Number(item.price || 0).toFixed(2)}</div></div>
                      <div className="flex items-center gap-2">
                        <button type="button" onClick={() => updateCartQuantity(item, Number(cart[item.id] || 0) - 1)} className="h-9 w-9 rounded-lg border border-white/15 text-lg" aria-label={`Decrease ${item.name}`}>−</button>
                        <span className="w-5 text-center text-sm font-semibold">{Number(cart[item.id] || 0)}</span>
                        <button type="button" onClick={() => updateCartQuantity(item, Number(cart[item.id] || 0) + 1)} className="h-9 w-9 rounded-lg bg-emerald-700 text-lg" aria-label={`Increase ${item.name}`}>+</button>
                      </div>
                    </div>
                  ))}
                  {menu.length === 0 && <p className="py-2 text-sm text-zinc-500">No snacks are currently available.</p>}
                  {menu.length > 0 && filteredMenu.length === 0 && <p className="py-2 text-sm text-zinc-500">No snacks match your search.</p>}
                </div>
              )}
            </section>
            {cartItems.length > 0 && (
              <section className="rounded-xl border border-emerald-500/30 bg-[#151515] p-4 space-y-3">
                <div className="flex items-center justify-between"><h2 className="font-semibold">Your cart</h2><span className="text-xs text-zinc-400">{cartItems.reduce((sum, item) => sum + item.quantity, 0)} items</span></div>
                {cartItems.map((item) => (
                  <div key={item.id} className="flex items-center justify-between gap-3 text-sm">
                    <div className="min-w-0"><div className="font-medium">{item.name} × {item.quantity}</div><div className="text-xs text-zinc-500">₹{Number(item.price || 0).toFixed(2)} each</div></div>
                    <span className="font-semibold">₹{item.subtotal.toFixed(2)}</span>
                  </div>
                ))}
                <div className="flex justify-between border-t border-white/10 pt-3 font-semibold"><span>Order total</span><span>₹{cartTotal.toFixed(2)}</span></div>
                <button type="button" onClick={placeOrder} disabled={placingOrder} className="h-11 w-full rounded-xl bg-emerald-700 font-semibold disabled:opacity-50">{placingOrder ? "Placing order…" : "Place order"}</button>
                <p className="text-[11px] text-zinc-500">Items will be added to your bill only after staff approval.</p>
              </section>
            )}
            {customer.snacks?.length > 0 && (
              <section className="rounded-xl border border-white/10 bg-[#151515] p-4 space-y-2">
                <h2 className="font-semibold">Your orders</h2>
                {customer.snacks.map((item) => (
                  <div key={item.line_id} className="flex justify-between gap-3 text-sm">
                    <span className="min-w-0"><span className="block">{item.name} × {item.quantity}</span><span className="text-xs text-zinc-500">₹{Number(item.subtotal || 0).toFixed(2)}</span></span>
                    <span className={`text-right ${item.approval_status === "rejected" ? "text-red-300" : item.approval_status === "pending_approval" ? "text-amber-300" : "text-zinc-400"}`}>{getSnackStatus(item)}</span>
                  </div>
                ))}
              </section>
            )}
          </>
        )}
        {notice && <p role="status" className="rounded-lg bg-white/5 p-3 text-sm text-zinc-300">{notice}</p>}
        <p className="text-center text-[11px] text-zinc-600">Table information refreshes automatically. Your QR only opens this table.</p>
      </div>
    </main>
  );
}
