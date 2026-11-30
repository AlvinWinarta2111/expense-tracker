import { redirect } from "next/navigation";
import { getCurrentUser, listUsernames } from "@/lib/auth";
import { BrandLogo } from "@/components/BrandLogo";
import { LoginForm } from "./LoginForm";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (await getCurrentUser()) redirect("/");
  const users = listUsernames();

  return (
    <div className="login-screen">
      <div className="login-card">
        <div className="login-head">
          <div className="login-symbol"><BrandLogo size={38} /></div>
          <div className="eyebrow">Expense Monitoring System</div>
          <h1>Keep every expense in view.</h1>
          <p>Choose your account and enter your password.</p>
        </div>
        <LoginForm users={users} />
        <div className="login-footnote"><span className="live-dot" /> Private workspace · data stays on the server</div>
      </div>
    </div>
  );
}
