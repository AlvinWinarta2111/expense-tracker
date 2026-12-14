# EMS — Expense Monitoring System (Vercel edition)

This is the Next.js version of the Streamlit expense tracker, styled after the Task Management Team app. It uses the same Supabase tables (`entries` and `categories`), the same accounts and the same calculations.

| Streamlit | This app |
|---|---|
| Login with `[users]` in `secrets.toml` | Login with `APP_USERS` env var, signed httpOnly cookie |
| Home tab | **Overview**: balance, this month vs last month, 6-month chart, category split, recent entries |
| Analytics tab | **Analytics**: month picker, category bars, trend line, filterable table with edit and multi-delete |
| Add expense tab | **Add entry**: same fields, including Card/Cash for the `jpy` account, plus account, cashback and points |
| (new) | **Accounts**: balance per bank, e-wallet, cash, points wallet and credit card/PayLater; transfers between them |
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
- **Adjust balance** (scale icon on an account): enter what your bank shows. The difference is recorded as a correction, not as income or spending.
- **Transfer fee**: optional fee on a transfer, counted as spending from the source account and deleted together with the transfer.
- **Login lockout**: 5 wrong passwords from the same network, or 20 from anywhere, locks that user for 15 minutes.
- **Install on phone**: Chrome menu → Install app, or Safari Share → Add to Home Screen. Long-press the icon for "Add entry".

## Paid for others & settle up (update 5)

Run `supabase/migrations/005_paid_for_others.sql` once. It only adds things: a `receivable` account kind and a nullable `entries.counterparty` column.

| You do | Rows saved |
|---|---|
| Bill Rp 300.000 from Seabank, **Paid for others**: Daniel Rp 200.000 | Seabank −100.000 (your category) · Seabank −200.000 → Owed to me +200.000 (Transfer, counterparty Daniel), all linked |
| Daniel sends Rp 195.000 (Accounts → Owed to me → **Settle up**) | Owed to me −195.000 → Seabank +195.000 (Transfer) |
| …and you let the Rp 5.000 go | Owed to me −5.000 in a spending category (it becomes your spending) |
| Allen owed Rp 72.110 but sent Rp 72.500 | Owed to me −72.500 → Seabank +72.500 · Owed to me +390 (Income), or keep the 390 as "you owe Allen" |

- Only your share counts as spending and against budgets. Their shares sit in the hidden **Owed to me** account (created the first time you use it) until they pay.
- Settle up records exactly what arrived, so the bank balance always matches. The difference is your choice: keep it owed, or close it (a shortfall becomes your spending, an overpayment becomes income).
- People are matched case-insensitively ("kw" = "Kw"). Deleting the bill also deletes the IOU rows that came with it.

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
