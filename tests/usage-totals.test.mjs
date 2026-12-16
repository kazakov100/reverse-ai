// node --test tests/*.test.mjs   (no dependencies; the database is a fake `sql` that records each query)
// The no-ID usage totals: the weekly report endpoint, the update-check count, the "<10" rule and the dashboard sums.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as weekly from '../api/v1/weekly.mjs';
import middleware, { countCheck } from '../middleware.js';
import { setSql } from '../api/_db.mjs';
import { clock } from '../api/_shared.mjs';
import { mask, maskGroup, parseWeekly, summarize } from '../api/_usage_totals.mjs';

const NOW = Date.parse('2026-12-17T21:43:10Z');    // UTC today is 2026-12-17; the time of day must never be stored
let queries, fail;

beforeEach(() => {
  weekly.resetLimits();
  clock.now = () => NOW;
  process.env.DATABASE_URL = 'postgres://fake';
  queries = []; fail = false;
  setSql(async (strings, ...values) => {
    if (fail) throw new Error('db down');
    queries.push({ text: strings.reduce((a, s, i) => `${a}$${i}${s}`).replace(/\s+/g, ' ').trim(), values });
    return [];
  });
});

const send = (body, ip = '1.2.3.4') => weekly.POST(new Request('https://typonik.io/api/v1/weekly', {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, 'user-agent': 'Typonik' },
  body: typeof body === 'string' ? body : JSON.stringify(body),
}));

// ---- the weekly report ----

test('a weekly report adds +1 to two separate one-field totals for today, in one statement, and keeps nothing else', async () => {
  const res = await send({ v: 1, days_used: 3, age: '1to4w' });
  assert.equal(res.status, 201);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(queries.length, 1);
  const [{ text, values }] = queries;
  assert.match(text, /^insert into usage_totals \(day, metric, value, n\) values/);
  assert.match(text, /on conflict \(day, metric, value\) do update set n = usage_totals\.n \+ excluded\.n$/);
  assert.deepEqual(values, ['2026-12-17', 'days_used', '3', 1, '2026-12-17', 'install_age', '1to4w', 1]);
  // no IP, user agent, time of day or the raw report anywhere in what is written
  const written = JSON.stringify(values);
  for (const leak of ['1.2.3.4', 'Typonik', '21:43', 'T21', '"v"']) assert.ok(!written.includes(leak), leak);
});

test('every days_used 0..7 and every age bucket is accepted', async () => {
  for (const d of [0, 7]) for (const age of ['lt1w', '1to4w', '1to3m', 'gt3m']) assert.ok(parseWeekly(JSON.stringify({ v: 1, days_used: d, age })));
});

test('anything else is refused with 400 and nothing is written', async () => {
  const bad = [
    'not json', '[]', 'null', '{}',
    { v: 2, days_used: 3, age: 'lt1w' }, { v: 1, days_used: 8, age: 'lt1w' }, { v: 1, days_used: -1, age: 'lt1w' },
    { v: 1, days_used: 2.5, age: 'lt1w' }, { v: 1, days_used: '3', age: 'lt1w' }, { v: 1, days_used: 3, age: '2w' },
    { v: 1, days_used: 3, age: 'lt1w', id: 'abc' },              // an ID, or any extra field, is never taken
    { v: 1, days_used: 3, age: 'lt1w', os: 'mac' },
    { v: 1, days_used: 3 },
  ];
  for (const b of bad) assert.equal((await send(b)).status, 400, JSON.stringify(b));
  assert.equal(queries.length, 0);
});

test('a body over 256 bytes is 413; a database error is 500; no database is 503', async () => {
  assert.equal((await send(`{"v":1,"days_used":3,"age":"lt1w"${' '.repeat(300)}}`)).status, 413);
  fail = true;
  assert.equal((await send({ v: 1, days_used: 3, age: 'lt1w' })).status, 500);
  fail = false; delete process.env.DATABASE_URL; setSql(null);
  assert.equal((await send({ v: 1, days_used: 3, age: 'lt1w' })).status, 503);
});

test('rate limit: the 31st report in an hour from one address is 429', async () => {
  for (let i = 0; i < 30; i++) assert.equal((await send({ v: 1, days_used: 1, age: 'gt3m' })).status, 201);
  assert.equal((await send({ v: 1, days_used: 1, age: 'gt3m' })).status, 429);
  assert.equal((await send({ v: 1, days_used: 1, age: 'gt3m' }, '5.6.7.8')).status, 201);
});

// ---- the update-check count (middleware.js) ----

const check = (ua, method = 'GET') => new Request('https://reverseai.vercel.app/update.json', { method, headers: ua ? { 'user-agent': ua } : {} });

test('an update check from the app adds +1 to today\'s update_checks total, date only', async () => {
  await countCheck(check('Typonik'));
  await countCheck(check(''));                  // the Windows app sends no user agent
  assert.equal(queries.length, 2);
  assert.deepEqual(queries[0].values, ['2026-12-17', 'update_checks', '', 1]);
});

test('browsers and non-GET requests are not counted', async () => {
  await countCheck(check('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15'));
  await countCheck(check('Typonik', 'HEAD'));
  assert.equal(queries.length, 0);
});

test('the middleware never answers or throws itself, even with the database down: update.json is served as before', async () => {
  fail = true;
  let waited = null;
  const out = middleware(check('Typonik'), { waitUntil: p => { waited = p; } });
  assert.equal(out, undefined);
  await waited;                                   // resolves, no rejection
  assert.equal(middleware(check('Typonik')), undefined);   // no context: still fine
});

// ---- the "<10" rule ----

test('mask: 10 and more are shown, 0 to 9 read "<10"', () => {
  assert.equal(mask(10), 10);
  assert.equal(mask(1234), 1234);
  for (const n of [0, 1, 9]) assert.equal(mask(n), '<10');
});

test('maskGroup hides small parts, and one more when a single hidden part could be worked out from the total', () => {
  assert.deepEqual(maskGroup({ a: 40, b: 25, c: 12 }), { total: 77, parts: { a: 40, b: 25, c: 12 } });
  // only c is small: total − a − b would give it back, so the next smallest (b) is hidden too
  assert.deepEqual(maskGroup({ a: 40, b: 25, c: 3 }), { total: 68, parts: { a: 40, b: '<10', c: '<10' } });
  // two small parts already hide each other
  assert.deepEqual(maskGroup({ a: 40, b: 4, c: 3 }), { total: 47, parts: { a: 40, b: '<10', c: '<10' } });
  // a small total hides everything
  assert.deepEqual(maskGroup({ a: 6, b: 2 }), { total: '<10', parts: { a: '<10', b: '<10' } });
  // a zero part counts as small too
  assert.deepEqual(maskGroup({ a: 30, b: 0, c: 20 }), { total: 50, parts: { a: 30, b: '<10', c: '<10' } });
});

// ---- the dashboard sums ----

const row = (day, metric, value, n) => ({ day, metric, value, n });

test('summarize: update checks per day over the window, masked per day, with the average a day', () => {
  const rows = [
    row('2026-12-17', 'update_checks', '', 40), row('2026-12-16', 'update_checks', '', 30),
    row('2026-12-15', 'update_checks', '', 4), row('2026-12-01', 'update_checks', '', 999),   // outside 7 days
  ];
  const s = summarize(rows, '2026-12-17', 7);
  assert.equal(s.from, '2026-12-11');
  assert.equal(s.updateChecks.series.length, 7);
  assert.deepEqual(s.updateChecks.series.slice(-3), [
    { day: '2026-12-15', n: '<10' }, { day: '2026-12-16', n: 30 }, { day: '2026-12-17', n: 40 }]);
  assert.equal(s.updateChecks.series[0].n, '<10');                 // a day with no checks at all
  assert.equal(s.updateChecks.dayAverage, 11);                     // (40 + 30 + 4) / 7 = 10.6
  assert.equal(summarize(rows.slice(2, 3), '2026-12-17', 7).updateChecks.dayAverage, '<10');
});

test('summarize: the weekly picture adds the last 7 days of reports, each field on its own, then masks', () => {
  const rows = [];
  // 30 reports over the week: days_used 0 ×4, 2 ×6, 5 ×8, 7 ×12; ages lt1w ×3, 1to4w ×12, 1to3m ×15
  const add = (metric, value, n, day = '2026-12-14') => rows.push(row(day, metric, value, n));
  add('days_used', '0', 4); add('days_used', '2', 6); add('days_used', '5', 8); add('days_used', '7', 10);
  add('days_used', '7', 2, '2026-12-17');
  add('install_age', 'lt1w', 3); add('install_age', '1to4w', 12); add('install_age', '1to3m', 15);
  add('days_used', '7', 50, '2026-12-10');                        // 8 days ago: not in this week
  const s = summarize(rows, '2026-12-17', 30);
  assert.equal(s.weekly.active, 26);                               // 6 + 8 + 12: days used 1..7
  assert.equal(s.weekly.daysUsed.total, 30);
  assert.deepEqual(s.weekly.daysUsed.parts, { 0: '<10', 1: '<10', 2: '<10', 3: '<10', 4: '<10', 5: '<10', 6: '<10', 7: 12 });
  assert.equal(s.weekly.ages.total, 30);
  // lt1w (3) and gt3m (0) are small; together they can't be worked out one by one, so 1to4w and 1to3m stay
  assert.deepEqual(s.weekly.ages.parts, { lt1w: '<10', '1to4w': 12, '1to3m': 15, gt3m: '<10' });
  // weeks, newest first: this week 26 active, the week before 50 (the 8-days-ago row)
  assert.deepEqual(s.weeks.slice(0, 2).map(w => [w.from, w.to, w.active]),
    [['2026-12-11', '2026-12-17', 26], ['2026-12-04', '2026-12-10', 50]]);
  assert.equal(s.weeks.at(-1).full, false);                        // 30 days = 4 full weeks and a 2-day part
});

test('summarize: no count under 10 ever leaves as a number', () => {
  const rows = [];
  for (let i = 0; i < 90; i++) {
    const day = new Date(Date.parse('2026-12-17T00:00:00Z') - i * 86_400_000).toISOString().slice(0, 10);
    rows.push(row(day, 'update_checks', '', i % 13), row(day, 'days_used', String(i % 8), i % 3), row(day, 'install_age', 'gt3m', i % 2));
  }
  for (const days of [7, 30, 90]) {
    const numbers = [];
    JSON.stringify(summarize(rows, '2026-12-17', days), (k, v) => { if (typeof v === 'number' && k !== 'days') numbers.push(v); return v; });
    assert.ok(numbers.every(n => n >= 10), `${days}: ${numbers.filter(n => n < 10)}`);
  }
});
