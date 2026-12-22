"use client";

import { CheckCircle2 } from "lucide-react";
import type { SavedSummary } from "@/app/actions";
import { ShareMessage } from "@/components/ShareMessage";
import { formatCurrency, formatDate } from "@/lib/format";
import { billMessage } from "@/lib/split";

/** What was just saved, with the message for your friends if the bill was split. */
export function SavedCard({ user, saved, onClose }: { user: string; saved: SavedSummary; onClose: () => void }) {
  return (
    <div className="overlay" onClick={onClose}>
      <div className="composer-card saved-card" style={{ width: "min(420px, 100%)" }} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Entry saved">
        <div className="success-icon"><CheckCircle2 size={22} /></div>
        <div className="section-kicker">Entry saved</div>
        <h3>{saved.item}</h3>
        <p>
          {saved.category} · {formatDate(saved.date)}
          {saved.payment_method ? ` · ${saved.payment_method}` : ""}
          {saved.reimbursable ? " · Dinas" : ""}
        </p>
        <div className={`amount big ${saved.amount > 0 ? "pos" : "neg"}`} style={{ margin: "14px 0 14px" }}>
          {saved.amount > 0 ? "+" : saved.amount < 0 ? "−" : ""}
          {formatCurrency(Math.abs(saved.amount), user)}
        </div>
        {saved.others.length > 0 && <p style={{ marginTop: -8, marginBottom: 12 }}>Your part of a {formatCurrency(saved.gross, user)} bill</p>}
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
        {saved.others.length > 0 && (
          <ShareMessage
            user={user}
            build={(payTo) => billMessage({ item: saved.item, date: saved.date, gross: saved.gross, shares: saved.others, payTo, fmt: (n) => formatCurrency(n, user), day: formatDate })}
          />
        )}
        <button className="primary-button full" onClick={onClose} autoFocus={!saved.others.length}>Done</button>
      </div>
    </div>
  );
}
