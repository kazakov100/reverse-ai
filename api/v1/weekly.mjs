// POST /api/v1/weekly: the weekly usage report (estimate B in product/prds/usage-dashboard-metrics.md), sent by
// the app at most once every 7 days: {"v":1,"days_used":0-7,"age":"lt1w"|"1to4w"|"1to3m"|"gt3m"}. No ID of any kind.
// The two numbers are added at once to that ISO week's one-field totals (dated by its Monday, not the day it came)
// and the report itself is never stored (Legal's
// FINAL conditions, legal/sign-offs/2026-12-17-usage-counts-on-by-default.md). Only the week is kept: no IP
// address, user agent or time of day, and nothing is logged. The contract: docs/usage-report-contract.md.
import { getSql } from '../_db.mjs';
import { clock, limiter, readCapped, reply, utcDay } from '../_shared.mjs';
import { addTotals, parseWeekly, weeklyRows } from '../_usage_totals.mjs';

const MAX_BYTES = 256;
// per instance: one install sends one report a week, so a few an hour per address is plenty (offices share one)
const limits = limiter({ windowMs: 3_600_000, perAddress: 30, perInstance: 5000 });

export async function POST(request) {
  // apps only: a web page in someone's browser can't send this without a CORS preflight (JSON content type), and
  // browsers always add Origin to a cross-site POST, so either is refused
  if (!/^application\/json\b/i.test(request.headers.get('content-type') || '') || request.headers.has('origin')) {
    return reply(415, { error: 'send JSON from the app' });
  }
  const raw = await readCapped(request, MAX_BYTES);
  if (raw === null) return reply(413, { error: 'too big' });
  const report = parseWeekly(raw);
  if (!report) return reply(400, { error: 'malformed report' });
  if (!limits.allowed(request, clock.now())) return reply(429, { error: 'too many requests, try later' });
  try {
    const sql = await getSql();
    if (!sql) return reply(503, { error: 'usage counts are not set up' });
    await addTotals(sql, weeklyRows(utcDay(clock.now()), report));
    return reply(201, { ok: true });
  } catch {
    return reply(500, { error: 'could not add the report' });
  }
}

/** For tests only: forget the rate-limit counts. */
export function resetLimits() { limits.reset(); }
