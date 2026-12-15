import { useEffect, useMemo, useRef, useState } from "react";
import { SlidersHorizontal, Save, Search, Monitor, Sun, Moon, Check, Globe2, Clock3, CalendarDays, ChevronDown } from "lucide-react";
import { toast } from "sonner";
import api, { formatApiErrorDetail } from "@/lib/api";
import { useTranslation } from "react-i18next";
import i18n, { supportedLanguages, applyLanguageDirection, normalizeLanguage } from "@/i18n";

const defaults = {
  timezone: "Asia/Kolkata",
  date_format: "DD/MM/YYYY",
  time_format: "12h",
  theme: "dark",
  language: "en",
};

const dateFormats = [
  { value: "DD/MM/YYYY", label: "15/12/2026", hint: "Day / Month / Year" },
  { value: "MM/DD/YYYY", label: "12/15/2026", hint: "Month / Day / Year" },
  { value: "YYYY-MM-DD", label: "2026-12-15", hint: "Year - Month - Day" },
  { value: "DD MMM YYYY", label: "15 Dec 2026", hint: "Day Month Year" },
  { value: "MMM DD, YYYY", label: "Dec 15, 2026", hint: "Month Day, Year" },
];

const fieldClass = "w-full rounded-xl border border-theme-strong bg-[var(--surface-input)] px-4 py-3 text-sm text-theme-primary outline-none transition focus:border-green-500 focus:ring-2 focus:ring-green-500/15";
const labelClass = "mb-2 block text-sm font-medium text-theme-secondary";

function getTimezoneOptions() {
  const zones = typeof Intl.supportedValuesOf === "function"
    ? Intl.supportedValuesOf("timeZone")
    : ["Asia/Kolkata", "UTC", "Europe/London", "America/New_York", "Asia/Dubai", "Asia/Singapore"];
  return [...new Set(["Asia/Kolkata", "UTC", ...zones])].sort((a, b) => a.localeCompare(b));
}

function formatPreview(timezone, dateFormat, timeFormat, now = new Date()) {
  const dateParts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone, day: "2-digit", month: "2-digit", year: "numeric",
  }).formatToParts(now).reduce((acc, p) => ({ ...acc, [p.type]: p.value }), {});
  let date = `${dateParts.day}/${dateParts.month}/${dateParts.year}`;
  if (dateFormat === "MM/DD/YYYY") date = `${dateParts.month}/${dateParts.day}/${dateParts.year}`;
  if (dateFormat === "YYYY-MM-DD") date = `${dateParts.year}-${dateParts.month}-${dateParts.day}`;
  if (dateFormat === "DD MMM YYYY") date = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, day: "2-digit", month: "short", year: "numeric" }).format(now);
  if (dateFormat === "MMM DD, YYYY") date = new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "2-digit", year: "numeric" }).format(now);
  const time = new Intl.DateTimeFormat("en-IN", {
    timeZone: timezone, hour: "2-digit", minute: "2-digit", hour12: timeFormat !== "24h",
  }).format(now);
  return { date, time };
}

function timezoneDetails(zone) {
  const now = new Date();
  let offset = "UTC";
  try {
    offset = new Intl.DateTimeFormat("en", {
      timeZone: zone,
      timeZoneName: "shortOffset",
    }).formatToParts(now).find((part) => part.type === "timeZoneName")?.value || "UTC";
  } catch { /* Keep UTC label if the browser cannot format this zone. */ }
  const parts = zone.split("/");
  const city = (parts.pop() || zone).replaceAll("_", " ");
  const region = parts.join(" / ").replaceAll("_", " ") || "Other";
  return { city, region, offset };
}


function StyledSelect({ value, onChange, options, disabled = false, ariaLabel }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const selectedOption = options.find((option) => option.value === value) || options[0];

  useEffect(() => {
    if (!open) return undefined;
    const handlePointerDown = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false);
    };
    const handleKeyDown = (event) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative w-full">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        className={`${fieldClass} flex items-center justify-between gap-3 text-left disabled:cursor-not-allowed disabled:opacity-60`}
      >
        <span className="min-w-0 truncate">{selectedOption?.label || "Select an option"}</span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-theme-muted transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={ariaLabel}
          className="absolute left-0 right-0 top-[calc(100%+8px)] z-40 max-h-72 overflow-y-auto rounded-xl border border-theme-strong bg-theme-card p-1.5 shadow-2xl shadow-black/25 ring-1 ring-black/5"
        >
          {options.map((option) => {
            const selected = option.value === value;
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => {
                  onChange(option.value);
                  setOpen(false);
                }}
                className={`group flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm outline-none transition-all duration-200 ease-out hover:translate-x-0.5 hover:shadow-sm focus-visible:ring-2 focus-visible:ring-green-500/50 active:scale-[0.995] ${
                  selected
                    ? "bg-green-500/10 text-green-500 shadow-sm"
                    : "text-theme-secondary hover:bg-theme-hover hover:text-theme-primary hover:shadow-black/5"
                }`}
              >
                <span className="min-w-0 flex-1">{option.label}</span>
                {selected && <Check className="h-4 w-4 shrink-0 text-green-500" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function PreferencesSettings() {
  const { t } = useTranslation();
  const [preferences, setPreferences] = useState(defaults);
  const [savedPreferences, setSavedPreferences] = useState(null);
  const [timezoneSearch, setTimezoneSearch] = useState("");
  const [timezoneOpen, setTimezoneOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [previewNow, setPreviewNow] = useState(() => new Date());
  const timezones = useMemo(() => getTimezoneOptions(), []);
  const filteredTimezones = useMemo(() => {
    const q = timezoneSearch.trim().toLowerCase();
    const matches = q
      ? timezones.filter((zone) => {
          const city = zone.split("/").pop().replaceAll("_", " ").toLowerCase();
          return zone.toLowerCase().includes(q) || city.includes(q);
        })
      : timezones;
    return matches.slice(0, 80);
  }, [timezones, timezoneSearch]);
  const preview = useMemo(() => {
    try { return formatPreview(preferences.timezone, preferences.date_format, preferences.time_format, previewNow); }
    catch { return { date: "—", time: "—" }; }
  }, [preferences, previewNow]);

  useEffect(() => {
    const interval = window.setInterval(() => setPreviewNow(new Date()), 30_000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    let active = true;
    api.get("/settings/preferences")
      .then(({ data }) => {
        if (!active) return;
        const next = { ...defaults, ...data, language: normalizeLanguage(data?.language) };
        setPreferences(next);
        setSavedPreferences(next);
        if (next.language && i18n.language !== next.language) {
          i18n.changeLanguage(next.language);
          applyLanguageDirection(next.language);
        }
      })
      .catch((error) => {
        setSavedPreferences(defaults);
        toast.error(formatApiErrorDetail(error.response?.data?.detail));
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const hasChanges = Boolean(savedPreferences) &&
    ["timezone", "date_format", "time_format", "theme", "language"].some(
      (key) => (preferences[key] ?? defaults[key]) !== (savedPreferences[key] ?? defaults[key])
    );

  const update = (key, value) => {
    setPreferences((current) => ({ ...current, [key]: value }));
    if (key === "theme") applyTheme(value);
    if (key === "language") { const language = normalizeLanguage(value); i18n.changeLanguage(language); applyLanguageDirection(language); }
  };

  const applyTheme = (theme) => {
    const resolved = theme === "system"
      ? (window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark")
      : theme;
    document.documentElement.dataset.theme = resolved;
    localStorage.setItem("cueops_theme", theme);
    window.dispatchEvent(new CustomEvent("cueops:theme-changed", { detail: { theme } }));
  };

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      const payload = { ...preferences, language: normalizeLanguage(preferences.language) };
      const { data } = await api.put("/settings/preferences", payload);
      const normalizedData = { ...defaults, ...data, language: normalizeLanguage(data?.language) };
      setPreferences(normalizedData);
      setSavedPreferences(normalizedData);
      applyTheme(data.theme || "dark");
      if (normalizedData.language) {
        await i18n.changeLanguage(normalizedData.language);
        applyLanguageDirection(normalizedData.language);
      }
      window.dispatchEvent(new CustomEvent("cueops:preferences-updated", { detail: normalizedData }));
      toast.success(t("preferences.saved"));
    } catch (error) {
      toast.error(formatApiErrorDetail(error.response?.data?.detail));
    } finally { setSaving(false); }
  };

  return (
    <div className="cueops-page mx-auto max-w-5xl space-y-6 pb-10 text-theme-primary">
      <div>
        <div className="flex items-center gap-3"><SlidersHorizontal className="h-6 w-6 text-green-400"/><h1 className="text-2xl font-bold text-theme-primary">{t("preferences.title")}</h1></div>
        <p className="mt-2 text-sm text-theme-muted">{t("preferences.description")}</p>
      </div>
      <form onSubmit={save} className="space-y-6">
        <section className="rounded-2xl border border-theme bg-theme-card p-5 sm:p-6">
          <div className="mb-5 flex items-center gap-2"><Sun className="h-5 w-5 text-green-400"/><h2 className="text-lg font-semibold text-theme-primary">{t("preferences.appearance")}</h2></div>
          <div className="grid gap-3 sm:grid-cols-3">
            {[
              { value: "dark", label: t("preferences.dark"), icon: Moon, desc: t("preferences.darkDesc") },
              { value: "light", label: t("preferences.light"), icon: Sun, desc: t("preferences.lightDesc") },
              { value: "system", label: t("preferences.system"), icon: Monitor, desc: t("preferences.systemDesc") },
            ].map(({ value, label, icon: Icon, desc }) => (
              <button key={value} type="button" onClick={() => update("theme", value)} className={`relative flex items-center gap-3 rounded-xl border p-4 text-left transition ${preferences.theme === value ? "border-green-500 bg-green-500/10" : "border-theme bg-[var(--surface-input)] hover:border-theme-strong hover:bg-theme-hover"}`}>
                <span className="grid h-10 w-10 place-items-center rounded-lg bg-white/5"><Icon size={19}/></span>
                <span><span className="block text-sm font-semibold text-theme-primary">{label}</span><span className="text-xs text-theme-muted">{desc}</span></span>
                {preferences.theme === value && <Check className="ml-auto h-4 w-4 text-green-400"/>}
              </button>
            ))}
          </div>
        </section>

        <section className="rounded-2xl border border-theme bg-theme-card p-5 sm:p-6">
          <div className="mb-5 flex items-center gap-2"><Globe2 className="h-5 w-5 text-green-400"/><h2 className="text-lg font-semibold text-theme-primary">{t("preferences.regional")}</h2></div>
          <div className="mb-5 max-w-xl">
            <label className={labelClass}>{t("preferences.language")}</label>
            <StyledSelect
              ariaLabel={t("preferences.language")}
              value={preferences.language || "en"}
              onChange={(value) => update("language", value)}
              disabled={loading}
              options={supportedLanguages.map((language) => ({
                value: language.code,
                label: `${language.nativeName} — ${language.name}`,
              }))}
            />
            <p className="mt-2 text-xs text-theme-subtle">{t("preferences.languageNote")}</p>
          </div>
          <div className="grid gap-5 md:grid-cols-2">
            <div>
              <label className={labelClass}>{t("preferences.timezone")}</label>
              <div className="relative">
                <button
                  type="button"
                  aria-haspopup="listbox"
                  aria-expanded={timezoneOpen}
                  onClick={() => { setTimezoneOpen((open) => !open); setTimezoneSearch(""); }}
                  disabled={loading}
                  className={`${fieldClass} flex items-center justify-between gap-3 text-left`}
                >
                  <span className="min-w-0">
                    <span className="block truncate font-semibold">{timezoneDetails(preferences.timezone).city}</span>
                    <span className="mt-0.5 block truncate text-xs text-theme-muted">{preferences.timezone} · {timezoneDetails(preferences.timezone).offset}</span>
                  </span>
                  <Globe2 className="h-4 w-4 shrink-0 text-green-400" />
                </button>
                {timezoneOpen && (
                  <div className="absolute z-30 mt-2 w-full overflow-hidden rounded-xl border border-theme bg-theme-card shadow-2xl">
                    <div className="border-b border-theme p-2">
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-theme-subtle" />
                        <input
                          autoFocus
                          className={`${fieldClass} pl-9`}
                          value={timezoneSearch}
                          onChange={(event) => setTimezoneSearch(event.target.value)}
                          placeholder={t("preferences.timezoneSearch")}
                          aria-label={t("preferences.timezoneSearch")}
                        />
                      </div>
                      <p className="px-2 pt-2 text-[11px] text-theme-subtle">{filteredTimezones.length} {t("preferences.timezoneResults")}</p>
                    </div>
                    <div role="listbox" aria-label={t("preferences.timezone")} className="max-h-64 overflow-y-auto p-1">
                      {filteredTimezones.length ? filteredTimezones.map((zone) => {
                        const details = timezoneDetails(zone);
                        const selected = preferences.timezone === zone;
                        return (
                          <button
                            type="button"
                            role="option"
                            aria-selected={selected}
                            key={zone}
                            onClick={() => { update("timezone", zone); setTimezoneOpen(false); setTimezoneSearch(""); }}
                            className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left transition ${selected ? "bg-green-500/10 text-green-300" : "text-theme-secondary hover:bg-theme-hover hover:text-theme-primary"}`}
                          >
                            <span className="min-w-0"><span className="block truncate text-sm font-medium">{details.city}</span><span className="block truncate text-xs text-theme-subtle">{details.region || zone}</span></span>
                            <span className="shrink-0 text-xs tabular-nums text-theme-muted">{details.offset}</span>
                          </button>
                        );
                      }) : <p className="px-3 py-8 text-center text-sm text-theme-subtle">{t("preferences.noTimezones")}</p>}
                    </div>
                  </div>
                )}
              </div>
              <p className="mt-2 text-xs text-theme-subtle">{t("preferences.timezoneNote")}</p>
            </div>
            <div>
              <label className={labelClass}>{t("preferences.dateFormat")}</label>
              <StyledSelect
                ariaLabel={t("preferences.dateFormat")}
                value={preferences.date_format || defaults.date_format}
                onChange={(value) => update("date_format", value)}
                disabled={loading}
                options={dateFormats.map((format) => ({
                  value: format.value,
                  label: `${format.label} — ${format.hint}`,
                }))}
              />
            </div>
          </div>
          <div className="mt-5 max-w-xl">
            <label className={labelClass}>{t("preferences.timeFormat")}</label>
            <StyledSelect
              ariaLabel={t("preferences.timeFormat")}
              value={preferences.time_format || defaults.time_format}
              onChange={(value) => update("time_format", value)}
              disabled={loading}
              options={[
                { value: "12h", label: `${t("preferences.twelveHour")} — 05:45 PM` },
                { value: "24h", label: `${t("preferences.twentyFourHour")} — 17:45` },
              ]}
            />
          </div>

          <div className="mt-6 rounded-xl border border-theme bg-[var(--surface-input)] p-4">
            <div className="mb-3 flex items-center gap-2">
              <CalendarDays className="h-4 w-4 text-green-400" />
              <h3 className="text-sm font-semibold text-theme-primary">{t("preferences.preview")}</h3>
              <span className="ml-auto text-[11px] text-theme-subtle">{preferences.timezone}</span>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="min-w-0">
                <p className="text-xs text-theme-subtle">{t("preferences.date")}</p>
                <p className="mt-1 text-lg font-semibold tabular-nums text-theme-primary">{preview.date}</p>
              </div>
              <div className="min-w-0">
                <p className="text-xs text-theme-subtle">{t("preferences.time")}</p>
                <p className="mt-1 text-lg font-semibold tabular-nums text-theme-primary">{preview.time}</p>
              </div>
            </div>
          </div>
        </section>

        <div className="flex items-center justify-end gap-3">
          {!hasChanges && !loading && (
            <span className="inline-flex items-center gap-1.5 text-xs text-theme-subtle">
              <Check size={14} className="text-green-500" />
              {t("preferences.saved")}
            </span>
          )}
          <button
            type="submit"
            disabled={loading || saving || !hasChanges}
            className={`inline-flex items-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold transition ${
              hasChanges && !loading && !saving
                ? "bg-green-600 text-theme-primary hover:bg-green-500 focus:outline-none focus:ring-2 focus:ring-green-500/40"
                : "cursor-not-allowed border border-theme bg-theme-raised text-theme-subtle"
            }`}
          >
            {saving ? <Save size={16} className="animate-pulse" /> : hasChanges ? <Save size={16} /> : <Check size={16} />}
            {saving ? t("preferences.saving") : hasChanges ? t("preferences.save") : t("preferences.saved")}
          </button>
        </div>
      </form>
    </div>
  );
}
