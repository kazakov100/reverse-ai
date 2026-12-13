// node --test tests/*.test.mjs   GET /api/v1/rephrase/cleanup: Vercel's daily cron for Rephrase's retention.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as cleanup from '../api/v1/rephrase/cleanup.mjs';
import { setStore } from '../api/_rephrase_store.mjs';
import { clock } from '../api/_shared.mjs';

const NOW = Date.parse('2026-12-13T03:40:00Z');
let asked;

beforeEach(() => {
  clock.now = () => NOW;
  process.env.CRON_SECRET = 'cron-secret-for-tests';
  asked = [];
  setStore({ cleanup: async ({ now }) => { asked.push(now); return { days: 3, ids: 1, cards: 4 }; } });
});
afterEach(() => { setStore(null); delete process.env.CRON_SECRET; });

const get = auth => cleanup.GET(new Request('https://reverseai.vercel.app/api/v1/rephrase/cleanup', {
  headers: auth ? { authorization: auth } : {},
}));

test('with the cron secret: deletes what is past its retention and says how many', async () => {
  const res = await get('Bearer cron-secret-for-tests');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, deleted: { days: 3, ids: 1, cards: 4 } });
  assert.deepEqual(asked, [NOW]);
});

test('without the secret, or with a wrong one: 401 and nothing deleted', async () => {
  assert.equal((await get()).status, 401);
  assert.equal((await get('Bearer wrong')).status, 401);
  assert.equal(asked.length, 0);
});

test('not set up: 503; the database failing: 500 without its error', async () => {
  delete process.env.CRON_SECRET;
  assert.equal((await get('Bearer cron-secret-for-tests')).status, 503);
  process.env.CRON_SECRET = 'cron-secret-for-tests';
  setStore(null);
  assert.equal((await get('Bearer cron-secret-for-tests')).status, 503);
  setStore({ cleanup: async () => { throw new Error('relation "rephrase_days" does not exist'); } });
  const res = await get('Bearer cron-secret-for-tests');
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: 'could not clean up' });
});
