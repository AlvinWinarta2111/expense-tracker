"use client";

import { useEffect, useRef, useState } from "react";
import { AlertCircle, Check, CheckCircle2, GripVertical, ImageIcon, Pencil, Plus, Trash2, Undo2, Users, X } from "lucide-react";
import { BankList, type BankProps, type ListPage } from "@/components/BankList";
import { PhotoStrip } from "@/components/PhotoStrip";
import { ScanButton } from "@/components/ScanButton";
import type { Photo, Scan, ScanJob } from "@/components/scan";
import type { BillItem } from "@/lib/bill";
import { forget, give, giveRest, has, left, ME, part, portions, take, tally, tap, toSplit, type Claim, type Person } from "@/lib/claims";
import { currencyFor, formatCurrency } from "@/lib/format";
import { cleanName, personKey, resolveSplit } from "@/lib/split";

const COLORS = ["#1f5a45", "#D98A2B", "#3F7FBF", "#C0619F", "#7A6BC9", "#2E9C8A", "#D24B60", "#6b1f2a"]; // the app's own category colours

type Props = {
  user: string;
  known: string[]; // friends you've split with before
  canSplit: boolean; // splitting needs an account
  job?: ScanJob; // a photo that's still being read
  scan?: Scan; // or a bill that was read earlier, to change who had what
  onDone: (scan: Scan) => void;
  onClose: () => void;
  /** Also takes a screenshot of the list of transactions in a bank app. Without this everything is read as a bill. */
  bank?: BankProps;
};

/** A scanned bill, from "Reading…" to who had what. Or the list from your bank, to what isn't logged yet. */
export function ScanSheet({ job: first, scan: before, onClose, bank, ...rest }: Props) {
  const [job, setJob] = useState(first);
  const [photo, setPhoto] = useState<Photo | null>(before?.photo ?? null);
  const [scan, setScan] = useState<Scan | null>(before ?? null);
  const [page, setPage] = useState<ListPage | null>(null);
  const [asList, setAsList] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = useRef(false);
  const close = () => (asList || !changed.current || window.confirm("Close without using this? Who had what isn't kept.")) && onClose();

  useEffect(() => {
    if (!job) return;
    let current = true;
    setError(null);
    setPhoto(null);
    setPage(null);
    setAsList(false);
    job.photo.then((p) => current && setPhoto(p), () => {});
    Promise.all([job.photo, job.result]).then(
      ([p, r]) => {
        if (!current) return;
        const items = r.bill.items.length > 0;
        if (items) setScan({ bill: r.bill, areas: r.areas, photo: p, people: [{ id: ME, name: "You" }], claims: r.bill.items.map(() => null) });
        if (bank && r.list) setPage({ list: r.list, areas: r.areas, photo: p });
        if (bank && r.list && (r.isList || !items)) setAsList(true);
        else if (!items) setError(bank?.account ? "No transactions found. Take a screenshot of the list in your bank app, with the amounts in view." : "No prices found. Lay the bill flat, get close enough to fill the photo, and keep your shadow off it.");
      },
      (e: Error) => current && setError(e.message),
    );
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job]);

  const showList = asList && page && bank;
  return (
    <div className="overlay">
      <div className="composer-card scan-sheet" role="dialog" aria-modal="true" aria-label={showList ? "List from your bank" : "Scanned bill"}>
        <div className="composer-head">
          <div>
            <div className="section-kicker">{showList ? "From your bank app" : bank?.account ? "Your bank's list" : "Scanned bill"}</div>
            <h2>{showList ? "What isn't logged yet?" : scan ? scan.bill.merchant || "Who had what?" : error ? "That didn't work" : bank?.account ? "Reading the list…" : "Reading the bill…"}</h2>
          </div>
          <button type="button" className="icon-button" onClick={close} aria-label="Close"><X size={18} /></button>
        </div>
        {showList ? (
          <BankList {...bank} user={rest.user} first={page} onBill={scan && !bank.account ? () => setAsList(false) : undefined} />
        ) : scan ? (
          <WhoHadWhat {...rest} start={scan} onChange={() => (changed.current = true)} onList={page && (scan.bill.off || !scan.bill.totalSure) ? () => setAsList(true) : undefined} />
        ) : (
          <div className="scan-wait" aria-busy={!error}>
            <div className="scan-preview">{photo && <img src={photo.url} alt="Your photo" />}{!error && <span className="scan-beam" />}</div>
            {error ? (
              <>
                <div className="form-error" role="alert"><AlertCircle size={15} /> {error}</div>
                <div className="form-actions">
                  <button type="button" className="ghost-button" onClick={onClose}>Type it in</button>
                  <ScanButton onScan={setJob} />
                  <ScanButton camera className="primary-button" onScan={setJob}>Try another photo</ScanButton>
                </div>
              </>
            ) : (
              <p className="form-hint" role="status">This takes a few seconds. The photo is read on your own server and isn&apos;t kept.</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** hold: a finger on an item, not moving yet. pull: about to drag. slide: over the squares; off = it takes items away. */
type Gesture = { kind: "hold" | "pull" | "slide" | "drag"; item: number; id: number; x: number; y: number; done: Set<number>; off: boolean; timer?: number };

function WhoHadWhat({ user, known, canSplit, start, onDone, onChange, onList }: Omit<Props, "job" | "scan" | "onClose" | "bank"> & { start: Scan; onChange: () => void; onList?: () => void }) {
  const [scan, setScan] = useState(start);
  const [active, setActive] = useState<string>(start.people.at(-1)!.id); // whose items you're tapping: a person, or "all"
  const [past, setPast] = useState<Pick<Scan, "people" | "claims">[]>([]);
  const [view, setView] = useState<"give" | "fix" | "photo">("give");
  const [adding, setAdding] = useState<{ item?: number } | null>(null); // item: dropped on "+", so it goes to the new name
  const [dragging, setDragging] = useState<{ item: number; over: string | null } | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const moved = useRef(false); // a slide or drag just ended: the click that follows isn't a tap

  const { bill, people, claims } = scan;
  const money = (n: number) => formatCurrency(n, user);
  const colorOf = (id: string) => COLORS[Math.max(0, people.findIndex((p) => p.id === id)) % COLORS.length];
  const nameOf = (id: string) => (id === ME ? "you" : people.find((p) => p.id === id)?.name ?? "");
  const friends = people.length > 1;

  const ordered = bill.items.reduce((s, i) => s + i.amount, 0);
  const { of, left: rest } = tally(bill.items, claims, people);
  // With everything given out these are the exact parts; until then, what each has so far plus their share of the tax.
  const split = rest.count || !friends ? null : resolveSplit(toSplit(bill.items, claims, people), bill.total, bill.total);
  const pays = (p: Person) => (!friends ? bill.total : split ? (p.id === ME ? split.mine : split.shares.find((s) => personKey(s.name) === personKey(p.name))?.amount ?? 0) : ordered ? Math.floor((of[p.id] * bill.total) / ordered) : 0);
  const doubtful = bill.items.filter((i) => !i.sure).length;
  const corrected = bill.items.filter((i) => i.was !== undefined).length;

  const remember = () => {
    onChange();
    setPast((p) => [...p.slice(-40), { people, claims }]);
  };
  const setClaims = (next: (c: Claim, i: number) => Claim) => setScan((s) => ({ ...s, claims: s.claims.map(next) }));
  // Dropping a dish that everyone shares onto one name makes it theirs.
  const giveTo = (i: number, id: string) => setClaims((c, j) => (j !== i ? c : id === "all" ? "all" : give(c === "all" ? null : c, id, portions(bill.items[i]))));

  function tapItem(i: number) {
    if (moved.current) return void (moved.current = false);
    remember();
    setClaims((c, j) => (j !== i ? c : active === "all" ? (c === "all" ? null : "all") : tap(c, active, portions(bill.items[i]), people)));
  }

  function addPeople(text: string) {
    const names = text.split(",").map(cleanName).filter(Boolean).map((n) => (n === n.toLowerCase() ? n.charAt(0).toUpperCase() + n.slice(1) : n));
    const fresh = names.filter((n, i) => !people.some((p) => p.id !== ME && personKey(p.name) === personKey(n)) && names.findIndex((x) => personKey(x) === personKey(n)) === i).map((name) => ({ id: `p-${personKey(name)}`, name }));
    const item = adding?.item;
    setAdding(null);
    const who = fresh[0]?.id ?? people.find((p) => p.id !== ME && names.some((n) => personKey(n) === personKey(p.name)))?.id;
    if (!who) return;
    remember();
    setScan((s) => ({ ...s, people: [...s.people, ...fresh], claims: item === undefined ? s.claims : s.claims.map((c, i) => (i === item ? give(c, who, portions(bill.items[i])) : c)) }));
    setActive(who);
  }

  function removePerson(id: string) {
    remember();
    setScan((s) => ({ ...s, people: s.people.filter((p) => p.id !== id), claims: s.claims.map((c) => forget(c, id, s.people)) }));
    setActive(ME);
  }

  function undo() {
    const last = past.at(-1);
    if (!last) return;
    setPast(past.slice(0, -1));
    setScan((s) => ({ ...s, ...last }));
    if (active !== "all" && !last.people.some((p) => p.id === active)) setActive(last.people.at(-1)!.id);
  }

  // ---------- drag onto a name, or slide down the squares ----------

  const handlers = useRef({ move: (_: PointerEvent) => {}, end: (_: PointerEvent) => {} });
  handlers.current = {
    move(e) {
      const g = gesture.current;
      if (!g || e.pointerId !== g.id) return;
      const far = Math.hypot(e.clientX - g.x, e.clientY - g.y) > 7;
      if (g.kind === "hold") return far ? stop() : undefined; // it's a scroll
      if (g.kind === "pull" && far) lift(g);
      if (g.kind === "drag") {
        if (ghost.current) ghost.current.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
        const over = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-person]")?.dataset.person ?? null;
        setDragging((d) => (d && d.over !== over ? { ...d, over } : d));
      }
      if (g.kind === "slide") {
        const at = document.elementFromPoint(e.clientX, e.clientY);
        // Sideways off the squares, before giving anything: that's someone dragging the item to a name.
        if (!g.done.size && far && !at?.closest(".scan-pie") && Math.abs(e.clientX - g.x) > 24) return lift(g);
        const under = at?.closest(".scan-pie")?.closest<HTMLElement>("[data-item]")?.dataset.item;
        if (under !== undefined && (Number(under) !== g.item || g.done.size)) for (const i of g.done.size ? [Number(under)] : [g.item, Number(under)]) paint(g, i);
        // Keep going when you reach the edge of the list.
        const box = list.current?.getBoundingClientRect();
        if (box && g.done.size) list.current!.scrollTop += e.clientY > box.bottom - 36 ? 9 : e.clientY < box.top + 36 ? -9 : 0;
      }
    },
    end(e) {
      const g = gesture.current;
      if (!g || e.pointerId !== g.id) return;
      if (g.kind === "drag" && e.type === "pointerup") {
        const over = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-person]")?.dataset.person;
        if (over === "+") setAdding({ item: g.item });
        else if (over) {
          remember();
          giveTo(g.item, over);
          setActive(over);
        }
      }
      stop();
    },
  };

  function lift(g: Gesture) {
    g.kind = "drag";
    moved.current = true;
    setDragging({ item: g.item, over: null });
    navigator.vibrate?.(12);
    requestAnimationFrame(() => ghost.current && (ghost.current.style.transform = `translate(${g.x}px, ${g.y}px)`));
  }

  function paint(g: Gesture, i: number) {
    if (g.done.has(i)) return;
    if (!g.done.size) {
      remember();
      g.off = isTheirs(i); // starting on one they already have takes items off instead
      moved.current = true;
    }
    g.done.add(i);
    setClaims((c, j) => (j !== i ? c : active === "all" ? (g.off ? null : "all") : g.off ? take(c, active, people) : give(c, active, portions(bill.items[i]))));
  }
  const isTheirs = (i: number) => (active === "all" ? claims[i] === "all" : has(claims[i], active, portions(bill.items[i])));

  function stop() {
    window.clearTimeout(gesture.current?.timer);
    gesture.current = null;
    setDragging(null);
  }

  function press(e: React.PointerEvent) {
    const target = e.target as HTMLElement;
    const item = Number(target.closest<HTMLElement>("[data-item]")?.dataset.item ?? -1);
    if (item < 0 || e.button || gesture.current) return;
    moved.current = false;
    const kind = target.closest(".scan-pie") ? "slide" : target.closest(".scan-grip") || e.pointerType === "mouse" ? "pull" : "hold";
    const g: Gesture = { kind, item, id: e.pointerId, x: e.clientX, y: e.clientY, done: new Set(), off: false };
    gesture.current = g;
    // On a phone you can also press an item for a moment and then drag it.
    if (kind === "hold") g.timer = window.setTimeout(() => gesture.current === g && lift(g), 380);
  }

  useEffect(() => {
    const move = (e: PointerEvent) => handlers.current.move(e);
    const end = (e: PointerEvent) => handlers.current.end(e);
    // Once an item is lifted, moving your finger mustn't scroll the list.
    const hold = (e: TouchEvent) => gesture.current?.kind === "drag" && e.cancelable && e.preventDefault();
    const el = list.current;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    el?.addEventListener("touchmove", hold, { passive: false });
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      el?.removeEventListener("touchmove", hold);
    };
  }, [view]);

  // ---------- what's shown ----------

  function whoLine(i: number): string {
    const c = claims[i];
    const qty = portions(bill.items[i]);
    if (!c) return "Nobody yet";
    if (c === "all") return "Everyone";
    const names = people.filter((p) => c.who[p.id]).map((p) => (!c.even && Number.isInteger(c.who[p.id]) && c.who[p.id] > 1 ? `${p.name} ×${c.who[p.id]}` : p.name));
    const n = left(c, qty);
    return `${names.join(", ")}${n ? ` · ${Number.isInteger(n) ? n : "part"} left` : ""}`;
  }
  function pie(i: number): React.CSSProperties {
    const qty = portions(bill.items[i]);
    let at = 0;
    const slices = people.flatMap((p) => {
      const size = part(claims[i], p.id, qty, people) * 100;
      if (!size) return [];
      at += size;
      return [`${colorOf(p.id)} ${at - size}% ${at}%`];
    });
    return slices.length ? { background: `conic-gradient(${slices.join(", ")}, var(--line) ${at}% 100%)`, border: 0 } : {};
  }
  const only = (i: number) => people.find((p) => part(claims[i], p.id, portions(bill.items[i]), people) > 0.999); // has it all

  if (view === "fix") return <FixPrices user={user} scan={scan} onCancel={() => setView("give")} onDone={(next) => { onChange(); setPast([]); setScan(next); setView("give"); }} />;
  if (view === "photo")
    return (
      <>
        <div className="scan-photo"><img src={scan.photo.url} alt="The bill" /></div>
        <div className="scan-dock"><button type="button" className="primary-button full" onClick={() => setView("give")}>Back to the items</button></div>
      </>
    );

  return (
    <>
      <div className={`scan-check ${bill.off || doubtful || !bill.totalSure ? "ask" : ""}`} role="status">
        {bill.off || doubtful || !bill.totalSure ? <AlertCircle size={15} /> : <CheckCircle2 size={15} />}
        <span>
          {bill.off ? (
            <>The prices are <b>{money(Math.abs(bill.off))}</b> {bill.off > 0 ? "short of" : "over"} the bill. Check them against the photo.</>
          ) : doubtful ? (
            <>It adds up, but {doubtful === 1 ? "one price was" : `${doubtful} prices were`} hard to read.</>
          ) : !bill.totalSure ? (
            <>Not sure about the total. Is <b>{money(bill.total)}</b> what you paid?</>
          ) : (
            <>Adds up to <b>{money(bill.total)}</b>{corrected ? `, after fixing ${corrected === 1 ? "one misread price" : `${corrected} misread prices`}` : ""}</>
          )}
        </span>
        <button type="button" className="icon-button" onClick={() => setView("photo")} aria-label="See the photo" title="See the photo"><ImageIcon size={16} /></button>
        <button type="button" className="icon-button" onClick={() => { setAdding(null); setView("fix"); }} aria-label="Change items or prices" title="Change items or prices"><Pencil size={15} /></button>
      </div>

      <ul className="scan-items" ref={list} onPointerDown={press} onContextMenu={(e) => e.preventDefault()}>
        {bill.items.map((it, i) => (
          <li key={i} data-item={friends ? i : undefined} className={dragging?.item === i ? "lifted" : ""}>
            <button type="button" className="scan-row" disabled={!friends} aria-pressed={isTheirs(i)} aria-label={`${it.name}, ${money(it.amount)}${friends ? `. ${whoLine(i)}` : ""}`} onClick={() => tapItem(i)}>
              {friends && <span className="scan-pie"><span className="recent-icon" style={pie(i)}>{only(i)?.name.slice(0, 1) ?? ""}</span></span>}
              <span className="recent-copy">
                <b>{it.name}{portions(it) > 1 ? ` ×${it.qty}` : ""}</b>
                {friends && <small className={claims[i] && !left(claims[i], portions(it)) ? "" : "open"}>{whoLine(i)}</small>}
                {(!it.sure || it.was !== undefined) && <small className="ask">{it.was !== undefined ? `Read as ${money(it.was)}, corrected` : "Hard to read, check the price"}</small>}
              </span>
              <span className="amount">{money(it.amount)}</span>
            </button>
            {friends && <span className="scan-grip" aria-hidden><GripVertical size={16} /></span>}
          </li>
        ))}
        {onList && <li className="scan-extra"><span>Is this a list from your bank app? <button type="button" className="link-button" onClick={onList}>Compare it with your entries</button></span></li>}
        {bill.breakdown?.length ? (
          // Delivery, fees and discounts as printed, then what was paid: each line can be checked against the screenshot.
          <>
            {bill.breakdown.map((x, k) => (
              <li key={`fee${k}`} className="scan-extra fee"><span>{x.name}</span><span className="amount">{x.amount > 0 ? "+" : ""}{money(x.amount)}</span></li>
            ))}
            <li className="scan-extra fee sum"><span>Total{friends && bill.extra !== 0 ? ` · ${bill.extra > 0 ? "fees" : "discounts"} spread by what everyone had` : ""}</span><span className="amount">{money(bill.total)}</span></li>
          </>
        ) : bill.extra !== 0 && (
          <li className="scan-extra"><span>{bill.extra > 0 ? "Tax, service and fees" : "Discount, minus fees"}{friends ? " · spread by what everyone had" : ""}</span><span className="amount">{bill.extra > 0 ? "+" : ""}{money(bill.extra)}</span></li>
        )}
      </ul>

      <div className={`scan-dock ${dragging ? "dropping" : ""}`}>
        {canSplit && (
          <>
            <div className="scan-top">
              <p className="scan-hint">
                {dragging ? "Drop it on a name" : !friends ? "Were you with friends? Add their names to split this bill." : active === "all" ? <>Tap what <b>everyone</b> shared</> : <>Tap what <b>{nameOf(active)}</b> had, or drag an item onto a name</>}
              </p>
              {past.length > 0 && <button type="button" className="icon-button" onClick={undo} aria-label="Undo" title="Undo"><Undo2 size={16} /></button>}
            </div>
            <div className="scan-people">
              {people.map((p) => (
                <span key={p.id} className={`scan-person ${active === p.id ? "on" : ""} ${dragging?.over === p.id ? "over" : ""}`} data-person={p.id} style={{ "--c": colorOf(p.id) } as React.CSSProperties}>
                  <button type="button" aria-pressed={active === p.id} onClick={() => setActive(p.id)}><b>{p.name}</b><small>{money(pays(p))}</small></button>
                  {p.id !== ME && active === p.id && <button type="button" className="scan-remove" aria-label={`Remove ${p.name}`} onClick={() => removePerson(p.id)}><X size={13} /></button>}
                </span>
              ))}
              {friends && (
                <span className={`scan-person ${active === "all" ? "on" : ""} ${dragging?.over === "all" ? "over" : ""}`} data-person="all" style={{ "--c": "var(--maroon)" } as React.CSSProperties}>
                  <button type="button" aria-pressed={active === "all"} onClick={() => setActive("all")}><b><Users size={13} /> Everyone</b><small>shares it</small></button>
                </span>
              )}
              {!adding && <button type="button" className={`chip-button strong scan-plus ${dragging?.over === "+" ? "over" : ""}`} data-person="+" onClick={() => setAdding({})}><Plus size={14} /> {friends ? "Name" : "Add a name"}</button>}
            </div>
            {adding && <AddName known={known.filter((k) => !people.some((p) => personKey(p.name) === personKey(k)))} onAdd={addPeople} onCancel={() => setAdding(null)} />}
          </>
        )}

        {friends && (
          <div className="scan-rest">
            {rest.count ? (
              <>
                <span><b>{rest.count} left</b> · {money(rest.amount)}</span>
                <button type="button" className="chip-button" onClick={() => { remember(); setClaims((c, i) => giveRest(c, ME, portions(bill.items[i]), people)); }}>Rest is mine</button>
                <button type="button" className="chip-button" onClick={() => { remember(); setClaims((c, i) => giveRest(c, "all", portions(bill.items[i]), people)); }}>Share the rest</button>
              </>
            ) : (
              <span className="done"><Check size={14} /> Everything is given out</span>
            )}
          </div>
        )}
        <button type="button" className="primary-button full" disabled={friends && rest.count > 0} onClick={() => onDone(scan)}>
          {!friends ? `${canSplit ? "Just me" : "Use this total"} · ${money(bill.total)}` : rest.count ? "Give out everything first" : split && !split.shares.length ? `All mine · ${money(bill.total)}` : "Use this split"}
        </button>
      </div>

      {dragging && <div className="scan-ghost" ref={ghost}><b>{bill.items[dragging.item].name}</b> {money(bill.items[dragging.item].amount)}</div>}
    </>
  );
}

function AddName({ known, onAdd, onCancel }: { known: string[]; onAdd: (text: string) => void; onCancel: () => void }) {
  const [text, setText] = useState("");
  return (
    <form className="scan-add" onSubmit={(e) => { e.preventDefault(); if (text.trim()) onAdd(text); }}>
      <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Name, or a few: Budi, Sari" aria-label="Friend's name" autoFocus maxLength={200} enterKeyHint="done" autoComplete="off" />
      <button type="submit" className="secondary-button" disabled={!text.trim()}>Add</button>
      <button type="button" className="icon-button" aria-label="Cancel" onClick={onCancel}><X size={16} /></button>
      {known.length > 0 && <div className="chip-row tight">{known.slice(0, 8).map((k) => <button key={k} type="button" className="chip-button" onClick={() => onAdd(k)}><Plus size={12} /> {k}</button>)}</div>}
    </form>
  );
}

type Draft = { name: string; qty: string; amount: string; item?: BillItem; claim: Claim };

/** Correct what was read. Each line shows its piece of the photo, so there's nothing to look up. */
function FixPrices({ user, scan, onDone, onCancel }: { user: string; scan: Scan; onDone: (s: Scan) => void; onCancel: () => void }) {
  const symbol = currencyFor(user).symbol;
  const [items, setItems] = useState<Draft[]>(() => scan.bill.items.map((item, i) => ({ name: item.name, qty: String(item.qty), amount: String(item.amount), item, claim: scan.claims[i] })));
  const [extra, setExtra] = useState(String(scan.bill.extra));
  const [total, setTotal] = useState(String(scan.bill.total));
  const num = (s: string) => (Number.isFinite(Number(s)) ? Number(s) : 0);
  const set = (i: number, patch: Partial<Draft>) => setItems((list) => list.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const kept = items.filter((d) => num(d.amount) > 0);
  const off = Math.round((num(total) - num(extra) - kept.reduce((s, d) => s + num(d.amount), 0)) * 100) / 100;

  function done() {
    const next = kept.map((d) => {
      const same = d.item && d.item.amount === num(d.amount);
      return { claim: d.claim, item: { name: d.name.trim() || "Item", qty: Math.max(1, Math.round(num(d.qty)) || 1), amount: num(d.amount), sure: true, rows: d.item?.rows ?? [], ...(same && d.item?.was !== undefined ? { was: d.item.was } : {}) } };
    });
    const breakdown = num(extra) === scan.bill.extra ? scan.bill.breakdown : undefined; // changed by hand: the printed lines no longer add up to it
    onDone({ ...scan, bill: { ...scan.bill, items: next.map((n) => n.item), extra: num(extra), total: num(total), totalSure: true, off, breakdown }, claims: next.map((n) => n.claim) });
  }

  return (
    <>
      <ul className="scan-items scan-fix">
        {items.map((d, i) => (
          <li key={i} className={d.item && !d.item.sure ? "ask" : ""}>
            {d.item && <PhotoStrip key={d.item.rows.join()} photo={scan.photo} areas={d.item.rows.map((r) => scan.areas[r]).filter(Boolean)} />}
            <div>
              <input value={d.name} onChange={(e) => set(i, { name: e.target.value })} aria-label="Item" placeholder="Item" maxLength={80} />
              <input type="number" inputMode="numeric" min={1} value={d.qty} onChange={(e) => set(i, { qty: e.target.value })} aria-label="Quantity" />
              <span className="amount-input"><em>{symbol}</em><input type="number" inputMode="decimal" min={0} step="any" value={d.amount} onChange={(e) => set(i, { amount: e.target.value })} aria-label={`Price of ${d.name || "item"}`} /></span>
              <button type="button" className="icon-button" aria-label={`Remove ${d.name || "item"}`} onClick={() => setItems((list) => list.filter((_, j) => j !== i))}><Trash2 size={15} /></button>
            </div>
          </li>
        ))}
        <li><button type="button" className="chip-button strong" onClick={() => setItems((list) => [...list, { name: "", qty: "1", amount: "", claim: null }])}><Plus size={12} /> Add an item</button></li>
      </ul>
      <div className="scan-dock">
        <div className="scan-sum">
          <label>Tax, service, discount<span className="amount-input"><em>{symbol}</em><input type="number" inputMode="text" step="any" value={extra} onChange={(e) => setExtra(e.target.value)} /></span></label>
          <label>Total on the bill<span className="amount-input"><em>{symbol}</em><input type="number" inputMode="decimal" min={0} step="any" value={total} onChange={(e) => setTotal(e.target.value)} /></span></label>
        </div>
        <p className={`scan-hint ${off ? "bad" : "good"}`} role="status">{off ? `${formatCurrency(Math.abs(off), user)} ${off > 0 ? "still missing" : "too much"}` : "Everything adds up"}</p>
        <div className="scan-two">
          <button type="button" className="ghost-button" onClick={onCancel}>Cancel</button>
          <button type="button" className="primary-button" disabled={!kept.length || num(total) <= 0} onClick={done}>Done</button>
        </div>
      </div>
    </>
  );
}
