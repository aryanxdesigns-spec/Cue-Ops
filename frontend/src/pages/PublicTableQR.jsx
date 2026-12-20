import React, { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { API } from "@/lib/api";
import { LockKeyhole, RefreshCw, ShoppingBag } from "lucide-react";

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
  const [table, setTable] = useState(null);
  const [timerSnapshot, setTimerSnapshot] = useState(null);
  const [clockNow, setClockNow] = useState(Date.now());
  const [error, setError] = useState("");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [customerToken, setCustomerToken] = useState("");
  const [customer, setCustomer] = useState(null);
  const [menu, setMenu] = useState([]);
  const [notice, setNotice] = useState("");
  const [addingSnackId, setAddingSnackId] = useState("");

  const loadStatus = useCallback(async () => {
    try {
      const response = await fetch(`${API}/public/table-qr/${encodeURIComponent(token)}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || "This table QR is unavailable");
      setTable(data);
      setTimerSnapshot({
        duration: data.session_duration_seconds,
        remaining: data.time_left_seconds,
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
    const timer = window.setInterval(loadStatus, 15000);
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
      (isTimerRunning ? Math.floor((clockNow - timerSnapshot.receivedAt) / 1000) : 0));
  const timerRemainingSeconds = timerSnapshot?.remaining == null
    ? null
    : Math.max(0, Math.floor(Number(timerSnapshot.remaining) || 0) -
      (isTimerRunning ? Math.floor((clockNow - timerSnapshot.receivedAt) / 1000) : 0));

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

  const refreshCustomer = useCallback(async (accessToken, silent = false) => {
    if (!accessToken) return;
    try {
      const response = await fetch(`${API}/public/table-customer/me`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || "Unable to refresh session");
      setCustomer(data);
      if (!silent) setNotice("");
    } catch (e) {
      if (!silent) setNotice(e.message || "Unable to refresh your order");
    }
  }, []);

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
        if (!response.ok) throw new Error(data.detail || "Unable to refresh session");
        if (active) setCustomer(data);
      } catch (e) {
        if (active && e.message) setNotice(e.message);
      } finally {
        refreshing = false;
      }
    };

    const timer = window.setInterval(refresh, 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [customerToken]);

  const verifyPin = async (event) => {
    event.preventDefault();
    if (pin.length !== 6) return;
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
      const accessToken = data.access_token;
      const authHeaders = { Authorization: `Bearer ${accessToken}` };
      const [sessionResponse, menuResponse] = await Promise.all([
        fetch(`${API}/public/table-customer/me`, { headers: authHeaders }),
        fetch(`${API}/public/table-customer/menu`, { headers: authHeaders }),
      ]);
      const sessionData = await sessionResponse.json();
      const menuData = await menuResponse.json();
      if (!sessionResponse.ok) throw new Error(sessionData.detail || "Unable to load session");
      if (!menuResponse.ok) throw new Error(menuData.detail || "Unable to load menu");
      setCustomerToken(accessToken);
      setCustomer(sessionData);
      setMenu(Array.isArray(menuData) ? menuData : []);
    } catch (e) {
      setNotice(e.message || "PIN verification failed");
    } finally {
      setBusy(false);
    }
  };

  const addSnack = async (item) => {
    if (addingSnackId) return;
    setAddingSnackId(item.id);
    setNotice("");
    try {
      await customerRequest("snacks", {
        method: "POST",
        body: JSON.stringify({ snack_id: item.id, quantity: 1 }),
      });
      await refreshCustomer(customerToken, true);
      setNotice(`${item.name} added to your table order.`);
    } catch (e) {
      setNotice(e.message || "Unable to add item");
    } finally {
      setAddingSnackId("");
    }
  };

  if (error) return <main className="min-h-screen bg-[#0b0b0b] text-white flex items-center justify-center p-6"><div className="max-w-sm text-center"><h1 className="text-xl font-bold">Table QR unavailable</h1><p className="mt-2 text-sm text-zinc-400">{error}</p></div></main>;
  if (!table) return <main className="min-h-screen bg-[#0b0b0b] text-white flex items-center justify-center"><RefreshCw className="animate-spin" /></main>;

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
            <p className="mt-2 text-sm text-zinc-400">Enter the six-digit PIN given to you by the staff to view your bill and order snacks.</p>
            <form onSubmit={verifyPin} className="mt-4 space-y-3">
              <input
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="Enter 6-digit PIN"
                className="h-12 w-full rounded-xl border border-white/15 bg-black px-4 text-center text-xl tracking-[0.5em] outline-none focus:border-emerald-500"
              />
              <button disabled={busy || pin.length !== 6 || table.status !== "running"} className="h-12 w-full rounded-xl bg-emerald-700 font-semibold disabled:opacity-40">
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
            <section className="space-y-3">
              <h2 className="font-semibold">Order snacks</h2>
              {menu.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#151515] p-3">
                  <div><div className="font-medium">{item.name}</div><div className="text-sm text-zinc-400">₹{Number(item.price || 0).toFixed(2)}</div></div>
                  <button disabled={!!addingSnackId} onClick={() => addSnack(item)} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold disabled:opacity-50">
                    {addingSnackId === item.id ? "Adding..." : "Add"}
                  </button>
                </div>
              ))}
              {menu.length === 0 && <p className="text-sm text-zinc-500">No snacks are currently available.</p>}
            </section>
            {customer.snacks?.length > 0 && (
              <section className="rounded-xl border border-white/10 bg-[#151515] p-4 space-y-2">
                <h2 className="font-semibold">Your orders</h2>
                {customer.snacks.map((item) => (
                  <div key={item.line_id} className="flex justify-between gap-3 text-sm">
                    <span>{item.name} × {item.quantity}</span>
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
