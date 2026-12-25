"use client";

import { Plus, ReceiptText, Users, X } from "lucide-react";
import { currencyFor, formatCurrency } from "@/lib/format";
import { personKey, resolveSplit, type SplitMode, type SplitState } from "@/lib/split";

const MODES: { value: SplitMode; label: string; hint: string }[] = [
  { value: "even", label: "Evenly", hint: "Everyone pays the same." },
  { value: "order", label: "By order", hint: "Type the menu price of what each person had. Tax, service, delivery and discounts are spread for you." },
  { value: "exact", label: "Exact", hint: "Type what each person owes you. You pay the rest." },
];

type Props = {
  user: string;
  gross: number; // the full bill
  cashPart: number; // what the account paid (the rest was points, which are yours)
  state: SplitState;
  onChange: (s: SplitState) => void;
  people: string[]; // friends you've split with before, latest first
  open: boolean;
  onToggle: (open: boolean) => void;
  onItems?: () => void; // the bill was scanned: change who had what
};

/** "Split with friends" on the entry form. Sends each friend's part along as share_name / share_amount. */
export function SplitBill({ user, gross, cashPart, state, onChange, people, open, onToggle, onItems }: Props) {
  const symbol = currencyFor(user).symbol;
  const r = resolveSplit(state, gross, cashPart);
  const partOf = (name: string) => r.shares.find((s) => personKey(s.name) === personKey(name))?.amount ?? 0;
  const setFriend = (i: number, patch: Partial<SplitState["friends"][number]>) => onChange({ ...state, friends: state.friends.map((f, j) => (j === i ? { ...f, ...patch } : f)) });
  const add = (name = "") => {
    // Fill the empty row first, if there is one.
    const blank = state.friends.findIndex((f) => !f.name.trim() && !f.value);
    if (name && blank >= 0) setFriend(blank, { name });
    else onChange({ ...state, friends: [...state.friends, { name, value: "" }] });
  };
  const suggestions = people.filter((p) => !state.friends.some((f) => personKey(f.name) === personKey(p))).slice(0, 8);
  const mode = MODES.find((m) => m.value === state.mode)!;
  const names = r.shares.map((s) => s.name).filter(Boolean);

  return (
    <details
      className="extras"
      open={open}
      onToggle={(e) => {
        const next = e.currentTarget.open;
        if (next !== open) onToggle(next);
        if (next && !state.friends.length) add();
      }}
    >
      <summary>
        <Users size={15} /> Split with friends
        {names.length > 0 && <span className="extras-note">{names.join(", ")}</span>}
      </summary>

      <div className="segmented wide" role="group" aria-label="How to split">
        {MODES.map((m) => (
          <button key={m.value} type="button" className={state.mode === m.value ? "on" : ""} aria-pressed={state.mode === m.value} onClick={() => onChange({ ...state, mode: m.value })}>
            {m.label}
          </button>
        ))}
      </div>
      <p className="form-hint">{mode.hint}</p>

      <ul className="split-people">
        <li>
          <span className="split-who">
            {state.mode === "even" ? (
              <label className="check-line" style={{ margin: 0 }}>
                <input type="checkbox" checked={state.included} onChange={(e) => onChange({ ...state, included: e.target.checked })} /> <b>You</b>
              </label>
            ) : (
              <b>You</b>
            )}
          </span>
          {state.mode === "order" && (
            <span className="amount-input">
              <em>{symbol}</em>
              <input type="number" inputMode="decimal" min={0} step="any" placeholder="0" value={state.mine} onChange={(e) => onChange({ ...state, mine: e.target.value })} aria-label="What you ordered" />
            </span>
          )}
          <span className="split-part">{state.mode === "order" && <small>pays </small>}{formatCurrency(r.mine, user)}</span>
          <span />
        </li>
        {state.friends.map((f, i) => (
          <li key={i}>
            <input className="split-name" list="ems-people" placeholder="Name" maxLength={60} value={f.name} onChange={(e) => setFriend(i, { name: e.target.value })} aria-label={`Friend ${i + 1}`} />
            {state.mode !== "even" && (
              <span className="amount-input">
                <em>{symbol}</em>
                <input type="number" inputMode="decimal" min={0} step="any" placeholder="0" value={f.value} onChange={(e) => setFriend(i, { value: e.target.value })} aria-label={state.mode === "order" ? `What ${f.name || "they"} ordered` : `What ${f.name || "they"} owe`} />
              </span>
            )}
            {state.mode !== "exact" && <span className="split-part">{state.mode === "order" && <small>pays </small>}{formatCurrency(partOf(f.name), user)}</span>}
            <button type="button" className="icon-button" aria-label={`Remove ${f.name || "person"}`} onClick={() => onChange({ ...state, friends: state.friends.filter((_, j) => j !== i) })}><X size={15} /></button>
          </li>
        ))}
      </ul>
      <datalist id="ems-people">
        {people.map((p) => <option key={p} value={p} />)}
      </datalist>

      <div className="chip-row">
        {onItems && <button type="button" className="chip-button strong" onClick={onItems}><ReceiptText size={12} /> Who had what</button>}
        {suggestions.map((p) => (
          <button key={p} type="button" className="chip-button" onClick={() => add(p)}><Plus size={12} /> {p}</button>
        ))}
        <button type="button" className="chip-button strong" onClick={() => add()}><Plus size={12} /> Add person</button>
      </div>

      {state.mode === "order" && r.extraPct !== null && Math.abs(r.extraPct) >= 0.05 && !r.problem && (
        <p className="form-hint">
          The bill is {Math.abs(r.extraPct).toFixed(1)}% {r.extraPct > 0 ? "above" : "below"} the menu prices, so everyone pays {Math.abs(r.extraPct).toFixed(1)}% {r.extraPct > 0 ? "more" : "less"}.
          {!state.mine && " You have nothing ordered, so your friends cover the whole bill."}
        </p>
      )}
      {gross <= 0 && names.length + state.friends.filter((f) => f.name.trim()).length > 0 && <p className="form-hint">Enter the full bill above first.</p>}
      {r.problem && <p className="form-hint bad">{r.problem}</p>}
      <p className="form-hint">Only your part counts as spending. Their parts go to <b>Owed to me</b> until they pay you back.</p>

      {!r.problem &&
        r.shares.map((s) => (
          <span key={s.name}>
            <input type="hidden" name="share_name" value={s.name} />
            <input type="hidden" name="share_amount" value={String(s.amount)} />
            <input type="hidden" name="share_note" value={s.note ?? ""} />
          </span>
        ))}
    </details>
  );
}
