# EMS — Expense Monitoring System (Vercel edition)

This is the Next.js version of the Streamlit expense tracker, styled after the Task Management Team app. It uses the same Supabase tables (`entries` and `categories`), the same accounts and the same calculations.

| Streamlit | This app |
|---|---|
| Login with `[users]` in `secrets.toml` | Login with `APP_USERS` env var, signed httpOnly cookie |
| Home tab | **Overview**: what's left to spend, spending pace, budgets per category, money on its way back, recent entries |
| Analytics tab | **Analytics**: month picker, category bars, trend line, filterable table with edit and multi-delete |
| Add expense tab | **Add entry**: same fields, including Card/Cash for the `jpy` account, plus account, cashback and points |
| (new) | **Entries**: everything by day, with search across all months and a download |
| (new) | **Owed to me**: split bills with friends, dinas expenses the office pays back |
| (new) | **Scan a bill**: photo or screenshot to items, to who had what, to a filled-in entry |
| (new) | **Accounts**: balance per bank, e-wallet, cash, points wallet and credit card/PayLater; transfers between them; a check against what your bank shows |
| GitHub Actions keep-alive | Daily Vercel cron at `/api/keep-alive` that pings Supabase |

All Supabase calls run on the server (Server Components and Server Actions). The key is never sent to the browser.

## Accounts, transfers, cashback & points

**One-time database update:** open Supabase → SQL Editor, paste `supabase/migrations/001_accounts_cashback.sql`, and press Run.
It only adds things (an `accounts` table, two nullable columns on `entries`, and hidden Transfer/Cashback categories), so the Streamlit app keeps working. If RLS is on for `entries`, give `accounts` the same policy (see the comment at the bottom of the file).
Until you run it, the app keeps working without accounts and the Accounts page shows this instruction.

How money is recorded:

| You do | Rows saved |
|---|---|
| Bill Rp 100.000, paid from BCA, earned Rp 5.000 Shopee Koin | BCA −100.000 (Shopping) · Shopee Koin +5.000 (Cashback) |
| Same bill, but Rp 10.000 of it paid with Shopee Koin | BCA −90.000 · Shopee Koin −10.000 (both Shopping) · Shopee Koin +5.000 (Cashback) |
| Top up GoPay Rp 200.000 from BCA | BCA −200.000 · GoPay +200.000 (Transfer) |
| Bill Rp 103.000 from Octo Pay, with **Top up first** Rp 103.000 from Octo Savers | Octo Savers −103.000 · Octo Pay +103.000 (Transfer) · Octo Pay −103.000 (bill), all linked |
| New account with a starting balance | new account +x (opening balance, not income). If older entries without an account exist, it's taken from "Unassigned" first |

- **Spent** = full bill price (including the part paid with points). **Cashback** is shown on its own. **Saved** = income − spent + cashback, which is the same result as the old "bill minus cashback" method.
- Transfers are excluded from income and spending.
- Rows that belong together share a `link_id`. Deleting one deletes the others, so balances stay correct.
- **Unassigned** = entries logged before accounts existed. A new account's starting balance uses that money first, so nothing is counted twice; anything beyond it is added as an opening balance.
- Points are counted 1 point = 1 currency unit (true for Shopee Koin, GoPay Coins and OVO Points).
- An account can only be archived once its balance is 0.

## Budgets, recurring entries, login lockout (update 2)

Run `supabase/migrations/002_budgets_recurring_login.sql` once. Then switch Vercel's `SUPABASE_KEY` to the **secret** key and redeploy.
After checking the app works, run `003_lock_down_public_key.sql`. That removes all access for the publishable key.

- **Budgets & recurring** page: a monthly budget per category (Overview turns amber at 80% and red when over), and entries that repeat every month. These are added on their day by the daily job and whenever you open the app, never twice.
- **Transfer fee**: optional fee on a transfer, counted as spending from the source account and deleted together with the transfer.
- **Login lockout**: 5 wrong passwords from the same network, or 20 from anywhere, locks that user for 15 minutes.
- **Install on phone**: Chrome menu → Install app, or Safari Share → Add to Home Screen. Long-press the icon for "Add entry".

- **Until payday** (Home): when you have a recurring income and one account pays for most things, the hero says what that account can take per day until the money comes in, and what usually leaves it (average of the last four weeks, `untilPayday` in `src/lib/month.ts`). Budgets are what you planned; this is what's there.

## Split bills, dinas and savings (update 5)

Run `supabase/migrations/005_split_dinas_savings.sql` once, **before** deploying this version. It only adds things: two account kinds (`savings` and the hidden `receivable`), four optional columns on `entries`, and one database function (`ems_apply`) that makes multi-row changes all-or-nothing. The previous app version keeps working on the updated database.

**Split with friends** (on the entry form, or type `dinner 231k split budi sari` in quick add)

| You do | Rows saved |
|---|---|
| Bill Rp 300.000 from your bank, Budi's part Rp 200.000 | Bank −100.000 (your category) · Bank −200.000 → Owed to me +200.000 (Transfer, counterparty Budi), all linked |
| Budi sends Rp 195.000 (**Owed to me → They paid**) | Owed to me −195.000 → Bank +195.000 (Transfer) |
| …and you let the Rp 5.000 go | Owed to me −5.000 in a spending category (it becomes your spending) |
| Sari owed Rp 72.000 but sent Rp 72.500 | Owed to me −72.500 → Bank +72.500 · Owed to me +500 (Income), or keep the 500 as "you owe Sari" |
| Budi pays you back by buying your lunch, Rp 43.000 (**They paid → Bought me something**, quick add `lunch 43k dibayarin budi`, or **A friend paid for this** on the form) | Owed to me −43.000 in Food (counterparty Budi). No account moves: what Budi owes goes down and the lunch is your spending. With nothing owed, you now owe Budi |

- **Owed to me** lists each friend's bills and payments by date: who paid, the amount, and what they owed after it. The round that was settled last folds open below.
- Only your part counts as spending and against budgets. Friends' parts sit in the hidden **Owed to me** account until they pay.
- Three ways to split: evenly, by order (type menu prices; tax, service, delivery and discounts are spread in proportion) or exact amounts. Parts always add up to exactly the bill.
- An existing bill can be split afterwards, and a split can be changed later: open the entry and edit it.
- The WhatsApp message is made on your device. Where friends should send the money is remembered on that device only, not in the database.

**Dinas: the office pays you back**

| You do | What happens |
|---|---|
| Tick **The office pays this back** on an expense | It counts in the budget like any other, and shows as awaiting on Home and Owed to me |
| **Owed to me → Office paid**, enter the one total they sent | The ticked expenses go back into their own category and month. What's left over is your allowance: Income, or a category you pick |

- The money is dated when it arrived, so account balances stay true, but it counts toward the month of the trip (`entries.budget_date`). A payout in January gives December its budget back.
- Paid less than ticked: the oldest expenses are covered first and the difference stays as your spending. Untick what they still have to pay.
- An expense that was paid back can't be deleted, and its amount, date and category can't change, until you undo the payout (Owed to me → Paid back).

**Savings accounts**: set an account's type to *Savings* (Accounts → pencil) and Home shows it apart from money that's ready to spend.

## Scan a bill (update 6)

The camera in the quick add bar (Home and New entry) takes a photo of a bill. On a phone there's a second button for a picture you already have, like a screenshot of a food order. No database change is needed.

1. **It's read on your own server** (`/api/scan`, about 3 seconds). No API key, no cost per scan, nothing sent to anyone else, and the photo isn't kept.
2. **It checks itself.** Quantity x price has to be the amount, and the items plus tax, service and discounts have to be the total. A misread price is corrected only when the bill leaves one possible answer, and you can see what was changed. Otherwise it says how much is off, and the pencil shows each line's piece of the photo next to its price.
3. **Who had what?** Add names, then tap a name and tap what they had, slide down the squares to give several at once, or drag an item onto a name (on a phone by its grip, or after holding it for a moment).

| You do | What it means |
|---|---|
| Tap "Ocha ×4" for Budi | He had one of the four. "3 left" until the others are given out |
| Give a dish to someone when it's all taken | They share it |
| **Everyone** | Shared equally, also by anyone you add later |
| **Rest is mine** / **Share the rest** | For whatever nobody has yet |

4. **The usual form opens, filled in**, split *By order*: tax, service and discounts are spread by what each person had. Nothing is saved until you press Save. A shop you've been to brings back its category and account.

What each friend had is kept in the note of their part, so the WhatsApp message, **Remind** and the search on Entries know it too ("gyoza" finds the bill).

**Food apps (GoFood, ShopeeFood, GrabFood):** screenshot the order details, with the items and the payment details in view; GoFood's PDF receipt works too. Delivery, app and packaging fees, vouchers, coins and promos are listed one by one under the items, as printed, ending in the total you paid, so each line can be checked against the screenshot. Understood: a crossed-out price next to or under the promo price, a discounted delivery fee, Indonesian or English labels, ShopeeFood group orders (the usernames above each person's dishes, "x 1" under each dish, the total next to "Sudah termasuk pajak" without a "Total" line), and the pictures and ⓘ icons that get read as letters. When the restaurant isn't on the screenshot (a scrolled ShopeeFood order), the name is left empty rather than guessed. The account comes from the payment line ("Dibayar pakai GoPay" picks your GoPay account). Split with friends, the fees and discounts are spread by what each person had. Tested on real GoFood and ShopeeFood screenshots, typed out in `bill.test.ts` with the names changed.

Good to know:
- It reads Latin letters, so the yen ledger doesn't have the camera. See `models/README.md` to add others.
- One screenshot per scan: for a long order, use your phone's scrolling screenshot so the items and the total are in one picture.
- Handwritten bills don't work. A slip with only a total (petrol, parking, a card slip) fills in the total.
- When it can't be sure it says so, in orange. Look at the photo then: the total it shows is the printed one, not a guess.
- From photo to entry: `src/lib/ocr.ts` reads the text, `textlines.ts` puts a name and its price on the same line, `billline.ts` works out what one line says, `billcheck.ts` makes the numbers agree, `bill.ts` puts the bill together, and `claims.ts` keeps who had what. When a bill is read wrong, type it out in `bill.test.ts` first, then fix the rule.
- `next.config.ts` lists the files the reader needs, because the build can't find them by itself. `.npmrc` stops its runtime from downloading a few hundred MB of graphics-card files. Without either, scanning breaks on Vercel while everything else keeps working.

## Check balances (update 7)

Run `supabase/migrations/006_balance_checks.sql` once. It only adds two tables. Without it everything works, except that the app doesn't remember when you last checked.

**Accounts → Check balances** (or the scale icon on one account): type what your bank or app shows, or tap ✓ when it's the same.

1. **They match**: remembered. Home and Accounts say which balances haven't been compared in the last week.
2. **They don't**: it looks for the one thing that explains the difference exactly, and you fix it with a tap. Everything typed in before the last check is left out, because it was right then.

| It finds | For example |
|---|---|
| Paid from another account | Your bank has 40.000 more than your entries say and your e-wallet as much less: "Lunch" moves to the e-wallet |
| Logged twice, or an entry that is exactly the difference | "Lunch" on two days in a row for the same amount |
| A typing slip | A zero too many, or two digits swapped: with 148.000 instead of 184.000 it adds up |
| Something you always pay the same for | Spotify, not logged since the last check |
| Transfer fees, interest, a salary that was a bit different this time, a friend or the office that paid you back | |

3. **Nothing fits**: add what's missing right there (several at once works too) and the difference counts down, or record money that moved between your accounts. **Just correct it** adds a correction that isn't income or spending. Use it last: a correction can hide two mistakes that partly cancel out.

- Tap an account's name to see everything on it with the balance after each line, like a bank statement.
- The rules are in `src/lib/gap.ts`. It asks, it never changes anything by itself.

## A screenshot of your bank's list (update 8)

Take a screenshot of the list of transactions in your bank or e-wallet app and pick it with the picture button on Home, or with **Read a screenshot of the list** when a balance doesn't match. It's read on your own server like a bill, and compared with your entries on that account:

- **Not logged yet**: ticked, with a name, a category and the day filled in. A transfer to or from another account of yours is added as a move. Daily interest is added as one amount.
- **Logged with another amount**: one tap to correct it.
- **Only in here**: you logged it on this account, but the bank doesn't show it.

Nothing is saved until you tap **Add these**, and there's an Undo. It remembers what you call each shop, and a second screenshot can be added when the list is long.

It goes by layout, not by app: amounts under each other, and lines that are close together. That was tested on invented screens in 22 layouts, **not on real screenshots**, so check the first few. When one is read wrong, write it out in `src/lib/banklist.test.ts` first, then fix the rule in `banklist.ts`. `bankmatch.ts` decides what's logged already.

Limits: transactions that failed are left out on purpose, and half a transaction at the edge of the screen may be missed. Yen accounts can't scan.

## Inbox: from your bank and phone (update 9)

Run `supabase/migrations/007_inbox.sql` once. It only adds two tables.

Your CIMB Niaga emails and your phone's notifications come into **Inbox** (in the menu, and a banner on Home when something waits). Each one is a card with the accounts, category, amount and day filled in. **Add** saves it the same way the Add page would: a top-up becomes a transfer, a fee on top is spending. **Not this** (✕) crosses it out. **Nothing is added by itself**, and both can be undone.

- **Gmail**: `integrations/gmail-to-ems.gs`, a Google Apps Script that runs in your own Google account every 5 minutes. It reads only CIMB's senders, skips any email Gmail can't confirm came from cimbniaga.co.id, and sends the app the email's text and table tags. The app never logs in to Gmail.
- **Android**: a MacroDroid macro sends the app name, title and text of notifications from the apps you pick (Seabank, Gojek, Shopee, blu, Superbank).
- The steps, the address and your key are on the Inbox page. The key is made from `SESSION_SECRET`, so there's nothing new to set up on Vercel. Changing `SESSION_SECRET` changes the key.

What it reads: CIMB top-ups to e-wallets, transfers between your own accounts (the "you have received" copy is left out so it isn't there twice), transfers to and from other people, QR payments, BI-FAST money in, and debit card payments (in rupiah; a dollar payment waits for you to type the amount). From notifications it takes the first rupiah amount and whether money went out or came in; promos are left out.

It learns as you go: the first time, you pick which of your accounts "CIMB ••••4321" is, and what a shop is called and where it goes. After that they're filled in. It warns when a message looks logged already (same amount, a day either side) and when two messages are the same money (your phone and the bank's email within 15 minutes). A friend sending money can be marked **paid back by** them, the same as Owed to me → They paid.

The rules are in `src/lib/ingest.ts` (reading) and `src/lib/inboxmatch.ts` (suggestions), tested on the layouts of real CIMB emails with made-up content. The notification rules are a first version: when one comes through wrong, add it to `src/lib/ingest.test.ts` and fix the rule.

## Quick add, entries and backup

- **Quick add** (Home and New entry): `maksi 35k gopay`, `taxi 180rb dinas`, `lunch 50k kemarin`, `+ bonus 500k`. It knows your account names, and brings back the category and account you used last time for the same item. You always see what it understood before saving. Plain rules, no AI: `src/lib/quickadd.ts`.
- **Several at once**: `maksi 16rb, kopi 20rb, taxi 180rb dinas`, or one per line. Each needs its own amount, so `nasi, ayam 35rb` stays one entry. A day or account said first counts for all of them: `kemarin: maksi 16rb, maklam 23rb`. They're saved together, or not at all.
- `/add?q=maksi 35k gopay` opens the form filled in, e.g. for a shortcut on your phone's home screen.
- **Entries**: grouped by day, tap to edit, repeat or delete. Search looks through every month (item, note, friend, account, amount).
- **Download**: *Spreadsheet* is a CSV of all your entries, *Full backup* a JSON with accounts, budgets and recurring rules too.

## Tests

`npm test` runs the money rules (splits, payouts, budgets, monthly totals, quick add, scanned bills) with Node's built-in runner, and reads three test pictures (a paper bill and two food-app orders) from start to finish. No extra packages; needs Node 22.18 or newer. Run it before changing anything in `src/lib`.

## Deploy to Vercel

1. Push this folder to a new GitHub repo. `.env.local` is git-ignored.
2. On vercel.com, go to **Add New → Project**, import the repo, and keep the Framework preset (Next.js).
3. Before the first deploy, add these under **Environment Variables**:

| Name | Value |
|---|---|
| `SUPABASE_URL` | same as in `secrets.toml` |
| `SUPABASE_KEY` | same as in `secrets.toml` |
| `APP_USERS` | `{"alvin":"…","aviana":"…","jpy":"…"}`, the `[users]` block as JSON |
| `SESSION_SECRET` | long random string (`openssl rand -hex 32`) |
| `APP_TIMEZONE` | `Asia/Jakarta` (optional) |
| `CRON_SECRET` | random string (optional, locks the keep-alive endpoint) |

4. Deploy. When you change an env var, redeploy (Deployments → ⋯ → Redeploy).

## Run locally

```bash
cp .env.example .env.local   # fill in the values
npm install
npm run dev                  # http://localhost:3000
```

## Notes

- Supabase returns at most 1000 rows per request. The Streamlit app silently stopped at 1000 entries; this app pages through all of them.
- "This month" uses `APP_TIMEZONE`, because Vercel servers run in UTC.
- Category colours live in `src/lib/format.ts` (`CATEGORY_COLORS`). Categories not in that list fall back to the `color` column in Supabase.
- Theme tokens (maroon, green, paper) are at the top of `src/app/globals.css`.
