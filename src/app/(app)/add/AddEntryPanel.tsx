"use client";

import { useState } from "react";
import { CheckCircle2, Wallet } from "lucide-react";
import { addEntryAction, type SavedSummary } from "@/app/actions";
import { EntryForm, type BudgetInfo } from "@/components/EntryForm";
import { MetricCard } from "@/components/ui";
import { formatCurrency, formatDate } from "@/lib/format";
import type { AccountsState, Category } from "@/lib/types";

type Props = { user: string; categories: Category[]; accounts: AccountsState; today: string; balanceLabel: string; budgetInfo: BudgetInfo; balances: Record<number, number>; people: string[] };

export function AddEntryPanel({ user, categories, accounts, today, balanceLabel, budgetInfo, balances, people }: Props) {
  const [saved, setSaved] = useState<SavedSummary | null>(null);

  return (
    <>
      <div className="metric-strip" style={{ gridTemplateColumns: "minmax(0, 360px)" }}>
        <MetricCard tone="green" icon={<Wallet size={16} />} label="Current balance" value={balanceLabel} />
      </div>

      <section className="panel form-card">
        <div className="panel-heading">
          <div>
            <div className="section-kicker">Entry details</div>
            <h2>New entry</h2>
          </div>
        </div>
        <div className="panel-body">
          <EntryForm user={user} categories={categories} accounts={accounts} today={today} action={addEntryAction} budgetInfo={budgetInfo} balances={balances} people={people} onDone={(r) => setSaved(r.saved ?? null)} />
        </div>
      </section>

      {saved && (
        <div className="overlay" onClick={() => setSaved(null)}>
          <div className="composer-card saved-card" style={{ width: "min(420px, 100%)" }} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="success-icon"><CheckCircle2 size={22} /></div>
            <div className="section-kicker">Entry saved</div>
            <h3>{saved.item}</h3>
            <p>
              {saved.category} · {formatDate(saved.date)}
              {saved.payment_method ? ` · ${saved.payment_method}` : ""}
            </p>
            <div className={`amount big ${saved.amount > 0 ? "pos" : "neg"}`} style={{ margin: "14px 0 14px" }}>
              {saved.amount > 0 ? "+" : saved.amount < 0 ? "−" : ""}
              {formatCurrency(Math.abs(saved.amount), user)}
            </div>
            {saved.others.length > 0 && <p style={{ marginTop: -8 }}>Your part of a {formatCurrency(saved.gross, user)} bill</p>}
            {(saved.account || saved.points > 0 || saved.cashback > 0 || saved.others.length > 0) && (
              <div className="split-summary" style={{ textAlign: "left", marginBottom: 18 }}>
                {saved.topup > 0 && (
                  <div className="move">
                    <span>Top up {saved.topupAccount} → {saved.account}</span>
                    <b>{formatCurrency(saved.topup, user)}</b>
                  </div>
                )}
                {saved.gross - saved.points > 0 && saved.account && (
                  <div>
                    <span>{saved.amount > 0 ? "Into" : "From"} {saved.account}</span>
                    <b>{saved.amount > 0 ? "+" : "−"}{formatCurrency(saved.gross - saved.points, user)}</b>
                  </div>
                )}
                {saved.points > 0 && <div><span>From {saved.pointsAccount}</span><b>−{formatCurrency(saved.points, user)}</b></div>}
                {saved.cashback > 0 && <div className="in"><span>Cashback into {saved.cashbackAccount}</span><b>+{formatCurrency(saved.cashback, user)}</b></div>}
                {saved.others.map((o) => (
                  <div key={o.name} className="move"><span>{o.name} owes you</span><b>{formatCurrency(o.amount, user)}</b></div>
                ))}
              </div>
            )}
            <button className="primary-button full" onClick={() => setSaved(null)} autoFocus>Done</button>
          </div>
        </div>
      )}
    </>
  );
}
