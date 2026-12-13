import { useEffect, useState } from "react";
import api, { formatApiErrorDetail } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { Plus, Trash2, X, ShieldCheck, KeyRound, Check, Lock, Pencil, ChevronDown } from "lucide-react";
import { toast } from "sonner";

const PERMISSION_CATEGORIES = [
  { key: "view_dashboard", label: "Dashboard", desc: "View the club overview and dashboard analytics", children: [] },
  { key: "view_tables", label: "Tables", desc: "Access table status and management", children: [
    { key: "tables_create", label: "Create tables", desc: "Add a new table" },
    { key: "tables_edit", label: "Edit tables", desc: "Change table details" },
    { key: "tables_delete", label: "Delete tables", desc: "Remove a table" },
  ] },
  { key: "view_ps5", moduleKey: "bookings", label: "Bookings", desc: "Access bookings and booking stations", children: [
    { key: "ps5_create_booking", label: "Create bookings", desc: "Create a new booking" },
    { key: "ps5_cancel_booking", label: "Cancel bookings", desc: "Cancel an existing booking" },
    { key: "ps5_stations_create", label: "Add stations", desc: "Add a booking station" },
    { key: "ps5_stations_edit", label: "Edit stations", desc: "Change booking station details" },
    { key: "ps5_stations_delete", label: "Delete stations", desc: "Remove a booking station" },
  ] },
  { key: "view_memberships", moduleKey: "memberships", label: "Memberships", desc: "Access members, packages and game records", children: [
    { key: "memberships_create_member", label: "Create memberships / members", desc: "Add a member or assign a membership" },
    { key: "memberships_edit_member", label: "Edit members and credits", desc: "Update member details and credit balances" },
    { key: "memberships_delete_member", label: "Delete members", desc: "Remove a member record" },
    { key: "memberships_manage_packages", label: "Manage packages", desc: "Create, edit, activate or delete packages" },
  ] },
  { key: "view_sessions", label: "Sessions", desc: "Access the Sessions page and session history", children: [
    { key: "sessions_start", label: "Start sessions", desc: "Start a new table or game session" },
    { key: "sessions_pause", label: "Pause sessions", desc: "Pause an active session" },
    { key: "sessions_resume", label: "Resume sessions", desc: "Resume a paused session or timer" },
    { key: "sessions_extend", label: "Extend sessions", desc: "Add time to an active session" },
    { key: "sessions_end", label: "End sessions", desc: "End and bill an active session" },
    { key: "sessions_clear", label: "Clear sessions", desc: "Permanently delete session records and details" },
    { key: "sessions_add_snacks", label: "Add snacks to sessions", desc: "Add items to an active session" },
    { key: "sessions_remove_snacks", label: "Remove snacks from sessions", desc: "Remove items from an active session" },
  ] },
  { key: "view_snacks", label: "Snacks", desc: "Access snacks, drinks and categories", children: [
    { key: "snacks_create", label: "Create snacks", desc: "Add products to the menu" },
    { key: "snacks_edit", label: "Edit snacks", desc: "Change product details and stock" },
    { key: "snacks_delete", label: "Delete snacks", desc: "Remove products from the menu" },
    { key: "snacks_manage_categories", label: "Manage categories", desc: "Create, edit and delete snack categories" },
  ] },
  { key: "view_food_orders", label: "Food Orders", desc: "Access incoming and existing food orders", children: [
    { key: "food_orders_create", label: "Create orders", desc: "Create a food order" },
    { key: "food_orders_complete", label: "Complete orders", desc: "Mark an order as completed" },
    { key: "food_orders_cancel", label: "Cancel orders", desc: "Cancel or remove an order" },
    { key: "food_orders_attach", label: "Attach orders to sessions", desc: "Attach an order to a customer session" },
    { key: "food_orders_start_table", label: "Start a table from an order", desc: "Start a table session from a food order" },
  ] },
  { key: "view_expenses", label: "Expenses", desc: "Access expenses, vendors and recurring expenses", children: [
    { key: "expenses_create", label: "Create expenses", desc: "Add an expense" },
    { key: "expenses_edit", label: "Edit expenses", desc: "Change an expense" },
    { key: "expenses_delete", label: "Delete expenses", desc: "Remove an expense" },
    { key: "expenses_manage_setup", label: "Manage expense setup", desc: "Manage categories, vendors and recurring expenses" },
  ] },
  { key: "view_reports", label: "Reports", desc: "Access operational reports", children: [
    { key: "view_revenue", label: "View revenue", desc: "See revenue and payment reports" },
    { key: "view_profit", label: "View profit", desc: "See net profit and P&L reports" },
  ] },
  { key: "view_settings", label: "Settings", desc: "Access club settings and game pricing", children: [
    { key: "settings_update", label: "Change settings", desc: "Update club-wide settings and pricing" },
  ] },
  { key: "view_credit", moduleKey: "credit_management", label: "Credit Management", desc: "Access customer balances and credit history", children: [
    { key: "credit_create_customer", label: "Create credit customers", desc: "Add a customer to credit management" },
    { key: "credit_edit_customer", label: "Edit credit customers", desc: "Change customer details" },
    { key: "credit_delete_customer", label: "Delete credit customers", desc: "Remove a credit customer" },
    { key: "credit_record_payment", label: "Record payments", desc: "Record a payment against customer credit" },
  ] },
  { key: "view_staff", label: "Staff", desc: "Staff account administration is restricted to admins", children: [], adminOnly: true },
];

const PERMISSION_LABELS = Object.fromEntries(
  PERMISSION_CATEGORIES.flatMap((category) => [
    [category.key, { label: category.label, desc: category.desc }],
    ...category.children.map((child) => [child.key, { label: child.label, desc: child.desc }]),
  ])
);


export default function Staff() {
  const { user, refresh } = useAuth();
  const [users, setUsers] = useState([]);
  const [moduleAccess, setModuleAccess] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [modal, setModal] = useState(false);
  const [permModal, setPermModal] = useState(null);
  const [pwModal, setPwModal] = useState(null);
  const [nameModal, setNameModal] = useState(null);
  const [f, setF] = useState({ name: "", email: "", password: "", role: "staff" });

  const load = async () => {
    try {
      setLoading(true);
      setError("");
      // Load the staff list independently. A failure to retrieve feature metadata
      // must not prevent the Staff page itself from opening.
      const { data: usersData } = await api.get("/users");
      setUsers(usersData);

      try {
        const { data: permissionData } = await api.get("/permissions/available");
        const access = permissionData?.module_access;
        if (!access || !["bookings", "memberships", "credit_management"].every((key) => typeof access[key] === "boolean")) {
          throw new Error("The server returned incomplete module availability.");
        }
        setModuleAccess(access);
      } catch (permissionError) {
        console.error("Unable to load club module availability:", permissionError);
        // Never assume modules are enabled when the Super Admin settings cannot be verified.
        setModuleAccess(null);
      }
    } catch (e) {
      setError(formatApiErrorDetail(e.response?.data?.detail) || "Unable to load team members. Please try again.");
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);

  const openPermissions = async (staffUser) => {
    try {
      // Refresh both sources whenever the modal opens so changes made in the
      // Super Admin panel are reflected immediately, without relying on stale page state.
      const [usersResponse, permissionsResponse] = await Promise.all([
        api.get("/users"),
        api.get("/permissions/available"),
      ]);
      const access = permissionsResponse.data?.module_access;
      if (!access || !["bookings", "memberships", "credit_management"].every((key) => typeof access[key] === "boolean")) {
        throw new Error("The server returned incomplete module availability.");
      }
      setUsers(usersResponse.data);
      setModuleAccess(access);
      const latestUser = usersResponse.data.find((item) => item.id === staffUser.id) || staffUser;
      setPermModal(latestUser);
    } catch (permissionError) {
      console.error("Unable to refresh staff permission availability:", permissionError);
      toast.error("Unable to verify Super Admin module settings. Please retry before editing permissions.");
    }
  };

  const create = async () => {
    try { await api.post("/users", f); toast.success("User created"); setModal(false); setF({ name: "", email: "", password: "", role: "staff" }); load(); }
    catch (e) { toast.error(formatApiErrorDetail(e.response?.data?.detail)); }
  };
  const remove = async (id) => {
    if (!window.confirm("Delete this user?")) return;
    try { await api.delete(`/users/${id}`); toast.success("Deleted"); load(); }
    catch (e) { toast.error(formatApiErrorDetail(e.response?.data?.detail)); }
  };
  const savePermissions = async (userId, perms) => {
    try {
      await api.put(`/users/${userId}/permissions`, { permissions: perms });
      toast.success("Permissions updated · staff will see changes within seconds");
      setPermModal(null); load(); refresh?.();
    } catch (e) { toast.error(formatApiErrorDetail(e.response?.data?.detail)); }
  };
  const resetPassword = async (userId, newPassword) => {
    try {
      const { data } = await api.put(`/users/${userId}/password`, { password: newPassword });
      toast.success(data.message || "Password reset");
      setPwModal(null);
    } catch (e) { toast.error(formatApiErrorDetail(e.response?.data?.detail)); }
  };

  const updateDisplayName = async (userId, name) => {
    try {
      await api.put(`/users/${userId}/name`, { name });
      toast.success("Display name updated");
      setNameModal(null);
      await load();
      if (userId === user?.id) await refresh?.();
    } catch (e) { toast.error(formatApiErrorDetail(e.response?.data?.detail) || "Unable to update name"); }
  };

  return (
    <div className="space-y-6" data-testid="staff-page">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-xs uppercase tracking-[0.25em] text-green-500 font-bold mb-2">Team</div>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">Staff & Permissions</h1>
          <p className="text-gray-400 mt-2 text-sm">{users.length} member{users.length !== 1 && "s"} · configure what each staff can access</p>
        </div>
        <button data-testid="add-user-btn" onClick={() => setModal(true)} className="h-12 px-5 rounded-xl bg-green-700 hover:bg-green-800 text-white font-semibold flex items-center gap-2"><Plus className="w-4 h-4" /> Add User</button>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4" aria-label="Loading team members">
          {Array.from({ length: 4 }).map((_, index) => (
            <div key={index} className="bg-[#141414] border border-[#262626] rounded-2xl p-5 animate-pulse">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-xl bg-[#262626]" />
                <div className="flex-1 space-y-2">
                  <div className="h-4 w-2/5 rounded bg-[#262626]" />
                  <div className="h-3 w-3/5 rounded bg-[#202020]" />
                  <div className="h-3 w-1/5 rounded bg-[#202020]" />
                </div>
              </div>
              <div className="mt-5 pt-4 border-t border-[#1c1c1c]">
                <div className="h-3 w-32 rounded bg-[#202020]" />
              </div>
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-red-500/20 bg-[#141414] px-6 py-14 text-center">
          <h3 className="text-lg font-semibold text-white">Unable to load staff</h3>
          <p className="mt-2 text-sm text-gray-400">{error}</p>
          <button onClick={load} className="mt-5 h-10 px-5 rounded-xl bg-green-700 hover:bg-green-800 text-white text-sm font-semibold">Retry</button>
        </div>
      ) : users.length === 0 ? (
        <div className="rounded-2xl border border-[#262626] bg-[#141414] px-6 py-14 text-center text-sm text-gray-500">
          No team members found.
        </div>
      ) : (
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 sm:gap-4">
        {users.map((u) => {
          const grantedCount = u.role === "admin"
            ? Object.keys(PERMISSION_LABELS).length
            : Object.entries(u.permissions || {}).filter(([, value]) => value).length;
          const totalPermissions = Object.keys(PERMISSION_LABELS).length;
          const isAdmin = u.role === "admin";

          return (
            <div
              key={u.id}
              className="rounded-2xl border border-[#262626] bg-[#141414] p-4 sm:p-5 transition-colors hover:border-[#383838]"
              data-testid={`user-${u.email}`}
            >
              <div className="flex items-start gap-3 min-w-0">
                <div className={`h-11 w-11 shrink-0 rounded-xl flex items-center justify-center text-sm font-bold border ${
                  isAdmin
                    ? "bg-green-500/10 border-green-500/20 text-green-400"
                    : "bg-blue-500/10 border-blue-500/20 text-blue-400"
                }`}>
                  {(u.name || u.email || "?").trim().charAt(0).toUpperCase()}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold text-white truncate">{u.name}</h3>
                    <span className={`text-[10px] font-bold uppercase tracking-wider rounded-md px-2 py-1 ${
                      isAdmin
                        ? "bg-green-500/10 text-green-400"
                        : "bg-blue-500/10 text-blue-400"
                    }`}>
                      {u.role}
                    </span>
                  </div>
                  <p className="mt-1 text-xs sm:text-sm text-gray-500 truncate">{u.email}</p>
                  <p className="mt-2 text-xs text-gray-400">
                    {isAdmin ? (
                      <span className="text-green-400 font-medium">Full access</span>
                    ) : (
                      <>
                        <span className="text-white font-semibold tabular-nums">{grantedCount}</span>
                        <span className="text-gray-500"> / {totalPermissions} permissions enabled</span>
                      </>
                    )}
                  </p>
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-[#242424] flex flex-wrap items-center gap-2">
                {isAdmin ? (
                  <button
                    data-testid={`edit-name-${u.email}`}
                    onClick={() => setNameModal(u)}
                    className="h-9 px-3 rounded-lg bg-[#202020] hover:bg-[#292929] border border-[#303030] text-gray-200 text-xs font-medium inline-flex items-center gap-1.5"
                  >
                    <Pencil className="w-3.5 h-3.5" /> Edit name
                  </button>
                ) : (
                  <button
                    data-testid={`edit-perms-${u.email}`}
                    onClick={() => openPermissions(u)}
                    className="h-9 px-3 rounded-lg bg-[#202020] hover:bg-[#292929] border border-[#303030] text-gray-200 text-xs font-medium inline-flex items-center gap-1.5"
                  >
                    <KeyRound className="w-3.5 h-3.5" /> Edit permissions
                  </button>
                )}

                {u.id !== user.id && (
                  <>
                    <button
                      data-testid={`reset-password-${u.email}`}
                      onClick={() => setPwModal(u)}
                      title="Reset password"
                      className="h-9 px-3 rounded-lg bg-[#202020] hover:bg-[#292929] border border-[#303030] text-gray-400 hover:text-amber-300 text-xs font-medium inline-flex items-center gap-1.5"
                    >
                      <Lock className="w-3.5 h-3.5" /> Reset password
                    </button>
                    <button
                      data-testid={`delete-user-${u.email}`}
                      onClick={() => remove(u.id)}
                      title="Delete user"
                      aria-label={`Delete ${u.name}`}
                      className="h-9 w-9 rounded-lg bg-[#202020] hover:bg-red-500/10 border border-[#303030] hover:border-red-500/30 text-gray-500 hover:text-red-400 inline-flex items-center justify-center ml-auto"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
      )}

      {modal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setModal(false)}>
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md bg-[#141414] border border-[#262626] rounded-2xl">
            <div className="flex items-center justify-between p-5 border-b border-[#262626]">
              <h3 className="text-lg font-bold">Add Team Member</h3>
              <button onClick={() => setModal(false)} className="w-8 h-8 rounded-lg hover:bg-[#1c1c1c] flex items-center justify-center"><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={(e) => { e.preventDefault(); create(); }} className="p-5 space-y-3" data-testid="user-form">
              {[[f.role === "admin" ? "Admin Name" : "Full Name", "name", "text"], ["Email", "email", "email"], ["Password", "password", "password"]].map(([label, k, type]) => (
                <div key={k}>
                  <div className="text-xs uppercase tracking-wider text-gray-400 font-semibold mb-1.5">{label}</div>
                  <input required type={type} value={f[k]} data-testid={`form-${k}`} onChange={(e) => setF({ ...f, [k]: e.target.value })} className="w-full h-11 px-3 rounded-lg bg-[#0f0f0f] border border-[#262626] text-white focus:outline-none focus:border-green-700" />
                </div>
              ))}
              <div>
                <div className="text-xs uppercase tracking-wider text-gray-400 font-semibold mb-1.5">Role</div>
                <select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} data-testid="form-role" className="w-full h-11 px-3 rounded-lg bg-[#0f0f0f] border border-[#262626] text-white focus:outline-none focus:border-green-700">
                  <option value="staff">Staff</option>
                  <option value="admin">Admin</option>
                </select>
                <div className="text-xs text-gray-500 mt-1.5">{f.role === "admin" ? "Admin has full access. Enter the name that should appear in the top bar and staff list." : "Staff gets default permissions. Configure them after creation."}</div>
              </div>
              <button type="submit" data-testid="user-submit" className="w-full h-12 rounded-xl bg-green-700 hover:bg-green-800 text-white font-semibold">Create User</button>
            </form>
          </div>
        </div>
      )}

      {permModal && <PermissionsModal user={permModal} moduleAccess={moduleAccess} onClose={() => setPermModal(null)} onSave={(p) => savePermissions(permModal.id, p)} />}
      {pwModal && <ResetPasswordModal target={pwModal} onClose={() => setPwModal(null)} onSave={(pw) => resetPassword(pwModal.id, pw)} />}
      {nameModal && <EditNameModal target={nameModal} onClose={() => setNameModal(null)} onSave={(name) => updateDisplayName(nameModal.id, name)} />}
    </div>
  );
}

function PermissionsModal({ user, moduleAccess, onClose, onSave }) {
  const visibleCategories = PERMISSION_CATEGORIES.filter((category) => {
    // Super Admin module switches are authoritative: only enabled modules appear
    // in the staff permission editor. Other staff permissions remain unchanged.
    if (!category.moduleKey) return true;
    return moduleAccess?.[category.moduleKey] === true;
  });
  const visiblePermissionKeys = visibleCategories.flatMap((category) => [
    category.key,
    ...category.children.map((child) => child.key),
  ]);
  const [perms, setPerms] = useState(() => {
    const init = {};
    Object.keys(PERMISSION_LABELS).forEach((key) => {
      init[key] = visiblePermissionKeys.includes(key) && !!(user.permissions || {})[key];
    });
    return init;
  });
  const [expanded, setExpanded] = useState("view_sessions");

  const toggleParent = (category) => {
    if (category.adminOnly) return;
    setPerms((current) => {
      const enabled = !current[category.key];
      const next = { ...current, [category.key]: enabled };
      if (!enabled) category.children.forEach((child) => { next[child.key] = false; });
      return next;
    });
  };

  const toggleChild = (category, child) => {
    setPerms((current) => ({
      ...current,
      [category.key]: true,
      [child.key]: !current[child.key],
    }));
  };

  const enabledCount = visiblePermissionKeys.filter((key) => perms[key]).length;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <div
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-2xl max-h-[94dvh] sm:max-h-[90dvh] bg-[#141414] border border-[#262626] rounded-t-2xl sm:rounded-2xl flex flex-col overflow-hidden shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-label={`${user.name}'s permissions`}
      >
        <div className="flex items-start justify-between gap-3 p-4 sm:p-5 border-b border-[#262626] shrink-0">
          <div className="min-w-0">
            <h3 className="text-base sm:text-lg font-bold flex items-center gap-2"><KeyRound className="w-4 h-4 text-green-400 shrink-0" /> <span className="truncate">{user.name}&apos;s Permissions</span></h3>
            <p className="text-xs text-gray-400 mt-1.5">Enable a module to show its sidebar item. Then grant only the actions this staff member needs.</p>
            <p className="text-[11px] text-gray-500 mt-1">{enabledCount} permissions enabled · View access is on by default · Actions are off by default</p>
          </div>
          <button onClick={onClose} data-testid="close-perms" aria-label="Close permissions" className="w-9 h-9 rounded-lg hover:bg-[#1c1c1c] flex items-center justify-center shrink-0"><X className="w-4 h-4" /></button>
        </div>

        <div className="p-3 sm:p-5 space-y-2.5 overflow-y-auto min-h-0 overscroll-contain">
          {visibleCategories.map((category) => {
            const isOpen = expanded === category.key;
            const activeChildren = category.children.filter((child) => perms[child.key]).length;
            return (
              <section key={category.key} className={`rounded-xl border overflow-hidden ${perms[category.key] ? "border-green-700/35 bg-green-950/10" : "border-[#2a2a2a] bg-[#101010]"}`}>
                <div className="p-3 sm:p-4 flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-sm text-white">{category.label}</div>
                    <div className="text-[11px] sm:text-xs text-gray-500 mt-0.5 leading-relaxed">{category.desc}</div>
                    {!category.adminOnly && category.children.length > 0 && (
                      <div className="text-[10px] text-gray-500 mt-1">{activeChildren} of {category.children.length} actions enabled</div>
                    )}
                  </div>
                  {category.adminOnly ? (
                    <span className="text-[10px] sm:text-xs text-amber-300 border border-amber-500/20 bg-amber-500/10 rounded-lg px-2.5 py-2 shrink-0">Admin only</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => toggleParent(category)}
                      aria-label={`${perms[category.key] ? "Disable" : "Enable"} ${category.label}`}
                      aria-pressed={!!perms[category.key]}
                      data-testid={`perm-toggle-${category.key}`}
                      className={`w-12 h-7 rounded-full flex items-center transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-500 ${perms[category.key] ? "bg-green-600 justify-end" : "bg-[#303030] justify-start"}`}
                    >
                      <span className="w-5 h-5 rounded-full bg-white shadow mx-1 flex items-center justify-center">
                        {perms[category.key] && <Check className="w-3 h-3 text-green-700" />}
                      </span>
                    </button>
                  )}
                  {category.children.length > 0 && (
                    <button type="button" onClick={() => setExpanded(isOpen ? "" : category.key)} aria-label={`${isOpen ? "Collapse" : "Expand"} ${category.label}`} aria-expanded={isOpen} className="w-9 h-9 rounded-lg bg-[#1c1c1c] border border-[#303030] flex items-center justify-center text-gray-300 shrink-0">
                      <ChevronDown className={`w-4 h-4 transition-transform ${isOpen ? "rotate-180" : ""}`} />
                    </button>
                  )}
                </div>

                {isOpen && category.children.length > 0 && (
                  <div className="border-t border-[#262626] divide-y divide-[#222]">
                    {category.children.map((child) => (
                      <button
                        key={child.key}
                        type="button"
                        onClick={() => toggleChild(category, child)}
                        disabled={!perms[category.key]}
                        aria-pressed={!!perms[child.key]}
                        data-testid={`perm-toggle-${child.key}`}
                        className={`w-full min-h-[58px] px-3 sm:px-4 py-2.5 flex items-center gap-3 text-left transition-colors ${!perms[category.key] ? "opacity-40 cursor-not-allowed" : "hover:bg-white/[0.03]"}`}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block text-xs sm:text-sm font-medium text-gray-200">{child.label}</span>
                          <span className="block text-[10px] sm:text-xs text-gray-500 mt-0.5">{child.desc}</span>
                        </span>
                        <span className={`w-10 h-6 rounded-full flex items-center transition-colors shrink-0 ${perms[child.key] ? "bg-green-600 justify-end" : "bg-[#303030] justify-start"}`}>
                          <span className="w-4 h-4 rounded-full bg-white shadow mx-1" />
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>

        <div className="p-3 sm:p-5 border-t border-[#262626] flex gap-2 sm:gap-3 shrink-0 bg-[#141414] pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button onClick={onClose} className="flex-1 h-11 rounded-xl bg-[#1c1c1c] hover:bg-[#262626] border border-[#262626] text-gray-300 font-medium text-sm">Cancel</button>
          <button onClick={() => onSave(Object.fromEntries(Object.entries(perms).map(([key, value]) => [key, visiblePermissionKeys.includes(key) ? value : false])))} data-testid="save-perms" className="flex-1 h-11 rounded-xl bg-green-700 hover:bg-green-800 text-white font-semibold text-sm">Save Permissions</button>
        </div>
      </div>
    </div>
  );
}

function ResetPasswordModal({ target, onClose, onSave }) {
  const [pw, setPw] = useState("");
  const [confirm, setConfirm] = useState("");
  const submit = (e) => {
    e.preventDefault();
    if (pw.length < 4) return toast.error("Password must be at least 4 characters");
    if (pw !== confirm) return toast.error("Passwords do not match");
    onSave(pw);
  };
  const generate = () => {
    const rand = Math.random().toString(36).slice(2, 10);
    setPw(rand); setConfirm(rand);
    navigator.clipboard?.writeText(rand);
    toast.success("Generated & copied to clipboard");
  };
  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-4" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md bg-[#141414] border border-[#262626] rounded-2xl">
        <div className="flex items-center justify-between p-5 border-b border-[#262626]">
          <div>
            <h3 className="text-lg font-bold flex items-center gap-2"><Lock className="w-4 h-4 text-amber-400" /> Reset Password</h3>
            <p className="text-xs text-gray-500 mt-1">For <span className="text-gray-300 font-semibold">{target.email}</span></p>
          </div>
          <button onClick={onClose} className="w-8 h-8 rounded-lg hover:bg-[#1c1c1c] flex items-center justify-center"><X className="w-4 h-4" /></button>
        </div>
        <form onSubmit={submit} className="p-5 space-y-3" data-testid="reset-pw-form">
          <div>
            <div className="text-xs uppercase tracking-wider text-gray-400 font-semibold mb-1.5 flex items-center justify-between">
              <span>New Password</span>
              <button type="button" onClick={generate} className="text-green-500 hover:text-green-400 text-[10px] normal-case tracking-normal" data-testid="pw-generate">Generate strong</button>
            </div>
            <input required minLength={4} type="text" value={pw} onChange={(e) => setPw(e.target.value)} data-testid="new-pw" className="w-full h-11 px-3 rounded-lg bg-[#0f0f0f] border border-[#262626] text-white focus:outline-none focus:border-amber-500 font-mono" placeholder="At least 4 characters" />
          </div>
          <div>
            <div className="text-xs uppercase tracking-wider text-gray-400 font-semibold mb-1.5">Confirm Password</div>
            <input required type="text" value={confirm} onChange={(e) => setConfirm(e.target.value)} data-testid="confirm-pw" className="w-full h-11 px-3 rounded-lg bg-[#0f0f0f] border border-[#262626] text-white focus:outline-none focus:border-amber-500 font-mono" />
          </div>
          <div className="text-xs text-amber-300/80 bg-amber-500/10 border border-amber-500/20 p-3 rounded-lg">
            The staff member will need to sign in again with this new password.
          </div>
          <div className="flex gap-3 pt-2">
            <button type="button" onClick={onClose} className="flex-1 h-11 rounded-xl bg-[#1c1c1c] hover:bg-[#262626] border border-[#262626] text-gray-300 font-medium">Cancel</button>
            <button type="submit" data-testid="save-pw" className="flex-1 h-11 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-semibold">Reset Password</button>
          </div>
        </form>
      </div>
    </div>
  );
}


function EditNameModal({ target, onClose, onSave }) {
  const [name, setName] = useState(target.name || "");
  const submit = (e) => {
    e.preventDefault();
    const clean = name.trim().replace(/\s+/g, " ");
    if (!clean) return toast.error("Please enter a display name");
    onSave(clean);
  };
  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md bg-[#141414] border border-[#262626] rounded-2xl">
        <div className="flex items-center justify-between p-5 border-b border-[#262626]">
          <div>
            <h3 className="text-lg font-bold">Edit Admin Name</h3>
            <p className="text-xs text-gray-500 mt-1">This name appears in the top bar and staff list.</p>
          </div>
          <button type="button" onClick={onClose} className="w-8 h-8 rounded-lg hover:bg-[#1c1c1c] flex items-center justify-center"><X className="w-4 h-4" /></button>
        </div>
        <form onSubmit={submit} className="p-5 space-y-4">
          <div>
            <label className="text-xs uppercase tracking-wider text-gray-400 font-semibold">Admin display name</label>
            <input autoFocus required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="Enter admin name" className="mt-2 w-full h-11 px-3 rounded-lg bg-[#0f0f0f] border border-[#262626] text-white focus:outline-none focus:border-green-700" />
          </div>
          <div className="flex gap-3">
            <button type="button" onClick={onClose} className="flex-1 h-11 rounded-xl bg-[#1c1c1c] border border-[#262626] text-gray-300 font-medium">Cancel</button>
            <button type="submit" className="flex-1 h-11 rounded-xl bg-green-700 hover:bg-green-800 text-white font-semibold">Save Name</button>
          </div>
        </form>
      </div>
    </div>
  );
}
