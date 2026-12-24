import { useEffect, useState } from "react";
import { MonitorPlay, Plus, Tv, Pencil, Trash2, ExternalLink, Copy, X, Check, ChevronRight, LayoutGrid, Radio, Sparkles } from "lucide-react";
import { toast } from "sonner";
import api from "@/lib/api";
import { useAuth } from "@/lib/auth";

const DISPLAY_OPTIONS = [
  { key: "available_tables", title: "Available tables", description: "Show tables customers can play on." },
  { key: "running_sessions", title: "Running sessions", description: "Show which tables are currently in use." },
  { key: "game_pricing", title: "Game pricing", description: "Show hourly rates for selected games." },
  { key: "snacks_menu", title: "Snacks & menu", description: "Show active menu items and their prices." },
  { key: "membership_packages", title: "Membership packages", description: "Show active membership plans and their prices." },
  { key: "happy_hours", title: "Happy Hours & offers", description: "Show discounts that are active right now." },
];

const SESSION_FIELDS = [
  { key: "table_name", label: "Table name" },
  { key: "game_type", label: "Game type" },
  { key: "duration", label: "Session duration" },
  { key: "customer_name", label: "Customer name" },
  { key: "session_amount", label: "Session amount" },
];

const initialDisplay = Object.fromEntries(DISPLAY_OPTIONS.map((item) => [item.key, ["available_tables", "running_sessions"].includes(item.key)]));
const initialSessionFields = { table_name: true, game_type: true, duration: true, customer_name: false, session_amount: false };

function Skeleton({ className = "" }) {
  return <div aria-hidden="true" className={`animate-pulse rounded-lg bg-theme-raised ${className}`} />;
}

function TvListSkeleton() {
  return <div className="divide-y divide-[var(--border-default)]" role="status" aria-label="Loading TVs">
    {Array.from({ length: 2 }).map((_, index) => <div key={index} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 flex-1 space-y-2"><div className="flex gap-2"><Skeleton className="h-4 w-32" /><Skeleton className="h-5 w-14" /><Skeleton className="h-5 w-16" /></div><Skeleton className="h-3 w-48 max-w-full" /></div>
      <div className="flex gap-2"><Skeleton className="h-8 w-24" /><Skeleton className="h-8 w-28" /></div>
    </div>)}
  </div>;
}

function StatSkeleton() {
  return <div className="rounded-2xl border border-[var(--border-default)] bg-[var(--surface-card)] p-4 space-y-4"><div className="flex items-center justify-between"><Skeleton className="h-4 w-24" /><Skeleton className="h-9 w-9 rounded-xl" /></div><Skeleton className="h-8 w-16" /><Skeleton className="h-3 w-32" /></div>;
}

function StatCard({ icon: Icon, label, value, detail }) {
  return (
    <div className="rounded-2xl border border-[var(--border-default)] bg-[var(--surface-card)] p-4">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm text-theme-muted">{label}</span>
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--surface-raised)] text-theme-secondary"><Icon size={18} /></span>
      </div>
      <div className="mt-3 text-2xl font-bold text-theme-primary">{value}</div>
      <div className="mt-1 text-xs text-theme-subtle">{detail}</div>
    </div>
  );
}

function Toggle({ checked, onChange, label, description }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-[var(--border-default)] bg-[var(--surface-card)] px-4 py-3 transition-colors hover:border-green-700/40">
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-theme-primary">{label}</span>
        {description && <span className="mt-0.5 block text-xs text-theme-muted">{description}</span>}
      </span>
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} className="peer sr-only" />
      <span className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${checked ? "bg-green-600" : "bg-[var(--border-strong)]"}`}>
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${checked ? "translate-x-5" : "translate-x-0.5"}`} />
      </span>
    </label>
  );
}

export default function LiveTVOverview() {
  const { can } = useAuth();
  const canCreate = can("live_tv_create");
  const [tables, setTables] = useState([]);
  const [gameOptions, setGameOptions] = useState([]);
  const [tvs, setTvs] = useState([]);
  const [loadingOptions, setLoadingOptions] = useState(true);
  const [loadingTvs, setLoadingTvs] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [tvName, setTvName] = useState("");
  const [games, setGames] = useState([]);
  const [selectedTables, setSelectedTables] = useState([]);
  const [display, setDisplay] = useState(initialDisplay);
  const [sessionFields, setSessionFields] = useState(initialSessionFields);
  const [saving, setSaving] = useState(false);

  const loadTvs = async () => {
    if (tvs.length === 0) setLoadingTvs(true);
    try {
      const { data } = await api.get("/live-tv");
      setTvs(Array.isArray(data) ? data : []);
    } catch {
      toast.error("Couldn't load saved TVs.");
    } finally {
      setLoadingTvs(false);
    }
  };

  useEffect(() => {
    let active = true;
    api.get("/live-tv/options")
      .then(({ data }) => {
        if (!active) return;
        const availableGames = Array.isArray(data?.games) ? data.games : [];
        setGameOptions(availableGames);
        setTables(Array.isArray(data?.tables) ? data.tables : []);
        setGames((current) => current.length ? current.filter((key) => availableGames.some((game) => game.value === key)) : []);
      })
      .catch(() => {
        if (active) toast.error("Couldn't load games and tables from this club's configuration.");
      })
      .finally(() => { if (active) setLoadingOptions(false); });
    loadTvs();
    return () => { active = false; };
  }, []);

  const eligibleTables = tables.filter((table) =>
    (table.supported_games || []).some((game) => games.includes(String(game).toLowerCase()))
  );

  const toggleGame = (value) => {
    const nextGames = games.includes(value) ? games.filter((item) => item !== value) : [...games, value];
    setGames(nextGames);
    const stillEligibleIds = new Set(tables.filter((table) =>
      (table.supported_games || []).some((game) => nextGames.includes(String(game).toLowerCase()))
    ).map((table) => table.id));
    setSelectedTables((current) => current.filter((id) => stillEligibleIds.has(id)));
  };
  const toggleTable = (id) => {
    setSelectedTables((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  };

  const submit = async (event) => {
    event.preventDefault();
    if (!tvName.trim()) return toast.error("Enter a TV name");
    if (!games.length) return toast.error("Select at least one game");
    if (!selectedTables.length) return toast.error("Select at least one table");

    setSaving(true);
    try {
      const { data } = await api.post("/live-tv", {
        name: tvName.trim(),
        games,
        table_ids: selectedTables,
        display,
        session_fields: sessionFields,
      });
      const publicUrl = data.public_url;
      setShowCreate(false);
      setTvName("");
      setGames([]);
      setSelectedTables([]);
      setDisplay(initialDisplay);
      setSessionFields(initialSessionFields);
      await loadTvs();
      try {
        await navigator.clipboard.writeText(publicUrl);
        toast.success(`${data.tv_number} created. Public link copied.`);
      } catch {
        toast.success(`${data.tv_number} created successfully.`);
      }
    } catch (error) {
      toast.error(error?.response?.data?.detail || "Couldn't create TV. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-sm text-theme-muted"><Tv size={16} /> Club displays <ChevronRight size={14} /> Live TV</div>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-theme-primary sm:text-3xl">Live TV</h1>
          <p className="mt-1 text-sm text-theme-muted">Create display screens to show live club activity to your customers.</p>
        </div>
        {canCreate && <button type="button" onClick={() => setShowCreate(true)} className="inline-flex items-center justify-center gap-2 rounded-xl bg-green-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-green-500 focus:outline-none focus:ring-2 focus:ring-green-500 focus:ring-offset-2 focus:ring-offset-[var(--app-bg)]">
          <Plus size={17} /> Create TV
        </button>}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {loadingTvs ? <><StatSkeleton /><StatSkeleton /><StatCard icon={MonitorPlay} label="Connected screens" value="—" detail="Browser connection monitoring is not enabled yet" /></> : <>
          <StatCard icon={Tv} label="Total TVs" value={tvs.length} detail="Display screens created" />
          <StatCard icon={Radio} label="Active TVs" value={tvs.filter((tv) => tv.status === "active").length} detail="Public links currently active" />
          <StatCard icon={MonitorPlay} label="Connected screens" value="—" detail="Browser connection monitoring is not enabled yet" />
        </>}
      </div>

      <section className="overflow-hidden rounded-2xl border border-[var(--border-default)] bg-[var(--surface-card)]">
        <div className="flex items-center justify-between border-b border-[var(--border-default)] px-5 py-4">
          <div>
            <h2 className="font-semibold text-theme-primary">Your TVs</h2>
            <p className="mt-0.5 text-xs text-theme-muted">Manage the screens created for this club.</p>
          </div>
          <span className="rounded-lg bg-[var(--surface-raised)] px-2.5 py-1 text-xs text-theme-muted">{loadingTvs ? "Loading…" : `${tvs.length} ${tvs.length === 1 ? "TV" : "TVs"}`}</span>
        </div>
        {loadingTvs ? (
          <TvListSkeleton />
        ) : tvs.length ? (
          <div className="divide-y divide-[var(--border-default)]">
            {tvs.map((tv) => (
              <div key={tv.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-theme-primary">{tv.name}</span>
                    <span className="rounded-md bg-[var(--surface-raised)] px-2 py-0.5 text-xs text-theme-muted">{tv.tv_number}</span>
                    <span className="rounded-md bg-green-600/10 px-2 py-0.5 text-xs font-medium text-green-500">{tv.status}</span>
                  </div>
                  <p className="mt-1 text-xs text-theme-muted">{(tv.games || []).map((g) => g.replaceAll("_", " ")).join(" · ")} · {(tv.table_ids || []).length} tables</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={async () => {
                    const url = tv.public_url;
                    try { await navigator.clipboard.writeText(url); toast.success("Public link copied."); }
                    catch { toast.error("Couldn't copy link. Open Manage TVs to copy it manually."); }
                  }} className="inline-flex items-center gap-2 rounded-lg border border-[var(--border-default)] px-3 py-2 text-xs font-semibold text-theme-secondary hover:bg-[var(--surface-raised)]"><Copy size={14} /> Copy link</button>
                  <button type="button" onClick={() => window.open(tv.public_url, "_blank", "noopener,noreferrer")} className="inline-flex items-center gap-2 rounded-lg bg-green-600 px-3 py-2 text-xs font-semibold text-white hover:bg-green-500"><ExternalLink size={14} /> Open display</button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="flex flex-col items-center px-5 py-14 text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-[var(--border-default)] bg-[var(--surface-raised)] text-theme-secondary"><MonitorPlay size={29} /></div>
            <h3 className="mt-4 text-base font-semibold text-theme-primary">Create your first TV</h3>
            <p className="mt-1 max-w-md text-sm leading-6 text-theme-muted">Choose which games, tables and club information should appear on a customer-facing display.</p>
            {canCreate && <button type="button" onClick={() => setShowCreate(true)} className="mt-5 inline-flex items-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-raised)] px-4 py-2.5 text-sm font-semibold text-theme-primary transition hover:border-green-700/50"><Plus size={16} /> Create TV</button>}
          </div>
        )}
      </section>

      {showCreate && canCreate && (
        <div className="fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto bg-black/60 p-3 backdrop-blur-sm sm:p-6" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowCreate(false); }}>
          <form onSubmit={submit} className="my-auto w-full max-w-3xl overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-card)] shadow-2xl">
            <div className="flex items-start justify-between border-b border-[var(--border-default)] px-5 py-4 sm:px-6">
              <div>
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-green-500"><Sparkles size={14} /> New display</div>
                <h2 className="mt-1 text-xl font-bold text-theme-primary">Create TV</h2>
                <p className="mt-1 text-sm text-theme-muted">Set up what customers will see on this screen.</p>
              </div>
              <button type="button" aria-label="Close" onClick={() => setShowCreate(false)} className="rounded-lg p-2 text-theme-muted transition hover:bg-[var(--surface-hover)] hover:text-theme-primary"><X size={19} /></button>
            </div>

            <div className="max-h-[70vh] space-y-6 overflow-y-auto px-5 py-5 sm:px-6">
              <section className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="tv-number" className="mb-1.5 block text-sm font-medium text-theme-secondary">TV number</label>
                  <input id="tv-number" value="Assigned automatically" readOnly className="w-full rounded-xl border border-[var(--border-default)] bg-[var(--surface-raised)] px-3.5 py-2.5 text-sm text-theme-muted outline-none" />
                  <p className="mt-1 text-xs text-theme-subtle">The backend assigns the next available TV number when saved.</p>
                </div>
                <div>
                  <label htmlFor="tv-name" className="mb-1.5 block text-sm font-medium text-theme-secondary">TV name <span className="text-red-400">*</span></label>
                  <input id="tv-name" autoFocus value={tvName} onChange={(event) => setTvName(event.target.value)} placeholder="e.g. Main Hall TV" maxLength={60} className="w-full rounded-xl border border-[var(--border-default)] bg-[var(--surface-raised)] px-3.5 py-2.5 text-sm text-theme-primary outline-none transition placeholder:text-theme-subtle focus:border-green-600 focus:ring-2 focus:ring-green-600/15" />
                </div>
              </section>

              <section>
                <div className="mb-3"><h3 className="text-sm font-semibold text-theme-primary">Games to display</h3><p className="mt-1 text-xs text-theme-muted">Choose which game types this TV should include.</p></div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                  {gameOptions.map((game) => {
                    const active = games.includes(game.value);
                    return <button key={game.value} type="button" onClick={() => toggleGame(game.value)} className={`flex items-center justify-between rounded-xl border px-3 py-3 text-sm font-medium transition ${active ? "border-green-600/50 bg-green-600/10 text-green-500" : "border-[var(--border-default)] bg-[var(--surface-raised)] text-theme-secondary hover:border-[var(--border-strong)]"}`}><span>{game.label}</span>{active && <Check size={16} />}</button>;
                  })}
                  {gameOptions.length === 0 && <p className="col-span-full rounded-xl border border-dashed border-[var(--border-strong)] px-4 py-5 text-center text-sm text-theme-muted">No active games found. Add games in Game Management first.</p>}
                </div>
              </section>

              <section>
                <div className="mb-3 flex items-end justify-between gap-3"><div><h3 className="text-sm font-semibold text-theme-primary">Tables to display</h3><p className="mt-1 text-xs text-theme-muted">Select the club tables this screen should show.</p></div><span className="text-xs text-theme-subtle">{selectedTables.length} selected</span></div>
                {loadingOptions ? <div className="grid gap-2 sm:grid-cols-2" role="status" aria-label="Loading club tables">{Array.from({ length: 4 }).map((_, index) => <div key={index} className="rounded-xl border border-[var(--border-default)] p-3.5 space-y-2"><Skeleton className="h-4 w-28" /><Skeleton className="h-3 w-40" /></div>)}</div> : eligibleTables.length ? (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {eligibleTables.map((table) => {
                      const id = table.id;
                      const active = selectedTables.includes(id);
                      return <button key={id} type="button" onClick={() => toggleTable(id)} className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-3 text-left transition ${active ? "border-green-600/50 bg-green-600/10" : "border-[var(--border-default)] bg-[var(--surface-raised)] hover:border-[var(--border-strong)]"}`}>
                        <span className="min-w-0"><span className="block truncate text-sm font-semibold text-theme-primary">{table.table_name || `Table ${table.table_number}`}</span><span className="mt-0.5 block text-xs text-theme-muted">{table.table_number ? `#${table.table_number} · ` : ""}{(table.supported_games || []).map((key) => gameOptions.find((game) => game.value === key)?.label || key.replaceAll("_", " ")).join(" · ")}</span></span>
                        <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${active ? "border-green-600 bg-green-600 text-white" : "border-[var(--border-strong)]"}`}>{active && <Check size={13} />}</span>
                      </button>;
                    })}
                  </div>
                ) : <div className="rounded-xl border border-dashed border-[var(--border-strong)] px-4 py-6 text-center"><LayoutGrid className="mx-auto text-theme-subtle" size={22} /><p className="mt-2 text-sm font-medium text-theme-secondary">No matching tables found</p><p className="mt-1 text-xs text-theme-muted">Add tables in Table Management, then return here.</p></div>}
              </section>

              <section>
                <div className="mb-3"><h3 className="text-sm font-semibold text-theme-primary">What should appear?</h3><p className="mt-1 text-xs text-theme-muted">Turn display sections on or off for this TV.</p></div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {DISPLAY_OPTIONS.map((item) => <Toggle key={item.key} label={item.title} description={item.description} checked={Boolean(display[item.key])} onChange={(value) => setDisplay((current) => ({ ...current, [item.key]: value }))} />)}
                </div>
              </section>

              {display.running_sessions && <section>
                <div className="mb-3"><h3 className="text-sm font-semibold text-theme-primary">Running session details</h3><p className="mt-1 text-xs text-theme-muted">Customer names and amounts are hidden by default for privacy.</p></div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {SESSION_FIELDS.map((field) => <label key={field.key} className="flex items-center gap-3 rounded-xl border border-[var(--border-default)] bg-[var(--surface-card)] px-3.5 py-3 text-sm text-theme-secondary"><input type="checkbox" checked={Boolean(sessionFields[field.key])} onChange={(event) => setSessionFields((current) => ({ ...current, [field.key]: event.target.checked }))} className="h-4 w-4 accent-green-600" />{field.label}</label>)}
                </div>
              </section>}
            </div>

            <div className="flex flex-col-reverse gap-2 border-t border-[var(--border-default)] bg-[var(--surface-raised)]/50 px-5 py-4 sm:flex-row sm:justify-end sm:px-6">
              <button type="button" onClick={() => setShowCreate(false)} className="rounded-xl border border-[var(--border-default)] px-4 py-2.5 text-sm font-semibold text-theme-secondary transition hover:bg-[var(--surface-hover)]">Cancel</button>
              <button type="submit" disabled={saving} className="inline-flex items-center justify-center gap-2 rounded-xl bg-green-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-green-500 disabled:cursor-not-allowed disabled:opacity-60"><Plus size={16} />{saving ? "Saving…" : "Save TV configuration"}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
