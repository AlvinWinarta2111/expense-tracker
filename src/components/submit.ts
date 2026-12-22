"use client";

import { startTransition } from "react";
import { unstable_rethrow } from "next/navigation";
import type { ActionResult } from "@/app/actions";

/** Runs a server action. A dropped connection becomes a message instead of an error page that loses what you typed. */
export async function attempt(run: () => Promise<ActionResult>): Promise<ActionResult> {
  if (!navigator.onLine) return { ok: false, error: "You're offline, so nothing was saved. Try again when you're back online." };
  try {
    return await run();
  } catch (e) {
    unstable_rethrow(e); // e.g. the redirect to the login page when your session has ended
    // It may have been saved just before the connection dropped, so don't promise it wasn't.
    return { ok: false, error: "No answer from the server. Check your connection, and look in Entries before you save again." };
  }
}

/**
 * Loads the current numbers. Without a connection router.refresh() ends in the browser's error page and takes
 * what you typed with it, so ask for something small first and stay on the page if that doesn't answer.
 */
export async function refreshIfOnline(router: { refresh: () => void }) {
  try {
    const res = await fetch("/icon.svg", { method: "HEAD", cache: "no-store" });
    if (res.ok) router.refresh();
  } catch {
    // no connection
  }
}

type Action = (prev: ActionResult | null, form: FormData) => Promise<ActionResult>;

/** For useActionState: the same action, with dropped connections handled. */
export const safely = (action: Action): Action => (prev, form) => attempt(() => action(prev, form));

/**
 * For <form onSubmit>. Same as action={…}, except that React doesn't reset the fields afterwards.
 * With action={…} it also does that after an error, and dropdowns then show one thing and send another.
 */
export const submitWith = (action: (form: FormData) => void) => (e: React.FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  const form = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
  startTransition(() => action(form));
};
