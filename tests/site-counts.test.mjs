import vm from 'node:vm';
// node --test tests/*.test.mjs   The website's own counts: POST /api/v1/hit, the off switch, and the dashboard sums.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as hit from '../api/v1/hit.mjs';
import { setSql } from '../api/_db.mjs';
import { clock } from '../api/_shared.mjs';
import { SITE_SINCE, countryTables, groupCountries, siteOldestDay, siteRows, summarizeSite } from '../api/_site_totals.mjs';

const NOW = Date.parse('2026-12-17T21:43:10Z');
let queries, fail;

beforeEach(() => {
  hit.resetLimits();
  clock.now = () => NOW;
  process.env.DATABASE_URL = 'postgres://fake';
  process.env.SITE_COUNTS = 'on';
  queries = []; fail = false;
  setSql(async (strings, ...values) => { if (fail) throw new Error('down'); queries.push({ text: strings.join('?'), values }); return []; });
});

const send = (body, { ip = '1.2.3.4', country = 'IL' } = {}) => hit.POST(new Request('https://typonik.io/api/v1/hit', {
  method: 'POST',
  headers: { 'content-type': 'text/plain', 'x-forwarded-for': ip, 'x-vercel-ip-country': country, 'user-agent': 'Mozilla/5.0', referer: 'https://typonik.io/' },
  body: typeof body === 'string' ? body : JSON.stringify(body),
}));

test('a first page view of a visit adds a view, a visit and the country, one field each; nothing about the visitor', async () => {
  assert.equal((await send({ v: 1, t: 'view', p: '/get/he', entry: true })).status, 204);
  assert.equal(queries.length, 1);
  assert.deepEqual(queries[0].values, ['{"2026-12-17","2026-12-17","2026-12-17"}', '{"site_views","site_visits","site_country"}',
    '{"get_he","","il"}', '{"1","1","1"}']);
  const written = JSON.stringify(queries);
  for (const leak of ['1.2.3.4', 'Mozilla', '21:43', 'typonik.io/']) assert.ok(!written.includes(leak), leak);
});

test('only typonik.io itself: another Origin, or Sec-Fetch-Site other than same-origin, is 403', async () => {
  const post = headers => hit.POST(new Request('https://typonik.io/api/v1/hit', {
    method: 'POST', headers: { 'content-type': 'text/plain', 'x-forwarded-for': '1.2.3.4', ...headers }, body: '{"v":1,"t":"view","p":"/","entry":false}',
  }));
  assert.equal((await post({ origin: 'https://evil.example' })).status, 403);
  assert.equal((await post({ origin: 'null' })).status, 403);
  assert.equal((await post({ 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await post({ 'sec-fetch-site': 'same-site' })).status, 403);
  assert.equal(queries.length, 0);
  assert.equal((await post({ origin: 'https://typonik.io', 'sec-fetch-site': 'same-origin' })).status, 204);
  assert.equal((await post({})).status, 204);
  assert.equal(queries.length, 2);
});

test('page names: own properties only (constructor, __proto__ are "other")', () => {
  for (const p of ['constructor', '__proto__', 'toString', 'hasOwnProperty', '/manage', '/thanks']) {
    assert.deepEqual(siteRows(JSON.stringify({ v: 1, t: 'view', p, entry: false }), 'D', 'IL'), [['D', 'site_views', 'other', 1]]);
  }
});

test('a later page view of the same visit adds only the view; unknown pages are "other", unknown countries "xx"', () => {
  assert.deepEqual(siteRows('{"v":1,"t":"view","p":"/privacy","entry":false}', 'D', 'IL'), [['D', 'site_views', 'privacy', 1]]);
  assert.deepEqual(siteRows('{"v":1,"t":"view","p":"/wp-admin","entry":false}', 'D', 'IL'), [['D', 'site_views', 'other', 1]]);
  assert.deepEqual(siteRows('{"v":1,"t":"view","p":"/","entry":true}', 'D', null)[2], ['D', 'site_country', 'xx', 1]);
  assert.deepEqual(siteRows('{"v":1,"t":"view","p":"/index.he.html","entry":false}', 'D', '')[0], ['D', 'site_views', 'home_he', 1]);
});

test('Download clicks, "again" links and download starts', () => {
  assert.deepEqual(siteRows('{"v":1,"t":"download","place":"hero-other","os":"win"}', 'D'),
    [['D', 'site_click_place', 'hero_other', 1], ['D', 'site_click_os', 'win', 1]]);
  assert.deepEqual(siteRows('{"v":1,"t":"download","place":"top"}', 'D'), [['D', 'site_click_place', 'top', 1]]);
  assert.deepEqual(siteRows('{"v":1,"t":"download-again","os":"mac"}', 'D'), [['D', 'site_again', 'mac', 1]]);
  assert.deepEqual(siteRows('{"v":1,"t":"start","os":"mac"}', 'D'), [['D', 'site_start', 'mac', 1]]);
});

test('anything else is 400 and writes nothing', async () => {
  for (const b of ['x', 'null', '[]', {}, { v: 2, t: 'view', p: '/', entry: true }, { v: 1, t: 'view', p: '/' },
    { v: 1, t: 'view', p: '/', entry: true, ref: 'google' }, { v: 1, t: 'view', p: 5, entry: true },
    { v: 1, t: 'download', place: 'side' }, { v: 1, t: 'download', place: 'top', os: 'linux' },
    { v: 1, t: 'download-again' }, { v: 1, t: 'start', os: 'phone' }, { v: 1, t: 'click', id: 'x' },
    { v: 1, t: 'download', place: ['hero'] }, { v: 1, t: 'download', place: 'top', os: ['mac'] }]) {
    assert.equal((await send(b)).status, 400, JSON.stringify(b));
  }
  assert.equal(queries.length, 0);
});

test('off until SITE_COUNTS=on: every beacon is 204 and dropped', async () => {
  delete process.env.SITE_COUNTS;
  assert.equal((await send({ v: 1, t: 'view', p: '/', entry: true })).status, 204);
  process.env.SITE_COUNTS = 'yes';
  assert.equal((await send({ v: 1, t: 'view', p: '/', entry: true })).status, 204);
  assert.equal(queries.length, 0);
});

test('over 256 bytes 413; database error 500; no database 503; rate limit 429 after 60 in 10 minutes', async () => {
  assert.equal((await send(`{"v":1,"t":"view","p":"/","entry":true}${' '.repeat(300)}`)).status, 413);
  fail = true;
  assert.equal((await send({ v: 1, t: 'view', p: '/', entry: false })).status, 500);
  fail = false;
  for (let i = 0; i < 59; i++) await send({ v: 1, t: 'view', p: '/', entry: false }, { ip: '9.9.9.9' });
  assert.equal((await send({ v: 1, t: 'view', p: '/', entry: false }, { ip: '9.9.9.9' })).status, 204);
  assert.equal((await send({ v: 1, t: 'view', p: '/', entry: false }, { ip: '9.9.9.9' })).status, 429);
  delete process.env.DATABASE_URL; setSql(null);
  assert.equal((await send({ v: 1, t: 'view', p: '/', entry: false })).status, 503);
});

const row = (day, metric, value, n) => ({ day, metric, value, n });

test('summarizeSite: full days up to yesterday; today is left out', () => {
  const rows = [
    row('2026-12-17', 'site_visits', '', 1), row('2026-12-17', 'site_views', 'home', 1), row('2026-12-17', 'site_country', 'il', 1),
    row('2026-12-16', 'site_visits', '', 12), row('2026-12-10', 'site_visits', '', 5), row('2026-12-09', 'site_visits', '', 500),
    row('2026-12-16', 'site_views', 'home', 30), row('2026-12-16', 'site_views', 'get', 9),
    row('2026-12-16', 'site_country', 'il', 12), row('2026-12-10', 'site_country', 'us', 5),
    row('2026-12-16', 'site_click_place', 'hero', 7), row('2026-12-16', 'site_click_os', 'mac', 5),
    row('2026-12-16', 'site_start', 'win', 3), row('2026-12-16', 'update_checks', 'mac', 99),
  ];
  const s = summarizeSite(rows, '2026-12-17', 7);
  assert.equal(s.visits, 17);                                              // 10–16 Dec
  assert.equal(s.views, 39);
  assert.equal(s.series.length, 7);
  assert.deepEqual([s.series[0].day, s.series.at(-1).day], ['2026-12-10', '2026-12-16']);
  assert.deepEqual(s.pages, { home: 30, get: 9 });
  // countries come per finished calendar month: on 17 Dec that is November, which has none here
  assert.deepEqual(s.countries, [{ from: '2026-11-01', to: '2026-11-30', total: 0, parts: {} }]);
  assert.deepEqual(s.clicks, { places: { hero: 7 }, os: { mac: 5 }, again: {}, started: { win: 3 } });
  assert.ok(!JSON.stringify(s).includes('99') && !JSON.stringify(s).includes('500'));
});

test('summarizeSite with the 17 Dec cutoff: earlier rows are left out of every number, the series starts on the cutoff', () => {
  assert.equal(SITE_SINCE, '2026-12-17');
  const rows = [
    row('2026-12-16', 'site_visits', '', 3), row('2026-12-16', 'site_click_place', 'hero', 1), row('2026-12-16', 'site_views', 'home', 4),
    row('2026-11-20', 'site_country', 'il', 30),
    row('2026-12-17', 'site_visits', '', 2), row('2026-12-17', 'site_views', 'get', 2), row('2026-12-17', 'site_click_place', 'top', 1),
    row('2026-12-18', 'site_visits', '', 5), row('2026-12-18', 'site_click_os', 'win', 1),
  ];
  // on the cutoff day itself nothing is shown yet (today is left out), and nothing from before it leaks in
  const now = summarizeSite(rows, '2026-12-17', 30, SITE_SINCE);
  assert.deepEqual([now.visits, now.views, now.series, now.clicks.places, now.since], [0, 0, [], {}, '2026-12-17']);
  // two days later: 17 and 18 Dec only
  const s = summarizeSite(rows, '2026-12-19', 30, SITE_SINCE);
  assert.equal(s.visits, 7);
  assert.equal(s.views, 2);
  assert.deepEqual(s.series, [{ day: '2026-12-17', n: 2 }, { day: '2026-12-18', n: 5 }]);
  assert.deepEqual(s.clicks, { places: { top: 1 }, os: { win: 1 }, again: {}, started: {} });
  // countries before the cutoff are hidden too (November's 30 from Israel)
  assert.deepEqual(summarizeSite(rows, '2027-01-05', 90, SITE_SINCE).countries.find(t => t.from === '2026-11-01'), { from: '2026-11-01', to: '2026-11-30', total: 0, parts: {} });
  // the rows themselves are untouched
  assert.equal(rows.length, 9);
  // without a cutoff (sample data) the 16 Dec rows still count
  assert.equal(summarizeSite(rows, '2026-12-19', 30).visits, 10);
});

test('groupCountries: the review\'s example and the rule: named countries 10+, Other 0, 10+ or the whole total under 10', () => {
  assert.deepEqual(groupCountries({ il: 50, us: 10, fr: 1 }), { total: 61, parts: { il: 50, other: 11 } });
  assert.deepEqual(groupCountries({ il: 50, us: 30 }), { total: 80, parts: { il: 50, us: 30 } });
  assert.deepEqual(groupCountries({ il: 50, de: 4, fr: 6 }), { total: 60, parts: { il: 50, other: 10 } });
  assert.deepEqual(groupCountries({ il: 3, fr: 2 }), { total: 5, parts: { other: 5 } });
  let seed = 3;
  const rand = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let i = 0; i < 3000; i++) {
    const input = Object.fromEntries(Array.from({ length: 1 + rand(6) }, (_, k) => [`c${k}`, rand(3) ? rand(12) : rand(80)]));
    const { total, parts } = groupCountries(input);
    const shownTotal = Object.values(parts).reduce((a, b) => a + b, 0);
    assert.equal(shownTotal, total);
    for (const [k, n] of Object.entries(parts)) {
      if (k === 'other') assert.ok(n >= 10 || shownTotal < 10, JSON.stringify(input));
      else { assert.ok(n >= 10, JSON.stringify(input)); assert.equal(n, input[k]); }
    }
  }
});

test('countryTables: one table per finished calendar month, each grouped on its own', () => {
  const rows = [
    row('2026-11-03', 'site_country', 'il', 30), row('2026-11-20', 'site_country', 'de', 11), row('2026-11-30', 'site_country', 'fr', 2),
    row('2026-10-31', 'site_country', 'de', 9), row('2026-10-01', 'site_country', 'il', 40),
    row('2026-09-15', 'site_country', 'us', 12), row('2026-12-01', 'site_country', 'de', 100),     // December: not finished
  ];
  // fr 2 → Other 2 → the smallest named (de 11) joins: Other 13
  assert.deepEqual(countryTables(rows, '2026-12-17', 30), [{ from: '2026-11-01', to: '2026-11-30', total: 43, parts: { il: 30, other: 13 } }]);
  assert.deepEqual(countryTables(rows, '2026-12-17', 90).map(t => [t.from, t.to, t.total]),
    [['2026-11-01', '2026-11-30', 43], ['2026-10-01', '2026-10-31', 49], ['2026-09-01', '2026-09-30', 12]]);
  assert.deepEqual(countryTables(rows, '2027-01-02', 7)[0].from, '2026-12-01');                // across a year
  assert.equal(siteOldestDay('2026-12-17', 90), '2026-09-01');
  assert.equal(siteOldestDay('2026-12-17', 7), '2026-11-01');
});

test('country tables never overlap and differ: over a year of days and every period, any two ranges are equal or disjoint', () => {
  const ranges = new Map();
  for (let i = 0; i < 400; i++) {
    const today = new Date(Date.parse('2026-06-01T00:00:00Z') + i * 86_400_000).toISOString().slice(0, 10);
    for (const days of [7, 30, 90]) for (const t of countryTables([], today, days)) ranges.set(`${t.from}|${t.to}`, [t.from, t.to]);
  }
  const list = [...ranges.values()];
  assert.ok(list.length > 10);
  for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) {
    const [f1, t1] = list[a], [f2, t2] = list[b];
    assert.ok(t1 < f2 || t2 < f1, `${f1}–${t1} overlaps ${f2}–${t2}`);
  }
  // and each is a whole calendar month
  for (const [f, t] of list) { assert.equal(f.slice(8), '01'); assert.equal(f.slice(0, 7), t.slice(0, 7)); assert.ok(t >= f); }
});

test('db/usage_totals.sql can be run again on an existing table: the metric list is dropped and added back', () => {
  const sql = readFileSync(new URL('../db/usage_totals.sql', import.meta.url), 'utf8');
  assert.match(sql, /create table if not exists usage_totals/);
  assert.match(sql, /alter table usage_totals drop constraint if exists usage_totals_metric_check;/);
  assert.match(sql, /alter table usage_totals add constraint usage_totals_metric_check check \(metric in \(/);
  for (const m of ['update_checks', 'days_used', 'install_age', 'site_visits', 'site_views', 'site_country', 'site_click_place', 'site_click_os', 'site_again', 'site_start']) {
    assert.ok(sql.includes(`'${m}'`), m);
  }
  assert.match(readFileSync(new URL('../.vercelignore', import.meta.url), 'utf8'), /^docs\/$/m);
});

// count.js in a pretend browser: what it sends and what it stores
function runCount({ flag, path = '/', hash = '', search = '', ua = 'Mozilla/5.0 (Macintosh)', stored = {} }) {
  const store = { ...stored }, sent = [], listeners = [];
  if (flag) store['umami.disabled'] = '1';
  const ctx = {
    localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
    navigator: { userAgent: ua, maxTouchPoints: 0, doNotTrack: null, webdriver: false, sendBeacon: (u, b) => { sent.push(u); return true; } },
    location: { pathname: path, hash, search, host: 'typonik.io' },
    document: { referrer: '', addEventListener: (t, f) => listeners.push(f) },
    Blob: class { constructor(parts) { this.parts = parts; } }, URL, URLSearchParams, JSON,
  };
  vm.runInNewContext(readFileSync(new URL('../assets/typonik/count.js', import.meta.url), 'utf8'), ctx);
  const click = attrs => listeners.forEach(f => f({ target: { closest: sel => {
    const m = sel.match(/^\[data-umami-event(?:="([^"]+)")?\]$/);
    if (sel === 'a[href*="/releases/"]') return attrs.href && attrs.href.includes('/releases/') ? { getAttribute: k => attrs[k] ?? null } : null;
    return m && attrs['data-umami-event'] && (!m[1] || m[1] === attrs['data-umami-event']) ? { getAttribute: k => attrs[k] ?? null } : null;
  } } }));
  return { store, sent, click };
}

test('count.js, owner browser: sends nothing, and tallies only the installers it starts, in its own storage', () => {
  let b = runCount({ flag: true, path: '/get', hash: '#win' });
  assert.deepEqual(b.sent, []);
  assert.deepEqual(JSON.parse(b.store['typonik.own_downloads']), { mac: 0, win: 1 });
  b = runCount({ flag: true, path: '/get/he', stored: { 'typonik.own_downloads': '{"mac":2,"win":1}' } });   // Mac browser, no hash
  assert.deepEqual(JSON.parse(b.store['typonik.own_downloads']), { mac: 3, win: 1 });
  b.click({ href: 'https://github.com/kazakov100/reverse-ai/releases/latest/download/Typonik-windows.zip' });   // "Download again"
  assert.deepEqual(JSON.parse(b.store['typonik.own_downloads']), { mac: 3, win: 2 });
  b.click({ href: 'https://github.com/kazakov100/reverse-ai/releases/latest/download/Typonik-mac.pkg' });       // the .pkg on /it
  assert.deepEqual(JSON.parse(b.store['typonik.own_downloads']), { mac: 4, win: 2 });
  for (const bad of ['[1,2]', '"x"', 'null', '{"mac":-5,"win":"zz"}']) {                                       // odd values start again
    assert.deepEqual(JSON.parse(runCount({ flag: true, path: '/get', hash: '#mac', stored: { 'typonik.own_downloads': bad } }).store['typonik.own_downloads']), { mac: 1, win: 0 }, bad);
  }
  for (const opts of [{ path: '/get', search: '?os=mac' }, { path: '/get', hash: '#phone' }, { path: '/' }, { path: '/get', ua: 'Mozilla/5.0 (iPhone)' }]) {
    assert.equal(runCount({ flag: true, ...opts }).store['typonik.own_downloads'], undefined, JSON.stringify(opts));
  }
  b = runCount({ flag: true, path: '/' });
  b.click({ 'data-umami-event': 'download', 'data-umami-event-place': 'hero', 'data-umami-event-os': 'mac' });   // only opens /get
  assert.equal(b.store['typonik.own_downloads'], undefined);
  assert.deepEqual(b.sent, []);
});

test('count.js, a visitor: sends to /api/v1/hit and stores nothing', () => {
  const b = runCount({ path: '/get', hash: '#mac' });
  b.click({ 'data-umami-event': 'download-again', 'data-umami-event-os': 'mac', href: 'https://github.com/kazakov100/reverse-ai/releases/latest/download/Typonik-mac.dmg' });
  assert.deepEqual(b.sent, ['/api/v1/hit', '/api/v1/hit', '/api/v1/hit']);
  assert.deepEqual(Object.keys(b.store), []);
});

test('the counter script: off with the owner flag, Do Not Track or automation; sends only to our own server', () => {
  const js = readFileSync(new URL('../assets/typonik/count.js', import.meta.url), 'utf8');
  assert.match(js, /localStorage\.getItem\('umami\.disabled'\) === '1'\) \{/);
  assert.match(js, /navigator\.doNotTrack === '1' \|\| navigator\.webdriver\) return/);
  assert.deepEqual([...new Set(js.match(/'\/api\/[^']+'|https?:\/\/[^'"\s)]+/g))], ["'/api/v1/hit'"]);
  assert.doesNotMatch(js, /document\.cookie|sessionStorage/);
  assert.deepEqual(js.match(/setItem\(\w+/g), ['setItem(OWN']);              // only the owner's own-download tally
  assert.match(js, /\.catch\(function \(\) \{\}\)/);
  for (const page of ['index.html', 'index.he.html', 'it.html', 'privacy.html', 'terms.html', 'get/index.html', 'get/he.html']) {
    assert.match(readFileSync(new URL(`../${page}`, import.meta.url), 'utf8'), /<script defer src="\/assets\/typonik\/count\.js"><\/script>/, page);
  }
});
