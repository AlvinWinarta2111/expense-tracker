"use client";

import { useActionState } from "react";
import { AlertCircle, LogIn } from "lucide-react";
import { loginAction } from "@/app/actions";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function LoginForm({ users }: { users: string[] }) {
  const [state, action, pending] = useActionState(loginAction, null);
  return (
    <form action={action} className="login-form">
      <label className="field">
        User
        <select name="username" defaultValue={users[0]}>
          {users.map((u) => (
            <option key={u} value={u}>{cap(u)}</option>
          ))}
        </select>
      </label>
      <label className="field">
        Password
        <input name="password" type="password" placeholder="Password" autoComplete="current-password" required />
      </label>
      <button className="primary-button full" disabled={pending} type="submit">
        <LogIn size={16} /> {pending ? "Signing in…" : "Log in"}
      </button>
      {state?.error && (
        <div className="form-error" role="alert"><AlertCircle size={15} /> {state.error}</div>
      )}
    </form>
  );
}
