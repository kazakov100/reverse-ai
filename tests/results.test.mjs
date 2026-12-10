// node --test tests/*.test.mjs   (no dependencies; the database is a fake `sql` that records each query)
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { GET as results, aggregate, dayText } from '../api/v1/results.mjs';
import { GET as cleanup, cutoff } from '../api/v1/cleanup.mjs';
import { setSql } from '../api/_db.mjs';
import { clock } from '../api/_shared.mjs';

const NOW = Date.parse('2026-12-08T12:00:00Z');   // UTC today is 2026-12-08
const A = 'aaaaaaaa-0000-4000-8000-000000000001', B = 'bbbbbbbb-0000-4000-8000-000000000002';
const C = 'cccccccc-0000-4000-8000-000000000003';
const RESULTS = 'results-test-secret', CRON = 'cron-test-secret';
const counts = (lines, auto, bubble = 0, shown = 0, declined = 0, undone = 0, reports = 0) =>
  ({ lines, auto, bubble, shown, declined, undone, reports });
let queries, answer;

beforeEach(() => {
  clock.now = () => NOW;
  process.env.DATABASE_URL = 'postgres://fake';
  process.env.RESULTS_SECRET = RESULTS;
  process.env.CRON_SECRET = CRON;
  queries = []; answer = () => [];
  setSql(async (strings, ...values) => {
    const query = { text: strings.reduce((a, s, i) => `${a}$${i}${s}`).replace(/\s+/g, ' ').trim(), values };
    queries.push(query);
    return answer(query);
  });
});

const get = (handler, path) => (query = '', auth) => handler(new Request(`https://reverseai.vercel.app${path}${query}`, {
  headers: auth === undefined ? {} : { authorization: auth },
}));
const askResults = get(results, '/api/v1/results');
const askCleanup = get(cleanup, '/api/v1/cleanup');
const json = async res => JSON.parse(await res.text());

// GET /api/v1/results

test('results: no RESULTS_SECRET is 503; a missing or wrong secret is 401; the database is not asked', async () => {
  for (const auth of [undefined, '', 'Bearer', 'Bearer ', 'Bearer wrong', `Basic ${RESULTS}`, `Bearer ${RESULTS}x`,
    `Bearer ${RESULTS} extra`, RESULTS]) {
    const res = await askResults('', auth);
    assert.equal(res.status, 401, String(auth));
    assert.equal(res.headers.get('cache-control'), 'no-store');
  }
  delete process.env.RESULTS_SECRET;
  assert.equal((await askResults('', `Bearer ${RESULTS}`)).status, 503);
  assert.equal(queries.length, 0);
});

test('results: the right secret gets 200; since defaults to 90 days ago (UTC)', async () => {
  const res = await askResults('', `Bearer ${RESULTS}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const none = () => ({ ids: 0, active: 0, fixes: 0 });
  const empty = () => ({ ...none(), by_state: { trial: none(), free: none(), licensed: none() } });
  assert.deepEqual(await json(res), {
    since: '2026-09-09', totals: { ids: 0, rows: 0, first: null, last: null }, experiments: {}, funnel: {},
    cohort: { rule: 'lines > 0 on days 14-20 after the first sent day', from: '2026-09-09', to: '2026-11-17',
              mac: empty(), windows: empty() },
  });
  assert.deepEqual(queries, [{
    text: "select usage_id, to_char(day, 'YYYY-MM-DD') as day, platform, arms, counts, state from daily where day >= $1::date",
    values: ['2026-09-09'],
  }, {
    text: "select d.usage_id, to_char(d.day, 'YYYY-MM-DD') as day, to_char(f.first, 'YYYY-MM-DD') as first, d.platform, " +
          'd.counts, d.state from daily d join (select usage_id, min(day) as first from daily group by usage_id) f using ' +
          '(usage_id) where f.first between $1::date and $2::date and d.day <= f.first + 20',
    values: ['2026-09-09', '2026-11-17'],
  }]);
  assert.equal((await askResults('', `bearer ${RESULTS}`)).status, 200);   // the scheme is case-insensitive
});

test('results: ?since= a real day is used; anything else is 400', async () => {
  assert.equal((await askResults('?since=2026-11-01', `Bearer ${RESULTS}`)).status, 200);
  assert.deepEqual(queries[0].values, ['2026-11-01']);
  assert.deepEqual(queries[1].values, ['2026-11-01', '2026-11-17']);   // the cohort's first days start at since too
  for (const since of ['', '2026-9-1', '2026-02-30', '2026-13-01', 'yesterday', '2026-11-01T00:00:00Z', "2026-11-01'"]) {
    assert.equal((await askResults(`?since=${encodeURIComponent(since)}`, `Bearer ${RESULTS}`)).status, 400, since);
  }
  assert.equal(queries.length, 2);
});

test('results: aggregates only, never a usage ID', async () => {
  answer = () => [
    { usage_id: A, day: '2026-12-01', arms: { 'price-1': 'm2' }, counts: counts(10, 2), state: 'trial' },
    { usage_id: B, day: '2026-12-02', arms: { 'price-1': 'y1' }, counts: counts(5, 1), state: 'free' },
  ];
  const text = await (await askResults('', `Bearer ${RESULTS}`)).text();
  assert.ok(!text.includes(A) && !text.includes(B) && !text.includes('aaaaaaaa'));
  assert.equal(JSON.parse(text).totals.ids, 2);
});

test('results: no database is 503, a database error is 500', async () => {
  answer = () => { throw new Error('down'); };
  assert.equal((await askResults('', `Bearer ${RESULTS}`)).status, 500);
  delete process.env.DATABASE_URL;
  assert.equal((await askResults('', `Bearer ${RESULTS}`)).status, 503);
});

// aggregate()

test('aggregate: totals, summed counts per arm and the funnel by each ID\'s latest row', () => {
  const rows = [
    // A: two days in price-1/m2 and pause-1/a; trial on the earlier day, licensed on the latest (given first)
    { usage_id: A, day: '2026-12-03', platform: 'mac', arms: { 'price-1': 'm2', 'pause-1': 'a' }, counts: counts(30, 6, 1, 4, 1, 1, 1), state: 'licensed' },
    { usage_id: A, day: '2026-12-01', platform: 'mac', arms: { 'price-1': 'm2', 'pause-1': 'a' }, counts: counts(10, 2, 0, 3, 2, 0, 0), state: 'trial' },
    // B: one day in price-1/y1 and pause-1/b, on Windows (no undo there: its auto fixes aren't in undo_base)
    { usage_id: B, day: '2026-12-02', platform: 'windows', arms: { 'price-1': 'y1', 'pause-1': 'b' }, counts: counts(7, 1, 2, 2, 0, 0, 0), state: 'trial' },
    // C: two days, its arm in pause-1 changed; the latest row (pause-1/b, free) counts in the funnel
    { usage_id: C, day: new Date(Date.UTC(2026, 11, 4)), platform: 'mac', arms: { 'price-1': 'm2', 'pause-1': 'b' }, counts: counts(1, 0), state: 'free' },
    { usage_id: C, day: '2026-11-20', platform: 'mac', arms: JSON.stringify({ 'price-1': 'm2', 'pause-1': 'a' }), counts: JSON.stringify(counts(2, 1)), state: 'trial' },
  ];
  const cell = (ids, days, lines, auto, bubble, shown, declined, undone, reports, undo_base) =>
    ({ ids, days, lines, auto, bubble, shown, declined, undone, reports, undo_base });
  const result = aggregate(rows, '2026-09-09');
  assert.deepEqual(result, {
    since: '2026-09-09',
    totals: { ids: 3, rows: 5, first: '2026-11-20', last: '2026-12-04' },
    experiments: {
      'pause-1': { a: cell(2, 3, 42, 9, 1, 7, 3, 1, 1, 9), b: cell(2, 2, 8, 1, 2, 2, 0, 0, 0, 0) },
      'price-1': { m2: cell(2, 4, 43, 9, 1, 7, 3, 1, 1, 9), y1: cell(1, 1, 7, 1, 2, 2, 0, 0, 0, 0) },
    },
    funnel: {
      'pause-1': { a: { trial: 0, free: 0, licensed: 1 }, b: { trial: 1, free: 1, licensed: 0 } },
      'price-1': { m2: { trial: 0, free: 1, licensed: 1 }, y1: { trial: 1, free: 0, licensed: 0 } },
    },
  });
  assert.deepEqual(Object.keys(result), ['since', 'totals', 'experiments', 'funnel']);
  assert.deepEqual(aggregate([...rows].reverse(), '2026-09-09'), result);   // the order of rows does not matter
});

test('aggregate: nothing stored', () => {
  assert.deepEqual(aggregate([], '2026-12-01'), {
    since: '2026-12-01', totals: { ids: 0, rows: 0, first: null, last: null }, experiments: {}, funnel: {},
  });
});

test('aggregate: a row with no arms counts in the totals only', () => {
  const result = aggregate([{ usage_id: A, day: '2026-12-01', arms: {}, counts: counts(1, 1), state: 'trial' }], '2026-12-01');
  assert.deepEqual(result.totals, { ids: 1, rows: 1, first: '2026-12-01', last: '2026-12-01' });
  assert.deepEqual(result.experiments, {});
  assert.deepEqual(result.funnel, {});
});

test('aggregate: an experiment called __proto__ is an ordinary key', () => {
  const arms = JSON.parse('{"__proto__": "x"}');
  const result = aggregate([{ usage_id: A, day: '2026-12-01', arms, counts: counts(1, 1), state: 'trial' }], '2026-12-01');
  assert.equal(({}).x, undefined);
  assert.equal(JSON.parse(JSON.stringify(result)).experiments.__proto__.x.ids, 1);
});

test('dayText: a string, or a Date at midnight in UTC or in local time', () => {
  assert.equal(dayText('2026-12-08'), '2026-12-08');
  assert.equal(dayText(new Date(Date.UTC(2026, 11, 8))), '2026-12-08');
  assert.equal(dayText(new Date(2026, 11, 8)), '2026-12-08');
  assert.equal(dayText(new Date(Date.UTC(2026, 0, 1))), '2026-01-01');
});

// GET /api/v1/cleanup

test('cleanup: no CRON_SECRET is 503, a wrong one 401, the database is not asked', async () => {
  for (const auth of [undefined, 'Bearer wrong', `Bearer ${RESULTS}`, CRON]) {
    assert.equal((await askCleanup('', auth)).status, 401, String(auth));
  }
  delete process.env.CRON_SECRET;
  assert.equal((await askCleanup('', `Bearer ${CRON}`)).status, 503);
  assert.equal(queries.length, 0);
});

test('cleanup: deletes the days more than 6 months old and says how many', async () => {
  answer = () => [{ deleted: 7 }];
  const res = await askCleanup('', `Bearer ${CRON}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await json(res), { ok: true, deleted: 7 });
  assert.deepEqual(queries, [{
    text: 'with gone as (delete from daily where day < $1::date returning 1) select count(*)::int as deleted from gone',
    values: ['2026-06-08'],
  }]);
});

test('cleanup: the cutoff is 6 months back, on the month\'s last day when it is shorter', () => {
  assert.equal(cutoff(NOW), '2026-06-08');
  assert.equal(cutoff(Date.parse('2027-03-31T05:00:00Z')), '2026-09-30');
  assert.equal(cutoff(Date.parse('2028-02-29T23:59:59Z')), '2027-08-29');
  assert.equal(cutoff(Date.parse('2026-01-15T00:00:00Z')), '2025-07-15');
});

test('cleanup: no database is 503, a database error is 500', async () => {
  answer = () => { throw new Error('down'); };
  assert.equal((await askCleanup('', `Bearer ${CRON}`)).status, 500);
  delete process.env.DATABASE_URL;
  assert.equal((await askCleanup('', `Bearer ${CRON}`)).status, 503);
});
