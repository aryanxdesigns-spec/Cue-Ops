import { Monitor, Info } from "lucide-react";

export default function LiveTVSettings() {
  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold text-theme-primary">Display Settings</h2>
        <p className="mt-1 text-sm text-theme-muted">Default presentation preferences for your club's Live TV screens.</p>
      </div>
      <div className="rounded-2xl border border-[var(--border-default)] bg-[var(--surface-card)] p-5">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-raised)] text-theme-secondary"><Monitor size={19} /></div>
          <div>
            <h3 className="text-sm font-semibold text-theme-primary">Display preferences</h3>
            <p className="mt-1 text-sm text-theme-muted">Global display preferences will be added after individual TV configurations and public display APIs are implemented.</p>
          </div>
        </div>
        <div className="mt-4 flex items-start gap-2 rounded-lg bg-[var(--surface-raised)] p-3 text-xs text-theme-muted">
          <Info size={15} className="mt-0.5 shrink-0" />
          Each TV will retain its own content configuration. These settings will only contain club-wide defaults.
        </div>
      </div>
    </div>
  );
}
