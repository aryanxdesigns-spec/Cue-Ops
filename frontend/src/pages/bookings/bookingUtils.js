
import { useCallback, useEffect, useState } from "react";
import api from "@/lib/api";
import { useAuth } from "@/lib/auth";

export const pad = (n) => String(n).padStart(2, "0");

export const dateKey = (d) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const dateTime = (date, time) => new Date(`${date}T${time}:00`);

export const money = (n) =>
  `₹${Number(n || 0).toLocaleString("en-IN", {
    maximumFractionDigits: 2,
  })}`;

export const formatDateTime = (value) =>
  value
    ? new Date(value).toLocaleString("en-IN", {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "—";

export const clockLabel = (hour, minute = 0) => {
  const h = hour % 12 || 12;
  return `${h}${minute ? `:${pad(minute)}` : ""} ${hour < 12 ? "AM" : "PM"}`;
};

export const timeOptions = Array.from({ length: 96 }, (_, i) => {
  const h = Math.floor(i / 4);
  const m = (i % 4) * 15;
  const value = `${pad(h)}:${pad(m)}`;

  return {
    value,
    label: `${clockLabel(h, m)} (${value})`,
  };
});

export function useBookingData(interval = 10000) {
  const { moduleEnabled } = useAuth();
  const membershipsEnabled = moduleEnabled("memberships");

  const [data, setData] = useState({
    stations: [],
    bookings: [],
    sessions: [],
    memberships: [],
    pricing: {},
  });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) {
      setLoading(true);
      setError(null);
    }

    try {
      const membershipsRequest = membershipsEnabled
        ? api.get("/memberships").catch((error) => {
            if (error.response?.status === 403) {
              return { data: [] };
            }
            throw error;
          })
        : Promise.resolve({ data: [] });

      const [t, b, s, m, p, g] = await Promise.all([
        api.get("/tables"),
        api.get("/bookings"),
        api.get("/sessions/active"),
        membershipsRequest,
        api.get("/settings/game-pricing"),
        api.get("/booking-games"),
      ]);

      const rows = Array.isArray(t.data)
        ? t.data
        : t.data?.tables || [];

      const enabledGames = Array.isArray(g.data) ? g.data : [];

      const normalizeGame = (value) =>
        String(value || "")
          .trim()
          .toLowerCase()
          .replace(/\s+/g, "_");

      const bookableGameNames = new Set(
        enabledGames
          .flatMap((game) => [
            normalizeGame(game.normalized_name),
            normalizeGame(game.name),
          ])
          .filter(Boolean)
      );

      // Only include tables supporting games enabled
      // for bookings in Game Management.
      const stations = rows.filter((table) => {
        const supportedGames =
          Array.isArray(table.supported_games) &&
          table.supported_games.length
            ? table.supported_games
            : [table.game_type];

        return supportedGames.some((game) =>
          bookableGameNames.has(normalizeGame(game))
        );
      });

      setData({
        stations,

        bookings: Array.isArray(b.data) ? b.data : [],

        sessions: (
          Array.isArray(s.data) ? s.data : []
        ).filter((x) =>
          stations.some((table) => table.id === x.table_id)
        ),

        memberships: (m.data || []).filter(
          (x) =>
            !x.is_expired &&
            Number(x.remaining_total_seconds || 0) > 0
        ),

        pricing: p.data || {},
      });

      setError(null);
    } catch (e) {
      const message =
        e.response?.data?.detail ||
        "Could not load booking data. Check your connection and try again.";

      if (!quiet) {
        setError(message);
      }
    } finally {
      setLoading(false);
    }
  }, [membershipsEnabled]);

  useEffect(() => {
    load();

    const timer = setInterval(() => load(true), interval);

    return () => clearInterval(timer);
  }, [load, interval]);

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
      } else if (!active.membership_exhausted) {
        return {
          kind: "live",
          label: `Live · ${active.customer_name || "Playing"}`,
        };
      }
    } else {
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

      if (start < availableAt && end > (sessionStart || new Date(0))) {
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
  }

  const overlappingBooking = bookings.find((booking) => {
    if (
      booking.table_id !== station.id ||
      booking.status !== "confirmed"
    ) {
      return false;
    }

    const bookingStart = new Date(booking.start_at);
    const bookingEnd = new Date(booking.end_at);

    return start < bookingEnd && end > bookingStart;
  });

  if (overlappingBooking) {
    return {
      kind: "booked",
      label: `Booked · ${overlappingBooking.customer_name || "Reserved"}`,
    };
  }

  return null;
}
