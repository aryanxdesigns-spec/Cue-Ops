import { useEffect, useState } from "react";
import { Code2, Gauge, Save, AlertTriangle, Loader2 } from "lucide-react";
import { toast } from "sonner";
import api, { formatApiErrorDetail } from "@/lib/api";

const SPEEDS = [1, 60, 100, 120];

export default function DeveloperSettings() {
  const [enabled, setEnabled] = useState(false);
  const [multiplier, setMultiplier] = useState(1);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [accessAllowed, setAccessAllowed] = useState(true);

  useEffect(() => {
    let alive = true;
    api.get("/settings/developer-timing")
      .then(({ data }) => {
        if (!alive) return;
        setAccessAllowed(data.access_allowed !== false);
        setEnabled(Boolean(data.enabled));
        setMultiplier([1, 60, 100, 120].includes(Number(data.multiplier)) ? Number(data.multiplier) : 1);
      })
      .catch((error) => {
        if (alive) toast.error(formatApiErrorDetail(error.response?.data?.detail) || "Could not load developer settings");
      })
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, []);

  const save = async () => {
    setSaving(true);
    try {
      const { data } = await api.put("/settings/developer-timing", {
        enabled,
        multiplier: enabled ? multiplier : 1,
      });
      setEnabled(Boolean(data.enabled));
      setMultiplier([1, 60, 100, 120].includes(Number(data.multiplier)) ? Number(data.multiplier) : 1);
      toast.success("Developer timing settings saved");
    } catch (error) {
      toast.error(formatApiErrorDetail(error.response?.data?.detail) || "Could not save developer settings");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="min-h-[50vh] flex items-center justify-center text-theme-muted"><Loader2 className="w-5 h-5 animate-spin mr-2" /> Loading developer settings…</div>;
  }

  if (!accessAllowed) {
    return (
      <div className="cueops-page cueops-page max-w-3xl mx-auto mt-10 rounded-2xl border border-amber-500/25 bg-amber-500/5 p-6">
        <div className="flex items-center gap-3 text-amber-300 font-semibold">
          <AlertTriangle className="w-5 h-5" /> Developer Mode access is disabled
        </div>
        <p className="text-sm text-theme-secondary mt-3">
          The platform administrator has disabled Developer Mode for this club.
          Contact your CueOps administrator if you need temporary testing access.
        </p>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto space-y-6" data-testid="developer-settings-page">
      <div>
        <div className="flex items-center gap-2 text-green-400 text-xs uppercase tracking-[0.22em] font-bold mb-2">
          <Code2 className="w-4 h-4" /> Developer tools
        </div>
        <h1 className="text-3xl font-bold text-white">Developer Settings</h1>
        <p className="text-sm text-theme-muted mt-2">Speed up table sessions so you can test expiry, continuation and billing without waiting in real time.</p>
      </div>

      <section className="bg-[var(--surface-card)] border border-theme rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-white">Accelerated session timing</h2>
            <p className="text-sm text-theme-muted mt-1">Applies immediately to all active sessions and all new sessions after you save.</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="Accelerated session timing"
            aria-checked={enabled}
            onClick={() => setEnabled((value) => !value)}
            className={`relative h-7 w-12 shrink-0 rounded-full border transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-500 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0d0d0d] ${
              enabled
                ? "border-green-600 bg-green-600"
                : "border-gray-600 bg-gray-700"
            }`}
          >
            <span
              aria-hidden="true"
              className="absolute top-[3px] h-5 w-5 rounded-full bg-white shadow transition-[left] duration-200"
              style={{ left: enabled ? "24px" : "3px" }}
            />
          </button>
        </div>

        <div className={`space-y-3 ${enabled ? "" : "opacity-45 pointer-events-none"}`}>
          <div className="flex items-center gap-2 text-sm font-semibold text-theme-secondary">
            <Gauge className="w-4 h-4 text-green-400" /> Session speed
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {SPEEDS.map((speed) => (
              <button
                key={speed}
                type="button"
                onClick={() => setMultiplier(speed)}
                className={`h-12 rounded-xl border text-sm font-semibold transition-colors ${multiplier === speed ? "bg-green-700/20 border-green-500 text-green-300" : "bg-[var(--surface-input)] border-theme text-theme-secondary hover:border-gray-500"}`}
              >
                {speed}x
              </button>
            ))}
          </div>
          <div className="rounded-xl bg-[var(--surface-input)] border border-theme p-4">
            <div className="text-xs text-theme-subtle uppercase tracking-wider mb-2">Example at {multiplier}x</div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[1, 3, 5, 10].map((minutes) => (
                <div key={minutes}>
                  <div className="text-lg font-bold text-white">{minutes * multiplier} min</div>
                  <div className="text-xs text-theme-subtle">{minutes} real minute{minutes === 1 ? "" : "s"}</div>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="flex items-start gap-3 rounded-xl border border-amber-500/25 bg-amber-500/5 p-3">
          <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="text-xs text-amber-100/80 leading-relaxed">
            Testing only. Speed changes take effect immediately for running and paused sessions. This also accelerates membership-credit consumption, including daily and total credit limits. Turn this off and save before using the club for real customers.
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={save}
            disabled={saving}
            className="h-11 px-5 rounded-xl bg-green-700 hover:bg-green-600 disabled:opacity-50 text-white font-semibold inline-flex items-center gap-2"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            Save settings
          </button>
        </div>
      </section>
    </div>
  );
}
