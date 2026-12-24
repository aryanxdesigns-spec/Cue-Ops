import { useEffect, useMemo, useState } from "react";
import api, { formatApiErrorDetail } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  Plus, Trash2, X, ShieldCheck, KeyRound, Check, Lock, Pencil,
  Search, ChevronDown, ChevronUp, Eye, EyeOff, Users,
  LayoutDashboard, CircleDollarSign, CalendarDays, Monitor,
  Table2, Clock3, Utensils, ClipboardList, Settings2,
  CreditCard, Package, RotateCcw, CheckCheck,
} from "lucide-react";
import { toast } from "sonner";

const PERMISSION_GROUPS = [
  {
    id: "dashboard", title: "Dashboard", description: "Dashboard visibility and business overview.", icon: LayoutDashboard,
    items: [
      ["view_dashboard", "View dashboard", "Access dashboard cards, activity and operational overview.", "module"],
      ["view_dashboard_financials", "View dashboard financial figures", "See revenue and financial figures on dashboard cards."],
    ],
  },
  {
    id: "tables", title: "Tables", description: "Table visibility and table configuration.", icon: Table2,
    items: [
      ["view_tables", "View tables", "See table status, availability and table details.", "module"],
      ["tables_create", "Create tables", "Add new tables to the club."],
      ["tables_edit", "Edit tables", "Change table details and QR settings."],
      ["tables_delete", "Delete tables", "Remove tables from the club."],
    ],
  },
  {
    id: "games", title: "Games", description: "Game catalogue and game pricing.", icon: Monitor,
    items: [["view_games", "View games", "See the configured games.", "module"], ["games_create", "Create games", "Add games."], ["games_edit", "Edit games", "Change game details."], ["games_deactivate", "Deactivate games", "Disable games without deleting history."], ["games_manage_pricing", "Manage game pricing", "Change game rates and pricing rules."]],
  },
  {
    id: "table-types", title: "Table configurations", description: "Configure table types and assign available games.", icon: Table2,
    items: [["view_table_types", "View table configurations", "See table configuration definitions.", "module"], ["table_types_create", "Create configurations", "Add a table configuration."], ["table_types_edit", "Edit configurations", "Change configuration details."], ["table_types_delete", "Delete configurations", "Remove unused configurations."], ["table_types_assign_games", "Assign games", "Choose which games a configuration supports."]],
  },
  {
    id: "qr", title: "QR management", description: "Staff controls for table QR codes. Customer QR access remains public and separate.", icon: Eye,
    items: [["view_qr", "View QR codes", "Open table QR management.", "module"], ["qr_download_print", "Download and print QR", "Copy, download or print table QR codes."], ["qr_enable_disable", "Enable or disable QR", "Turn customer QR access on or off."], ["qr_regenerate", "Regenerate QR links", "Replace a table's public QR token."], ["view_qr_pin", "View customer QR PIN", "View the sensitive session PIN used for customer access."]],
  },
  {
    id: "bookings", title: "Bookings", description: "Advance bookings and reservation actions.", icon: CalendarDays,
    items: [
      ["view_bookings", "View bookings", "See booking schedules and booking details.", "module"],
      ["bookings_create", "Create bookings", "Create and confirm bookings."],
      ["bookings_cancel", "Cancel bookings", "Cancel existing bookings."],
      ["ps5_create_booking", "Create PS5 bookings", "Create PS5 station bookings."],
      ["ps5_cancel_booking", "Cancel PS5 bookings", "Cancel PS5 station bookings."],
    ],
  },
  {
    id: "sessions", title: "Sessions & Timers", description: "Control active sessions, timers and session orders.", icon: Clock3,
    items: [
      ["view_sessions", "View sessions", "See active, paused and completed sessions.", "module"],
      ["sessions_start", "Start sessions", "Start a table or game session."],
      ["sessions_pause", "Pause sessions", "Pause an active session timer."],
      ["sessions_resume", "Resume sessions", "Resume a paused session timer."],
      ["sessions_extend", "Extend sessions", "Add time to an active session."],
      ["sessions_end", "End sessions", "End a session and proceed to billing."],
      ["sessions_clear", "Clear sessions", "Permanently clear session details. This is a sensitive action."],
      ["sessions_add_snacks", "Add snacks to sessions", "Add snacks or items to a running session."],
      ["sessions_remove_snacks", "Remove session items", "Remove snacks or items from a session."],
    ],
  },
  {
    id: "memberships", title: "Memberships", description: "Member records, packages and membership operations.", icon: Users,
    items: [
      ["view_memberships", "View memberships", "See member records, credits and membership details.", "module"],
      ["memberships_create_member", "Create members", "Register new members."],
      ["memberships_edit_member", "Edit members", "Update member details and membership information."],
      ["memberships_delete_member", "Delete members", "Remove member records."],
      ["memberships_manage_packages", "Manage packages", "Create, edit and delete membership packages."],
    ],
  },
  {
    id: "snacks", title: "Snacks & Inventory", description: "Snack catalogue and category management.", icon: Package,
    items: [
      ["view_snacks", "View snacks", "See snacks, prices and categories.", "module"],
      ["snacks_create", "Create snacks", "Add snacks or drinks to the catalogue."],
      ["snacks_edit", "Edit snacks", "Change snack names, prices and details."],
      ["snacks_delete", "Delete snacks", "Remove snacks from the catalogue."],
      ["snacks_manage_categories", "Manage categories", "Create, edit and delete snack categories."],
    ],
  },
  {
    id: "orders", title: "Food Orders", description: "Order handling and kitchen workflow.", icon: Utensils,
    items: [
      ["view_food_orders", "View food orders", "See incoming orders and order details.", "module"],
      ["food_orders_create", "Create orders", "Create food orders manually."],
      ["food_orders_cancel", "Cancel orders", "Cancel food orders."],
      ["food_orders_attach", "Attach to sessions", "Attach an order to a customer session."],
      ["food_orders_start_table", "Start table from order", "Start a table session from a food order."],
    ],
  },
  {
    id: "kitchen", title: "Kitchen", description: "Kitchen display and order preparation workflow.", icon: Utensils,
    items: [["view_kitchen", "View kitchen queue", "Access kitchen preparation queue.", "module"], ["kitchen_approve_orders", "Approve or reject requests", "Accept or reject customer order requests."], ["kitchen_update_status", "Update preparation status", "Move items through preparation and served states."]],
  },
  {
    id: "expenses", title: "Expenses", description: "Expense records, vendors and recurring expenses.", icon: CircleDollarSign,
    items: [
      ["view_expenses", "View expenses", "See expense records and expense reports.", "module"],
      ["expenses_create", "Create expenses", "Record a new expense."],
      ["expenses_edit", "Edit expenses", "Update existing expense records."],
      ["expenses_delete", "Delete expenses", "Delete expense records."],
      ["expenses_manage_setup", "Manage expense setup", "Manage vendors, categories and recurring expense settings."],
    ],
  },
  {
    id: "reports", title: "Reports & Finance", description: "Operational reports and sensitive financial visibility.", icon: ClipboardList,
    items: [
      ["view_reports", "View reports", "Access general operational reports.", "module"],
      ["view_revenue", "View revenue", "See revenue totals and payment reports."],
      ["view_profit", "View profit", "See profit, margins and profit-and-loss information."],
      ["reports_export", "Export reports", "Download report data."],
    ],
  },
  {
    id: "credit", title: "Customer Credit", description: "Customer credit balances and payments.", icon: CreditCard,
    items: [
      ["view_credit", "View customer credit", "See customer credit accounts and balances.", "module"],
      ["view_customer_sensitive_data", "View sensitive customer data", "See protected customer contact and identity details."],
      ["credit_import", "Import credit customers", "Import customer credit records."],
      ["credit_export", "Export credit data", "Download customer credit records."],
      ["credit_create_customer", "Create credit customers", "Create customer credit accounts."],
      ["credit_edit_customer", "Edit credit customers", "Update customer credit details."],
      ["credit_delete_customer", "Delete credit customers", "Remove customer credit accounts."],
      ["credit_record_payment", "Record credit payments", "Record payments against customer credit."],
    ],
  },
  {
    id: "settings", title: "Settings", description: "Club-wide configuration. Grant carefully.", icon: Settings2,
    items: [
      ["view_settings", "View settings", "Open club settings and configuration pages.", "module"],
      ["settings_update", "Update settings", "Change club-wide settings and operational configuration."],
    ],
  },
  {
    id: "happy-hours", title: "Happy Hours", description: "Scheduled discounts and promotional pricing.", icon: Clock3,
    items: [["view_happy_hours", "View Happy Hours", "See scheduled promotions.", "module"], ["happy_hours_create", "Create Happy Hours", "Create promotional schedules."], ["happy_hours_edit", "Edit Happy Hours", "Change discounts, games and schedules."], ["happy_hours_delete", "Delete Happy Hours", "Remove promotional packages."]],
  },
  {
    id: "live-tv", title: "Live TV", description: "Club display screens and public links.", icon: Monitor,
    items: [["view_live_tv", "View Live TV", "Open Live TV overview and manage screens.", "module"], ["live_tv_create", "Create TV screens", "Create new public display screens."], ["live_tv_edit", "Edit TV screens", "Change TV content and display configuration."], ["live_tv_delete", "Delete TV screens", "Delete screens and revoke their public links."], ["live_tv_rotate_link", "Regenerate TV links", "Replace a public TV link and invalidate the old link."]],
  },
  {
    id: "staff", title: "Staff management", description: "Delegated team administration. Grant only to trusted managers.", icon: ShieldCheck,
    items: [["view_staff", "View staff", "View team members and their access.", "module"], ["staff_create", "Create staff accounts", "Invite or create staff accounts."], ["staff_edit", "Edit staff", "Edit staff member details."], ["staff_deactivate", "Deactivate staff", "Remove staff access."], ["staff_manage_roles", "Manage custom roles", "Create, edit and delete custom permission roles."], ["staff_assign_permissions", "Assign permissions", "Assign custom roles and individual permissions."], ["staff_reset_password", "Reset staff passwords", "Reset passwords for managed staff accounts."]],
  },
  {
    id: "activity", title: "Activity Log", description: "Review staff and system activity history.", icon: RotateCcw,
    items: [
      ["view_activity_log", "View activity log", "See audit history and staff activity."],
    ],
  },
];

const ALL_UI_PERMISSION_KEYS = PERMISSION_GROUPS.flatMap((group) => group.items.map(([key]) => key));
const MODULE_PERMISSION_KEYS = new Set(PERMISSION_GROUPS.flatMap((group) => group.items.filter((item) => item[3] === "module").map(([key]) => key)));
const PERMISSION_PARENT = {
  tables_create: "view_tables", tables_edit: "view_tables", tables_delete: "view_tables",
  table_types_create: "view_table_types", table_types_edit: "view_table_types", table_types_delete: "view_table_types", table_types_assign_games: "view_table_types",
  games_create: "view_games", games_edit: "view_games", games_deactivate: "view_games", games_manage_pricing: "view_games",
  qr_download_print: "view_qr", qr_enable_disable: "view_qr", qr_regenerate: "view_qr", view_qr_pin: "view_qr",
  bookings_create: "view_bookings", bookings_cancel: "view_bookings", ps5_create_booking: "view_bookings", ps5_cancel_booking: "view_bookings",
  sessions_start: "view_sessions", sessions_pause: "view_sessions", sessions_resume: "view_sessions", sessions_extend: "view_sessions", sessions_end: "view_sessions", sessions_clear: "view_sessions", sessions_add_snacks: "view_sessions", sessions_remove_snacks: "view_sessions",
  memberships_create_member: "view_memberships", memberships_edit_member: "view_memberships", memberships_delete_member: "view_memberships", memberships_manage_packages: "view_memberships",
  snacks_create: "view_snacks", snacks_edit: "view_snacks", snacks_delete: "view_snacks", snacks_manage_categories: "view_snacks",
  food_orders_create: "view_food_orders", food_orders_complete: "view_food_orders", food_orders_cancel: "view_food_orders", food_orders_attach: "view_food_orders", food_orders_start_table: "view_food_orders",
  kitchen_approve_orders: "view_kitchen", kitchen_update_status: "view_kitchen",
  expenses_create: "view_expenses", expenses_edit: "view_expenses", expenses_delete: "view_expenses", expenses_manage_setup: "view_expenses",
  view_revenue: "view_reports", view_profit: "view_reports", reports_export: "view_reports",
  view_dashboard_financials: "view_dashboard",
  view_customer_sensitive_data: "view_credit", credit_import: "view_credit", credit_export: "view_credit",
  credit_create_customer: "view_credit", credit_edit_customer: "view_credit", credit_delete_customer: "view_credit", credit_record_payment: "view_credit",
  settings_update: "view_settings",
  happy_hours_create: "view_happy_hours", happy_hours_edit: "view_happy_hours", happy_hours_delete: "view_happy_hours",
  live_tv_create: "view_live_tv", live_tv_edit: "view_live_tv", live_tv_delete: "view_live_tv", live_tv_rotate_link: "view_live_tv",
  staff_create: "view_staff", staff_edit: "view_staff", staff_deactivate: "view_staff", staff_manage_roles: "view_staff", staff_assign_permissions: "view_staff", staff_reset_password: "view_staff",
};
export default function Staff() {
  const { user, refresh } = useAuth();
  const canCreateStaff = user?.role === "admin" || !!user?.permissions?.staff_create;
  const canAssignPermissions = user?.role === "admin" || !!user?.permissions?.staff_assign_permissions;
  const canEditStaff = user?.role === "admin" || !!user?.permissions?.staff_edit;
  const canManageRoles = user?.role === "admin" || !!user?.permissions?.staff_manage_roles;
  const canResetStaffPassword = user?.role === "admin" || !!user?.permissions?.staff_reset_password;
  const canRemoveStaff = user?.role === "admin" || !!user?.permissions?.staff_deactivate;
  const [users, setUsers] = useState([]);
  const [roles, setRoles] = useState([]);
  const [roleModal, setRoleModal] = useState(null);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState(false);
  const [permModal, setPermModal] = useState(null);
  const [pwModal, setPwModal] = useState(null);
  const [f, setF] = useState({ name: "", email: "", password: "", role: "staff", custom_role_id: "" });

  const load = async () => {
    try {
      const { data } = await api.get("/users");
      setUsers(Array.isArray(data) ? data : []);
      try { const roleResponse = await api.get("/staff-roles"); setRoles(Array.isArray(roleResponse.data) ? roleResponse.data : []); } catch (_) { setRoles([]); }
    } catch (error) {
      toast.error(formatApiErrorDetail(error.response?.data?.detail));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);

  const create = async () => {
    try {
      await api.post("/users", f);
      toast.success("User created");
      setModal(false);
      setF({ name: "", email: "", password: "", role: "staff", custom_role_id: "" });
      await load();
    } catch (e) { toast.error(formatApiErrorDetail(e.response?.data?.detail)); }
  };
  const createRole = async (name, description, permissions, roleId = null) => {
    try { if (roleId) { await api.put(`/staff-roles/${roleId}`, { name, description, permissions }); toast.success("Custom role updated"); } else { await api.post("/staff-roles", { name, description, permissions }); toast.success("Custom role created"); } setRoleModal(null); await load(); }
    catch (error) { toast.error(formatApiErrorDetail(error.response?.data?.detail)); }
  };
  const deleteRole = async (id) => {
    if (!window.confirm("Delete this custom role? Assigned roles must be reassigned first.")) return;
    try { await api.delete(`/staff-roles/${id}`); toast.success("Custom role deleted"); await load(); }
    catch (error) { toast.error(formatApiErrorDetail(error.response?.data?.detail)); }
  };
  const editStaffName = async (member) => {
    const nextName = window.prompt("Update staff member name", member.name || "");
    if (nextName === null) return;
    const name = nextName.trim();
    if (!name) return toast.error("Name cannot be empty");
    try { await api.put(`/users/${member.id}/name`, { name }); toast.success("Staff name updated"); await load(); }
    catch (error) { toast.error(formatApiErrorDetail(error.response?.data?.detail)); }
  };
  const remove = async (id) => {
    if (!window.confirm("Delete this user? This cannot be undone.")) return;
    try { await api.delete(`/users/${id}`); toast.success("Staff member deleted"); await load(); }
    catch (e) { toast.error(formatApiErrorDetail(e.response?.data?.detail)); }
  };
  const savePermissions = async (userId, perms, customRoleId = "") => {
    try {
      await api.put(`/users/${userId}/permissions`, { permissions: perms, custom_role_id: customRoleId || null });
      toast.success("Permissions updated successfully");
      setPermModal(null);
      await load();
      await refresh?.();
    } catch (e) { toast.error(formatApiErrorDetail(e.response?.data?.detail)); }
  };
  const resetPassword = async (userId, newPassword) => {
    try {
      const { data } = await api.put(`/users/${userId}/password`, { password: newPassword });
      toast.success(data.message || "Password reset");
      setPwModal(null);
    } catch (e) { toast.error(formatApiErrorDetail(e.response?.data?.detail)); }
  };

  return (
    <div className="cueops-page space-y-6" data-testid="staff-page">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-xs uppercase tracking-[0.25em] text-green-500 font-bold mb-2">Team management</div>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">Staff & Permissions</h1>
          <p className="text-theme-secondary mt-2 text-sm">Manage team accounts and control exactly what each person can access.</p>
        </div>
        <div className="flex gap-2"><button disabled={!user?.role || (user.role !== "admin" && !user.permissions?.staff_manage_roles)} disabled={!canManageRoles} onClick={() => setRoleModal({})} className="h-11 px-4 rounded-xl bg-theme-raised border border-theme text-theme-secondary font-semibold flex items-center gap-2"><ShieldCheck className="w-4 h-4" /> Create custom role</button><button data-testid="add-user-btn" disabled={!canCreateStaff} onClick={() => setModal(true)} className="h-11 px-5 rounded-xl bg-green-700 hover:bg-green-800 text-theme-primary font-semibold flex items-center gap-2"><Plus className="w-4 h-4" /> Add team member</button></div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <StatCard label="Team members" value={users.length} icon={Users} />
        <StatCard label="Administrators" value={users.filter((item) => item.role === "admin").length} icon={ShieldCheck} />
        <StatCard label="Staff accounts" value={users.filter((item) => item.role !== "admin").length} icon={KeyRound} />
      </div>

      <section className="rounded-2xl border border-theme bg-theme-card p-5">
        <div className="flex items-center justify-between gap-3"><div><h2 className="font-bold">Custom roles</h2><p className="text-xs text-theme-muted mt-1">Build permission bundles from scratch. Editing a role affects future assignments; existing staff permissions remain unchanged.</p></div><span className="text-xs text-theme-secondary">{roles.length} saved</span></div>
        {roles.length ? <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2 mt-4">{roles.map((role) => <div key={role.id} className="rounded-xl border border-theme bg-theme-raised p-3 flex items-center justify-between gap-2"><div className="min-w-0"><div className="font-semibold text-sm truncate">{role.name}</div><div className="text-[11px] text-theme-muted truncate">{role.description || "Custom permission bundle"}</div></div><div className="flex gap-1">{canManageRoles && <button onClick={() => setRoleModal(role)} className="w-8 h-8 rounded-lg border border-theme text-theme-muted hover:text-green-400 flex items-center justify-center" title="Edit role"><KeyRound className="w-3.5 h-3.5" /></button>} {canManageRoles && <button onClick={() => deleteRole(role.id)} className="w-8 h-8 rounded-lg border border-theme text-theme-muted hover:text-red-400 flex items-center justify-center" title="Delete role"><Trash2 className="w-3.5 h-3.5" /></button>}</div></div>)}</div> : <p className="text-xs text-theme-muted mt-3">No custom roles created yet. Create a role from scratch.</p>}
      </section>

      {loading ? <div className="rounded-2xl border border-theme bg-theme-card p-8 text-center text-theme-secondary">Loading team members…</div> : users.length === 0 ? (
        <div className="rounded-2xl border border-theme bg-theme-card p-10 text-center">
          <Users className="w-8 h-8 mx-auto text-theme-muted mb-3" />
          <div className="font-semibold">No team members yet</div>
          <p className="text-sm text-theme-muted mt-1">Add a team member to configure their access.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {users.map((member) => {
            const grantedCount = ALL_UI_PERMISSION_KEYS.filter((key) => member.role === "admin" || !!member.permissions?.[key]).length;
            return (
              <div key={member.id} className="bg-theme-card border border-theme rounded-2xl p-5" data-testid={`user-${member.email}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-11 h-11 rounded-xl bg-theme-raised border border-theme flex items-center justify-center shrink-0"><ShieldCheck className={`w-5 h-5 ${member.role === "admin" ? "text-green-400" : "text-blue-400"}`} /></div>
                    <div className="min-w-0">
                      <div className="font-bold truncate">{member.name}</div>
                      <div className="text-xs text-theme-muted truncate">{member.email}</div>
                      <div className={`text-[10px] mt-1 font-bold uppercase tracking-wider ${member.role === "admin" ? "text-green-400" : "text-blue-400"}`}>{member.role === "admin" ? "Administrator" : "Staff member"}</div>
                    </div>
                  </div>
                  <div className="flex gap-2 shrink-0 flex-wrap justify-end">
                    {member.id !== user?.id && canEditStaff && <button onClick={() => editStaffName(member)} title="Edit staff name" className="h-9 px-3 rounded-lg bg-theme-raised border border-theme text-theme-secondary text-xs font-semibold flex items-center gap-1.5"><Pencil className="w-3.5 h-3.5" /> Edit</button>}
                    {member.role !== "admin" && canAssignPermissions && <button data-testid={`edit-perms-${member.email}`} onClick={() => setPermModal(member)} className="h-9 px-3 rounded-lg bg-theme-raised border border-theme hover:border-green-700/40 text-theme-secondary text-xs font-semibold flex items-center gap-1.5"><KeyRound className="w-3.5 h-3.5" /> Permissions</button>}
                    {member.id !== user?.id && canResetStaffPassword && <button data-testid={`reset-password-${member.email}`} onClick={() => setPwModal(member)} title="Reset password" className="h-9 px-3 rounded-lg bg-theme-raised border border-theme hover:border-amber-500/40 hover:text-amber-300 text-theme-secondary text-xs font-semibold flex items-center gap-1.5"><Lock className="w-3.5 h-3.5" /> Reset</button>}
                    {member.id !== user?.id && canRemoveStaff && <button data-testid={`delete-user-${member.email}`} onClick={() => remove(member.id)} title="Delete user" className="w-9 h-9 rounded-lg bg-theme-raised border border-theme hover:text-red-400 text-theme-secondary flex items-center justify-center"><Trash2 className="w-4 h-4" /></button>}
                  </div>
                </div>
                <div className="mt-4 pt-4 border-t border-theme">
                  <div className="flex items-center justify-between gap-3 mb-2">
                    <div className="text-xs uppercase tracking-wider text-theme-muted font-bold">Access summary</div>
                    <div className="text-xs font-semibold text-theme-secondary">{member.role === "admin" ? "All permissions" : `${grantedCount} / ${ALL_UI_PERMISSION_KEYS.length} enabled`}</div>
                  </div>
                  {member.role === "admin" ? <div className="text-sm text-green-400 flex items-center gap-2"><CheckCheck className="w-4 h-4" /> Full administrator access</div> : (
                    <div className="flex flex-wrap gap-1.5">
                      {PERMISSION_GROUPS.filter((group) => group.items.some(([key]) => member.permissions?.[key])).map((group) => <span key={group.id} className="text-[10px] px-2 py-1 rounded-full font-semibold border bg-green-500/10 border-green-500/30 text-green-400">{group.title}</span>)}
                      {grantedCount === 0 && <span className="text-xs text-theme-muted">No permissions granted</span>}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {modal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setModal(false)}>
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md bg-theme-card border border-theme rounded-2xl">
            <div className="flex items-center justify-between p-5 border-b border-theme"><h3 className="text-lg font-bold">Add team member</h3><button onClick={() => setModal(false)} className="w-8 h-8 rounded-lg cueops-hover-surface flex items-center justify-center"><X className="w-4 h-4" /></button></div>
            <form onSubmit={(e) => { e.preventDefault(); create(); }} className="p-5 space-y-3" data-testid="user-form">
              {[["Full name", "name", "text"], ["Email", "email", "email"], ["Password", "password", "password"]].map(([label, key, type]) => <div key={key}><label className="block text-xs uppercase tracking-wider text-theme-secondary font-semibold mb-1.5">{label}</label><input required type={type} value={f[key]} data-testid={`form-${key}`} onChange={(e) => setF({ ...f, [key]: e.target.value })} className="w-full h-11 px-3 rounded-lg bg-theme-input border border-theme text-theme-primary focus:outline-none focus:border-green-700" /></div>)}
              <div><label className="block text-xs uppercase tracking-wider text-theme-secondary font-semibold mb-1.5">Custom role (optional)</label><select disabled={!canAssignPermissions} value={f.custom_role_id} onChange={(e) => setF({ ...f, custom_role_id: e.target.value })} className="w-full h-11 px-3 rounded-lg bg-theme-input border border-theme text-theme-primary focus:outline-none focus:border-green-700"><option value="">No role — configure permissions later</option>{roles.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}</select><div className="text-xs text-theme-muted mt-1.5">New accounts are staff accounts. Administrator access cannot be assigned here.</div></div>
              <button type="submit" disabled={!canCreateStaff} data-testid="user-submit" className="w-full h-12 rounded-xl bg-green-700 hover:bg-green-800 text-theme-primary font-semibold">Create user</button>
            </form>
          </div>
        </div>
      )}

      {roleModal !== null && <PermissionsModal user={{ id: roleModal.id || "new-role", name: roleModal.name || "New custom role", permissions: roleModal.permissions || {}, description: roleModal.description || "" }} roleMode onClose={() => setRoleModal(null)} onSave={(permissions, meta) => createRole(meta.name, meta.description, permissions, roleModal.id || null)} />}
      {permModal && <PermissionsModal user={permModal} onClose={() => setPermModal(null)} roles={roles} onSave={(permissions, meta) => savePermissions(permModal.id, permissions, meta.custom_role_id)} />}
      {pwModal && <ResetPasswordModal target={pwModal} onClose={() => setPwModal(null)} onSave={(password) => resetPassword(pwModal.id, password)} />}
    </div>
  );
}

function StatCard({ label, value, icon: Icon }) {
  return <div className="rounded-2xl border border-theme bg-theme-card p-4 flex items-center gap-3"><div className="w-10 h-10 rounded-xl bg-theme-raised border border-theme flex items-center justify-center"><Icon className="w-5 h-5 text-theme-secondary" /></div><div><div className="text-xl font-bold tabular-nums">{value}</div><div className="text-xs text-theme-muted">{label}</div></div></div>;
}

function PermissionsModal({ user, onClose, onSave, roleMode = false, roles = [] }) {
  const [perms, setPerms] = useState(() => ({ ...user.permissions }));
  const [available, setAvailable] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState(() => new Set(["tables", "sessions"]));
  const [showOnlyEnabled, setShowOnlyEnabled] = useState(false);
  const [roleName, setRoleName] = useState(user.name === "New custom role" ? "" : user.name);
  const [roleDescription, setRoleDescription] = useState(user.description || "");
  const [selectedRoleId, setSelectedRoleId] = useState(user.custom_role_id || "");

  useEffect(() => {
    let active = true;
    api.get("/permissions/available")
      .then(({ data }) => {
        if (!active) return;
        setAvailable(data);
        setPerms((current) => {
          const next = { ...(data.defaults || {}), ...current };
          const grantable = new Set(data.grantable_permissions || ALL_UI_PERMISSION_KEYS);
          ALL_UI_PERMISSION_KEYS.forEach((key) => {
            if (typeof next[key] !== "boolean") next[key] = !!data.defaults?.[key];
            if (user.role !== "admin" && !grantable.has(key)) next[key] = false;
          });
          return next;
        });
      })
      .catch((error) => { if (active) toast.error(`Could not load permission definitions: ${formatApiErrorDetail(error.response?.data?.detail)}`); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const moduleAccess = available?.module_access || {};
  const grantablePermissions = new Set(available?.grantable_permissions || ALL_UI_PERMISSION_KEYS);
  const filteredGroups = useMemo(() => PERMISSION_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter(([key, label, description]) => {
      const matchesSearch = !search || `${label} ${description} ${key} ${group.title}`.toLowerCase().includes(search.toLowerCase());
      return matchesSearch && (!showOnlyEnabled || !!perms[key]);
    }),
  })).filter((group) => group.items.length), [search, showOnlyEnabled, perms]);

  const granted = ALL_UI_PERMISSION_KEYS.filter((key) => !!perms[key]).length;
  const toggle = (key) => {
    if (!grantablePermissions.has(key)) return;
    if (MODULE_PERMISSION_KEYS.has(key) && moduleAccess.bookings === false && key === "view_bookings") return;
    if (MODULE_PERMISSION_KEYS.has(key) && moduleAccess.memberships === false && key === "view_memberships") return;
    if (MODULE_PERMISSION_KEYS.has(key) && moduleAccess.credit_management === false && key === "view_credit") return;
    setPerms((current) => {
      const next = { ...current, [key]: !current[key] };
      const parent = PERMISSION_PARENT[key];
      if (next[key] && parent) next[parent] = true;
      if (MODULE_PERMISSION_KEYS.has(key) && !next[key]) {
        const group = PERMISSION_GROUPS.find((item) => item.items.some(([child]) => child === key));
        group?.items.forEach(([child]) => { if (child !== key) next[child] = false; });
      }
      return next;
    });
  };
  const toggleGroup = (group, enabled) => setPerms((current) => {
    const next = { ...current };
    group.items.forEach(([key]) => {
      if (!grantablePermissions.has(key)) return;
      if (key === "view_bookings" && moduleAccess.bookings === false) return;
      if (key === "view_memberships" && moduleAccess.memberships === false) return;
      if (key === "view_credit" && moduleAccess.credit_management === false) return;
      next[key] = enabled;
    });
    return next;
  });
  const save = async () => {
    if (roleMode && !roleName.trim()) return toast.error("Enter a role name");
    setSaving(true);
    try { await onSave(perms, { name: roleName.trim(), description: roleDescription.trim(), custom_role_id: selectedRoleId }); } finally { setSaving(false); }
  };

  return (
    <div className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <div onClick={(event) => event.stopPropagation()} className="w-full max-w-4xl max-h-[96dvh] sm:max-h-[90vh] bg-theme-card border border-theme rounded-t-2xl sm:rounded-2xl flex flex-col overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-theme flex items-start justify-between gap-3">
          <div className="min-w-0"><div className="flex items-center gap-2"><KeyRound className="w-4 h-4 text-green-400" /><h3 className="text-lg font-bold truncate">{roleMode ? "Create custom role" : `Permissions for ${user.name}`}</h3></div><p className="text-xs text-theme-muted mt-1">Control access module by module and action by action.</p></div>
          <button onClick={onClose} data-testid="close-perms" className="w-9 h-9 shrink-0 rounded-lg cueops-hover-surface flex items-center justify-center"><X className="w-4 h-4" /></button>
        </div>

        <div className="p-4 sm:p-5 border-b border-theme space-y-3">
          {roleMode && <div className="grid grid-cols-1 sm:grid-cols-2 gap-2"><input value={roleName} onChange={(e) => setRoleName(e.target.value)} placeholder="Role name" maxLength={50} className="h-10 px-3 rounded-lg bg-theme-input border border-theme text-sm text-theme-primary" /><input value={roleDescription} onChange={(e) => setRoleDescription(e.target.value)} placeholder="Description (optional)" maxLength={240} className="h-10 px-3 rounded-lg bg-theme-input border border-theme text-sm text-theme-primary" /></div>}
          {!roleMode && <div><label className="block text-xs font-semibold text-theme-secondary mb-1">Apply a custom role (optional)</label><select value={selectedRoleId} onChange={(e) => { const id = e.target.value; setSelectedRoleId(id); const found = roles.find((role) => role.id === id); if (found) setPerms((current) => ({ ...current, ...found.permissions })); }} className="w-full h-10 px-3 rounded-lg bg-theme-input border border-theme text-sm text-theme-primary"><option value="">Individual permissions only</option>{roles.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}</select><p className="text-[10px] text-theme-muted mt-1">You can adjust individual permissions after selecting a role.</p></div>}
          <div className="flex flex-wrap items-center justify-between gap-2"><div className="text-sm font-semibold">{granted} of {ALL_UI_PERMISSION_KEYS.length} permissions enabled</div><div className="text-xs text-theme-muted">View access is separate from action access.</div></div>
          <div className="h-1.5 rounded-full bg-theme-input overflow-hidden"><div className="h-full bg-green-600 transition-all" style={{ width: `${(granted / ALL_UI_PERMISSION_KEYS.length) * 100}%` }} /></div>
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1"><Search className="w-4 h-4 text-theme-muted absolute left-3 top-1/2 -translate-y-1/2" /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search permissions…" className="w-full h-10 pl-9 pr-3 rounded-lg bg-theme-input border border-theme text-sm text-theme-primary focus:outline-none focus:border-green-700" /></div>
            <button type="button" onClick={() => setShowOnlyEnabled((value) => !value)} className={`h-10 px-3 rounded-lg border text-xs font-semibold flex items-center justify-center gap-2 ${showOnlyEnabled ? "border-green-600/50 bg-green-600/10 text-green-400" : "border-theme bg-theme-raised text-theme-secondary"}`}>{showOnlyEnabled ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}{showOnlyEnabled ? "Showing enabled" : "Show enabled only"}</button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-5 space-y-3">
          {loading ? <div className="p-8 text-center text-sm text-theme-secondary">Loading available permissions…</div> : filteredGroups.length === 0 ? <div className="p-8 text-center text-sm text-theme-muted">No matching permissions.</div> : filteredGroups.map((group) => {
            const Icon = group.icon;
            const isOpen = expanded.has(group.id) || !!search;
            const enabledCount = group.items.filter(([key]) => !!perms[key]).length;
            const totalCount = group.items.length;
            return (
              <section key={group.id} className="rounded-xl border border-theme overflow-hidden">
                <div className="flex items-center gap-2 p-3 sm:p-4 bg-theme-raised/50">
                  <button type="button" onClick={() => setExpanded((current) => { const next = new Set(current); next.has(group.id) ? next.delete(group.id) : next.add(group.id); return next; })} className="flex-1 min-w-0 flex items-center gap-3 text-left">
                    <div className="w-9 h-9 rounded-lg bg-theme-card border border-theme flex items-center justify-center shrink-0"><Icon className="w-4 h-4 text-theme-secondary" /></div>
                    <div className="min-w-0"><div className="font-semibold text-sm">{group.title}</div><div className="text-[11px] text-theme-muted truncate">{group.description}</div></div>
                    <span className="ml-auto text-[10px] text-theme-muted tabular-nums whitespace-nowrap">{enabledCount}/{totalCount}</span>
                    {isOpen ? <ChevronUp className="w-4 h-4 text-theme-muted" /> : <ChevronDown className="w-4 h-4 text-theme-muted" />}
                  </button>
                  <button type="button" onClick={() => toggleGroup(group, enabledCount !== totalCount)} className="px-2.5 py-1.5 rounded-lg border border-theme text-[10px] font-semibold text-theme-secondary hover:border-green-600/50">{enabledCount === totalCount ? "Clear" : "Enable all"}</button>
                </div>
                {isOpen && <div className="divide-y divide-theme">{group.items.map(([key, label, description, type]) => {
                  const locked = !grantablePermissions.has(key) || (key === "view_bookings" && moduleAccess.bookings === false) || (key === "view_memberships" && moduleAccess.memberships === false) || (key === "view_credit" && moduleAccess.credit_management === false);
                  return <div key={key} className="flex items-center gap-3 px-3 sm:px-4 py-3">
                    <div className="min-w-0 flex-1"><div className="flex items-center gap-2"><div className="text-sm font-medium">{label}</div>{type === "module" && <span className="text-[9px] uppercase tracking-wider text-theme-muted border border-theme rounded px-1.5 py-0.5">Module access</span>}{locked && <Lock className="w-3 h-3 text-amber-400" />}</div><p className="text-[11px] text-theme-muted mt-0.5">{locked ? (!grantablePermissions.has(key) ? "You cannot grant a permission you do not hold." : "Disabled by the club's Super Admin module settings.") : description}</p></div>
                    <button type="button" role="switch" aria-checked={!!perms[key] && !locked} disabled={locked} onClick={() => toggle(key)} data-testid={`perm-toggle-${key}`} aria-label={`${label}: ${perms[key] ? "enabled" : "disabled"}`} className={`w-11 h-6 shrink-0 rounded-full p-0.5 flex items-center transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${perms[key] && !locked ? "bg-green-600 justify-end" : "bg-theme-hover-static justify-start"}`}><span className="w-5 h-5 rounded-full bg-white shadow flex items-center justify-center">{perms[key] && !locked && <Check className="w-3 h-3 text-green-700" />}</span></button>
                  </div>;
                })}</div>}
              </section>
            );
          })}
        </div>

        <div className="p-4 sm:p-5 border-t border-theme bg-theme-card flex flex-col-reverse sm:flex-row gap-2 sm:justify-between sm:items-center">
          <div className="text-[11px] text-theme-muted">Changes take effect after the staff member's permissions refresh.</div>
          <div className="flex gap-2"><button onClick={onClose} className="flex-1 sm:flex-none h-10 px-4 rounded-xl bg-theme-raised border border-theme text-theme-secondary font-medium">Cancel</button><button onClick={save} disabled={loading || saving} data-testid="save-perms" className="flex-1 sm:flex-none h-10 px-5 rounded-xl bg-green-700 hover:bg-green-800 text-theme-primary font-semibold disabled:opacity-50">{saving ? "Saving…" : roleMode ? "Create role" : "Save permissions"}</button></div>
        </div>
      </div>
    </div>
  );
}

function ResetPasswordModal({ target, onClose, onSave }) {
  const [pw, setPw] = useState("");
  const [confirm, setConfirm] = useState("");
  const submit = (event) => {
    event.preventDefault();
    if (pw.length < 8) return toast.error("Password must be at least 8 characters");
    if (pw !== confirm) return toast.error("Passwords do not match");
    onSave(pw);
  };
  const generate = () => {
    const bytes = new Uint32Array(2);
    crypto.getRandomValues(bytes);
    const generated = `Cue${bytes[0].toString(36)}!${bytes[1].toString(36)}A9`;
    setPw(generated); setConfirm(generated);
    navigator.clipboard?.writeText(generated);
    toast.success("Strong password generated and copied");
  };
  return (
    <div className="fixed inset-0 z-[70] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-4" onClick={onClose}>
      <div onClick={(event) => event.stopPropagation()} className="w-full max-w-md bg-theme-card border border-theme rounded-2xl">
        <div className="flex items-center justify-between p-5 border-b border-theme"><div><h3 className="text-lg font-bold flex items-center gap-2"><Lock className="w-4 h-4 text-amber-400" /> Reset password</h3><p className="text-xs text-theme-muted mt-1">For <span className="text-theme-secondary font-semibold">{target.email}</span></p></div><button onClick={onClose} className="w-8 h-8 rounded-lg cueops-hover-surface flex items-center justify-center"><X className="w-4 h-4" /></button></div>
        <form onSubmit={submit} className="p-5 space-y-3" data-testid="reset-pw-form">
          <div><div className="text-xs uppercase tracking-wider text-theme-secondary font-semibold mb-1.5 flex items-center justify-between"><span>New password</span><button type="button" onClick={generate} className="text-green-500 hover:text-green-400 text-[10px] normal-case tracking-normal" data-testid="pw-generate">Generate strong</button></div><input required minLength={8} type="password" value={pw} onChange={(e) => setPw(e.target.value)} data-testid="new-pw" className="w-full h-11 px-3 rounded-lg bg-theme-input border border-theme text-theme-primary focus:outline-none focus:border-amber-500 font-mono" placeholder="At least 8 characters" /></div>
          <div><div className="text-xs uppercase tracking-wider text-theme-secondary font-semibold mb-1.5">Confirm password</div><input required type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} data-testid="confirm-pw" className="w-full h-11 px-3 rounded-lg bg-theme-input border border-theme text-theme-primary focus:outline-none focus:border-amber-500 font-mono" /></div>
          <div className="text-xs text-amber-300/80 bg-amber-500/10 border border-amber-500/20 p-3 rounded-lg">The staff member will need to sign in again with this new password.</div>
          <div className="flex gap-3 pt-2"><button type="button" onClick={onClose} className="flex-1 h-11 rounded-xl bg-theme-raised border border-theme text-theme-secondary font-medium">Cancel</button><button type="submit" data-testid="save-pw" className="flex-1 h-11 rounded-xl bg-amber-600 hover:bg-amber-700 text-theme-primary font-semibold">Reset password</button></div>
        </form>
      </div>
    </div>
  );
}
