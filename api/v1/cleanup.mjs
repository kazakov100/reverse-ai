// GET /api/v1/cleanup: Vercel's daily cron (vercel.json "crons") deletes the usage counts of days more than 6 months
// old. Vercel sends `Authorization: Bearer <CRON_SECRET>` itself when the CRON_SECRET environment variable is set.
import { getSql } from '../_db.mjs';
import { clock, hasBearer, reply, utcDay } from '../_shared.mjs';

const KEEP_MONTHS = 6;

export async function GET(request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return reply(503, { error: 'cleanup is not set up' });
  if (!hasBearer(request, secret)) return reply(401, { error: 'wrong or missing secret' });

  try {
    const sql = await getSql();
    if (!sql) return reply(503, { error: 'usage counts are not set up' });
    const rows = await sql`
      with gone as (delete from daily where day < ${cutoff(clock.now())}::date returning 1)
      select count(*)::int as deleted from gone`;
    return reply(200, { ok: true, deleted: Number(rows[0]?.deleted ?? 0) });
  } catch {
    return reply(500, { error: 'could not clean up' });
  }
}

/** The first day kept: today (UTC) 6 months back, on the month's last day when that month is shorter. */
export function cutoff(now) {
  const d = new Date(now);
  const year = d.getUTCFullYear(), month = d.getUTCMonth() - KEEP_MONTHS;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return utcDay(Date.UTC(year, month, Math.min(d.getUTCDate(), lastDay)));
}
