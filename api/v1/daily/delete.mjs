// POST /api/v1/daily/delete {"id": "<usage UUID>"}: "Delete my usage data…" in a Harfio app. Deletes every day
// stored under that usage ID; 200 even when there were none (the app then makes a new usage ID). Nothing is logged;
// addresses are only hashed in memory, for the rate limit (as in api/report.mjs).
import { getSql } from '../../_db.mjs';
import { UUID, clock, limiter, readCapped, reply } from '../../_shared.mjs';

const MAX_BYTES = 256;

// rate limit, per instance: one "Delete my usage data" sends up to 11 requests (the current ID and up to 10 earlier
// ones), so 60 an hour per address, 2000 an hour in all
const limits = limiter({ windowMs: 3_600_000, perAddress: 60, perInstance: 2000 });

export async function POST(request) {
  const raw = await readCapped(request, MAX_BYTES);
  if (raw === null) return reply(413, { error: 'too big' });
  const id = parseId(raw);
  if (!id) return reply(400, { error: 'not a usage id' });
  if (!limits.allowed(request, clock.now())) return reply(429, { error: 'too many requests, try later' });

  try {
    const sql = await getSql();
    if (!sql) return reply(503, { error: 'usage counts are not set up' });
    await sql`delete from daily where usage_id = ${id}::uuid`;
    return reply(200, { ok: true });
  } catch {
    return reply(500, { error: 'could not delete the counts' });
  }
}

/** The usage ID in lower case, or null unless the body is exactly {"id": "<uuid>"}. */
export function parseId(raw) {
  let body;
  try { body = JSON.parse(raw); } catch { return null; }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return null;
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== 'id' || typeof body.id !== 'string' || !UUID.test(body.id)) return null;
  return body.id.toLowerCase();
}

/** For tests only: forget the rate-limit counts. */
export function resetLimits() { limits.reset(); }
