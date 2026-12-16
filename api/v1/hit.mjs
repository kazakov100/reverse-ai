// POST /api/v1/hit: one beacon from the website's own counter (/assets/typonik/count.js): a page view, a Download
// click or a download start. Added to that UTC day's one-field totals at once and never stored itself; no IP address,
// cookie, user agent, referrer or time of day is kept, and nothing is logged. Off until SITE_COUNTS=on (set it once
// the privacy page says so): until then every beacon is answered 204 and dropped.
import { getSql } from '../_db.mjs';
import { clock, limiter, readCapped, utcDay } from '../_shared.mjs';
import { addTotals } from '../_usage_totals.mjs';
import { siteRows } from '../_site_totals.mjs';

const MAX_BYTES = 256;
// per instance: a visitor makes a few page views a minute at most
const limits = limiter({ windowMs: 600_000, perAddress: 60, perInstance: 20_000 });
const done = status => new Response(null, { status, headers: { 'cache-control': 'no-store' } });

export async function POST(request) {
  if (process.env.SITE_COUNTS !== 'on') return done(204);
  // only from typonik.io's own pages: no Origin (older browsers on a same-origin beacon) or exactly ours
  const origin = request.headers.get('origin'), site = request.headers.get('sec-fetch-site');
  if ((origin !== null && origin !== 'https://typonik.io') || (site !== null && site !== 'same-origin')) return done(403);
  const raw = await readCapped(request, MAX_BYTES);
  if (raw === null) return done(413);
  const rows = siteRows(raw, utcDay(clock.now()), request.headers.get('x-vercel-ip-country'));
  if (!rows) return done(400);
  if (!limits.allowed(request, clock.now())) return done(429);
  try {
    const sql = await getSql();
    if (!sql) return done(503);
    await addTotals(sql, rows);
    return done(204);
  } catch {
    return done(500);
  }
}

/** For tests only: forget the rate-limit counts. */
export function resetLimits() { limits.reset(); }
