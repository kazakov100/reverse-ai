// GET /api/v1/rephrase/cleanup: Vercel's daily cron (vercel.json "crons") applies Rephrase's retention (Legal,
// code/rephrase/docs/v1-server-conditions.md): day counts per license key or Rephrase ID go after 31 days, an ID's
// running total 6 months after its last request, and cards once 5 minutes old. The monthly spend totals hold no owner
// and stay. Vercel sends `Authorization: Bearer <CRON_SECRET>` itself when the CRON_SECRET environment variable is set.
import { getStore } from '../../_rephrase_store.mjs';
import { clock, hasBearer, reply } from '../../_shared.mjs';

export async function GET(request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return reply(503, { error: 'cleanup is not set up' });
  if (!hasBearer(request, secret)) return reply(401, { error: 'wrong or missing secret' });

  try {
    const store = await getStore();
    if (!store) return reply(503, { error: 'rephrase is not set up' });
    return reply(200, { ok: true, deleted: await store.cleanup({ now: clock.now() }) });
  } catch {
    return reply(500, { error: 'could not clean up' });
  }
}
