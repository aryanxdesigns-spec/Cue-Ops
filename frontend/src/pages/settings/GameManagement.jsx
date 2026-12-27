import { useEffect, useState } from "react";
import api, { formatApiErrorDetail } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { Plus, Pencil, Trash2, X, Gamepad2, Info, Copy } from "lucide-react";
import { toast } from "sonner";

const moneyInputClass = "w-full h-11 rounded-lg border border-[#303030] bg-[#0d0d0d] px-3 text-white outline-none focus:border-green-600";

const emptyGame = () => ({
  name: "",
  description: "",
  status: "active",
  membership_enabled: false,
  booking_enabled: false,
  booking_pricing: {
    mode: "sync",
    extra_charge_enabled: false,
    extra_charge_amount: 0,
    player_options: [],
  },
  player_options: [{ players: 1, pricing_options: [] }],
});

function normalizePlayer(player) {
  const options = Array.isArray(player.pricing_options) ? player.pricing_options : [];
  return {
    ...player,
    pricing_options: options.map((option) => {
      if (option.type === "time_based" || option.type === "per_minute" || option.type === "per_hour") {
        return {
          type: "time_based",
          minute_rate: option.minute_rate ?? (option.type === "per_minute" ? option.price : 0),
          hour_rate: option.hour_rate ?? (option.type === "per_hour" ? option.price : 0),
          billing_unit: option.billing_unit || (option.type === "per_hour" ? "per_hour" : "per_minute"),
          enabled: option.enabled !== false,
        };
      }
      if (option.type === "additional_time") return null;
      return { ...option };
    }).filter(Boolean),
  };
}

function GameEditor({ initialGame, mode = "create", onClose, onSave, saving, bookingsEnabled, membershipsEnabled }) {
  const [game, setGame] = useState(() => {
    const source = initialGame ? JSON.parse(JSON.stringify(initialGame)) : emptyGame();
    return {
      ...source,
      membership_enabled: source.membership_enabled === true,
      booking_enabled: source.booking_enabled === true,
      booking_pricing: {
        mode: source.booking_pricing?.mode === "custom" ? "custom" : "sync",
        extra_charge_enabled: source.booking_pricing?.extra_charge_enabled === true,
        extra_charge_amount: Number(source.booking_pricing?.extra_charge_amount || 0),
        player_options: (source.booking_pricing?.player_options || []).map(normalizePlayer),
      },
      player_options: (source.player_options || []).map(normalizePlayer),
    };
  });
  const [bulkMinuteRate, setBulkMinuteRate] = useState("");
  const [bulkHourlyRate, setBulkHourlyRate] = useState("");
  const [newTimePlayerCount, setNewTimePlayerCount] = useState("");
  const [duplicateTimeSource, setDuplicateTimeSource] = useState("1");
  const [duplicateTimeTarget, setDuplicateTimeTarget] = useState("");
  const [newFixedPlayerCount, setNewFixedPlayerCount] = useState("");
  const [duplicateFixedSource, setDuplicateFixedSource] = useState("1");
  const [duplicateFixedTarget, setDuplicateFixedTarget] = useState("");
  const [newDuration, setNewDuration] = useState("");
  const [newBookingDuration, setNewBookingDuration] = useState("");

  const players = [...game.player_options].sort((a, b) => a.players - b.players);
  const fixedDurations = [...new Set(players.flatMap((player) =>
    player.pricing_options.filter((option) => option.type === "fixed_duration").map((option) => Number(option.duration_minutes))
  ))].filter((duration) => Number.isFinite(duration) && duration > 0).sort((a, b) => a - b);
  const hasFixed = players.some((player) => player.pricing_options.some((option) => option.type === "fixed_duration" && option.enabled !== false));
  const hasTimeBased = players.some((player) => player.pricing_options.some((option) => option.type === "time_based" && option.enabled !== false));

  const updatePlayers = (updater) => setGame((old) => ({
    ...old,
    player_options: updater(old.player_options),
  }));

  const updatePlayer = (playerCount, patch) => updatePlayers((old) =>
    old.map((player) => player.players === playerCount ? { ...player, ...patch } : player)
  );

  const defaultOtherModeOptions = (type) => {
    if (type === "time_based" && hasFixed) {
      const durations = fixedDurations.length ? fixedDurations : [30];
      return durations.map((duration) => ({
        type: "fixed_duration",
        duration_minutes: duration,
        price: 0,
        enabled: true,
      }));
    }
    if (type === "fixed_duration" && hasTimeBased) {
      return [{
        type: "time_based",
        minute_rate: 0,
        hour_rate: 0,
        billing_unit: "per_hour",
        enabled: true,
      }];
    }
    return [];
  };

  const validatePlayerCount = (rawValue) => {
    const value = Number(rawValue);
    if (!Number.isInteger(value) || value < 1 || value > 100) {
      toast.error("Player count must be a whole number between 1 and 100.");
      return null;
    }
    return value;
  };

  const addPlayerCountForMode = (type, rawCount) => {
    const count = validatePlayerCount(rawCount);
    if (count === null) return;

    const current = game.player_options.find((player) => player.players === count);
    const existingOptions = current?.pricing_options || [];

    if (type === "time_based") {
      if (existingOptions.some((option) => option.type === "time_based")) {
        toast.error(`${count} player${count === 1 ? "" : "s"} already has time-based pricing.`);
        return;
      }
      const nextOptions = [
        ...existingOptions,
        { type: "time_based", minute_rate: 0, hour_rate: 0, billing_unit: "per_hour", enabled: true },
        ...(!current ? defaultOtherModeOptions("time_based") : []),
      ];
      updatePlayers((old) => current
        ? old.map((player) => player.players === count ? { ...player, pricing_options: nextOptions } : player)
        : [...old, { players: count, pricing_options: nextOptions }].sort((a, b) => a.players - b.players));
      setNewTimePlayerCount("");
      toast.success(`Added ${count}-player time-based pricing.`);
      return;
    }

    const durations = fixedDurations.length ? fixedDurations : [30];
    const missingDurations = durations.filter((duration) =>
      !existingOptions.some((option) => option.type === "fixed_duration" && Number(option.duration_minutes) === duration)
    );
    if (!missingDurations.length) {
      toast.error(`${count} players already has all fixed-duration packages.`);
      return;
    }
    const nextOptions = [
      ...existingOptions,
      ...missingDurations.map((duration) => ({ type: "fixed_duration", duration_minutes: duration, price: 0, enabled: true })),
      ...(!current ? defaultOtherModeOptions("fixed_duration") : []),
    ];
    updatePlayers((old) => current
      ? old.map((player) => player.players === count ? { ...player, pricing_options: nextOptions } : player)
      : [...old, { players: count, pricing_options: nextOptions }].sort((a, b) => a.players - b.players));
    setNewFixedPlayerCount("");
    toast.success(`Added ${count}-player fixed-duration pricing.`);
  };

  const duplicatePlayerPricing = (type, rawSource, rawTarget) => {
    const sourceCount = validatePlayerCount(rawSource);
    const targetCount = validatePlayerCount(rawTarget);
    if (sourceCount === null || targetCount === null) return;
    if (sourceCount === targetCount) {
      toast.error("Choose a different target player count.");
      return;
    }

    const source = game.player_options.find((player) => player.players === sourceCount);
    if (!source) {
      toast.error("Source player count was not found.");
      return;
    }

    const copiedOptions = source.pricing_options
      .filter((option) => option.type === type)
      .map((option) => ({ ...option }));
    if (!copiedOptions.length) {
      toast.error(`No ${type === "time_based" ? "time-based rates" : "fixed-duration packages"} found for ${sourceCount} players.`);
      return;
    }

    const existingTarget = game.player_options.find((player) => player.players === targetCount);
    if (existingTarget?.pricing_options.some((option) => option.type === type)) {
      const confirmed = window.confirm(
        `${targetCount} players already has ${type === "time_based" ? "time-based rates" : "fixed-duration prices"}. Replace them with the values copied from ${sourceCount} players?`
      );
      if (!confirmed) return;
    }

    updatePlayers((old) => {
      const target = old.find((player) => player.players === targetCount);
      if (!target) {
        return [...old, {
          players: targetCount,
          pricing_options: [...copiedOptions, ...defaultOtherModeOptions(type)],
        }].sort((a, b) => a.players - b.players);
      }
      const preserved = target.pricing_options.filter((option) => option.type !== type);
      const hasOtherMode = preserved.some((option) => option.type !== type);
      const otherDefaults = hasOtherMode ? [] : defaultOtherModeOptions(type);
      return old.map((player) => player.players === targetCount
        ? { ...player, pricing_options: [...preserved, ...copiedOptions, ...otherDefaults] }
        : player);
    });

    if (type === "time_based") setDuplicateTimeTarget("");
    else setDuplicateFixedTarget("");
    toast.success(`Copied ${type === "time_based" ? "time-based rates" : "fixed-duration prices"} from ${sourceCount} to ${targetCount} players.`);
  };

  const removePlayer = (playerCount) => updatePlayers((old) => old.filter((player) => player.players !== playerCount));

  const setMode = (type, enabled) => {
    updatePlayers((old) => old.map((player) => {
      const existing = player.pricing_options.filter((option) => option.type === type);
      if (type === "time_based") {
        if (enabled && !existing.length) {
          return { ...player, pricing_options: [...player.pricing_options, { type, minute_rate: 0, hour_rate: 0, billing_unit: "per_hour", enabled: true }] };
        }
        return { ...player, pricing_options: player.pricing_options.map((option) => option.type === type ? { ...option, enabled } : option) };
      }
      if (enabled && !existing.length) {
        const durations = fixedDurations.length ? fixedDurations : [30];
        return { ...player, pricing_options: [...player.pricing_options, ...durations.map((duration) => ({ type, duration_minutes: duration, price: 0, enabled: true }))] };
      }
      return { ...player, pricing_options: player.pricing_options.map((option) => option.type === type ? { ...option, enabled } : option) };
    }));
  };

  const addDuration = (duration) => {
    const value = Number(duration);
    if (!Number.isFinite(value) || value <= 0 || fixedDurations.includes(value)) return;
    updatePlayers((old) => old.map((player) => ({
      ...player,
      pricing_options: [...player.pricing_options, { type: "fixed_duration", duration_minutes: value, price: 0, enabled: true }],
    })));
  };

  const removeDuration = (duration) => updatePlayers((old) => old.map((player) => ({
    ...player,
    pricing_options: player.pricing_options.filter((option) => !(option.type === "fixed_duration" && Number(option.duration_minutes) === duration)),
  })));

  const updatePricing = (playerCount, type, duration, patch) => {
    updatePlayers((old) => old.map((player) => player.players !== playerCount ? player : ({
      ...player,
      pricing_options: player.pricing_options.map((option) =>
        option.type === type && (type !== "fixed_duration" || Number(option.duration_minutes) === duration)
          ? { ...option, ...patch }
          : option
      ),
    })));
  };

  const applyBulkRate = (rateType, rawValue) => {
    const label = rateType === "minute_rate" ? "per-minute" : "hourly";
    if (rawValue === "" || !Number.isFinite(Number(rawValue)) || Number(rawValue) < 0) {
      toast.error(`Enter a valid ${label} rate.`);
      return;
    }

    const value = Number(rawValue);
    updatePlayers((old) => old.map((player) => {
      const existing = player.pricing_options.find((option) => option.type === "time_based");
      if (existing) {
        return {
          ...player,
          pricing_options: player.pricing_options.map((option) => option.type === "time_based"
            ? { ...option, [rateType]: value, billing_unit: rateType === "minute_rate" ? "per_minute" : "per_hour", enabled: true }
            : option),
        };
      }
      return {
        ...player,
        pricing_options: [...player.pricing_options, {
          type: "time_based",
          minute_rate: rateType === "minute_rate" ? value : 0,
          hour_rate: rateType === "hour_rate" ? value : 0,
          billing_unit: rateType === "minute_rate" ? "per_minute" : "per_hour",
          enabled: true,
        }],
      };
    }));
    toast.success(`${rateType === "minute_rate" ? "Per-minute" : "Hourly"} rate applied to all player counts.`);
  };

  const submit = (event) => {
    event.preventDefault();
    const payload = {
      ...game,
      booking_pricing: {
        ...(game.booking_pricing || {}),
        mode: game.booking_pricing?.mode === "custom" ? "custom" : "sync",
        extra_charge_enabled: game.booking_pricing?.extra_charge_enabled === true,
        extra_charge_amount: Number(game.booking_pricing?.extra_charge_amount || 0),
        player_options: (game.booking_pricing?.player_options || []).map(player => ({
          ...player,
          pricing_options: (player.pricing_options || []).map(option => option.type === "time_based"
            ? { ...option, minute_rate: Number(option.minute_rate || 0), hour_rate: Number(option.hour_rate || 0) }
            : { ...option, duration_minutes: Number(option.duration_minutes), price: Number(option.price || 0) })
        }))
      },
      player_options: game.player_options.map((player) => ({
        ...player,
        pricing_options: player.pricing_options.map((option) => option.type === "time_based" ? {
          type: "time_based",
          minute_rate: Number(option.minute_rate || 0),
          hour_rate: Number(option.hour_rate || 0),
          billing_unit: option.billing_unit,
          enabled: option.enabled !== false,
        } : {
          ...option,
          duration_minutes: Number(option.duration_minutes),
          price: Number(option.price || 0),
          enabled: option.enabled !== false,
        }),
      })),
    };
    onSave(payload);
  };

  const fieldClass = "h-10 w-full rounded-lg border border-[#303030] bg-[#090909] px-3 text-sm text-white outline-none focus:border-green-600";
  const labelClass = "mb-1 block text-[11px] font-medium text-gray-500";

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/75 p-3 sm:p-6">
      <form onSubmit={submit} className="my-auto w-full max-w-5xl rounded-2xl border border-[#303030] bg-[#141414] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#292929] p-5">
          <div>
            <h2 className="text-xl font-bold text-white">{mode === "duplicate" ? "Duplicate Game" : initialGame ? "Edit Game" : "Create Game"}</h2>
            <p className="mt-1 text-sm text-gray-400">Set up pricing for every player count from one compact editor.</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-2 text-gray-400 hover:bg-[#252525] hover:text-white"><X className="h-5 w-5" /></button>
        </div>

        <div className="max-h-[72vh] space-y-5 overflow-y-auto p-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="block"><span className={labelClass}>Game Name *</span><input required maxLength={80} value={game.name} onChange={(e) => setGame({ ...game, name: e.target.value })} placeholder="e.g. Snooker" className={fieldClass} /></label>
            <label className="block"><span className={labelClass}>Status</span><select value={game.status} onChange={(e) => setGame({ ...game, status: e.target.value })} className={fieldClass}><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
          </div>
          <label className="block"><span className={labelClass}>Description (optional)</span><input maxLength={300} value={game.description || ""} onChange={(e) => setGame({ ...game, description: e.target.value })} placeholder="Short description" className={fieldClass} /></label>

          <section className="rounded-xl border border-[#303030] bg-[#0d0d0d] p-4">
            <h3 className="mb-3 text-sm font-semibold text-white">Game allowances</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              {bookingsEnabled && <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[#292929] p-3"><span><span className="block text-sm text-gray-200">Allow bookings</span><span className="text-xs text-gray-500">Enable this game for bookings.</span></span><input type="checkbox" checked={game.booking_enabled} onChange={(e) => setGame({ ...game, booking_enabled: e.target.checked })} className="h-4 w-4 accent-green-600" /></label>}
              {membershipsEnabled && <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[#292929] p-3"><span><span className="block text-sm text-gray-200">Allow membership</span><span className="text-xs text-gray-500">Enable this game for memberships.</span></span><input type="checkbox" checked={game.membership_enabled} onChange={(e) => setGame({ ...game, membership_enabled: e.target.checked })} className="h-4 w-4 accent-green-600" /></label>}
              {!bookingsEnabled && !membershipsEnabled && <p className="text-xs text-gray-500">Bookings and Memberships are disabled for this club.</p>}
            </div>
          </section>

          {bookingsEnabled && game.booking_enabled && <section className="space-y-3 rounded-xl border border-green-800/40 bg-[#0d0d0d] p-4">
            <div>
              <h3 className="font-semibold text-white">Booking pricing</h3>
              <p className="text-xs text-gray-500">Bookings use this game's configured prices. No global fallback prices or durations are applied.</p>
            </div>
            <label className="block">
              <span className={labelClass}>Booking price source</span>
              <select value={game.booking_pricing?.mode || "sync"} onChange={(e) => setGame(old => ({
                ...old,
                booking_pricing: { ...(old.booking_pricing || {}), mode: e.target.value }
              }))} className={fieldClass}>
                <option value="sync">Sync with normal game pricing</option>
                <option value="custom">Use separate booking pricing</option>
              </select>
            </label>
            {game.booking_pricing?.mode === "custom" && <div className="space-y-3 rounded-lg border border-[#292929] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-gray-300">Separate booking prices</p>
                <button type="button" onClick={() => setGame(old => ({
                  ...old,
                  booking_pricing: {
                    ...(old.booking_pricing || {}),
                    player_options: JSON.parse(JSON.stringify(old.player_options || []))
                  }
                }))} className="rounded-lg border border-blue-700/50 px-3 py-2 text-xs font-semibold text-blue-300">
                  <Copy className="mr-1 inline h-3.5 w-3.5"/> Copy normal prices
                </button>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <label className="block"><span className={labelClass}>Adjust copied prices (%)</span><input type="number" step="0.01" value={game.booking_pricing?.adjustment_percent ?? ""} onChange={e => setGame(old => ({...old, booking_pricing:{...(old.booking_pricing||{}), adjustment_percent:e.target.value === "" ? "" : Number(e.target.value)}}))} placeholder="e.g. 10 or -5" className="h-9 w-36 rounded-lg border border-[#303030] bg-[#090909] px-2 text-sm text-white"/></label>
                <button type="button" onClick={() => setGame(old => {
                  const percent = Number(old.booking_pricing?.adjustment_percent || 0);
                  const copied = JSON.parse(JSON.stringify(old.player_options || []));
                  const adjusted = copied.map(player => ({...player, pricing_options:(player.pricing_options||[]).map(option => ({
                    ...option,
                    ...(option.type === "fixed_duration" ? {price: Math.max(0, Number(option.price || 0) * (1 + percent / 100))} : {}),
                    ...(option.type === "time_based" ? {minute_rate: Math.max(0, Number(option.minute_rate || 0) * (1 + percent / 100)), hour_rate: Math.max(0, Number(option.hour_rate || 0) * (1 + percent / 100))} : {})
                  }))}));
                  return {...old, booking_pricing:{...(old.booking_pricing||{}), player_options:adjusted}};
                })} className="h-9 rounded-lg border border-green-700/50 px-3 text-xs font-semibold text-green-400">Copy with adjustment</button>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <label className="block"><span className={labelClass}>Add booking duration (minutes)</span><input type="number" min="1" max="10080" value={newBookingDuration} onChange={e => setNewBookingDuration(e.target.value)} placeholder="Duration" className="h-9 w-36 rounded-lg border border-[#303030] bg-[#090909] px-2 text-sm text-white"/></label>
                <button type="button" onClick={() => {
                  const duration = Number(newBookingDuration);
                  if (!Number.isInteger(duration) || duration <= 0 || duration > 10080) return toast.error("Enter a valid duration in minutes.");
                  setGame(old => ({...old, booking_pricing:{...(old.booking_pricing||{}), player_options:(old.booking_pricing?.player_options||[]).map(player => ({
                    ...player,
                    pricing_options:(player.pricing_options||[]).some(option => option.type === "fixed_duration" && Number(option.duration_minutes) === duration)
                      ? player.pricing_options
                      : [...(player.pricing_options||[]), {type:"fixed_duration",duration_minutes:duration,price:0,enabled:true}]
                  }))}}));
                  setNewBookingDuration("");
                }} className="h-9 rounded-lg border border-green-700/50 px-3 text-xs font-semibold text-green-400">Add to all player counts</button>
              </div>
              {(game.booking_pricing?.player_options || []).length === 0 ? <p className="text-xs text-amber-300">No booking prices configured. Copy normal prices or add pricing to this game's normal pricing first.</p> :
                <div className="space-y-2">{(game.booking_pricing.player_options || []).map(player => <div key={player.players} className="rounded-lg border border-[#292929] p-3">
                  <p className="mb-2 text-xs font-semibold text-gray-300">{player.players} {player.players === 1 ? "player" : "players"}</p>
                  <div className="flex flex-wrap gap-2">{(player.pricing_options || []).filter(option => option.enabled !== false).map((option, index) => <label key={`${player.players}-${index}`} className="flex items-center gap-2 rounded-md bg-[#191919] px-2 py-1.5 text-xs text-gray-300">
                    <span>{option.type === "fixed_duration" ? `${option.duration_minutes} min ₹` : option.billing_unit === "per_hour" ? "Hourly ₹" : "Per min ₹"}</span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={option.type === "fixed_duration" ? option.price : option.billing_unit === "per_hour" ? option.hour_rate : option.minute_rate}
                      onChange={e => {
                        const value = e.target.value === "" ? 0 : Number(e.target.value);
                        setGame(old => {
                          const bookingPricing = old.booking_pricing || {};
                          return {
                            ...old,
                            booking_pricing: {
                              ...bookingPricing,
                              player_options: (bookingPricing.player_options || []).map(row => {
                                if (row.players !== player.players) return row;
                                return {
                                  ...row,
                                  pricing_options: (row.pricing_options || []).map((item, i) => {
                                    if (i !== index) return item;
                                    if (item.type === "fixed_duration") return { ...item, price: value };
                                    if (item.billing_unit === "per_hour") return { ...item, hour_rate: value };
                                    return { ...item, minute_rate: value };
                                  }),
                                };
                              }),
                            },
                          };
                        });
                      }}
                      className="w-20 rounded border border-[#303030] bg-[#090909] px-2 py-1 text-white"
                    />
                    {option.type === "fixed_duration" && <button type="button" onClick={() => setGame(old => ({...old,booking_pricing:{...(old.booking_pricing||{}),player_options:(old.booking_pricing?.player_options||[]).map(row => row.players !== player.players ? row : ({...row,pricing_options:row.pricing_options.filter((item,i) => i !== index)}))}}))} className="text-red-400" title="Remove this booking duration"><X className="h-3.5 w-3.5"/></button>}
                  </label>)}</div>
                </div>)}</div>}
            </div>}
            <div className="rounded-lg border border-[#292929] p-3">
              <label className="flex items-center justify-between gap-3 text-sm text-gray-200">
                <span><span className="block">Add extra booking charge</span><span className="text-xs text-gray-500">Applied once to each paid booking.</span></span>
                <input type="checkbox" checked={game.booking_pricing?.extra_charge_enabled === true} onChange={e => setGame(old => ({...old, booking_pricing:{...(old.booking_pricing||{}),extra_charge_enabled:e.target.checked}}))} className="h-4 w-4 accent-green-600"/>
              </label>
              {game.booking_pricing?.extra_charge_enabled && <label className="mt-3 block"><span className={labelClass}>Extra booking charge (₹)</span><input type="number" min="0" step="0.01" value={game.booking_pricing?.extra_charge_amount ?? 0} onChange={e => setGame(old => ({...old,booking_pricing:{...(old.booking_pricing||{}),extra_charge_amount:e.target.value === "" ? 0 : Number(e.target.value)}}))} className={fieldClass}/></label>}
            </div>
          </section>}

          <section className="space-y-3 rounded-xl border border-[#303030] bg-[#0d0d0d] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><h3 className="font-semibold text-white">Pricing modes</h3><p className="text-xs text-gray-500">Choose the ways customers can play this game. Add player counts separately in each pricing section.</p></div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[#292929] bg-[#141414] p-3"><span><span className="block text-sm font-medium text-white">Fixed duration packages</span><span className="text-xs text-gray-500">Predefined session durations and prices.</span></span><input type="checkbox" checked={hasFixed} onChange={(e) => setMode("fixed_duration", e.target.checked)} className="h-4 w-4 accent-green-600" /></label>
              <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[#292929] bg-[#141414] p-3"><span><span className="block text-sm font-medium text-white">Continue normally</span><span className="text-xs text-gray-500">Run the timer and charge by time.</span></span><input type="checkbox" checked={hasTimeBased} onChange={(e) => setMode("time_based", e.target.checked)} className="h-4 w-4 accent-green-600" /></label>
            </div>
          </section>

          {hasTimeBased && <section className="space-y-3 rounded-xl border border-[#303030] bg-[#0d0d0d] p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div><h3 className="font-semibold text-white">Continue normally · Time-based rates</h3><p className="text-xs text-gray-500">Set per-minute and per-hour rates independently for every player count.</p></div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div className="flex items-end gap-2">
                  <label className="block"><span className={labelClass}>Bulk per-minute rate (₹)</span><input type="number" min="0" step="0.01" value={bulkMinuteRate} onChange={(e) => setBulkMinuteRate(e.target.value)} placeholder="e.g. 6" className="h-9 w-32 rounded-lg border border-[#303030] bg-[#090909] px-2 text-sm text-white" /></label>
                  <button type="button" onClick={() => applyBulkRate("minute_rate", bulkMinuteRate)} className="h-9 rounded-lg border border-green-700/50 px-3 text-xs font-semibold text-green-400 hover:bg-green-500/10">Apply all</button>
                </div>
                <div className="flex items-end gap-2">
                  <label className="block"><span className={labelClass}>Bulk hourly rate (₹)</span><input type="number" min="0" step="0.01" value={bulkHourlyRate} onChange={(e) => setBulkHourlyRate(e.target.value)} placeholder="e.g. 300" className="h-9 w-32 rounded-lg border border-[#303030] bg-[#090909] px-2 text-sm text-white" /></label>
                  <button type="button" onClick={() => applyBulkRate("hour_rate", bulkHourlyRate)} className="h-9 rounded-lg border border-green-700/50 px-3 text-xs font-semibold text-green-400 hover:bg-green-500/10">Apply all</button>
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-end gap-2 rounded-lg border border-[#292929] bg-[#111111] p-3">
              <label className="block"><span className={labelClass}>Add player count</span><input type="number" min="1" max="100" step="1" value={newTimePlayerCount} onChange={(e) => setNewTimePlayerCount(e.target.value)} placeholder="e.g. 4" className="h-9 w-28 rounded-lg border border-[#303030] bg-[#090909] px-2 text-sm text-white" /></label>
              <button type="button" onClick={() => addPlayerCountForMode("time_based", newTimePlayerCount)} className="h-9 rounded-lg border border-green-700/50 px-3 text-xs font-semibold text-green-400 hover:bg-green-500/10"><Plus className="mr-1 inline h-3.5 w-3.5"/>Add</button>
              <div className="hidden h-9 border-l border-[#303030] sm:block"/>
              <label className="block"><span className={labelClass}>Duplicate rates from</span><select value={duplicateTimeSource} onChange={(e) => setDuplicateTimeSource(e.target.value)} className="h-9 w-32 rounded-lg border border-[#303030] bg-[#090909] px-2 text-sm text-white">{players.map((player) => <option key={player.players} value={player.players}>{player.players} {player.players === 1 ? "player" : "players"}</option>)}</select></label>
              <label className="block"><span className={labelClass}>New player count</span><input type="number" min="1" max="100" step="1" value={duplicateTimeTarget} onChange={(e) => setDuplicateTimeTarget(e.target.value)} placeholder="e.g. 4" className="h-9 w-28 rounded-lg border border-[#303030] bg-[#090909] px-2 text-sm text-white" /></label>
              <button type="button" onClick={() => duplicatePlayerPricing("time_based", duplicateTimeSource, duplicateTimeTarget)} className="h-9 rounded-lg border border-blue-700/50 px-3 text-xs font-semibold text-blue-300 hover:bg-blue-500/10"><Copy className="mr-1 inline h-3.5 w-3.5"/>Duplicate rates</button>
            </div>
            <div className="overflow-x-auto rounded-lg border border-[#292929]">
              <table className="w-full min-w-[650px] text-left text-sm">
                <thead className="bg-[#171717] text-xs text-gray-500"><tr><th className="px-3 py-3">Players</th><th className="px-3 py-3">Per-minute rate (₹)</th><th className="px-3 py-3">Per-hour rate (₹)</th><th className="px-3 py-3">Active billing unit</th></tr></thead>
                <tbody>{players.map((player) => {
                  const option = player.pricing_options.find((item) => item.type === "time_based") || {};
                  return <tr key={player.players} className="border-t border-[#292929]"><td className="px-3 py-2.5 font-medium text-white">{player.players} {player.players === 1 ? "player" : "players"}</td><td className="px-3 py-2"><input type="number" min="0" step="0.01" value={option.minute_rate ?? ""} onChange={(e) => updatePricing(player.players, "time_based", null, { minute_rate: e.target.value === "" ? "" : Number(e.target.value) })} className="h-9 w-full rounded-md border border-[#303030] bg-[#090909] px-2 text-white" /></td><td className="px-3 py-2"><input type="number" min="0" step="0.01" value={option.hour_rate ?? ""} onChange={(e) => updatePricing(player.players, "time_based", null, { hour_rate: e.target.value === "" ? "" : Number(e.target.value) })} className="h-9 w-full rounded-md border border-[#303030] bg-[#090909] px-2 text-white" /></td><td className="px-3 py-2"><select value={option.billing_unit || "per_hour"} onChange={(e) => updatePricing(player.players, "time_based", null, { billing_unit: e.target.value })} className="h-9 w-full rounded-md border border-[#303030] bg-[#090909] px-2 text-white"><option value="per_minute">Per minute</option><option value="per_hour">Per hour</option></select></td></tr>;
                })}</tbody>
              </table>
            </div>
          </section>}

          {hasFixed && <section className="space-y-3 rounded-xl border border-[#303030] bg-[#0d0d0d] p-4">
            <div className="flex flex-wrap items-end justify-between gap-3"><div><h3 className="font-semibold text-white">Fixed duration packages</h3><p className="text-xs text-gray-500">Edit all package prices in one matrix.</p></div><div className="flex flex-wrap items-end gap-2"><label className="block"><span className={labelClass}>New duration (minutes)</span><input type="number" min="1" max="10080" value={newDuration} onChange={(e) => setNewDuration(e.target.value)} placeholder="e.g. 120" className="h-9 w-36 rounded-lg border border-[#303030] bg-[#090909] px-2 text-sm text-white" /></label><button type="button" onClick={() => { addDuration(newDuration); setNewDuration(""); }} className="h-9 rounded-lg border border-green-700/50 px-3 text-xs font-semibold text-green-400 hover:bg-green-500/10">Add package</button></div></div>
            <div className="flex flex-wrap items-end gap-2 rounded-lg border border-[#292929] bg-[#111111] p-3">
              <label className="block"><span className={labelClass}>Add player count</span><input type="number" min="1" max="100" step="1" value={newFixedPlayerCount} onChange={(e) => setNewFixedPlayerCount(e.target.value)} placeholder="e.g. 4" className="h-9 w-28 rounded-lg border border-[#303030] bg-[#090909] px-2 text-sm text-white" /></label>
              <button type="button" onClick={() => addPlayerCountForMode("fixed_duration", newFixedPlayerCount)} className="h-9 rounded-lg border border-green-700/50 px-3 text-xs font-semibold text-green-400 hover:bg-green-500/10"><Plus className="mr-1 inline h-3.5 w-3.5"/>Add</button>
              <div className="hidden h-9 border-l border-[#303030] sm:block"/>
              <label className="block"><span className={labelClass}>Duplicate prices from</span><select value={duplicateFixedSource} onChange={(e) => setDuplicateFixedSource(e.target.value)} className="h-9 w-32 rounded-lg border border-[#303030] bg-[#090909] px-2 text-sm text-white">{players.map((player) => <option key={player.players} value={player.players}>{player.players} {player.players === 1 ? "player" : "players"}</option>)}</select></label>
              <label className="block"><span className={labelClass}>New player count</span><input type="number" min="1" max="100" step="1" value={duplicateFixedTarget} onChange={(e) => setDuplicateFixedTarget(e.target.value)} placeholder="e.g. 4" className="h-9 w-28 rounded-lg border border-[#303030] bg-[#090909] px-2 text-sm text-white" /></label>
              <button type="button" onClick={() => duplicatePlayerPricing("fixed_duration", duplicateFixedSource, duplicateFixedTarget)} className="h-9 rounded-lg border border-blue-700/50 px-3 text-xs font-semibold text-blue-300 hover:bg-blue-500/10"><Copy className="mr-1 inline h-3.5 w-3.5"/>Duplicate prices</button>
            </div>
            <div className="overflow-x-auto rounded-lg border border-[#292929]">
              <table className="w-full min-w-[520px] text-left text-sm">
                <thead className="bg-[#171717] text-xs text-gray-500"><tr><th className="px-3 py-3">Players</th>{fixedDurations.map((duration) => <th key={duration} className="px-3 py-3"><div className="flex items-center justify-between gap-2"><span>{duration} min (₹)</span><button type="button" onClick={() => removeDuration(duration)} title={`Remove ${duration}-minute package`} className="text-gray-500 hover:text-red-400"><X className="h-3.5 w-3.5" /></button></div></th>)}</tr></thead>
                <tbody>{players.map((player) => <tr key={player.players} className="border-t border-[#292929]"><td className="px-3 py-2.5 font-medium text-white">{player.players} {player.players === 1 ? "player" : "players"}</td>{fixedDurations.map((duration) => {
                  const option = player.pricing_options.find((item) => item.type === "fixed_duration" && Number(item.duration_minutes) === duration) || {};
                  return <td key={duration} className="px-3 py-2"><input aria-label={`${player.players} players, ${duration} minutes price`} type="number" min="0" step="0.01" value={option.price ?? ""} onChange={(e) => updatePricing(player.players, "fixed_duration", duration, { price: e.target.value === "" ? "" : Number(e.target.value) })} className="h-9 w-full min-w-24 rounded-md border border-[#303030] bg-[#090909] px-2 text-white" /></td>;
                })}</tr>)}</tbody>
              </table>
            </div>
          </section>}

          <section className="rounded-xl border border-[#303030] bg-[#0d0d0d] p-4">
            <div className="mb-3 flex items-center justify-between"><div><h3 className="font-semibold text-white">Supported player counts</h3><p className="text-xs text-gray-500">Player counts configured in either pricing mode appear here. Removing one deletes its pricing from both modes.</p></div></div>
            <div className="flex flex-wrap gap-2">{players.map((player) => <span key={player.players} className="inline-flex items-center gap-2 rounded-lg border border-[#303030] bg-[#171717] px-3 py-2 text-sm text-gray-200">{player.players} {player.players === 1 ? "player" : "players"}{players.length > 1 && <button type="button" onClick={() => removePlayer(player.players)} aria-label={`Remove ${player.players} players`} className="text-gray-500 hover:text-red-400"><X className="h-3.5 w-3.5" /></button>}</span>)}</div>
          </section>
        </div>

        <div className="flex justify-end gap-3 border-t border-[#292929] p-5"><button type="button" onClick={onClose} className="rounded-lg border border-[#383838] px-4 py-2.5 text-sm text-gray-300 hover:bg-[#252525]">Cancel</button><button type="submit" disabled={saving || !game.name.trim() || !game.player_options.length} className="rounded-lg bg-green-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-green-600 disabled:opacity-50">{saving ? "Saving…" : initialGame ? "Save Changes" : "Create Game"}</button></div>
      </form>
    </div>
  );
}

export default function GameManagement() {
  const { can, moduleEnabled } = useAuth();
  const bookingsEnabled = moduleEnabled("bookings");
  const membershipsEnabled = moduleEnabled("memberships");
  const canCreateGame = can("games_create");
  const canEditGame = can("games_edit");
  const canDeactivateGame = can("games_deactivate");
  const canManageGamePricing = can("games_manage_pricing");
  const canManageSettings = canCreateGame || canEditGame || canDeactivateGame || canManageGamePricing;
  const [games, setGames] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [editorGame, setEditorGame] = useState(null);
  const [editorMode, setEditorMode] = useState("create");
  const [editorOpen, setEditorOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");

  useEffect(() => {
    let active = true;
    const loadGames = async () => {
      setLoading(true);
      setLoadError("");
      try {
        const { data } = await api.get("/games");
        if (active) setGames(Array.isArray(data) ? data : []);
      } catch (error) {
        if (active) setLoadError(formatApiErrorDetail(error.response?.data?.detail) || error.message || "Unable to load games. Please try again.");
      } finally {
        if (active) setLoading(false);
      }
    };
    loadGames();
    return () => { active = false; };
  }, [loadAttempt]);

  const openCreate = () => { setEditorGame(null); setEditorMode("create"); setEditorOpen(true); };

  const openDuplicate = (game) => {
    const copy = JSON.parse(JSON.stringify(game));
    delete copy.id;
    delete copy.created_at;
    delete copy.updated_at;
    delete copy.created_by;
    delete copy.updated_by;
    copy.name = `${game.name} Copy`;
    copy.status = "active";
    setEditorGame(copy);
    setEditorMode("duplicate");
    setEditorOpen(true);
  };

  const saveGame = async (payload) => {
    if (editorMode === "edit" ? !canEditGame : (!canCreateGame || !canManageGamePricing)) return toast.error("Game creation requires create-game and manage-pricing permissions.");
    setSaving(true);
    try {
      const { data } = editorMode === "edit" && editorGame?.id ? await api.put(`/games/${editorGame.id}`, payload) : await api.post("/games", payload);
      setGames((old) => editorMode === "edit" ? old.map((item) => item.id === data.id ? data : item) : [...old, data].sort((a, b) => a.name.localeCompare(b.name)));
      setEditorOpen(false);
      setEditorGame(null);
      setEditorMode("create");
      toast.success(editorMode === "edit" ? "Game updated successfully." : editorMode === "duplicate" ? "Game duplicated successfully." : "Game created successfully.");
    } catch (error) {
      toast.error(formatApiErrorDetail(error.response?.data?.detail) || "Could not save game. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const deleteGame = async (game) => {
    if (!canDeactivateGame) return;
    if (!window.confirm(`Delete "${game.name}" if it has no dependent records? If it is referenced by sessions, bookings, memberships or tables, it will be deactivated instead.`)) return;
    try {
      const { data } = await api.delete(`/games/${game.id}`);
      if (data.action === "deleted") {
        setGames((old) => old.filter((item) => item.id !== game.id));
        toast.success(`"${game.name}" was permanently deleted.`);
      } else {
        setGames((old) => old.map((item) => item.id === game.id ? { ...item, status: "inactive" } : item));
        toast.success(`"${game.name}" was deactivated. ${data.reason || "Existing records depend on this game."}`);
      }
    } catch (error) {
      toast.error(formatApiErrorDetail(error.response?.data?.detail) || "Could not delete or deactivate game.");
    }
  };

  const filteredGames = games.filter((game) => game.name.toLowerCase().includes(search.trim().toLowerCase()));

  if (loading) return <div className="mx-auto max-w-5xl animate-pulse space-y-5"><div className="h-8 w-56 rounded bg-[#242424]" /><div className="h-28 rounded-2xl bg-[#141414]" /><div className="grid gap-4 sm:grid-cols-2"><div className="h-48 rounded-2xl bg-[#141414]" /><div className="h-48 rounded-2xl bg-[#141414]" /></div></div>;

  if (loadError) return <div className="mx-auto flex min-h-[55vh] max-w-xl flex-col items-center justify-center px-5 text-center"><Info className="mb-4 h-8 w-8 text-red-400" /><h2 className="text-lg font-semibold text-white">Games could not be loaded</h2><p className="mt-2 text-sm text-gray-400">{loadError}</p><button type="button" onClick={() => setLoadAttempt((value) => value + 1)} className="mt-5 rounded-lg bg-green-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-green-600">Try again</button></div>;

  return (
    <div className="mx-auto max-w-5xl space-y-6 pb-10">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><div className="flex items-center gap-3"><Gamepad2 className="h-6 w-6 text-green-400" /><h1 className="text-2xl font-bold text-white">Game Management</h1></div><p className="mt-2 text-sm text-gray-400">Create and configure games, fixed-duration packages and time-based pricing.</p></div>{canCreateGame && canManageGamePricing && <button type="button" onClick={openCreate} className="inline-flex h-11 items-center gap-2 rounded-xl bg-green-700 px-5 text-sm font-semibold text-white hover:bg-green-600"><Plus className="h-4 w-4" /> Create Game</button>}</div>

      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-bold text-white">Your Games</h2><p className="text-xs text-gray-500">{games.length} game{games.length === 1 ? "" : "s"} configured for this club</p></div><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search games..." className="h-10 w-full max-w-xs rounded-lg border border-[#303030] bg-[#0d0d0d] px-3 text-sm text-white outline-none focus:border-green-600" /></div>
        {filteredGames.length === 0 ? <div className="rounded-2xl border border-dashed border-[#383838] bg-[#141414] px-5 py-14 text-center"><Gamepad2 className="mx-auto h-10 w-10 text-gray-500" /><h3 className="mt-3 font-semibold text-white">{games.length ? "No matching games" : "No games created yet"}</h3><p className="mt-1 text-sm text-gray-500">{games.length ? "Try another game name." : "Create your first game and configure its player counts and pricing."}</p>{!games.length && canCreateGame && canManageGamePricing && <button type="button" onClick={openCreate} className="mt-5 inline-flex items-center gap-2 rounded-lg bg-green-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-green-600"><Plus className="h-4 w-4" /> Create First Game</button>}</div> : <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">{filteredGames.map((game) => <article key={game.id} className="rounded-2xl border border-[#292929] bg-[#141414] p-5">
          <div className="flex items-start justify-between gap-3"><div className="flex items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-green-500/10"><Gamepad2 className="h-5 w-5 text-green-400" /></div><div><h3 className="font-bold text-white">{game.name}</h3><p className="text-xs text-gray-500">{game.player_options?.length || 0} player configuration(s)</p></div></div><span className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${game.status === "active" ? "border-green-500/25 bg-green-500/10 text-green-400" : "border-gray-600 bg-gray-700/20 text-gray-400"}`}>{game.status === "active" ? "Active" : "Inactive"}</span></div>
          {game.description && <p className="mt-3 text-sm text-gray-400">{game.description}</p>}
          <div className="mt-4 space-y-2">{(game.player_options || []).map((player) => <div key={player.players} className="rounded-lg border border-[#292929] bg-[#0d0d0d] p-3"><p className="text-xs font-semibold text-gray-300">{player.players} {player.players === 1 ? "Player" : "Players"}</p><div className="mt-2 flex flex-wrap gap-2">{(player.pricing_options || []).map((option, index) => <span key={index} className="rounded-md bg-[#202020] px-2 py-1 text-[11px] text-gray-400">{option.type === "fixed_duration" ? `${option.duration_minutes} min · ₹${option.price}` : option.type === "time_based" ? `${option.billing_unit === "per_hour" ? "Hourly" : "Per minute"} · ₹${option.billing_unit === "per_hour" ? option.hour_rate : option.minute_rate}/${option.billing_unit === "per_hour" ? "hour" : "min"}` : `${option.type} · ₹${option.price}`}{option.enabled === false ? " · Disabled" : ""}</span>)}{!player.pricing_options?.length && <span className="text-xs text-gray-600">No pricing configured</span>}</div></div>)}</div>
          {(canEditGame || canDeactivateGame) && <div className="mt-4 flex justify-end gap-2 border-t border-[#292929] pt-4">{canEditGame && <button type="button" onClick={() => { setEditorGame(game); setEditorMode("edit"); setEditorOpen(true); }} className="inline-flex items-center gap-2 rounded-lg border border-[#383838] px-3 py-2 text-xs font-medium text-gray-300 hover:border-green-600 hover:text-green-400"><Pencil className="h-3.5 w-3.5" /> Edit</button>}{canCreateGame && canManageGamePricing && <button type="button" onClick={() => openDuplicate(game)} className="inline-flex items-center gap-2 rounded-lg border border-[#383838] px-3 py-2 text-xs font-medium text-gray-300 hover:border-green-600 hover:text-green-400"><Copy className="h-3.5 w-3.5" /> Duplicate</button>}{canDeactivateGame && <button type="button" onClick={() => deleteGame(game)} className="inline-flex items-center gap-2 rounded-lg border border-red-500/20 px-3 py-2 text-xs font-medium text-red-400 hover:bg-red-500/10"><Trash2 className="h-3.5 w-3.5" /> Delete / Deactivate</button>}</div>}
        </article>)}</div>}
      </section>

      {editorOpen && <GameEditor initialGame={editorGame} mode={editorMode} onClose={() => { setEditorOpen(false); setEditorGame(null); setEditorMode("create"); }} onSave={saveGame} saving={saving} bookingsEnabled={bookingsEnabled} membershipsEnabled={membershipsEnabled} />}
    </div>
  );
}
