
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
} from "react";
import api, {
  formatApiErrorDetail,
  getStoredToken,
  clearStoredToken,
  storeToken,
  getDeviceId,
  getDeviceName,
} from "./api";

const AuthContext = createContext(null);

const PERMISSION_PARENT = {
  tables_create: "view_tables", tables_edit: "view_tables", tables_delete: "view_tables",
  table_types_create: "view_table_types", table_types_edit: "view_table_types", table_types_delete: "view_table_types", table_types_assign_games: "view_table_types",
  games_create: "view_games", games_edit: "view_games", games_deactivate: "view_games", games_manage_pricing: "view_games",
  qr_download_print: "view_qr", qr_enable_disable: "view_qr", qr_regenerate: "view_qr", view_qr_pin: "view_qr",
  bookings_create: "view_bookings", bookings_cancel: "view_bookings", ps5_create_booking: "view_bookings", ps5_cancel_booking: "view_bookings",
  memberships_create_member: "view_memberships", memberships_edit_member: "view_memberships", memberships_delete_member: "view_memberships", memberships_manage_packages: "view_memberships",
  sessions_start: "view_sessions", sessions_pause: "view_sessions", sessions_resume: "view_sessions", sessions_extend: "view_sessions", sessions_end: "view_sessions", sessions_clear: "view_sessions", sessions_add_snacks: "view_sessions", sessions_remove_snacks: "view_sessions",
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

const LEGACY_MANAGE_TO_ACTIONS = {
  manage_tables: ["tables_create", "tables_edit", "tables_delete"],
  manage_ps5: [
    "ps5_create_booking",
    "ps5_cancel_booking",
    "bookings_create",
    "bookings_cancel",
    "ps5_stations_create",
    "ps5_stations_edit",
    "ps5_stations_delete",
  ],
  manage_memberships: [
    "memberships_create_member",
    "memberships_edit_member",
    "memberships_delete_member",
    "memberships_manage_packages",
  ],
  manage_sessions: [
    "sessions_start",
    "sessions_pause",
    "sessions_resume",
    "sessions_extend",
    "sessions_end",
    "sessions_add_snacks",
    "sessions_remove_snacks",
  ],
  manage_snacks: [
    "snacks_create",
    "snacks_edit",
    "snacks_delete",
    "snacks_manage_categories",
  ],
  manage_food_orders: [
    "food_orders_create",
    "food_orders_complete",
    "food_orders_cancel",
    "food_orders_attach",
    "food_orders_start_table",
  ],
  manage_expenses: [
    "expenses_create",
    "expenses_edit",
    "expenses_delete",
    "expenses_manage_setup",
  ],
  manage_settings: ["settings_update"],
};

const PERMISSION_KEYS = [
  "view_dashboard", "view_dashboard_financials", "view_tables", "view_bookings",
  "view_memberships", "view_sessions", "view_snacks", "view_food_orders", "view_kitchen",
  "view_expenses", "view_reports", "view_revenue", "view_profit", "reports_export",
  "view_settings", "view_happy_hours", "happy_hours_create", "happy_hours_edit", "happy_hours_delete", "view_live_tv", "live_tv_create", "live_tv_edit", "live_tv_delete", "live_tv_rotate_link", "view_credit", "view_customer_sensitive_data", "credit_import", "credit_export",
  "view_staff", "staff_create", "staff_edit", "staff_deactivate", "staff_manage_roles", "staff_assign_permissions", "staff_reset_password",
  "view_activity_log", "view_games", "games_create", "games_edit", "games_deactivate", "games_manage_pricing",
  "view_table_types", "table_types_create", "table_types_edit", "table_types_delete", "table_types_assign_games",
  "view_qr", "qr_download_print", "qr_enable_disable", "qr_regenerate", "view_qr_pin",
  "tables_create", "tables_edit", "tables_delete",
  "bookings_create", "bookings_cancel", "ps5_create_booking", "ps5_cancel_booking",
  "memberships_create_member", "memberships_edit_member", "memberships_delete_member", "memberships_manage_packages",
  "sessions_start", "sessions_pause", "sessions_resume", "sessions_extend", "sessions_end", "sessions_clear", "sessions_add_snacks", "sessions_remove_snacks",
  "snacks_create", "snacks_edit", "snacks_delete", "snacks_manage_categories",
  "food_orders_create", "food_orders_complete", "food_orders_cancel", "food_orders_attach", "food_orders_start_table",
  "kitchen_approve_orders", "kitchen_update_status",
  "expenses_create", "expenses_edit", "expenses_delete", "expenses_manage_setup",
  "credit_create_customer", "credit_edit_customer", "credit_delete_customer", "credit_record_payment",
];

const ADMIN_PERMS = Object.fromEntries(
  PERMISSION_KEYS.map((key) => [key, true])
);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(undefined);
  const [authStatus, setAuthStatus] = useState("checking");

  const moduleEnabled = useCallback((moduleKey) => {
    if (!user) return false;
    const access = user.module_access || {};
    if (moduleKey === "bookings") return access.bookings !== false;
    if (moduleKey === "memberships") return access.memberships !== false;
    if (moduleKey === "credit_management") return access.credit_management !== false;
    return true;
  }, [user]);

  const logout = useCallback(async () => {
    try {
      if (getStoredToken()) await api.post("/device-session/logout");
    } catch (error) {
      // Always clear local credentials even if the network is unavailable.
    }
    clearStoredToken();
    setUser(null);
    setAuthStatus("unauthenticated");
  }, []);

  const refresh = useCallback(async () => {
    const token = getStoredToken();

    if (!token) {
      setUser(null);
      setAuthStatus("unauthenticated");
      return false;
    }

    setAuthStatus((current) =>
      current === "unavailable" ? "checking" : current
    );

    try {
      const { data } = await api.get("/club/me");
      // /club/me may return either the user object directly or { user: ... }.
      // Keep the auth context shape consistent with the login response.
      const authenticatedUser = data?.user || data;
      setUser(authenticatedUser);
      setAuthStatus("authenticated");
      return true;
    } catch (error) {
      if ([401, 403].includes(error.response?.status)) {
        clearStoredToken();
        setUser(null);
        setAuthStatus("unauthenticated");
      } else {
        setAuthStatus((current) =>
          current === "checking" ? "unavailable" : current
        );
      }

      return false;
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (
        document.visibilityState === "visible" &&
        getStoredToken()
      ) {
        refresh();
      }
    };

    document.addEventListener(
      "visibilitychange",
      onVisibilityChange
    );

    return () => {
      document.removeEventListener(
        "visibilitychange",
        onVisibilityChange
      );
    };
  }, [refresh]);

  const registerClub = async (payload) => {
    try {
      const { data } = await api.post("/auth/register-club", payload);
      return { ok: true, data };
    } catch (error) {
      return {
        ok: false,
        error: formatApiErrorDetail(error.response?.data?.detail) || error.message,
      };
    }
  };

  const loginWithGoogle = async (idToken, remember = true, clubCode = "") => {
    try {
      const { data } = await api.post("/auth/google-login", {
        id_token: idToken,
        club_code: clubCode.trim() || null,
        device_id: getDeviceId(),
        device_name: getDeviceName(),
      });
      storeToken(data.access_token, remember);
      setUser(data?.user || data);
      setAuthStatus("authenticated");
      return { ok: true, data };
    } catch (error) {
      return {
        ok: false,
        error: formatApiErrorDetail(error.response?.data?.detail) || error.message,
      };
    }
  };

  const login = async (email, password, remember = true, clubCode = "") => {
    try {
      const { data } = await api.post("/auth/club-login", {
        email,
        password,
        club_code: clubCode.trim() || null,
        device_id: getDeviceId(),
        device_name: getDeviceName(),
      });

      storeToken(data.access_token, remember);
      setUser(data?.user || data);
      setAuthStatus("authenticated");

      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error:
          formatApiErrorDetail(error.response?.data?.detail) ||
          error.message,
      };
    }
  };

  useEffect(() => {
    if (authStatus !== "authenticated" || !getStoredToken()) return undefined;
    let lastInteraction = Date.now();
    const markInteraction = () => { lastInteraction = Date.now(); };
    const events = ["pointerdown", "keydown", "touchstart", "scroll"];
    events.forEach((eventName) => window.addEventListener(eventName, markInteraction, { passive: true }));
    const sendHeartbeat = async () => {
      if (!getStoredToken()) return;
      const visible = document.visibilityState === "visible";
      const recentlyActive = Date.now() - lastInteraction < 120000;
      try {
        await api.post("/device-session/heartbeat", { active: visible && recentlyActive });
      } catch (error) {
        if ([401, 403].includes(error.response?.status)) {
          clearStoredToken();
          setUser(null);
          setAuthStatus("unauthenticated");
        }
      }
    };
    sendHeartbeat();
    const heartbeatTimer = window.setInterval(sendHeartbeat, 60000);
    return () => {
      window.clearInterval(heartbeatTimer);
      events.forEach((eventName) => window.removeEventListener(eventName, markInteraction));
    };
  }, [authStatus]);

  const can = useCallback(
    (requestedPerm) => {
      if (!user) return false;

      if (user.role === "admin") return true;

      const permissions = user.permissions || {};

      const perm =
        requestedPerm === "clear_session"
          ? "sessions_clear"
          : requestedPerm === "food_orders_complete" && permissions.kitchen_approve_orders
            ? "kitchen_approve_orders"
            : requestedPerm;

      const parent = PERMISSION_PARENT[perm];

      if (parent && !permissions[parent]) {
        return false;
      }

      if (permissions[perm]) {
        return true;
      }

      // Compatibility with older pages using manage_* permissions.
      const legacyActions =
        LEGACY_MANAGE_TO_ACTIONS[requestedPerm];

      if (legacyActions) {
        const legacyParent = {
          manage_tables: "view_tables",
          manage_ps5: "view_ps5",
          manage_memberships: "view_memberships",
          manage_sessions: "view_sessions",
          manage_snacks: "view_snacks",
          manage_food_orders: "view_food_orders",
          manage_expenses: "view_expenses",
          manage_settings: "view_settings",
        }[requestedPerm];

        return (
          !!permissions[legacyParent] &&
          legacyActions.some((action) => permissions[action])
        );
      }

      return false;
    },
    [user]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        authStatus,
        login,
        loginWithGoogle,
        registerClub,
        logout,
        setUser,
        can,
        moduleEnabled,
        refresh,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);

export { ADMIN_PERMS };
