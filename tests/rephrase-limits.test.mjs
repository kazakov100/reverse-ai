// node --test tests/*.test.mjs   Rephrase's limits, budget slices and retention, on the store behind
// api/v1/rephrase.mjs. Each scenario runs on the in-memory stand-in the endpoint tests use and, when PGlite is
// installed (`npm i --no-save @electric-sql/pglite`), on real Postgres with db/rephrase.sql and the production store.
import { describe, test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { sqlStore } from '../api/_rephrase_store.mjs';
import { memoryStore } from './helpers/rephrase-memory-store.mjs';

const LIMITS = { start: 20, free: 2, cap: 20, budgetMicro: 10_000_000, sliceMicro: 2_000_000 };
const SCHEMA = readFileSync(new URL('../db/rephrase.sql', import.meta.url), 'utf8');
const at = iso => Date.parse(iso);

let PGlite = null;
try { ({ PGlite } = await import('@electric-sql/pglite')); } catch { /* not installed: the Postgres half is skipped */ }

const STORES = [
  { name: 'memory', make: async () => ({ store: memoryStore(), reset: async function () { this.store = memoryStore(); } }) },
  {
    name: 'Postgres (PGlite)',
    skip: PGlite ? false : 'PGlite is not installed (npm i --no-save @electric-sql/pglite)',
    make: async () => {
      const db = new PGlite();
      await db.exec(SCHEMA);
      const sql = async (strings, ...values) =>
        (await db.query(strings.reduce((a, s, i) => `${a}$${i}${s}`), values)).rows;
      return {
        store: sqlStore(sql),
        reset: async () => { await db.exec('truncate rephrase_days, rephrase_ids, rephrase_cards, rephrase_spend'); },
      };
    },
  },
];

for (const { name, make, skip } of STORES) {
  describe(`Rephrase limits (${name})`, { skip }, () => {
    let box;
    before(async () => { box = await make(); });
    beforeEach(async () => { await box.reset(); });

    const admit = (owner, now, { paid = false, card = randomUUID(), limits = LIMITS } = {}) =>
      box.store.admit({ owner, paid, card, now: typeof now === 'number' ? now : at(now), limits });
    /** `n` new cards for one owner at one time; returns the last answer. */
    async function cards(owner, n, now, opts) {
      let last;
      for (let i = 0; i < n; i++) last = await admit(owner, now, opts);
      return last;
    }

    test('a card counts once: its other styles and their retries do not count again', async () => {
      const card = randomUUID();
      const first = await admit('r:a', '2026-12-13T10:00:00Z', { card });
      assert.deepEqual(first, { requests: 1, verdict: 'ok', slice: 'start', remaining: 19, of: 20, resetsAt: null });
      for (let n = 2; n <= 6; n++) {
        assert.deepEqual(await admit('r:a', '2026-12-13T10:01:00Z', { card }),
          { requests: n, verdict: 'ok', slice: 'start', remaining: 19, of: 20, resetsAt: null });
      }
      assert.equal((await admit('r:a', '2026-12-13T10:02:00Z')).remaining, 18);
    });

    test('a card takes 6 requests in 5 minutes; a 7th is seen as such, and after 5 minutes it counts as new', async () => {
      const card = randomUUID();
      for (let n = 1; n <= 6; n++) await admit('r:a', '2026-12-13T10:00:00Z', { card });
      assert.equal((await admit('r:a', '2026-12-13T10:04:59Z', { card })).requests, 7);
      const again = await admit('r:a', '2026-12-13T10:05:00Z', { card });
      assert.equal(again.requests, 1);
      assert.equal(again.remaining, 18);
    });

    test('card 20 is counted to the start slice and card 21 to the daily slice', async () => {
      const twentieth = await cards('r:a', 20, '2026-12-13T10:00:00Z');
      assert.deepEqual(twentieth, { requests: 1, verdict: 'ok', slice: 'start', remaining: 0, of: 20, resetsAt: null });
      const twentyFirst = await admit('r:a', '2026-12-14T08:00:00Z');
      assert.deepEqual(twentyFirst, { requests: 1, verdict: 'ok', slice: 'daily', remaining: 1, of: 2, resetsAt: null });
    });

    test('the 21st card is refused on the day the starting allowance ran out, naming the start slice', async () => {
      await cards('r:a', 20, '2026-12-13T10:00:00Z');
      const card = randomUUID();
      const refused = await admit('r:a', '2026-12-13T23:59:59Z', { card });
      assert.deepEqual(refused,
        { requests: 1, verdict: 'limit', slice: 'start', remaining: null, of: null, resetsAt: '2026-12-14T00:00:00Z' });
      // the card's other styles get the same answer and count nothing
      assert.deepEqual(await admit('r:a', '2026-12-13T23:59:59Z', { card }), { ...refused, requests: 2 });
      assert.equal((await admit('r:a', '2026-12-14T00:00:00Z')).verdict, 'ok');
    });

    test('the 3rd daily card in a day is refused, and works again the next day', async () => {
      await cards('r:a', 20, '2026-12-13T10:00:00Z');
      assert.equal((await admit('r:a', '2026-12-14T09:00:00Z')).remaining, 1);
      assert.equal((await admit('r:a', '2026-12-14T09:01:00Z')).remaining, 0);
      assert.deepEqual(await admit('r:a', '2026-12-14T09:02:00Z'),
        { requests: 1, verdict: 'limit', slice: 'daily', remaining: null, of: null, resetsAt: '2026-12-15T00:00:00Z' });
      assert.deepEqual(await admit('r:a', '2026-12-15T00:00:00Z'),
        { requests: 1, verdict: 'ok', slice: 'daily', remaining: 1, of: 2, resetsAt: null });
    });

    test('a request at 23:59:59 UTC and one at 00:00:00 UTC fall on different days', async () => {
      await cards('k:a', 20, '2026-12-13T23:59:59Z', { paid: true });
      assert.equal((await admit('k:a', '2026-12-13T23:59:59Z', { paid: true })).verdict, 'limit');
      assert.deepEqual(await admit('k:a', '2026-12-14T00:00:00Z', { paid: true }),
        { requests: 1, verdict: 'ok', slice: 'paid', remaining: 19, of: 20, resetsAt: null });
    });

    test('a license key gets 20 cards a day; the 21st is refused, naming the paid slice', async () => {
      const twentieth = await cards('k:a', 20, '2026-12-13T10:00:00Z', { paid: true });
      assert.deepEqual(twentieth, { requests: 1, verdict: 'ok', slice: 'paid', remaining: 0, of: 20, resetsAt: null });
      assert.deepEqual(await admit('k:a', '2026-12-13T11:00:00Z', { paid: true }),
        { requests: 1, verdict: 'limit', slice: 'paid', remaining: null, of: null, resetsAt: '2026-12-14T00:00:00Z' });
      // another key and a Rephrase ID are counted on their own
      assert.equal((await admit('k:b', '2026-12-13T11:00:00Z', { paid: true })).remaining, 19);
      assert.equal((await admit('r:a', '2026-12-13T11:00:00Z')).remaining, 19);
    });

    test('a used-up slice refuses free and trial requests but not paid ones', async () => {
      await cards('r:daily', 20, '2026-12-01T10:00:00Z');
      await box.store.addSpend({ now: at('2026-12-02T10:00:00Z'), slice: 'start', micro: 2_000_000 });
      assert.deepEqual(await admit('r:new', '2026-12-13T10:00:00Z'),
        { requests: 1, verdict: 'budget', slice: 'start', remaining: null, of: null, resetsAt: '2027-01-01T00:00:00Z' });
      assert.equal((await admit('r:daily', '2026-12-13T10:00:00Z')).verdict, 'ok');
      assert.equal((await admit('k:a', '2026-12-13T10:00:00Z', { paid: true })).verdict, 'ok');

      await box.store.addSpend({ now: at('2026-12-13T10:00:00Z'), slice: 'daily', micro: 2_000_000 });
      assert.deepEqual(await admit('r:daily', '2026-12-13T11:00:00Z'),
        { requests: 1, verdict: 'budget', slice: 'daily', remaining: null, of: null, resetsAt: '2027-01-01T00:00:00Z' });
      assert.equal((await admit('k:a', '2026-12-13T11:00:00Z', { paid: true })).verdict, 'ok');
      // a new month starts with empty slices
      assert.equal((await admit('r:new', '2027-01-01T00:00:00Z')).verdict, 'ok');
    });

    test('the whole monthly budget used up refuses paid requests too, until the 1st of next month', async () => {
      await box.store.addSpend({ now: at('2026-12-05T10:00:00Z'), slice: 'paid', micro: 9_999_999 });
      assert.equal((await admit('k:a', '2026-12-13T10:00:00Z', { paid: true })).verdict, 'ok');
      await box.store.addSpend({ now: at('2026-12-13T10:00:00Z'), slice: 'paid', micro: 1 });
      assert.deepEqual(await admit('k:a', '2026-12-31T23:59:59Z', { paid: true }),
        { requests: 1, verdict: 'budget', slice: 'paid', remaining: null, of: null, resetsAt: '2027-01-01T00:00:00Z' });
      assert.equal((await admit('r:a', '2026-12-31T23:59:59Z')).verdict, 'budget');
      assert.equal((await admit('k:a', '2027-01-01T00:00:00Z', { paid: true })).verdict, 'ok');
    });

    test('each refusal names its slice', async () => {
      const refusals = [];
      await cards('r:s', 20, '2026-12-13T10:00:00Z');
      refusals.push(await admit('r:s', '2026-12-13T10:00:00Z'));                // start allowance used today
      await cards('r:d', 20, '2026-12-12T10:00:00Z');
      await cards('r:d', 2, '2026-12-13T10:00:00Z');
      refusals.push(await admit('r:d', '2026-12-13T10:00:00Z'));                // daily allowance used
      await cards('k:p', 20, '2026-12-13T10:00:00Z', { paid: true });
      refusals.push(await admit('k:p', '2026-12-13T10:00:00Z', { paid: true })); // paid daily cap
      await box.store.addSpend({ now: at('2026-12-13T10:00:00Z'), slice: 'start', micro: 2_000_000 });
      await box.store.addSpend({ now: at('2026-12-13T10:00:00Z'), slice: 'daily', micro: 2_000_000 });
      refusals.push(await admit('r:new', '2026-12-13T10:00:00Z'));              // start slice spent
      refusals.push(await admit('r:d', '2026-12-14T10:00:00Z'));                // daily slice spent
      await box.store.addSpend({ now: at('2026-12-13T10:00:00Z'), slice: 'paid', micro: 6_000_000 });
      refusals.push(await admit('k:p', '2026-12-14T10:00:00Z', { paid: true })); // whole budget spent
      assert.deepEqual(refusals.map(r => `${r.verdict}:${r.slice}`),
        ['limit:start', 'limit:daily', 'limit:paid', 'budget:start', 'budget:daily', 'budget:paid']);
      assert.ok(refusals.every(r => /^\d{4}-\d{2}-\d{2}T00:00:00Z$/.test(r.resetsAt)));
    });

    test('a lower start setting moves IDs past it straight to the daily slice', async () => {
      await cards('r:a', 30, '2026-12-10T10:00:00Z', { limits: { ...LIMITS, start: 300 } });
      assert.deepEqual(await admit('r:a', '2026-12-13T10:00:00Z'),
        { requests: 1, verdict: 'ok', slice: 'daily', remaining: 1, of: 2, resetsAt: null });
    });

    test('each request deletes cards 5 minutes old, of any owner; the daily cleanup takes what is left', async () => {
      const card = randomUUID();
      await admit('r:a', '2026-12-13T10:00:00Z', { card });
      await admit('k:b', '2026-12-13T10:04:59Z', { paid: true });
      assert.equal((await box.store.cleanup({ now: at('2026-12-13T10:04:59Z') })).cards, 0);   // not 5 minutes old yet
      await admit('k:b', '2026-12-13T10:05:00Z', { paid: true });                                // takes r:a's card
      assert.equal((await box.store.cleanup({ now: at('2026-12-13T10:20:00Z') })).cards, 2);     // k:b's two
      // the card r:a sends again counts as new, as a card first seen 5 minutes ago always does
      assert.deepEqual(await admit('r:a', '2026-12-13T10:21:00Z', { card }),
        { requests: 1, verdict: 'ok', slice: 'start', remaining: 18, of: 20, resetsAt: null });
    });

    test('cleanup: day counts go after 31 days, ID totals 6 months after the last request, cards after 5 minutes', async () => {
      const now = at('2026-12-13T03:30:00Z');
      await admit('k:old', '2026-11-11T10:00:00Z', { paid: true });   // day 2026-11-11: deleted
      await admit('k:kept', '2026-11-12T10:00:00Z', { paid: true });  // day 2026-11-12: kept
      await admit('r:old', '2026-06-12T10:00:00Z');                    // last request 2026-06-12: ID and day deleted
      await admit('r:kept', '2026-06-13T10:00:00Z');                   // last request 2026-06-13: ID kept, day deleted
      const card = randomUUID();
      await admit('r:card', '2026-12-13T03:26:00Z', { card });         // a card under 5 minutes old: kept
      const deleted = await box.store.cleanup({ now });
      assert.deepEqual(deleted, { days: 3, ids: 1, cards: 0 });   // each request already took the older cards
      // the deleted ID starts again from its starting allowance, the kept one goes on from its total
      assert.equal((await admit('r:old', now)).remaining, 19);
      assert.equal((await admit('r:kept', now)).remaining, 18);
      assert.equal((await admit('r:card', now, { card })).requests, 2);
    });
  });
}
