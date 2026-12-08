// node --test tests/claim.test.mjs   (no dependencies; Polar is mocked)
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { GET, newestGranted, resetLimits } from '../api/license/claim.mjs';

const ID = '3f0c8a2e-7b1d-4c5e-9a6f-0123456789ab';
const PAID_AT = '2026-12-08T10:00:00Z';
let calls, polar;

// Polar's answers by step; a test replaces one to change what Polar says
const answers = () => ({
  checkout: () => Response.json({ id: ID, status: 'succeeded', customer_id: 'cus_1', created_at: PAID_AT }),
  session: () => Response.json({ token: 'polar_cst_secret', customer_portal_url: 'https://polar.sh/x/portal' }, { status: 201 }),
  keys: () => Response.json({
    items: [
      { key: 'OLD-REVOKED', status: 'revoked', created_at: '2026-12-08T10:00:05Z' },
      { key: 'RIGHT-KEY', status: 'granted', created_at: '2026-12-08T10:00:03Z' },
      { key: 'OLDER-PURCHASE', status: 'granted', created_at: '2026-11-01T09:00:00Z' },
      { key: 'DISABLED', status: 'disabled', created_at: '2026-12-08T10:00:09Z' },
    ],
    pagination: { total_count: 4, max_page: 1 },
  }),
});

beforeEach(() => {
  resetLimits();
  process.env.POLAR_TOKEN = 'polar_oat_org';
  delete process.env.POLAR_API;
  calls = []; polar = answers();
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const path = new URL(url).pathname;
    if (path.startsWith('/v1/checkouts/')) return polar.checkout();
    if (path === '/v1/customer-sessions/') return polar.session();
    if (path === '/v1/customer-portal/license-keys/') return polar.keys();
    throw new Error(`unexpected ${url}`);
  };
});

const claim = (id = ID, ip = '1.2.3.4') => {
  const q = id === null ? '' : `?checkout_id=${encodeURIComponent(id)}`;
  return GET(new Request(`https://reverseai.vercel.app/api/license/claim${q}`, { headers: { 'x-forwarded-for': ip } }));
};
const json = async res => JSON.parse(await res.text());

test('a paid checkout: the newest granted key, after three calls with the right tokens and headers', async () => {
  const res = await claim();
  assert.equal(res.status, 200);
  assert.deepEqual(await json(res), { key: 'RIGHT-KEY' });
  assert.equal(res.headers.get('cache-control'), 'no-store');

  assert.equal(calls.length, 3);
  const [checkout, session, keys] = calls;
  assert.equal(checkout.url, `https://api.polar.sh/v1/checkouts/${ID}`);
  assert.equal(checkout.init.method, 'GET');
  assert.equal(session.url, 'https://api.polar.sh/v1/customer-sessions/');
  assert.equal(session.init.method, 'POST');
  assert.deepEqual(JSON.parse(session.init.body), { customer_id: 'cus_1' });
  assert.equal(session.init.headers['content-type'], 'application/json');
  assert.equal(keys.url, 'https://api.polar.sh/v1/customer-portal/license-keys/?limit=20');
  for (const c of [checkout, session]) assert.equal(c.init.headers.authorization, 'Bearer polar_oat_org');
  assert.equal(keys.init.headers.authorization, 'Bearer polar_cst_secret');
  for (const c of calls) assert.equal(c.init.headers['polar-version'], '2026-10');
});

test('the answer never carries the customer token or the organization token', async () => {
  const text = await (await claim()).text();
  assert.ok(!text.includes('polar_cst_secret') && !text.includes('polar_oat_org') && !text.includes('portal'));
});

test('not a UUID: 400 and Polar is never called', async () => {
  for (const bad of [null, '', 'abc', `${ID}x`, `../${ID}`, `${ID}/../../v1/orders`, ID.replaceAll('-', ''), ' ' + ID]) {
    const res = await claim(bad);
    assert.equal(res.status, 400, String(bad));
    assert.equal(res.headers.get('cache-control'), 'no-store');
  }
  assert.equal(calls.length, 0);
});

test('an upper-case UUID is fine, and asked for in lower case', async () => {
  assert.equal((await claim(ID.toUpperCase())).status, 200);
  assert.equal(calls[0].url, `https://api.polar.sh/v1/checkouts/${ID}`);
});

test('open or confirmed checkouts: 202 pending, nothing more asked', async () => {
  for (const status of ['open', 'confirmed']) {
    calls = [];
    polar.checkout = () => Response.json({ id: ID, status, customer_id: null, created_at: PAID_AT });
    const res = await claim();
    assert.equal(res.status, 202, status);
    assert.deepEqual(await json(res), { pending: true });
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(calls.length, 1);
  }
});

test('succeeded without a customer yet: 202 pending', async () => {
  polar.checkout = () => Response.json({ id: ID, status: 'succeeded', customer_id: null, created_at: PAID_AT });
  assert.equal((await claim()).status, 202);
  assert.equal(calls.length, 1);
});

test('expired, failed or unknown statuses, and a checkout Polar does not know: 404', async () => {
  for (const status of ['expired', 'failed', 'weird', undefined]) {
    polar.checkout = () => Response.json({ id: ID, status, customer_id: 'cus_1' });
    const res = await claim();
    assert.equal(res.status, 404, String(status));
    assert.equal(res.headers.get('cache-control'), 'no-store');
  }
  polar.checkout = () => Response.json({ detail: 'Not found' }, { status: 404 });
  assert.equal((await claim()).status, 404);
});

test('no granted key yet (grants are asynchronous): 202 pending', async () => {
  polar.keys = () => Response.json({ items: [], pagination: { total_count: 0, max_page: 1 } });
  assert.equal((await claim()).status, 202);
  polar.keys = () => Response.json({ items: [{ key: 'GONE', status: 'revoked', created_at: '2026-12-08T10:00:05Z' }] });
  assert.equal((await claim()).status, 202);
});

test('a granted key from an earlier purchase is not this checkout\'s key: keep waiting', async () => {
  polar.keys = () => Response.json({ items: [{ key: 'OLDER-PURCHASE', status: 'granted', created_at: '2026-11-01T09:00:00Z' }] });
  assert.equal((await claim()).status, 202);
});

test('newestGranted: newest granted, created at or after the checkout; no floor when the checkout has no date', () => {
  const items = [
    { key: 'A', status: 'granted', created_at: '2026-12-08T10:00:00Z' },
    { key: 'B', status: 'granted', created_at: '2026-12-08T10:00:01Z' },
    { key: 'C', status: 'revoked', created_at: '2026-12-08T10:00:02Z' },
    { key: '', status: 'granted', created_at: '2026-12-08T10:00:03Z' },
    { key: 'D', status: 'granted' },
    null,
  ];
  assert.equal(newestGranted(items, PAID_AT), 'B');
  assert.equal(newestGranted(items, '2026-12-08T10:00:02Z'), null);
  assert.equal(newestGranted(items, undefined), 'B');
  assert.equal(newestGranted([], PAID_AT), null);
});

test('Polar errors at any step: 502, with no detail from Polar', async () => {
  const broken = [
    ['checkout', () => Response.json({ detail: 'Unauthorized' }, { status: 401 })],
    ['checkout', () => new Response('<html>oops', { status: 200 })],
    ['session', () => Response.json({ detail: 'Forbidden' }, { status: 403 })],
    ['session', () => Response.json({ no: 'token' }, { status: 201 })],
    ['keys', () => Response.json({ detail: 'Server error' }, { status: 500 })],
    ['keys', () => Response.json({ items: 'nope' })],
    ['keys', () => Response.json({ detail: 'Not found' }, { status: 404 })],
  ];
  for (const [step, answer] of broken) {
    polar = answers(); polar[step] = answer;
    const res = await claim();
    assert.equal(res.status, 502, step);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(Object.keys(await json(res)), ['error']);
  }
});

test('Polar unreachable: 502', async () => {
  globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
  assert.equal((await claim()).status, 502);
});

test('not set up: 503, and Polar is never called', async () => {
  delete process.env.POLAR_TOKEN;
  const res = await claim();
  assert.equal(res.status, 503);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(calls.length, 0);
});

test('POLAR_API: production by default, sandbox when set, anything else refused before any call', async () => {
  assert.equal((await claim()).status, 200);
  assert.ok(calls.every(c => c.url.startsWith('https://api.polar.sh/')));

  calls = []; process.env.POLAR_API = 'https://sandbox-api.polar.sh';
  assert.equal((await claim()).status, 200);
  assert.ok(calls.every(c => c.url.startsWith('https://sandbox-api.polar.sh/')));

  calls = []; process.env.POLAR_API = 'https://api.polar.sh/';   // a trailing slash is the same host
  assert.equal((await claim()).status, 200);
  assert.ok(calls.every(c => c.url.startsWith('https://api.polar.sh/v1/')));

  for (const other of ['https://evil.example', 'http://api.polar.sh', 'https://api.polar.sh.evil.example',
    'https://api.polar.sh@evil.example', 'https://api.polar.sh/v1', 'https://polar.sh']) {
    calls = []; process.env.POLAR_API = other;
    assert.equal((await claim()).status, 503, other);
    assert.equal(calls.length, 0, other);
  }
});

test('rate limit: the 31st request in a minute from one address gets 429', async () => {
  polar.checkout = () => Response.json({ id: ID, status: 'open', customer_id: null });
  for (let i = 0; i < 30; i++) assert.equal((await claim()).status, 202);
  const res = await claim();
  assert.equal(res.status, 429);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal((await claim(ID, '5.6.7.8')).status, 202);   // another address still gets through
});
