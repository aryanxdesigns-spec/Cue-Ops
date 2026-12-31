import { useTranslation } from "react-i18next";
import i18n from "@/i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/lib/auth";
import api, { inr, inrRounded, formatApiErrorDetail } from "@/lib/api";
import {
  Clock,
  Plus,
  Pause,
  Square,
  Trash2,
  X,
  Receipt,
  Trophy,
  Flag,
  RotateCw,
} from "lucide-react";
import { toast } from "sonner";
import { useNavigate } from "react-router-dom";


const DEFAULT_DATE_TIME_PREFERENCES = {
  timezone: "Asia/Kolkata",
  date_format: "DD/MM/YYYY",
  time_format: "12h",
};

function formatPreferenceDate(value, preferences) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const timezone = preferences?.timezone || DEFAULT_DATE_TIME_PREFERENCES.timezone;
  const dateFormat = preferences?.date_format || DEFAULT_DATE_TIME_PREFERENCES.date_format;

  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date).reduce((result, part) => {
      result[part.type] = part.value;
      return result;
    }, {});
    if (dateFormat === "MM/DD/YYYY") return `${parts.month}/${parts.day}/${parts.year}`;
    if (dateFormat === "YYYY-MM-DD") return `${parts.year}-${parts.month}-${parts.day}`;
    if (dateFormat === "DD MMM YYYY") {
      return new Intl.DateTimeFormat("en-GB", {
        timeZone: timezone, day: "2-digit", month: "short", year: "numeric",
      }).format(date);
    }
    if (dateFormat === "MMM DD, YYYY") {
      return new Intl.DateTimeFormat("en-US", {
        timeZone: timezone, month: "short", day: "2-digit", year: "numeric",
      }).format(date);
    }
    return `${parts.day}/${parts.month}/${parts.year}`;
  } catch {
    return date.toLocaleDateString();
  }
}


function formatPreferenceDateTime(value, preferences) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const timezone = preferences?.timezone || DEFAULT_DATE_TIME_PREFERENCES.timezone;
  const timeFormat = preferences?.time_format || DEFAULT_DATE_TIME_PREFERENCES.time_format;
  try {
    const formattedDate = formatPreferenceDate(value, preferences);
    const formattedTime = new Intl.DateTimeFormat("en-IN", {
      timeZone: timezone,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: timeFormat !== "24h",
    }).format(date);
    return `${formattedDate}, ${formattedTime}`;
  } catch {
    return "—";
  }
}

function elapsed(startIso, multiplier = 1) {
  const ms = (Date.now() - new Date(startIso).getTime()) * Number(multiplier || 1);
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return {
    display: `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`,
    hours: ms / 3600000,
  };
}

function EndFrameModal({ current, onClose, onEnd }) {
  const [playerA, setPlayerA] = useState("");
  const [playerB, setPlayerB] = useState("");
  const [winner, setWinner] = useState("");
  const [paidBy, setPaidBy] = useState("");
  const [notes, setNotes] = useState("");
  const players = [playerA, playerB].filter(Boolean);
  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm bg-[var(--surface-card)] border border-[var(--border-default)] rounded-2xl p-5"
      >
        <h3 className="text-lg font-bold mb-4 flex items-center gap-2">
          <Trophy className="w-4 h-4 text-amber-400" /> End Frame{" "}
        </h3>
        <div className="space-y-3">
          <div>
            <div>
              <div className="text-xs uppercase tracking-wider text-theme-muted font-semibold mb-1.5">
                {i18n.t("sessions.playerA")}
              </div>

              <input
                value={playerA}
                onChange={(e) => setPlayerA(e.target.value)}
                placeholder="Player A"
                className="w-full h-11 px-3 rounded-lg bg-[var(--surface-input)] border border-[var(--border-default)] text-white focus:outline-none focus:border-amber-500"
              />
            </div>

            <div>
              <div className="text-xs uppercase tracking-wider text-theme-muted font-semibold mb-1.5">
                {i18n.t("sessions.playerB")}
              </div>

              <input
                value={playerB}
                onChange={(e) => setPlayerB(e.target.value)}
                placeholder="Player B"
                className="w-full h-11 px-3 rounded-lg bg-[var(--surface-input)] border border-[var(--border-default)] text-white focus:outline-none focus:border-amber-500"
              />
            </div>
            <div className="text-xs uppercase tracking-wider text-theme-muted font-semibold mb-1.5">
              {i18n.t("sessions.winner")}
            </div>
            <div className="grid grid-cols-2 gap-2">
              {players.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setWinner(p)}
                  data-testid={`winner-${p}`}
                  className={`h-11 rounded-lg font-semibold text-sm border ${winner === p ? "bg-green-700 border-green-700 text-white" : "bg-[var(--surface-input)] border-[var(--border-default)] text-theme-secondary hover:border-green-700/40"}`}
                >
                  {p || "—"}
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="text-xs uppercase tracking-wider text-theme-muted font-semibold mb-1.5">
              {i18n.t("sessions.whoPays")}
            </div>
            <div className="grid grid-cols-2 gap-2">
              {players.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPaidBy(p)}
                  data-testid={`paid-${p}`}
                  className={`h-11 rounded-lg font-semibold text-sm border ${paidBy === p ? "bg-amber-600 border-amber-600 text-white" : "bg-[var(--surface-input)] border-[var(--border-default)] text-theme-secondary hover:border-amber-500/40"}`}
                >
                  {p || "—"}
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="text-xs uppercase tracking-wider text-theme-muted font-semibold mb-1.5">
              {i18n.t("sessions.notes")}
            </div>
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full h-11 px-3 rounded-lg bg-[var(--surface-input)] border border-[var(--border-default)] text-white focus:outline-none focus:border-amber-500"
            />
          </div>
          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                setWinner("");
                setPaidBy("");
                setPlayerA("");
                setPlayerB("");
                setNotes("");
                onClose();
              }}
              className="w-28 h-11 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-raised)] hover:bg-[var(--surface-hover)] text-theme-secondary font-semibold"
            >
              {i18n.t("sessions.cancel")}
            </button>

            <button
              type="button"
              onClick={() => {
                onEnd(
                  playerA.trim(),
                  playerB.trim(),
                  winner || "",
                  paidBy || "",
                  notes.trim(),
                );
              }}
              className="flex-1 h-11 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-semibold flex items-center justify-center gap-2"
            >
              <RotateCw className="w-4 h-4" />
              {i18n.t("sessions.endFrame")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function getLiveGameTimerAmount(session) {
  const speed = Math.max(1, Number(session?.test_time_multiplier || 1));
  const now = Date.now();
  const segments = Array.isArray(session?.game_billing_segments)
    ? session.game_billing_segments
    : [];

  const segmentAmount = segments.reduce((total, segment) => {
    if (segment.kind === "fixed") {
      return total + Number(segment.amount || 0);
    }
    if (segment.kind === "countup") {
      let seconds = Number(segment.elapsed_seconds || 0);
      if (segment.started_at && !session.is_paused) {
        seconds += Math.max(0, (now - new Date(segment.started_at).getTime()) / 1000) * speed;
      }
      const rate = segment.billing_unit === "per_hour" && segment.configured_hour_rate != null
        ? Number(segment.configured_hour_rate || 0) / 60
        : segment.billing_unit === "per_minute" && segment.configured_minute_rate != null
          ? Number(segment.configured_minute_rate || 0)
          : segment.rate_per_minute == null ? 5 : Number(segment.rate_per_minute || 0);
      return total + Math.ceil(Math.max(0, seconds) / 60) * rate;
    }
    return total;
  }, 0);

  const convertedMembershipCharge = session?.membership_converted
    ? Number(session?.membership_extra_player_charge || 0)
    : 0;
  return Math.round((segmentAmount + Number(session?.rd_amount || 0) + convertedMembershipCharge) * 100) / 100;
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
      ? Math.max(0, ((Date.now() - new Date(session.timer_started_at).getTime()) / 1000) * Number(session.test_time_multiplier || 1)) : 0;
    remaining = Math.max(0, Number(session.timer_remaining_seconds || 0) - liveElapsed);
  } else return null;
  if (!total) return null;
  const elapsedSeconds = Math.max(0, total - remaining);
  const progress = Math.min(1, elapsedSeconds / total);
  if (progress < 0.25) return { border: "border-green-500/70", shadow: "shadow-[0_0_26px_rgba(34,197,94,0.13)]", text: "text-green-300", header: "from-green-500/10" };
  if (progress < 0.5) return { border: "border-yellow-400/70", shadow: "shadow-[0_0_26px_rgba(250,204,21,0.13)]", text: "text-yellow-300", header: "from-yellow-500/10" };
  if (progress < 0.75) return { border: "border-orange-500/70", shadow: "shadow-[0_0_26px_rgba(249,115,22,0.13)]", text: "text-orange-300", header: "from-orange-500/10" };
  return { border: "border-red-500/70", shadow: "shadow-[0_0_26px_rgba(239,68,68,0.15)]", text: "text-red-300", header: "from-red-500/10" };
}


export default function Sessions() {
  useTranslation();
  const [sessions, setSessions] = useState([]);
  const [dateTimePreferences, setDateTimePreferences] = useState(DEFAULT_DATE_TIME_PREFERENCES);

  useEffect(() => {
    let active = true;
    api.get("/settings/preferences")
      .then(({ data }) => {
        if (active) {
          setDateTimePreferences({
            ...DEFAULT_DATE_TIME_PREFERENCES,
            ...(data || {}),
          });
        }
      })
      .catch(() => {
        // Keep defaults if preferences cannot be loaded.
      });

    const handlePreferencesUpdated = (event) => {
      if (event.detail) {
        setDateTimePreferences((current) => ({ ...current, ...event.detail }));
      }
    };
    window.addEventListener("cueops:preferences-updated", handlePreferencesUpdated);
    return () => {
      active = false;
      window.removeEventListener("cueops:preferences-updated", handlePreferencesUpdated);
    };
  }, []);
  const { can, moduleEnabled } = useAuth();
  const membershipsEnabled = moduleEnabled("memberships");
  const canPause = can("sessions_pause");
  const canResume = can("sessions_resume");
  const canExtend = can("sessions_extend");
  const canEnd = can("sessions_end");
  const canAddSnacks = can("sessions_add_snacks");
  const canRemoveSnacks = can("sessions_remove_snacks");
  const [snacks, setSnacks] = useState([]);
  const [pendingSnackRemoval, setPendingSnackRemoval] = useState(null);
  const snackRemovalTimerRef = useRef(null);
  const snackRemovalTokenRef = useRef(0);
  const pendingSnackRemovalRef = useRef(null);
  const [, setTick] = useState(0);
  const [addSnack, setAddSnack] = useState(null); // session
  const [endModal, setEndModal] = useState(null); // session
  const [billingSessionId, setBillingSessionId] = useState(null); //currently in billing mode
  const [billingResumeSessionId, setBillingResumeSessionId] = useState(null);
  const [pendingFrame, setPendingFrame] = useState(null);
  const [billingMode, setBillingMode] = useState(false);
  const [frameModalSession, setFrameModalSession] = useState(null);
  const [frameEndPausedSessionId, setFrameEndPausedSessionId] = useState(null);
  const [clearSessionTarget, setClearSessionTarget] = useState(null);
  const [exhaustionTarget, setExhaustionTarget] = useState(null);
  const [exhaustionDuration, setExhaustionDuration] = useState(30);
  const [pendingTimerPrompts, setPendingTimerPrompts] = useState([]);
  const [pendingFoodApprovals, setPendingFoodApprovals] = useState([]);
  const [foodApprovalBusy, setFoodApprovalBusy] = useState(false);
  const dismissedExhaustionIdRef = useRef(null);
  const navigate = useNavigate();

  const activeSessionsRequestRef = useRef(null);

  const applySessions = (rows) => {
    const nextSessions = Array.isArray(rows) ? rows : [];
    setSessions(nextSessions);
    setPendingTimerPrompts(
      nextSessions.filter(
        (x) => x.game_timer_enabled && x.timer_mode === "awaiting_decision",
      ),
    );
    const exhausted = nextSessions.find((x) =>
      membershipsEnabled &&
      x.billing_type === "membership" &&
      x.membership_exhausted &&
      (
        x.membership_state?.is_expired ||
        Number(x.membership_state?.remaining_seconds_today || 0) <= 0 ||
        Number(x.membership_state?.remaining_total_seconds || 0) <= 0
      ) &&
      x.id !== dismissedExhaustionIdRef.current
    );
    if (exhausted) setExhaustionTarget(exhausted);
    else {
      setExhaustionTarget(null);
      if (!nextSessions.some((x) => x.membership_exhausted)) {
        dismissedExhaustionIdRef.current = null;
      }
    }
    return nextSessions;
  };

  const loadActiveSessions = () => {
    if (activeSessionsRequestRef.current) return activeSessionsRequestRef.current;
    const request = api.get("/sessions/active")
      .then(({ data }) => applySessions(data))
      .finally(() => {
        if (activeSessionsRequestRef.current === request) {
          activeSessionsRequestRef.current = null;
        }
      });
    activeSessionsRequestRef.current = request;
    return request;
  };

  // Full refresh is reserved for initial load and actions that can change
  // snack stock. The background timer refreshes sessions only.
  const load = async () => {
    const [rows] = await Promise.all([
      loadActiveSessions(),
      api.get("/snacks").then(({ data }) => setSnacks(Array.isArray(data) ? data : [])),
    ]);
    return rows;
  };

  useEffect(() => {
    let mounted = true;
    const initialLoad = () => load().catch((error) => {
      console.error("Sessions load failed:", error);
    });
    const refresh = () => {
      if (!mounted || document.visibilityState !== "visible") return;
      loadActiveSessions().catch((error) => {
        console.error("Active sessions refresh failed:", error);
      });
    };

    initialLoad();
    const timer = window.setInterval(refresh, 10000);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    const tickTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") setTick((x) => x + 1);
    }, 1000);

    return () => {
      mounted = false;
      window.clearInterval(timer);
      window.clearInterval(tickTimer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  // Customer QR orders requiring staff approval are surfaced as an actionable
  // notification. Poll only while this screen is visible; decisions are guarded
  // by the backend so two staff devices cannot approve the same item twice.
  const loadPendingFoodApprovals = async () => {
    if (document.visibilityState !== "visible") return;
    try {
      const { data } = await api.get("/sessions/food-approvals/pending");
      setPendingFoodApprovals(Array.isArray(data) ? data : []);
    } catch (error) {
      // Staff without kitchen/order viewing permission should not see a noisy error.
      if (![401, 403].includes(error.response?.status)) {
        console.error("Food approval notification refresh failed:", error);
      }
    }
  };

  useEffect(() => {
    loadPendingFoodApprovals();
    const timer = window.setInterval(loadPendingFoodApprovals, 5000);
    const refresh = () => {
      if (document.visibilityState === "visible") loadPendingFoodApprovals();
    };
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  const decideFoodApproval = async (item, decision) => {
    if (foodApprovalBusy) return;
    setFoodApprovalBusy(true);
    try {
      await api.patch(`/sessions/${item.session_id}/snacks/${item.line_id}/approval`, { decision });
      toast.success(decision === "accept" ? "Food order accepted" : "Food order rejected", {
        description: `${item.name} · Table ${item.table_number}`,
      });
      setPendingFoodApprovals((current) => current.filter((row) => !(row.session_id === item.session_id && row.line_id === item.line_id)));
      await Promise.all([loadPendingFoodApprovals(), loadActiveSessions()]);
      if (decision === "reject") {
        api.get("/snacks").then(({ data }) => setSnacks(Array.isArray(data) ? data : [])).catch(() => {});
      }
    } catch (error) {
      toast.error(error.response?.data?.detail || "Could not update this food order");
      await loadPendingFoodApprovals();
    } finally {
      setFoodApprovalBusy(false);
    }
  };

  useEffect(() => () => {
    if (snackRemovalTimerRef.current) {
      clearTimeout(snackRemovalTimerRef.current);
    }
  }, []);

  const commitSnackRemoval = async (token) => {
    const pending = pendingSnackRemovalRef.current;
    if (!pending || (token != null && pending.token !== token)) return;

    if (snackRemovalTimerRef.current) {
      clearTimeout(snackRemovalTimerRef.current);
      snackRemovalTimerRef.current = null;
    }

    // Claim this pending deletion before awaiting the request so a timer and
    // a billing action cannot issue the same index-based DELETE twice.
    pendingSnackRemovalRef.current = null;
    try {
      await api.delete(`/sessions/${pending.sessionId}/snacks/${pending.idx}`);
      setPendingSnackRemoval(null);
      await load();
    } catch (e) {
      pendingSnackRemovalRef.current = null;
      setPendingSnackRemoval(null);
      await load().catch(() => {});
      toast.error(formatApiErrorDetail(e.response?.data?.detail) || "Could not remove snack");
    }
  };

  const undoSnackRemoval = () => {
    if (!pendingSnackRemovalRef.current) return;
    if (snackRemovalTimerRef.current) {
      clearTimeout(snackRemovalTimerRef.current);
      snackRemovalTimerRef.current = null;
    }
    pendingSnackRemovalRef.current = null;
    setPendingSnackRemoval(null);
    toast.success("Snack restored", { description: "The snack is back in the session." });
  };

  const addSnackToSession = async (sessionId, snackId, qty) => {
    if (!canAddSnacks) return;
    try {
      await api.post(`/sessions/${sessionId}/snacks`, {
        snack_id: snackId,
        quantity: qty,
      });

      toast.success("Snack added");

      await load(); // Refresh stock and session

      // DON'T close the popup
      // setAddSnack(null);
    } catch (e) {
      toast.error(formatApiErrorDetail(e.response?.data?.detail));
    }
  };

  const removeSnack = (sessionId, idx) => {
    if (!canRemoveSnacks) return;
    if (pendingSnackRemovalRef.current) {
      toast.info("Finish the current snack deletion first", {
        description: "Undo it or wait for the 5-second timer to finish.",
      });
      return;
    }

    const token = ++snackRemovalTokenRef.current;
    const pending = { sessionId, idx, token };
    pendingSnackRemovalRef.current = pending;
    setPendingSnackRemoval(pending);

    toast.custom((toastId) => (
      <div className="w-[min(390px,calc(100vw-32px))] overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--surface-card)] shadow-2xl">
        <style>{`@keyframes cueops-snack-undo-progress { from { transform: scaleX(1); } to { transform: scaleX(0); } }`}</style>
        <div className="flex items-center gap-3 px-4 py-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-red-500/10 text-red-400">
            <Trash2 className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-theme-primary">Snack removed</div>
            <div className="text-xs text-theme-muted">You have 5 seconds to undo this action.</div>
          </div>
          <button
            type="button"
            onClick={() => {
              toast.dismiss(toastId);
              undoSnackRemoval();
            }}
            className="rounded-lg border border-green-500/40 bg-green-500/10 px-3 py-2 text-xs font-bold tracking-wide text-green-300 transition-colors hover:bg-green-500/20"
            data-testid="undo-snack-removal"
          >
            UNDO
          </button>
        </div>
        <div className="h-1 w-full bg-[var(--surface-hover)]">
          <div className="h-full origin-left bg-green-500" style={{ animation: "cueops-snack-undo-progress 5s linear forwards" }} />
        </div>
      </div>
    ), { duration: 5000, dismissible: false });

    snackRemovalTimerRef.current = setTimeout(() => {
      commitSnackRemoval(token);
    }, 5000);
  };

  const handlePauseResume = async (session) => {
    if (session.is_paused ? !canResume : !canPause) return;
    try {
      // Frame tracking applies only to traditional elapsed-time sessions.
      // Membership, Pool, PS5, and timed sessions can pause/resume directly.
      const doesNotRequireFrames =
        session.billing_type === "membership" ||
        session.game_type === "pool" ||
        session.game_type === "ps5" ||
        session.game_timer_enabled;

      if (!session.current_frame && !doesNotRequireFrames) {
        toast.error("Please start a frame first.");
        return;
      }

      if (session.is_paused) {
        await api.post(`/sessions/${session.id}/resume`);
        toast.success("Session resumed");
      } else {
        await api.post(`/sessions/${session.id}/pause`);
        toast.success("Session paused");
      }

      const { data } = await api.get("/sessions/active");
      setSessions(data);
    } catch (e) {
      toast.error(formatApiErrorDetail(e.response?.data?.detail));
    }
  };

  const continueTimer = async (session) => {
    if (!canResume) return;
    try {
      await api.post(`/sessions/${session.id}/timer/continue`);
      toast.success("Continue Normally started. Time-based pricing is now active.");
      await load();
    } catch (e) {
      toast.error(formatApiErrorDetail(e.response?.data?.detail));
    }
  };

  const extendTimer = async (session, durationMinutes) => {
    if (!canExtend) return;
    try {
      await api.post(`/sessions/${session.id}/timer/extend`, { duration_minutes: durationMinutes });
      toast.success(`${durationMinutes}-minute timer started`);
      await load();
    } catch (e) {
      toast.error(formatApiErrorDetail(e.response?.data?.detail));
    }
  };

  const endExpiredTimer = async (session) => {
    if (!canEnd) return;
    await openEndModal(session);
  };

  const clearSession = async (sessionId) => {
    if (!can("sessions_clear")) return;
    try {
      await api.delete(`/sessions/${sessionId}`);

      toast.success("Session cleared");

      setClearSessionTarget(null);

      await load();
    } catch (e) {
      toast.error(formatApiErrorDetail(e.response?.data?.detail));
    }
  };

  const openEndModal = async (session) => {
    if (!canEnd) return;
    try {
      // Commit a pending snack removal before freezing the bill snapshot.
      if (pendingSnackRemovalRef.current) {
        await commitSnackRemoval(pendingSnackRemovalRef.current.token);
      }

      // Remember whether BILLING caused the pause.
      // If the session was already paused because the frame ended
      // or because the user manually paused it, we must NOT resume
      // it when billing is cancelled.
      const billingCausedPause = !session.is_paused;

      if (billingCausedPause) {
        await api.post(`/sessions/${session.id}/pause?reason=BILLING`);
      }

      await load();

      const refreshed = (await api.get("/sessions/active")).data.find(
        (x) => x.id === session.id,
      );

      if (!refreshed) {
        throw new Error("Session not found");
      }

      // Remember whether this billing modal is responsible
      // for pausing the session.
      setBillingResumeSessionId(billingCausedPause ? session.id : null);

      // Preserve the current frame's existing information.
      // We are NOT ending the frame here.
      const currentFrame = refreshed.current_frame || {};

      const { data } = await api.post(
        `/sessions/${session.id}/finalize-preview`,
        {
          player_a: currentFrame.player_a || "",
          player_b: currentFrame.player_b || "",
          winner: currentFrame.winner || "",
          paid_by: currentFrame.paid_by || "",
          notes: currentFrame.notes || "",
        },
      );

      setBillingSessionId(session.id);

      setEndModal({
        session: data,
        snapshot: data.freeze_snapshot,
      });
    } catch (e) {
      console.error(e);

      toast.error(
        e.response?.data?.detail || e.message || "Unable to open billing",
      );
    }
  };
  const endSession = async (
    sessionId,
    discount,
    taxPercent,
    paymentsList,
    paymentNotes,
    snapshot,
    creditDetails,
  ) => {
    if (!canEnd) return;
    try {
      let data;
      if (creditDetails) {
        const response = await api.post(`/sessions/${sessionId}/end-to-credit`, {
          customer_id: creditDetails.customer.id,
          discount: Number(discount || 0),
          tax_percent: Number(taxPercent || 0),
          payment_received: Number(creditDetails.paymentReceived || 0),
          payment_method: creditDetails.paymentMethod || "cash",
          payment_notes: paymentNotes || "",
          freeze_snapshot: snapshot || null,
          idempotency_key: creditDetails.idempotencyKey,
        });
        data = response.data;
        toast.success(`Credit updated for ${creditDetails.customer.name}`);
        if (Number(creditDetails.paymentReceived || 0) > 0) {
          toast.success(`Payment received: ${inr(creditDetails.paymentReceived)}`);
        }
        // Tell the global timer listener that this session has been billed.
        // Its "session ended" popup must not remain over the final bill.
        window.dispatchEvent(new CustomEvent("cueops:session-finalized", {
          detail: { sessionId },
        }));
        setBillingSessionId(null);
        setEndModal(null);
        setBillingResumeSessionId(null);
        await load();
        navigate(`/bill/${sessionId}`, { state: { autoDownload: true } });
        return;
      }

      const payments = paymentsList || [{ method: "cash", amount: 0 }];
      const response = await api.post(`/sessions/${sessionId}/end`, {
        discount: Number(discount || 0),
        tax_percent: Number(taxPercent || 0),
        payments,
        payment_method: payments[0]?.method || "cash",
        payment_notes: paymentNotes || "",
        freeze_snapshot: snapshot || null,
      });
      data = response.data;
      toast.success(`Session ended. Bill ${data.invoice_no}`);
      // Dismiss any timer-completed popup belonging to this billed session.
      window.dispatchEvent(new CustomEvent("cueops:session-finalized", {
        detail: { sessionId },
      }));
      setBillingSessionId(null);
      setEndModal(null);
      await load();
      navigate(`/bill/${data.id}`, { state: { autoDownload: true } });
    } catch (e) {
      toast.error(formatApiErrorDetail(e.response?.data?.detail));
    }
  };

  const startFrame = async (sessionId) => {
    try {
      await api.post(`/sessions/${sessionId}/frames/start`, {
        player_a: "",
        player_b: "",
      });

      toast.success("Frame started");
      await load();
    } catch (e) {
      toast.error(formatApiErrorDetail(e.response?.data?.detail));
    }
  };
  const endFrame = async (
    sessionId,
    playerA,
    playerB,
    winner,
    paidBy,
    notes,
  ) => {
    try {
      await api.post(`/sessions/${sessionId}/frames/end`, {
        player_a: playerA,
        player_b: playerB,
        winner,
        paid_by: paidBy,
        notes: notes || "",
      });

      toast.success("Frame recorded");

      await load();
    } catch (e) {
      toast.error(formatApiErrorDetail(e.response?.data?.detail));
      throw e;
    }
  };

  return (
    <div className="cueops-page space-y-6" data-testid="sessions-page">
      {pendingFoodApprovals.length > 0 && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4" role="alertdialog" aria-modal="true" aria-label="New customer food order">
          <div className="w-full max-w-md rounded-2xl border border-amber-500/40 bg-[var(--surface-card)] p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-bold uppercase tracking-[0.2em] text-amber-400">Customer order received</div>
                <h2 className="mt-1 text-xl font-bold text-theme-primary">Approval required</h2>
                <p className="mt-1 text-sm text-theme-muted">Review the request before it is added to the bill or sent to the kitchen.</p>
              </div>
              <span className="rounded-full bg-amber-500/15 px-3 py-1 text-xs font-bold text-amber-300">{pendingFoodApprovals.length} pending</span>
            </div>
            <div className="mt-4 max-h-[45vh] space-y-3 overflow-y-auto">
              {pendingFoodApprovals.map((item) => (
                <div key={`${item.session_id}-${item.line_id}`} className="rounded-xl border border-[var(--border-default)] bg-[var(--surface-input)] p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-semibold text-theme-primary">{item.name} × {item.quantity}</div>
                      <div className="mt-1 text-xs text-theme-muted">Table {item.table_number} · {item.table_name}</div>
                      <div className="text-xs text-theme-muted">Customer: {item.customer_name || "Walk-in"}</div>
                      <div className="text-xs text-theme-muted">Station: {item.preparation_station || "Kitchen"}</div>
                    </div>
                    <div className="shrink-0 text-right font-semibold text-theme-primary">{inr(item.subtotal || 0)}</div>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <button type="button" disabled={foodApprovalBusy} onClick={() => decideFoodApproval(item, "reject")} className="h-10 rounded-lg border border-red-500/40 bg-red-500/10 font-semibold text-red-300 hover:bg-red-500/20 disabled:opacity-50">Reject</button>
                    <button type="button" disabled={foodApprovalBusy} onClick={() => decideFoodApproval(item, "accept")} className="h-10 rounded-lg bg-green-700 font-semibold text-white hover:bg-green-800 disabled:opacity-50">Accept</button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
      <div>
        <div className="text-xs uppercase tracking-[0.25em] text-green-500 font-bold mb-2">
          {i18n.t("sessions.title")}
        </div>
        <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">
          {i18n.t("sessions.activeSessions")}
        </h1>
        <p className="text-theme-muted mt-2 text-sm">
          {sessions.length} session{sessions.length !== 1 && "s"} running right
          now.
        </p>
      </div>

      {sessions.length === 0 && (
        <div className="bg-[var(--surface-card)] border border-dashed border-[var(--border-default)] rounded-2xl p-12 text-center">
          <Clock className="w-10 h-10 mx-auto text-theme-subtle" />
          <p className="text-theme-muted mt-4">
            {i18n.t("sessions.noActive")}
          </p>
          <button
            onClick={() => navigate("/tables")}
            className="mt-5 h-11 px-5 rounded-xl bg-green-700 hover:bg-green-800 text-white font-semibold"
            data-testid="goto-tables-btn"
          >
            {i18n.t("sessions.goTables")}
          </button>
        </div>
      )}


      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {sessions.map((s) => {
          const e = computeBill(
            s.rate_used,
            s.frames || [],
            s.current_frame,
            s.is_paused,
            s.pause_started_at,
            s.test_time_multiplier || 1,
          );
          const serverTableAmount = Number(s.table_amount || 0);
          const calculatedTimerAmount = s.game_timer_enabled ? getLiveGameTimerAmount(s) : 0;
          const tableAmount = s.billing_type === "membership"
            ? Number(s.membership_extra_player_charge || 0)
            : s.game_timer_enabled
              ? Math.max(serverTableAmount, calculatedTimerAmount)
              : e.tableAmount;
          const timerDisplay = s.game_timer_enabled ? formatGameTimer(s) : e.display;
          const timerColor = countdownColor(s);
          const snacksAmount = (s.snacks || []).reduce((total, item, index) => {
            if (pendingSnackRemoval?.sessionId === s.id && pendingSnackRemoval?.idx === index) return total;
            if (["pending_approval", "rejected"].includes(item.approval_status)) return total;
            return total + Number(item.subtotal || (Number(item.price || 0) * Number(item.quantity || 0)));
          }, 0);
          const bill = tableAmount + snacksAmount;
          const membershipRemaining = s.membership_state
            ? Math.max(0, Math.floor(Number(s.membership_state.remaining_seconds_today || 0) - (!s.is_paused && s.membership_state.as_of ? (Date.now() - new Date(s.membership_state.as_of).getTime()) / 1000 : 0)))
            : 0;
          const timerPromptTarget = pendingTimerPrompts.find((x) => x.id === s.id);
          const timerPromptExtendOptions = timerPromptTarget && canExtend
            ? (timerPromptTarget.managed_game_name
              ? (timerPromptTarget.managed_fixed_options || [])
              : [30, 60].map((duration_minutes) => ({ duration_minutes })))
            : [];
          const timerPromptCanContinue = Boolean(
            timerPromptTarget &&
            canResume &&
            (timerPromptTarget.managed_game_name
              ? timerPromptTarget.managed_time_based_enabled
              : timerPromptTarget.game_type !== "pool" && timerPromptTarget.game_type !== "ps5"),
          );
          return (
            <div
              key={s.id}
              data-testid={`active-session-${s.table_number}`}
              className={`relative bg-[var(--surface-card)] border ${timerColor?.border || "border-amber-500/30"} rounded-2xl overflow-hidden ${timerColor?.shadow || "shadow-[0_0_30px_rgba(245,158,11,0.05)]"}`}
            >
              <div className={`p-6 border-b border-[var(--border-default)] flex items-center justify-between gap-4 flex-wrap bg-gradient-to-r ${timerColor?.header || "from-amber-500/5"} to-transparent`}>
                <div>
                  <div className="text-xs uppercase tracking-[0.2em] text-amber-400 font-bold flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-amber-400 pulse-dot inline-block" />{" "}
                    LIVE
                  </div>
                  <div className="text-2xl font-bold mt-1">
                    Table {s.table_number}{" "}
                    <span className="text-theme-subtle text-base font-normal">
                      · {s.table?.table_name}
                    </span>
                  </div>
                  {Number(s.test_time_multiplier || 1) > 1 && (
                    <div className="inline-flex mt-2 px-2 py-1 rounded-md bg-purple-500/10 border border-purple-500/30 text-purple-300 text-[11px] font-semibold">
                      TEST MODE · {s.test_time_multiplier}x SPEED
                    </div>
                  )}
                  <div className="text-sm text-theme-muted mt-1">
                    {s.customer_name || "Walk-in"} · {membershipsEnabled && s.billing_type === "membership" ? `${s.membership_state?.plan || "Membership"} · ${s.membership_state?.member_name || "Member"}` : s.game_timer_enabled ? `${(s.game_type || "snooker").replaceAll("_", " ")} · ${s.player_count ? `${s.player_count} players` : "Package"}${s.rd_selected ? " · R.D." : ""}` : `@${inr(s.rate_used)}/hr`}
                  </div>
                  <div className="mt-1 text-xs text-theme-subtle">
                    Started {formatPreferenceDateTime(s.start_time, dateTimePreferences)}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-xs uppercase tracking-wider text-theme-subtle">
                    {membershipsEnabled && s.billing_type === "membership" ? "Daily time left" : s.game_timer_enabled ? (s.timer_mode === "countdown" ? "Time remaining" : s.timer_mode === "awaiting_decision" ? "Timer finished" : "Extra time") : "Elapsed"}
                  </div>
                  <div className={`text-3xl font-mono font-bold ${timerColor?.text || "text-amber-300"}`}>
                    {membershipsEnabled && s.billing_type === "membership" ? `${String(Math.floor(membershipRemaining / 60)).padStart(2, "0")}:${String(Math.floor(membershipRemaining % 60)).padStart(2, "0")}` : timerDisplay}
                  </div>
                </div>
              </div>
              {s.qr_access_pin && (
                <div className="mx-6 mt-4 rounded-xl border border-green-500/30 bg-green-500/5 px-4 py-3 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[11px] uppercase tracking-wider text-theme-muted font-semibold">Customer QR PIN</div>
                    <div className="text-2xl font-mono font-bold tracking-[0.25em] text-green-300">{s.qr_access_pin}</div>
                  </div>
                  <button type="button" onClick={() => { navigator.clipboard.writeText(s.qr_access_pin); toast.success("QR PIN copied"); }} className="h-9 px-3 rounded-lg border border-green-500/30 text-green-300 text-xs font-semibold">Copy PIN</button>
                </div>
              )}
              {s.game_timer_enabled && (
                <div className="px-6 pt-3 text-xs text-theme-muted">
                  {s.managed_game_name
                    ? (s.timer_mode === "countdown"
                      ? `Fixed timing · ${s.player_count} player(s) · package price locked from Game Management`
                      : `Continue normally · ${s.player_count} player(s) · ₹${Number(s.managed_time_based_billing_unit === "per_hour" ? s.managed_time_based_rate_per_hour : s.managed_time_based_rate_per_minute || 0).toFixed(2)}/${s.managed_time_based_billing_unit === "per_hour" ? "hour" : "min"}`)
                    : (s.game_type === "pool" ? `Pool fixed packages · 30 min ₹${s.pricing_snapshot?.pool?.package_30 ?? 130} / 60 min ₹${s.pricing_snapshot?.pool?.package_60 ?? 250}` : `₹${s.pricing_snapshot?.[s.game_type]?.extra_minute ?? 5}/min after each initial 30-minute block · R.D. ${s.rd_selected ? `₹${s.rd_amount ?? s.pricing_snapshot?.rd_price ?? 20} included once` : "not selected"}`)}
                </div>
              )}
              {membershipsEnabled && s.billing_type === "membership" && (
                <div className="px-6 pt-4 text-sm text-theme-secondary">
                  <span className="text-green-400 font-semibold">{i18n.t("sessions.membershipPlay")}</span>
                  <span className="mx-2">·</span>
                  {Math.floor((s.membership_state?.used_seconds_today || 0) / 60)} min used of {s.membership_state?.daily_minutes || 0} min today
                  <span className="mx-2">·</span>
                  Expires {formatPreferenceDate(s.membership_state?.expires_at, dateTimePreferences)}
                </div>
              )}
              <div className="p-6 grid grid-cols-3 gap-3">
                <Stat label="Table" value={inr(tableAmount)} />
                <Stat label="Snacks" value={inr(snacksAmount)} />
                <Stat label="Est. Bill" value={inr(bill)} accent="green" />
              </div>
              {/* Timed packages, Pool, and PS5 sessions do not use frame tracking. */}
              {!s.game_timer_enabled &&
                s.game_type !== "pool" &&
                s.game_type !== "ps5" && (
                  <div className="px-6 pb-4">
                    <FramesSection
                      session={s}
                      onOpenEndFrame={async (session, isBilling) => {
                        try {
                          setBillingMode(isBilling);

                          // Keep the existing frame pause / billing flow for
                          // traditional elapsed-time Snooker sessions.
                          if (
                            !isBilling &&
                            session.current_frame &&
                            !session.is_paused
                          ) {
                            await api.post(
                              `/sessions/${session.id}/pause?reason=FRAME_END`,
                            );

                            setFrameEndPausedSessionId(session.id);
                          }

                          await load();

                          const refreshed = (
                            await api.get("/sessions/active")
                          ).data.find((x) => x.id === session.id);

                          if (!refreshed) {
                            throw new Error("Session not found");
                          }

                          setFrameModalSession(refreshed);
                        } catch (e) {
                          toast.error(
                            formatApiErrorDetail(e.response?.data?.detail),
                          );
                        }
                      }}
                      onStartFrame={(session) => startFrame(session.id)}
                    />
                  </div>
                )}
              <div className="px-6 pb-4">
                <div className="text-xs uppercase tracking-wider text-theme-subtle font-bold mb-2">
                  Snacks ({Math.max(0, (s.snacks?.length || 0) - (pendingSnackRemoval?.sessionId === s.id ? 1 : 0))})
                </div>
                <div className="space-y-1.5 max-h-44 overflow-y-auto">
                  {(!s.snacks || s.snacks.length === 0) && (
                    <div className="text-sm text-theme-subtle italic">
                      {i18n.t("sessions.noSnacks")}
                    </div>
                  )}
                  {s.snacks?.map((it, i) => {
                    const isPendingRemoval = pendingSnackRemoval?.sessionId === s.id && pendingSnackRemoval?.idx === i;
                    return (
                    <div
                      key={`${s.id}-snack-${i}`}
                      aria-hidden={isPendingRemoval}
                      className={`flex items-center justify-between text-sm overflow-hidden transition-[max-height,opacity,transform,padding] duration-300 ease-in-out ${isPendingRemoval ? "max-h-0 -translate-x-4 scale-95 opacity-0 px-2 py-0 border-transparent pointer-events-none" : "max-h-16 translate-x-0 scale-100 opacity-100 p-2 bg-[var(--surface-input)] border border-[var(--surface-hover)] rounded-lg"}`}
                    >
                      <span className="min-w-0">
                        {it.name}{" "}
                        <span className="text-theme-subtle">× {it.quantity}</span>
                        {it.fulfillment_type === "preparation" && (
                          <span className={`ml-2 inline-flex rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            it.approval_status === "rejected" ? "bg-red-500/10 text-red-400" :
                            it.approval_status === "pending_approval" ? "bg-amber-500/10 text-amber-300" :
                            "bg-blue-500/10 text-blue-300"
                          }`}>
                            {it.approval_status === "rejected" ? "Rejected" : it.approval_status === "pending_approval" ? "Awaiting approval" : (it.prep_status || "Preparing")}
                          </span>
                        )}
                      </span>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className={`font-mono ${it.approval_status === "rejected" || it.approval_status === "pending_approval" ? "text-theme-muted line-through" : ""}`}>{it.approval_status === "rejected" || it.approval_status === "pending_approval" ? "Not charged" : inr(it.subtotal)}</span>
                        {canRemoveSnacks && <button
                          onClick={() => removeSnack(s.id, i)}
                          disabled={Boolean(pendingSnackRemoval)}
                          className="text-theme-subtle hover:text-red-400 disabled:cursor-not-allowed disabled:opacity-40 transition-colors"
                          aria-label={`Delete ${it.name}`}
                          data-testid={`remove-snack-${i}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>}
                      </div>
                    </div>
                    );
                  })}
                </div>
              </div>
              <div className="p-6 pt-2 flex gap-3">
                {canAddSnacks && <button
                  onClick={() => setAddSnack(s)}
                  data-testid={`add-snack-${s.table_number}`}
                  className="flex-1 h-11 rounded-xl bg-[var(--surface-hover)] hover:bg-[var(--border-default)] border border-[var(--border-default)] text-theme-primary font-semibold flex items-center justify-center gap-2"
                >
                  <Plus className="w-4 h-4" />
                  {i18n.t("sessions.addSnack")}
                </button>}

                {((s.is_paused && canResume) || (!s.is_paused && canPause)) && <button
                  onClick={() => handlePauseResume(s)}
                  data-testid={`pause-session-${s.table_number}`}
                  className="flex-1 h-11 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/40 text-amber-300 font-semibold flex items-center justify-center gap-2"
                >
                  {s.is_paused ? (
                    <>
                      <RotateCw className="w-4 h-4" />
                      {i18n.t("sessions.resume")}
                    </>
                  ) : (
                    <>
                      <Pause className="w-4 h-4" />
                      {s.game_timer_enabled || s.current_frame || s.billing_type === "membership" || s.game_type === "pool" || s.game_type === "ps5" ? "Pause" : "Start Frame First"}
                    </>
                  )}
                </button>}

                {can("sessions_clear") && (
                  <button
                    onClick={() => setClearSessionTarget(s)}
                    data-testid={`clear-session-${s.table_number}`}
                    className="flex-1 h-11 rounded-xl bg-gray-500/10 hover:bg-gray-500/20 border border-gray-500/30 text-theme-secondary hover:text-white font-semibold flex items-center justify-center gap-2"
                  >
                    <Trash2 className="w-4 h-4" />
                    {i18n.t("sessions.clear")}
                  </button>
                )}

                {canEnd && <button
                  onClick={async () => {
                    try {
                      await openEndModal(s);
                    } catch (e) {
                      toast.error(
                        formatApiErrorDetail(e.response?.data?.detail),
                      );
                    }
                  }}
                  data-testid={`end-session-${s.table_number}`}
                  className="flex-1 h-11 rounded-xl bg-red-900/40 hover:bg-red-900/60 border border-red-800 text-red-100 font-semibold flex items-center justify-center gap-2"
                >
                  <Square className="w-4 h-4" />
                  {i18n.t("sessions.endBill")}
                </button>}
              </div>

              {!endModal && !exhaustionTarget && timerPromptTarget && (canExtend || canResume || canEnd) && (
                <div
                  className="absolute inset-0 z-[75] bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
                  data-testid={`timer-prompt-${s.table_number}`}
                >
                  <div className="w-full max-w-md rounded-2xl border border-amber-500/40 bg-[var(--surface-card)] p-6 space-y-4 shadow-2xl">
                    <div className="text-xs uppercase tracking-[0.2em] text-amber-400 font-bold">{i18n.t("sessions.timerCompleted")}</div>
                    <h3 className="text-xl font-bold">Table {timerPromptTarget.table_number} · Continue playing?</h3>
                    <p className="text-sm text-theme-secondary">
                      The selected time has ended. Billing for this block is frozen. Ask the customer whether they want to stop or continue.
                    </p>
                    <div className="grid grid-cols-2 gap-3">
                      {[
                        ...timerPromptExtendOptions.map((option) => ({
                          key: `extend-${option.duration_minutes}`,
                          label: `Add ${option.duration_minutes} min${option.price == null ? "" : ` · ₹${option.price}`}`,
                          onClick: () => extendTimer(timerPromptTarget, Number(option.duration_minutes)),
                          className: "bg-green-700 hover:bg-green-800 text-white",
                        })),
                        ...(timerPromptCanContinue ? [{
                          key: "continue-normally",
                          label: "Continue normally",
                          onClick: () => continueTimer(timerPromptTarget),
                          className: "border border-amber-500/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/15",
                        }] : []),
                        ...(canEnd ? [{
                          key: "stop-generate-bill",
                          label: i18n.t("sessions.stopGenerateBill"),
                          onClick: () => endExpiredTimer(timerPromptTarget),
                          className: "bg-red-900/50 hover:bg-red-900/70 border border-red-800 text-red-100",
                        }] : []),
                      ].map((action, index, actions) => (
                        <button
                          key={action.key}
                          onClick={action.onClick}
                          className={`min-w-0 h-11 rounded-xl px-2 text-sm font-semibold ${action.className} ${actions.length % 2 === 1 && index === actions.length - 1 ? "col-span-2" : ""}`}
                        >
                          {action.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>


      {exhaustionTarget && (canResume || canEnd) && (
        <div className="fixed inset-0 z-[70] bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-amber-500/40 bg-[var(--surface-card)] p-6 space-y-4">
            <h3 className="text-xl font-bold text-amber-300">
              {exhaustionTarget.membership_state?.is_expired
                ? "Membership expired"
                : Number(exhaustionTarget.membership_state?.remaining_total_seconds || 0) <= 0
                  ? "Membership credits finished"
                  : "Membership allowance exhausted"}
            </h3>
            <p className="text-sm text-theme-secondary">
              {exhaustionTarget.membership_state?.member_name || exhaustionTarget.customer_name || "Member"}'s membership allowance is exhausted on Table {exhaustionTarget.table_number}. The session is paused. Continue with the game's normal pricing or end the session and generate the bill.
            </p>
            {canResume && (() => {
              const fixedOptions = Array.isArray(exhaustionTarget.managed_fixed_options)
                ? exhaustionTarget.managed_fixed_options
                : [];
              const needsFixedBlock = exhaustionTarget.game_type === "ps5"
                || exhaustionTarget.game_type === "pool"
                || (!exhaustionTarget.managed_time_based_enabled && fixedOptions.length > 0);
              const fallbackDurations = exhaustionTarget.game_type === "ps5"
                ? [30, 60, 90, 120]
                : exhaustionTarget.game_type === "pool" ? [30, 60] : [];
              const durationOptions = fixedOptions.length
                ? fixedOptions.map((option) => ({ duration_minutes: option.duration_minutes, price: option.price }))
                : fallbackDurations.map((duration_minutes) => ({ duration_minutes, price: null }));
              const selectedDuration = durationOptions.some((option) => option.duration_minutes === exhaustionDuration)
                ? exhaustionDuration
                : (durationOptions[0]?.duration_minutes || 30);
              return (
                <div className="space-y-3">
                  {needsFixedBlock && (
                    <div>
                      <label className="block text-xs font-semibold text-theme-muted mb-1">Paid time package</label>
                      <select
                        value={selectedDuration}
                        onChange={(e) => setExhaustionDuration(Number(e.target.value))}
                        className="w-full h-11 rounded-xl bg-[var(--surface-hover)] border border-[var(--border-strong)] px-3 text-theme-primary"
                        aria-label="Paid time package"
                      >
                        {durationOptions.map((option) => (
                          <option key={option.duration_minutes} value={option.duration_minutes}>
                            {option.duration_minutes} min{option.price == null ? "" : ` · ₹${option.price}`}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <button
                    className="w-full h-11 rounded-xl bg-green-700 hover:bg-green-800 text-white font-semibold"
                    onClick={async () => {
                      try {
                        await api.post(`/sessions/${exhaustionTarget.id}/continue-normal`, {
                          duration_minutes: needsFixedBlock ? selectedDuration : 30,
                        });
                        dismissedExhaustionIdRef.current = exhaustionTarget.id;
                        toast.success(needsFixedBlock ? `Paid ${selectedDuration}-minute package started.` : "Normal billing started. Playing time will now be charged at the configured rate.");
                        setExhaustionTarget(null);
                        await load();
                      } catch (e) {
                        toast.error(formatApiErrorDetail(e.response?.data?.detail));
                      }
                    }}
                  >Continue with normal billing</button>
                </div>
              );
            })()}
            {canEnd && <button
              className="w-full h-11 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-hover)] text-theme-primary font-semibold"
              onClick={async () => {
                const target = exhaustionTarget;
                dismissedExhaustionIdRef.current = target.id;
                setExhaustionTarget(null);
                try { await openEndModal(target); }
                catch (e) { toast.error(formatApiErrorDetail(e.response?.data?.detail)); }
              }}
            >{i18n.t("sessions.stopClose")} & Generate Bill</button>}
          </div>
        </div>
      )}

      {addSnack && canAddSnacks && (
        <Modal
          title={`Add snack · Table ${addSnack.table_number}`}
          onClose={() => setAddSnack(null)}
        >
          <SnackPicker
            snacks={snacks}
            onPick={(snack, qty) =>
              addSnackToSession(addSnack.id, snack.id, qty)
            }
          />
        </Modal>
      )}

      {frameModalSession && (
        <EndFrameModal
          current={frameModalSession.current_frame}
          onClose={async () => {
            try {
              // Resume if End Frame temporarily paused the session
              if (
                frameEndPausedSessionId &&
                frameEndPausedSessionId === frameModalSession?.id
              ) {
                await api.post(`/sessions/${frameEndPausedSessionId}/resume`);
              }

              // Resume if billing itself caused the pause
              if (
                billingResumeSessionId &&
                billingResumeSessionId === frameModalSession?.id
              ) {
                await api.post(`/sessions/${billingResumeSessionId}/resume`);
              }
            } catch (e) {
              console.error(e);
            }

            setFrameEndPausedSessionId(null);
            setBillingResumeSessionId(null);
            setFrameModalSession(null);
            setBillingMode(false);

            await load();
          }}
          onEnd={async (playerA, playerB, winner, paidBy, notes) => {
            // Normal End Frame
            if (!billingMode) {
              await endFrame(
                frameModalSession.id,
                playerA,
                playerB,
                winner,
                paidBy,
                notes,
              );

              setFrameEndPausedSessionId(null);
              setFrameModalSession(null);
              setBillingMode(false);

              return;
            }

            // End & Bill flow
            const session = frameModalSession;

            const frameData = {
              playerA,
              playerB,
              winner,
              paidBy,
              notes,
            };

            setPendingFrame(frameData);

            await openEndModal(session, true, frameData);

            setFrameModalSession(null);
          }}
        />
      )}

      {clearSessionTarget && can("sessions_clear") && (
        <Modal
          title="Clear Session?"
          onClose={() => setClearSessionTarget(null)}
        >
          <div className="p-5">
            <p className="text-theme-primary font-semibold text-base">
              Clear Table {clearSessionTarget.table_number}?
            </p>

            <p className="text-theme-muted text-sm mt-2 leading-6">
              This will permanently delete this active session. No bill will be
              generated and it will not appear in session history.
            </p>

            <p className="text-amber-400 text-sm mt-3">
              Any snacks added to this session will be returned to inventory.
            </p>

            <div className="flex gap-3 mt-6">
              <button
                type="button"
                onClick={() => setClearSessionTarget(null)}
                className="flex-1 h-11 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-raised)] hover:bg-[var(--surface-hover)] text-theme-secondary font-semibold"
              >
                No
              </button>

              <button
                type="button"
                onClick={() => clearSession(clearSessionTarget.id)}
                className="flex-1 h-11 rounded-xl bg-red-900/50 hover:bg-red-900/70 border border-red-800 text-red-100 font-semibold"
              >
                Yes, Clear
              </button>
            </div>
          </div>
        </Modal>
      )}
      {endModal && canEnd && (
        <Modal
          title="End session & generate bill"
          onClose={async () => {
            try {
              if (
                billingResumeSessionId &&
                billingResumeSessionId === billingSessionId
              ) {
                await api.post(`/sessions/${billingSessionId}/resume`);
              }
            } catch (e) {
              console.error(e);
            }

            setBillingSessionId(null);
            setBillingResumeSessionId(null);
            setEndModal(null);

            await load();
          }}
        >
          <EndForm
            session={endModal.session}
            snapshot={endModal.snapshot}
            onSubmit={(d, t, payments, n, creditDetails) =>
              endSession(
                endModal.session.id,
                d,
                t,
                payments,
                n,
                endModal.snapshot,
                creditDetails || null,
              )
            }
          />
        </Modal>
      )}
    </div>
  );
}

function FramesSection({ session, onOpenEndFrame, onStartFrame }) {
  const [endOpen, setEndOpen] = useState(false);
  useEffect(() => {
    const handler = (e) => {
      if (e.detail.sessionId === session.id) {
        setEndOpen(true);
      }
    };

    document.addEventListener("open-end-frame", handler);

    return () => {
      document.removeEventListener("open-end-frame", handler);
    };
  }, [session.id]);
  const frames = session.frames || [];
  const current = session.current_frame;

  // Stats
  const wins = {};
  const losses = {};
  const paid = {};
  for (const f of frames) {
    if (f.winner) wins[f.winner] = (wins[f.winner] || 0) + 1;
    if (f.loser) losses[f.loser] = (losses[f.loser] || 0) + 1;
    if (f.paid_by) paid[f.paid_by] = (paid[f.paid_by] || 0) + 1;
  }
  const players = Array.from(
    new Set(
      [
        ...Object.keys(wins),
        ...Object.keys(losses),
        current?.player_a,
        current?.player_b,
      ].filter(Boolean),
    ),
  );

  return (
    <div className="mt-2 p-4 rounded-xl bg-[var(--surface-sidebar)] border border-[var(--border-default)]">
      <div className="flex items-center justify-between mb-3">
        <div className="text-xs uppercase tracking-wider text-theme-subtle font-bold flex items-center gap-2">
          <Trophy className="w-3.5 h-3.5 text-amber-400" /> Frames ·{" "}
          {frames.length} played
        </div>

        {current ? (
          <button
            onClick={() => onOpenEndFrame(session, false)}
            data-testid={`end-frame-${session.table_number}`}
            className="text-xs h-8 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold flex items-center gap-1"
          >
            <Trophy className="w-3 h-3" />
            {i18n.t("sessions.endFrame")}
          </button>
        ) : (
          <button
            onClick={() => onStartFrame(session)}
            data-testid={`start-frame-${session.table_number}`}
            className="text-xs h-8 px-3 rounded-lg bg-green-700 hover:bg-green-800 text-white font-semibold flex items-center gap-1"
          >
            <Flag className="w-3 h-3" />
            {i18n.t("sessions.startFrame")}
          </button>
        )}
      </div>

      {current && (
        <div className="p-3 rounded-lg bg-amber-500/5 border border-amber-500/20 mb-3">
          <div className="text-xs text-amber-300 font-bold uppercase tracking-wider">
            Frame {current.frame_number} · running
          </div>
          <div className="text-sm mt-1 text-theme-secondary">
            {current.player_a || "Player A"}{" "}
            <span className="text-theme-subtle mx-2">vs</span>{" "}
            {current.player_b || "Player B"}
          </div>
        </div>
      )}

      {frames.length > 0 && (
        <div className="space-y-1.5 max-h-40 overflow-y-auto text-xs">
          {frames
            .slice()
            .reverse()
            .map((f) => (
              <div
                key={f.id}
                className="flex items-center justify-between p-2 rounded-lg bg-[var(--surface-card)] border border-[var(--surface-hover)]"
              >
                <span className="font-mono text-theme-subtle w-8">
                  #{f.frame_number}
                </span>
                <span className="flex-1 text-theme-secondary truncate">
                  <Trophy className="w-3 h-3 inline text-amber-400 mr-1" />
                  <b>{f.winner}</b> beat {f.loser}
                </span>
                <span className="text-theme-subtle font-mono mr-2">
                  {f.duration_minutes}m
                </span>
                <span className="font-bold text-green-400 font-mono">
                  {inr(f.amount || 0)}
                </span>
              </div>
            ))}
        </div>
      )}

      {players.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {players.map((p) => (
            <span
              key={p}
              className="text-[10px] px-2 py-1 rounded-full bg-[var(--surface-card)] border border-[var(--border-default)]"
            >
              {p} · <span className="text-green-400">W{wins[p] || 0}</span> ·{" "}
              <span className="text-red-400">L{losses[p] || 0}</span> ·{" "}
              <span className="text-amber-400">Paid {paid[p] || 0}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, accent }) {
  return (
    <div
      className={`p-3 rounded-xl bg-[var(--surface-input)] border ${accent === "green" ? "border-green-700/30" : "border-[var(--border-default)]"}`}
    >
      <div className="text-[10px] uppercase tracking-wider text-theme-subtle font-bold">
        {label}
      </div>
      <div
        className={`text-lg font-bold font-mono mt-1 ${accent === "green" ? "text-green-700" : "text-theme-primary"}`}
      >
        {value}
      </div>
    </div>
  );
}

function Modal({ title, onClose, children }) {
  return (
    <div
      data-testid="session-modal-backdrop"
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        data-testid="session-modal-content"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-[var(--surface-card)] border border-[var(--border-default)] rounded-2xl flex flex-col max-h-[90vh] overflow-hidden"
      >
        <div className="flex items-center justify-between p-5 border-b border-[var(--border-default)] shrink-0">
          <h3 className="text-lg font-bold">{title}</h3>
          <button
            data-testid="session-modal-close"
            onClick={onClose}
            className="w-8 h-8 rounded-lg hover:bg-[var(--surface-hover)] flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {children}
        </div>
      </div>
    </div>
  );
}

function SnackPicker({ snacks, onPick }) {
  const [q, setQ] = useState("");
  const list = useMemo(
    () => snacks.filter((s) => s.name.toLowerCase().includes(q.toLowerCase())),
    [snacks, q],
  );
  const [qty, setQty] = useState({});

  return (
    <div className="flex flex-col h-[60vh]">
      {/* Search */}
      <div className="p-5 pb-4 shrink-0">
        <input
          data-testid="snack-search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search snacks..."
          className="w-full h-11 px-4 rounded-lg bg-[var(--surface-input)] border border-[var(--border-default)] text-white placeholder:text-theme-subtle focus:outline-none focus:border-green-700"
        />
      </div>

      {/* Scrollable List */}
      <div
        className="flex-1 min-h-0 overflow-y-auto px-5 pb-5 pr-2"
        style={{
          scrollbarWidth: "thin",
          scrollbarGutter: "stable",
        }}
      >
        <div className="space-y-2">
          {list.map((s) => (
            <div
              key={s.id}
              className="flex items-center justify-between p-3 rounded-xl bg-[var(--surface-input)] border border-[var(--surface-hover)]"
            >
              <div>
                <div className="font-semibold text-sm">{s.name}</div>
                <div className="text-xs text-theme-subtle">
                  {s.category} · {inr(s.price)} · stock {s.stock_quantity}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="1"
                  defaultValue="1"
                  onChange={(e) =>
                    setQty({
                      ...qty,
                      [s.id]: parseInt(e.target.value) || 1,
                    })
                  }
                  className="w-16 h-10 px-2 rounded-lg bg-[var(--app-bg)] border border-[var(--border-default)] text-center"
                  data-testid={`qty-${s.name}`}
                />

                <button
                  disabled={s.stock_quantity <= 0}
                  onClick={() => onPick(s, qty[s.id] || 1)}
                  data-testid={`add-${s.name}`}
                  className={`h-10 px-4 rounded-lg text-white text-sm font-semibold transition-colors ${
                    s.stock_quantity <= 0
                      ? "bg-red-700 hover:bg-red-700 cursor-not-allowed"
                      : "bg-green-700 hover:bg-green-800"
                  }`}
                >
                  {s.stock_quantity <= 0 ? "Out of Stock" : "Add"}
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
function formatClock(totalSeconds) {
  const seconds = Math.max(0, Math.floor(totalSeconds || 0));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const sec = seconds % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

function formatGameTimer(session) {
  const speed = Number(session.test_time_multiplier || 1);
  if (session.timer_mode === "awaiting_decision") return "00:00:00";
  if (session.is_paused) {
    if (session.timer_mode === "countdown") return formatClock(session.timer_remaining_seconds);
    const elapsed = (session.game_billing_segments || []).filter((x) => x.kind === "countup").reduce((sum, x) => sum + Number(x.elapsed_seconds || 0), 0);
    return formatClock(elapsed);
  }
  if (session.timer_mode === "countdown") {
    const elapsed = session.timer_started_at ? ((Date.now() - new Date(session.timer_started_at).getTime()) / 1000) * Number(session.test_time_multiplier || 1) : 0;
    return formatClock(Math.max(0, Number(session.timer_remaining_seconds || 0) - elapsed));
  }
  if (session.timer_mode === "countup") {
    const segments = session.game_billing_segments || [];
    const elapsed = segments.filter((x) => x.kind === "countup").reduce((sum, x) => {
      const live = x.started_at ? Math.max(0, ((Date.now() - new Date(x.started_at).getTime()) / 1000) * speed) : 0;
      return sum + Number(x.elapsed_seconds || 0) + live;
    }, 0);
    return formatClock(elapsed);
  }
  return "00:00:00";
}

function computeBill(
  rate,
  frames = [],
  currentFrame = null,
  isPaused = false,
  pauseStartedAt = null,
  multiplier = 1,
) {
  const now = Date.now();

  // Calculate exact time from completed frames
  let seconds = frames.reduce((total, frame) => {
    if (!frame.start_time || !frame.end_time) {
      return total;
    }

    const start = new Date(frame.start_time).getTime();
    const end = new Date(frame.end_time).getTime();

    const frameSeconds = Math.max(
      0,
      ((end - start) / 1000 - Number(frame.paused_seconds || 0)) * Number(multiplier || 1),
    );

    return total + frameSeconds;
  }, 0);

  // Add only the currently running frame
  if (currentFrame?.start_time) {
    const frameStart = new Date(currentFrame.start_time).getTime();

    let currentFrameSeconds = Math.max(0, ((now - frameStart) / 1000) * Number(multiplier || 1));

    // Subtract pauses during this frame
    currentFrameSeconds -= Number(currentFrame.paused_seconds || 0);

    // If currently paused, stop at pause time
    if (isPaused && pauseStartedAt) {
      currentFrameSeconds -= Math.max(
        0,
        ((now - new Date(pauseStartedAt).getTime()) / 1000) * Number(multiplier || 1),
      );
    }

    seconds += Math.max(0, currentFrameSeconds);
  }

  seconds = Math.floor(seconds);

  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;

  const display =
    `${String(h).padStart(2, "0")}:` +
    `${String(m).padStart(2, "0")}:` +
    `${String(s).padStart(2, "0")}`;

  const hoursPrecise = seconds / 3600;

  const tableAmount = Math.round(hoursPrecise * rate * 100) / 100;

  return {
    seconds,
    minutes: Math.floor(seconds / 60),
    hoursPrecise,
    display,
    tableAmount,
  };
}

function EndForm({ session, snapshot, onSubmit }) {
  const { moduleEnabled } = useAuth();
  const creditEnabled = moduleEnabled("credit_management");
  const [discount, setDiscount] = useState(0);
  const [billingType, setBillingType] = useState("normal");
  const [customerSearch, setCustomerSearch] = useState("");
  const [customerResults, setCustomerResults] = useState([]);
  const [selectedCustomer, setSelectedCustomer] = useState(null);
  const [customerLoading, setCustomerLoading] = useState(false);
  const [paymentNow, setPaymentNow] = useState(false);
  const [paymentReceived, setPaymentReceived] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [creditSubmitting, setCreditSubmitting] = useState(false);
  const [creditIdempotencyKey] = useState(() => globalThis.crypto?.randomUUID?.() || `session-credit-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const [tax, setTax] = useState(0);
  const [notes, setNotes] = useState("");
  const [split, setSplit] = useState(false);
  const [singleMethod, setSingleMethod] = useState("cash");
  const [amounts, setAmounts] = useState({ cash: "", upi: "", card: "", bank: "" });

  useEffect(() => {
    if (!creditEnabled && billingType === "credit") setBillingType("normal");
  }, [creditEnabled, billingType]);

  useEffect(() => {
    const query = customerSearch.trim();
    if (!creditEnabled || billingType !== "credit" || query.length < 2 || selectedCustomer) {
      setCustomerResults([]);
      return undefined;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        setCustomerLoading(true);
        const response = await api.get("/credit/customers", { params: { search: query, limit: 12 } });
        if (!cancelled) setCustomerResults(Array.isArray(response.data) ? response.data : []);
      } catch (error) {
        if (!cancelled) toast.error(formatApiErrorDetail(error.response?.data?.detail) || "Customer search failed");
      } finally {
        if (!cancelled) setCustomerLoading(false);
      }
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [creditEnabled, billingType, customerSearch, selectedCustomer]);

  const freezeSecs = snapshot?.duration_seconds ?? 0;
  const h = Math.floor(freezeSecs / 3600);
  const m = Math.floor((freezeSecs % 3600) / 60);
  const sec = freezeSecs % 60;
  const frozenDisplay = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  const tableAmount = Number(snapshot?.table_amount ?? 0);
  const snacksAmount = Number(snapshot?.snacks_amount ?? session.snacks_amount ?? 0);
  const happyHours = session.happy_hours || {};
  const happyHoursDiscount = happyHours.applied
    ? (happyHours.discount_type === "percent"
      ? Math.round(tableAmount * Number(happyHours.discount_value || 0) / 100 * 100) / 100
      : Math.min(tableAmount, Number(happyHours.discount_value || 0)))
    : 0;
  const subtotal = tableAmount + snacksAmount - happyHoursDiscount - Number(discount || 0);
  const taxAmount = (subtotal * Number(tax || 0)) / 100;
  const total = Math.round((subtotal + taxAmount) * 100) / 100;
  const METHODS = [
    { k: "cash", label: "Cash" },
    { k: "upi", label: "UPI" },
    { k: "card", label: "Card" },
    { k: "bank", label: "Bank" },
  ];
  const enteredTotal = Object.values(amounts).reduce((sum, value) => sum + Number(value || 0), 0);
  const remaining = total - enteredTotal;
  const balanced = Math.abs(remaining) < 0.01;
  const previousDue = Number(selectedCustomer?.outstanding ?? selectedCustomer?.current_balance ?? selectedCustomer?.balance ?? 0);
  const previousAdvance = Number(selectedCustomer?.advance ?? selectedCustomer?.advance_balance ?? 0);
  const received = paymentNow ? Math.max(0, Number(paymentReceived || 0)) : 0;
  const totalDueBeforePayment = Math.max(0, previousDue + total - Math.min(previousAdvance, total));
  const dueAfterPayment = Math.max(0, totalDueBeforePayment - received);
  const advanceAfterPayment = Math.max(0, previousAdvance - Math.min(previousAdvance, total)) + Math.max(0, received - totalDueBeforePayment);
  const changeDue = Math.max(0, received - totalDueBeforePayment);

  const submit = async () => {
    if (billingType === "credit" && creditEnabled) {
      if (!selectedCustomer) return toast.error("Search and select a credit customer first.");
      if (paymentNow && (!Number.isFinite(Number(paymentReceived)) || Number(paymentReceived) <= 0)) {
        return toast.error("Enter the amount received, or select No payment.");
      }
      setCreditSubmitting(true);
      try {
        await onSubmit(discount, tax, [], notes, {
          customer: selectedCustomer,
          paymentReceived: received,
          paymentMethod,
          idempotencyKey: creditIdempotencyKey,
        });
      } finally {
        setCreditSubmitting(false);
      }
      return;
    }

    let payments;
    if (split) {
      if (!balanced) return toast.error(`Payments don't match. Remaining ₹${remaining.toFixed(2)}`);
      payments = Object.entries(amounts)
        .filter(([, value]) => Number(value) > 0)
        .map(([method, value]) => ({ method, amount: Number(value) }));
      if (!payments.length) return toast.error("Enter at least one payment amount");
    } else {
      payments = [{ method: singleMethod, amount: total }];
    }
    await onSubmit(discount, tax, payments, notes, null);
  };

  return (
    <div className="flex flex-col min-h-0 flex-1" data-testid="end-form-frozen">
      <div className="px-5 py-5 pr-7 space-y-4 overflow-y-auto flex-1">
        {!session.game_timer_enabled && (session.frames || []).length > 0 && (
          <div className="p-3 rounded-xl bg-[var(--surface-input)] border border-[var(--border-default)]">
            <div className="text-[10px] uppercase tracking-wider text-theme-subtle font-bold mb-2">{i18n.t("sessions.frameBreakdown")}</div>
            <div className="space-y-1 max-h-32 overflow-y-auto text-xs">
              {(session.frames || []).map((frame) => (
                <div key={frame.id} className="flex items-center justify-between">
                  <span className="text-theme-muted">Frame {frame.frame_number} · {frame.duration_minutes}m</span>
                  <span className="font-bold font-mono text-theme-primary">{inr(frame.amount || 0)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Stat label="Duration" value={frozenDisplay} />
          <Stat label="Table" value={inr(tableAmount)} />
          <Stat label="Snacks" value={inr(snacksAmount)} />
          <Stat label="Subtotal" value={inr(tableAmount + snacksAmount)} />
        </div>

        {(session.snacks || []).some((item) => item.fulfillment_type === "preparation") && (
          <div className="rounded-xl border border-[var(--border-default)] bg-[var(--surface-input)] p-3 space-y-2">
            <div className="text-[10px] uppercase tracking-wider font-bold text-theme-muted">Food order status</div>
            {(session.snacks || []).filter((item) => item.fulfillment_type === "preparation").map((item, index) => {
              const rejected = item.approval_status === "rejected";
              const waiting = item.approval_status === "pending_approval";
              const status = rejected ? "Rejected · not charged" : waiting ? "Awaiting approval · not charged" : (item.prep_status || "Preparing");
              return <div key={item.line_id || `${item.snack_id}-${index}`} className="flex items-center justify-between gap-3 text-xs">
                <span className="min-w-0 truncate text-theme-secondary">{item.name} × {item.quantity}</span>
                <span className={`shrink-0 font-semibold ${rejected ? "text-red-400" : waiting ? "text-amber-300" : "text-blue-300"}`}>{status}</span>
              </div>;
            })}
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div>
            {happyHoursDiscount > 0 && (
              <div className="mb-2 text-xs text-green-400">Happy Hours discount: -{inr(happyHoursDiscount)}</div>
            )}
            <div className="text-xs uppercase tracking-wider text-theme-muted font-semibold mb-2">{i18n.t("sessions.additionalDiscount")}</div>
            <input data-testid="end-discount" type="number" min="0" value={discount} onChange={(e) => setDiscount(e.target.value)} className="w-full h-11 px-3 rounded-lg bg-[var(--surface-input)] border border-[var(--border-default)] text-white focus:outline-none focus:border-green-700" />
          </div>
          <div>
            <div className="text-xs uppercase tracking-wider text-theme-muted font-semibold mb-2">{i18n.t("sessions.tax")}</div>
            <input data-testid="end-tax" type="number" min="0" value={tax} onChange={(e) => setTax(e.target.value)} className="w-full h-11 px-3 rounded-lg bg-[var(--surface-input)] border border-[var(--border-default)] text-white focus:outline-none focus:border-green-700" />
          </div>
        </div>

        <div className="space-y-2">
          <div className="text-xs uppercase tracking-wider text-theme-muted font-semibold">{i18n.t("sessions.billingType")}</div>
          <div className={`grid ${creditEnabled ? "grid-cols-2" : "grid-cols-1"} gap-2`}>
            <button type="button" data-testid="billing-normal" aria-pressed={billingType === "normal"} onClick={() => setBillingType("normal")} className={`rounded-xl border p-3 text-left transition-colors ${billingType === "normal" ? "border-green-600 bg-green-700/15 text-green-300" : "border-[var(--border-strong)] bg-[var(--surface-input)] text-theme-secondary"}`}>
              <div className="font-semibold text-sm">{i18n.t("sessions.normalBilling")}</div><div className="text-[11px] mt-1 opacity-70">Receive full payment now</div>
            </button>
{creditEnabled && (
            <button type="button" data-testid="billing-credit" aria-pressed={billingType === "credit"} onClick={() => setBillingType("credit")} className={`rounded-xl border p-3 text-left transition-colors ${billingType === "credit" ? "border-amber-500 bg-amber-500/10 text-amber-300" : "border-[var(--border-strong)] bg-[var(--surface-input)] text-theme-secondary"}`}>
              <div className="font-semibold text-sm">Add to Credit</div><div className="text-[11px] mt-1 opacity-70">Add unpaid amount to customer account</div>
            </button>
            )}
          </div>
        </div>

        {billingType === "credit" && creditEnabled ? (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 space-y-3" data-testid="add-to-credit-panel">
            <div className="text-xs font-semibold uppercase tracking-wider text-amber-300">Find credit customer</div>
            {selectedCustomer ? (
              <div className="rounded-lg border border-[var(--border-strong)] bg-[var(--surface-input)] p-3 space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0"><div className="font-semibold text-theme-primary truncate">{selectedCustomer.name}</div><div className="text-xs text-theme-muted">{selectedCustomer.mobile || "No phone number"}</div></div>
                  <button type="button" onClick={() => { setSelectedCustomer(null); setCustomerSearch(""); setPaymentNow(false); setPaymentReceived(""); }} className="text-xs text-amber-300">Change</button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Stat label="Current outstanding" value={inr(previousDue)} />
                  <Stat label="Current advance" value={inr(previousAdvance)} accent="green" />
                </div>
                <div className="rounded-lg bg-[#0b0b0b] border border-[var(--border-strong)] p-3 text-xs space-y-1.5">
                  <div className="flex justify-between text-theme-muted"><span>Today's bill</span><span>{inr(total)}</span></div>
                  <div className="flex justify-between text-theme-muted"><span>Balance before payment</span><span>{inr(totalDueBeforePayment)}</span></div>
                </div>
                <div>
                  <div className="text-xs font-semibold text-theme-secondary mb-2">Is the customer making a payment now?</div>
                  <div className="grid grid-cols-2 gap-2">
                    <button type="button" data-testid="credit-payment-no" aria-pressed={!paymentNow} onClick={() => { setPaymentNow(false); setPaymentReceived(""); }} className={`h-10 rounded-lg border text-sm font-semibold ${!paymentNow ? "border-amber-500 bg-amber-500/10 text-amber-200" : "border-[var(--border-strong)] text-theme-muted"}`}>No</button>
                    <button type="button" data-testid="credit-payment-yes" aria-pressed={paymentNow} onClick={() => { setPaymentNow(true); setPaymentReceived((value) => value || String(total)); }} className={`h-10 rounded-lg border text-sm font-semibold ${paymentNow ? "border-green-600 bg-green-700/10 text-green-200" : "border-[var(--border-strong)] text-theme-muted"}`}>Yes</button>
                  </div>
                </div>
                {paymentNow && (
                  <div className="grid grid-cols-2 gap-2">
                    <label className="text-xs text-theme-muted">Amount received (₹)<input data-testid="credit-payment-amount" type="number" min="0.01" step="0.01" value={paymentReceived} onChange={(e) => setPaymentReceived(e.target.value)} className="mt-1 w-full h-10 px-3 rounded-lg bg-[var(--surface-sidebar)] border border-[var(--border-strong)] text-white" /></label>
                    <label className="text-xs text-theme-muted">Payment method<select data-testid="credit-payment-method" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)} className="mt-1 w-full h-10 px-3 rounded-lg bg-[var(--surface-sidebar)] border border-[var(--border-strong)] text-white"><option value="cash">{i18n.t("sessions.cash")}</option><option value="upi">UPI</option><option value="card">{i18n.t("sessions.card")}</option><option value="bank">{i18n.t("sessions.bank")}</option></select></label>
                  </div>
                )}
                <div className="rounded-lg bg-[var(--surface-input)] border border-[var(--border-strong)] p-3 text-xs space-y-2" data-testid="credit-live-summary">
                  <div className="flex justify-between text-theme-muted"><span>Payment received</span><span>{inr(received)}</span></div>
                  <div className="flex justify-between font-semibold"><span className="text-theme-secondary">Remaining outstanding</span><span className="text-amber-300">{inr(dueAfterPayment)}</span></div>
                  <div className="flex justify-between font-semibold"><span className="text-theme-secondary">Advance balance after payment</span><span className="text-green-300">{inr(advanceAfterPayment)}</span></div>
                  {changeDue > 0 && <div className="flex justify-between font-semibold text-blue-300"><span>Extra payment added to advance</span><span>{inr(changeDue)}</span></div>}
                  <div className="text-[10px] text-theme-subtle">Payment first settles today's bill and previous outstanding. Any excess becomes customer advance.</div>
                </div>
              </div>
            ) : (
              <>
                <input data-testid="credit-customer-search" value={customerSearch} onChange={(e) => setCustomerSearch(e.target.value)} placeholder="Search by customer name or phone number…" className="w-full h-11 px-3 rounded-lg bg-[var(--surface-input)] border border-[var(--border-strong)] text-white placeholder:text-theme-subtle outline-none focus:border-amber-500" />
                {customerLoading && <div className="text-xs text-theme-subtle">{i18n.t("sessions.searching")}</div>}
                {customerResults.length > 0 && <div className="max-h-48 overflow-y-auto rounded-lg border border-[var(--border-strong)] divide-y divide-[var(--border-default)]">{customerResults.map((customer) => <button key={customer.id} type="button" onClick={() => { setSelectedCustomer(customer); setCustomerResults([]); setPaymentNow(false); setPaymentReceived(""); }} className="w-full p-3 text-left hover:bg-[var(--surface-raised)]"><div className="text-sm font-semibold text-white">{customer.name}</div><div className="text-xs text-theme-subtle">{customer.mobile || "No phone"} · Outstanding {inr(customer.outstanding ?? customer.current_balance ?? customer.balance ?? 0)} · Advance {inr(customer.advance ?? customer.advance_balance ?? 0)}</div></button>)}</div>}
                {customerSearch.trim().length >= 2 && !customerLoading && customerResults.length === 0 && <div className="text-xs text-theme-subtle">{i18n.t("sessions.noCustomer")}</div>}
                {customerSearch.trim().length < 2 && <div className="text-[11px] text-theme-subtle">Type at least 2 characters or digits to search.</div>}
              </>
            )}
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between p-3 rounded-xl bg-[var(--surface-input)] border border-[var(--border-default)]">
              <div><div className="text-xs uppercase tracking-wider text-theme-muted font-semibold">{i18n.t("sessions.splitPayment")}</div><div className="text-[11px] text-theme-subtle">{i18n.t("sessions.splitDescription")}</div></div>
              <button type="button" data-testid="toggle-split" onClick={() => setSplit((value) => !value)} className={`w-11 h-6 rounded-full flex items-center transition-colors ${split ? "bg-green-600 justify-end" : "bg-[var(--border-default)] justify-start"}`}><div className="w-5 h-5 rounded-full bg-white mx-0.5" /></button>
            </div>
            {!split ? (
              <div><div className="text-xs uppercase tracking-wider text-theme-muted font-semibold mb-2">{i18n.t("sessions.paymentMethod")}</div><div className="grid grid-cols-4 gap-1.5">{METHODS.map((method) => <button key={method.k} type="button" onClick={() => setSingleMethod(method.k)} data-testid={`method-${method.k}`} className={`h-11 rounded-lg text-xs font-bold uppercase tracking-wider border transition-all ${singleMethod === method.k ? "bg-green-700 border-green-700 text-white" : "bg-[var(--surface-input)] border-[var(--border-default)] text-theme-muted hover:border-green-700/40"}`}>{method.label}</button>)}</div></div>
            ) : (
              <div className="space-y-2"><div className="text-xs uppercase tracking-wider text-theme-muted font-semibold">Split Amounts</div>{METHODS.map((method) => <div key={method.k} className="flex items-center gap-3"><label className="w-20 text-xs font-bold uppercase tracking-wider text-theme-muted">{method.label}</label><input type="number" min="0" step="0.01" value={amounts[method.k]} onChange={(e) => setAmounts({ ...amounts, [method.k]: e.target.value })} data-testid={`split-${method.k}`} className="flex-1 h-10 px-3 rounded-lg bg-[var(--surface-input)] border border-[var(--border-default)] text-white focus:outline-none focus:border-green-700 font-mono" /></div>)}<div className={`p-3 rounded-lg text-sm flex items-center justify-between border ${balanced ? "border-green-700/40 bg-green-700/10 text-green-300" : "border-amber-500/40 bg-amber-500/10 text-amber-300"}`}><span>{balanced ? "Balanced ✓" : "Remaining"}</span><span className="font-mono font-bold">{inr(Math.abs(remaining))}</span></div></div>
            )}
          </>
        )}

        <div><div className="text-xs uppercase tracking-wider text-theme-muted font-semibold mb-2">Notes (optional)</div><input data-testid="end-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ref no., customer note…" className="w-full h-11 px-3 rounded-lg bg-[var(--surface-input)] border border-[var(--border-default)] text-white focus:outline-none focus:border-green-700" /></div>
      </div>

      <div className="p-5 pt-4 border-t border-[var(--border-default)] bg-[var(--surface-card)] shrink-0 space-y-3">
        <div className="p-3 rounded-xl bg-green-700/10 border border-green-700/30 flex items-center justify-between">
          <div><div className="text-[10px] uppercase tracking-wider text-green-300/80 font-bold">{i18n.t("sessions.grandTotal")}</div><div className="text-2xl font-bold font-mono text-green-400" data-testid="frozen-total">{inr(total)}</div></div>
          <Receipt className="w-7 h-7 text-green-400" />
        </div>
        <button onClick={submit} disabled={creditSubmitting || (billingType === "credit" && !selectedCustomer)} data-testid="confirm-end-session" className="w-full h-12 rounded-xl bg-green-700 hover:bg-green-800 disabled:opacity-50 text-white font-semibold">
          {creditSubmitting ? "Saving…" : billingType === "credit" && creditEnabled ? "Confirm Credit & End Session" : "End Session & Generate Bill"}
        </button>
      </div>
    </div>
  );
}
