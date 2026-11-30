"use client";

import { useEffect } from "react";
import { AlertCircle, X } from "lucide-react";
import type { ActionResult } from "@/app/actions";

export function Shell({ kicker, title, onClose, children }: { kicker: string; title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="overlay" onClick={onClose}>
      <div className="composer-card" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="composer-head">
          <div>
            <div className="section-kicker">{kicker}</div>
            <h2>{title}</h2>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function useDone(state: ActionResult | null, onDone: (msg?: string) => void) {
  useEffect(() => {
    if (state?.ok) onDone(state.message);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
}

export function ErrorLine({ state }: { state: ActionResult | null }) {
  return state?.error ? <div className="form-error" role="alert"><AlertCircle size={15} /> {state.error}</div> : null;
}

