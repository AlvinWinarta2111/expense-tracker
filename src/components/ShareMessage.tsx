"use client";

import { useEffect, useState } from "react";
import { Check, Copy, MessageCircle } from "lucide-react";

/**
 * A message to send to friends: edit it, copy it, or open WhatsApp with it filled in (you still pick the chat and press send).
 * "Pay to" is remembered on this device only, never in the database.
 */
export function ShareMessage({ user, build }: { user: string; build: (payTo: string) => string }) {
  const storageKey = `ems:payto:${user}`;
  const [payTo, setPayTo] = useState("");
  const [edited, setEdited] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const message = edited ?? build(payTo);

  useEffect(() => {
    try {
      setPayTo(localStorage.getItem(storageKey) ?? "");
    } catch {
      // storage unavailable: start empty
    }
  }, [storageKey]);

  function rememberPayTo(v: string) {
    setPayTo(v);
    setEdited(null);
    try {
      localStorage.setItem(storageKey, v);
    } catch {
      // ignore
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="share-message">
      <label className="field">
        Where should they send it? (saved on this device)
        <input value={payTo} onChange={(e) => rememberPayTo(e.target.value)} maxLength={120} placeholder="e.g. Bank, account number, name" />
      </label>
      <label className="field">
        Message
        <textarea rows={Math.min(14, message.split("\n").reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 42)), 1))} value={message} onChange={(e) => setEdited(e.target.value)} />
      </label>
      <div className="share-buttons">
        <button type="button" className="secondary-button" onClick={copy}>{copied ? <Check size={15} /> : <Copy size={15} />} {copied ? "Copied" : "Copy"}</button>
        <a className="primary-button green-button" href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer"><MessageCircle size={15} /> Open WhatsApp</a>
      </div>
    </div>
  );
}
