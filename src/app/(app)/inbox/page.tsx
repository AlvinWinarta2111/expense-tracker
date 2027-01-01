import { headers } from "next/headers";
import { ingestKey, requireUser } from "@/lib/auth";
import { getBankNames } from "@/lib/checks";
import { getAccounts, getCategories, todayISO } from "@/lib/data";
import { formatCurrency, formatDate } from "@/lib/format";
import { getHints, getInbox, loggedNear, owingNow } from "@/lib/inbox";
import { draftFor, loggedFor, twinsOf, type InboxItem } from "@/lib/inboxmatch";
import { DataError, PageHeader } from "@/components/ui";
import { CopyField, InboxList, type Card, type Done } from "@/components/InboxList";

const TZ = process.env.APP_TIMEZONE || "Asia/Jakarta";
const when = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: TZ, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));
const clock = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));
const what = (i: InboxItem) => (i.source === "phone" ? "notification" : "email");

export default async function InboxPage() {
  const user = await requireUser();
  const today = todayISO();
  const header = (
    <PageHeader
      eyebrow="Inbox"
      title="From your bank and phone."
      intro="What your CIMB emails and phone notifications said. Nothing is added until you tap Add, and ✕ crosses out a wrong one."
    />
  );

  let data;
  try {
    const [accounts, categories, inbox, learned, names] = await Promise.all([getAccounts(user), getCategories(true), getInbox(user), getHints(user), getBankNames(user)]);
    const [logged, owing] = await Promise.all([loggedNear(user, inbox.open), owingNow(user, accounts.accounts)]);
    data = { accounts, categories, inbox, learned, names, logged, owing };
  } catch (e) {
    return <>{header}<DataError message={(e as Error).message} /></>;
  }
  const { accounts, categories, inbox, learned, names, logged, owing } = data;
  const own = accounts.accounts.filter((a) => !a.archived && a.kind !== "receivable");
  const usable = categories.filter((c) => !c.archived && (c.kind ?? "normal") === "normal");
  const moves = categories.filter((c) => c.kind === "transfer").map((c) => c.id);
  const accountName = (id: number | null) => accounts.accounts.find((a) => a.id === id)?.name ?? null;
  const money = (n: number) => formatCurrency(Math.abs(n), user);
  const short = (iso: string) => formatDate(iso).replace(/ \d{4}$/, "");

  const twins = twinsOf(inbox.open);
  const ctx = { accounts: accounts.accounts, categories, learned, names, owing };
  const cards: Card[] = inbox.open.map((i) => ({
    ...i,
    when: when(i.occurred_at),
    draft: draftFor(i, ctx),
    logged: loggedFor(i, logged, moves).map((e) => `${e.item}, ${short(e.entry_date)}${accountName(e.account_id) ? ` · ${accountName(e.account_id)}` : ""} · ${e.amount > 0 ? "+" : "−"}${money(e.amount)}`),
    twins: (twins.get(i.id) ?? []).map((t) => `the ${t.app} ${what(t)} at ${clock(t.occurred_at)}`),
  }));
  const done: Done[] = inbox.done.map((i) => ({ id: i.id, status: i.status, source: i.source, label: `${i.item}${i.amount === null ? "" : ` · ${money(i.amount)}`}`, when: when(i.occurred_at), undoable: i.status === "dismissed" || i.entry_ids.length > 0 }));

  const h = await headers();
  const url = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}/api/ingest`;

  return (
    <>
      {header}
      {!inbox.ready ? (
        <div className="error-panel" role="alert"><b>One database update to go.</b><br />Run <code>supabase/migrations/007_inbox.sql</code> in Supabase, then reload.</div>
      ) : (
        <InboxList user={user} cards={cards} done={done} accounts={own} categories={usable} owing={owing} today={today} />
      )}

      <section className="panel inbox-connect">
        <div className="panel-heading">
          <div>
            <div className="section-kicker">Connect</div>
            <h2>Your Gmail and your phone</h2>
          </div>
        </div>
        <div className="panel-body">
          <p className="form-hint" style={{ marginTop: 0 }}>
            Both send what they see to this address with your key. Keep the key to yourself: with it someone could put messages in this inbox, though never straight into your entries.
          </p>
          <CopyField label="Address" value={url} />
          <CopyField label="Your key" value={ingestKey(user)} secret />

          <details className="extras">
            <summary>Gmail: your CIMB emails (every 5 minutes)</summary>
            <ol className="inbox-steps">
              <li>On a computer, open <b>script.google.com</b> signed in as the Gmail account the bank writes to, and make a <b>New project</b>.</li>
              <li>Replace what&apos;s there with <code>integrations/gmail-to-ems.gs</code> from the app&apos;s GitHub repository, and save.</li>
              <li>Under <b>Project Settings → Script properties</b>, add <code>EMS_URL</code> (the address above) and <code>EMS_KEY</code> (your key).</li>
              <li>Back in the editor, pick <b>setup</b> and press <b>Run</b>. Allow it to read your Gmail and connect to the internet. The log should say <i>Connected</i>.</li>
            </ol>
            <p className="form-hint">It only reads emails from CIMB Niaga that came after setup and that Gmail confirms are really from the bank, and sends the app only what it needs to read them.</p>
          </details>

          <details className="extras">
            <summary>Android: notifications from Seabank, GoPay and the rest</summary>
            <ol className="inbox-steps">
              <li>Install <b>MacroDroid</b> from the Play Store and add a macro.</li>
              <li>Trigger: <b>Notification → Notification received</b>. Pick the apps: Seabank, Gojek, Shopee, blu, Superbank (not OCTO: its emails already come through Gmail). Allow MacroDroid to read notifications when it asks.</li>
              <li>Action: <b>Web interactions → HTTP request</b>, method <b>POST</b>, the address above.</li>
              <li>Under headers add <code>x-ems-key</code> with your key as its value.</li>
              <li>Body, content type <code>text/plain</code>, three lines: <code>app:</code>, <code>title:</code> and <code>text:</code>, each followed by the notification&apos;s app name, title and text. Insert those with the <b>…</b> button next to the field.</li>
              <li>Save. The next payment notification turns up here in a few seconds.</li>
            </ol>
            <p className="form-hint">Promos and notifications without an amount are left out. Send a few real ones and say which came through wrong, so the reading can be improved.</p>
          </details>
        </div>
      </section>
    </>
  );
}
