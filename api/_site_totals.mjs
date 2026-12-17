// Website counts, our own (Assaf 2026-12-17: "ourselves for now"): day totals of visits, page views, countries and
// Download clicks, sent by /assets/typonik/count.js. Same rules as the app's usage totals: each number is a total of
// one field on its own (date + metric + one value), added on arrival; no IP address, cookie, user agent, referrer,
// time of day or ID is stored. Country comes from Vercel's own lookup (x-vercel-ip-country), counted once per visit,
// on its own. Rows live in usage_totals (db/usage_totals.sql). Files starting with _ in api/ are not routes on Vercel.

export const SITE = {
  visits: 'site_visits', views: 'site_views', country: 'site_country',
  clickPlace: 'site_click_place', clickOs: 'site_click_os', again: 'site_again', start: 'site_start',
};
// the pages, by path: anything else counts as "other"
export const PAGES = {
  '/': 'home', '/index.he': 'home_he', '/get': 'get', '/get/he': 'get_he', '/privacy': 'privacy', '/terms': 'terms',
  '/it': 'it',
};
export const PLACES = ['top', 'hero', 'hero_other', 'bottom'];
// The dashboard shows the website's counts from this day on (Assaf, 2026-12-17: earlier rows were him and testing).
// Older rows stay in the table untouched; summarizeSite only leaves them out of the view.
export const SITE_SINCE = '2026-12-17';
export const OS = ['mac', 'win'];

/** Rows `[day, metric, value, 1]` for one beacon, or null if it is anything else. `country` is the two-letter header. */
export function siteRows(raw, day, country) {
  let b;
  try { b = JSON.parse(raw); } catch { return null; }
  if (b === null || typeof b !== 'object' || Array.isArray(b) || b.v !== 1) return null;
  const keys = Object.keys(b).sort().join(',');
  const os = OS.includes(b.os) ? b.os : null;
  if (b.t === 'view' && keys === 'entry,p,t,v' && typeof b.p === 'string' && typeof b.entry === 'boolean') {
    const path = b.p.replace(/\/+$/, '').replace(/\.html$/, '') || '/';
    const page = Object.hasOwn(PAGES, path) ? PAGES[path] : 'other';
    const rows = [[day, SITE.views, page, 1]];
    if (b.entry) {
      rows.push([day, SITE.visits, '', 1]);
      const cc = /^[A-Z]{2}$/.test(country || '') ? country.toLowerCase() : 'xx';
      rows.push([day, SITE.country, cc, 1]);
    }
    return rows;
  }
  if (b.t === 'download' && (keys === 'place,t,v' || keys === 'os,place,t,v')) {
    if (typeof b.place !== 'string') return null;
    const place = b.place.replace('-', '_');
    if (!PLACES.includes(place) || (keys.includes('os') && !os)) return null;
    return os ? [[day, SITE.clickPlace, place, 1], [day, SITE.clickOs, os, 1]] : [[day, SITE.clickPlace, place, 1]];
  }
  if (b.t === 'download-again' && keys === 'os,t,v' && os) return [[day, SITE.again, os, 1]];
  if (b.t === 'start' && keys === 'os,t,v' && os) return [[day, SITE.start, os, 1]];
  return null;
}

const DAY_MS = 86_400_000;
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/**
 * Countries for one table: every country with fewer than 10 visits goes into "Other", and while Other is between
 * 1 and 9 the smallest named country joins it too. Then every number is shown: named countries are all 10+, and
 * Other is 0, 10+, or (when the whole total is under 10) the total itself, so nothing small can be worked out.
 * Returns {total, parts: {cc: n, ..., other?: n}}, biggest first, Other last.
 */
export function groupCountries(countries) {
  const named = Object.entries(countries).sort((a, b) => b[1] - a[1]);
  let other = 0;
  while (named.length && named[named.length - 1][1] < 10) other += named.pop()[1];
  while (other > 0 && other < 10 && named.length) other += named.pop()[1];
  const total = Object.values(countries).reduce((s, n) => s + n, 0);
  return { total, parts: { ...Object.fromEntries(named), ...(other ? { other } : {}) } };
}

const monthStart = (day, back) => {
  const d = new Date(`${day.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - back);
  return d.toISOString().slice(0, 10);
};
/** How many finished calendar months of countries the dashboard shows for a period: 7 or 30 days → 1, 90 → 3. */
export const monthsFor = days => (days >= 90 ? 3 : 1);
/** The first day the website section needs rows from (the oldest month shown, or the period's first day). */
export function siteOldestDay(today, days) {
  const m = monthStart(today, monthsFor(days)), from = addDays(today, -days);
  return m < from ? m : from;
}

/**
 * Country tables, one per finished calendar month (UTC), newest first, each grouped on its own. Not the rolling
 * period of the picker: two tables that overlap but differ (30 days vs 7 days, or today's 90 days vs yesterday's)
 * would give a single country's small count back by subtraction. Calendar months never overlap and never change
 * once finished, so no two tables can be subtracted. (A week, month and quarter side by side would nest the same way,
 * so it is months only.)
 */
export function countryTables(rows, today, days) {
  const tables = [];
  for (let i = 1; i <= monthsFor(days); i++) {
    const from = monthStart(today, i), to = addDays(monthStart(today, i - 1), -1);
    const counts = {};
    for (const r of rows) {
      if (r.metric === SITE.country && r.day >= from && r.day <= to) counts[r.value] = (counts[r.value] || 0) + Number(r.n);
    }
    tables.push({ from, to, ...groupCountries(counts) });
  }
  return tables;
}

/**
 * The website section of the dashboard for the `days` full UTC days ending yesterday (today is left out, so a refresh
 * never shows a single visit arriving). Visits, views and clicks are shown as counted (they count page loads, not
 * people); countries come per finished calendar month (countryTables). With `since` (the live dashboard passes
 * SITE_SINCE), rows before that day are left out and the series starts there, so it can be shorter than `days` or empty.
 */
export function summarizeSite(rows, today, days, since = '') {
  if (since) rows = rows.filter(r => r.day >= since);                   // hidden from the view, never deleted
  const back = addDays(today, -days), from = since > back ? since : back, to = addDays(today, -1);
  const inWindow = rows.filter(r => r.day >= from && r.day <= to && String(r.metric).startsWith('site_'));
  const by = metric => {
    const out = {};
    for (const r of inWindow) if (r.metric === metric) out[r.value] = (out[r.value] || 0) + Number(r.n);
    return out;
  };
  const sum = metric => Object.values(by(metric)).reduce((s, n) => s + n, 0);
  const perDay = new Map();
  for (const r of inWindow) if (r.metric === SITE.visits) perDay.set(r.day, (perDay.get(r.day) || 0) + Number(r.n));
  const series = [];
  for (let i = days; i >= 1; i--) { const d = addDays(today, -i); if (d >= from) series.push({ day: d, n: perDay.get(d) || 0 }); }

  const sorted = o => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]));
  return {
    since: since || null, visits: sum(SITE.visits), views: sum(SITE.views), series,
    pages: sorted(by(SITE.views)),
    countries: countryTables(rows, today, days),
    clicks: { places: sorted(by(SITE.clickPlace)), os: by(SITE.clickOs), again: by(SITE.again), started: by(SITE.start) },
  };
}
