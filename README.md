# reverse.ai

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
