import { ArrowDownRight, ArrowUpRight, Inbox } from "lucide-react";
import Link from "next/link";

export function PageHeader({ eyebrow, title, intro, actions }: { eyebrow: string; title: string; intro?: string; actions?: React.ReactNode }) {
  return (
    <header className="topbar">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h1>{title}</h1>
        {intro && <p className="page-intro">{intro}</p>}
      </div>
      {actions && <div className="top-actions">{actions}</div>}
    </header>
  );
}

export function MetricCard({
  tone,
  icon,
  label,
  value,
  delta,
  inverse,
  detail,
}: {
  tone: "maroon" | "green" | "sage" | "amber";
  icon: React.ReactNode;
  label: string;
  value: string;
  delta?: number | null;
  inverse?: boolean; // for spending: going up is bad
  detail?: string;
}) {
  const hasDelta = delta !== undefined && delta !== null && Number.isFinite(delta);
  const good = hasDelta && (inverse ? delta! <= 0 : delta! >= 0);
  return (
    <div className={`metric-card ${tone}`}>
      <div className="metric-icon">{icon}</div>
      <div className="metric-body">
        <span className="metric-label">{label}</span>
        <strong>{value}</strong>
        {(hasDelta || detail) && (
          <small>
            {hasDelta && (
              <span className={`delta ${good ? "good" : "bad"}`}>
                {delta! >= 0 ? <ArrowUpRight size={11} /> : <ArrowDownRight size={11} />}
                {`${delta! >= 0 ? "+" : ""}${delta!.toFixed(0)}%`}
              </span>
            )}
            {detail}
          </small>
        )}
      </div>
    </div>
  );
}

export function EmptyState({ title, body }: { title: string; body: string }) {
  return (
    <div className="panel">
      <div className="empty-state">
        <div className="empty-icon"><Inbox size={21} /></div>
        <h3>{title}</h3>
        <p>{body}</p>
        <Link className="primary-button" href="/add">Add an entry</Link>
      </div>
    </div>
  );
}

export function DataError({ message }: { message: string }) {
  return (
    <div className="error-panel" role="alert">
      <b>Couldn&apos;t load data from Supabase.</b>
      <br />
      {message}
      <br />
      Check <code>SUPABASE_URL</code> / <code>SUPABASE_KEY</code> in Vercel → Settings → Environment Variables,
      and that RLS policies allow this key to read the <code>entries</code> and <code>categories</code> tables.
    </div>
  );
}
