import { useState } from "react";
import {
  Bell,
  Volume2,
  Power,
  BellRing,
} from "lucide-react";
import { toast } from "sonner";

const ALERTS_ENABLED_KEY = "cueops_timer_alerts_enabled";
const ALERT_SOUND_KEY = "cueops_timer_alert_sound";
const ALERT_DESKTOP_KEY = "cueops_timer_alert_desktop";

function readPreference(key, fallback) {
  if (typeof window === "undefined") return fallback;
  const value = window.localStorage.getItem(key);
  return value === null ? fallback : value === "true";
}

function ToggleSwitch({ checked, onChange, label, disabled = false }) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-7 w-12 shrink-0 rounded-full border transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-500 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0d0d0d] disabled:cursor-not-allowed disabled:opacity-40 ${
        checked ? "border-green-600 bg-green-600" : "border-gray-600 bg-gray-700"
      }`}
    >
      <span
        aria-hidden="true"
        className="absolute top-[3px] h-5 w-5 rounded-full bg-white shadow transition-[left] duration-200"
        style={{ left: checked ? "24px" : "3px" }}
      />
    </button>
  );
}

export default function Settings() {
  const [notificationPermission, setNotificationPermission] = useState(
    typeof window !== "undefined" && "Notification" in window
      ? Notification.permission
      : "unsupported"
  );
  const [alertsEnabled, setAlertsEnabled] = useState(() => readPreference(ALERTS_ENABLED_KEY, true));
  const [soundEnabled, setSoundEnabled] = useState(() => readPreference(ALERT_SOUND_KEY, true));
  const [desktopEnabled, setDesktopEnabled] = useState(() => readPreference(ALERT_DESKTOP_KEY, false));

  const toggleAlerts = (enabled) => {
    setAlertsEnabled(enabled);
    localStorage.setItem(ALERTS_ENABLED_KEY, String(enabled));
    toast.success(enabled ? "Timer alerts enabled." : "Timer alerts disabled.");
  };

  const toggleSound = (enabled) => {
    setSoundEnabled(enabled);
    localStorage.setItem(ALERT_SOUND_KEY, String(enabled));
    toast.success(enabled ? "Alert sound enabled." : "Alert sound muted.");
  };

  const toggleDesktop = async (enabled) => {
    if (!enabled) {
      setDesktopEnabled(false);
      localStorage.setItem(ALERT_DESKTOP_KEY, "false");
      toast.success("Desktop notifications disabled in Cue Ops.");
      return;
    }

    if (!("Notification" in window)) {
      toast.error("This browser does not support desktop notifications.");
      return;
    }

    try {
      let permission = Notification.permission;
      if (permission === "default") permission = await Notification.requestPermission();
      setNotificationPermission(permission);

      if (permission !== "granted") {
        setDesktopEnabled(false);
        localStorage.setItem(ALERT_DESKTOP_KEY, "false");
        toast.error(
          permission === "denied"
            ? "Notifications are blocked. Allow them in your browser site settings."
            : "Browser notification permission was not granted."
        );
        return;
      }

      setDesktopEnabled(true);
      localStorage.setItem(ALERT_DESKTOP_KEY, "true");
      toast.success("Desktop timer notifications enabled.");
    } catch {
      toast.error("Could not enable desktop notifications.");
    }
  };

  const testSound = async () => {
    if (!alertsEnabled) return toast.error("Enable Timer Alerts first.");
    if (!soundEnabled) return toast.error("Enable Alert Sound first.");

    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return toast.error("Audio is not supported by this browser.");

      window.dispatchEvent(new Event("cueops-unlock-timer-audio"));
      const audio = new AudioContextClass();
      if (audio.state === "suspended") await audio.resume();

      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(880, audio.currentTime);
      gain.gain.setValueAtTime(0.18, audio.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.5);
      oscillator.connect(gain);
      gain.connect(audio.destination);
      oscillator.start();
      oscillator.stop(audio.currentTime + 0.5);
      oscillator.onended = () => audio.close();
    } catch {
      toast.error("Could not play the test sound.");
    }
  };

  return (
    <div className="cueops-page mx-auto max-w-5xl space-y-6 pb-10">
      <div>
        <div className="flex items-center gap-3">
          <Bell className="h-6 w-6 text-green-400" />
          <h1 className="text-2xl font-bold text-white">Timer Alerts</h1>
        </div>
        <p className="mt-2 text-sm text-theme-muted">Manage timer alerts, sound and desktop notifications.</p>
      </div>

      <section className="space-y-4 rounded-2xl border border-theme bg-[var(--surface-card)] p-5">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-green-500/10">
            <Bell className="h-5 w-5 text-green-400" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-white">Timer Alerts</h2>
            <p className="text-xs text-theme-muted">Manage timer alerts, sound and desktop notifications from here.</p>
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 rounded-xl border border-theme bg-[var(--surface-input)] p-4">
          <div className="flex min-w-0 items-start gap-3">
            <Power className="mt-0.5 h-5 w-5 shrink-0 text-theme-muted" />
            <div>
              <p className="text-sm font-semibold text-white">Timer Alerts</p>
              <p className="mt-1 text-xs text-theme-muted">Master switch. When off, Cue Ops will not fetch or deliver timer alerts.</p>
              <p className={`mt-2 text-xs font-medium ${alertsEnabled ? "text-green-400" : "text-theme-subtle"}`}>
                {alertsEnabled ? "Timer alerts are active" : "Timer alerts are turned off"}
              </p>
            </div>
          </div>
          <ToggleSwitch checked={alertsEnabled} onChange={toggleAlerts} label="Enable timer alerts" />
        </div>

        <div className={`flex flex-wrap items-center justify-between gap-4 rounded-xl border border-theme bg-[var(--surface-input)] p-4 ${!alertsEnabled ? "opacity-60" : ""}`}>
          <div className="flex items-start gap-3">
            <Volume2 className="mt-0.5 h-5 w-5 shrink-0 text-theme-muted" />
            <div>
              <p className="text-sm font-semibold text-white">Alert Sound</p>
              <p className="mt-1 text-xs text-theme-muted">Play a sound when a timer alert is delivered.</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <button type="button" onClick={testSound} disabled={!alertsEnabled || !soundEnabled} className="h-9 rounded-lg border border-theme px-3 text-xs font-semibold text-theme-secondary hover:bg-[var(--surface-raised)] disabled:cursor-not-allowed disabled:opacity-40">Test sound</button>
            <ToggleSwitch checked={soundEnabled} onChange={toggleSound} label="Enable alert sound" disabled={!alertsEnabled} />
          </div>
        </div>

        <div className={`flex flex-wrap items-center justify-between gap-4 rounded-xl border border-theme bg-[var(--surface-input)] p-4 ${!alertsEnabled ? "opacity-60" : ""}`}>
          <div className="flex min-w-0 items-start gap-3">
            <BellRing className="mt-0.5 h-5 w-5 shrink-0 text-theme-muted" />
            <div>
              <p className="text-sm font-semibold text-white">Desktop Notifications</p>
              <p className="mt-1 text-xs text-theme-muted">Show operating-system notifications when Cue Ops is open.</p>
              <p className="mt-2 text-xs">
                {notificationPermission === "granted" ? <span className="text-green-400">Browser permission allowed</span> : notificationPermission === "denied" ? <span className="text-red-400">Blocked in browser settings</span> : notificationPermission === "unsupported" ? <span className="text-theme-subtle">Not supported by this browser</span> : <span className="text-amber-400">Browser permission not requested</span>}
              </p>
            </div>
          </div>
          <ToggleSwitch checked={desktopEnabled} onChange={toggleDesktop} label="Enable desktop notifications" disabled={!alertsEnabled || notificationPermission === "unsupported"} />
        </div>

        <p className="text-xs text-theme-subtle">Preferences are saved on this browser. Turning desktop notifications off here stops Cue Ops from sending them; it does not revoke browser permission. If browser permission is blocked, change it in your browser's site settings.</p>
      </section>
    </div>
  );
}
