
import { useEffect, useState } from "react";
import api from "@/lib/api";

export const pad = (n) => String(n).padStart(2, "0");
export const dateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const dateTime = (date, time) => new Date(`${date}T${time}:00`);
export const money = (n) => `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
export const formatDateTime = (value) => value ? new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—";

export const clockLabel = (hour, minute = 0) => {
  const h = hour % 12 || 12;
  return `${h}${minute ? `:${pad(minute)}` : ""} ${hour < 12 ? "AM" : "PM"}`;
};

export const timeOptions = Array.from({ length: 96 }, (_, i) => {
  const h = Math.floor(i / 4);
  const m = (i % 4) * 15;
  const value = `${pad(h)}:${pad(m)}`;
  return { value, label: `${clockLabel(h, m)} (${value})` };
});

export function usePS5Data(interval = 10000) {
  const [data, setData] = useState({
    stations: [],
    bookings: [],
    sessions: [],
    memberships: [],
    pricing: { players: { 1: 129, 2: 199, 3: 299, 4: 369 } },
  });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = async (quiet = false) => {
    if (!quiet) {
      setLoading(true);
      setError(null);
    }

    try {
      const [t, b, s, m, p] = await Promise.all([
        api.get("/tables"),
        api.get("/ps5-bookings"),
        api.get("/sessions/active"),
        api.get("/memberships"),
        api.get("/settings/game-pricing"),
      ]);

      const rows = Array.isArray(t.data)
        ? t.data
        : t.data?.tables || [];

      const stations = rows.filter(
        (x) => String(x.game_type || "").toLowerCase() === "ps5"
      );

      setData({
        stations,
        bookings: Array.isArray(b.data) ? b.data : [],
        sessions: (Array.isArray(s.data) ? s.data : []).filter(
          (x) => stations.some((table) => table.id === x.table_id)
        ),
        memberships: (m.data || []).filter(
          (x) =>
            !x.is_expired &&
            Number(x.remaining_total_seconds || 0) > 0
        ),
        pricing: p.data?.ps5 || {
          players: { 1: 129, 2: 199, 3: 299, 4: 369 },
        },
      });

      setError(null);
    } catch (e) {
      const message =
        e.response?.data?.detail ||
        "Could not load PS5 data. Check your connection and try again.";

      if (!quiet) setError(message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();

    const timer = setInterval(() => load(true), interval);

    return () => clearInterval(timer);
  }, []);

  return {
    ...data,
    loading,
    error,
    refresh: load,
  };
}

export function conflictFor(station, start, end, bookings, sessions) {
  if (String(station.status || "").toLowerCase() === "maintenance") {
    return {
      kind: "maintenance",
      label: "Maintenance",
    };
  }

  const active = sessions.find(
    (s) => s.table_id === station.id && s.status === "active"
  );

  if (active) {
    const sessionStart = active.start_time
      ? new Date(active.start_time)
      : null;

    let availableAt = null;

    // Membership session availability
    if (active.billing_type === "membership") {
      if (active.membership_exhausted && active.pause_started_at) {
        availableAt = new Date(active.pause_started_at);
      } else if (!active.is_paused && active.membership_state) {
        const dailyRemaining = Math.max(
          0,
          Number(active.membership_state.remaining_seconds_today || 0)
        );

        const totalRemaining = Math.max(
          0,
          Number(active.membership_state.remaining_total_seconds || 0)
        );

        const creditSeconds = Math.min(
          dailyRemaining,
          totalRemaining
        );

        const expiry = active.membership_state.expires_at
          ? new Date(active.membership_state.expires_at)
          : null;

        if (creditSeconds > 0) {
          availableAt = new Date(
            Date.now() + creditSeconds * 1000
          );

          if (
            expiry &&
            !Number.isNaN(expiry.getTime()) &&
            expiry < availableAt
          ) {
            availableAt = expiry;
          }
        } else {
          availableAt = new Date();
        }
      }

      if (availableAt && !Number.isNaN(availableAt.getTime())) {
        if (
          sessionStart &&
          start < availableAt &&
          end > sessionStart
        ) {
          return {
            kind: "live",
            label: `Membership live until ${availableAt.toLocaleTimeString(
              "en-IN",
              {
                hour: "2-digit",
                minute: "2-digit",
              }
            )}`,
          };
        }

        // Membership credit has ended.
        // Do not keep the station occupied indefinitely.
      } else if (!active.membership_exhausted) {
        // If membership data is missing, do not guess the end time.
        return {
          kind: "live",
          label: `Live · ${active.customer_name || "Playing"}`,
        };
      }
    } else {
      // Regular timed PS5 session
      if (active.game_timer_enabled) {
        const mode = active.timer_mode;

        if (mode === "awaiting_decision") {
          if (active.timer_expired_at) {
            availableAt = new Date(active.timer_expired_at);
          } else if (active.timer_started_at) {
            availableAt = new Date(
              new Date(active.timer_started_at).getTime() +
                Number(active.timer_remaining_seconds || 0) * 1000
            );
          }
        } else if (
          mode === "countdown" &&
          !active.is_paused &&
          active.timer_started_at
        ) {
          availableAt = new Date(
            new Date(active.timer_started_at).getTime() +
              Number(active.timer_remaining_seconds || 0) * 1000
          );
        }
      }

      if (!availableAt || Number.isNaN(availableAt.getTime())) {
        return {
          kind: "live",
          label: `Live · ${active.customer_name || "Playing"}`,
        };
      }

      // A timed PS5 session releases the station at its exact timer end.
      if (start < availableAt) {
        return {
          kind: "live",
          label: `Live until ${availableAt.toLocaleTimeString(
            "en-IN",
            {
              hour: "2-digit",
              minute: "2-digit",
            }
          )}`,
        };
      }
    }
  } else if (
    String(station.status || "").toLowerCase() === "running"
  ) {
    return {
      kind: "live",
      label: "Currently running",
    };
  }

  // Check confirmed bookings.
  const booking = bookings.find(
    (b) =>
      b.table_id === station.id &&
      b.status === "confirmed" &&
      new Date(b.start_at) < end &&
      new Date(b.end_at) > start
  );

  return booking
    ? {
        kind: "booked",
        label: `Booked · ${booking.customer_name}`,
        booking,
      }
    : null;
}
