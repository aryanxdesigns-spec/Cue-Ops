import { useEffect, useState } from "react";
import { Clock3, Save, AlertTriangle, Loader2, Gamepad2 } from "lucide-react";
import { toast } from "sonner";
import api, { formatApiErrorDetail } from "@/lib/api";
import { useAuth } from "@/lib/auth";

export default function DelayedTimerExtension() {
  const { can } = useAuth();
  const canUpdate = can("settings_update");
  const [games, setGames] = useState([]);
  const [enabledByGame, setEnabledByGame] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    api.get("/settings/delayed-timer-extension")
      .then(({ data }) => {
        if (!alive) return;
        const availableGames = Array.isArray(data.games) ? data.games : [];
        setGames(availableGames);
        setEnabledByGame(data.enabled_by_game || {});
      })
      .catch((error) => {
        if (alive) toast.error(formatApiErrorDetail(error.response?.data?.detail) || "Could not load timer extension settings");
      })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);

  const toggleGame = (gameKey) => {
    setEnabledByGame((current) => ({ ...current, [gameKey]: current[gameKey] === false }));
  };

  const save = async () => {
    setSaving(true);
    try {
      const { data } = await api.put("/settings/delayed-timer-extension", { enabled_by_game: enabledByGame });
      setEnabledByGame(data.enabled_by_game || {});
      toast.success("Per-game delayed timer settings saved");
    } catch (error) {
      toast.error(formatApiErrorDetail(error.response?.data?.detail) || "Could not save timer extension settings");
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className="min-h-[40vh] flex items-center justify-center text-theme-muted"><Loader2 className="w-5 h-5 animate-spin mr-2" /> Loading timer settings…</div>;

  return (
    <div className="cueops-page mx-auto max-w-4xl space-y-6" data-testid="delayed-timer-extension-settings">
      <header>
        <div className="flex items-center gap-2 text-green-400 text-xs font-bold uppercase tracking-[0.2em] mb-2"><Clock3 className="w-4 h-4" /> Session timing</div>
        <h1 className="text-2xl sm:text-3xl font-bold text-white">Delayed Timer Extension</h1>
        <p className="mt-2 text-sm text-theme-muted">Choose separately which games count the delay after a fixed timer expires against the next extension.</p>
      </header>

      <section className="rounded-2xl border border-theme bg-[var(--surface-card)] p-5 sm:p-6 space-y-4">
        <div>
          <h2 className="font-semibold text-white">Game-wise configuration</h2>
          <p className="mt-1 text-sm text-theme-muted">Enabled: the delay is deducted from the selected extension. Disabled: the full extension starts when staff adds it.</p>
        </div>

        {games.length === 0 ? (
          <div className="rounded-xl border border-dashed border-theme p-5 text-sm text-theme-muted">
            No games are configured yet. Add a game in Game Management to configure this setting.
          </div>
        ) : (
          <div className="space-y-2">
            {games.map((game) => {
              const gameKey = game.normalized_name || game.name?.trim().toLocaleLowerCase();
              if (!gameKey) return null;
              const enabled = enabledByGame[gameKey] !== false;
              return (
                <div key={game.id || gameKey} className="flex items-center justify-between gap-4 rounded-xl border border-theme bg-[var(--surface-input)] p-4">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white/5 text-theme-muted"><Gamepad2 className="h-5 w-5" /></span>
                    <div className="min-w-0">
                      <p className="truncate font-medium text-white">{game.name}</p>
                      <p className="text-xs text-theme-muted">{game.status === "inactive" ? "Inactive game" : "Game setting"}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-label={`Delayed timer extension for ${game.name}`}
                    aria-checked={enabled}
                    disabled={!canUpdate || saving}
                    onClick={() => toggleGame(gameKey)}
                    className={`relative h-7 w-12 shrink-0 rounded-full border transition-colors disabled:opacity-50 ${enabled ? "border-green-600 bg-green-600" : "border-gray-600 bg-gray-700"}`}
                  >
                    <span aria-hidden="true" className="absolute top-[3px] h-5 w-5 rounded-full bg-white shadow transition-[left]" style={{ left: enabled ? "24px" : "3px" }} />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        <div className="flex items-start gap-3 rounded-xl border border-amber-500/25 bg-amber-500/5 p-3">
          <AlertTriangle className="h-5 w-5 shrink-0 text-amber-400 mt-0.5" />
          <p className="text-xs leading-relaxed text-amber-100/80">This setting affects fixed-duration timer extensions only. It does not change normal count-up continuation. If the entire selected extension duration has already elapsed, CueOps rejects that extension and asks staff to choose another action.</p>
        </div>

        <div className="flex justify-end">
          <button type="button" onClick={save} disabled={!canUpdate || saving || games.length === 0} className="inline-flex h-11 items-center gap-2 rounded-xl bg-green-700 px-5 font-semibold text-white hover:bg-green-600 disabled:opacity-50">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {canUpdate ? "Save settings" : "View only"}
          </button>
        </div>
      </section>
    </div>
  );
}
