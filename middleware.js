// Vercel Routing Middleware, only for GET /update.json: counts one update check from an installed app into today's
// total (estimate A, product/prds/usage-dashboard-metrics.md). Every running app fetches update.json about once a day,
// so the day's total approximates installs running that day, on every version. Only a number per UTC day is kept:
// no IP address, user agent or time of day. Only the apps' own User-Agents count (see isAppCheck): not browsers,
// curl or crawlers.
// It never changes the answer: it returns "continue" (the x-middleware-next header, which is what next() from
// @vercel/functions returns), so the static update.json is served as before. The count is
// awaited (no waitUntil needed) but capped at 1.5 s, and any failure is swallowed, so a slow or broken database only
// costs a missed count, never an update check.
import { getSql } from './api/_db.mjs';
import { clock, utcDay } from './api/_shared.mjs';
import { METRICS, addTotals, isAppCheck } from './api/_usage_totals.mjs';

export const config = { matcher: '/update.json', runtime: 'nodejs' };
export const COUNT_TIMEOUT_MS = 1500;

export async function countCheck(request) {
  try {
    if (!isAppCheck(request)) return;
    const sql = await getSql();
    if (sql) await addTotals(sql, [[utcDay(clock.now()), METRICS.updateChecks, '', 1]]);
  } catch { /* a missed count never breaks an update check */ }
}

export default async function middleware(request) {
  let timer;
  const cap = new Promise(resolve => { timer = setTimeout(resolve, COUNT_TIMEOUT_MS); });
  await Promise.race([countCheck(request), cap]);
  clearTimeout(timer);
  return new Response(null, { headers: { 'x-middleware-next': '1' } });
}
