/**
 * EMS · sends your new CIMB Niaga emails from Gmail to the Inbox of your expense app, every 5 minutes.
 * Nothing becomes an entry until you tap Add in the app.
 *
 * Setup, once:
 *  1. script.google.com (signed in as the Gmail account the bank writes to) → New project → paste this file → Save.
 *  2. Project Settings → Script properties: add EMS_URL (the address on the app's Inbox page, ending in /api/ingest)
 *     and EMS_KEY (your key from the same page).
 *  3. In the editor pick "setup" and press Run. Allow it to read your Gmail and connect to the internet.
 *
 * What it does: reads only emails from the senders below that came after setup, skips any that Gmail can't confirm
 * were sent by cimbniaga.co.id, and sends the app the sender, subject, time and the email's text and table tags
 * (no styles, links or pictures). Run "sendNew" to send right away instead of waiting.
 */

const SENDERS = ["octo-noreply@cimbniaga.co.id", "bifast.noreply@cimbniaga.co.id", "debitcard.notification@cimbniaga.co.id"];
const DAY = 24 * 60 * 60 * 1000;

function setup() {
  const p = PropertiesService.getScriptProperties();
  const url = p.getProperty("EMS_URL");
  const key = p.getProperty("EMS_KEY");
  if (!url || !key) throw new Error("Add EMS_URL and EMS_KEY under Project Settings → Script properties first.");
  const res = UrlFetchApp.fetch(url, { headers: { "x-ems-key": key }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error(`The app didn't accept it (${res.getResponseCode()}): ${res.getContentText().slice(0, 200)}`);
  if (!p.getProperty("SINCE")) p.setProperty("SINCE", String(Date.now())); // only emails from now on
  for (const t of ScriptApp.getProjectTriggers()) if (t.getHandlerFunction() === "sendNew") ScriptApp.deleteTrigger(t);
  ScriptApp.newTrigger("sendNew").timeBased().everyMinutes(5).create();
  Logger.log("Connected. New CIMB emails go to your app every 5 minutes.");
}

function sendNew() {
  const p = PropertiesService.getScriptProperties();
  const url = p.getProperty("EMS_URL");
  const key = p.getProperty("EMS_KEY");
  const since = Math.max(Number(p.getProperty("SINCE") || Date.now()), Date.now() - 3 * DAY);
  const sent = JSON.parse(p.getProperty("SENT") || "[]"); // ids already sent, so each email goes once
  const threads = GmailApp.search(`from:(${SENDERS.join(" OR ")}) newer_than:2d`, 0, 50);
  try {
    for (const thread of threads) {
      for (const m of thread.getMessages()) {
        const id = m.getId();
        if (m.getDate().getTime() < since || sent.includes(id)) continue;
        const from = m.getFrom();
        if (!SENDERS.some((s) => from.toLowerCase().includes(s))) continue;
        if (!fromTheBank(m)) {
          Logger.log(`Skipped, Gmail can't confirm it's from CIMB: ${m.getSubject()}`);
          sent.push(id);
          continue;
        }
        const res = UrlFetchApp.fetch(url, {
          method: "post",
          contentType: "application/json",
          headers: { "x-ems-key": key },
          muteHttpExceptions: true,
          payload: JSON.stringify({ source: "email", id, from, subject: m.getSubject(), date: m.getDate().toISOString(), text: bare(m.getBody()) }),
        });
        const code = res.getResponseCode();
        if (code === 401) throw new Error("The app doesn't accept the key any more. Copy it again from its Inbox page into EMS_KEY.");
        if (code >= 500 || code === 429) {
          Logger.log(`The app didn't answer (${code}). Trying again in 5 minutes.`);
          continue;
        }
        sent.push(id); // saved, already there, or not a transaction: nothing to try again
      }
    }
  } finally {
    p.setProperty("SENT", JSON.stringify(sent.slice(-200)));
  }
}

/** The email's text with only its tags' names: no styles, links, pictures or tracking. The app reads the tables from that. */
function bare(html) {
  return html
    .replace(/<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(\/?)([a-z][a-z0-9]*)\b[^>]*>/gi, "<$1$2>")
    .replace(/\s+/g, " ")
    .slice(0, 20000);
}

/** Gmail's own check, the topmost Authentication-Results header: signed by (DKIM) or passing DMARC for cimbniaga.co.id. */
function fromTheBank(m) {
  const raw = m.getRawContent();
  const end = raw.search(/\r?\n\r?\n/);
  const head = (end < 0 ? raw : raw.slice(0, end)).replace(/\r?\n[ \t]+/g, " ");
  const gmail = head.split(/\r?\n/).find((line) => /^Authentication-Results:\s*mx\.google\.com/i.test(line));
  if (!gmail) return false;
  return /\bdkim=pass\b[^;]*header\.(?:i=@|d=)(?:[\w-]+\.)*cimbniaga\.co\.id\b/i.test(gmail) || /\bdmarc=pass\b[^;]*header\.from=(?:[\w-]+\.)*cimbniaga\.co\.id\b/i.test(gmail);
}
