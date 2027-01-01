"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { BarChart3, CalendarClock, HandCoins, Inbox, LayoutDashboard, LogOut, Menu, Plus, PlusCircle, ReceiptText, Wallet } from "lucide-react";
import { logoutAction } from "@/app/actions";
import { BrandLogo } from "./BrandLogo";
import { refreshIfOnline } from "./submit";

const NAV = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/entries", label: "Entries", icon: ReceiptText },
  { href: "/inbox", label: "Inbox", icon: Inbox },
  { href: "/owed", label: "Owed to me", icon: HandCoins },
  { href: "/accounts", label: "Accounts", icon: Wallet },
  { href: "/plan", label: "Budgets & recurring", icon: CalendarClock },
  { href: "/analytics", label: "Analytics", icon: BarChart3 },
  { href: "/add", label: "Add entry", icon: PlusCircle },
];
const MORE = ["/inbox", "/accounts", "/plan", "/analytics"]; // behind "More" on a phone

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Side menu on a computer; a slim header and a bottom bar on a phone. */
export function Sidebar({ user, currency }: { user: string; currency: string }) {
  const path = usePathname();
  const [more, setMore] = useState(false);
  useEffect(() => setMore(false), [path]);

  // Coming back to the app after a while: load the current day and numbers (you may have logged something elsewhere).
  const router = useRouter();
  useEffect(() => {
    let left = Date.now();
    const change = () => {
      if (document.visibilityState === "hidden") left = Date.now();
      else if (Date.now() - left > 60_000) refreshIfOnline(router);
    };
    document.addEventListener("visibilitychange", change);
    return () => document.removeEventListener("visibilitychange", change);
  }, [router]);

  const tab = (href: string, label: string) => {
    const { icon: Icon } = NAV.find((n) => n.href === href)!;
    return (
      <Link href={href} className={path === href ? "tab active" : "tab"} aria-current={path === href ? "page" : undefined}>
        <Icon size={20} /> <span>{label}</span>
      </Link>
    );
  };

  return (
    <>
      <aside className="sidebar">
        <div className="brand-lockup">
          <div className="brand-mark"><BrandLogo size={26} /></div>
          <div>
            <div className="brand-name">Expense Monitor</div>
            <div className="brand-subtitle">EMS · LEDGER</div>
          </div>
        </div>
        <div className="workspace-chip"><span className="live-dot" /> {cap(user)}&apos;s ledger · {currency}</div>
        <nav className="side-nav" aria-label="Main">
          {NAV.map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href} className={path === href ? "nav-item active" : "nav-item"} aria-current={path === href ? "page" : undefined}>
              <Icon size={17} /> {label}
            </Link>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="user-card">
            <div className="avatar">{user.slice(0, 2).toUpperCase()}</div>
            <div className="user-copy">
              <strong>{cap(user)}</strong>
              <span>Logged in</span>
            </div>
            <form action={logoutAction}>
              <button className="icon-button subtle" title="Log out" aria-label="Log out" type="submit"><LogOut size={16} /></button>
            </form>
          </div>
        </div>
      </aside>

      {more && (
        <div className="more-backdrop" onClick={() => setMore(false)}>
          <nav className="more-sheet" aria-label="More" onClick={(e) => e.stopPropagation()}>
            <div className="more-user"><span className="avatar">{user.slice(0, 2).toUpperCase()}</span> {cap(user)}&apos;s ledger · {currency}</div>
            {NAV.filter((n) => MORE.includes(n.href)).map(({ href, label, icon: Icon }) => (
              <Link key={href} href={href} className={path === href ? "more-item active" : "more-item"}><Icon size={19} /> {label}</Link>
            ))}
            <form action={logoutAction}>
              <button className="more-item" type="submit"><LogOut size={19} /> Log out</button>
            </form>
          </nav>
        </div>
      )}
      <nav className="tab-bar" aria-label="Main">
        {tab("/", "Home")}
        {tab("/entries", "Entries")}
        <Link href="/add" className={path === "/add" ? "tab-add active" : "tab-add"} aria-label="Add entry"><Plus size={26} /></Link>
        {tab("/owed", "Owed")}
        <button type="button" className={more || MORE.includes(path) ? "tab active" : "tab"} aria-expanded={more} onClick={() => setMore((m) => !m)}><Menu size={20} /> <span>More</span></button>
      </nav>
    </>
  );
}
