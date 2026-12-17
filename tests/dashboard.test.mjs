// node --test tests/*.test.mjs   The owner's dashboard: sign-in, the cookie, privacy headers and the data endpoint.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as page from '../api/dashboard.mjs';
import * as data from '../api/dashboard/data.mjs';
import { setSql } from '../api/_db.mjs';
import { clock } from '../api/_shared.mjs';
import { COOKIE, MAX_AGE_S } from '../api/_dash_auth.mjs';

const TOKEN = 'k'.repeat(40);
const NOW = Date.parse('2026-12-17T09:00:00Z');
let queries, rows;

beforeEach(() => {
  page.resetLimits();
  clock.now = () => NOW;
  process.env.DASHBOARD_TOKEN = TOKEN;
  delete process.env.DASHBOARD_SAMPLE; delete process.env.VERCEL;
  process.env.DATABASE_URL = 'postgres://fake';
  queries = []; rows = [];
  setSql(async (strings, ...values) => { queries.push({ text: strings.join('?'), values }); return rows; });
});

const req = (path, { method = 'GET', cookie, body, ip = '1.2.3.4' } = {}) => new Request(`https://typonik.io${path}`, {
  method, body,
  headers: { 'x-forwarded-for': ip, ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) },
});
const login = (token = TOKEN, ip) => page.POST(req('/dashboard', { method: 'POST', body: `action=login&token=${encodeURIComponent(token)}`, ip }));
const cookieOf = res => res.headers.get('set-cookie').split(';')[0];

test('signed out: GET /dashboard is the sign-in form, with no numbers, never indexed or cached', async () => {
  const res = await page.GET(req('/dashboard'));
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /name="token"/);
  assert.doesNotMatch(html, /dashboard\.js/);
  assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
  assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/);
});

test('the data endpoint is 401 without the cookie, and reads nothing', async () => {
  const res = await data.GET(req('/api/dashboard/data'));
  assert.equal(res.status, 401);
  assert.equal(queries.length, 0);
});

test('the right token signs in: 303 to /dashboard with an httpOnly, Secure, SameSite=Strict cookie that opens the page', async () => {
  const res = await login();
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/dashboard');
  const set = res.headers.get('set-cookie');
  for (const part of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/', `Max-Age=${MAX_AGE_S}`]) assert.ok(set.includes(part), part);
  assert.ok(!set.includes(TOKEN), 'the token itself is never in the cookie');
  const html = await (await page.GET(req('/dashboard', { cookie: cookieOf(res) }))).text();
  assert.match(html, /dashboard\.js/);
  assert.doesNotMatch(html, /Sample data/);
});

test('a wrong token is 401; the 11th try in an hour from one address is 429', async () => {
  assert.equal((await login('x'.repeat(40))).status, 401);
  for (let i = 0; i < 9; i++) await login('x'.repeat(40));
  assert.equal((await login()).status, 429);
  assert.equal((await login(TOKEN, '9.9.9.9')).status, 303);
});

test('a forged, tampered or expired cookie is refused; changing DASHBOARD_TOKEN signs everyone out', async () => {
  const good = cookieOf(await login());
  const [name, value] = good.split('=');
  const [exp, mac] = value.split('.');
  const bad = [
    `${name}=${Number(exp) + 999}.${mac}`, `${name}=${exp}.${mac.slice(0, -1)}A`, `${name}=${exp}`, `${name}=`, `other=${value}`,
  ];
  for (const cookie of bad) assert.equal((await data.GET(req('/api/dashboard/data', { cookie }))).status, 401, cookie);
  assert.equal((await data.GET(req('/api/dashboard/data', { cookie: good }))).status, 200);
  clock.now = () => NOW + (MAX_AGE_S + 1) * 1000;
  assert.equal((await data.GET(req('/api/dashboard/data', { cookie: good }))).status, 401);
  clock.now = () => NOW;
  process.env.DASHBOARD_TOKEN = 'z'.repeat(40);
  assert.equal((await data.GET(req('/api/dashboard/data', { cookie: good }))).status, 401);
});

test('no DASHBOARD_TOKEN, or one under 32 characters: 503 and no way in', async () => {
  delete process.env.DASHBOARD_TOKEN;
  assert.equal((await page.GET(req('/dashboard'))).status, 503);
  process.env.DASHBOARD_TOKEN = 'short';
  assert.equal((await login('short')).status, 503);
});

test('sign out clears the cookie', async () => {
  const res = await page.POST(req('/dashboard', { method: 'POST', body: 'action=logout' }));
  assert.equal(res.status, 303);
  assert.match(res.headers.get('set-cookie'), new RegExp(`^${COOKIE}=; Path=/; Max-Age=0`));
});

test('signed in: the data endpoint reads the window\'s totals and sends them masked', async () => {
  const cookie = cookieOf(await login());
  rows = [{ day: '2026-12-15', metric: 'update_checks', value: 'mac', n: 7 }, { day: '2026-12-16', metric: 'update_checks', value: 'windows', n: 25 },
    { day: '2026-12-17', metric: 'update_checks', value: 'mac', n: 40 }];
  const res = await data.GET(req('/api/dashboard/data?days=7', { cookie }));
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const body = await res.json();
  assert.equal(body.sample, false);
  assert.deepEqual(queries[0].values, ['2026-11-01', '2026-12-17']);    // from the last finished month (countries)
  assert.deepEqual(body.usage.updateChecks.series.slice(-2), [{ day: '2026-12-15', n: '<10' }, { day: '2026-12-16', n: 25 }]);
  // the website numbers start on 17 Dec in the live view (older rows stay in the table, just not shown)
  assert.equal(body.site.since, '2026-12-17');
  assert.deepEqual(body.site.series, []);
  // an unknown period falls back to 30 days
  await data.GET(req('/api/dashboard/data?days=5', { cookie }));
  assert.equal(queries[1].values[0], '2026-11-01');
});

test('sample data only on this Mac: DASHBOARD_SAMPLE=1 is ignored on Vercel', async () => {
  const cookie = cookieOf(await login());
  process.env.DASHBOARD_SAMPLE = '1';
  const local = await (await data.GET(req('/api/dashboard/data', { cookie }))).json();
  assert.equal(local.sample, true);
  assert.equal(queries.length, 0);
  assert.ok(local.releases.length > 0);
  process.env.VERCEL = '1';
  const live = await (await data.GET(req('/api/dashboard/data', { cookie }))).json();
  assert.equal(live.sample, false);
});

test('the dashboard page: KPI row, one footnote, owner toggle in the footer, and a friendly empty state', () => {
  const html = page.dashboardPage(false);
  for (const id of ['kpis', 'visits-chart', 'pages', 'places', 'site-os', 'countries', 'checks-chart', 'os-split', 'week-tiles', 'days-used', 'ages', 'weeks', 'downloads', 'self-toggle']) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }
  assert.match(html, /<footer class="dash-foot">[\s\S]*id="self-toggle"[\s\S]*&lt;10 = hidden/);
  assert.doesNotMatch(html, /class="dash-note"/);                        // no paragraph under every heading
  const js = readFileSync(new URL('../assets/typonik/dashboard.js', import.meta.url), 'utf8');
  assert.match(js, /No data yet: counts appear after the first full day \(UTC\)\./);
  assert.doesNotMatch(js, /SITE_COUNTS/);
  assert.match(js, /This browser isn’t counted ✓/);
  const css = readFileSync(new URL('../assets/typonik/dashboard.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /@import|@font-face|url\(/);                    // no web fonts, nothing fetched
});

test('the dashboard adds no tracking to itself, and robots.txt and vercel.json keep it out of search', () => {
  const html = page.dashboardPage(false) + page.loginPage();
  assert.doesNotMatch(html, /umami\.js|script\.js|_vercel\/insights|data-website-id|gtag|plausible/i);
  const js = readFileSync(new URL('../assets/typonik/dashboard.js', import.meta.url), 'utf8');
  assert.doesNotMatch(js, /sessionStorage|document\.cookie|insights|umami\.js|cloud\.umami/);
  // the only thing it stores is Umami's own opt-out flag for this browser
  assert.deepEqual([...new Set(js.match(/localStorage\.\w+\(\w+/g))].sort(),
    ['localStorage.getItem(OWN', 'localStorage.getItem(SELF', 'localStorage.removeItem(SELF', 'localStorage.setItem(SELF']);
  assert.match(js, /const OWN = 'typonik\.own_downloads';/);
  assert.match(js, /const SELF = 'umami\.disabled';/);
  assert.match(readFileSync(new URL('../robots.txt', import.meta.url), 'utf8'), /^Disallow: \/dashboard$/m);
  const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.deepEqual(vercel.rewrites, [{ source: '/dashboard', destination: '/api/dashboard' }]);
});

// dashboard.js under node: no page, so it hands over its pure parts (downloadTotals) and stops
function dashboardJs() {
  const ctx = { JSON, Math, Number, String, Array, Object };
  ctx.globalThis = ctx;
  vm.runInNewContext(readFileSync(new URL('../assets/typonik/dashboard.js', import.meta.url), 'utf8'), ctx);
  return ctx.typonikDashboard;
}
const rel = (tag, files, extra = {}) => ({ tag_name: tag, published_at: '2026-12-16T10:00:00Z', draft: false, prerelease: false,
  assets: Object.entries(files).map(([name, download_count]) => ({ name, download_count })), ...extra });

test('downloads: the baseline comes off, pre-releases and drafts never count, and this browser\'s own downloads come off', () => {
  const { downloadTotals, BASELINE } = dashboardJs();
  assert.deepEqual({ ...BASELINE }, { day: '2026-12-17', dmg: 53, pkg: 17, win: 60 });
  const releases = [
    rel('v0.1.15-beta', { 'Typonik-mac.dmg': 40, 'Typonik-mac.pkg': 9, 'Typonik-windows.zip': 30 }, { prerelease: true }),
    rel('v0.1.16-beta', { 'Typonik-mac.dmg': 500, 'Typonik-windows.zip': 500 }, { draft: true }),
    rel('v0.1.14-beta', { 'Typonik-mac.dmg': 50, 'Typonik-mac.pkg': 18, 'Typonik-windows.zip': 55, 'HOW-TO-INSTALL.txt': 9 }),
    rel('v0.1.13-beta', { 'reverse.ai-mac.dmg': 6, 'reverse.ai-mac.pkg': 1, 'reverse.ai-windows.zip': 9 }),
  ];
  const t = downloadTotals(releases, null);
  assert.deepEqual({ ...t.sums }, { dmg: 56, pkg: 19, win: 64 });                // the pre-release's 79 and the draft's 1000 are not in
  assert.deepEqual([t.mac, t.win, t.newMac, t.newWin], [75, 64, 5, 4]);         // 75 − 53 − 17, 64 − 60
  assert.deepEqual(t.rows.map(r => [r.tag, r.counted]), [['0.1.15', false], ['0.1.14', true], ['0.1.13', true]]);  // the draft is not listed
  // the owner's own installers come off, never below 0; odd stored values count as 0
  const mine = downloadTotals(releases, { mac: 2, win: 9 });
  assert.deepEqual([mine.newMac, mine.newWin, mine.own.mac, mine.own.win], [3, 0, 2, 9]);
  for (const bad of [[1, 2], 'x', { mac: -5, win: 'zz' }]) assert.deepEqual([downloadTotals(releases, bad).newMac, downloadTotals(releases, bad).newWin], [5, 4]);
  // only a pre-release published: nothing new at all
  assert.deepEqual([downloadTotals([releases[0]], null).newMac, downloadTotals([releases[0]], null).newWin], [0, 0]);
});

test('downloads: the plain-English line under the headline', () => {
  const js = readFileSync(new URL('../assets/typonik/dashboard.js', import.meta.url), 'utf8');
  assert.match(js, /GitHub counts every file download \(direct links, retries, bots\), so it can be higher than clicks on the site\./);
});
