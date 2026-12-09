import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity, AlertCircle, ArrowDownRight, ArrowUpRight, Building2, Check,
  ChevronDown, Clock3, Command, CreditCard, LayoutDashboard, LogOut,
  Menu, Plus, RefreshCw, Search, Settings, ShieldCheck, SlidersHorizontal,
  Users, X, CalendarDays, Ban, RotateCcw, Eye, LoaderCircle, Pencil
} from 'lucide-react';

const TOKEN_KEY = 'cueops_platform_token';
const API_BASE = (window.CUEOPS_API_BASE || process.env.REACT_APP_BACKEND_URL || '').replace(/\/+$/, '');
const navItems = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'clubs', label: 'Clubs', icon: Building2 },
  { id: 'trials', label: 'Trial management', icon: Clock3 },
  { id: 'access', label: 'Access control', icon: ShieldCheck },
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
  const [createForm, setCreateForm] = useState({ club_name: '', owner_name: '', owner_email: '', owner_password: '', trial_days: 14, timezone: 'Asia/Kolkata' });
  const [createBusy, setCreateBusy] = useState(false);
  const [selectedClub, setSelectedClub] = useState(null);
  const [actionBusy, setActionBusy] = useState('');
  const [editingClub, setEditingClub] = useState(null);
  const [editForm, setEditForm] = useState({ club_name: '', owner_name: '', owner_email: '', owner_password: '' });
  const [editBusy, setEditBusy] = useState(false);

  const request = useCallback(async (path, options = {}, authToken = token) => {
    if (!API_BASE || API_BASE.includes('YOUR-BACKEND-DOMAIN')) throw new Error('Set the backend URL in super-admin/public/config.js before signing in.');
    const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const response = await fetch(`${API_BASE}${path}`, { ...options, headers });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.detail || `Request failed (${response.status})`);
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

  useEffect(() => { if (token) loadClubs(); }, [token, loadClubs]);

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
    event.preventDefault(); setCreateBusy(true); setNotice(''); setError('');
    try {
      const result = await request('/api/super-admin/clubs', { method: 'POST', body: JSON.stringify({ ...createForm, trial_days: Number(createForm.trial_days) }) });
      setNotice(`Created ${result.club_name || createForm.club_name}. Club code: ${result.club_code || 'available in club details'}.`);
      setCreateForm({ club_name: '', owner_name: '', owner_email: '', owner_password: '', trial_days: 14, timezone: 'Asia/Kolkata' });
      await loadClubs(true); setPage('clubs');
    } catch (err) { setError(err.message); }
    finally { setCreateBusy(false); }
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

  const runClubAction = async (club, action) => {
    const key = `${club.club_id}:${action}`; setActionBusy(key); setError(''); setNotice('');
    try {
      if (action === 'extend') {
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
      if (selectedClub?.club_id === club.club_id) setSelectedClub({ ...club, status: action === 'suspend' ? 'suspended' : action === 'activate' ? 'active' : club.status });
    } catch (err) { setError(err.message); }
    finally { setActionBusy(''); }
  };

  const stats = useMemo(() => {
    const active = clubs.filter(c => c.status === 'active').length;
    const running = clubs.filter(c => c.subscription_status === 'trial' && daysRemaining(c.trial_ends_at) >= 0 && c.status !== 'suspended').length;
    const attention = clubs.filter(c => c.status === 'suspended' || daysRemaining(c.trial_ends_at) < 0).length;
    return [{ label: 'Total clubs', value: clubs.length, icon: Building2, tone: 'green', delta: 'All registered tenants' }, { label: 'Active access', value: active, icon: ShieldCheck, tone: 'blue', delta: 'Currently enabled' }, { label: 'Trials running', value: running, icon: Clock3, tone: 'violet', delta: 'Within trial period' }, { label: 'Expired / suspended', value: attention, icon: AlertCircle, tone: 'amber', delta: 'Require attention' }];
  }, [clubs]);

  const filteredClubs = useMemo(() => clubs.filter(c => {
    const q = search.trim().toLowerCase();
    const matches = !q || [c.club_name, c.club_code, c.owner_name, c.owner_email, c.club_id].some(v => String(v || '').toLowerCase().includes(q));
    const remaining = daysRemaining(c.trial_ends_at);
    const state = c.status === 'suspended' ? 'suspended' : remaining < 0 ? 'expired' : c.subscription_status === 'trial' ? 'trial' : c.status;
    return matches && (filter === 'all' || state === filter);
  }), [clubs, search, filter]);

  if (!token) return <Login form={loginForm} setForm={setLoginForm} onSubmit={login} busy={loginBusy} error={loginError} />;

  return <div className="app-shell">
    <aside className={`sidebar ${mobileOpen ? 'sidebar-open' : ''}`}>
      <div className="brand"><div className="brand-mark"><img src="/cueops-logo.webp" alt="CueOps logo" /></div><div><strong>CUEOPS</strong><span>PLATFORM CONTROL</span></div><button className="mobile-close icon-btn" onClick={() => setMobileOpen(false)} aria-label="Close menu"><X size={18}/></button></div>
      <div className="workspace-label">WORKSPACE</div>
      <nav className="nav-list">{navItems.map(item => <button key={item.id} className={`nav-item ${page === item.id ? 'active' : ''}`} onClick={() => { setPage(item.id); setMobileOpen(false); }}><item.icon size={18}/><span>{item.label}</span>{item.id === 'access' && stats[3].value > 0 && <b className="nav-count">{stats[3].value}</b>}</button>)}</nav>
      <div className="sidebar-bottom"><div className="admin-profile"><div className="avatar">SA</div><div className="profile-copy"><strong>Super Admin</strong><span>Platform administrator</span></div><button className="icon-btn" title="Sign out" onClick={logout}><LogOut size={17}/></button></div><div className="version">CUEOPS PLATFORM · V1.0</div></div>
    </aside>
    {mobileOpen && <button className="mobile-scrim" aria-label="Close navigation" onClick={() => setMobileOpen(false)} />}
    <main className="main-area">
      <header className="topbar"><button className="mobile-menu icon-btn" onClick={() => setMobileOpen(true)} aria-label="Open navigation"><Menu size={20}/></button><div className="breadcrumb">Platform <span>/</span> <strong>{navItems.find(n => n.id === page)?.label || 'Overview'}</strong></div><div className="top-actions"><span className="secure-label"><span/> Secure session</span><button className="btn btn-quiet" onClick={() => loadClubs()} disabled={loading}><RefreshCw size={15} className={loading ? 'spin' : ''}/> Refresh</button><button className="btn btn-danger-ghost" onClick={logout}><LogOut size={15}/> Sign out</button></div></header>
      <div className="page-content">
        <div className="page-heading"><div><div className="eyebrow">CUEOPS / PLATFORM CONTROL</div><h1>{pageTitle(page)}</h1><p>{pageDescription(page)}</p></div>{page !== 'overview' && page !== 'access' && <button className="btn btn-primary" onClick={() => setPage('overview')}><Plus size={16}/> Create club trial</button>}</div>
        {error && <div className="alert alert-error"><AlertCircle size={17}/><span>{error}</span><button onClick={() => setError('')}><X size={15}/></button></div>}
        {notice && <div className="alert alert-success"><Check size={17}/><span>{notice}</span><button onClick={() => setNotice('')}><X size={15}/></button></div>}
        {page === 'overview' && <Overview stats={stats} clubs={clubs} loading={loading} onCreate={createClub} form={createForm} setForm={setCreateForm} busy={createBusy} onNavigate={setPage} onSelect={setSelectedClub}/>}
        {page === 'clubs' && <ClubList clubs={filteredClubs} allCount={clubs.length} search={search} setSearch={setSearch} filter={filter} setFilter={setFilter} loading={loading} onSelect={setSelectedClub} onEdit={openEditClub} onAction={runClubAction} actionBusy={actionBusy}/>}
        {page === 'trials' && <TrialList clubs={filteredClubs.filter(c => c.subscription_status === 'trial')} search={search} setSearch={setSearch} onSelect={setSelectedClub} onExtend={c => runClubAction(c, 'extend')} onReduce={c => runClubAction(c, 'reduce')} actionBusy={actionBusy}/>}
        {page === 'access' && <AccessList clubs={clubs} onAction={runClubAction} actionBusy={actionBusy} onSelect={setSelectedClub}/>}
      </div>
    </main>
    {editingClub && <EditClubModal club={editingClub} form={editForm} setForm={setEditForm} onSubmit={saveClubEdits} onClose={() => setEditingClub(null)} busy={editBusy}/>}
    {selectedClub && <ClubModal club={selectedClub} onClose={() => setSelectedClub(null)} onAction={runClubAction} actionBusy={actionBusy}/>}
  </div>;
}

function Login({ form, setForm, onSubmit, busy, error }) {
  return <div className="login-screen"><div className="login-glow"/><div className="login-card"><div className="login-brand"><div className="brand-mark"><img src="/cueops-logo.webp" alt="CueOps logo" /></div><div><strong>CUEOPS</strong><span>PLATFORM CONTROL</span></div></div><div className="login-kicker">ADMINISTRATOR ACCESS</div><h1>Welcome back.</h1><p>Sign in to manage your CueOps platform.</p><form onSubmit={onSubmit} className="login-form"><label>Email address<input type="email" autoComplete="username" required value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} placeholder="admin@cueops.com"/></label><label>Password<input type="password" autoComplete="current-password" required value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} placeholder="Enter your password"/></label>{error && <div className="form-error"><AlertCircle size={15}/>{error}</div>}<button className="btn btn-primary login-submit" disabled={busy}>{busy ? <LoaderCircle className="spin" size={17}/> : <ShieldCheck size={17}/>} {busy ? 'Signing in…' : 'Sign in securely'}</button></form><div className="login-foot"><ShieldCheck size={14}/> Protected platform administrator area</div></div></div>;
}

function Overview({ stats, clubs, loading, onCreate, form, setForm, busy, onNavigate, onSelect }) {
  const recent = [...clubs].sort((a,b) => new Date(b.created_at || 0) - new Date(a.created_at || 0)).slice(0,5);
  return <>
    <div className="stats-grid">{stats.map(s => <div className="stat-card" key={s.label}><div className="stat-top"><span>{s.label}</span><div className={`stat-icon ${s.tone}`}><s.icon size={18}/></div></div><div className="stat-value">{loading && !clubs.length ? '—' : s.value}</div><div className="stat-foot">{s.delta}</div></div>)}</div>
    <div className="overview-grid"><section className="panel create-panel"><div className="panel-heading"><div><div className="section-kicker">ONBOARDING</div><h2>Create a club trial</h2><p>Provision a new club with its own isolated workspace.</p></div><div className="panel-icon"><Plus size={18}/></div></div><form className="create-form" onSubmit={onCreate}><div className="field full"><label>Club name</label><input required minLength="2" value={form.club_name} onChange={e => setForm({...form,club_name:e.target.value})} placeholder="e.g. The Cue Lounge"/></div><div className="field"><label>Owner name</label><input required minLength="2" value={form.owner_name} onChange={e => setForm({...form,owner_name:e.target.value})} placeholder="Full name"/></div><div className="field"><label>Owner email</label><input type="email" required value={form.owner_email} onChange={e => setForm({...form,owner_email:e.target.value})} placeholder="owner@example.com"/></div><div className="field full"><label>Temporary password</label><input type="password" required minLength="8" value={form.owner_password} onChange={e => setForm({...form,owner_password:e.target.value})} placeholder="Minimum 8 characters"/></div><div className="field"><label>Trial duration</label><div className="input-suffix"><input type="number" min="1" max="90" required value={form.trial_days} onChange={e => setForm({...form,trial_days:e.target.value})}/><span>days</span></div></div><div className="field"><label>Timezone</label><input required value={form.timezone} onChange={e => setForm({...form,timezone:e.target.value})}/></div><button className="btn btn-primary full create-submit" disabled={busy}>{busy ? <LoaderCircle size={16} className="spin"/> : <Plus size={16}/>} {busy ? 'Creating club…' : 'Create club & start trial'}</button></form></section>
    <section className="panel recent-panel"><div className="panel-heading"><div><div className="section-kicker">PLATFORM DIRECTORY</div><h2>Registered clubs</h2><p>{clubs.length} registered {clubs.length === 1 ? 'club' : 'clubs'}</p></div><button className="text-link" onClick={() => onNavigate('clubs')}>View all <ArrowUpRight size={15}/></button></div><div className="recent-list">{loading && !clubs.length ? <EmptyState text="Loading registered clubs…"/> : recent.length ? recent.map(c => <button className="recent-row" key={c.club_id} onClick={() => onSelect(c)}><div className="club-avatar">{initials(c.club_name)}</div><div className="recent-info"><strong>{c.club_name}</strong><span>{c.owner_name || c.owner_email || 'Owner not listed'}</span></div><StatusPill club={c}/><ArrowUpRight size={15} className="row-arrow"/></button>) : <EmptyState text="No clubs registered yet."/>}</div><button className="btn btn-quiet full directory-btn" onClick={() => onNavigate('clubs')}>Open club directory <ArrowUpRight size={15}/></button></section></div>
  </>;
}

function ClubList({ clubs, allCount, search, setSearch, filter, setFilter, loading, onSelect, onEdit, onAction, actionBusy }) {
  return <section className="panel table-panel"><div className="table-toolbar"><div><h2>All clubs</h2><p>Manage tenant details, trial periods and access.</p></div><div className="toolbar-controls"><div className="search-box"><Search size={16}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search club or owner…"/></div><div className="select-wrap"><SlidersHorizontal size={15}/><select value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">All clubs</option><option value="trial">Trials running</option><option value="expired">Expired</option><option value="suspended">Suspended</option><option value="active">Active access</option></select><ChevronDown size={14}/></div></div></div><div className="table-meta">Showing <strong>{clubs.length}</strong> of {allCount} clubs</div><div className="table-scroll"><table><thead><tr><th>Club</th><th>Owner</th><th>Access status</th><th>Trial started</th><th>Trial ends</th><th>Remaining</th><th className="right">Actions</th></tr></thead><tbody>{clubs.map(c=><ClubRow key={c.club_id} club={c} onSelect={onSelect} onEdit={onEdit} onAction={onAction} actionBusy={actionBusy}/>)}</tbody></table>{!clubs.length && <EmptyState text={loading ? 'Loading clubs…' : 'No clubs match your filters.'}/>}</div></section>;
}

function ClubRow({ club, onSelect, onEdit, onAction, actionBusy }) {
  const remaining = daysRemaining(club.trial_ends_at); const active = club.status === 'active';
  return <tr><td><button className="club-name-button" onClick={()=>onSelect(club)}><span className="club-avatar small">{initials(club.club_name)}</span><span><strong>{club.club_name}</strong><small>{club.club_code || club.club_id}</small></span></button></td><td><strong className="owner-name">{club.owner_name || '—'}</strong><small className="cell-sub">{club.owner_email || '—'}</small></td><td><StatusPill club={club}/></td><td>{formatDate(club.trial_starts_at || club.created_at)}</td><td>{formatDate(club.trial_ends_at)}</td><td><span className={`remaining ${remaining < 0 ? 'expired' : remaining <= 3 ? 'warning' : ''}`}>{remaining < 0 ? 'Expired' : `${remaining} days`}</span></td><td><div className="row-actions"><button className="mini-btn" title="View details" onClick={()=>onSelect(club)}><Eye size={15}/></button><button className="mini-btn" title="Edit club and owner details" onClick={()=>onEdit(club)}><Pencil size={14}/></button><button className="mini-btn" title="Extend trial" disabled={!!actionBusy} onClick={()=>onAction(club,'extend')}>+7d</button>{club.subscription_status === 'trial' && remaining > 0 && <button className="mini-btn" title="Reduce trial" disabled={!!actionBusy} onClick={()=>onAction(club,'reduce')}>−d</button>}<button className={`mini-btn ${active ? 'danger-mini' : 'success-mini'}`} disabled={!!actionBusy} onClick={()=>onAction(club,active?'suspend':'activate')}>{active ? <Ban size={14}/> : <RotateCcw size={14}/>}</button></div></td></tr>;
}

function TrialList({ clubs, search, setSearch, onSelect, onExtend, onReduce, actionBusy }) {
  return <section className="panel table-panel"><div className="table-toolbar"><div><h2>Trial management</h2><p>Review trial timelines and extend access when needed.</p></div><div className="search-box"><Search size={16}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search trial clubs…"/></div></div><div className="trial-cards">{clubs.map(c=>{const days=daysRemaining(c.trial_ends_at);const total=Math.max(1,Math.ceil((new Date(c.trial_ends_at)-new Date(c.trial_starts_at||c.created_at))/(86400000)));const used=Math.max(0,total-days);const pct=Math.max(0,Math.min(100,used/total*100));return <div className="trial-card" key={c.club_id}><div className="trial-card-top"><div className="club-avatar">{initials(c.club_name)}</div><StatusPill club={c}/></div><h3>{c.club_name}</h3><p>{c.owner_email}</p><div className="trial-progress-label"><span>Trial period</span><strong>{days < 0 ? 'Expired' : `${days} days left`}</strong></div><div className="progress-track"><div style={{width:`${pct}%`}}/></div><div className="trial-dates"><span>Started<strong>{formatDate(c.trial_starts_at||c.created_at,false)}</strong></span><span>Ends<strong>{formatDate(c.trial_ends_at,false)}</strong></span></div><div className="trial-card-actions"><button className="btn btn-quiet" onClick={()=>onSelect(c)}>View details</button><button className="btn btn-quiet" disabled={!!actionBusy || days <= 0} onClick={()=>onReduce(c)}>Reduce</button><button className="btn btn-primary" disabled={!!actionBusy} onClick={()=>onExtend(c)}>Extend trial</button></div></div>})}{!clubs.length&&<EmptyState text="No trial subscriptions found."/>}</div></section>;
}

function AccessList({ clubs, onAction, actionBusy, onSelect }) {
  const blocked=clubs.filter(c=>c.status==='suspended'||daysRemaining(c.trial_ends_at)<0);
  const enabled=clubs.filter(c=>c.status==='active'&&daysRemaining(c.trial_ends_at)>=0);
  return <div className="access-layout"><section className="panel access-summary"><div className="access-summary-icon"><ShieldCheck size={22}/></div><div><h2>Access overview</h2><p>Access changes take effect through the platform authentication checks.</p></div><div className="access-summary-numbers"><div><strong>{enabled.length}</strong><span>Enabled</span></div><div><strong>{blocked.length}</strong><span>Needs attention</span></div></div></section><section className="panel table-panel"><div className="table-toolbar"><div><h2>Access requiring attention</h2><p>Suspended clubs and expired trials.</p></div><span className="attention-tag">{blocked.length} flagged</span></div><div className="access-list">{blocked.map(c=><div className="access-row" key={c.club_id}><div className="club-avatar">{initials(c.club_name)}</div><div className="access-copy"><strong>{c.club_name}</strong><span>{c.owner_email}</span></div><StatusPill club={c}/><div className="access-reason">{c.status==='suspended'?'Manually suspended': 'Trial expired'}</div><div className="row-actions"><button className="mini-btn" onClick={()=>onSelect(c)}><Eye size={15}/></button>{c.status==='suspended'&&<button className="mini-btn success-mini" disabled={!!actionBusy} onClick={()=>onAction(c,'activate')}><RotateCcw size={14}/> Restore</button>}{daysRemaining(c.trial_ends_at)<0&&<button className="mini-btn" disabled={!!actionBusy} onClick={()=>onAction(c,'extend')}>Extend</button>}</div></div>)}{!blocked.length&&<EmptyState text="No clubs currently require access attention."/>}</div></section></div>;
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

function ClubModal({ club, onClose, onAction, actionBusy }) {
  const remaining=daysRemaining(club.trial_ends_at); const active=club.status==='active';
  return <div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}><section className="detail-modal"><div className="modal-head"><div><div className="section-kicker">CLUB DETAILS</div><h2>{club.club_name}</h2></div><button className="icon-btn" onClick={onClose}><X size={19}/></button></div><div className="detail-status"><StatusPill club={club}/><span>{remaining<0?'Trial expired':`${remaining} days remaining`}</span></div><div className="detail-grid"><Detail label="Club code" value={club.club_code}/><Detail label="Club ID" value={club.club_id}/><Detail label="Owner" value={club.owner_name}/><Detail label="Owner email" value={club.owner_email}/><Detail label="Access status" value={club.status}/><Detail label="Subscription" value={club.subscription_status}/><Detail label="Trial started" value={formatDate(club.trial_starts_at||club.created_at)}/><Detail label="Trial ends" value={formatDate(club.trial_ends_at)}/><Detail label="Plan" value={club.plan}/></div><div className="modal-actions"><button className="btn btn-quiet" disabled={!!actionBusy} onClick={()=>onAction(club,'extend')}> <CalendarDays size={15}/> Extend trial</button>{club.subscription_status === 'trial' && remaining > 0 && <button className="btn btn-quiet" disabled={!!actionBusy} onClick={()=>onAction(club,'reduce')}>Reduce trial</button>}<button className={`btn ${active?'btn-danger':'btn-primary'}`} disabled={!!actionBusy} onClick={()=>onAction(club,active?'suspend':'activate')}>{active?<Ban size={15}/>:<RotateCcw size={15}/>} {active?'Suspend access':'Restore access'}</button></div></section></div>;
}
function Detail({label,value}){return <div className="detail-item"><span>{label}</span><strong>{value||'—'}</strong></div>}
function StatusPill({club}){const rem=daysRemaining(club.trial_ends_at);let cls='status-active',text='Active';if(club.status==='suspended'){cls='status-suspended';text='Suspended';}else if(rem<0){cls='status-expired';text='Expired';}else if(club.subscription_status==='trial'){cls='status-trial';text='Active / Trial';}return <span className={`status-pill ${cls}`}><i/>{text}</span>}
function EmptyState({text}){return <div className="empty-state"><Building2 size={23}/><span>{text}</span></div>}
function pageTitle(page){return ({overview:'Club overview',clubs:'Club directory',trials:'Trial management',access:'Access management'})[page]||'Club overview'}
function pageDescription(page){return ({overview:'Monitor your platform and onboard new clubs.',clubs:'View and manage every registered CueOps club.',trials:'Track trial periods and manage expiry dates.',access:'Control which clubs can access the platform.'})[page]||''}
function initials(name=''){return String(name).split(/\s+/).filter(Boolean).slice(0,2).map(x=>x[0]).join('').toUpperCase()||'CL'}
function daysRemaining(value){if(!value)return -1;return Math.ceil((new Date(value).getTime()-Date.now())/86400000)}
function formatDate(value,withTime=true){if(!value)return '—';const date=new Date(value);if(Number.isNaN(date.getTime()))return '—';return new Intl.DateTimeFormat(undefined,withTime?{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}:{day:'2-digit',month:'short',year:'numeric'}).format(date)}

export default App;
