// Ported from utils.py / theme.py so numbers and colours look the same as the Streamlit app.

type CurrencyCfg = { symbol: string; decimals: number; thousands: string; decimal: string };

const CURRENCY_CONFIG: Record<string, CurrencyCfg> = {
  jpy: { symbol: "¥", decimals: 0, thousands: ",", decimal: "." },
};
const DEFAULT_CURRENCY: CurrencyCfg = { symbol: "Rp", decimals: 2, thousands: ".", decimal: "," };

export function currencyFor(user: string): CurrencyCfg {
  return CURRENCY_CONFIG[user] ?? DEFAULT_CURRENCY;
}

export function formatNumber(value: number, user: string, decimals?: number): string {
  const cfg = currencyFor(user);
  const d = decimals ?? cfg.decimals;
  const fixed = Math.abs(value ?? 0).toFixed(d);
  const [int, frac] = fixed.split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, cfg.thousands);
  const sign = value < 0 ? "-" : "";
  return sign + (frac ? `${grouped}${cfg.decimal}${frac}` : grouped);
}

export function formatCurrency(value: number | null | undefined, user: string): string {
  return `${currencyFor(user).symbol} ${formatNumber(value ?? 0, user)}`;
}

/** Compact axis label, e.g. Rp 1,2jt / ¥120k */
export function formatCompact(value: number, user: string): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  const isJpy = user === "jpy";
  if (abs >= 1e9) return `${sign}${formatNumber(abs / 1e9, user, 1)}${isJpy ? "B" : "M"}`;
  if (abs >= 1e6) return `${sign}${formatNumber(abs / 1e6, user, 1)}${isJpy ? "M" : "jt"}`;
  if (abs >= 1e3) return `${sign}${formatNumber(abs / 1e3, user, 0)}${isJpy ? "k" : "rb"}`;
  return `${sign}${formatNumber(abs, user, 0)}`;
}

export const COLORS = {
  maroon: "#6b1f2a",
  maroonDark: "#48151f",
  green: "#1f5a45",
  amber: "#a96f26",
  line: "#e6e1d8",
  muted: "#73736d",
  ink: "#292a28",
};

// One colour per category, same mapping as theme.py, nudged slightly darker so it reads on the light paper background.
export const CATEGORY_COLORS: Record<string, string> = {
  Income: COLORS.green,
  "Food & Beverages": "#D98A2B",
  "Living Cost": "#3F7FBF",
  Shopping: "#C0619F",
  Transport: "#2E9C8A",
  "Life & Entertainment": "#7A6BC9",
  Date: "#D24B60",
};

export function categoryColor(name: string | null | undefined, fallback?: string | null): string {
  if (name && CATEGORY_COLORS[name]) return CATEGORY_COLORS[name];
  return fallback || COLORS.muted;
}

export const ACCOUNT_KINDS = [
  { value: "bank", label: "Bank account" },
  { value: "ewallet", label: "E-wallet" },
  { value: "cash", label: "Cash" },
  { value: "points", label: "Points / coins" },
  { value: "credit", label: "Credit card / PayLater" },
] as const;

export function accountKindLabel(kind: string): string {
  if (kind === "receivable") return "Owed to you";
  return ACCOUNT_KINDS.find((k) => k.value === kind)?.label ?? kind;
}

export const ACCOUNT_KIND_COLORS: Record<string, string> = {
  bank: "#3F7FBF",
  ewallet: "#2E9C8A",
  cash: "#a96f26",
  points: "#D98A2B",
  credit: "#6b1f2a",
  receivable: "#7A6BC9",
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function formatDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}
