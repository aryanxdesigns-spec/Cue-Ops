import { useTranslation } from "react-i18next";
import i18n from "@/i18n";
import { useEffect, useRef, useState } from "react";
import api, { API, inr, formatApiErrorDetail } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  Plus,
  Search,
  Pencil,
  Trash2,
  Circle,
  X,
  Clock,
  Play,
  CheckCircle2,
  ChevronDown,
  QrCode,
  Copy,
  Download,
} from "lucide-react";
import { toast } from "sonner";
import { useNavigate, useSearchParams } from "react-router-dom";
import PageSkeleton from "@/components/states/PageSkeleton";
import PageState from "@/components/states/PageState";

const STATUS_STYLES = {
  available: "bg-green-500/10 text-green-400 border-green-500/30",
  running: "bg-amber-500/10 text-amber-400 border-amber-500/30",
  reserved: "bg-blue-500/10 text-blue-400 border-blue-500/30",
  maintenance: "bg-red-500/10 text-red-400 border-red-500/30",
};

function useTimer() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

function elapsed(session) {
  if (session.game_timer_enabled) {
    const fmt = (value) => {
      const seconds = Math.max(0, Math.floor(value || 0));
      const h = Math.floor(seconds / 3600);
      const m = Math.floor((seconds % 3600) / 60);
      const sec = seconds % 60;
      return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
    };
    if (session.timer_mode === "awaiting_decision") return "00:00:00";
    if (session.timer_mode === "countdown") {
      const elapsed = !session.is_paused && session.timer_started_at
        ? (Date.now() - new Date(session.timer_started_at).getTime()) / 1000
        : 0;
      return fmt(Math.max(0, Number(session.timer_remaining_seconds || 0) - elapsed));
    }
    if (session.timer_mode === "countup") {
      const seconds = (session.game_billing_segments || [])
        .filter((x) => x.kind === "countup")
        .reduce((sum, x) => sum + Number(x.elapsed_seconds || 0) + (!session.is_paused && x.started_at ? Math.max(0, (Date.now() - new Date(x.started_at).getTime()) / 1000) : 0), 0);
      return fmt(seconds);
    }
  }
  const startMs = new Date(session.start_time).getTime();

  let pausedSeconds = Number(session.paused_seconds || 0);

  if (session.is_paused && session.pause_started_at) {
    pausedSeconds +=
      (Date.now() - new Date(session.pause_started_at).getTime()) / 1000;
  }

  const seconds = Math.max(
    0,
    Math.floor((Date.now() - startMs) / 1000 - pausedSeconds),
  );

  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const sec = seconds % 60;

  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

function countdownColor(session) {
  if (!session) return null;
  let total = 0;
  let remaining = 0;
  if (session.billing_type === "membership" && session.membership_state) {
    total = Number(session.membership_state.daily_minutes || 0) * 60;
    const liveElapsed = !session.is_paused && session.membership_state.as_of
      ? Math.max(0, (Date.now() - new Date(session.membership_state.as_of).getTime()) / 1000) : 0;
    remaining = Math.max(0, Number(session.membership_state.remaining_seconds_today || 0) - liveElapsed);
  } else if (session.timer_mode === "countdown") {
    const segs = session.game_billing_segments || [];
    const last = [...segs].reverse().find((x) => x.kind === "fixed");
    total = Number(last?.duration_seconds || Number(last?.duration_minutes || 0) * 60);
    const liveElapsed = !session.is_paused && session.timer_started_at
      ? Math.max(0, (Date.now() - new Date(session.timer_started_at).getTime()) / 1000) : 0;
    remaining = Math.max(0, Number(session.timer_remaining_seconds || 0) - liveElapsed);
  } else return null;
  if (!total) return null;
  const elapsedSeconds = Math.max(0, total - remaining);
  const progress = Math.min(1, elapsedSeconds / total);
  if (progress < 0.25) return { border: "border-green-500/70", shadow: "shadow-[0_0_22px_rgba(34,197,94,0.14)]", panel: "bg-green-500/5", text: "text-green-300" };
  if (progress < 0.5) return { border: "border-yellow-400/70", shadow: "shadow-[0_0_22px_rgba(250,204,21,0.14)]", panel: "bg-yellow-500/5", text: "text-yellow-300" };
  if (progress < 0.75) return { border: "border-orange-500/70", shadow: "shadow-[0_0_22px_rgba(249,115,22,0.14)]", panel: "bg-orange-500/5", text: "text-orange-300" };
  return { border: "border-red-500/70", shadow: "shadow-[0_0_22px_rgba(239,68,68,0.16)]", panel: "bg-red-500/5", text: "text-red-300" };
}


function normalizeGameKey(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
}

export default function Tables() {
  useTranslation();
  const { can, moduleEnabled } = useAuth();
  const bookingsEnabled = moduleEnabled("bookings");
  const membershipsEnabled = moduleEnabled("memberships");
  const navigate = useNavigate();
  const canCreateTable = can("tables_create");
  const canEditTable = can("tables_edit");
  const canDeleteTable = can("tables_delete");
  const canCreatePS5Station = can("tables_create");
  const canEditPS5Station = can("tables_edit");
  const canDeletePS5Station = can("tables_delete");
  const [tables, setTables] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const hasLoadedRef = useRef(false);
  const liveRefreshRef = useRef(false);
  const [pricing, setPricing] = useState(null);
  const [managedGames, setManagedGames] = useState([]);
  const [tableTypes, setTableTypes] = useState([]);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [gameFilter, setGameFilter] = useState("all");
  const [searchParams, setSearchParams] = useSearchParams();
  const foodOrderId = searchParams.get("food_order");
  const canStartSession = foodOrderId
    ? can("food_orders_start_table")
    : can("sessions_start");
  const [modal, setModal] = useState(null); // regular table create/edit
  const [ps5Modal, setPs5Modal] = useState(null);
  const [startModal, setStartModal] = useState(null); // table object
  const [qrTable, setQrTable] = useState(null);
  const [clubName, setClubName] = useState("");
  const [qrPaperSize, setQrPaperSize] = useState("A6");
  const [qrPrintDetails, setQrPrintDetails] = useState(["club", "table", "number", "games"]);
  useTimer();

  // The table list does not include tenant-level club metadata. Fetch it from
  // the authenticated club profile endpoint so QR exports can show the real name.
  useEffect(() => {
    let active = true;
    api.get("/club/me")
      .then(({ data }) => {
        if (!active) return;
        const name = data?.club_name || data?.club?.name || data?.name || "";
        setClubName(String(name).trim());
      })
      .catch((error) => {
        console.warn("Could not load club name for QR printing:", error);
      });
    return () => { active = false; };
  }, []);

  const qrClubName = String(
    qrTable?.club_name || qrTable?.club?.name || qrTable?.clubName ||
    qrTable?.business_name || clubName || ""
  ).trim();

  // Dashboard shortcuts open this page with the relevant inventory pre-filtered.
  useEffect(() => {
    const requestedType = searchParams.get("type");
    if (requestedType === "tables") setGameFilter("all");
    else if (requestedType === "ps5") setGameFilter("ps5");
    else if (requestedType) setGameFilter(normalizeGameKey(requestedType));
  }, [searchParams]);

  // A failed background refresh must not replace already-rendered table data.
  // Only the first load exposes a full-page error state with a retry action.
  const load = async () => {
    try {
      const [t, s, p, tt, gm] = await Promise.all([
        api.get("/tables"),
        api.get("/sessions/active"),
        api.get("/settings/game-pricing").catch(() => ({ data: null })),
        api.get("/table-types").catch(() => ({ data: [] })),
        api.get("/games").catch(() => ({ data: [] })),
      ]);

      setTables(Array.isArray(t.data) ? t.data : []);
      setSessions(Array.isArray(s.data) ? s.data : []);
      if (p.data) setPricing(p.data);
      setTableTypes(Array.isArray(tt.data) ? tt.data.filter((x) => x.status === "active") : []);
      setManagedGames(Array.isArray(gm.data) ? gm.data.filter((x) => x.status === "active") : []);
      hasLoadedRef.current = true;
      setLoadError(false);
      return true;
    } catch (error) {
      console.error("Tables load failed:", error);
      if (!hasLoadedRef.current) setLoadError(true);
      return false;
    } finally {
      setIsLoading(false);
    }
  };

  const refreshLiveData = async () => {
    if (liveRefreshRef.current || document.visibilityState !== "visible") return;
    liveRefreshRef.current = true;
    try {
      const [t, s] = await Promise.all([
        api.get("/tables"),
        api.get("/sessions/active"),
      ]);
      setTables(Array.isArray(t.data) ? t.data : []);
      setSessions(Array.isArray(s.data) ? s.data : []);
    } catch (error) {
      // Keep the last successful data during transient background failures.
      console.warn("Tables live refresh failed:", error);
    } finally {
      liveRefreshRef.current = false;
    }
  };

  const retryLoad = async () => {
    if (!hasLoadedRef.current) setIsLoading(true);
    await load();
  };

  useEffect(() => {
    load().catch((error) => console.error("Tables initial load failed:", error));
    const refresh = () => refreshLiveData();
    const timer = window.setInterval(refresh, 10000);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  const sessionFor = (tableId) => sessions.find((s) => s.table_id === tableId);

  const filtered = tables.filter((t) => {
    const matchSearch =
      !search ||
      `${t.table_number} ${t.table_name}`
        .toLowerCase()
        .includes(search.toLowerCase());
    const matchFilter = filter === "all" || t.status === filter;
    const tableType = tableTypes.find((type) => type.id === t.table_type_id);
    const supportedGames = Array.isArray(t.supported_games) && t.supported_games.length
      ? t.supported_games
      : Array.isArray(tableType?.supported_games) && tableType.supported_games.length
        ? tableType.supported_games
        : [t.game_type || (t.table_size === "ps5" ? "ps5" : "")];
    const availableGameKeys = supportedGames.map(normalizeGameKey).filter(Boolean);
    const matchGame = gameFilter === "all" || availableGameKeys.includes(gameFilter);
    return matchSearch && matchFilter && matchGame;
  });

  // Keep active sessions and free tables in separate visual groups.
  const runningTables = filtered.filter((t) => t.status === "running");
  const availableTables = filtered.filter((t) => t.status === "available");
  const otherTables = filtered.filter((t) => !["running", "available"].includes(t.status));

  const save = async (form) => {
    if (modal?.edit ? !canEditTable : !canCreateTable) return;
    try {
      if (modal?.edit) {
        await api.put(`/tables/${modal.edit.id}`, {
          table_number: form.table_number.trim(),
          table_name: form.table_name.trim(),
          table_size: form.table_size || (["pool", "mini_snooker"].includes(form.game_type) ? "small" : "large"),
          ...(form.table_type_id ? { table_type_id: form.table_type_id } : {}),
          status: form.status || "available",
        });
        toast.success("Table updated");
      } else {
        await api.post("/tables", {
          table_number: form.table_number.trim(),
          table_name: form.table_name.trim(),
          table_size: form.table_size || "large",
          table_type_id: form.table_type_id || undefined,
          status: form.status || "available",
        });
        toast.success("Table added");
      }
      setModal(null);
      load();
    } catch (e) {
      toast.error(formatApiErrorDetail(e.response?.data?.detail));
    }
  };

  const savePS5Station = async (form) => {
    if (form.id ? !canEditPS5Station : !canCreatePS5Station) return;
    try {
      const payload = {
        table_number: form.table_number.trim(),
        table_name: form.table_name.trim(),
      };

      // Do not send a status change while this station has an active session.
      if (!form.active_session) payload.status = form.status;

      if (form.id) {
        await api.put(`/ps5-stations/${form.id}`, payload);
        toast.success("PS5 station updated");
      } else {
        payload.status = form.status;
        await api.post("/ps5-stations", payload);
        toast.success("PS5 station added");
      }

      setPs5Modal(null);
      await load();
    } catch (e) {
      toast.error(formatApiErrorDetail(e.response?.data?.detail));
    }
  };

  const remove = async (id) => {
    if (!canDeleteTable) return;
    if (!window.confirm("Delete this table?")) return;
    try {
      await api.delete(`/tables/${id}`);
      toast.success("Deleted");
      load();
    } catch (e) {
      toast.error(formatApiErrorDetail(e.response?.data?.detail));
    }
  };

  const removePS5Station = async (id) => {
    if (!canDeletePS5Station) return;
    if (!window.confirm("Delete this PS5 station?")) return;
    try {
      await api.delete(`/tables/${id}`);
      toast.success("PS5 station deleted");
      await load();
    } catch (e) {
      toast.error(formatApiErrorDetail(e.response?.data?.detail));
    }
  };

  const startSession = async (form) => {
    if (!canStartSession) return;
    try {
      let happyHoursDecision = "none";
      const selectedGame = String(form.game_type || "").toLowerCase();
      if (form.billing_type !== "membership" && selectedGame !== "ps5") {
        const eligibility = await api.post("/happy-hours/eligibility", { game_type: selectedGame });
        if (eligibility.data?.eligible && eligibility.data?.package) {
          const pkg = eligibility.data.package;
          const discountLabel = pkg.discount_type === "percent"
            ? `${pkg.discount_value}% off table charges`
            : `₹${pkg.discount_value} off table charges`;
          happyHoursDecision = window.confirm(
            `Happy Hours is active: ${pkg.name}\n${discountLabel}\n\nApply this discount to the entire session?\nChoose Cancel to start without the discount.`
          ) ? "apply" : "skip";
        }
      }
      let data;

      if (foodOrderId) {
        const response = await api.post(
          `/food-orders/${foodOrderId}/start-table`,
          {
            table_id: startModal.id,
            customer_name: form.customer_name || "",
            customer_phone: form.customer_phone || "",
            player_names: form.player_names || [],
            player_count: Number(form.player_count || 2),
            rd_selected: Boolean(form.rd_selected),
            duration_minutes: Number(form.duration_minutes || 30),
            game_type: form.game_type,
            billing_mode: membershipsEnabled && form.billing_type === "membership" ? null : (form.billing_mode || null),
            billing_type: membershipsEnabled && form.billing_type === "membership" ? "membership" : "normal",
            membership_id: membershipsEnabled && form.billing_type === "membership" ? form.membership_id : null,
            happy_hours_decision: happyHoursDecision,
          },
        );

        data = response.data;

        toast.success(`Table ${data.table_number} started with food order`, {
          description: data.qr_access_pin
            ? `Customer QR PIN: ${data.qr_access_pin} — share this verbally with the customer.`
            : undefined,
          duration: 15000,
        });
      } else {
        const response = await api.post("/sessions/start", {
          table_id: startModal.id,
          customer_name: form.customer_name,
          customer_phone: form.customer_phone || "",
          player_names: form.player_names || [],
          game_type: form.game_type,
          billing_mode: membershipsEnabled && form.billing_type === "membership" ? null : (form.billing_mode || null),
          billing_type: membershipsEnabled && form.billing_type === "membership" ? "membership" : "normal",
          membership_id: membershipsEnabled && form.billing_type === "membership" ? form.membership_id : null,
          player_count: Number(form.player_count || (form.billing_type === "membership" ? 1 : 2)),
          rd_selected: Boolean(form.rd_selected),
          duration_minutes: Number(form.duration_minutes || 30),
          happy_hours_decision: happyHoursDecision,
        });

        data = response.data;

        toast.success(`Session started on ${data.table_number}`, {
          description: data.qr_access_pin
            ? `Customer QR PIN: ${data.qr_access_pin} — share this verbally with the customer.`
            : undefined,
          duration: 15000,
        });
      }

      setStartModal(null);
      navigate("/sessions");
    } catch (e) {
      toast.error(formatApiErrorDetail(e.response?.data?.detail));
    }
  };

  const renderTableCards = (items) =>
          items.map((t) => {
            const active = sessionFor(t.id);
            const isPaused = active?.is_paused === true;
            const isRunning = active && !isPaused;
            const timerColor = active ? countdownColor(active) : null;
            return (
              <div
                key={t.id}
                data-testid={`table-card-${t.table_number}`}
                className={`relative self-start h-auto min-h-0 overflow-hidden rounded-xl bg-[var(--surface-card)] border p-4 flex flex-col transition-all ${t.status === "running" ? `${timerColor?.border || "border-amber-500/40"} ${timerColor?.shadow || "shadow-[0_0_24px_rgba(245,158,11,0.12)]"}` : "border-[var(--border-default)] hover:border-green-700/40"}`}
              >
                <div className="flex flex-col items-start gap-1.5">
                  <div className="w-full flex items-start justify-between gap-3">
                    <div className="text-2xl font-bold font-mono leading-tight">
                      {t.table_number}
                    </div>
                    <span
                      className={`shrink-0 px-3 py-1 rounded-full text-xs uppercase font-bold tracking-wider border ${
                        isPaused
                          ? "bg-amber-500/10 text-amber-400 border-amber-500/30"
                          : STATUS_STYLES[t.status] || "bg-gray-500/10 text-gray-400 border-gray-500/30"
                      }`}
                    >
                      {isPaused ? "paused" : t.status}
                    </span>
                  </div>
                  <div className="w-full text-xs uppercase tracking-[0.2em] text-theme-subtle font-bold leading-snug line-clamp-2">
                    {t.table_name} · {t.game_type === "ps5" ? "PS5 Station" : `${t.table_type_name || (t.table_size === "medium" ? "Medium" : t.table_size === "small" ? "Small" : "Large")} Table`}
                  </div>
                </div>
                {isRunning ? (
                  <div className={`mt-2 p-2 rounded-lg ${timerColor?.panel || "bg-amber-500/5"} border ${timerColor?.border || "border-amber-500/20"}`}>
                    <div className={`flex items-center gap-2 text-[11px] ${timerColor?.text || "text-amber-300/80"}`}>
                      <Clock className="w-3.5 h-3.5 pulse-dot" /> RUNNING
                    </div>
                    <div className={`text-lg font-mono font-bold mt-0.5 ${timerColor?.text || "text-amber-300"}`}>
                      {elapsed(active)}
                    </div>
                    {(active.player_names?.some(Boolean) || active.customer_name) && (
                      <div className="text-xs text-theme-muted mt-1 line-clamp-2">
                        {active.player_names?.some(Boolean)
                          ? active.player_names.filter(Boolean).join(", ")
                          : active.customer_name}
                      </div>
                    )}
                  </div>
                ) : isPaused ? (
                  <div className={`mt-2 p-2 rounded-lg ${timerColor?.panel || "bg-amber-500/5"} border ${timerColor?.border || "border-amber-500/20"}`}>
                    <div className={`flex items-center gap-2 text-[11px] ${timerColor?.text || "text-amber-300/80"}`}>
                      <Clock className="w-3.5 h-3.5" /> PAUSED
                    </div>

                    <div className="text-sm text-theme-muted mt-1">
                      {active.current_frame
                        ? "Frame paused"
                        : "No frame running"}
                    </div>
                  </div>
                ) : null}
                <div className={`${active ? "mt-auto pt-3" : "mt-3"} flex w-full min-w-0 items-center gap-2`}>
                  {t.qr_public_token && can("view_qr") && (
                    <button
                      type="button"
                      data-testid={`table-qr-${t.table_number}`}
                      onClick={() => setQrTable(t)}
                      title="Show table QR"
                      aria-label={`Show QR for ${t.table_number}`}
                      className="h-9 w-9 shrink-0 rounded-lg bg-[var(--surface-hover)] border border-[var(--border-default)] text-theme-secondary hover:text-green-400 flex items-center justify-center"
                    >
                      <QrCode className="w-4 h-4" />
                    </button>
                  )}
                  {t.status === "available" && canStartSession && (
                    <button
                      data-testid={`start-session-${t.table_number}`}
                      onClick={() => setStartModal(t)}
                      className="h-9 min-w-[104px] min-h-9 flex-1 shrink-0 whitespace-nowrap rounded-lg bg-green-700 px-3 hover:bg-green-800 text-white text-sm font-semibold flex items-center justify-center gap-2"
                    >
                      <Play className="w-4 h-4" /> {i18n.t("tables.start")}
                    </button>
                  )}
                  {t.status === "running" && can("view_sessions") && (
                    <button
                      onClick={() => navigate("/sessions")}
                      className="h-9 min-w-[104px] flex-1 shrink-0 whitespace-nowrap rounded-lg bg-amber-600/20 border border-amber-500/40 px-2 text-amber-300 text-sm font-semibold"
                    >
                      {i18n.t("tables.viewSession")}
                    </button>
                  )}
                  {t.game_type === "ps5" ? (
                    <>
                      {canEditPS5Station && (
                        <button
                          data-testid={`edit-ps5-${t.table_number}`}
                          aria-label={`Edit PS5 station ${t.table_number}`}
                          onClick={() => setPs5Modal({
                            edit: t,
                            form: { ...t, active_session: Boolean(active) },
                          })}
                          className="h-9 w-9 shrink-0 rounded-lg bg-[var(--surface-hover)] border border-[var(--border-default)] text-theme-secondary hover:text-white flex items-center justify-center"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                      )}
                      {canDeletePS5Station && (
                        <button
                          data-testid={`delete-ps5-${t.table_number}`}
                          onClick={() => removePS5Station(t.id)}
                          className="h-9 w-9 shrink-0 rounded-lg bg-[var(--surface-hover)] border border-[var(--border-default)] text-theme-secondary hover:text-red-400 flex items-center justify-center"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      {canEditTable && (
                        <button
                          data-testid={`edit-table-${t.table_number}`}
                          onClick={() => setModal({ edit: t, form: t })}
                          className="h-9 w-9 shrink-0 rounded-lg bg-[var(--surface-hover)] border border-[var(--border-default)] text-theme-secondary hover:text-white flex items-center justify-center"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                      )}
                      {canDeleteTable && (
                        <button
                          data-testid={`delete-table-${t.table_number}`}
                          onClick={() => remove(t.id)}
                          className="h-9 w-9 shrink-0 rounded-lg bg-[var(--surface-hover)] border border-[var(--border-default)] text-theme-secondary hover:text-red-400 flex items-center justify-center"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          });

  if (isLoading && !hasLoadedRef.current) {
    return <PageSkeleton />;
  }

  if (loadError && !hasLoadedRef.current) {
    return (
      <PageState
        type="error"
        title="Tables unavailable"
        description="We couldn't load tables and active sessions. Check your connection and try again."
        onRetry={retryLoad}
        actionLabel="Retry"
      />
    );
  }

  const renderTableSection = (title, items, testId) => items.length > 0 && (
    <section className="space-y-2" data-testid={testId}>
      <div className="flex items-center gap-2 px-0.5">
        <h2 className="text-sm font-semibold tracking-wide text-theme-secondary">{title}</h2>
        <span className="text-xs tabular-nums text-theme-subtle">{items.length}</span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 items-start gap-3">
        {renderTableCards(items)}
      </div>
    </section>
  );

  return (
    <div className="cueops-page space-y-4" data-testid="tables-page">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">
            {i18n.t("tables.title")}
          </h1>
          <p className="text-theme-muted mt-2 text-sm">
            {tables.length} tables ·{" "}
            {tables.filter((t) => t.status === "available").length} available
          </p>
        </div>
        {canCreateTable && (
          <button
            data-testid="add-table-btn"
            onClick={() => setModal({ edit: null, form: { table_number: "", table_name: "", status: "available", table_type_id: tableTypes[0]?.id || "" } })}
            className="h-12 px-5 rounded-xl bg-green-700 hover:bg-green-800 text-white font-semibold flex items-center gap-2"
          >
            <Plus className="w-4 h-4" /> {i18n.t("tables.addTable")}
          </button>
        )}
      </div>

      <div className="flex items-center gap-2 border-b border-[var(--border-default)] pb-3">
        <button type="button" onClick={() => setGameFilter("all")} className={`px-4 py-2 rounded-lg text-sm font-semibold ${gameFilter !== "qr" ? "bg-green-700 text-white" : "text-theme-secondary hover:bg-[var(--surface-hover)]"}`}>Tables & Stations</button>
        {can("view_qr") && <button type="button" data-testid="tables-qr-tab" onClick={() => setGameFilter("qr")} className={`px-4 py-2 rounded-lg text-sm font-semibold flex items-center gap-2 ${gameFilter === "qr" ? "bg-green-700 text-white" : "text-theme-secondary hover:bg-[var(--surface-hover)]"}`}><QrCode className="w-4 h-4" /> QR Codes</button>}
      </div>
      {gameFilter === "qr" ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
          {tables.filter((t) => t.qr_public_token).map((t) => (
            <div key={t.id} className="rounded-xl border border-[var(--border-default)] bg-[var(--surface-card)] p-4 flex items-center gap-3">
              <div className="w-16 h-16 rounded-lg bg-white p-1 shrink-0"><img src={`${API}/public/table-qr/${encodeURIComponent(t.qr_public_token)}/qr.svg`} alt={`QR for ${t.table_name}`} className="w-full h-full" /></div>
              <div className="min-w-0 flex-1"><div className="font-semibold text-theme-primary">{t.table_name}</div><div className="text-xs text-theme-muted">{t.game_type === "ps5" ? "PS5 Station" : "Table"} · {t.table_number}</div><div className={`text-xs mt-1 ${t.qr_enabled === false ? "text-red-400" : "text-green-400"}`}>{t.qr_enabled === false ? "Disabled" : "Enabled"}</div></div>
              {can("view_qr") && <button type="button" onClick={() => setQrTable(t)} className="h-9 px-3 rounded-lg bg-[var(--surface-hover)] border border-[var(--border-default)] text-sm font-semibold">Manage</button>}
            </div>
          ))}
          {!tables.some((t) => t.qr_public_token) && <div className="col-span-full py-10 text-center text-sm text-theme-muted">No table QR codes found.</div>}
        </div>
      ) : null}
      {gameFilter !== "qr" && <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-theme-subtle" />
          <input
            data-testid="tables-search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={i18n.t("tables.search")}
            className="w-full h-11 pl-10 pr-4 rounded-lg bg-[var(--surface-input)] border border-[var(--border-default)] text-white placeholder:text-theme-subtle focus:outline-none focus:border-green-700"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          <label className="relative">
            <span className="sr-only">Filter by game</span>
            <select
              aria-label="Filter by game"
              data-testid="game-filter"
              value={gameFilter}
              onChange={(e) => setGameFilter(e.target.value)}
              className="h-11 min-w-[150px] appearance-none rounded-lg border border-[var(--border-default)] bg-[var(--surface-card)] pl-3 pr-9 text-sm font-medium text-white outline-none transition-colors focus:border-green-600"
            >
              <option value="all">All Games</option>
              {managedGames.map((game) => {
                const gameKey = normalizeGameKey(game.normalized_name || game.name);
                return gameKey ? <option key={game.id || gameKey} value={gameKey}>{game.name}</option> : null;
              })}
            </select>
            <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-theme-subtle" />
          </label>
          <label className="relative">
            <span className="sr-only">Filter by status</span>
            <select
              aria-label="Filter by status"
              data-testid="status-filter"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="h-11 min-w-[150px] appearance-none rounded-lg border border-[var(--border-default)] bg-[var(--surface-card)] pl-3 pr-9 text-sm font-medium capitalize text-white outline-none transition-colors focus:border-green-600"
            >
              <option value="all">{i18n.t("tables.allStatus")}</option>
              <option value="available">{i18n.t("tables.available")}</option>
              <option value="running">{i18n.t("tables.running")}</option>
              <option value="reserved">{i18n.t("tables.reserved")}</option>
              <option value="maintenance">{i18n.t("tables.maintenance")}</option>
            </select>
            <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-theme-subtle" />
          </label>
        </div>
      </div>}

      {gameFilter !== "qr" && (filtered.length === 0 ? (
        <div className="min-h-[280px] flex flex-col items-center justify-center text-center">
          <div className="w-16 h-16 rounded-2xl bg-[var(--surface-card)] border border-[var(--border-default)] flex items-center justify-center mb-4">
            <Circle className="w-7 h-7 text-theme-subtle" />
          </div>
          <div className="text-lg font-semibold text-theme-secondary">
            {search
              ? "No Tables Found"
              : filter === "all"
                ? "No Tables"
                : `No ${filter.charAt(0).toUpperCase() + filter.slice(1)} Tables`}
          </div>
          <div className="text-sm text-theme-subtle mt-2">
            {search
              ? "Try a different search."
              : `There are currently no tables in ${filter === "all" ? "the club" : "this category"}.`}
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {renderTableSection("Available", availableTables, "available-tables-section")}
          {renderTableSection("Running", runningTables, "running-tables-section")}
          {renderTableSection("Other Status", otherTables, "other-status-tables-section")}
        </div>
      ))}
      {modal && (modal.edit ? canEditTable : canCreateTable) && (
        <Modal
          title={modal.edit ? "Edit Table" : "Add Table"}
          onClose={() => setModal(null)}
        >
          <TableForm initial={modal.form} onSubmit={save} tableTypes={tableTypes} />
        </Modal>
      )}
      {ps5Modal?.edit && canEditPS5Station && (
        <Modal
          title={ps5Modal.edit ? "Edit PS5 Station" : "Add PS5 Station"}
          onClose={() => setPs5Modal(null)}
        >
          <PS5StationForm
            initial={ps5Modal.form}
            onSubmit={savePS5Station}
          />
        </Modal>
      )}
      {qrTable && (
        <Modal title={`Table QR · ${qrTable.table_number}`} onClose={() => setQrTable(null)}>
          <div className="space-y-4 text-center">
            <div className="rounded-xl bg-white p-4 mx-auto w-fit">
              <img
                src={`${API}/public/table-qr/${encodeURIComponent(qrTable.qr_public_token)}/qr.svg`}
                alt={`QR code for ${qrTable.table_name}`}
                className="w-56 h-56"
              />
            </div>
            <div className="text-sm font-semibold text-theme-primary">{qrTable.table_name}</div>
            <p className="text-xs text-theme-muted">Customers can scan to see this table's live status. Billing and food ordering require the session PIN.</p>
            {can("qr_download_print") && <div className="space-y-3 text-left">
              <div className="grid grid-cols-3 gap-2">
                {["A4", "A5", "A6"].map((size) => (
                  <button
                    key={size}
                    type="button"
                    aria-pressed={qrPaperSize === size}
                    onClick={() => setQrPaperSize(size)}
                    className={`h-10 rounded-lg border text-sm font-semibold transition-colors ${qrPaperSize === size ? "border-green-500 bg-green-700 text-white" : "border-[var(--border-default)] bg-[var(--surface-hover)] text-theme-secondary"}`}
                  >{size}</button>
                ))}
              </div>
              <div className="rounded-xl border border-[var(--border-default)] p-3 space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-theme-muted">Details on print / download</div>
                {[
                  { id: "club", label: "Club name" },
                  { id: "table", label: "Table name" },
                  { id: "number", label: "Table number" },
                  { id: "games", label: "Games played" },
                ].map((item) => (
                  <label key={item.id} className="flex items-center justify-between gap-3 text-sm text-theme-primary">
                    <span>{item.label}</span>
                    <input
                      type="checkbox"
                      checked={qrPrintDetails.includes(item.id)}
                      onChange={(event) => setQrPrintDetails((current) => event.target.checked
                        ? [...current, item.id]
                        : current.filter((value) => value !== item.id))}
                      className="h-4 w-4 accent-green-600"
                    />
                  </label>
                ))}
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const url = `${window.location.origin}/table/${qrTable.qr_public_token}`;
                    navigator.clipboard.writeText(url);
                    toast.success("Table QR link copied");
                  }}
                  className="flex-1 h-10 rounded-lg bg-[var(--surface-hover)] border border-[var(--border-default)] text-theme-primary text-sm font-semibold flex items-center justify-center gap-2"
                >
                  <Copy className="w-4 h-4" /> Copy link
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const response = await fetch(`${API}/public/table-qr/${encodeURIComponent(qrTable.qr_public_token)}/qr.svg`);
                      if (!response.ok) throw new Error("Unable to load QR image");
                      const svgBlob = await response.blob();
                      const svgUrl = URL.createObjectURL(svgBlob);
                      const qrImage = new Image();
                      qrImage.onload = () => {
                        const dimensions = { A4: [2480, 3508], A5: [1748, 2480], A6: [1240, 1748] };
                        const [width, height] = dimensions[qrPaperSize];
                        const canvas = document.createElement("canvas");
                        canvas.width = width;
                        canvas.height = height;
                        const context = canvas.getContext("2d");
                        context.fillStyle = "#ffffff";
                        context.fillRect(0, 0, width, height);
                        const margin = Math.round(width * 0.09);
                        const centerX = width / 2;
                        const selectedLines = [];
                        if (qrPrintDetails.includes("club")) {
                          if (qrClubName) selectedLines.push(qrClubName);
                        }
                        if (qrPrintDetails.includes("table") && (qrTable.table_name || qrTable.name)) selectedLines.push(String(qrTable.table_name || qrTable.name));
                        if (qrPrintDetails.includes("number") && qrTable.table_number != null) selectedLines.push(`Table ${qrTable.table_number}`);
                        if (qrPrintDetails.includes("games")) {
                          const games = Array.isArray(qrTable.supported_games) && qrTable.supported_games.length
                            ? qrTable.supported_games
                            : [qrTable.game_type || (qrTable.table_size === "ps5" ? "PS5" : "")].filter(Boolean);
                          if (games.length) selectedLines.push(`Games: ${games.map((game) => String(game).replaceAll("_", " ")).join(", ")}`);
                        }
                        const top = Math.round(height * 0.17);
                        const lineGap = Math.round(width * 0.055);
                        context.textAlign = "center";
                        context.textBaseline = "middle";
                        context.fillStyle = "#111111";
                        selectedLines.forEach((line, index) => {
                          const isLast = index === selectedLines.length - 1;
                          const fontSize = Math.round(width * (isLast && line.startsWith("Games:") ? 0.025 : 0.04));
                          context.font = `${isLast && line.startsWith("Games:") ? "500" : "700"} ${fontSize}px Arial, sans-serif`;
                          context.fillText(line, centerX, top + index * lineGap, width - margin * 2);
                        });
                        const qrSize = Math.round(width * 0.58);
                        const framePadding = Math.round(width * 0.025);
                        const frameSize = qrSize + framePadding * 2;
                        const frameY = Math.round(height * 0.52 - frameSize / 2);
                        context.lineWidth = Math.max(4, Math.round(width * 0.0025));
                        context.strokeStyle = "#111111";
                        context.beginPath();
                        context.roundRect(centerX - frameSize / 2, frameY, frameSize, frameSize, Math.round(width * 0.035));
                        context.stroke();
                        context.drawImage(qrImage, centerX - qrSize / 2, frameY + framePadding, qrSize, qrSize);
                        URL.revokeObjectURL(svgUrl);
                        canvas.toBlob((blob) => {
                          if (!blob) { toast.error("Could not create QR image"); return; }
                          const downloadUrl = URL.createObjectURL(blob);
                          const anchor = document.createElement("a");
                          anchor.href = downloadUrl;
                          anchor.download = `CueOps-${String(qrTable.table_number || "Table").replace(/[^a-z0-9-_]/gi, "-")}-${qrPaperSize}.png`;
                          document.body.appendChild(anchor);
                          anchor.click();
                          anchor.remove();
                          URL.revokeObjectURL(downloadUrl);
                          toast.success(`${qrPaperSize} QR image downloaded`);
                        }, "image/png");
                      };
                      qrImage.onerror = () => { URL.revokeObjectURL(svgUrl); toast.error("Could not read QR image"); };
                      qrImage.src = svgUrl;
                    } catch (error) {
                      toast.error(error.message || "Unable to download QR image");
                    }
                  }}
                  className="flex-1 h-10 rounded-lg bg-[var(--surface-hover)] border border-[var(--border-default)] text-theme-primary text-sm font-semibold flex items-center justify-center gap-2"
                >
                  <Download className="w-4 h-4" /> Download {qrPaperSize}
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="flex-1 h-10 rounded-lg bg-green-700 text-white text-sm font-semibold"
                >Print QR</button>
              </div>
            </div>}
            {can("qr_regenerate") && <button type="button" onClick={async () => {
              if (!window.confirm("Regenerate this QR code? The old printed/shared QR will stop working immediately.")) return;
              try {
                const { data } = await api.post(`/tables/${qrTable.id}/qr/regenerate`);
                const updated = { ...qrTable, qr_public_token: data.qr_public_token, qr_enabled: true };
                setQrTable(updated);
                setTables((old) => old.map((item) => item.id === qrTable.id ? updated : item));
                toast.success("QR code regenerated. The old QR is now invalid.");
              } catch (error) { toast.error(formatApiErrorDetail(error.response?.data?.detail)); }
            }} className="w-full h-10 rounded-lg border border-amber-500/40 text-amber-300 text-sm font-semibold">Regenerate QR · Invalidate old code</button>}
            {can("qr_enable_disable") && <label className="flex items-center justify-between gap-3 text-sm text-theme-primary border-t border-[var(--border-default)] pt-3">
              <span>Enable customer QR access</span>
              <input
                type="checkbox"
                checked={qrTable.qr_enabled !== false}
                onChange={async (event) => {
                  const enabled = event.target.checked;
                  try {
                    await api.patch(`/tables/${qrTable.id}/qr`, { enabled });
                    setQrTable((old) => ({ ...old, qr_enabled: enabled }));
                    setTables((old) => old.map((item) => item.id === qrTable.id ? { ...item, qr_enabled: enabled } : item));
                  } catch (error) {
                    toast.error(formatApiErrorDetail(error.response?.data?.detail));
                  }
                }}
                className="h-4 w-4 accent-green-600"
              />
            </label>}
          </div>
          <div id="cueops-table-qr-print" aria-hidden="true" data-paper-size={qrPaperSize}>
            <div className="cueops-qr-print-content">
              <div className="cueops-qr-print-details">
                {qrPrintDetails.includes("club") && qrClubName && <div className="cueops-qr-print-club">{qrClubName}</div>}
                {qrPrintDetails.includes("table") && <div className="cueops-qr-print-table">{String(qrTable.table_name || qrTable.name || "Table name not set").trim()}</div>}
                {qrPrintDetails.includes("number") && <div className="cueops-qr-print-number">Table {qrTable.table_number}</div>}
                {qrPrintDetails.includes("games") && (() => {
                  const games = Array.isArray(qrTable.supported_games) && qrTable.supported_games.length
                    ? qrTable.supported_games
                    : [qrTable.game_type || (qrTable.table_size === "ps5" ? "PS5" : "")].filter(Boolean);
                  return games.length ? <div className="cueops-qr-print-games">Games: {games.map((game) => String(game).replaceAll("_", " ")).join(", ")}</div> : null;
                })()}
              </div>
              <div className="cueops-qr-print-frame">
                <img
                  src={`${API}/public/table-qr/${encodeURIComponent(qrTable.qr_public_token)}/qr.svg`}
                  alt={`QR code for ${qrTable.table_name}`}
                  className="cueops-qr-print-image"
                />
              </div>
            </div>
          </div>
          <style>{`
            #cueops-table-qr-print { display: none; }
            @media print {
              @page { margin: 0; size: ${qrPaperSize} portrait; }
              html, body { width: 100%; height: 100%; margin: 0 !important; padding: 0 !important; }
              body * { visibility: hidden !important; }
              #cueops-table-qr-print,
              #cueops-table-qr-print * { visibility: visible !important; }
              #cueops-table-qr-print {
                display: flex !important;
                position: fixed !important;
                inset: 0 !important;
                width: 100% !important;
                height: 100% !important;
                align-items: center !important;
                justify-content: center !important;
                background: #fff !important;
                color: #000 !important;
                z-index: 2147483647 !important;
              }
              .cueops-qr-print-content {
                width: 100%; height: 100%; box-sizing: border-box;
                padding: 8% 8%; display: flex; flex-direction: column;
                align-items: center; justify-content: center; gap: 42px;
                text-align: center; font-family: Arial, sans-serif; color: #000;
              }
              .cueops-qr-print-details { width: 100%; display: flex; flex-direction: column; align-items: center; gap: 8px; flex: 0 0 auto; }
              .cueops-qr-print-club { font-size: 25pt; font-weight: 700; }
              .cueops-qr-print-table { font-size: 22pt; font-weight: 700; }
              .cueops-qr-print-number { font-size: 17pt; font-weight: 600; }
              .cueops-qr-print-games { font-size: 11pt; font-weight: 500; }
              .cueops-qr-print-frame {
                width: 62vw; height: 62vw; max-width: 70%; max-height: 48%;
                display: flex; align-items: center; justify-content: center;
                border: 3px solid #111; border-radius: 28px;
                background: #fff; box-sizing: border-box; padding: 3%;
              }
              .cueops-qr-print-image { display: block; width: 100%; height: 100%; object-fit: contain; }
            }
          `}</style>
        </Modal>
      )}
      {startModal && canStartSession && (
        <Modal
          title={`Start session on ${startModal.table_number}`}
          onClose={() => setStartModal(null)}
          wide
        >
          <StartSessionForm
            table={startModal}
            onSubmit={startSession}
            foodOrderId={foodOrderId}
            pricing={pricing}
            managedGames={managedGames}
            membershipsEnabled={membershipsEnabled}
          />
        </Modal>
      )}
    </div>
  );
}

function Modal({ title, onClose, children, wide = false }) {
  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full ${wide ? "max-w-3xl" : "max-w-md"} max-h-[90vh] flex flex-col overflow-hidden bg-[var(--surface-card)] border border-[var(--border-default)] rounded-2xl shadow-2xl`}
      >
        <div className="flex shrink-0 items-center justify-between px-4 py-3 border-b border-[var(--border-default)]">
          <h3 className="text-lg font-bold">{title}</h3>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg hover:bg-[var(--surface-hover)] flex items-center justify-center"
            data-testid="modal-close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto p-4">{children}</div>
      </div>
    </div>
  );
}

function TableForm({ initial, onSubmit, tableTypes = [] }) {
  const [f, setF] = useState(initial);
  const selectedType = tableTypes.find((t) => t.id === f.table_type_id);
  const inferredSize = f.table_size || (f.game_type === "ps5" ? "ps" : (["pool", "mini_snooker"].includes(f.game_type) ? "small" : "large"));
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit({ ...f, table_size: selectedType?.size || inferredSize }); }} className="space-y-4" data-testid="table-form">
      <Field label="Table / Station Number"><input required value={f.table_number || ""} onChange={(e) => setF({ ...f, table_number: e.target.value })} data-testid="form-table-number" className="form-input" /></Field>
      <Field label="Table / Station Name"><input required value={f.table_name || ""} onChange={(e) => setF({ ...f, table_name: e.target.value })} data-testid="form-table-name" className="form-input" /></Field>
      <Field label="Table Type"><select required value={f.table_type_id || ""} onChange={(e) => setF({ ...f, table_type_id: e.target.value })} data-testid="form-table-type" className="form-input"><option value="" disabled>{i18n.t("tables.selectType")}</option>{tableTypes.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.supported_games.join(", ")})</option>)}</select></Field>
      {tableTypes.length === 0 && <p className="text-xs text-amber-400">Create an active table type in Settings → Table Management before adding a table.</p>}
      <Field label="Status"><select value={f.status || "available"} onChange={(e) => setF({ ...f, status: e.target.value })} data-testid="form-status" className="form-input">{["available", "reserved", "maintenance"].map((s) => <option key={s} value={s}>{s}</option>)}</select></Field>
      <button type="submit" disabled={!tableTypes.length || !f.table_type_id} data-testid="form-submit" className="w-full h-12 rounded-xl bg-green-700 hover:bg-green-800 disabled:opacity-40 text-white font-semibold">{i18n.t("tables.save")}</button>
      <style>{`.form-input{width:100%;height:46px;padding:0 14px;border-radius:10px;background:#0f0f0f;border:1px solid #262626;color:#fff;outline:none}.form-input:focus{border-color:#15803d}`}</style>
    </form>
  );
}

function PS5StationForm({ initial, onSubmit }) {
  const [f, setF] = useState({
    table_number: initial?.table_number || "",
    table_name: initial?.table_name || "",
    status: initial?.status === "maintenance" ? "maintenance" : "available",
    id: initial?.id || null,
    active_session: Boolean(initial?.active_session),
  });
  const isEditing = Boolean(f.id);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(f);
      }}
      className="space-y-4"
      data-testid="ps5-station-form"
    >
      <Field label="Station Number">
        <input
          required
          value={f.table_number}
          onChange={(e) => setF({ ...f, table_number: e.target.value })}
          placeholder="PS5-1"
          data-testid="ps5-station-number"
          className="form-input"
        />
      </Field>
      <Field label="Station Name">
        <input
          required
          value={f.table_name}
          onChange={(e) => setF({ ...f, table_name: e.target.value })}
          placeholder="PS5-1"
          data-testid="ps5-station-name"
          className="form-input"
        />
      </Field>
      {!f.active_session && (
        <Field label="Status">
          <select
            value={f.status}
            onChange={(e) => setF({ ...f, status: e.target.value })}
            data-testid="ps5-station-status"
            className="form-input"
          >
            <option value="available">{i18n.t("tables.available")}</option>
            <option value="maintenance">{i18n.t("tables.maintenance")}</option>
          </select>
        </Field>
      )}
      {f.active_session && (
        <p className="text-xs text-amber-400/90">
          This station has an active session. Its status cannot be changed until the session ends.
        </p>
      )}
      <button
        type="submit"
        data-testid="ps5-station-submit"
        className="w-full h-12 rounded-xl bg-blue-700 hover:bg-blue-800 text-white font-semibold"
      >
        {isEditing ? "Save Changes" : "Add PS5 Station"}
      </button>
      <style>{`.form-input{width:100%;height:46px;padding:0 14px;border-radius:10px;background:#0f0f0f;border:1px solid #262626;color:#fff;outline:none}.form-input:focus{border-color:#2563eb}`}</style>
    </form>
  );
}

function StartSessionForm({ table, onSubmit, foodOrderId, pricing, managedGames = [], membershipsEnabled = false }) {
  // Some existing PS5 station records are identified by table_size rather than game_type.
  // Use both fields so the PS5 membership controls are not accidentally hidden.
  const isPS5 =
    String(table.game_type || "").toLowerCase() === "ps5" ||
    String(table.table_size || "").toLowerCase() === "ps5";
  const supportedGames = isPS5 ? ["ps5"] : (table.supported_games || (table.table_size === "small" || ["pool", "mini_snooker"].includes(table.game_type) ? ["pool", "mini_snooker"] : ["snooker"]));
  const [step, setStep] = useState(1);
  const [f, setF] = useState({
    game_type: isPS5 ? "ps5" : (supportedGames.includes("snooker") ? "snooker" : "pool"),
    customer_phone: "",
    player_names: ["", ""],
    billing_type: "normal",
    billing_mode: "",
    membership_id: "",
    player_count: 2,
    rd_selected: false,
    duration_minutes: 30,
  });
  const updatePlayerCount = (count) => {
    setF((old) => ({
      ...old,
      player_count: count,
      player_names: Array.from(
        { length: count },
        (_, index) => old.player_names?.[index] || ""
      ),
    }));
  };
  const gameType = f.game_type;
  const managedGame = managedGames.find((g) => (g.normalized_name || g.name?.toLowerCase().replace(/\s+/g, " ")) === gameType.replaceAll("_", " ").toLowerCase());
  const membershipAvailable = Boolean(membershipsEnabled && managedGame?.membership_enabled === true);
  const configuredPlayers = (managedGame?.player_options || []).filter((p) => (p.pricing_options || []).some((o) => o.enabled !== false));
  const allAvailableModes = [...new Set(configuredPlayers.flatMap((p) =>
    (p.pricing_options || [])
      .filter((o) => o.enabled !== false)
      .map((o) => o.type)
      .filter((type) => type === "fixed_duration" || type === "time_based")
  ))];
  const playersForSelectedMode = f.billing_mode
    ? configuredPlayers.filter((p) => (p.pricing_options || []).some((o) => o.enabled !== false && o.type === f.billing_mode))
    : configuredPlayers;
  const selectedPlayerConfig = configuredPlayers.find((p) => Number(p.players) === Number(f.player_count));
  const availablePricingOptions = (selectedPlayerConfig?.pricing_options || []).filter((o) => o.enabled !== false);
  const availableModes = [...new Set(availablePricingOptions.map((o) => o.type).filter((x) => x === "fixed_duration" || x === "time_based"))];
  const selectedPricingOption = availablePricingOptions.find((o) =>
    o.type === f.billing_mode &&
    (f.billing_mode !== "fixed_duration" || Number(o.duration_minutes) === Number(f.duration_minutes))
  ) || availablePricingOptions.find((o) => o.type === f.billing_mode);
  const isPool = gameType === "pool";
  const [memberships, setMemberships] = useState([]);
  const [membershipSearch, setMembershipSearch] = useState("");
  useEffect(() => {
    if (!membershipAvailable && f.billing_type === "membership") {
      setF((old) => ({ ...old, billing_type: "normal", membership_id: "" }));
    }
  }, [membershipAvailable, f.billing_type]);
  const [showMembershipResults, setShowMembershipResults] = useState(false);

  useEffect(() => {
    if (!managedGame) return;
    const firstPlayer = configuredPlayers[0];
    const firstOptions = (firstPlayer?.pricing_options || []).filter((o) => o.enabled !== false);
    const firstFixed = firstOptions.find((o) => o.type === "fixed_duration");
    setF((old) => ({
      ...old,
      player_count: Number(firstPlayer?.players || old.player_count),
      player_names: Array.from(
        { length: Number(firstPlayer?.players || old.player_count) },
        (_, index) => old.player_names?.[index] || ""
      ),
      // Reset session type only when the selected game/configuration changes,
      // not when the parent refreshes the managedGames array in the background.
      billing_mode: "",
      duration_minutes: Number(firstFixed?.duration_minutes || 30),
      rd_selected: false,
    }));
  }, [gameType, managedGame?.id, managedGame?.normalized_name, managedGame?.name]);

  const refreshMemberships = async () => {
    const r = await api.get(`/memberships?game_id=${encodeURIComponent(managedGame?.id || "")}`);
    setMemberships(r.data || []);
  };

  useEffect(() => {
    if (!membershipAvailable || !managedGame?.id) { setMemberships([]); return; }
    refreshMemberships().catch(() => setMemberships([]));
  }, [membershipAvailable, managedGame?.id]);

  // The memberships API exposes the member's name, phone and membership ID.
  // Keep the existing eligibility rules and only make the eligible list searchable.
  const eligibleMemberships = memberships.filter(
    (m) =>
      (m.game_ids || []).includes(managedGame?.id) &&
      !m.is_expired &&
      Number(m.remaining_seconds_today || 0) > 0 &&
      Number(m.remaining_total_seconds || 0) > 0
  );
  const membershipIdOf = (m) => String(m.id || m.membership_id || "");
  const selectedMembership = memberships.find(
    (m) => membershipIdOf(m) === String(f.membership_id)
  );
  const normalizedMembershipSearch = membershipSearch.trim().toLowerCase();
  const filteredMemberships = eligibleMemberships.filter((m) => {
    if (!normalizedMembershipSearch) return true;
    const searchable = [
      m.member_name,
      m.phone,
      m.membership_id,
      m.id,
    ].filter(Boolean).join(" ").toLowerCase();
    return searchable.includes(normalizedMembershipSearch);
  });
  const baseRates = pricing?.[gameType]?.players || (gameType === "mini_snooker"
    ? { 2: 110, 3: 120, 4: 130, 5: 140, 6: 150 }
    : { 2: 170, 3: 170, 4: 180, 5: 220, 6: 260 });
  const extraMinuteRate = Number(pricing?.[gameType]?.extra_minute ?? 5);
  const rdPrice = Number(pricing?.rd_price ?? 20);
  const pool30 = Number(pricing?.pool?.package_30 ?? 130);
  const pool60 = Number(pricing?.pool?.package_60 ?? 250);
  const ps5HourlyRate = Number(pricing?.ps5?.players?.[String(f.player_count)] ?? ({ 1: 129, 2: 199, 3: 299, 4: 369 }[f.player_count]));
  const dynamicFixedPrice = selectedPricingOption?.type === "fixed_duration" ? Number(selectedPricingOption.price || 0) : 0;
  const dynamicMinuteRate = selectedPricingOption?.billing_unit === "per_hour" ? Number(selectedPricingOption.hour_rate || 0) / 60 : Number(selectedPricingOption?.minute_rate || 0);
  const previewAmount = managedGame
    ? (f.billing_mode === "fixed_duration" ? dynamicFixedPrice : 0)
    : isPS5 ? (ps5HourlyRate * f.duration_minutes) / 60
      : isPool ? (f.duration_minutes === 60 ? pool60 : pool30)
      : Number(baseRates[f.player_count]) + Math.max(0, f.duration_minutes - 30) * extraMinuteRate + (f.rd_selected ? rdPrice : 0);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const playerNames = (f.player_names || []).slice(0, Number(f.player_count || 1)).map((name) => String(name || "").trim());
        const namedPlayers = playerNames.filter(Boolean);
        onSubmit({
          ...f,
          game_type: gameType,
          player_names: playerNames,
          customer_name: namedPlayers.join(", "),
          customer_phone: String(f.customer_phone || "").trim(),
        });
      }}
      className="space-y-2.5"
      data-testid="start-session-form"
    >
      {step === 1 && <>
      {!isPS5 && (
        <Field label="Select Game">
          <select value={f.game_type} onChange={(e) => setF({ ...f, game_type: e.target.value, billing_type: "normal", membership_id: "", player_count: 2, player_names: Array.from({ length: 2 }, (_, index) => f.player_names?.[index] || ""), duration_minutes: 30, rd_selected: false })} className="form-input" data-testid="start-game-type">
            {supportedGames.map((g) => <option key={g} value={g}>{g.replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase())}</option>)}
          </select>
        </Field>
      )}
      {membershipAvailable && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Billing Type">
            <select
              value={f.billing_type}
              onChange={(e) => {
                const count = e.target.value === "membership" && isPS5 ? 1 : (f.player_count || 2);
                setF((old) => ({
                  ...old,
                  billing_type: e.target.value,
                  membership_id: "",
                  player_count: count,
                  player_names: Array.from({ length: count }, (_, index) => old.player_names?.[index] || ""),
                }));
              }}
              className="form-input"
            >
              <option value="normal">Timer-based billing</option>
              <option value="membership">Membership</option>
            </select>
          </Field>
        </div>
      )}
      {!(membershipAvailable && f.billing_type === "membership") ? (
        managedGame ? (
          <div className="space-y-2.5">
            <div className="rounded-xl border border-[var(--border-default)] bg-[var(--surface-input)] p-3">
              <div className="text-xs uppercase tracking-wider text-theme-subtle">Game</div>
              <div className="mt-1 text-xl font-bold capitalize text-green-400">{managedGame.name}</div>
              <div className="mt-1 text-xs text-theme-muted">Pricing is loaded from Game Management.</div>
            </div>
            <Field label="Session Type">
              <select
                value={f.billing_mode}
                onChange={(e) => {
                  const mode = e.target.value;
                  const compatiblePlayers = configuredPlayers.filter((p) =>
                    (p.pricing_options || []).some((o) => o.enabled !== false && o.type === mode)
                  );
                  const currentPlayerAvailable = compatiblePlayers.some((p) => Number(p.players) === Number(f.player_count));
                  const nextPlayer = currentPlayerAvailable ? f.player_count : Number(compatiblePlayers[0]?.players || f.player_count);
                  const nextPlayerConfig = compatiblePlayers.find((p) => Number(p.players) === Number(nextPlayer));
                  const fixed = (nextPlayerConfig?.pricing_options || []).find((o) => o.enabled !== false && o.type === "fixed_duration");
                  setF((old) => ({
                    ...old,
                    billing_mode: mode,
                    player_count: nextPlayer,
                    duration_minutes: Number(fixed?.duration_minutes || 30),
                  }));
                }}
                className="form-input"
                data-testid="start-session-type"
              >
                <option value="">Choose session type</option>
                {allAvailableModes.includes("fixed_duration") && <option value="fixed_duration">Fixed Timing</option>}
                {allAvailableModes.includes("time_based") && <option value="time_based">Continue Normally</option>}
              </select>
            </Field>
            <Field label="Number of Players">
              <select
                value={f.player_count}
                onChange={(e) => {
                  const count = Number(e.target.value);
                  const player = configuredPlayers.find((p) => Number(p.players) === count);
                  const fixedOptions = (player?.pricing_options || []).filter(
                    (o) => o.enabled !== false && o.type === "fixed_duration"
                  );
                  setF((old) => {
                    const currentDurationStillAllowed = fixedOptions.some(
                      (o) => Number(o.duration_minutes) === Number(old.duration_minutes)
                    );
                    return {
                      ...old,
                      player_count: count,
                      player_names: Array.from(
                        { length: count },
                        (_, index) => old.player_names?.[index] || ""
                      ),
                      // Preserve the chosen mode and duration whenever the new
                      // player configuration supports that duration.
                      billing_mode: old.billing_mode,
                      duration_minutes: currentDurationStillAllowed
                        ? old.duration_minutes
                        : Number(fixedOptions[0]?.duration_minutes || old.duration_minutes || 30),
                    };
                  });
                }}
                className="form-input"
                data-testid="start-player-count"
                disabled={!f.billing_mode}
              >
                {playersForSelectedMode.map((p) => (
                  <option key={p.players} value={p.players}>
                    {p.players} {p.players === 1 ? "player" : "players"}
                  </option>
                ))}
              </select>
            </Field>
            {f.billing_mode === "fixed_duration" && <>
              <Field label="Fixed Duration"><select value={f.duration_minutes} onChange={(e) => setF({ ...f, duration_minutes: Number(e.target.value) })} className="form-input">{availablePricingOptions.filter((o) => o.type === "fixed_duration").map((o) => <option key={o.duration_minutes} value={o.duration_minutes}>{o.duration_minutes} minutes — ₹{Number(o.price).toFixed(2)}</option>)}</select></Field>
              <div className="flex items-center justify-between rounded-xl border border-green-700/30 bg-green-900/10 p-3"><span className="text-sm text-theme-secondary">Fixed package charge</span><span className="text-lg font-bold text-green-400">{inr(dynamicFixedPrice)}</span></div>
            </>}
            {f.billing_mode === "time_based" && <div className="rounded-xl border border-green-700/30 bg-green-900/10 p-3"><div className="text-sm text-theme-secondary">Normal billing rate</div><div className="mt-1 text-lg font-bold text-green-400">₹{Number(selectedPricingOption?.billing_unit === "per_hour" ? selectedPricingOption?.hour_rate : selectedPricingOption?.minute_rate || 0).toFixed(2)} / {selectedPricingOption?.billing_unit === "per_hour" ? "hour" : "minute"}</div><div className="mt-1 text-xs text-theme-subtle">Timer counts upwards. Billing is calculated by the backend using this saved rate.</div></div>}
            {availableModes.length === 0 && <p className="text-sm text-amber-400">No enabled pricing mode for this player count. Update Game Management.</p>}
          </div>
        ) : (
        <div className="space-y-2.5">
          <div className="p-3 rounded-xl bg-[var(--surface-input)] border border-[var(--border-default)]">
            <div className="text-xs uppercase tracking-wider text-theme-subtle">Game</div>
            <div className="text-xl font-bold text-green-400 mt-1 capitalize">{gameType.replaceAll("_", " ")}</div>
            {isPS5 ? (
              <div className="text-xs text-theme-muted mt-1">₹{ps5HourlyRate}/hour · countdown billed proportionally</div>
            ) : isPool ? (
              <div className="text-xs text-theme-muted mt-1">30 min ₹{pool30} · 60 min ₹{pool60}</div>
            ) : (
              <div className="text-xs text-theme-muted mt-1">First 30-minute block by player count; additional time ₹{extraMinuteRate}/min</div>
            )}
          </div>
          {isPS5 ? (
            <>
            <Field label="Number of Players">
              <select value={f.player_count} onChange={(e) => updatePlayerCount(Number(e.target.value))} className="form-input">
                {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n} {n === 1 ? "player" : "players"}</option>)}
              </select>
            </Field>
            <Field label="Initial Countdown Duration">
              <select
                value={f.duration_minutes}
                onChange={(e) => setF({ ...f, duration_minutes: Number(e.target.value) })}
                className="form-input"
              >
                {[30, 60, 90, 120].map((n) => (
                  <option key={n} value={n}>
                    {n === 30 ? "30 minutes" : n % 60 === 0 ? `${n / 60} ${n === 60 ? "hour" : "hours"}` : `${Math.floor(n / 60)} hour 30 minutes`}
                  </option>
                ))}
              </select>
            </Field>
            </>
          ) : isPool ? (
            <Field label="Initial Package">
              <select
                value={f.duration_minutes}
                onChange={(e) => setF({ ...f, duration_minutes: Number(e.target.value) })}
                className="form-input"
              >
                <option value={30}>30 minutes — ₹{pool30}</option>
                <option value={60}>60 minutes — ₹{pool60}</option>
              </select>
            </Field>
          ) : (
            <>
              <Field label="Number of Players">
                <select
                  value={f.player_count}
                  onChange={(e) => updatePlayerCount(Number(e.target.value))}
                  className="form-input"
                >
                  {[2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n} players</option>)}
                </select>
              </Field>
              <Field label="Initial Timer Duration">
                <select
                  value={f.duration_minutes}
                  onChange={(e) => setF({ ...f, duration_minutes: Number(e.target.value) })}
                  className="form-input"
                >
                  {[30, 60, 90, 120, 150, 180].map((n) => (
                    <option key={n} value={n}>{n} minutes</option>
                  ))}
                </select>
              </Field>
              <label className="flex items-center gap-3 p-3 rounded-xl bg-[var(--surface-input)] border border-[var(--border-default)] text-sm">
                <input
                  type="checkbox"
                  checked={f.rd_selected}
                  onChange={(e) => setF({ ...f, rd_selected: e.target.checked })}
                  className="w-4 h-4 accent-green-600"
                />
                <span className="flex-1">R.D. add-on</span>
                <span className="font-semibold text-amber-300">+₹{rdPrice} once</span>
              </label>
            </>
          )}
          <div className="p-2.5 rounded-xl bg-green-900/10 border border-green-700/30 flex items-center justify-between">
            <span className="text-sm text-theme-secondary">Initial block charge</span>
            <span className="text-lg font-bold text-green-400">{inr(previewAmount)}</span>
          </div>
        </div>
        )
      ) : membershipAvailable && (
        <div className="space-y-3">
          <Field label="Select Membership">
            <div className="relative">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-theme-subtle pointer-events-none" />
                <input
                  type="search"
                  value={membershipSearch}
                  onFocus={() => setShowMembershipResults(Boolean(membershipSearch.trim()))}
                  onChange={(e) => {
                    setMembershipSearch(e.target.value);
                    setShowMembershipResults(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setShowMembershipResults(false);
                  }}
                  placeholder="Search by member name, phone or membership ID"
                  autoComplete="off"
                  aria-label="Search memberships by member name, phone or membership ID"
                  aria-expanded={Boolean(showMembershipResults && normalizedMembershipSearch)}
                  aria-controls="ps5-membership-search-results"
                  className="form-input"
                  style={{ paddingLeft: "40px" }}
                  data-testid="membership-search"
                />
              </div>

              {showMembershipResults && normalizedMembershipSearch && (
                <div className="mt-2">
                  <div className="px-1 pb-1 text-xs text-theme-muted" aria-live="polite">
                    {filteredMemberships.length} {filteredMemberships.length === 1 ? "member" : "members"} found
                  </div>
                  <div
                    id="ps5-membership-search-results"
                    role="listbox"
                    aria-label="Matching active memberships"
                    className="max-h-56 overflow-y-auto overscroll-contain rounded-xl border border-[var(--border-strong)] bg-[var(--surface-input)] shadow-lg"
                  >
                  {filteredMemberships.length > 0 ? (
                    filteredMemberships.map((m) => {
                      const memberId = membershipIdOf(m);
                      const isSelected = String(f.membership_id) === memberId;
                      return (
                        <button
                          key={memberId}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          onClick={() => {
                            setF({
                              ...f,
                              membership_id: memberId,
                              customer_name: m.member_name || "",
                              customer_phone: m.phone || "",
                              player_names: Array.from(
                                { length: f.player_count || 1 },
                                (_, index) => index === 0
                                  ? (m.member_name || "")
                                  : (f.player_names?.[index] || "")
                              ),
                            });
                            setMembershipSearch("");
                            setShowMembershipResults(false);
                          }}
                          className={`w-full px-3 py-3 text-left border-b border-[#242424] last:border-b-0 hover:bg-[var(--surface-hover)] transition-colors ${
                            isSelected ? "bg-green-900/20" : ""
                          }`}
                          data-testid={`membership-option-${memberId}`}
                        >
                          <div className="flex items-center justify-between gap-3">
                            <span className="font-semibold text-sm text-theme-primary truncate">
                              {m.member_name || "Unnamed member"}
                            </span>
                            <span className="text-xs text-green-400 shrink-0">
                              {Math.floor(Number(m.remaining_seconds_today || 0) / 60)} min left today
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-theme-muted">
                            <span>{m.phone || "No phone number"}</span>
                            <span>{m.plan || "Membership"}</span>
                            <span className="font-mono">ID: {m.membership_id || m.id}</span>
                          </div>
                        </button>
                      );
                    })
                  ) : (
                    <p className="px-3 py-4 text-sm text-theme-muted">
                      {eligibleMemberships.length === 0
                        ? "No active memberships with available balance."
                        : "No matching members found. Try another name, phone number or ID."}
                    </p>
                  )}
                  </div>
                </div>
              )}

              {selectedMembership && (
                <div className="mt-[3px] flex items-center justify-between gap-3 rounded-lg border border-green-800/50 bg-green-900/10 px-3 py-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-green-400 truncate">
                      {selectedMembership.member_name}
                    </div>
                    <div className="text-xs text-theme-muted truncate">
                      {selectedMembership.phone || "No phone number"} · {selectedMembership.plan} membership
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setF({ ...f, membership_id: "" });
                      setMembershipSearch("");
                      setShowMembershipResults(false);
                    }}
                    className="text-xs font-semibold text-theme-secondary hover:text-white shrink-0"
                  >
                    Remove
                  </button>
                </div>
              )}
            </div>
          </Field>
          {isPS5 && <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Number of Players">
              <select value={f.player_count} onChange={(e) => updatePlayerCount(Number(e.target.value))} className="form-input">
                {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n} {n === 1 ? "player" : "players"}</option>)}
              </select>
            </Field>
            <div className="rounded-xl bg-amber-900/10 border border-amber-700/30 px-3 py-2">
              <div className="text-[11px] font-semibold text-amber-300 uppercase tracking-wide">Extra player charge</div>
              <div className="mt-1 text-sm font-semibold text-theme-primary">
                {f.player_count === 1 ? "Included" : `+₹${({2:70,3:170,4:240}[f.player_count])} per session`}
              </div>
              <div className="text-[11px] text-theme-muted">Member included · charged at session end</div>
            </div>
          </div>}
          {selectedMembership && (
            <div className="rounded-xl bg-[var(--surface-input)] border border-green-800/50 px-3 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 mb-2">
                <span className="text-sm font-semibold text-green-400">{selectedMembership.plan} Membership</span>
                <span className="text-[11px] text-theme-subtle">Expires {new Date(selectedMembership.expires_at).toLocaleDateString("en-IN")}</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div>
                  <div className="text-[10px] uppercase tracking-wide text-theme-subtle">Package left</div>
                  <div className="text-sm font-semibold text-theme-primary">
                    {Math.floor((selectedMembership.remaining_total_seconds || 0) / 3600)}h {Math.floor(((selectedMembership.remaining_total_seconds || 0) % 3600) / 60)}m
                  </div>
                  <div className="text-[10px] text-theme-subtle">of {selectedMembership.total_hours || 0}h</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wide text-theme-subtle">Today left</div>
                  <div className="text-sm font-semibold text-green-400">{Math.floor(selectedMembership.remaining_seconds_today / 60)} min</div>
                  <div className="text-[10px] text-theme-subtle">of {Math.floor(Number(selectedMembership.daily_minutes || 0) / 60)}h {Number(selectedMembership.daily_minutes || 0) % 60}m daily limit</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wide text-theme-subtle">Used today</div>
                  <div className="text-sm font-semibold text-theme-primary">{Math.floor(selectedMembership.used_seconds_today / 60)} min</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wide text-theme-subtle">Daily limit</div>
                  <div className="text-sm font-semibold text-theme-primary">{Math.floor(Number(selectedMembership.daily_minutes || 0) / 60)}h {Number(selectedMembership.daily_minutes || 0) % 60}m</div>
                </div>
              </div>
            </div>
          )}
          {memberships.length === 0 && <p className="text-sm text-amber-400">No active memberships found. Add a member first.</p>}
        </div>
      )}
      </>}
      {step === 2 && <>
      <div className="rounded-xl border border-green-700/30 bg-green-900/10 p-3">
        <div className="text-xs uppercase tracking-wider text-theme-subtle">Session summary</div>
        <div className="mt-1 font-semibold text-theme-primary capitalize">{gameType.replaceAll("_", " ")} · {f.player_count} {f.player_count === 1 ? "player" : "players"}</div>
        <div className="text-sm text-theme-secondary">{f.billing_mode === "time_based" ? "Continue Normally" : `${f.duration_minutes} minutes`}</div>
        <div className="text-sm text-green-400 font-semibold mt-1">{inr(previewAmount)}</div>
      </div>
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <Field label="Player Names (optional)">
            <span className="sr-only">Enter each player's name</span>
          </Field>
          <span className="text-[11px] text-theme-subtle">{f.player_count} {f.player_count === 1 ? "player" : "players"}</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {Array.from({ length: Number(f.player_count || 1) }, (_, index) => (
            <Field key={index} label={`Player ${index + 1} Name`}>
              <input
                value={f.player_names?.[index] || ""}
                onChange={(e) => setF((old) => ({
                  ...old,
                  player_names: Array.from(
                    { length: Number(old.player_count || 1) },
                    (_, nameIndex) => nameIndex === index
                      ? e.target.value
                      : (old.player_names?.[nameIndex] || "")
                  ),
                }))}
                data-testid={`start-player-name-${index + 1}`}
                className="form-input"
                placeholder={`Enter player ${index + 1} name`}
                autoComplete="off"
              />
            </Field>
          ))}
        </div>
      </div>
      <Field label="Contact Number (optional)">
        <input
          type="tel"
          inputMode="numeric"
          autoComplete="tel-national"
          maxLength={10}
          pattern="[6-9][0-9]{9}"
          title="Enter a valid 10-digit Indian mobile number, or leave this field blank."
          value={f.customer_phone || ""}
          onChange={(e) => {
            const digits = e.target.value.replace(/\D/g, "").slice(0, 10);
            setF((old) => ({ ...old, customer_phone: digits }));
          }}
          className="form-input"
          placeholder="10-digit mobile number"
          data-testid="start-customer-phone"
        />
        <p className="mt-1 text-[11px] text-theme-subtle">Optional. Enter 10 digits if you want to save a contact number.</p>
      </Field>
      </>}
      <div className="flex gap-2 sticky bottom-0 z-10 bg-[var(--surface-card)] pt-2">
        {step === 2 && (
          <button
            type="button"
            onClick={() => setStep(1)}
            className="flex-1 h-11 rounded-xl border border-[var(--border-strong)] hover:bg-[var(--surface-hover)] text-theme-primary font-semibold"
            data-testid="previous-start-session"
          >
            Previous
          </button>
        )}
        {step === 1 ? (
          <button
            type="button"
            onClick={(e) => {
              // Moving to the details step must never submit the session form.
              e.preventDefault();
              e.stopPropagation();
              setStep(2);
            }}
            disabled={(membershipAvailable && f.billing_type === "membership" && !f.membership_id) || (!(membershipAvailable && f.billing_type === "membership") && Boolean(managedGame) && (!f.billing_mode || !selectedPricingOption))}
            className="flex-1 h-11 rounded-xl bg-green-700 hover:bg-green-800 disabled:opacity-40 text-white font-semibold"
            data-testid="next-start-session"
          >
            Next
          </button>
        ) : (
          <button
            type="submit"
            disabled={(membershipAvailable && f.billing_type === "membership" && !f.membership_id)}
            data-testid="confirm-start-session"
            className="flex-1 h-11 rounded-xl bg-green-700 hover:bg-green-800 disabled:opacity-40 text-white font-semibold"
          >
            {membershipAvailable && f.billing_type === "membership"
              ? `Start ${gameType.replaceAll("_", " ")} with Membership`
              : `Start ${gameType.replaceAll("_", " ")} ${managedGame && f.billing_mode === "time_based" ? "Normally" : "Timer"}`}
          </button>
        )}
      </div>
      <style>{`.form-input{width:100%;height:40px;padding:7px 12px;border-radius:10px;background:#0f0f0f;border:1px solid #262626;color:#fff;outline:none}.form-input:focus{border-color:#15803d}`}</style>
    </form>
  );
}

function Field({ label, children }) {
  return (
    <div>
      <div className="text-[11px] uppercase tracking-wider text-theme-muted font-semibold mb-1.5">
        {label}
      </div>
      {children}
    </div>
  );
}
