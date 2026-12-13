# Rephrase V1 server: database, settings, and what Assaf sets for the friends build

_Engineering draft, 2026-12-13. Branch `rephrase-server` (cut from `experiments`). Code: `api/v1/rephrase.mjs`, `api/v1/rephrase/cleanup.mjs`, `api/_rephrase_*.mjs`, `db/rephrase.sql`. Contract: `code/rephrase/docs/v1-api.md`._

## Database (Neon, Frankfurt)
`db/rephrase.sql` makes four small tables and one function. It stores no text, rewrite, IP address or user agent. An owner is an HMAC-SHA256 of the license key or Rephrase ID with `REPHRASE_SALT`, never the key or ID itself.

- `rephrase_days`: cards per owner per UTC day. Deleted after 31 days.
- `rephrase_ids`: per Rephrase ID, the running total, the day its starting allowance ran out, and the day of its last request. Deleted 6 months after the last request.
- `rephrase_spend`: the month's model spend per slice (`start`, `daily`, `paid`). Holds no owner, and is kept.
- `rephrase_cards`: per card (the app's random UUID), the hashed owner, when it first came, how many requests came, and the verdict, so a card counts once. Every request deletes cards 5 minutes old, so a row usually goes within minutes; the daily cleanup takes any left. Engineering is asking Legal to list this record in privacy §4h.
- `rephrase_admit(...)`: one request's admission in one transaction. It counts the card, then decides it against the limits and the budget, failing closed.

The cleanup is `GET /api/v1/rephrase/cleanup`, a Vercel cron at 03:40 UTC (`vercel.json`). Vercel runs crons on production only.

## Environment variables (names only)
Required. Without any of them the endpoint answers `503 off`:
- `REPHRASE_ON`: `1` to serve. Anything else turns Rephrase off for everyone.
- `REPHRASE_CONSENT`: the consent version in force, for example `2026-12-13-a`. A request with a missing or other version gets `409 consent`, before anything is counted. The request's version is only compared with this setting: it is never stored, logged or sent on (Legal, Addendum 10).
- `REPHRASE_SALT`: a random secret of 16+ characters for the hashes. Changing it later resets every counter.
- `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`: Workers AI, called directly with no AI Gateway.
- `REPHRASE_POLAR_ORG`: the Polar **sandbox** organization ID. The code only calls `sandbox-api.polar.sh`, and the validate call needs no Polar token.
- `DATABASE_URL`: already set by the Neon integration.

Already there for the cleanup: `CRON_SECRET`.

Optional limits, with their defaults:
- `REPHRASE_START` = 20 (about 300 for the friends build);
- `REPHRASE_FREE_DAILY` = 2;
- `REPHRASE_PAID_DAILY` = 20;
- `REPHRASE_BUDGET_USD` = 10;
- `REPHRASE_SLICE_USD` = 2 (each for the start and daily slices).

A value that isn't a number turns Rephrase off rather than guessing.

## Before the friends build (Assaf)
The friends build runs on production after this branch is merged to `main`. Only `site-main` deploys, and Vercel runs the cleanup cron on production only, so there is no preview step.
1. **The tables.** Run `db/rephrase.sql` once in the production Neon database (Frankfurt), in Neon's SQL editor, after `db/schema.sql`. It is safe to run again.
2. **The settings.** In Vercel → Settings → Environment Variables (Production), set the required names above.
   - Make the salt yourself (for example `openssl rand -base64 32`) and paste it only into Vercel.
   - The Cloudflare token needs Workers AI permission only.
   - Set `REPHRASE_START=300` for the friends build.
   - Leave `REPHRASE_ON` unset until the friends build should start. Until then the endpoint answers `503 off`, so the merge and deploy can go first.
3. **The deploy.** You run it from `site-main`; the hook blocks it here. Nothing user-facing ships without Legal's gate.

## Tests
`npm test` needs no install: the model and Polar are mocked at `fetch`, and the store is an in-memory stand-in. Run `npm i --no-save @electric-sql/pglite` first to also run the limit scenarios against real Postgres with `db/rephrase.sql`.
