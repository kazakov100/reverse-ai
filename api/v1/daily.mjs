// POST /api/v1/daily: one finished day of usage counts from a Harfio app whose user chose "Share counts" (the
// contract is app/docs/plans/2026-12-08-phase3-experiments.md). The body is checked strictly and stored once per
// usage ID and day. No IP address, user agent or time of receipt is stored, and nothing is logged; addresses are only
// hashed in memory, for the rate limit (as in api/report.mjs).
// The app treats 2xx and 409 as done, another 4xx as "drop this day" and anything else as "try again next hour".
import { getSql } from '../_db.mjs';
import { COUNTS, STATES, UUID, clock, daysAgo, isDay, limiter, readCapped, reply } from '../_shared.mjs';

const MAX_BYTES = 4096;
const KEYS = ['v', 'id', 'day', 'platform', 'app', 'os', 'langs', 'settings', 'arms', 'counts', 'state'];
const PLATFORMS = ['mac', 'windows'];
const VERSION = /^\d{1,3}\.\d{1,3}\.\d{1,3}$/, OS = /^\d{1,3}$/, LANG = /^[a-z]{2}$/;
const ARM_KEY = /^[a-z0-9_-]{1,40}$/, ARM_VALUE = /^[a-z0-9_-]{1,32}$/;
const MAX_LANGS = 8, MAX_ARMS = 4, MAX_COUNT = 100_000;
// the app drops days older than 3 days unsent; one more day covers time zones
const OLDEST_DAY = 4;

// rate limit, per instance: an app sends at most a few days an hour, so 30 an hour per address, 3000 an hour in all
const limits = limiter({ windowMs: 3_600_000, perAddress: 30, perInstance: 3000 });

export async function POST(request) {
  const raw = await readCapped(request, MAX_BYTES);
  if (raw === null) return reply(413, { error: 'too big' });
  const row = parse(raw);
  if (!row) return reply(400, { error: 'malformed counts' });
  if (!limits.allowed(request, clock.now())) return reply(429, { error: 'too many requests, try later' });

  try {
    const sql = await getSql();
    if (!sql) return reply(503, { error: 'usage counts are not set up' });
    const langs = `{${row.langs.join(',')}}`;   // each is two letters a-z, so this is a safe array literal
    const inserted = await sql`
      insert into daily (usage_id, day, platform, app, os, langs, settings, arms, counts, state)
      values (${row.id}::uuid, ${row.day}::date, ${row.platform}, ${row.app}, ${row.os}, ${langs}::text[],
              ${JSON.stringify(row.settings)}::jsonb, ${JSON.stringify(row.arms)}::jsonb,
              ${JSON.stringify(row.counts)}::jsonb, ${row.state})
      on conflict (usage_id, day) do nothing
      returning usage_id`;
    return inserted.length > 0 ? reply(201, { ok: true }) : reply(409, { error: 'this day was already received' });
  } catch {
    return reply(500, { error: 'could not save the counts' });
  }
}

/** The day's row to store, or null if any key is missing, unknown, of the wrong type or out of range. */
export function parse(raw) {
  let b;
  try { b = JSON.parse(raw); } catch { return null; }
  if (!exactly(b, KEYS) || b.v !== 1) return null;
  if (!matches(UUID, b.id)) return null;
  if (!isDay(b.day) || b.day < daysAgo(OLDEST_DAY) || b.day > daysAgo(0)) return null;
  if (!PLATFORMS.includes(b.platform) || !STATES.includes(b.state)) return null;
  if (!matches(VERSION, b.app) || !matches(OS, b.os)) return null;
  const { langs, settings, arms, counts } = b;
  if (!Array.isArray(langs) || langs.length > MAX_LANGS || !langs.every(l => matches(LANG, l))) return null;
  if (new Set(langs).size !== langs.length) return null;
  if (!exactly(settings, ['auto', 'smart']) || typeof settings.auto !== 'boolean' || typeof settings.smart !== 'boolean') {
    return null;
  }
  if (!isObject(arms)) return null;
  const armList = Object.entries(arms);
  if (armList.length > MAX_ARMS || !armList.every(([k, v]) => ARM_KEY.test(k) && matches(ARM_VALUE, v))) return null;
  if (!exactly(counts, COUNTS) || !COUNTS.every(k => Number.isInteger(counts[k]) && counts[k] >= 0 && counts[k] <= MAX_COUNT)) {
    return null;
  }
  return {
    id: b.id.toLowerCase(), day: b.day, platform: b.platform, app: b.app, os: b.os, langs: [...langs],
    settings: { auto: settings.auto, smart: settings.smart },
    arms: Object.fromEntries(armList),
    counts: Object.fromEntries(COUNTS.map(k => [k, counts[k]])),
    state: b.state,
  };
}

const isObject = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const exactly = (x, keys) => isObject(x) && Object.keys(x).length === keys.length && keys.every(k => Object.hasOwn(x, k));
const matches = (re, s) => typeof s === 'string' && re.test(s);

/** For tests only: forget the rate-limit counts. */
export function resetLimits() { limits.reset(); }
