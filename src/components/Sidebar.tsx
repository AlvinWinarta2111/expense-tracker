"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BarChart3, CalendarClock, LayoutDashboard, LogOut, Plus, PlusCircle, Wallet } from "lucide-react";
import { logoutAction } from "@/app/actions";
import { BrandLogo } from "./BrandLogo";

const NAV = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/analytics", label: "Analytics", icon: BarChart3 },
  { href: "/accounts", label: "Accounts", icon: Wallet },
  { href: "/plan", label: "Budgets & recurring", icon: CalendarClock },
  { href: "/add", label: "Add entry", icon: PlusCircle },
];

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function Sidebar({ user, currency }: { user: string; currency: string }) {
  const path = usePathname();
  return (
    <aside className="sidebar">
      <div className="brand-lockup">
        <div className="brand-mark"><BrandLogo size={26} /></div>
        <div>
          <div className="brand-name">Expense Monitor</div>
          <div className="brand-subtitle">EMS · LEDGER</div>
        </div>
      </div>
      <div className="workspace-chip"><span className="live-dot" /> {cap(user)}&apos;s ledger · {currency}</div>
      <nav className="side-nav">
        {NAV.map(({ href, label, icon: Icon }) => (
          <Link key={href} href={href} className={path === href ? "nav-item active" : "nav-item"}>
            <Icon size={17} /> {label}
          </Link>
        ))}
        <form action={logoutAction} className="mobile-logout">
          <button className="nav-item" type="submit"><LogOut size={17} /> Log out</button>
        </form>
      </nav>
      {path !== "/add" && (
        <Link href="/add" className="fab" aria-label="Add entry"><Plus size={24} /></Link>
      )}
      <div className="sidebar-bottom">
        <div className="user-card">
          <div className="avatar">{user.slice(0, 2).toUpperCase()}</div>
          <div className="user-copy">
            <strong>{cap(user)}</strong>
            <span>Logged in</span>
          </div>
          <form action={logoutAction}>
            <button className="icon-button subtle" title="Log out" type="submit"><LogOut size={16} /></button>
          </form>
        </div>
      </div>
    </aside>
  );
}
