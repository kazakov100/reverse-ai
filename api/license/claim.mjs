// GET /api/license/claim?checkout_id=<uuid>: the thank-you page asks for the license key of a finished Polar
// checkout. Polar sends the buyer to /thanks?checkout_id=… after paying; this function looks the checkout up with
// the organization token, opens a customer session for its customer and reads that customer's license keys.
// The key goes to the browser and nowhere else: nothing is logged or stored here, and the customer session's token
// never leaves this function. IP addresses are only hashed in memory, for the rate limit (as in api/report.mjs).
import { createHash, randomBytes } from 'node:crypto';

const APIS = ['https://api.polar.sh', 'https://sandbox-api.polar.sh'];
const VERSION = '2026-10';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// all of Polar's calls for one claim share this much time (the function's own limit is longer)
const TIMEOUT_MS = 9_000;

// rate limit, per instance: the page asks every 2 s for 40 s, so 30 a minute per address, 300 a minute in all
const WINDOW_MS = 60_000, PER_ADDRESS = 30, PER_INSTANCE = 300;
const salt = randomBytes(16);
let hits = new Map(), all = [];

const reply = (status, body) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const pending = () => reply(202, { pending: true });

class PolarError extends Error {}

export async function GET(request) {
  const id = (new URL(request.url).searchParams.get('checkout_id') || '').toLowerCase();
  if (!UUID.test(id)) return reply(400, { error: 'not a checkout id' });
  if (!allowed(request, Date.now())) return reply(429, { error: 'too many requests, try again in a minute' });

  const token = process.env.POLAR_TOKEN, api = (process.env.POLAR_API || APIS[0]).replace(/\/+$/, '');
  if (!token || !APIS.includes(api)) return reply(503, { error: 'licenses are not set up' });

  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const checkout = await polar(`${api}/v1/checkouts/${id}`, token, signal, { notFound: true });
    if (checkout === null) return reply(404, { error: 'no such checkout' });
    if (checkout.status === 'open' || checkout.status === 'confirmed') return pending();
    if (checkout.status !== 'succeeded') return reply(404, { error: 'this checkout was not paid' });
    if (!checkout.customer_id) return pending();

    const session = await polar(`${api}/v1/customer-sessions/`, token, signal, {
      method: 'POST', body: JSON.stringify({ customer_id: checkout.customer_id }),
    });
    if (typeof session?.token !== 'string' || session.token === '') throw new PolarError();

    const keys = await polar(`${api}/v1/customer-portal/license-keys/?limit=20`, session.token, signal);
    if (!Array.isArray(keys?.items)) throw new PolarError();
    const key = newestGranted(keys.items, checkout.created_at);
    return key ? reply(200, { key }) : pending();   // benefits are granted a moment after the payment
  } catch {
    return reply(502, { error: 'could not reach the license server' });
  }
}

/** One call to Polar: its JSON, null for a 404 when `notFound` is set, or a PolarError for anything else. */
async function polar(url, bearer, signal, { method = 'GET', body, notFound = false } = {}) {
  const headers = { authorization: `Bearer ${bearer}`, 'polar-version': VERSION, accept: 'application/json' };
  if (body) headers['content-type'] = 'application/json';
  const res = await fetch(url, { method, headers, body, signal, redirect: 'error' });
  if (notFound && res.status === 404) return null;
  if (!res.ok) throw new PolarError();
  return res.json();
}

/**
 * The newest granted key made for this checkout or later. A key older than the checkout belongs to an earlier
 * purchase by the same customer, so the page keeps waiting for this one.
 */
export function newestGranted(items, since) {
  const floor = Date.parse(since ?? '');
  let best = null, bestAt = -Infinity;
  for (const item of items) {
    if (item?.status !== 'granted' || typeof item.key !== 'string' || item.key === '') continue;
    const at = Date.parse(item.created_at ?? '');
    if (Number.isNaN(at) || (!Number.isNaN(floor) && at < floor)) continue;
    if (at > bestAt) { best = item.key; bestAt = at; }
  }
  return best;
}

function allowed(request, now) {
  const address = (request.headers.get('x-forwarded-for') || '').split(',')[0].trim();
  const key = createHash('sha256').update(salt).update(address).digest('base64url');
  const recent = (hits.get(key) || []).filter(t => now - t < WINDOW_MS);
  all = all.filter(t => now - t < WINDOW_MS);
  if (recent.length >= PER_ADDRESS || all.length >= PER_INSTANCE) { hits.set(key, recent); return false; }
  recent.push(now); all.push(now); hits.set(key, recent);
  if (hits.size > 10_000) for (const [k, ts] of hits) if (!ts.some(t => now - t < WINDOW_MS)) hits.delete(k);
  return true;
}

/** For tests only: forget the rate-limit counts. */
export function resetLimits() { hits = new Map(); all = []; }
