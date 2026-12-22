"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Line,
  LineChart,
  ReferenceDot,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { COLORS, categoryColor, formatCompact, formatCurrency, monthLabel } from "@/lib/format";
import type { PacePoint } from "@/lib/month";
import type { CategoryTotal, TrendPoint } from "@/lib/stats";

const axisTick = { fill: COLORS.muted, fontSize: 11 };

type TipPayload = { name: string; value: number; color?: string; payload?: Record<string, unknown> };

function TrendTip({ active, payload, label, user }: { active?: boolean; payload?: TipPayload[]; label?: string; user: string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tooltip">
      <b>{label ? monthLabel(label) : ""}</b>
      {payload.map((p) => (
        <div key={p.name}><i style={{ background: p.color }} /> {p.name}: {formatCurrency(p.value, user)}</div>
      ))}
    </div>
  );
}

/** Income vs spent per month. variant="bar" for the overview, "line" for analytics (matches Streamlit). */
export function TrendChart({ data, user, variant = "line", height = 280 }: { data: TrendPoint[]; user: string; variant?: "line" | "bar"; height?: number }) {
  const hasCashback = data.some((d) => d.cashback > 0);
  // Recharts 2 doesn't look inside fragments, so the shared axes are an array of keyed elements.
  const common = [
    <CartesianGrid key="g" vertical={false} stroke={COLORS.line} />,
    <XAxis key="x" dataKey="month" tickFormatter={monthLabel} tick={axisTick} axisLine={false} tickLine={false} minTickGap={12} />,
    <YAxis key="y" tickFormatter={(v: number) => formatCompact(v, user)} tick={axisTick} axisLine={false} tickLine={false} width={62} />,
    <Tooltip key="t" content={<TrendTip user={user} />} cursor={{ fill: "#f4e9e955", stroke: COLORS.line }} />,
  ];
  return (
    <div className="chart-box">
      <ResponsiveContainer width="100%" height={height}>
        {variant === "bar" ? (
          <BarChart data={data} barGap={4} barCategoryGap="28%">
            {common}
            <Bar isAnimationActive={false} dataKey="income" name="Income" fill={COLORS.green} radius={[5, 5, 0, 0]} />
            <Bar isAnimationActive={false} dataKey="spent" name="Spent" fill={COLORS.maroon} radius={[5, 5, 0, 0]} />
            {hasCashback && <Bar isAnimationActive={false} dataKey="cashback" name="Cashback" fill={COLORS.amber} radius={[5, 5, 0, 0]} />}
          </BarChart>
        ) : (
          <LineChart data={data} margin={{ right: 12 }}>
            {common}
            <Line isAnimationActive={false} type="monotone" dataKey="income" name="Income" stroke={COLORS.green} strokeWidth={2.2} dot={{ r: 3.5 }} activeDot={{ r: 5 }} />
            <Line isAnimationActive={false} type="monotone" dataKey="spent" name="Spent" stroke={COLORS.maroon} strokeWidth={2.2} dot={{ r: 3.5 }} activeDot={{ r: 5 }} />
            {hasCashback && <Line isAnimationActive={false} type="monotone" dataKey="cashback" name="Cashback" stroke={COLORS.amber} strokeWidth={2} strokeDasharray="4 3" dot={{ r: 3 }} />}
          </LineChart>
        )}
      </ResponsiveContainer>
      <div className="legend" style={{ paddingLeft: 66 }}>
        <span><i style={{ background: COLORS.green }} /> Income</span>
        <span><i style={{ background: COLORS.maroon }} /> Spent</span>
        {hasCashback && <span><i style={{ background: COLORS.amber }} /> Cashback</span>}
      </div>
    </div>
  );
}

function CatTip({ active, payload, user }: { active?: boolean; payload?: TipPayload[]; user: string }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload as unknown as CategoryTotal;
  return (
    <div className="chart-tooltip">
      <b>{p.name}</b>
      <div>{formatCurrency(p.total, user)}</div>
      <div>{p.pct}% of spending</div>
    </div>
  );
}

/** Horizontal bars, spending by category (analytics.py first chart). */
export function CategoryChart({ data, user }: { data: CategoryTotal[]; user: string }) {
  const height = Math.max(180, data.length * 44 + 20);
  return (
    <div className="chart-box">
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={data} layout="vertical" margin={{ right: 110, left: 8 }} barCategoryGap="22%">
          <CartesianGrid horizontal={false} stroke={COLORS.line} />
          <XAxis type="number" tickFormatter={(v: number) => formatCompact(v, user)} tick={axisTick} axisLine={false} tickLine={false} />
          <YAxis type="category" dataKey="name" tick={{ ...axisTick, fill: COLORS.ink }} axisLine={false} tickLine={false} width={130} />
          <Tooltip content={<CatTip user={user} />} cursor={{ fill: "#f4e9e955" }} />
          <Bar isAnimationActive={false} dataKey="total" radius={[0, 6, 6, 0]}>
            {data.map((d) => (
              <Cell key={d.name} fill={categoryColor(d.name, d.color)} />
            ))}
            <LabelList
              dataKey="total"
              content={(props) => {
                const { x = 0, y = 0, width = 0, height = 0, value } = props as { x?: number; y?: number; width?: number; height?: number; value?: number };
                return (
                  <text x={Number(x) + Number(width) + 8} y={Number(y) + Number(height) / 2} dominantBaseline="central" fill={COLORS.ink} fontSize={11} fontFamily="var(--mono)">
                    {formatCurrency(Number(value), user)}
                  </text>
                );
              }}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

const PACE = { now: COLORS.maroon, last: "#b9a79a", even: "#8f8c83" };

function PaceTip({ active, payload, month, user }: { active?: boolean; payload?: { payload: PacePoint }[]; month: string; user: string }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="chart-tooltip">
      <b>{p.day} {monthLabel(month)}</b>
      {p.spent !== null && <div><i style={{ background: PACE.now }} /> Spent so far: {formatCurrency(p.spent, user)}</div>}
      {p.pace !== null && <div><i style={{ background: PACE.even }} /> Even pace: {formatCurrency(p.pace, user)}</div>}
      {p.last !== null && <div><i style={{ background: PACE.last }} /> Month before: {formatCurrency(p.last, user)}</div>}
    </div>
  );
}

/** Running total of the month's spending against an even spend of the budget (and the month before, when it's complete enough to compare). */
export function PaceChart({ data, user, month, compare, height = 230 }: { data: PacePoint[]; user: string; month: string; compare: boolean; height?: number }) {
  const points = compare ? data : data.map((d) => ({ ...d, last: null }));
  const now = [...data].reverse().find((d) => d.spent !== null);
  const hasBudget = data[0]?.pace !== null;
  const days = data.length;
  const summary = now ? `Spent ${formatCurrency(now.spent, user)} by day ${now.day}${now.pace !== null ? `; an even pace would be ${formatCurrency(now.pace, user)}` : ""}.` : "Nothing spent yet.";
  return (
    <div className="chart-box">
      <div role="img" aria-label={summary}>
        <ResponsiveContainer width="100%" height={height}>
          <LineChart data={points} margin={{ top: 22, right: 18 }}>
            <CartesianGrid vertical={false} stroke={COLORS.line} />
            <XAxis dataKey="day" type="number" domain={[1, days]} ticks={[1, 8, 15, 22, days]} tick={axisTick} axisLine={false} tickLine={false} />
            <YAxis tickFormatter={(v: number) => formatCompact(v, user)} tick={axisTick} axisLine={false} tickLine={false} width={58} />
            <Tooltip content={<PaceTip month={month} user={user} />} cursor={{ stroke: PACE.even, strokeWidth: 1 }} />
            {hasBudget && <Line isAnimationActive={false} dataKey="pace" stroke={PACE.even} strokeWidth={1.5} strokeDasharray="5 5" dot={false} activeDot={false} />}
            {compare && <Line isAnimationActive={false} dataKey="last" stroke={PACE.last} strokeWidth={2} dot={false} activeDot={{ r: 4 }} />}
            <Line isAnimationActive={false} dataKey="spent" stroke={PACE.now} strokeWidth={2.5} dot={false} activeDot={{ r: 5 }} />
            {now && (
              <ReferenceDot
                x={now.day}
                y={now.spent!}
                r={5}
                fill={PACE.now}
                stroke="#fffdf9"
                strokeWidth={2}
                label={{ value: formatCompact(now.spent!, user), position: now.day > days * 0.8 ? "left" : "top", offset: 9, fill: COLORS.ink, fontSize: 12, fontWeight: 700 }}
              />
            )}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <div className="legend" style={{ paddingLeft: 62 }}>
        <span><i style={{ background: PACE.now }} /> This month</span>
        {hasBudget && <span><i className="dash" style={{ borderColor: PACE.even }} /> Even pace to budget</span>}
        {compare && <span><i style={{ background: PACE.last }} /> Month before</span>}
      </div>
    </div>
  );
}
