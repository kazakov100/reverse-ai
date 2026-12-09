// Helpers shared by the usage-count endpoints (api/v1/). Files starting with _ in api/ are not routes on Vercel.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// the day's counts, in the order they are stored and summed
export const COUNTS = ['lines', 'auto', 'bubble', 'shown', 'declined', 'undone', 'reports'];
export const STATES = ['trial', 'free', 'licensed'];

export const reply = (status, body) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

/** The time now; tests replace `clock.now`. */
export const clock = { now: () => Date.now() };

const DAY_MS = 86_400_000;
/** A UTC calendar day as YYYY-MM-DD. */
export const utcDay = ms => new Date(ms).toISOString().slice(0, 10);
/** The UTC day `n` days before today (0 is today). */
export const daysAgo = n => utcDay(clock.now() - n * DAY_MS);
/** Whether `s` is a real calendar day written YYYY-MM-DD. */
export function isDay(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(t) && utcDay(t) === s;
}

/** The body's text, or null when it is over `max` bytes (by its content-length or by what actually came). */
export async function readCapped(request, max) {
  if (Number(request.headers.get('content-length') || 0) > max) return null;
  const raw = await request.text();
  return Buffer.byteLength(raw) > max ? null : raw;
}

/** Whether the request carries `Authorization: Bearer <secret>`; compared in constant time over SHA-256 digests. */
export function hasBearer(request, secret) {
  const match = /^Bearer +(\S+)$/i.exec(request.headers.get('authorization') || '');
  const given = createHash('sha256').update(match ? match[1] : '').digest();
  const wanted = createHash('sha256').update(secret).digest();
  return timingSafeEqual(given, wanted) && match !== null;
}

/**
 * A per-instance rate limit like the one in api/report.mjs: at most `perAddress` requests per window from one
 * address and `perInstance` in all. Addresses are only kept as salted hashes, in memory.
 */
export function limiter({ windowMs, perAddress, perInstance }) {
  const salt = randomBytes(16);
  let hits = new Map(), all = [];
  return {
    allowed(request, now) {
      const address = (request.headers.get('x-forwarded-for') || '').split(',')[0].trim();
      const key = createHash('sha256').update(salt).update(address).digest('base64url');
      const recent = (hits.get(key) || []).filter(t => now - t < windowMs);
      all = all.filter(t => now - t < windowMs);
      if (recent.length >= perAddress || all.length >= perInstance) { hits.set(key, recent); return false; }
      recent.push(now); all.push(now); hits.set(key, recent);
      if (hits.size > 10_000) for (const [k, ts] of hits) if (!ts.some(t => now - t < windowMs)) hits.delete(k);
      return true;
    },
    reset() { hits = new Map(); all = []; },
  };
}
