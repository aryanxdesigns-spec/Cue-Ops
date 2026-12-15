import { useState, Suspense, useEffect } from "react";
import { NavLink, Outlet, Link, useNavigate } from "react-router-dom";
import { LayoutDashboard, Users, ArrowLeftRight, ReceiptText, ArrowLeft, LogOut, Menu, X } from "lucide-react";
import { useAuth } from "@/lib/auth";
import api from "@/lib/api";
import { motion } from "motion/react";

import { useTranslation } from "react-i18next";
const links = [
  { to: "/credit", end: true, labelKey: "credit.overview", icon: LayoutDashboard },
  { to: "/credit/customers", labelKey: "credit.customers", icon: Users },
  { to: "/credit/transactions", labelKey: "credit.transactions", icon: ArrowLeftRight },
  { to: "/credit/receipts", labelKey: "credit.receipts", icon: ReceiptText },
];

export default function CreditLayout() {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [club, setClub] = useState("");
  useEffect(() => { api.get("/club/me").then((r) => setClub(r.data.club_name || r.data.club?.name || "")).catch(() => {}); }, []);
  const closeMenu = () => setMenuOpen(false);
  const handleLogout = () => { logout(); navigate("/login"); };

  return (
    <div className="cueops-page h-dvh w-full flex bg-theme-app text-theme-primary overflow-hidden">
      {menuOpen && <button type="button" aria-label="Close navigation" onClick={closeMenu} className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm lg:hidden" />}
      <aside id="credit-navigation" className={`fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] bg-theme-sidebar border-r border-theme flex flex-col transition-transform duration-300 ease-in-out ${menuOpen ? "translate-x-0" : "-translate-x-full"} lg:fixed lg:inset-y-0 lg:left-0 lg:translate-x-0 lg:w-56 lg:max-w-none lg:shrink-0 lg:h-dvh lg:min-h-0`}>
        <div className="p-3 border-b border-theme flex items-center gap-2">
          <Link to="/dashboard" onClick={closeMenu} className="flex-1 flex items-center gap-2 text-sm font-medium text-theme-secondary hover:text-theme-primary px-3 py-3 rounded-lg bg-theme-raised hover:bg-theme-hover transition-colors"><ArrowLeft className="w-4 h-4" />{t("credit.backHome")}</Link>
          <button type="button" onClick={closeMenu} aria-label="Close menu" className="lg:hidden p-3 rounded-lg bg-theme-raised text-theme-secondary"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-5 border-b border-theme"><div className="text-xl font-bold">CUE OPS</div><div className="text-xs text-green-500 uppercase tracking-[.2em] mt-1">{t("credit.title")}</div></div>
        <nav aria-label="Credit Management navigation" className="flex-1 min-h-0 px-3 py-4 space-y-1 overflow-y-auto overscroll-contain">
          {links.map(({ to, labelKey, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              onClick={closeMenu}
              className={({ isActive }) => `relative isolate flex items-center gap-3 px-3 py-3 rounded-lg text-sm font-medium border border-transparent transition-colors duration-150 ${isActive ? "text-green-400" : "text-theme-muted hover:bg-theme-hover hover:text-theme-primary"}`}
            >
              {({ isActive }) => (
                <>
                  {isActive && (
                    <motion.span
                      layoutId="sidebar-active-indicator"
                      aria-hidden="true"
                      className="absolute inset-0 -z-10 rounded-lg border border-green-700/30 bg-green-700/15"
                      transition={{ type: "spring", stiffness: 420, damping: 34 }}
                    />
                  )}
                  <Icon className="w-5 h-5 shrink-0" />
                  <span>{t(labelKey)}</span>
                </>
              )}
            </NavLink>
          ))}
        </nav>
        <div className="p-3 border-t border-theme space-y-2"><div className="text-xs text-theme-subtle px-3">Signed in as {user?.name || "User"}</div><button type="button" onClick={handleLogout} className="w-full flex items-center gap-2 px-3 py-3 text-sm text-theme-muted hover:text-red-300 rounded-lg hover:bg-red-900/10"><LogOut className="w-4 h-4" />{t("credit.signOut")}</button></div>
      </aside>
      <div className="flex-1 min-w-0 w-0 h-full min-h-0 flex flex-col lg:ml-56">
        <header className="relative h-16 shrink-0 border-b border-theme flex items-center gap-3 px-4 sm:px-6 lg:px-8 bg-theme-app">
          <button type="button" onClick={() => setMenuOpen(true)} aria-label="Open Credit Management navigation" aria-controls="credit-navigation" aria-expanded={menuOpen} className="lg:hidden p-2.5 rounded-lg bg-theme-card border border-theme hover:bg-theme-hover"><Menu className="w-5 h-5" /></button>
          <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[calc(100%-220px)] sm:w-auto sm:max-w-[45%] pointer-events-none">
            <div className="text-base sm:text-2xl font-bold tracking-tight whitespace-nowrap truncate text-center" aria-label={`Club: ${club}`}>{club}</div>
          </div>
          <div className="hidden sm:flex items-center gap-2 sm:gap-3 rounded-xl border border-theme bg-theme-card px-2.5 sm:px-3 py-2 max-w-[46vw] ml-auto" aria-label={`Signed in as ${user?.name || "user"}, ${user?.role || "user"}`}>
            <div className="w-8 h-8 rounded-full bg-green-700/15 border border-green-700/30 flex items-center justify-center shrink-0 text-green-400 text-xs font-bold">{(user?.name || "U").trim().charAt(0).toUpperCase()}</div>
            <div className="min-w-0 text-right leading-tight"><div className="text-[10px] sm:text-xs text-theme-secondary whitespace-nowrap">Hi, <span className="text-theme-primary font-semibold">{user?.name || "there"}</span>{" "}<span className="text-green-400 font-semibold capitalize">({user?.role || "user"})</span></div></div>
          </div>
        </header>
        <main className="w-full min-w-0 flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain p-4 sm:p-6 lg:p-8"><div className="w-full max-w-[1600px] mx-auto min-w-0"><Suspense fallback={<div className="space-y-5 animate-pulse py-2" role="status" aria-label="Loading page"><div className="h-7 w-48 rounded-lg bg-theme-raised" /><div className="h-4 w-72 max-w-full rounded bg-theme-raised" /><div className="grid grid-cols-2 xl:grid-cols-4 gap-3">{[0,1,2,3].map(i => <div key={i} className="h-28 rounded-xl border border-theme bg-theme-input" />)}</div><div className="h-64 rounded-xl border border-theme bg-theme-input" /></div>}><Outlet /></Suspense></div></main>
      </div>
    </div>
  );
}
