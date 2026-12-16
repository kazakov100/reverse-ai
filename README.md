# Harfio

Fixes Hebrew ⇄ English typed in the wrong keyboard. Free beta for Mac and Windows.

- Website: https://reverseai.vercel.app
- Download (picks Mac or Windows): https://reverseai.vercel.app/get

## Usage counts and experiment results (opt-in)

Harfio apps whose user chose "Share counts" send one finished day of counts a day. Vercel functions in `api/v1/`,
stored in Neon Postgres (`db/schema.sql`; no IP address, user agent or time of receipt is stored):

- `POST /api/v1/daily`: one day's counts. 201 stored, 409 already stored, 400 malformed, 413 over 4 KB,
  429 rate limited, 503 no database, 500 database error.
- `POST /api/v1/daily/delete` with `{"id": "<usage ID>"}`: deletes every day stored under that ID (200 even when
  none).
- `GET /api/v1/results?since=YYYY-MM-DD` with `Authorization: Bearer $RESULTS_SECRET`: aggregates per experiment
  arm and the trial funnel, for the admin page (default: the last 90 days).
- `GET /api/v1/cleanup`: Vercel's daily cron (`vercel.json`), deletes days more than 6 months old
  (`Authorization: Bearer $CRON_SECRET`, sent by Vercel itself).

Owner steps, once:
1. Vercel → the `reverseai` project → Storage → add Neon in the EU (Frankfurt, matching `"regions": ["fra1"]` in
   `vercel.json`) and connect it to Production (this sets `DATABASE_URL`). Set Neon's restore window (history
   retention) to the shortest it allows, and accept the Neon and Vercel DPAs.
2. Run `db/schema.sql` once (Neon's SQL editor).
3. Set `RESULTS_SECRET` and `CRON_SECRET` in the project's Production environment variables.

Tests: `npm test` (no install needed; the database is faked).

## Manage page (/manage) and withdrawals

`/manage` is `manage.html`. On the friends-build site only the privacy page and the purchase pages have the "Withdraw from contract here" button to `/manage#withdraw` (the public pages stay as live),
which opens the form straight away.

- **Cancel renewal** links to Polar's customer portal: the **sandbox** portal (`https://sandbox.polar.sh/typeslipe/portal`).
  At go-live, switch the two links in `manage.html` (marked `GO-LIVE`).
- **Withdraw, or end now** is a form (name, email, license key or order number optional, and "withdraw" or "end now",
  the latter for Israel). It posts to `/api/v1/withdraw`, which always answers the same way ("received") whatever it
  finds, and:
  1. emails the buyer a receipt (only what was received and when; the notice time is the form's time);
  2. if the email and the key or order number match a purchase in Polar, decides with `api/_refund_rules.mjs`
     (table `2026-12-10-v2`). Money due: refunds through Polar and revokes the subscription. No money due (a monthly
     renewal, the period used up, a late notice): stops the renewal at period end (`PATCH` with
     `cancel_at_period_end`), never revokes. Then emails the result;
  3. otherwise emails a confirmation link (`/withdraw-confirm#t=…`, an AES-GCM token sealed with `WITHDRAW_SECRET`,
     valid 7 days, no readable personal data). The page acts only when the buyer presses "Confirm withdrawal", which
     posts to `/api/v1/withdraw-confirm`; that finds the customer by email and settles as in step 2.
- Both work without JavaScript: the form posts as an ordinary HTML form and gets an HTML receipt page back
  (`api/_pages.mjs`); the confirm page then asks for the code pasted from the email (the token stays in the link's
  fragment, which a page without JavaScript can't read, and never goes in a query string).
- The owner gets a copy of every notice on arrival ("verified, settling", or "received, unverified (confirmation link
  sent)" with the link's expiry to diarise), a copy of every result, and an alert for every failure (`ACTION NEEDED`
  in the subject).
- Never refunded or revoked automatically: disputed orders, several running subscriptions, sanctioned billing
  countries, anything the table doesn't cover. Those go to the owner. Late notices go to the owner too, flagged.
- Consent (the checkout checkbox) is read from the order, then the subscription, then the subscription's first order.

Code: `api/_withdraw.mjs` (Polar calls, token, emails, rate limits), `api/_pages.mjs` (the pages for browsers without
JavaScript), `api/v1/withdraw.mjs`, `api/v1/withdraw-confirm.mjs`, `withdraw-confirm.html`. Files starting with `_` in `api/` aren't served as functions.

## Environment variables (Vercel)

| Name | Used by | Value |
| --- | --- | --- |
| `POLAR_TOKEN` | `api/license/claim.mjs`, withdrawals | A Polar organization access token (secret). Sandbox and production tokens are separate. |
| `POLAR_API` | same | `https://sandbox-api.polar.sh` for the sandbox; unset means production (`https://api.polar.sh`). Anything else turns withdrawals off (handled by hand). |
| `POLAR_ORG` | withdrawals | The Polar organization ID: `db561dff-6044-4121-a7a4-c012b264a0a6` (sandbox, from the app's `Resources/config.json` → `polar.organization_id`). Change it with the token at go-live. Missing or malformed: withdrawals are handled by hand. |
| `WITHDRAW_SECRET` | withdrawals | At least 32 random characters (secret), for the confirmation links, e.g. `openssl rand -base64 48`. Changing it voids links already sent. Missing: no links, the owner is alerted instead. |
| `WITHDRAW_AUTO` | withdrawals | Kill switch. `off` (or `false`, `0`, `no`): every declaration is still received, acknowledged and sent to the owner, but nothing is refunded or revoked. Unset means on. |
| `REPORT_SCRIPT_URL`, `REPORT_SECRET` | `api/report.mjs`, withdrawals | The Apps Script web app and its secret (`sheet/Code.gs`). Withdrawals need the snippet below installed. |

### Scopes for `POLAR_TOKEN`

Polar → Settings → Access Tokens (one token per environment). Least privilege, from each endpoint's API reference:

| Scope | For |
| --- | --- |
| `checkouts:read` | claim: `GET /v1/checkouts/{id}` |
| `customer_sessions:write` | claim: `POST /v1/customer-sessions/` |
| `license_keys:write` | withdraw: `POST /v1/license-keys/validate` (Polar has no read-only scope for validating) |
| `benefits:read` | withdraw: `GET /v1/benefit-grants/` (which subscription granted the key) |
| `customers:read` | withdraw-confirm: `GET /v1/customers/` (the customer by verified email) |
| `subscriptions:write` | withdraw: `GET /v1/subscriptions/`, `GET /v1/subscriptions/{id}`, `DELETE /v1/subscriptions/{id}` (revoke) and `PATCH /v1/subscriptions/{id}` (cancel at period end) |
| `orders:read` | withdraw: `GET /v1/orders/` (latest and first order), `GET /v1/orders/{id}` (order numbers) |
| `disputes:read` | withdraw: `GET /v1/disputes/` (disputed orders go to the owner) |
| `refunds:write` | withdraw: `POST /v1/refunds/` |

## Withdrawal emails

`sheet/withdrawal-email.gs.txt` is the Apps Script side: the buyer's receipt, confirmation link and result, in English
then Hebrew, plain text; your copy of every notice on arrival and of every result; and alerts. It isn't installed: paste it into the script as its
header comment says, run `testWithdrawalEmails()`, then deploy a new version. It caps buyer emails at 60 a day and 6
per address in 6 hours. The API retries each call once and alerts you when an email fails; if even that fails, the
buyer still sees the receipt on screen.

## Tests

`node --test` (no dependencies; Polar and the Apps Script are faked). `tests/refund_rules.test.mjs` covers the rules
table, `tests/withdraw.test.mjs` the form, the link and the confirm step.

## Owner dashboard (/dashboard) and no-ID usage totals

- `/dashboard` (rewritten to `api/dashboard.mjs`): private page, sign-in with `DASHBOARD_TOKEN` (32+ characters,
  Production env var), then a 30-day httpOnly cookie. Never indexed (`robots.txt`, `X-Robots-Tag`), no analytics on it.
- `GET /api/dashboard/data?days=7|30|90`: the usage totals, signed in only, already masked ("<10").
- `POST /api/v1/hit` + `assets/typonik/count.js`: the website's own counts (visits, views, countries, Download clicks), off until `SITE_COUNTS=on`; see `docs/site-counts.md`.
- `POST /api/v1/check`: the app's automatic daily update check, counted per day and OS (estimate A). `update.json` stays a plain static file.
- `POST /api/v1/weekly`: the weekly report (estimate B); contract in `docs/usage-report-contract.md`.
- Table: `db/usage_totals.sql` (run in Neon; safe to run again). Downloads come from GitHub in the browser; website
  numbers are our own counts (`POST /api/v1/hit`); Umami and Vercel Analytics are linked for anything else.
- Try it locally: `npm run dashboard` (made-up numbers) or `npm run dashboard -- --real` (live GitHub downloads), then http://localhost:4321/dashboard (the token is printed).
