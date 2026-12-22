"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Search, X } from "lucide-react";
import { monthLabel } from "@/lib/format";

type Value = { q: string; month: string; category: string; account: string; type: string };
type Option = { id: number; name: string };

/** Filters live in the address, so Back works and a search can be bookmarked. */
export function Filters({ months, value, categories, accounts }: { months: string[]; value: Value; categories: Option[]; accounts: Option[] }) {
  const router = useRouter();
  const path = usePathname();
  const [q, setQ] = useState(value.q);
  const [busy, start] = useTransition();
  const sent = useRef(value.q);

  function go(patch: Partial<Value>) {
    const next = { ...value, q, ...patch };
    const params = new URLSearchParams();
    if (next.q.trim()) params.set("q", next.q.trim());
    // Typing a search widens it to all months, unless you then pick one yourself.
    if (patch.month !== undefined) params.set("month", patch.month);
    else if (patch.q === undefined && !next.q.trim() && next.month !== "all") params.set("month", next.month);
    for (const k of ["category", "account", "type"] as const) if (next[k]) params.set(k, next[k]);
    sent.current = next.q;
    start(() => router.replace(params.size ? `${path}?${params}` : path, { scroll: false }));
  }

  // Search while typing, a moment after the last key.
  useEffect(() => {
    if (q === sent.current) return;
    const t = setTimeout(() => go({ q }), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const filtered = Boolean(value.q || value.category || value.account || value.type);
  return (
    <div className="entries-filters" aria-busy={busy}>
      <label className="search-box">
        <Search size={15} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search all months: item, note, friend, amount" aria-label="Search entries" enterKeyHint="search" />
        {q && <button type="button" className="icon-button" aria-label="Clear search" onClick={() => { setQ(""); go({ q: "" }); }}><X size={15} /></button>}
      </label>
      <div className="filter-selects">
        <select aria-label="Month" value={value.month} onChange={(e) => go({ month: e.target.value })}>
          <option value="all">All months</option>
          {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
        </select>
        <select aria-label="Category" className={value.category ? "on" : ""} value={value.category} onChange={(e) => go({ category: e.target.value, month: value.month })}>
          <option value="">Category</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        {accounts.length > 0 && (
          <select aria-label="Account" className={value.account ? "on" : ""} value={value.account} onChange={(e) => go({ account: e.target.value, month: value.month })}>
            <option value="">Account</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        )}
        <select aria-label="Type" className={value.type ? "on" : ""} value={value.type} onChange={(e) => go({ type: e.target.value, month: value.month })}>
          <option value="">Type</option>
          <option value="expense">Expense</option>
          <option value="income">Income</option>
          <option value="transfer">Transfer</option>
          <option value="cashback">Cashback</option>
        </select>
        {filtered && <button type="button" className="clear-filters" onClick={() => { setQ(""); sent.current = ""; start(() => router.replace(path, { scroll: false })); }}>Clear</button>}
      </div>
    </div>
  );
}
