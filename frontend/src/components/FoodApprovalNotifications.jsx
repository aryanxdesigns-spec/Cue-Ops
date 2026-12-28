import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BellRing, Check, X, Clock3, ClipboardList, Eye } from "lucide-react";
import api, { inr } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { toast } from "sonner";

export default function FoodApprovalNotifications() {
  const { can, user } = useAuth();
  const canReceive = can("view_food_orders");
  const canDecide = can("food_orders_complete");
  const storageKey = `cueops_dismissed_food_approvals:${user?.id || user?.email || "current-user"}`;
  const [pending, setPending] = useState([]);
  const [busy, setBusy] = useState(false);
  const [hiddenIds, setHiddenIds] = useState(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [listOpen, setListOpen] = useState(false);
  // null means the first response is a baseline, not a new arrival.
  const previousPendingKeysRef = useRef(null);
  const requestInFlightRef = useRef(false);
  const reminderCountsRef = useRef({});
  const reminderTimersRef = useRef({});

  const playReminderSound = () => {
    try {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      const context = new AudioContext();
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(740, context.currentTime);
      gain.gain.setValueAtTime(0.12, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.35);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + 0.35);
      oscillator.onended = () => context.close();
    } catch (error) {
      console.warn("Food reminder sound unavailable", error);
    }
  };

  useEffect(() => () => {
    Object.values(reminderTimersRef.current).forEach((timer) => window.clearTimeout(timer));
    reminderTimersRef.current = {};
  }, []);

  // Restore the logged-in user's dismissed requests when the account changes.
  useEffect(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      setHiddenIds(saved ? JSON.parse(saved) : []);
    } catch {
      setHiddenIds([]);
    }
  }, [storageKey]);

  const saveHiddenIds = useCallback((next) => {
    setHiddenIds(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // The in-memory state still works if browser storage is unavailable.
    }
  }, [storageKey]);

  const load = useCallback(async () => {
    if (!canReceive || !canDecide || requestInFlightRef.current) return;
    requestInFlightRef.current = true;
    try {
      const { data } = await api.get("/sessions/food-approvals/pending");
      const rows = Array.isArray(data) ? data : [];
      const currentKeys = new Set(rows.map((item) => `${item.session_id}:${item.line_id}`));
      const previousKeys = previousPendingKeysRef.current;

      // First arrival is intentionally quiet. Sound is reserved for reminders
      // after staff explicitly chooses "Dismiss for now".
      previousPendingKeysRef.current = currentKeys;
      setPending(rows);
      // Remove stale dismissals after a request is accepted/rejected or otherwise disappears.
      const activeKeys = new Set(rows.map((item) => `${item.session_id}:${item.line_id}`));
      setHiddenIds((previous) => {
        const next = previous.filter((key) => activeKeys.has(key));
        if (next.length !== previous.length) {
          try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* optional persistence */ }
        }
        return next;
      });
    } catch (error) {
      console.warn("Food approval notifications unavailable", error);
    } finally {
      requestInFlightRef.current = false;
    }
  }, [canReceive, canDecide, storageKey]);

  useEffect(() => {
    if (!canReceive || !canDecide) return undefined;
    load();
    const refresh = () => {
      if (document.visibilityState === "visible") load();
    };
    const timer = window.setInterval(refresh, 8000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [canReceive, canDecide, load]);

  const visible = useMemo(
    () => pending.filter((item) => !hiddenIds.includes(`${item.session_id}:${item.line_id}`)),
    [pending, hiddenIds],
  );
  const current = visible[0];

  const dismiss = (item) => {
    const key = `${item.session_id}:${item.line_id}`;
    if (!hiddenIds.includes(key)) saveHiddenIds([...hiddenIds, key]);
    const remindersAlreadySent = reminderCountsRef.current[key] || 0;
    if (reminderTimersRef.current[key]) window.clearTimeout(reminderTimersRef.current[key]);
    if (remindersAlreadySent >= 3) return; // initial popup + maximum 3 reminders
    reminderTimersRef.current[key] = window.setTimeout(() => {
      delete reminderTimersRef.current[key];
      reminderCountsRef.current[key] = remindersAlreadySent + 1;
      setHiddenIds((previous) => {
        const next = previous.filter((id) => id !== key);
        try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* optional */ }
        return next;
      });
      playReminderSound();
    }, 10000);
  };

  const review = (item) => {
    const key = `${item.session_id}:${item.line_id}`;
    saveHiddenIds(hiddenIds.filter((id) => id !== key));
    setListOpen(false);
  };

  const decide = async (decision) => {
    if (!current || busy) return;
    setBusy(true);
    try {
      await api.patch(
        `/sessions/${encodeURIComponent(current.session_id)}/snacks/${encodeURIComponent(current.line_id)}/approval`,
        { decision },
      );
      setPending((rows) => rows.filter((item) => !(item.session_id === current.session_id && item.line_id === current.line_id)));
      const currentKey = `${current.session_id}:${current.line_id}`;
      if (reminderTimersRef.current[currentKey]) window.clearTimeout(reminderTimersRef.current[currentKey]);
      delete reminderTimersRef.current[currentKey];
      delete reminderCountsRef.current[currentKey];
      saveHiddenIds(hiddenIds.filter((id) => id !== currentKey));
      toast.success(decision === "accept" ? "Food order accepted · sent to preparation" : "Food order rejected · stock restored");
    } catch (error) {
      toast.error(typeof error.response?.data?.detail === "string" ? error.response.data.detail : "Unable to update food request");
      await load();
    } finally {
      setBusy(false);
    }
  };

  if (!canReceive || !canDecide || pending.length === 0) return null;

  const currentKey = current ? `${current.session_id}:${current.line_id}` : "";

  return (
    <>
      {/* Persistent access point: dismissed requests stay available here. */}
      <div className="fixed bottom-4 right-4 z-[90]">
        <button
          type="button"
          onClick={() => setListOpen((open) => !open)}
          className="flex items-center gap-2 rounded-full border border-amber-500/40 bg-[var(--surface-card)] px-4 py-3 text-sm font-semibold text-theme-primary shadow-xl hover:border-amber-400"
          aria-expanded={listOpen}
          aria-label="Open pending food approvals"
        >
          <ClipboardList className="h-4 w-4 text-amber-400" />
          Pending food approvals
          <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs text-amber-300">{pending.length}</span>
        </button>
        {listOpen && (
          <section className="absolute bottom-14 right-0 w-[min(92vw,360px)] overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-card)] text-theme-primary shadow-2xl" aria-label="Pending food approvals list">
            <header className="flex items-center justify-between border-b border-[var(--border-default)] px-4 py-3">
              <div className="font-semibold">Pending approvals</div>
              <button type="button" onClick={() => setListOpen(false)} className="rounded-lg p-1 text-theme-muted hover:bg-[var(--surface-hover)]" aria-label="Close pending approvals"><X className="h-4 w-4" /></button>
            </header>
            <div className="max-h-[55vh] space-y-2 overflow-y-auto p-3">
              {pending.map((item) => {
                const itemKey = `${item.session_id}:${item.line_id}`;
                const dismissed = hiddenIds.includes(itemKey);
                return (
                  <article key={itemKey} className="rounded-xl border border-[var(--border-default)] bg-[var(--surface-input)] p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold">{item.name} <span className="text-theme-muted">×{item.quantity}</span></div>
                        <div className="mt-1 text-xs text-theme-secondary">Table {item.table_number} · {item.customer_name || "Customer"}</div>
                      </div>
                      <div className="shrink-0 text-sm font-semibold">{inr(item.subtotal)}</div>
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className={`text-[11px] ${dismissed ? "text-theme-muted" : "text-amber-300"}`}>{dismissed ? "Dismissed · still pending" : "Awaiting your decision"}</span>
                      <button type="button" onClick={() => review(item)} className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-default)] px-2.5 py-1.5 text-xs font-semibold hover:bg-[var(--surface-hover)]"><Eye className="h-3.5 w-3.5" /> Review</button>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        )}
      </div>

      {current && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4" role="presentation">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="food-approval-title"
            className="w-full max-w-md rounded-2xl border border-amber-500/40 bg-[var(--surface-card)] text-theme-primary shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-[var(--border-default)] bg-amber-500/10">
              <div className="flex items-center gap-2 text-amber-300">
                <BellRing className="h-5 w-5" />
                <span className="text-xs font-bold uppercase tracking-wider">Food approval required</span>
              </div>
              <span className="rounded-full bg-amber-500/15 px-2 py-1 text-[10px] font-semibold text-amber-300">New request</span>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <h2 id="food-approval-title" className="text-2xl font-bold">Table {current.table_number}</h2>
                <p className="text-sm text-theme-secondary">{current.table_name} · {current.customer_name}</p>
              </div>
              <div className="rounded-xl border border-[var(--border-default)] bg-[var(--surface-input)] p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-semibold text-lg">{current.name}</div>
                    <div className="text-xs text-theme-muted mt-1">{current.preparation_station || "Kitchen"} · Quantity / plates: {current.quantity}</div>
                  </div>
                  <div className="font-mono font-semibold">{inr(current.subtotal)}</div>
                </div>
                <div className="mt-3 flex items-center gap-1.5 text-xs text-theme-muted">
                  <Clock3 className="h-3.5 w-3.5" />
                  Added {current.created_at ? new Date(current.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "just now"}
                </div>
              </div>
              <p className="text-xs text-theme-muted">Accepting sends this item to the kitchen and adds its amount to the table bill. Rejecting excludes it from the bill and restores its stock.</p>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" disabled={busy} onClick={() => decide("accept")} className="h-11 rounded-xl bg-green-700 hover:bg-green-800 disabled:opacity-50 text-white text-sm font-bold flex items-center justify-center gap-2">
                  <Check className="h-4 w-4" /> {busy ? "Saving…" : "Accept"}
                </button>
                <button type="button" disabled={busy} onClick={() => decide("reject")} className="h-11 rounded-xl bg-red-700 hover:bg-red-800 disabled:opacity-50 text-white text-sm font-bold flex items-center justify-center gap-2">
                  <X className="h-4 w-4" /> Reject
                </button>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => dismiss(current)}
                className="w-full h-9 rounded-lg border border-[var(--border-default)] text-xs font-semibold text-theme-secondary hover:bg-[var(--surface-hover)] disabled:opacity-50"
              >
                Dismiss for now
              </button>
              {visible.length > 1 && <div className="text-center text-[11px] text-theme-muted">{visible.length - 1} more request(s) waiting</div>}
            </div>
          </section>
        </div>
      )}
    </>
  );
}
