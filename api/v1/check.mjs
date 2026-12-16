// POST /api/v1/check: one automatic daily update check from the app (estimate A, product/prds/usage-dashboard-metrics.md),
// sent with the once-a-day check of update.json: {"v":1,"os":"mac"|"windows"}. No ID of any kind. It adds +1 to that
// UTC day's total for that OS and is never stored itself. No IP address, user agent or time of day is kept, and
// nothing is logged. update.json itself stays a static file with nothing in front of it, so update checks never
// depend on this endpoint. The contract: docs/usage-report-contract.md.
import { getSql } from '../_db.mjs';
import { clock, limiter, readCapped, reply, utcDay } from '../_shared.mjs';
import { METRICS, addTotals, parseCheck } from '../_usage_totals.mjs';

const MAX_BYTES = 128;
// per instance: one install sends one a day, so a few an hour per address is plenty (offices share one)
const limits = limiter({ windowMs: 3_600_000, perAddress: 30, perInstance: 5000 });

export async function POST(request) {
  // apps only: a web page in someone's browser can't send this without a CORS preflight (JSON content type), and
  // browsers always add Origin to a cross-site POST, so either is refused
  if (!/^application\/json\b/i.test(request.headers.get('content-type') || '') || request.headers.has('origin')) {
    return reply(415, { error: 'send JSON from the app' });
  }
  const raw = await readCapped(request, MAX_BYTES);
  if (raw === null) return reply(413, { error: 'too big' });
  const check = parseCheck(raw);
  if (!check) return reply(400, { error: 'malformed check' });
  if (!limits.allowed(request, clock.now())) return reply(429, { error: 'too many requests, try later' });
  try {
    const sql = await getSql();
    if (!sql) return reply(503, { error: 'usage counts are not set up' });
    await addTotals(sql, [[utcDay(clock.now()), METRICS.updateChecks, check.os, 1]]);
    return reply(201, { ok: true });
  } catch {
    return reply(500, { error: 'could not add the check' });
  }
}

/** For tests only: forget the rate-limit counts. */
export function resetLimits() { limits.reset(); }
