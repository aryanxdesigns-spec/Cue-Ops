import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity, AlertCircle, ArrowDownRight, ArrowUpRight, Building2, Check,
  ChevronDown, ChevronLeft, ChevronRight, Clock3, Command, CreditCard, LayoutDashboard, LogOut,
  Menu, Plus, RefreshCw, Search, Settings, ShieldCheck, SlidersHorizontal,
  Users, X, CalendarDays, Ban, RotateCcw, Eye, EyeOff, LoaderCircle, Pencil, Trash2, Wrench, Power
} from 'lucide-react';

const TOKEN_KEY = 'cueops_platform_token';
const API_BASE = (window.CUEOPS_API_BASE || process.env.REACT_APP_BACKEND_URL || '').replace(/\/+$/, '');

// Generate a 12-character temporary owner password that satisfies backend policy.
function generateOwnerPassword() {
  const groups = [
    'ABCDEFGHJKLMNPQRSTUVWXYZ',
    'abcdefghijkmnopqrstuvwxyz',
    '23456789',
    '!@#$%&*?_-',
  ];
  const all = groups.join('');
  const randomIndex = (max) => {
    const values = new Uint32Array(1);
    window.crypto.getRandomValues(values);
    return values[0] % max;
  };
  const chars = groups.map(group => group[randomIndex(group.length)]);
  while (chars.length < 12) chars.push(all[randomIndex(all.length)]);
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = randomIndex(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

function getApiErrorMessage(detail, status) {
  if (typeof detail === 'string' && detail.trim()) return detail;
  if (Array.isArray(detail)) {
    const messages = detail
      .map(item => {
        if (typeof item === 'string') return item;
        if (item && typeof item.msg === 'string') {
          const field = Array.isArray(item.loc) ? item.loc[item.loc.length - 1] : '';
          return field ? `${field}: ${item.msg}` : item.msg;
        }
        return '';
      })
      .filter(Boolean);
    if (messages.length) return messages.join(' ');
  }
  if (detail && typeof detail === 'object') {
    if (typeof detail.msg === 'string') return detail.msg;
    if (typeof detail.message === 'string') return detail.message;
  }
  return `Request failed (${status}). Please try again.`;
}

const navItems = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'clubs', label: 'Clubs', icon: Building2 },
  { id: 'trials', label: 'Trial management', icon: Clock3 },
  { id: 'create', label: 'Create club', icon: Plus },
  { id: 'maintenance', label: 'Maintenance', icon: Wrench },
];

function App() {
  const [token, setToken] = useState(() => sessionStorage.getItem(TOKEN_KEY) || '');
  const [page, setPage] = useState('overview');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [clubs, setClubs] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [loginForm, setLoginForm] = useState({ email: '', password: '' });
  const [loginError, setLoginError] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [createForm, setCreateForm] = useState({
    club_name: '', owner_name: '', owner_email: '', owner_password: generateOwnerPassword(),
    access_type: 'trial', trial_days: 14, timezone: 'Asia/Kolkata',
    bookings_enabled: true, credit_management_enabled: true, memberships_enabled: true,
  });
  const [createBusy, setCreateBusy] = useState(false);
  const [selectedClub, setSelectedClub] = useState(null);
  const [actionBusy, setActionBusy] = useState('');
  const [editingClub, setEditingClub] = useState(null);
  const [editForm, setEditForm] = useState({ club_name: '', owner_name: '', owner_email: '', owner_password: '' });
  const [editBusy, setEditBusy] = useState(false);
  const [globalMaintenance, setGlobalMaintenance] = useState({ enabled: false, message: 'CueOps is temporarily under maintenance.', ends_at: '' });
  const [maintenanceBusy, setMaintenanceBusy] = useState(false);
  const [maintenanceAudit, setMaintenanceAudit] = useState([]);

  const request = useCallback(async (path, options = {}, authToken = token) => {
    if (!API_BASE || API_BASE.includes('YOUR-BACKEND-DOMAIN')) throw new Error('Set the backend URL in super-admin/public/config.js before signing in.');
    const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const response = await fetch(`${API_BASE}${path}`, { ...options, headers });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(getApiErrorMessage(body.detail, response.status));
    return body;
  }, [token]);

  const logout = useCallback(() => {
    sessionStorage.removeItem(TOKEN_KEY);
    setToken(''); setClubs([]); setSelectedClub(null); setPage('overview');
  }, []);

  const loadClubs = useCallback(async (quiet = false) => {
    if (!token) return;
    if (!quiet) setLoading(true);
    setError('');
    try {
      const rows = await request('/api/super-admin/clubs');
      setClubs(Array.isArray(rows) ? rows : []);
    } catch (err) {
      setError(err.message);
      if (/401|403/.test(err.message)) logout();
    } finally { setLoading(false); }
  }, [token, request, logout]);

  const loadGlobalMaintenance = useCallback(async () => {
    if (!token) return;
    try {
      const [state, audit] = await Promise.all([request('/api/super-admin/maintenance'), request('/api/super-admin/maintenance/audit')]);
      setMaintenanceAudit(Array.isArray(audit) ? audit : []);
      setGlobalMaintenance({
        enabled: Boolean(state.enabled),
        message: state.message || 'CueOps is temporarily under maintenance.',
        ends_at: toLocalDateTimeInput(state.ends_at),
      });
    } catch (err) { setError(err.message); }
  }, [token, request]);

  useEffect(() => { if (token) { loadClubs(); loadGlobalMaintenance(); } }, [token, loadClubs, loadGlobalMaintenance]);
  useEffect(() => {
    if (!token) return undefined;
    const timer = window.setInterval(() => { loadClubs(); }, 30000);
    return () => window.clearInterval(timer);
  }, [token, loadClubs]);

  const saveGlobalMaintenance = async (enabled) => {
    setMaintenanceBusy(true); setError(''); setNotice('');
    try {
      const endsAt = globalMaintenance.ends_at ? new Date(globalMaintenance.ends_at).toISOString() : null;
      const result = await request('/api/super-admin/maintenance/global', {
        method: 'PATCH', body: JSON.stringify({ enabled, message: globalMaintenance.message, ends_at: endsAt }),
      });
      setGlobalMaintenance(current => ({ ...current, enabled: result.enabled }));
      setNotice(enabled ? 'Global maintenance enabled. Club access is now blocked.' : 'Global maintenance stopped. Club access is restored.');
    } catch (err) { setError(err.message); }
    finally { setMaintenanceBusy(false); }
  };

  const setClubMaintenance = async (club, payload) => {
    setActionBusy(`${club.club_id}:maintenance`); setError(''); setNotice('');
    try {
      const result = await request(`/api/super-admin/clubs/${encodeURIComponent(club.club_id)}/maintenance`, {
        method: 'PATCH', body: JSON.stringify(payload),
      });
      setSelectedClub(current => current?.club_id === club.club_id ? { ...current, maintenance_enabled: result.enabled, maintenance_message: result.message, maintenance_ends_at: result.ends_at } : current);
      setNotice(`${club.club_name}: maintenance ${result.enabled ? 'enabled' : 'stopped'}.`);
      await loadClubs(true);
    } catch (err) { setError(err.message); throw err; }
    finally { setActionBusy(''); }
  };

  const login = async (event) => {
    event.preventDefault(); setLoginBusy(true); setLoginError('');
    try {
      const result = await request('/api/auth/super-admin/login', { method: 'POST', body: JSON.stringify(loginForm) }, '');
      if (!result.access_token) throw new Error('Login response did not include an access token.');
      sessionStorage.setItem(TOKEN_KEY, result.access_token); setToken(result.access_token); setPage('overview');
    } catch (err) { setLoginError(err.message); }
    finally { setLoginBusy(false); }
  };

  const createClub = async (event) => {
    event.preventDefault();
    setCreateBusy(true); setNotice(''); setError('');
    try {
      const result = await request('/api/super-admin/clubs', { method: 'POST', body: JSON.stringify({ ...createForm, trial_days: Number(createForm.trial_days) }) });
      setNotice(`Created ${result.club_name || createForm.club_name} with ${result.access_type === 'lifetime' ? 'lifetime access' : `${createForm.trial_days}-day trial`}. Club code: ${result.club_code || 'available in club details'}.`);
      setCreateForm({
        club_name: '', owner_name: '', owner_email: '', owner_password: generateOwnerPassword(),
        access_type: 'trial', trial_days: 14, timezone: 'Asia/Kolkata',
        bookings_enabled: true, credit_management_enabled: true, memberships_enabled: true,
      });
      await loadClubs(true); setPage('clubs');
    } catch (err) { setError(err.message); }
    finally { setCreateBusy(false); }
  };

  const openClubDetails = (club) => {
    setSelectedClub(club);
    setPage('club-details');
    setMobileOpen(false);
    setError('');
  };

  const openEditClub = (club) => {
    setEditingClub(club);
    setEditForm({ club_name: club.club_name || '', owner_name: club.owner_name || '', owner_email: club.owner_email || '', owner_password: '' });
    setError('');
    setNotice('');
  };

  const saveClubEdits = async (event) => {
    event.preventDefault();
    if (!editingClub) return;
    setEditBusy(true); setError(''); setNotice('');
    try {
      const payload = {
        club_name: editForm.club_name.trim(),
        owner_name: editForm.owner_name.trim(),
        owner_email: editForm.owner_email.trim(),
        ...(editForm.owner_password ? { owner_password: editForm.owner_password } : {}),
      };
      await request(`/api/super-admin/clubs/${encodeURIComponent(editingClub.club_id)}`, { method: 'PATCH', body: JSON.stringify(payload) });
      setNotice(`Updated ${payload.club_name}. Owner login details have been updated.`);
      setEditingClub(null);
      await loadClubs(true);
    } catch (err) { setError(err.message); }
    finally { setEditBusy(false); }
  };

  const saveClubModules = async (club, moduleAccess) => {
    if (!club?.club_id) return;
    const payload = {
      bookings_enabled: Boolean(moduleAccess.bookings),
      memberships_enabled: Boolean(moduleAccess.memberships),
      credit_management_enabled: Boolean(moduleAccess.credit_management),
    };
    setActionBusy(`${club.club_id}:modules`);
    setError('');
    setNotice('');
    try {
      const result = await request(
        `/api/super-admin/clubs/${encodeURIComponent(club.club_id)}/modules`,
        { method: 'PATCH', body: JSON.stringify(payload) }
      );
      const updatedClub = {
        ...club,
        ...payload,
        module_access: result.modules || moduleAccess,
      };
      setSelectedClub(updatedClub);
      setNotice(`Module access updated for ${club.club_name}.`);
      await loadClubs(true);
    } catch (err) {
      setError(err.message);
      throw err;
    } finally {
      setActionBusy('');
    }
  };

  const deleteClub = async (club) => {
    if (!club?.club_id) return;
    const confirmed = window.prompt(
      `PERMANENTLY DELETE ${club.club_name}?\n\nThis should remove the club, its tenant database and all associated data. This cannot be undone.\n\nType the exact club name to confirm:`
    );
    if (confirmed !== club.club_name) {
      if (confirmed !== null) setError('Club name did not match. Nothing was deleted.');
      return;
    }

    setActionBusy(`${club.club_id}:delete`);
    setError('');
    setNotice('');
    try {
      await request(`/api/super-admin/clubs/${encodeURIComponent(club.club_id)}`, { method: 'DELETE' });
      setClubs(current => current.filter(item => item.club_id !== club.club_id));
      setSelectedClub(null);
      setPage('clubs');
      setNotice(`${club.club_name} and its associated data were deleted.`);
    } catch (err) {
      setError(err.message || 'Unable to delete this club.');
    } finally {
      setActionBusy('');
    }
  };

  const runClubAction = async (club, action) => {
    const key = `${club.club_id}:${action}`; setActionBusy(key); setError(''); setNotice('');
    try {
      if (action === 'developer-mode') {
        const enabled = !Boolean(club.developer_mode_enabled);
        await request(`/api/super-admin/clubs/${encodeURIComponent(club.club_id)}/developer-mode`, {
          method: 'PATCH',
          body: JSON.stringify({ enabled }),
        });
        setNotice(`Developer Mode ${enabled ? 'enabled' : 'disabled'} for ${club.club_name}.`);
      } else if (action === 'lifetime') {
        if (!window.confirm(`Convert ${club.club_name} to lifetime access? This removes its trial expiry permanently.`)) return;
        await request(`/api/super-admin/clubs/${encodeURIComponent(club.club_id)}/convert-to-lifetime`, { method: 'POST' });
        setNotice(`${club.club_name} now has lifetime access.`);
      } else if (action === 'extend') {
        const days = Number(window.prompt('How many days should be added to this trial?', '7'));
        if (!Number.isInteger(days) || days < 1 || days > 365) return;
        await request(`/api/super-admin/clubs/${encodeURIComponent(club.club_id)}/extend-trial`, { method: 'POST', body: JSON.stringify({ additional_days: days }) });
        setNotice(`Trial extended by ${days} days for ${club.club_name}.`);
      } else if (action === 'reduce') {
        const days = Number(window.prompt('How many days should be removed from this trial?', '1'));
        if (!Number.isInteger(days) || days < 1 || days > 365) return;
        if (!window.confirm(`Remove ${days} day(s) from ${club.club_name}'s trial? This cannot be undone automatically.`)) return;
        await request(`/api/super-admin/clubs/${encodeURIComponent(club.club_id)}/reduce-trial`, { method: 'POST', body: JSON.stringify({ days }) });
        setNotice(`Trial reduced by ${days} day(s) for ${club.club_name}.`);
      } else {
        const status = action === 'suspend' ? 'suspended' : 'active';
        const verb = status === 'suspended' ? 'suspend' : 'restore access for';
        if (!window.confirm(`Are you sure you want to ${verb} ${club.club_name}?`)) return;
        await request(`/api/super-admin/clubs/${encodeURIComponent(club.club_id)}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
        setNotice(`${club.club_name}: access ${status === 'active' ? 'restored' : 'suspended'}.`);
      }
      await loadClubs(true);
      if (selectedClub?.club_id === club.club_id) setSelectedClub({
        ...club,
        status: action === 'suspend' ? 'suspended' : action === 'activate' ? 'active' : club.status,
        subscription_status: action === 'lifetime' ? 'lifetime' : club.subscription_status,
        access_type: action === 'lifetime' ? 'lifetime' : club.access_type,
        trial_ends_at: action === 'lifetime' ? null : club.trial_ends_at,
        plan: action === 'lifetime' ? 'lifetime' : club.plan,
        developer_mode_enabled: action === 'developer-mode' ? !Boolean(club.developer_mode_enabled) : club.developer_mode_enabled,
      });
    } catch (err) { setError(err.message); }
    finally { setActionBusy(''); }
  };

  const stats = useMemo(() => {
    const active = clubs.filter(c => c.status === 'active').length;
    const running = clubs.filter(c => c.subscription_status_label === 'Active / Trial' && c.status !== 'suspended').length;
    const attention = clubs.filter(c => c.status === 'suspended' || c.subscription_status_label === 'Expired').length;
    return [{ label: 'Total clubs', value: clubs.length, icon: Building2, tone: 'green', delta: 'All registered tenants' }, { label: 'Active access', value: active, icon: ShieldCheck, tone: 'blue', delta: 'Currently enabled' }, { label: 'Trials running', value: running, icon: Clock3, tone: 'violet', delta: 'Within trial period' }, { label: 'Expired / suspended', value: attention, icon: AlertCircle, tone: 'amber', delta: 'Require attention' }];
  }, [clubs]);

  const filteredClubs = useMemo(() => clubs.filter(c => {
    const q = search.trim().toLowerCase();
    const matches = !q || [c.club_name, c.club_code, c.owner_name, c.owner_email, c.club_id].some(v => String(v || '').toLowerCase().includes(q));
    const remaining = Number(c.trial_days_remaining ?? -1);
    const state = c.status === 'suspended' ? 'suspended' : c.subscription_status_label === 'Lifetime' ? 'active' : c.subscription_status_label === 'Expired' ? 'expired' : c.subscription_status_label === 'Active / Trial' ? 'trial' : c.status;
    return matches && (filter === 'all' || state === filter);
  }), [clubs, search, filter]);

  if (!token) return <Login form={loginForm} setForm={setLoginForm} onSubmit={login} busy={loginBusy} error={loginError} />;

  return <div className="app-shell">
    <aside className={`sidebar ${mobileOpen ? 'sidebar-open' : ''}`}>
      <div className="brand"><div className="brand-mark"><img src="/cueops-logo.webp" alt="CueOps logo" /></div><div><strong>CUEOPS</strong><span>PLATFORM CONTROL</span></div><button className="mobile-close icon-btn" onClick={() => setMobileOpen(false)} aria-label="Close menu"><X size={18}/></button></div>
      <div className="workspace-label">WORKSPACE</div>
      <nav className="nav-list">{navItems.map(item => <button key={item.id} className={`nav-item ${page === item.id ? 'active' : ''}`} onClick={() => { setPage(item.id); setMobileOpen(false); }}><item.icon size={18}/><span>{item.label}</span></button>)}</nav>
      <div className="sidebar-bottom"><div className="admin-profile"><div className="avatar">SA</div><div className="profile-copy"><strong>Super Admin</strong><span>Platform administrator</span></div><button className="icon-btn" title="Sign out" onClick={logout}><LogOut size={17}/></button></div><div className="version">CUEOPS PLATFORM · V1.0</div></div>
    </aside>
    {mobileOpen && <button className="mobile-scrim" aria-label="Close navigation" onClick={() => setMobileOpen(false)} />}
    <main className="main-area">
      <header className="topbar"><button className="mobile-menu icon-btn" onClick={() => setMobileOpen(true)} aria-label="Open navigation"><Menu size={20}/></button><div className="breadcrumb">Platform <span>/</span> <strong>{page === 'club-details' ? 'Club details' : (navItems.find(n => n.id === page)?.label || 'Overview')}</strong></div><div className="top-actions"><span className="secure-label"><span/> Secure session</span><button className="btn btn-quiet" onClick={() => { loadClubs(); loadGlobalMaintenance(); }} disabled={loading}><RefreshCw size={15} className={loading ? 'spin' : ''}/> Refresh</button><button className="btn btn-danger-ghost" onClick={logout}><LogOut size={15}/> Sign out</button></div></header>
      <div className="page-content">
         {page !== 'club-details' && <div className="page-heading"><div><div className="eyebrow">CUEOPS / PLATFORM CONTROL</div><h1>{pageTitle(page)}</h1><p>{pageDescription(page)}</p></div>{page !== 'create' && <button className="btn btn-primary" onClick={() => { setPage('create'); setError(''); setNotice(''); }}><Plus size={16}/> Create club</button>}</div>}
        {error && <div className="alert alert-error"><AlertCircle size={17}/><span>{error}</span><button onClick={() => setError('')}><X size={15}/></button></div>}
        {notice && <div className="alert alert-success"><Check size={17}/><span>{notice}</span><button onClick={() => setNotice('')}><X size={15}/></button></div>}
         {page === 'overview' && <Overview stats={stats} clubs={clubs} loading={loading} onNavigate={setPage} onSelect={openClubDetails}/>}
        {page === 'create' && <CreateClubPage form={createForm} setForm={setCreateForm} onSubmit={createClub} busy={createBusy}/>}
        {page === 'clubs' && <ClubList clubs={filteredClubs} allCount={clubs.length} search={search} setSearch={setSearch} filter={filter} setFilter={setFilter} loading={loading} onSelect={openClubDetails} onEdit={openEditClub} onAction={runClubAction} actionBusy={actionBusy}/>}
        {page === 'maintenance' && <GlobalMaintenancePage state={globalMaintenance} setState={setGlobalMaintenance} audit={maintenanceAudit} onSave={saveGlobalMaintenance} busy={maintenanceBusy}/> }
        {page === 'trials' && <TrialList clubs={filteredClubs.filter(c => c.subscription_status === 'trial')} search={search} setSearch={setSearch} onSelect={openClubDetails} onExtend={c => runClubAction(c, 'extend')} onReduce={c => runClubAction(c, 'reduce')} actionBusy={actionBusy}/>}
        {page === 'club-details' && selectedClub && <ClubDetailsPage club={selectedClub} onBack={() => { setSelectedClub(null); setPage('clubs'); }} onAction={runClubAction} onSaveModules={saveClubModules} onSetMaintenance={setClubMaintenance} onDelete={deleteClub} actionBusy={actionBusy}/>} 
      </div>
    </main>
    {editingClub && <EditClubModal club={editingClub} form={editForm} setForm={setEditForm} onSubmit={saveClubEdits} onClose={() => setEditingClub(null)} busy={editBusy}/>}

  </div>;
}


function toLocalDateTimeInput(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function DateTimePicker({ value, onChange }) {
  const selected = value ? new Date(value) : null;
  const validSelected = selected && !Number.isNaN(selected.getTime());
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(() => validSelected ? new Date(selected.getFullYear(), selected.getMonth(), 1) : new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [hour, setHour] = useState(() => { const h = validSelected ? selected.getHours() : new Date().getHours(); return String(h % 12 || 12); });
  const [minute, setMinute] = useState(() => String(validSelected ? selected.getMinutes() : new Date().getMinutes()).padStart(2, '0'));
  const [period, setPeriod] = useState(() => (validSelected ? selected.getHours() : new Date().getHours()) >= 12 ? 'PM' : 'AM');

  useEffect(() => {
    if (!open) return;
    const date = value ? new Date(value) : null;
    if (date && !Number.isNaN(date.getTime())) {
      setView(new Date(date.getFullYear(), date.getMonth(), 1));
      setHour(String(date.getHours() % 12 || 12));
      setMinute(String(date.getMinutes()).padStart(2, '0'));
      setPeriod(date.getHours() >= 12 ? 'PM' : 'AM');
    }
  }, [open]);

  const pad = n => String(n).padStart(2, '0');
  const dateKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const apply = (date, h = hour, m = minute, p = period) => {
    let hours = Number(h) % 12;
    if (p === 'PM') hours += 12;
    const next = new Date(date.getFullYear(), date.getMonth(), date.getDate(), hours, Number(m), 0, 0);
    onChange(`${dateKey(next)}T${pad(next.getHours())}:${pad(next.getMinutes())}`);
  };
  const firstDay = new Date(view.getFullYear(), view.getMonth(), 1).getDay();
  const cells = Array.from({ length: 42 }, (_, i) => new Date(view.getFullYear(), view.getMonth(), i - firstDay + 1));
  const todayKey = dateKey(new Date());
  const selectedKey = validSelected ? dateKey(selected) : '';
  const displayValue = validSelected
    ? `${selected.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })} · ${selected.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
    : 'Select date and time';

  return <div className="sa-datetime">
    <button type="button" className={`sa-datetime-trigger ${open ? 'is-open' : ''}`} onClick={() => setOpen(v => !v)} aria-expanded={open}>
      <span className="sa-datetime-trigger-icon"><CalendarDays size={17}/></span>
      <span className={validSelected ? 'has-value' : ''}>{displayValue}</span>
      <ChevronDown size={16} className="sa-datetime-chevron"/>
    </button>
    {open && <div className="sa-datetime-popover">
      <div className="sa-picker-calendar">
        <div className="sa-picker-month">
          <button type="button" aria-label="Previous month" onClick={() => setView(new Date(view.getFullYear(), view.getMonth() - 1, 1))}><ChevronLeft size={17}/></button>
          <strong>{view.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</strong>
          <button type="button" aria-label="Next month" onClick={() => setView(new Date(view.getFullYear(), view.getMonth() + 1, 1))}><ChevronRight size={17}/></button>
        </div>
        <div className="sa-picker-weekdays">{['Su','Mo','Tu','We','Th','Fr','Sa'].map(day => <span key={day}>{day}</span>)}</div>
        <div className="sa-picker-days">{cells.map((day, i) => {
          const key = dateKey(day);
          return <button type="button" key={`${key}-${i}`} className={`${day.getMonth() === view.getMonth() ? '' : 'outside-month'} ${key === selectedKey ? 'selected' : ''} ${key === todayKey ? 'today' : ''}`} onClick={() => apply(day)}>{day.getDate()}</button>;
        })}</div>
        <div className="sa-picker-calendar-footer">
          <button type="button" onClick={() => onChange('')}>Clear</button>
          <button type="button" onClick={() => { const now = new Date(); setView(new Date(now.getFullYear(), now.getMonth(), 1)); apply(now); }}>Today</button>
        </div>
      </div>
      <div className="sa-picker-time">
        <div className="sa-picker-time-title"><Clock3 size={15}/> Select time</div>
        <div className="sa-time-controls">
          <label><span>Hour</span><select value={hour} onChange={e => { setHour(e.target.value); if (validSelected) apply(selected, e.target.value); }}>{Array.from({length:12},(_,i)=>String(i+1)).map(v=><option key={v} value={v}>{v.padStart(2,'0')}</option>)}</select></label>
          <span className="sa-time-colon">:</span>
          <label><span>Minute</span><select value={minute} onChange={e => { setMinute(e.target.value); if (validSelected) apply(selected, hour, e.target.value); }}>{Array.from({length:60},(_,i)=>pad(i)).map(v=><option key={v} value={v}>{v}</option>)}</select></label>
          <label><span>Period</span><select value={period} onChange={e => { setPeriod(e.target.value); if (validSelected) apply(selected, hour, minute, e.target.value); }}><option>AM</option><option>PM</option></select></label>
        </div>
        <p>Uses your device's local timezone.</p>
        <button type="button" className="sa-picker-done" onClick={() => setOpen(false)}>Done</button>
      </div>
    </div>}
  </div>;
}

function GlobalMaintenancePage({ state, setState, audit, onSave, busy }) {
  return <section className="panel maintenance-panel">
    <div className="panel-heading"><div><div className="section-kicker">PLATFORM AVAILABILITY</div><h2>Global maintenance</h2><p>Temporarily restrict every club while keeping Super Admin access available.</p></div><span className={`maintenance-status ${state.enabled ? 'is-on' : ''}`}><i/>{state.enabled ? 'Active' : 'Inactive'}</span></div>
    <div className="maintenance-warning"><Wrench size={18}/><span>When enabled, club login, authenticated APIs and live session connections are blocked. Super Admin remains accessible. Existing sessions, timers and billing records are not paused or modified.</span></div>
    <div className="maintenance-form">
      <label>Maintenance message<textarea rows="3" maxLength="500" value={state.message} onChange={e => setState(current => ({ ...current, message: e.target.value }))} placeholder="Explain why CueOps is temporarily unavailable."/></label>
      <label>Automatically stop at<DateTimePicker value={state.ends_at} onChange={value => setState(current => ({ ...current, ends_at: value }))}/><small>Choose when maintenance should end. Leave blank to stop it manually.</small></label>
    </div>
    <div className="maintenance-actions">
      {state.enabled ? <button className="btn btn-danger" disabled={busy} onClick={() => onSave(false)}><Power size={16}/>{busy ? 'Saving…' : 'Stop maintenance now'}</button> : <button className="btn btn-primary" disabled={busy || !state.message.trim() || (state.ends_at && new Date(state.ends_at) <= new Date())} onClick={() => onSave(true)}><Wrench size={16}/>{busy ? 'Enabling…' : 'Enable global maintenance'}</button>}
    </div>
    <div className="maintenance-audit"><div className="section-kicker">RECENT ACTIVITY</div><h3>Maintenance audit log</h3>{audit?.length ? <div className="maintenance-audit-list">{audit.slice(0, 10).map((item, index) => <div className="maintenance-audit-item" key={`${item.created_at || ''}-${index}`}><strong>{item.scope === 'global' ? 'Global maintenance' : `Club maintenance · ${item.scope_id}`}</strong><span>{item.enabled ? 'Enabled' : 'Stopped'} · {item.message || 'No message'}</span><small>{item.created_at ? new Date(item.created_at).toLocaleString() : 'Date unavailable'}</small></div>)}</div> : <p className="maintenance-audit-empty">No maintenance actions recorded yet.</p>}</div>
  </section>;
}

function Login({ form, setForm, onSubmit, busy, error }) {
  const [showPassword, setShowPassword] = useState(false);

  return <>
    <style>{`
      .login-password-wrapper { position: relative; width: 100%; }
      .login-password-wrapper input { width: 100%; padding-right: 44px; }
      .login-password-toggle {
        position: absolute; right: 12px; top: 50%; transform: translateY(-50%);
        display: inline-flex; align-items: center; justify-content: center;
        padding: 5px; border: 0; border-radius: 6px; background: transparent;
        color: #718078; cursor: pointer;
      }
      .login-password-toggle:hover { color: #218653; background: #f1f7f3; }
      .login-password-toggle:focus-visible { outline: 2px solid #218653; outline-offset: 2px; }
    `}</style>
    <div className="login-screen"><div className="login-glow"/><div className="login-card"><div className="login-brand"><div className="brand-mark"><img src="/cueops-logo.webp" alt="CueOps logo" /></div><div><strong>CUEOPS</strong><span>PLATFORM CONTROL</span></div></div><div className="login-kicker">ADMINISTRATOR ACCESS</div><h1>Welcome back.</h1><p>Sign in to manage your CueOps platform.</p><form onSubmit={onSubmit} className="login-form"><label>Email address<input type="email" autoComplete="username" required value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} placeholder="admin@cueops.com"/></label><label>Password<div className="login-password-wrapper"><input type={showPassword ? 'text' : 'password'} autoComplete="current-password" required value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} placeholder="Enter your password"/><button type="button" className="login-password-toggle" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword}>{showPassword ? <EyeOff size={18}/> : <Eye size={18}/>}</button></div></label>{error && <div className="form-error"><AlertCircle size={15}/>{error}</div>}<button className="btn btn-primary login-submit" disabled={busy}>{busy ? <LoaderCircle className="spin" size={17}/> : <ShieldCheck size={17}/>} {busy ? 'Signing in…' : 'Sign in securely'}</button></form><div className="login-foot"><ShieldCheck size={14}/> Protected platform administrator area</div></div></div>
  </>;
}

function Overview({ stats, clubs, loading, onNavigate, onSelect }) {
  const recent = [...clubs].sort((a,b) => new Date(b.created_at || 0) - new Date(a.created_at || 0)).slice(0,5);
  return <>
    <div className="stats-grid">{stats.map(s => <div className="stat-card" key={s.label}><div className="stat-top"><span>{s.label}</span><div className={`stat-icon ${s.tone}`}><s.icon size={18}/></div></div><div className="stat-value">{loading && !clubs.length ? '—' : s.value}</div><div className="stat-foot">{s.delta}</div></div>)}</div>
    <section className="panel recent-panel" style={{marginTop: 18}}>
      <div className="panel-heading"><div><div className="section-kicker">PLATFORM DIRECTORY</div><h2>Registered clubs</h2><p>{clubs.length} registered {clubs.length === 1 ? 'club' : 'clubs'}</p></div><button className="text-link" onClick={() => onNavigate('clubs')}>View all <ArrowUpRight size={15}/></button></div>
      <div className="recent-list">{loading && !clubs.length ? <EmptyState text="Loading registered clubs…"/> : recent.length ? recent.map(c => <button className="recent-row" key={c.club_id} onClick={() => onSelect(c)}><div className="club-avatar">{initials(c.club_name)}</div><div className="recent-info"><strong>{c.club_name}</strong><span>{c.owner_name || c.owner_email || 'Owner not listed'}</span></div><StatusPill club={c}/><ArrowUpRight size={15} className="row-arrow"/></button>) : <EmptyState text="No clubs registered yet."/>}</div>
      <button className="btn btn-quiet full directory-btn" onClick={() => onNavigate('clubs')}>Open club directory <ArrowUpRight size={15}/></button>
    </section>
  </>;
}

function CreateClubPage({ form, setForm, onSubmit, busy }) {
  const [showOwnerPassword, setShowOwnerPassword] = useState(false);
  const modules = [
    { key: 'bookings_enabled', title: 'Bookings', description: 'Reservations and booking calendar.', icon: CalendarDays },
    { key: 'credit_management_enabled', title: 'Credit Management', description: 'Customer advance balances and outstanding credit.', icon: CreditCard },
    { key: 'memberships_enabled', title: 'Memberships', description: 'Membership packages, credits and usage controls.', icon: Users },
  ];
  const setField = (key, value) => setForm(current => ({ ...current, [key]: value }));
  return <>
    <style>{`
      .password-input-wrapper { position: relative; width: 100%; }
      .password-input-wrapper input { width: 100%; padding-right: 42px; }
      .password-visibility-btn { position:absolute; right:12px; top:50%; transform:translateY(-50%); display:flex; align-items:center; justify-content:center; border:0; background:transparent; color:#718078; cursor:pointer; padding:5px; }
      .password-visibility-btn:hover { color:#218653; }
      .create-club-layout { display:grid; grid-template-columns:minmax(0,1.25fr) minmax(280px,.75fr); gap:18px; align-items:start; }
      .create-club-panel { padding:22px; }
      .create-module-list { display:grid; gap:10px; }
      .create-module-row { display:flex; align-items:center; gap:12px; padding:14px; border:1px solid #e4ebe6; border-radius:12px; background:#fff; }
      .create-module-row input { width:18px; height:18px; accent-color:#218653; }
      .create-module-row span { display:grid; gap:3px; }
      .create-module-row small { color:#718078; }
      @media(max-width:850px) { .create-club-layout { grid-template-columns:1fr; } }
    `}</style>
    <form className="create-club-layout" onSubmit={onSubmit}>
      <section className="panel create-club-panel">
        <div className="panel-heading"><div><div className="section-kicker">CLUB ONBOARDING</div><h2>Create a new club</h2><p>Set up the owner account and choose the club's initial access.</p></div><div className="panel-icon"><Plus size={18}/></div></div>
        <div className="create-form">
          <div className="field full"><label>Club name</label><input required minLength="2" value={form.club_name} onChange={e => setField('club_name', e.target.value)} placeholder="e.g. The Cue Lounge"/></div>
          <div className="field"><label>Owner name</label><input required minLength="2" value={form.owner_name} onChange={e => setField('owner_name', e.target.value)} placeholder="Full name"/></div>
          <div className="field"><label>Owner email</label><input type="email" required value={form.owner_email} onChange={e => setField('owner_email', e.target.value)} placeholder="owner@example.com"/></div>
          <div className="field full"><label>Temporary password (auto-generated, 12 characters)</label><div className="password-input-wrapper"><input type={showOwnerPassword ? 'text' : 'password'} name="new-password" autoComplete="new-password" autoCapitalize="none" spellCheck={false} required minLength="8" value={form.owner_password} onChange={e => setField('owner_password', e.target.value)} placeholder="Generated temporary password"/><button type="button" className="password-visibility-btn" onClick={() => setShowOwnerPassword(v => !v)} aria-label={showOwnerPassword ? 'Hide password' : 'Show password'}>{showOwnerPassword ? <EyeOff size={17}/> : <Eye size={17}/>}</button></div></div>
          <div className="field full"><label>Initial access type</label><div className="access-type-picker"><button type="button" className={form.access_type === 'trial' ? 'selected' : ''} onClick={() => setField('access_type','trial')}><Clock3 size={16}/><span><strong>Free trial</strong><small>Temporary access with an expiry date</small></span></button><button type="button" className={form.access_type === 'lifetime' ? 'selected' : ''} onClick={() => setField('access_type','lifetime')}><ShieldCheck size={16}/><span><strong>Lifetime access</strong><small>Permanent access with no renewal</small></span></button></div></div>
          {form.access_type === 'trial' && <div className="field"><label>Trial duration</label><div className="input-suffix"><input type="number" min="1" max="90" required value={form.trial_days} onChange={e => setField('trial_days',e.target.value)}/><span>days</span></div></div>}
          {form.access_type === 'lifetime' && <div className="lifetime-selection-note full"><ShieldCheck size={15}/> This club will have permanent access with no expiry date.</div>}
          <div className="field"><label>Timezone</label><input required value={form.timezone} onChange={e => setField('timezone',e.target.value)}/></div>
        </div>
      </section>
      <div style={{display:'grid', gap:18}}>
        <section className="panel create-club-panel">
          <div className="panel-heading"><div><div className="section-kicker">MODULE ACCESS</div><h2>Choose included modules</h2><p>These settings apply to this club only.</p></div></div>
          <div className="create-module-list">{modules.map(({key,title,description,icon:Icon}) => <label className="create-module-row" key={key}><Icon size={19}/><span><strong>{title}</strong><small>{description}</small></span><input type="checkbox" checked={Boolean(form[key])} onChange={e => setField(key,e.target.checked)}/></label>)}</div>
        </section>
        <section className="panel create-club-panel">
          <div className="section-kicker">READY TO PROVISION</div><h2 style={{marginTop:6}}>Review and create</h2><p style={{color:'#718078'}}>The selected modules will be included in the club creation request.</p>
          <button className="btn btn-primary full create-submit" disabled={busy}>{busy ? <LoaderCircle size={16} className="spin"/> : <Plus size={16}/>} {busy ? 'Creating club…' : form.access_type === 'lifetime' ? 'Create club with lifetime access' : 'Create club & start trial'}</button>
        </section>
      </div>
    </form>
  </>;
}

function ClubList({ clubs, allCount, search, setSearch, filter, setFilter, loading, onSelect, onEdit, onAction, actionBusy }) {
  return <section className="panel table-panel"><div className="table-toolbar"><div><h2>All clubs</h2><p>Manage tenant details, trial periods and access.</p></div><div className="toolbar-controls"><div className="search-box"><Search size={16}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search club or owner…"/></div><div className="select-wrap"><SlidersHorizontal size={15}/><select value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">All clubs</option><option value="trial">Trials running</option><option value="expired">Expired</option><option value="suspended">Suspended</option><option value="active">Active access</option></select><ChevronDown size={14}/></div></div></div><div className="table-meta">Showing <strong>{clubs.length}</strong> of {allCount} clubs</div><div className="table-scroll"><table><thead><tr><th>Club</th><th>Owner</th><th>Access status</th><th>Trial started</th><th>Trial ends</th><th>Remaining</th><th>Currently Using</th><th>Logged In</th><th className="right">Actions</th></tr></thead><tbody>{clubs.map(c=><ClubRow key={c.club_id} club={c} onSelect={onSelect} onEdit={onEdit} onAction={onAction} actionBusy={actionBusy}/>)}</tbody></table>{!clubs.length && <EmptyState text={loading ? 'Loading clubs…' : 'No clubs match your filters.'}/>}</div></section>;
}

function ClubRow({ club, onSelect, onEdit, onAction, actionBusy }) {
  const isLifetime = club.subscription_status === 'lifetime' || club.access_type === 'lifetime';
  const remaining = Number(club.trial_days_remaining ?? -1); const active = club.status === 'active';
  return <tr><td><button className="club-name-button" onClick={()=>onSelect(club)}><span className="club-avatar small">{initials(club.club_name)}</span><span><strong>{club.club_name}</strong><small>{club.club_code || club.club_id}</small></span></button></td><td><strong className="owner-name">{club.owner_name || '—'}</strong><small className="cell-sub">{club.owner_email || '—'}</small></td><td><StatusPill club={club}/></td><td>{isLifetime ? 'Lifetime' : (club.trial_starts_at_display || '—')}</td><td>{isLifetime ? 'No expiry' : (club.trial_ends_at_display || '—')}</td><td><span className={`remaining ${!isLifetime && remaining < 0 ? 'expired' : !isLifetime && remaining <= 3 ? 'warning' : ''}`}>{isLifetime ? 'Lifetime' : remaining < 0 ? 'Expired' : `${remaining} days`}</span></td><td><span className="device-count active-count">{Number(club.currently_using_devices || 0)}</span></td><td><span className="device-count">{Number(club.logged_in_devices || 0)}</span></td><td><div className="row-actions"><button className="mini-btn" title="View details" onClick={()=>onSelect(club)}><Eye size={15}/></button><button className="mini-btn" title="Edit club and owner details" onClick={()=>onEdit(club)}><Pencil size={14}/></button>{club.subscription_status === 'trial' && <button className="mini-btn" title="Extend trial" disabled={!!actionBusy} onClick={()=>onAction(club,'extend')}>+7d</button>}{club.subscription_status === 'trial' && remaining > 0 && <button className="mini-btn" title="Reduce trial" disabled={!!actionBusy} onClick={()=>onAction(club,'reduce')}>−d</button>}<button className={`mini-btn ${active ? 'danger-mini' : 'success-mini'}`} disabled={!!actionBusy} onClick={()=>onAction(club,active?'suspend':'activate')}>{active ? <Ban size={14}/> : <RotateCcw size={14}/>}</button></div></td></tr>;
}

function TrialList({ clubs, search, setSearch, onSelect, onExtend, onReduce, actionBusy }) {
  return <section className="panel table-panel"><div className="table-toolbar"><div><h2>Trial management</h2><p>Review trial timelines and extend access when needed.</p></div><div className="search-box"><Search size={16}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search trial clubs…"/></div></div><div className="trial-cards">{clubs.map(c=>{const days=Number(c.trial_days_remaining ?? -1);const pct=Number(c.trial_progress_percent ?? 0);return <div className="trial-card" key={c.club_id}><div className="trial-card-top"><div className="club-avatar">{initials(c.club_name)}</div><StatusPill club={c}/></div><h3>{c.club_name}</h3><p>{c.owner_email}</p><div className="trial-progress-label"><span>Trial period</span><strong>{days < 0 ? 'Expired' : `${days} days left`}</strong></div><div className="progress-track"><div style={{width:`${pct}%`}}/></div><div className="trial-dates"><span>Started<strong>{(c.trial_starts_at_display || '—')}</strong></span><span>Ends<strong>{(c.trial_ends_at_display || '—')}</strong></span></div><div className="trial-card-actions"><button className="btn btn-quiet" onClick={()=>onSelect(c)}>View details</button><button className="btn btn-quiet" disabled={!!actionBusy || days <= 0} onClick={()=>onReduce(c)}>Reduce</button><button className="btn btn-primary" disabled={!!actionBusy} onClick={()=>onExtend(c)}>Extend trial</button></div></div>})}{!clubs.length&&<EmptyState text="No trial subscriptions found."/>}</div></section>;
}

function EditClubModal({ club, form, setForm, onSubmit, onClose, busy }) {
  return <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
    <section className="detail-modal">
      <div className="modal-head"><div><div className="section-kicker">EDIT CLUB</div><h2>{club.club_name}</h2></div><button type="button" className="icon-btn" onClick={onClose} disabled={busy}><X size={19}/></button></div>
      <form className="create-form" onSubmit={onSubmit}>
        <div className="field full"><label>Club name</label><input required minLength="2" maxLength="120" value={form.club_name} onChange={e => setForm({ ...form, club_name: e.target.value })}/></div>
        <div className="field full"><label>Owner name</label><input required minLength="2" maxLength="80" value={form.owner_name} onChange={e => setForm({ ...form, owner_name: e.target.value })}/></div>
        <div className="field full"><label>Owner email</label><input type="email" required value={form.owner_email} onChange={e => setForm({ ...form, owner_email: e.target.value })}/></div>
        <div className="field full"><label>New password (optional)</label><input type="password" minLength="8" maxLength="128" autoComplete="new-password" value={form.owner_password} onChange={e => setForm({ ...form, owner_password: e.target.value })} placeholder="Leave blank to keep current password"/><small>Use at least 8 characters with a letter, number and symbol.</small></div>
        <div className="modal-actions"><button type="button" className="btn btn-quiet" onClick={onClose} disabled={busy}>Cancel</button><button type="submit" className="btn btn-primary" disabled={busy}>{busy ? <LoaderCircle size={16} className="spin"/> : <Check size={16}/>} {busy ? 'Saving…' : 'Save changes'}</button></div>
      </form>
    </section>
  </div>;
}

function ClubDetailsPage({ club, onBack, onAction, onSaveModules, onSetMaintenance, onDelete, actionBusy }) {
  const isLifetime = club.subscription_status === 'lifetime' || club.access_type === 'lifetime';
  const remaining = Number(club.trial_days_remaining ?? -1);
  const active = club.status === 'active';
  const [tab, setTab] = useState('overview');

  const initialModules = club.module_access || club.modules || {};
  const [moduleAccess, setModuleAccess] = useState({
    bookings: initialModules.bookings ?? club.bookings_enabled ?? true,
    credit_management: initialModules.credit_management ?? club.credit_management_enabled ?? true,
    memberships: initialModules.memberships ?? club.memberships_enabled ?? true,
  });
  const [moduleSaveBusy, setModuleSaveBusy] = useState(false);
  const [moduleSaveError, setModuleSaveError] = useState('');
  const [clubMaintenanceMessage, setClubMaintenanceMessage] = useState(club.maintenance_message || 'This club is temporarily under maintenance.');
  const [clubMaintenanceEnd, setClubMaintenanceEnd] = useState(club.maintenance_ends_at ? new Date(club.maintenance_ends_at).toISOString().slice(0, 16) : '');

  const modules = [
    { key: 'bookings', title: 'Bookings', description: 'Reservations, booking calendar and booking operations.', icon: CalendarDays },
    { key: 'credit_management', title: 'Credit Management', description: 'Customer advance balances, outstanding credit and recovery.', icon: CreditCard },
    { key: 'memberships', title: 'Memberships', description: 'Membership packages, member credits and usage controls.', icon: Users },
  ];

  const setModule = (key, value) => {
    setModuleAccess(current => ({ ...current, [key]: value }));
  };

  const extraDetails = [
    ['Phone', club.owner_phone || club.phone],
    ['Country', club.country],
    ['City', club.city],
    ['Timezone', club.timezone],
    ['Created', formatDate(club.created_at)],
    ['Last updated', formatDate(club.updated_at)],
  ].filter(([, value]) => value);

  return (
    <div className="club-details-page">
      <style>{`
        .club-details-page { width:100%; min-width:0; }
        .club-management-page { width:100%; max-width:none; margin:0; padding:24px; box-sizing:border-box; }
        .club-details-back { display:inline-flex; align-items:center; gap:8px; margin-bottom:16px; border:1px solid #e1e8e3; background:#fff; color:#276b4d; border-radius:9px; padding:9px 13px; cursor:pointer; font-weight:600; }
        .club-details-back:hover { background:#f3f8f4; }
      `}</style>
      <button type="button" className="club-details-back" onClick={onBack}><ArrowUpRight size={15} style={{transform:'rotate(-135deg)'}}/> Back to clubs</button>
      <section className="panel club-management-modal club-management-page" aria-labelledby="club-modal-title">
        <div className="club-modal-top">
          <div className="club-modal-identity">
            <div className="club-modal-avatar">{initials(club.club_name)}</div>
            <div className="club-modal-title-copy">
              <div className="section-kicker">TENANT CONTROL CENTER</div>
              <h2 id="club-modal-title">{club.club_name}</h2>
              <div className="club-modal-meta">
                <span>{club.club_code || 'No club code'}</span>
                <span className="meta-dot">•</span>
                <StatusPill club={club}/>
                <span className="meta-dot">•</span>
                <span>{club.subscription_status || 'No subscription status'}</span>
              </div>
            </div>
          </div>
          <button className="btn btn-quiet" onClick={onBack}>Back to clubs</button>
        </div>

        <div className="club-modal-tabs" role="tablist" aria-label="Club management sections">
          {[
            ['overview', 'Overview'],
            ['modules', 'Module access'],
            ['subscription', 'Plan & subscription'],
            ['controls', 'Admin controls'],
          ].map(([key, label]) => (
            <button key={key} role="tab" aria-selected={tab === key} className={`club-modal-tab ${tab === key ? 'active' : ''}`} onClick={() => setTab(key)}>
              {label}
            </button>
          ))}
        </div>

        <div className="club-modal-body">
          {tab === 'overview' && <>
            <div className="club-health-grid">
              <div className="club-health-card"><span>Platform access</span><strong className={active ? 'positive' : 'negative'}>{club.status || 'Unknown'}</strong><small>{active ? 'Tenant can sign in, subject to subscription rules.' : 'Tenant access is currently restricted.'}</small></div>
              <div className="club-health-card"><span>Subscription</span><strong>{club.subscription_status || 'Not set'}</strong><small>{club.plan ? `Current plan: ${club.plan}` : 'No plan assigned in current record.'}</small></div>
              <div className="club-health-card"><span>{isLifetime ? 'Access duration' : 'Trial remaining'}</span><strong>{isLifetime ? 'Lifetime' : remaining < 0 ? 'Expired' : `${remaining} days`}</strong><small>{isLifetime ? 'No expiry date or renewal.' : club.trial_ends_at ? `Ends ${(club.trial_ends_at_display || '—')}` : 'No trial end date recorded.'}</small></div>
              <div className="club-health-card"><span>Developer mode</span><strong>{club.developer_mode_enabled ? 'Enabled' : 'Disabled'}</strong><small>Accelerated session timing for testing.</small></div>
            </div>

            <section className="club-info-section">
              <div className="club-section-heading"><div><h3>Club information</h3><p>Tenant identity and account ownership.</p></div></div>
              <div className="club-info-grid">
                <Detail label="Club name" value={club.club_name}/>
                <Detail label="Club code" value={club.club_code}/>
                <Detail label="Club ID" value={club.club_id}/>
                <Detail label="Owner name" value={club.owner_name}/>
                <Detail label="Owner email" value={club.owner_email}/>
                <Detail label="Access status" value={club.status}/>
                {extraDetails.map(([label, value]) => <Detail key={label} label={label} value={value}/>)}
              </div>
            </section>
          </>}

          {tab === 'modules' && <>
            <div className="club-tab-intro">
              <div><h3>Feature availability</h3><p>Choose which CueOps modules this tenant is allowed to use. These controls are independent of the club's subscription plan.</p></div>
              <span className="ui-draft-badge">Changes apply to this club only</span>
            </div>
            <div className="module-access-list">
              {modules.map(({ key, title, description, icon: Icon }) => (
                <div className={`module-access-card ${moduleAccess[key] ? 'is-enabled' : 'is-disabled'}`} key={key}>
                  <div className="module-access-icon"><Icon size={19}/></div>
                  <div className="module-access-copy"><strong>{title}</strong><span>{description}</span><small>{moduleAccess[key] ? 'Available to this club' : 'Unavailable to this club'}</small></div>
                  <button type="button" role="switch" aria-checked={moduleAccess[key]} aria-label={`${title} ${moduleAccess[key] ? 'enabled' : 'disabled'}`} className={`module-switch ${moduleAccess[key] ? 'on' : ''}`} onClick={() => setModule(key, !moduleAccess[key])}><span/></button>
                </div>
              ))}
            </div>
            {moduleSaveError && <div className="alert alert-error"><AlertCircle size={16}/><span>{moduleSaveError}</span></div>}
            <div className="club-note"><AlertCircle size={16}/><span>Disabling a module blocks its tenant API access and hides its navigation and routes. Existing module data is retained and becomes available again if re-enabled.</span></div>
            <div className="modal-actions">
              <button type="button" className="btn btn-primary" disabled={moduleSaveBusy || !!actionBusy} onClick={async () => {
                setModuleSaveBusy(true);
                setModuleSaveError('');
                try {
                  await onSaveModules(club, moduleAccess);
                } catch (error) {
                  setModuleSaveError(error.message || 'Unable to save module access.');
                } finally {
                  setModuleSaveBusy(false);
                }
              }}>
                {moduleSaveBusy ? <LoaderCircle size={16} className="spin"/> : <Check size={16}/>}
                {moduleSaveBusy ? 'Saving module access…' : 'Save module access'}
              </button>
            </div>
          </>}

          {tab === 'subscription' && <>
            <div className="club-tab-intro">
              <div><h3>Plan & subscription</h3><p>Subscription data that will drive billing, renewals and feature entitlements.</p></div>
              <span className="ui-draft-badge">Plan management · next stage</span>
            </div>
            <div className="subscription-summary">
              <div className="subscription-current"><span>CURRENT PLAN</span><strong>{club.plan || (club.subscription_status === 'trial' ? 'Trial' : 'Not assigned')}</strong><small>{club.subscription_status || 'Subscription status unavailable'}</small></div>
              <div className="subscription-facts">
                <Detail label="Subscription type" value={club.subscription_status}/>
                <Detail label="Plan code" value={club.plan_code}/>
                <Detail label="Billing cycle" value={club.billing_cycle}/>
                <Detail label="Next billing date" value={club.next_billing_at ? formatDate(club.next_billing_at, false) : ''}/>
                <Detail label="Subscription started" value={club.subscription_started_at ? formatDate(club.subscription_started_at, false) : ''}/>
                <Detail label="Trial ends" value={club.trial_ends_at ? (club.trial_ends_at_display || '—') : ''}/>
                <Detail label="Monthly price" value={club.monthly_price != null ? `₹${club.monthly_price}` : ''}/>
                <Detail label="Payment status" value={club.payment_status}/>
              </div>
            </div>
            <div className="future-plan-grid">
              <div><strong>Plan assignment</strong><span>Assign a plan and included modules.</span></div>
              <div><strong>Billing & renewals</strong><span>Track monthly charges, next due date and payment status.</span></div>
              <div><strong>Payment history</strong><span>Maintain invoices, receipts and failed payment records.</span></div>
            </div>
            <div className="club-note"><AlertCircle size={16}/><span>Plan assignment, pricing and payment history are not connected yet. Missing values are shown as unavailable rather than being guessed.</span></div>
          </>}

          {tab === 'controls' && <>
            <div className="club-tab-intro"><div><h3>Administrative controls</h3><p>Operational actions for this tenant.</p></div></div>
            <div className="admin-control-list">
              <div className="admin-control-row maintenance-club-row"><div><strong>Individual club maintenance</strong><span>Restrict access for this club only. Global maintenance, when active, takes priority.</span><label className="maintenance-inline-field">Maintenance message<input value={clubMaintenanceMessage} maxLength="500" onChange={e => setClubMaintenanceMessage(e.target.value)}/></label><label className="maintenance-inline-field">Automatically stop at<input type="datetime-local" value={clubMaintenanceEnd} onChange={e => setClubMaintenanceEnd(e.target.value)}/></label></div><button className={`btn ${club.maintenance_enabled ? 'btn-danger' : 'btn-primary'}`} disabled={!!actionBusy} onClick={() => onSetMaintenance(club, { enabled: !club.maintenance_enabled, message: clubMaintenanceMessage, ends_at: clubMaintenanceEnd ? new Date(clubMaintenanceEnd).toISOString() : null })}><Wrench size={15}/>{club.maintenance_enabled ? 'Stop maintenance' : 'Enable maintenance'}</button></div>
              <div className="admin-control-row"><div><strong>Developer Mode</strong><span>Allow accelerated session timing for testing.</span></div><button className={`btn ${club.developer_mode_enabled ? 'btn-danger' : 'btn-primary'}`} disabled={!!actionBusy} onClick={() => onAction(club, 'developer-mode')}><SlidersHorizontal size={15}/>{club.developer_mode_enabled ? 'Disable' : 'Enable'}</button></div>
              {!isLifetime && <div className="admin-control-row"><div><strong>Trial period</strong><span>{remaining < 0 ? 'Trial has expired.' : `${remaining} days remaining.`}</span></div><div className="admin-control-actions"><button className="btn btn-quiet" disabled={!!actionBusy} onClick={() => onAction(club, 'extend')}><CalendarDays size={15}/> Extend</button>{club.subscription_status === 'trial' && remaining > 0 && <button className="btn btn-quiet" disabled={!!actionBusy} onClick={() => onAction(club, 'reduce')}>Reduce</button>}</div></div>}
              {club.subscription_status === 'trial' && <div className="admin-control-row lifetime-conversion-row"><div><strong>Convert trial to lifetime access</strong><span>Make this club permanently active with no trial expiry or recurring renewal.</span></div><button type="button" className="btn btn-lifetime" disabled={!!actionBusy} onClick={() => onAction(club, 'lifetime')}><ShieldCheck size={15}/> Convert to lifetime</button></div>}
              <div className="admin-control-row danger-zone"><div><strong>{active ? 'Suspend platform access' : 'Restore platform access'}</strong><span>{active ? 'Prevent this club from accessing CueOps.' : 'Allow this club to access CueOps again.'}</span></div><button className={`btn ${active ? 'btn-danger' : 'btn-primary'}`} disabled={!!actionBusy} onClick={() => onAction(club, active ? 'suspend' : 'activate')}>{active ? <Ban size={15}/> : <RotateCcw size={15}/>} {active ? 'Suspend access' : 'Restore access'}</button></div>
              <div className="admin-control-row danger-zone club-delete-row"><div><strong>Delete club permanently</strong><span>Delete this club from the platform and request removal of its tenant data. This action cannot be undone.</span></div><button type="button" className="btn btn-danger" disabled={!!actionBusy} onClick={() => onDelete(club)}>{actionBusy === `${club.club_id}:delete` ? <LoaderCircle size={15} className="spin"/> : <Trash2 size={15}/>} {actionBusy === `${club.club_id}:delete` ? 'Deleting…' : 'Delete club'}</button></div>
            </div>
          </>}
        </div>
      </section>
    </div>
  );
}
function Detail({label,value}){return <div className="detail-item"><span>{label}</span><strong>{value||'—'}</strong></div>}
function StatusPill({club}){const label=club.subscription_status_label||'Active';let cls='status-active';if(label==='Suspended')cls='status-suspended';else if(label==='Expired')cls='status-expired';else if(label==='Active / Trial')cls='status-trial';return <span className={`status-pill ${cls}`}><i/>{label}</span>}
function EmptyState({text}){return <div className="empty-state"><Building2 size={23}/><span>{text}</span></div>}
function pageTitle(page){return ({overview:'Club overview',clubs:'Club directory',trials:'Trial management',create:'Create a club',maintenance:'Global maintenance'})[page]||'Club overview'}
function pageDescription(page){return ({overview:'Monitor your platform and registered clubs.',clubs:'View and manage every registered CueOps club.',trials:'Track trial periods and manage expiry dates.',create:'Provision a club, configure its trial and choose its modules.',maintenance:'Control platform-wide and individual-club maintenance windows.'})[page]||''}
function initials(name=''){return String(name).split(/\s+/).filter(Boolean).slice(0,2).map(x=>x[0]).join('').toUpperCase()||'CL'}
function formatDate(value,withTime=true){if(!value)return '—';const date=new Date(value);if(Number.isNaN(date.getTime()))return '—';return new Intl.DateTimeFormat(undefined,withTime?{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}:{day:'2-digit',month:'short',year:'numeric'}).format(date)}

export default App;
