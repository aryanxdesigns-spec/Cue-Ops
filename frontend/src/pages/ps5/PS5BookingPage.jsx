import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  CalendarDays, Plus, ChevronLeft, ChevronRight, Clock3
} from "lucide-react";
import { toast } from "sonner";
import api, { formatApiErrorDetail, inr } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import PageState from "@/components/states/PageState";
import PageSkeleton from "@/components/states/PageSkeleton";
import PhoneNumberInput from "@/components/PhoneNumberInput";

const money = (n) => inr(Number(n || 0));
const formatDuration = (minutes) => {
  if (minutes === 30) return "30 minutes";
  if (minutes < 60) return `${minutes} minutes`;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder ? `${hours} hour 30 minutes` : `${hours} ${hours === 1 ? "hour" : "hours"}`;
};
const pad = (n) => String(n).padStart(2, "0");
const dateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localDateTime = (date, time) => new Date(`${date}T${time}:00`);
const fmt = (value) => new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

function getActiveSessionReleaseTime(session) {
  if (!session) return null;

  // Membership sessions release the station when today's usable credit ends.
  if (session.billing_type === "membership") {
    if (session.membership_exhausted && session.pause_started_at) {
      const exhaustedAt = new Date(session.pause_started_at);
      return Number.isNaN(exhaustedAt.getTime()) ? null : exhaustedAt;
    }

    if (session.is_paused || !session.membership_state) return null;

    const dailyRemaining = Math.max(
      0,
      Number(session.membership_state.remaining_seconds_today || 0)
    );
    const totalRemaining = Math.max(
      0,
      Number(session.membership_state.remaining_total_seconds || 0)
    );
    const creditSeconds = Math.min(dailyRemaining, totalRemaining);
    let availableAt = new Date(Date.now() + creditSeconds * 1000);

    const expiry = session.membership_state.expires_at
      ? new Date(session.membership_state.expires_at)
      : null;
    if (expiry && !Number.isNaN(expiry.getTime()) && expiry < availableAt) {
      availableAt = expiry;
    }
    return availableAt;
  }

  if (!session.game_timer_enabled || session.is_paused) return null;
  if (session.timer_mode === "awaiting_decision") {
    if (!session.timer_expired_at) return null;
    const expiredAt = new Date(session.timer_expired_at);
    return Number.isNaN(expiredAt.getTime()) ? null : expiredAt;
  }
  if (session.timer_mode !== "countdown" || !session.timer_started_at) return null;

  const startedAt = new Date(session.timer_started_at);
  if (Number.isNaN(startedAt.getTime())) return null;
  return new Date(startedAt.getTime() + Number(session.timer_remaining_seconds || 0) * 1000);
}

function formatClockTime(value) {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
}

function getStationAvailability(station, start, end, bookings, activeSessions) {
  if (String(station.status || "").toLowerCase() === "maintenance") {
    return {
      conflict: { type: "station", label: "Maintenance" },
      statusLabel: "Under maintenance · bookings unavailable",
      statusType: "blocked",
    };
  }

  const active = activeSessions.find(s => s.table_id === station.id);
  if (active) {
    const availableAt = getActiveSessionReleaseTime(active);
    const hasScheduledRelease = availableAt && !Number.isNaN(availableAt.getTime());
    const releaseLabel = hasScheduledRelease ? formatClockTime(availableAt) : "";

    // A fixed countdown has a predictable release time. A normal/count-up
    // session has no scheduled end and must stay blocked until staff ends it.
    const conflict = !hasScheduledRelease || start < availableAt
      ? {
          type: "session",
          label: hasScheduledRelease
            ? `Playing until ${releaseLabel}`
            : "Currently playing · no scheduled end",
          availableAt: hasScheduledRelease ? availableAt : null,
        }
      : null;

    return {
      conflict,
      activeSession: active,
      availableAt: hasScheduledRelease ? availableAt : null,
      statusLabel: hasScheduledRelease
        ? `Session running · expected free at ${releaseLabel}`
        : "Currently playing · unavailable until session ends",
      statusType: conflict ? "blocked" : "available",
    };
  }

  if (String(station.status || "").toLowerCase() === "running") {
    return {
      conflict: { type: "station", label: "Currently running · no scheduled end" },
      statusLabel: "Currently playing · unavailable until session ends",
      statusType: "blocked",
    };
  }

  const conflict = bookings.find(b => b.table_id === station.id && b.status === "confirmed" &&
    new Date(b.start_at) < end && new Date(b.end_at) > start);
  if (conflict) {
    return {
      conflict: { type: "booking", label: `Booked · ${conflict.customer_name}`, booking: conflict },
      statusLabel: `Booked from ${formatClockTime(conflict.start_at)} to ${formatClockTime(conflict.end_at)}`,
      statusType: "blocked",
    };
  }

  return {
    conflict: null,
    statusLabel: "Free for the selected booking time",
    statusType: "available",
  };
}

export default function PS5Bookings() {
  const navigate = useNavigate();
  const { can, moduleEnabled } = useAuth();
  const membershipsEnabled = moduleEnabled("memberships");
  const canCreateBooking = can("bookings_create") || can("ps5_create_booking");
  const canStartSession = can("sessions_start");
  const [tables, setTables] = useState([]);
  const [games, setGames] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [activeSessions, setActiveSessions] = useState([]);
  const [memberships, setMemberships] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [saving, setSaving] = useState(false);
  const initialTime = useMemo(() => {
    const d = new Date();
    d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0);
    d.setHours(d.getHours() + 1);
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }, []);
  const [form, setForm] = useState({
    game_type: "", table_id: "", start_date: dateKey(new Date()), start_time: initialTime,
    duration_minutes: 0, customer_name: "", phone: "", player_count: 0,
    billing_type: "normal", membership_id: "", notes: ""
  });

  const startAt = useMemo(() => localDateTime(form.start_date, form.start_time), [form.start_date, form.start_time]);
  const endAt = useMemo(() => new Date(startAt.getTime() + Number(form.duration_minutes) * 60000), [startAt, form.duration_minutes]);
  const selectedGame = games.find(game =>
    (game.normalized_name || game.name || "").toLowerCase().replace(/\s+/g, "_") === form.game_type
  );
  const gameMembershipEnabled = membershipsEnabled && selectedGame?.membership_enabled === true;
  const selectedMember = memberships.find(m => m.id === form.membership_id);
  const membershipDailyRemainingSeconds = selectedMember
    ? Math.max(0, Number(selectedMember.remaining_seconds_today || 0))
    : 0;
  const membershipTotalRemainingSeconds = selectedMember
    ? Math.max(0, Number(selectedMember.remaining_total_seconds || 0))
    : 0;
  const membershipReservedSeconds = selectedMember
    ? bookings
        .filter(b => b.membership_id === selectedMember.id && b.game_type === form.game_type && b.status === "confirmed")
        .reduce((total, b) => {
          const bookingStart = new Date(b.start_at);
          const bookingEnd = new Date(b.end_at);
          const dayStart = localDateTime(form.start_date, "00:00");
          const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
          return total + Math.max(0, Math.min(bookingEnd, dayEnd) - Math.max(bookingStart, dayStart)) / 1000;
        }, 0)
    : 0;
  const membershipRemainingMinutes = Math.max(
    0,
    Math.floor((Math.min(membershipDailyRemainingSeconds, membershipTotalRemainingSeconds) - membershipReservedSeconds) / 60)
  );



  const load = useCallback(async (quiet = false) => {
    if (!quiet) { setLoading(true); setLoadError(null); }
    try {
      const [t, b, s, g] = await Promise.all([
        api.get("/tables"),
        api.get("/bookings"),
        api.get("/sessions/active"),
        api.get("/booking-games")
      ]);
      const rows = Array.isArray(t.data) ? t.data : (t.data?.tables || []);
      const enabledGames = Array.isArray(g.data) ? g.data : [];
      setGames(enabledGames);
      setTables(rows);
      setBookings(Array.isArray(b.data) ? b.data : []);
      setActiveSessions(Array.isArray(s.data) ? s.data.filter(x => rows.some(t => t.id === x.table_id)) : []);
      setForm(current => {
        if (current.game_type || !enabledGames.length) return current;
        const firstGame = enabledGames[0];
        const firstType = (firstGame.normalized_name || firstGame.name || "").toLowerCase().replace(/\s+/g, "_");
        const config = firstGame.booking_pricing || {};
        const playerOptions = (config.mode === "custom" ? config.player_options : firstGame.player_options) || [];
        const firstPlayer = playerOptions.find(row => (row.pricing_options || []).some(option => option.enabled !== false && option.type === "fixed_duration"));
        const firstDuration = (firstPlayer?.pricing_options || []).find(option => option.enabled !== false && option.type === "fixed_duration")?.duration_minutes || 0;
        return { ...current, game_type: firstType, player_count: Number(firstPlayer?.players || 0), duration_minutes: Number(firstDuration) };
      });
    } catch (e) {
      const message = formatApiErrorDetail(e.response?.data?.detail) || "Could not load bookings and availability.";
      if (!quiet) setLoadError(message);
      else toast.error(message);
    } finally { setLoading(false); }
  }, [membershipsEnabled]);

  useEffect(() => {
    load();
    const timer = setInterval(() => load(true), 30000);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    let cancelled = false;
    if (!membershipsEnabled || !selectedGame?.membership_enabled || !selectedGame?.id) {
      setMemberships([]);
      setForm(current => current.billing_type === "membership"
        ? { ...current, billing_type: "normal", membership_id: "" }
        : current);
      return () => { cancelled = true; };
    }
    setMemberships([]);
    api.get(`/memberships?game_id=${encodeURIComponent(selectedGame.id)}`)
      .then(({ data }) => {
        if (cancelled) return;
        setMemberships((data || []).filter(member =>
          !member.is_expired &&
          Number(member.remaining_total_seconds || 0) > 0 &&
          Number(member.remaining_seconds_today || 0) > 0
        ));
      })
      .catch(error => {
        if (!cancelled) {
          setMemberships([]);
          toast.error(formatApiErrorDetail(error.response?.data?.detail || "Could not load eligible memberships."));
        }
      });
    return () => { cancelled = true; };
  }, [membershipsEnabled, selectedGame?.id, selectedGame?.membership_enabled]);

  
  const gameTables = tables.filter(t => (t.supported_games || [t.game_type]).includes(form.game_type));
  const bookingConfig = selectedGame?.booking_pricing || {};
  const bookingPlayerOptions = bookingConfig.mode === "custom"
    ? (bookingConfig.player_options || [])
    : (selectedGame?.player_options || []);
  const selectedPlayerPricing = bookingPlayerOptions.find(row => Number(row.players) === Number(form.player_count));
  const activeBookingOptions = (selectedPlayerPricing?.pricing_options || []).filter(option => option.enabled !== false);
  const availableDurations = [...new Set(activeBookingOptions
    .filter(option => option.type === "fixed_duration")
    .map(option => Number(option.duration_minutes))
    .filter(value => Number.isFinite(value) && value > 0))]
    .filter(value => form.billing_type !== "membership" || value <= membershipRemainingMinutes)
    .sort((a, b) => a - b);
  const selectedFixedPrice = activeBookingOptions.find(option =>
    option.type === "fixed_duration" && Number(option.duration_minutes) === Number(form.duration_minutes)
  );
  const selectedTimeRate = activeBookingOptions.find(option => option.type === "time_based");
  const baseBookingAmount = selectedFixedPrice
    ? Number(selectedFixedPrice.price || 0)
    : selectedTimeRate
      ? Number((selectedTimeRate.billing_unit === "per_hour" ? selectedTimeRate.hour_rate : selectedTimeRate.minute_rate) || 0) *
        (selectedTimeRate.billing_unit === "per_hour" ? Number(form.duration_minutes) / 60 : Number(form.duration_minutes))
      : 0;
  const bookingExtraCharge = bookingConfig.extra_charge_enabled === true
    ? Number(bookingConfig.extra_charge_amount || 0)
    : 0;
  const estimated = form.billing_type === "membership" ? 0 : baseBookingAmount + bookingExtraCharge;
  const stationAvailability = useMemo(() => {
    const start = localDateTime(form.start_date, form.start_time);
    const end = new Date(start.getTime() + Number(form.duration_minutes) * 60000);
    return gameTables.map(station => ({
      station,
      ...getStationAvailability(station, start, end, bookings, activeSessions),
    }));
  }, [gameTables, bookings, activeSessions, form.start_date, form.start_time, form.duration_minutes]);

  const isPastSelection = startAt.getTime() < Date.now();

  const changeForm = (patch) => setForm(f => {
    const next = { ...f, ...patch };
    if (next.billing_type === "membership") {
      const member = memberships.find(m => m.id === next.membership_id);
      if (member) {
        const limitSeconds = Math.min(Number(member.daily_minutes || 120), 120) * 60;
        const usedSeconds = Number(member.daily_usage?.[next.start_date] || 0);
        const reservedSeconds = bookings
          .filter(b => b.membership_id === member.id && b.status === "confirmed")
          .reduce((total, b) => {
            const bookingStart = new Date(b.start_at);
            const bookingEnd = new Date(b.end_at);
            const dayStart = localDateTime(next.start_date, "00:00");
            const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
            return total + Math.max(0, Math.min(bookingEnd, dayEnd) - Math.max(bookingStart, dayStart)) / 1000;
          }, 0);
        const remaining = Math.max(0, Math.floor((limitSeconds - usedSeconds - reservedSeconds) / 60));
        if (next.duration_minutes > remaining) {
          const nextPlayer = bookingPlayerOptions.find(row => Number(row.players) === Number(next.player_count));
          const nextDurations = (nextPlayer?.pricing_options || [])
            .filter(option => option.enabled !== false && option.type === "fixed_duration")
            .map(option => Number(option.duration_minutes))
            .filter(value => Number.isFinite(value) && value > 0 && value <= remaining)
            .sort((a, b) => a - b);
          next.duration_minutes = nextDurations.at(-1) || 0;
        }
      }
    }
    return next;
  });
  const submit = async (e) => {
    e.preventDefault();
    if (!canCreateBooking) return;
    if (form.billing_type === "membership" && !membershipsEnabled) {
      return toast.error("Memberships are disabled for this club.");
    }
    if (!form.game_type) return toast.error("Select a game enabled for bookings");
    if (!selectedPlayerPricing) return toast.error("This game has no configured booking player pricing.");
    if (!Number(form.duration_minutes) || !availableDurations.includes(Number(form.duration_minutes))) return toast.error("Select a duration configured for this game's bookings.");
    if (form.billing_type === "membership" && !gameMembershipEnabled) return toast.error("Membership bookings are not enabled for this game.");
    if (!form.customer_name.trim()) return toast.error("Enter the customer name");
    if (!/^\+[1-9]\d{7,14}$/.test(String(form.phone || ""))) return toast.error("Enter a valid phone number, including the country code.");
    if (Number.isNaN(startAt.getTime())) return toast.error("Choose a valid date and time");
    if (isPastSelection) return toast.error("Booking start time cannot be in the past");
    if (form.billing_type === "membership" && !form.membership_id) return toast.error("Select a membership");
    const selected = stationAvailability.find(x => x.station.id === form.table_id);
    if (form.table_id && (!selected || selected.conflict)) return toast.error("That station is not free for the selected time and duration. Choose another station or time.");
    if (!form.table_id && !stationAvailability.some(x => !x.conflict)) return toast.error("No compatible station is free for the selected time and duration.");

    setSaving(true);
    try {
      const payload = {
        table_id: form.table_id || null, game_type: form.game_type,
        start_at: startAt.toISOString(), end_at: endAt.toISOString(),
        customer_name: form.customer_name.trim(), phone: form.phone,
        player_count: Number(form.player_count), notes: form.notes,
        membership_id: form.billing_type === "membership" ? form.membership_id : null
      };
      const { data } = await api.post("/bookings", payload);
      toast.success(`Booked ${data.table_number} for ${form.customer_name}`);
      const next = new Date(endAt);
      changeForm({ table_id: "", start_date: dateKey(next), start_time: `${pad(next.getHours())}:${pad(next.getMinutes())}`, customer_name: "", phone: "", membership_id: "", notes: "" });
      await load(true);
    } catch (e) {
      toast.error(formatApiErrorDetail(e.response?.data?.detail || "Booking failed"));
      await load(true);
    } finally { setSaving(false); }
  };

  const startBooking = async (booking) => {
    if (!canStartSession) return;
    if (!window.confirm(`Start ${booking.table_number} now for ${booking.customer_name}? Early start is allowed.`)) return;
    try {
      await api.post("/sessions/start", {
        table_id: booking.table_id, booking_id: booking.id,
        customer_name: booking.customer_name, notes: booking.notes || "",
        player_count: Number(booking.player_count || 1), game_type: booking.game_type || "ps5",
        duration_minutes: Number(booking.duration_minutes || 60),
        billing_type: booking.membership_id ? "membership" : "normal",
        membership_id: booking.membership_id || null
      });
      toast.success(`Session started on ${booking.table_number}`);
      await load(true);
      navigate("/sessions");
    } catch (e) { toast.error(formatApiErrorDetail(e.response?.data?.detail || "Could not start booking")); }
  };





  if (loading && !tables.length && !bookings.length) return <PageSkeleton />;
  if (loadError && !tables.length && !bookings.length) return <PageState type="error" title="Bookings unavailable" description={loadError} onRetry={() => load(false)} />;

  return <div className="cueops-page ps5-shell" data-testid="ps5-bookings-page">
    <main className="ps5-main space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-white">Bookings</h1>
          <p className="text-xs text-theme-muted mt-0.5">Create reservations and manage bookings across enabled games.</p>
        </div>
        <button type="button" onClick={() => load()} className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-theme bg-[var(--surface-card)] text-sm text-theme-secondary hover:bg-[var(--surface-raised)]"><span>Refresh</span></button>
      </div>

      <div className="w-full min-w-0 flex justify-center">
        {canCreateBooking && <form onSubmit={submit} style={{ width: "100%", maxWidth: "1160px", marginInline: "auto" }} className="booking-form min-w-0 rounded-2xl border border-theme bg-[var(--surface-card)] p-3 sm:p-4 space-y-2.5" id="new-booking-form">
          <div className="flex items-center gap-2 text-sm font-semibold"><Plus className="w-4 h-4 text-green-400"/>New reservation</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-x-3 gap-y-2.5">
            <Field label="Game">
              <select
                value={form.game_type}
                disabled={!games.length}
                onChange={e=>{
                  const game = games.find(item => (item.normalized_name || item.name || "").toLowerCase().replace(/\s+/g, "_") === e.target.value);
                  const config = game?.booking_pricing || {};
                  const rows = config.mode === "custom" ? (config.player_options || []) : (game?.player_options || []);
                  const player = rows.find(row => (row.pricing_options || []).some(option => option.enabled !== false && option.type === "fixed_duration"));
                  const duration = (player?.pricing_options || []).find(option => option.enabled !== false && option.type === "fixed_duration")?.duration_minutes || 0;
                  changeForm({game_type:e.target.value,table_id:"",billing_type:"normal",membership_id:"",player_count:Number(player?.players || 0),duration_minutes:Number(duration)});
                }}
                className="booking-input disabled:cursor-not-allowed disabled:opacity-60"
              >
                {!games.length && <option value="">No games enabled for bookings</option>}
                {games.map(game => <option key={game.id || game.name} value={(game.normalized_name || game.name.toLowerCase()).replace(/\s+/g, "_")}>{game.name}</option>)}
              </select>
            </Field>
            <Field label="Billing type">
              <select value={form.billing_type} onChange={e=>changeForm({billing_type:e.target.value,membership_id:""})} className="booking-input"><option value="normal">Regular paid booking</option>{gameMembershipEnabled && <option value="membership">Membership booking</option>}</select>
            </Field>
            {form.billing_type === "membership" && <Field label="Select member">
              <MemberPicker
                members={memberships}
                selectedId={form.membership_id}
                onSelect={member => changeForm({
                  membership_id: member.id,
                  customer_name: member.member_name || "",
                  phone: String(member.phone || "")
                })}
              />
            </Field>}
            <Field label="Customer name"><input required value={form.customer_name} onChange={e=>changeForm({customer_name:e.target.value})} className="booking-input" placeholder="Customer name"/></Field>
            <Field label="Phone number *"><PhoneNumberInput value={form.phone} onChange={({ phone }) => changeForm({ phone })} required /></Field>
            <Field label="Booking date">
              <DatePicker value={form.start_date} minDate={dateKey(new Date())} onChange={value=>changeForm({start_date:value,table_id:""})}/>
            </Field>
            <Field label="Start time">
              <TimePicker value={form.start_time} onChange={value=>changeForm({start_time:value})}/>
            </Field>
            <Field label="Duration">
              <select value={form.duration_minutes} onChange={e=>changeForm({duration_minutes:Number(e.target.value)})} className="booking-input" disabled={!availableDurations.length}>{availableDurations.map(n=><option key={n} value={n}>{formatDuration(n)}</option>)}</select>{!availableDurations.length && <span className="block text-[11px] text-amber-300 mt-1">No active booking durations are configured for this player count.</span>}
              {form.billing_type === "membership" && selectedMember && <span className="block text-[11px] text-theme-subtle mt-1">Daily allowance remaining for {form.start_date}: {membershipRemainingMinutes} minutes (maximum 120 minutes per day).</span>}
            </Field>
            <Field label="Number of players">
              <select value={form.player_count} onChange={e=>{const count=Number(e.target.value);const row=bookingPlayerOptions.find(item=>Number(item.players)===count);const durations=(row?.pricing_options||[]).filter(option=>option.enabled!==false&&option.type==="fixed_duration").map(option=>Number(option.duration_minutes)).sort((a,b)=>a-b);changeForm({player_count:count,duration_minutes:durations[0]||0});}} className="booking-input" disabled={!bookingPlayerOptions.length}>{bookingPlayerOptions.filter(row=>(row.pricing_options||[]).some(option=>option.enabled!==false&&option.type==="fixed_duration")).map(row=><option key={row.players} value={row.players}>{row.players} {Number(row.players)===1?"player":"players"}</option>)}</select>
            </Field>
            <Field label="Station selection">
              <select value={form.table_id} onChange={e=>{changeForm({table_id:e.target.value});}} className="booking-input">
                <option value="">Auto-assign any free station</option>
                {stationAvailability.map(({station,conflict})=><option key={station.id} value={station.id} disabled={!!conflict}>{station.table_number} · {conflict ? conflict.label : "Free for selected time"}</option>)}
              </select>
            </Field>
            <div className="sm:col-span-2 xl:col-span-3 rounded-lg border border-theme bg-[var(--surface-input)] px-3 py-2 space-y-1.5">
              <div className="text-[9px] uppercase tracking-wider font-semibold text-theme-subtle">Live station availability</div>
              {stationAvailability.map(({station, conflict, availableAt, statusLabel, statusType}) => (
                <div key={station.id} className="flex flex-wrap items-center justify-between gap-2 text-[11px] leading-4">
                  <span className="font-semibold text-theme-secondary">{station.table_number}</span>
                  <span className={statusType === "blocked" ? "text-amber-300" : "text-green-400"}>
                    {statusLabel}
                  </span>
                  {availableAt && startAt < availableAt && (
                    <span className="text-theme-subtle">Bookings from {formatClockTime(availableAt)}</span>
                  )}
                </div>
              ))}
              {!stationAvailability.length && (
                <p className="text-xs text-theme-subtle">
                  {!games.length
                    ? "No bookable tables are available right now. Enable Allow bookings for a game in Game Management, then assign that game to a table."
                    : "No bookable tables are configured for this game. Assign this game to a table in Table Management."}
                </p>
              )}
            </div>
          </div>
          <Field label="Notes (optional)"><textarea rows={1} value={form.notes} onChange={e=>changeForm({notes:e.target.value})} className="booking-input h-auto" placeholder="Any booking notes"/></Field>
          <div className="rounded-xl border border-green-800/40 bg-green-950/20 px-3 py-2 flex items-center justify-between gap-3">
            <div><div className="text-xs text-theme-muted">{form.billing_type === "membership" ? "Due when the actual session ends" : "Estimated booking charge"}</div><div className="text-xs text-theme-subtle mt-1">{form.duration_minutes} min · ends {fmt(endAt)}</div>{form.billing_type === "membership" && selectedMember && <div className="text-xs text-theme-subtle mt-1">No membership time is deducted until session start. Extra-player fee follows membership rules.</div>}{form.billing_type === "normal" && <div className="text-xs text-theme-subtle mt-1">Configured game price: {money(baseBookingAmount)}{bookingExtraCharge > 0 ? ` + ${money(bookingExtraCharge)} booking charge` : ""}</div>}</div>
            <div className="text-xl font-bold text-green-400">{form.billing_type === "membership" ? "₹0 advance" : money(estimated)}</div>
          </div>
          <button disabled={saving || !gameTables.length || !selectedPlayerPricing || !availableDurations.includes(Number(form.duration_minutes)) || isPastSelection || (form.billing_type === "membership" && (membershipRemainingMinutes <= 0 || form.duration_minutes > membershipRemainingMinutes)) || (form.table_id && !!stationAvailability.find(x=>x.station.id===form.table_id)?.conflict) || (!form.table_id && !stationAvailability.some(x => !x.conflict))} className="w-full rounded-xl bg-green-700 hover:bg-green-600 disabled:opacity-50 py-2 text-sm font-semibold">{saving ? "Confirming…" : "Confirm booking"}</button>
        </form>}

      </div>
    </main>
    <style>{`
      .ps5-shell{display:block;width:100%;max-width:100%;min-width:0;overflow-x:clip;color:#f5f5f5}
      .ps5-main{display:block;width:100%;max-width:100%;min-width:0;overflow-x:clip}
      .ps5-main *{min-width:0;max-width:100%}
      .booking-form{display:flex;flex-direction:column;gap:10px}
      .booking-form>*+*{margin-top:0}
      .booking-form .booking-input{width:100%;height:34px;padding:6px 9px;border-radius:8px;font-size:13px;background:#0b0b0b;border:1px solid #303030;color:#f5f5f5;outline:none}
      .booking-form .booking-input:focus{border-color:#15803d}
      .booking-form .booking-input option{background:#111;color:#fff}
      .booking-form .booking-input.h-auto{height:42px;min-height:42px;padding:7px 9px;resize:vertical}
      .cueops-page .booking-input{background:var(--surface-input);border-color:var(--border-strong);color:var(--text-primary)}
      .cueops-page .booking-input option{background:var(--surface-card);color:var(--text-primary)}
      .date-control{width:auto;min-width:150px}
      @media (min-width:768px) and (min-height:700px){
        .ps5-shell{height:calc(100vh - 120px);overflow:hidden}
        .ps5-main{height:100%;overflow:hidden}
        .booking-form{max-height:calc(100% - 48px)}
      }
      @media (max-height:760px) and (min-width:768px){
        .booking-form{gap:7px;padding:10px}
        .booking-form .booking-input{height:32px}
        .booking-form .booking-input.h-auto{height:36px;min-height:36px}
      }
    `}</style>
  </div>;
}


function MemberPicker({ members, selectedId, onSelect }) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const selected = members.find(member => member.id === selectedId);
  const normalizedSearch = search.trim().toLowerCase();
  const filteredMembers = members.filter(member => {
    const searchable = [member.member_name, member.phone, member.id, member.plan]
      .filter(Boolean).join(" ").toLowerCase();
    return searchable.includes(normalizedSearch);
  });

  return (
    <div className="cueops-page relative w-full">
      <button type="button" onClick={() => setOpen(value => !value)}
        className="booking-input flex items-center justify-between gap-2 text-left"
        aria-haspopup="listbox" aria-expanded={open}>
        <span className="truncate">{selected
          ? `${selected.member_name} · ${selected.phone || "No phone"} · ${selected.plan || "Membership"}`
          : "Search and select a member"}</span>
        <ChevronRight className={`w-4 h-4 shrink-0 text-theme-muted transition-transform ${open ? "rotate-90" : ""}`} />
      </button>

      {open && <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-[80] overflow-hidden rounded-xl border border-theme bg-[var(--surface-raised)] shadow-2xl">
        <div className="border-b border-theme p-2">
          <input autoFocus type="search" value={search}
            onChange={event => setSearch(event.target.value)}
            placeholder="Search by name, phone number or member ID..."
            className="booking-input"
            aria-label="Search memberships by name, phone number or member ID" />
          <div className="px-1 pt-2 text-[10px] text-theme-subtle">
            {filteredMembers.length} of {members.length} members · Search by name, phone, ID or plan
          </div>
        </div>
        <div className="max-h-64 overflow-y-auto overscroll-contain" role="listbox" aria-label="Active members">
          {filteredMembers.length ? filteredMembers.map(member => <button key={member.id}
            type="button" role="option" aria-selected={member.id === selectedId}
            onClick={() => { onSelect(member); setSearch(""); setOpen(false); }}
            className={`block w-full border-b border-theme px-3 py-2.5 text-left last:border-b-0 hover:bg-[var(--surface-hover)] ${member.id === selectedId ? "bg-green-950/40" : ""}`}>
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-sm font-semibold text-theme-primary">{member.member_name || "Unnamed member"}</span>
              <span className="shrink-0 text-[10px] text-green-400">{(Number(member.remaining_total_seconds || 0) / 3600).toFixed(1)}h left</span>
            </div>
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-theme-muted">
              <span>{member.phone || "No phone number"}</span><span>{member.plan || "Membership"}</span>
            </div>
            <div className="mt-1 break-all font-mono text-[10px] text-theme-subtle">ID: {member.id}</div>
          </button>) : <div className="px-3 py-6 text-center text-xs text-theme-subtle">No matching member found</div>}
        </div>
      </div>}
    </div>
  );
}

function DatePicker({value,minDate,onChange}) {
  const [open,setOpen]=useState(false);
  const [month,setMonth]=useState(()=>{const d=new Date(`${value}T12:00:00`);return new Date(d.getFullYear(),d.getMonth(),1);});
  const selected=new Date(`${value}T12:00:00`);
  const firstDay=new Date(month.getFullYear(),month.getMonth(),1).getDay();
  const offset=(firstDay+6)%7;
  const daysInMonth=new Date(month.getFullYear(),month.getMonth()+1,0).getDate();
  const cells=Array.from({length:Math.ceil((offset+daysInMonth)/7)*7},(_,i)=>i-offset+1);
  const monthLabel=month.toLocaleDateString("en-US",{month:"long",year:"numeric"});
  const choose=(day)=>{
    const d=new Date(month.getFullYear(),month.getMonth(),day);
    const key=dateKey(d);
    if(key<minDate)return;
    onChange(key);setOpen(false);
  };
  return <div className="relative">
    <button type="button" onClick={()=>setOpen(v=>!v)} className="booking-input flex items-center justify-between text-left">
      <span>{selected.toLocaleDateString("en-IN",{day:"2-digit",month:"long",year:"numeric"})}</span><CalendarDays className="w-4 h-4 text-green-400"/>
    </button>
    {open && <div className="absolute left-0 top-[calc(100%+8px)] z-50 w-[310px] max-w-[calc(100vw-48px)] rounded-xl border border-theme bg-[var(--surface-raised)] p-4 shadow-2xl">
      <div className="flex items-center justify-between mb-4">
        <button type="button" onClick={()=>setMonth(m=>new Date(m.getFullYear(),m.getMonth()-1,1))} className="p-2 rounded-lg hover:bg-[var(--surface-hover)]" aria-label="Previous month"><ChevronLeft className="w-4 h-4"/></button>
        <strong className="text-sm">{monthLabel}</strong>
        <button type="button" onClick={()=>setMonth(m=>new Date(m.getFullYear(),m.getMonth()+1,1))} className="p-2 rounded-lg hover:bg-[var(--surface-hover)]" aria-label="Next month"><ChevronRight className="w-4 h-4"/></button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-semibold text-theme-subtle mb-2">{["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].map(x=><span key={x}>{x}</span>)}</div>
      <div className="grid grid-cols-7 gap-1">
        {cells.map((day,i)=>day<1||day>daysInMonth?<span key={i}/>:<button key={i} type="button" disabled={dateKey(new Date(month.getFullYear(),month.getMonth(),day))<minDate} onClick={()=>choose(day)} className={`h-9 rounded-lg text-xs transition-colors disabled:opacity-20 disabled:cursor-not-allowed ${dateKey(new Date(month.getFullYear(),month.getMonth(),day))===value?"bg-green-700 text-white font-bold":"hover:bg-[var(--surface-hover)] text-theme-secondary"}`}>{day}</button>)}
      </div>
      <button type="button" onClick={()=>{const today=dateKey(new Date());if(today>=minDate){onChange(today);setMonth(new Date());setOpen(false);}}} className="mt-3 w-full text-xs text-green-400 hover:text-green-300">Today</button>
    </div>}
  </div>;
}


function TimePicker({ value, onChange }) {
  const [open, setOpen] = useState(false);
  const [hour, setHour] = useState("07");
  const [minute, setMinute] = useState("15");
  const [period, setPeriod] = useState("AM");

  const toParts = (time) => {
    const [h, m] = String(time || "19:15").split(":").map(Number);
    return {
      hour: String((h % 12) || 12).padStart(2, "0"),
      minute: String(m).padStart(2, "0"),
      period: h >= 12 ? "PM" : "AM"
    };
  };

  const display = (time) => {
    const p = toParts(time);
    return `${p.hour}:${p.minute} ${p.period}`;
  };

  const openPicker = () => {
    const p = toParts(value);
    setHour(p.hour);
    setMinute(p.minute);
    setPeriod(p.period);
    setOpen(true);
  };

  const save = () => {
    const h = Math.min(12, Math.max(1, Number(hour) || 12)) % 12
      + (period === "PM" ? 12 : 0);
    const m = Math.min(59, Math.max(0, Number(minute) || 0));

    onChange(`${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`);
    setOpen(false);
  };

  return (
    <>
      <button
        type="button"
        onClick={openPicker}
        className="booking-input flex items-center justify-between text-left"
      >
        <span className="font-medium tracking-wide">{display(value)}</span>
        <Clock3 className="w-4 h-4 text-green-400" />
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Choose booking start time"
            style={{
              width: "min(420px, calc(100vw - 32px))",
              maxWidth: "420px",
              flex: "0 1 420px",
              alignSelf: "center"
            }}
            className="rounded-xl border border-theme bg-[#f4f4f4] text-[#171717] shadow-2xl p-5"
          >
            <div className="text-[11px] tracking-[.18em] font-bold text-theme-subtle mb-4">
              ENTER TIME
            </div>

            <div className="grid grid-cols-[1fr_auto_1fr_auto] gap-2 items-center">
              <div>
                <input
                  aria-label="Hour"
                  inputMode="numeric"
                  value={hour}
                  onChange={(e) => setHour(e.target.value.replace(/\D/g, "").slice(0, 2))}
                  onBlur={() => setHour(String(Math.min(12, Math.max(1, Number(hour) || 12))).padStart(2, "0"))}
                  className="w-full h-14 rounded-md border-2 border-violet-500 bg-white text-center text-3xl text-black outline-none"
                />
                <div className="text-xs text-theme-subtle mt-1">Hour</div>
              </div>

              <span className="text-3xl font-semibold">:</span>

              <div>
                <input
                  aria-label="Minute"
                  inputMode="numeric"
                  value={minute}
                  onChange={(e) => setMinute(e.target.value.replace(/\D/g, "").slice(0, 2))}
                  onBlur={() => setMinute(String(Math.min(59, Math.max(0, Number(minute) || 0))).padStart(2, "0"))}
                  className="w-full h-14 rounded-md bg-[#dedede] text-center text-3xl text-black outline-none focus:ring-2 focus:ring-violet-500"
                />
                <div className="text-xs text-theme-subtle mt-1">Minute</div>
              </div>

              <div className="flex flex-col rounded-md border border-gray-400 overflow-hidden text-xs font-semibold">
                {["AM", "PM"].map((x) => (
                  <button
                    key={x}
                    type="button"
                    onClick={() => setPeriod(x)}
                    className={`px-3 h-7 ${
                      period === x
                        ? "bg-violet-100 text-violet-700"
                        : "bg-white text-theme-subtle"
                    }`}
                  >
                    {x}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between mt-5">
              <Clock3 className="w-4 h-4 text-theme-subtle" />
              <div className="flex gap-5 text-sm font-bold">
                <button type="button" onClick={() => setOpen(false)} className="text-violet-700">
                  CANCEL
                </button>
                <button type="button" onClick={save} className="text-violet-700">
                  OK
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function Field({label,children}) { return <label className="block min-w-0"><span className="block text-[10px] uppercase tracking-wider text-theme-muted font-semibold mb-1">{label}</span>{children}</label>; }
