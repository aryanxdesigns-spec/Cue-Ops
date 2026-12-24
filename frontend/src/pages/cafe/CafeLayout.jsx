import { NavLink, Navigate, Outlet } from "react-router-dom";
import { BookOpen, ClipboardList, Coffee, ChefHat } from "lucide-react";
import { useAuth } from "@/lib/auth";

/** Shared navigation shell for the café menu and order workflows. */
export default function CafeLayout() {
  const { can } = useAuth();
  const canViewMenu = can("view_snacks");
  const canViewOrders = can("view_food_orders");
  const canViewKitchen = can("view_kitchen");

  if (!canViewMenu && !canViewOrders && !canViewKitchen) {
    return <Navigate to="/dashboard" replace />;
  }

  const tabs = [
    ...(canViewMenu ? [{ to: "menu", label: "Menu & Inventory", icon: BookOpen }] : []),
    ...(canViewOrders ? [{ to: "orders", label: "Orders", icon: ClipboardList }] : []),
    ...(canViewKitchen ? [{ to: "kitchen", label: "Kitchen", icon: ChefHat }] : []),
  ];

  return (
    <div className="cueops-page min-w-0 space-y-5" data-testid="cafe-management-page">
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2 text-green-500">
          <Coffee className="h-5 w-5" aria-hidden="true" />
          <span className="text-xs font-bold uppercase tracking-[0.2em]">Café Management</span>
        </div>
        <p className="text-sm text-theme-secondary">
          Manage your café menu, inventory and customer orders.
        </p>
      </div>

      <nav
        aria-label="Café management sections"
        className="flex flex-wrap items-center gap-2 border-b border-theme pb-3"
      >
        {tabs.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            data-testid={`cafe-tab-${to}`}
            className={({ isActive }) =>
              `inline-flex min-h-10 items-center gap-2 rounded-lg border px-4 py-2 text-sm font-semibold transition-colors ${
                isActive
                  ? "border-green-700/40 bg-green-700/15 text-green-400"
                  : "border-theme bg-theme-card text-theme-secondary hover:bg-theme-raised hover:text-theme-primary"
              }`
            }
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
            {label}
          </NavLink>
        ))}
      </nav>

      <Outlet />
    </div>
  );
}
