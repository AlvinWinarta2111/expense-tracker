import { requireUser } from "@/lib/auth";
import { currencyFor } from "@/lib/format";
import { Sidebar } from "@/components/Sidebar";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const cur = currencyFor(user);
  return (
    <div className="app-shell">
      <Sidebar user={user} currency={cur.symbol === "¥" ? "JPY" : "IDR"} />
      <main className="main-content">{children}</main>
    </div>
  );
}
