"use client";

import { startTransition, useActionState, useState } from "react";
import { AlertCircle, LogIn } from "lucide-react";
import { loginAction } from "@/app/actions";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function LoginForm({ users }: { users: string[] }) {
  const [state, action, pending] = useActionState(loginAction, null);
  // Submitted by hand (not via the form's action prop) so a wrong password doesn't reset the form
  // and switch the user back to the first one.
  const [username, setUsername] = useState(users[0]);
  return (
    <form
      className="login-form"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => action(data));
      }}
    >
      <label className="field">
        User
        <select name="username" value={username} onChange={(e) => setUsername(e.target.value)}>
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
