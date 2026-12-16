// Vercel Routing Middleware, only for GET /update.json: counts one update check from an installed app into today's
// total (estimate A, product/prds/usage-dashboard-metrics.md). Every running app fetches update.json about once a day,
// so the day's total approximates installs running that day, on every version. Only a number per UTC day is kept:
// no IP address, user agent or time of day. Browsers (user agent with "Mozilla") are not counted.
// It never changes the answer: the static update.json is served as before, and the count is written after the
// response (waitUntil). Any failure is swallowed, so update checks work even with the database down.
import { getSql } from './api/_db.mjs';
import { clock, utcDay } from './api/_shared.mjs';
import { METRICS, addTotals, isAppCheck } from './api/_usage_totals.mjs';

export const config = { matcher: '/update.json', runtime: 'nodejs' };

export async function countCheck(request) {
  try {
    if (!isAppCheck(request)) return;
    const sql = await getSql();
    if (sql) await addTotals(sql, [[utcDay(clock.now()), METRICS.updateChecks, '', 1]]);
  } catch { /* a missed count never breaks an update check */ }
}

export default function middleware(request, context) {
  const counting = countCheck(request);
  if (context && typeof context.waitUntil === 'function') context.waitUntil(counting);
  // returning nothing lets the request go on to the static update.json
}
