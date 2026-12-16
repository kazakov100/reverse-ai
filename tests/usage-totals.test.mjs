// node --test tests/*.test.mjs   (no dependencies; the database is a fake `sql` that records each query)
// The no-ID usage totals: the weekly report endpoint, the update-check count, the "<10" rule and the dashboard sums.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import * as weekly from '../api/v1/weekly.mjs';
import * as checks from '../api/v1/check.mjs';
import { setSql } from '../api/_db.mjs';
import { clock } from '../api/_shared.mjs';
import { AGES, addDays, addTotals, isoWeek, mask, maskGroup, oldestDay, parseWeekly, summarize } from '../api/_usage_totals.mjs';

const NOW = Date.parse('2026-12-17T21:43:10Z');    // UTC today is 2026-12-17; the time of day must never be stored
let queries, fail;

beforeEach(() => {
  weekly.resetLimits(); checks.resetLimits();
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

test('a weekly report adds +1 to two separate one-field totals for its ISO week, in one statement, and keeps nothing else', async () => {
  const res = await send({ v: 1, days_used: 3, age: '1to4w' });
  assert.equal(res.status, 201);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(queries.length, 1);
  const [{ text, values }] = queries;
  assert.match(text, /^insert into usage_totals \(day, metric, value, n\) select \* from unnest\(/);
  assert.match(text, /on conflict \(day, metric, value\) do update set n = usage_totals\.n \+ excluded\.n$/);
  // Thursday 2026-12-17 is filed under that week's Monday, 2026-12-14: not the day it was sent
  assert.deepEqual(values, ['{"2026-12-14","2026-12-14"}', '{"days_used","install_age"}', '{"3","1to4w"}', '{"1","1"}']);
  const written = JSON.stringify(values);
  for (const leak of ['1.2.3.4', 'Typonik', '21:43', 'T21', '"v"', '2026-12-17']) assert.ok(!written.includes(leak), leak);
});

test('addTotals: any number of rows in one statement, equal keys summed first, unknown text refused', async () => {
  const sql = (strings, ...values) => { queries.push({ text: strings.join('?'), values }); return []; };
  await addTotals(sql, [['2026-12-01', 'update_checks', '', 1], ['2026-12-01', 'update_checks', '', 2], ['2026-12-02', 'update_checks', '', 1],
    ['2026-12-01', 'days_used', '7', 4], ['2026-12-01', 'install_age', 'gt3m', 5]]);
  assert.equal(queries.length, 1);
  assert.deepEqual(queries[0].values, ['{"2026-12-01","2026-12-02","2026-12-01","2026-12-01"}',
    '{"update_checks","update_checks","days_used","install_age"}', '{"","","7","gt3m"}', '{"3","1","4","5"}']);
  await assert.rejects(addTotals(sql, [['2026-12-01', 'x", "y', '', 1]]));
  await assert.rejects(addTotals(sql, [['2026-12-01', 'days_used', '1}', 1]]));
  assert.deepEqual(await addTotals(sql, []), []);
  assert.equal(queries.length, 1);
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

// ---- the update-check ping (estimate A) ----

const ping = (body, ip = '1.2.3.4') => checks.POST(new Request('https://typonik.io/api/v1/check', {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, 'user-agent': 'Typonik' },
  body: typeof body === 'string' ? body : JSON.stringify(body),
}));

test('an update-check ping adds +1 to today\'s total for its OS, date only, and keeps nothing else', async () => {
  assert.equal((await ping({ v: 1, os: 'mac' })).status, 201);
  assert.equal((await ping({ v: 1, os: 'windows' })).status, 201);
  assert.equal(queries.length, 2);
  assert.deepEqual(queries[0].values, ['{"2026-12-17"}', '{"update_checks"}', '{"mac"}', '{"1"}']);
  assert.deepEqual(queries[1].values[2], '{"windows"}');
  const written = JSON.stringify(queries);
  for (const leak of ['1.2.3.4', 'Typonik', '21:43']) assert.ok(!written.includes(leak), leak);
});

test('a ping with anything else is 400 and writes nothing; over 128 bytes 413; database errors 500 / 503', async () => {
  for (const b of ['x', '[]', 'null', {}, { v: 1 }, { v: 2, os: 'mac' }, { v: 1, os: 'linux' }, { v: 1, os: 'mac', id: 'a' },
    { v: 1, os: 'mac', app: '0.1.15' }]) assert.equal((await ping(b)).status, 400, JSON.stringify(b));
  assert.equal(queries.length, 0);
  assert.equal((await ping(`{"v":1,"os":"mac"${' '.repeat(200)}}`)).status, 413);
  fail = true;
  assert.equal((await ping({ v: 1, os: 'mac' })).status, 500);
  fail = false; delete process.env.DATABASE_URL; setSql(null);
  assert.equal((await ping({ v: 1, os: 'mac' })).status, 503);
});

test('check and weekly refuse what a web page could send: no JSON content type, or an Origin header (415)', async () => {
  for (const [handler, url, body] of [[checks.POST, '/api/v1/check', '{"v":1,"os":"mac"}'], [weekly.POST, '/api/v1/weekly', '{"v":1,"days_used":3,"age":"lt1w"}']]) {
    const post = headers => handler(new Request(`https://typonik.io${url}`, { method: 'POST', headers: { 'x-forwarded-for': '1.2.3.4', ...headers }, body }));
    assert.equal((await post({ 'content-type': 'text/plain' })).status, 415);
    assert.equal((await post({})).status, 415);
    assert.equal((await post({ 'content-type': 'application/json', origin: 'https://evil.example' })).status, 415);
    assert.equal((await post({ 'content-type': 'application/json', origin: 'https://typonik.io' })).status, 415);
    assert.equal((await post({ 'content-type': 'application/json; charset=utf-8' })).status, 201);
  }
  assert.equal(queries.length, 2);
});

test('nothing sits in front of update.json any more: no middleware, no rewrite', () => {
  assert.ok(!existsSync(new URL('../middleware.js', import.meta.url)));
  const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.ok(!JSON.stringify(vercel.rewrites || []).includes('update'));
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
  // two small parts that add up to under 10 would be given back as a sum: hide more until the hidden sum is 10+
  assert.deepEqual(maskGroup({ a: 40, b: 4, c: 3 }), { total: 47, parts: { a: '<10', b: '<10', c: '<10' } });
  assert.deepEqual(maskGroup({ a: 40, b: 6, c: 7, d: 30 }), { total: 83, parts: { a: 40, b: '<10', c: '<10', d: 30 } });
  // a small total hides everything
  assert.deepEqual(maskGroup({ a: 6, b: 2 }), { total: '<10', parts: { a: '<10', b: '<10' } });
  // a zero part counts as small too
  assert.deepEqual(maskGroup({ a: 30, b: 0, c: 20 }), { total: 50, parts: { a: 30, b: '<10', c: '<10' } });
  // the review's example: 1 and 0 hidden would add up to 1
  assert.deepEqual(maskGroup({ a: 20, b: 1, c: 0, d: 30 }), { total: 51, parts: { a: '<10', b: '<10', c: '<10', d: 30 } });
  assert.deepEqual(maskGroup({ a: 20, b: 0, c: 0, d: 30 }), { total: 50, parts: { a: '<10', b: '<10', c: '<10', d: 30 } });
});

test('maskGroup, brute force: knowing the rule, no hidden part can be worked out to one exact value', () => {
  // every split of 2–4 parts with a total up to 36: group inputs by what the dashboard would show, then check that
  // each hidden part could still have at least two values (all inputs with the same total fit in 0..36, so none is missed)
  const R = 36;
  for (const n of [2, 3, 4]) {
    const seen = new Map();
    const parts = Array(n).fill(0);
    const walk = (i, left) => {
      if (i === n) {
        const g = maskGroup(Object.fromEntries(parts.map((v, k) => [`k${k}`, v])));
        if (g.total === '<10') return;
        const key = JSON.stringify(g);
        if (!seen.has(key)) seen.set(key, parts.map(() => new Set()));
        parts.forEach((v, k) => seen.get(key)[k].add(v));
        return;
      }
      for (let v = 0; v <= left; v++) { parts[i] = v; walk(i + 1, left - v); }
    };
    walk(0, R);
    for (const [key, sets] of seen) {
      const g = JSON.parse(key);
      Object.values(g.parts).forEach((v, k) => { if (v === '<10') assert.ok(sets[k].size > 1, `${key}: part ${k} is always ${[...sets[k]]}`); });
    }
  }
});

test('maskGroup, the review\'s interval example: 9 and 19 hidden next to a shown 19 would be pinned down', () => {
  const g = maskGroup({ 0: 50, 1: 9, 2: 19, 3: 19 });
  assert.deepEqual(g, { total: 97, parts: { 0: 50, 1: '<10', 2: '<10', 3: '<10' } });
});

test('maskGroup, any input: the hidden parts never add up to 1–9 or 0 next to a shown total', () => {
  let seed = 7;
  const rand = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let i = 0; i < 5000; i++) {
    const counts = Object.fromEntries(Array.from({ length: 1 + rand(8) }, (_, k) => [`k${k}`, rand(4) === 0 ? rand(60) : rand(12)]));
    const g = maskGroup(counts);
    const hiddenKeys = Object.keys(g.parts).filter(k => g.parts[k] === '<10');
    const hiddenSum = hiddenKeys.reduce((s, k) => s + counts[k], 0);
    for (const k of Object.keys(counts)) if (counts[k] < 10) assert.equal(g.parts[k], '<10');
    if (g.total !== '<10' && hiddenKeys.length) {
      assert.ok(hiddenSum >= 10, JSON.stringify(counts));
      const shown = Object.keys(counts).filter(k => g.parts[k] !== '<10').map(k => counts[k]);
      assert.ok(shown.every(v => v >= hiddenSum), JSON.stringify(counts));
    }
  }
});

// ---- the dashboard sums ----

const row = (day, metric, value, n) => ({ day, metric, value, n });

test('summarize: update checks per day, masked per day; the average only when no day is hidden', () => {
  const full = [];
  for (let i = 0; i < 7; i++) full.push(row(addDays('2026-12-17', -i), 'update_checks', 'mac', 12 + i), row(addDays('2026-12-17', -i), 'update_checks', 'windows', 8));
  full.push(row('2026-12-01', 'update_checks', 'mac', 999));                  // outside 7 days
  full.push(row('2026-12-16', 'update_checks', '', 3));                      // not Mac or Windows: never in a total
  full.push(row('2026-12-10', 'update_checks', 'mac', 0));
  const s = summarize(full, '2026-12-17', 7);
  // full days only: 10–16 Dec; today (17 Dec, still filling up) is left out
  assert.equal(s.from, '2026-12-10');
  assert.equal(s.to, '2026-12-16');
  assert.equal(s.updateChecks.series.length, 7);
  assert.ok(!s.updateChecks.series.some(p => p.day === '2026-12-17'));
  assert.deepEqual(s.updateChecks.series.slice(-2), [{ day: '2026-12-15', n: 22 }, { day: '2026-12-16', n: 21 }]);
  assert.equal(s.updateChecks.series[0].n, '<10');                         // 10 Dec: no checks
  assert.equal(s.updateChecks.dayAverage, null);
  // one day under 10: it is hidden, and so is the average (average × 7 − the shown days would give it back)
  // yesterday by OS: Windows 8 is hidden, and Mac 13 too, or 21 − 13 would give 8 back
  assert.deepEqual(s.updateChecks.yesterday, { day: '2026-12-16', total: 21, parts: { mac: '<10', windows: '<10' } });
  const days6 = summarize(full, '2026-12-17', 6);                         // 11–16 Dec: all shown
  assert.equal(days6.updateChecks.dayAverage, 24);                         // (21 + 22 + 23 + 24 + 25 + 26) / 6 = 23.5
  const one = full.map(r => (r.day === '2026-12-15' ? { ...r, n: 2 } : r));
  const t = summarize(one, '2026-12-17', 6);
  assert.equal(t.updateChecks.series.find(p => p.day === '2026-12-15').n, '<10');
  assert.equal(t.updateChecks.dayAverage, null);
});

// 2026-12-17 is a Thursday: the week running is 14–20 Dec, the last finished one 7–13 Dec (Monday 2026-12-07)
const weekRows = (monday, used, ages) => [
  ...Object.entries(used).map(([v, n]) => row(monday, 'days_used', v, n)),
  ...Object.entries(ages).map(([v, n]) => row(monday, 'install_age', v, n)),
];

test('summarize: the weekly picture is the last finished ISO week, each field on its own, masked', () => {
  const rows = [
    ...weekRows('2026-12-07', { 0: 30, 2: 6, 5: 8, 7: 40 }, { lt1w: 3, '1to4w': 30, '1to3m': 51 }),
    ...weekRows('2026-12-14', { 7: 500 }, { gt3m: 500 }),                  // the week still running: never shown
    ...weekRows('2026-11-30', { 0: 10, 1: 40 }, { gt3m: 50 }),
  ];
  const s = summarize(rows, '2026-12-17', 30);
  assert.equal(s.weekly.from, '2026-12-07');
  assert.equal(s.weekly.to, '2026-12-13');
  assert.equal(s.weekly.daysUsed.total, 84);
  assert.equal(s.weekly.active, 54);                                       // 6 + 8 + 40
  assert.deepEqual(s.weekly.daysUsed.parts, { 0: 30, 1: '<10', 2: '<10', 3: '<10', 4: '<10', 5: '<10', 6: '<10', 7: 40 });
  // lt1w 3 + gt3m 0 = 3 would be given back by 84 − 30 − 51, so 1to4w is hidden too
  assert.deepEqual(s.weekly.ages.parts, { lt1w: '<10', '1to4w': '<10', '1to3m': 51, gt3m: '<10' });
  assert.equal(s.weeks.length, 5);
  // week of 30 Nov: days 2–7 are all 0, which 50 − 10 − 40 would show, so "0 days" is hidden, and with it active
  assert.deepEqual(s.weeks.slice(0, 2).map(w => [w.from, w.reports, w.active]), [['2026-12-07', 84, 54], ['2026-11-30', 50, '<10']]);
  assert.ok(!JSON.stringify(s).includes('500'));
});

test('summarize: active installs are hidden when the "0 days" part is, so total − active can\'t give it back', () => {
  const rows = weekRows('2026-12-07', { 0: 3, 4: 20, 7: 30 }, { '1to4w': 25, '1to3m': 28 });
  const s = summarize(rows, '2026-12-17', 7);
  assert.equal(s.weekly.daysUsed.total, 53);
  assert.equal(s.weekly.daysUsed.parts['0'], '<10');
  assert.equal(s.weekly.active, '<10');
  assert.equal(s.weeks[0].active, '<10');
  // and when complementary hiding takes the "0 days" part as the next smallest, active goes too
  const t = summarize(weekRows('2026-12-07', { 0: 11, 1: 12, 2: 13, 3: 2, 4: 14, 5: 15, 6: 16, 7: 40 }, {}), '2026-12-17', 7);
  assert.deepEqual([t.weekly.daysUsed.parts['0'], t.weekly.daysUsed.parts['3'], t.weekly.active], ['<10', '<10', '<10']);
});

test('summarize: the review\'s example: "0 days" 45 and "3 days" 5 never give back active = 5; age 49 + 1 never gives 1', () => {
  const s = summarize(weekRows('2026-12-07', { 0: 45, 3: 5 }, { gt3m: 49, lt1w: 1 }), '2026-12-17', 7);
  assert.equal(s.weekly.daysUsed.total, 50);
  assert.equal(s.weekly.active, '<10');
  assert.ok(Object.values(s.weekly.daysUsed.parts).every(v => v === '<10'));
  assert.ok(Object.values(s.weekly.ages.parts).every(v => v === '<10'));
});

test('summarize: no count under 10 ever leaves as a number, and no hidden count can be worked out from the shown ones', () => {
  const rows = [];
  for (let i = 0; i < 120; i++) {
    const day = addDays('2026-12-17', -i);
    rows.push(row(day, 'update_checks', '', (i * 7) % 23));
    if (day === isoWeek(day)) for (let v = 0; v < 8; v++) rows.push(row(day, 'days_used', String(v), (i + v * 5) % 17), row(day, 'install_age', AGES[v % 4], (i + v) % 13));
  }
  for (const days of [7, 30, 90]) {
    const s = summarize(rows, '2026-12-17', days);
    const numbers = [];
    JSON.stringify(s, (k, v) => { if (typeof v === 'number' && k !== 'days') numbers.push(v); return v; });
    assert.ok(numbers.every(n => n >= 10), `${days}: ${numbers.filter(n => n < 10)}`);
    for (const w of [s.weekly, ...s.weeks]) {
      // a group never has exactly one hidden part next to a shown total
      for (const g of w.daysUsed ? [w.daysUsed, w.ages] : []) {
        const hidden = Object.values(g.parts).filter(x => x === '<10').length;
        assert.ok(g.total === '<10' || hidden !== 1);
      }
      if (typeof w.active === 'number' && w.daysUsed) assert.notEqual(w.daysUsed.parts['0'], '<10');
    }
    if (s.updateChecks.series.some(p => p.n === '<10')) assert.equal(s.updateChecks.dayAverage, null);
  }
});

test('isoWeek and oldestDay', () => {
  assert.equal(isoWeek('2026-12-17'), '2026-12-14');
  assert.equal(isoWeek('2026-12-14'), '2026-12-14');
  assert.equal(isoWeek('2026-12-20'), '2026-12-14');                       // Sunday
  assert.equal(isoWeek('2027-01-01'), '2026-12-28');
  assert.equal(oldestDay('2026-12-17', 7), '2026-12-07');                  // last finished week's Monday
  assert.equal(oldestDay('2026-12-17', 30), '2026-11-09');                 // 5 finished weeks back
});
