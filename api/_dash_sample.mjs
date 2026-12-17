// Made-up numbers for trying the dashboard on this Mac (DASHBOARD_SAMPLE=1, never on Vercel). Not real data.
import { AGES, METRICS, isoWeek } from './_usage_totals.mjs';

const DAY_MS = 86_400_000;
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** Total rows like the usage_totals table, for `days` days up to `today`: a slow climb from a few installs. */
export function sampleRows(today, days) {
  const rows = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = addDays(today, -i), t = days - i;                    // t grows towards today
    const wobble = (t * 37) % 7;
    const checks = Math.round(4 + t * 0.9 + wobble);
    rows.push({ day, metric: METRICS.updateChecks, value: 'mac', n: Math.round(checks * 0.55) }, { day, metric: METRICS.updateChecks, value: 'windows', n: checks - Math.round(checks * 0.55) });
    // the website's own counts
    const visits = Math.round(20 + t * 0.6 + wobble * 3);
    rows.push({ day, metric: 'site_visits', value: '', n: visits },
      { day, metric: 'site_views', value: 'home', n: Math.round(visits * 0.9) }, { day, metric: 'site_views', value: 'get', n: Math.round(visits * 0.35) },
      { day, metric: 'site_views', value: 'home_he', n: Math.round(visits * 0.3) }, { day, metric: 'site_views', value: 'privacy', n: wobble % 3 },
      { day, metric: 'site_country', value: 'il', n: Math.round(visits * 0.55) }, { day, metric: 'site_country', value: 'us', n: Math.round(visits * 0.2) },
      { day, metric: 'site_country', value: 'de', n: Math.round(visits * 0.1) }, { day, metric: 'site_country', value: 'fr', n: wobble % 2 },
      { day, metric: 'site_click_place', value: 'hero', n: Math.round(visits * 0.12) }, { day, metric: 'site_click_place', value: 'top', n: Math.round(visits * 0.05) },
      { day, metric: 'site_click_place', value: 'bottom', n: wobble % 3 }, { day, metric: 'site_click_os', value: 'mac', n: Math.round(visits * 0.08) },
      { day, metric: 'site_click_os', value: 'win', n: Math.round(visits * 0.05) }, { day, metric: 'site_start', value: 'mac', n: Math.round(visits * 0.08) },
      { day, metric: 'site_start', value: 'win', n: Math.round(visits * 0.05) }, { day, metric: 'site_again', value: 'mac', n: wobble % 2 });
    // weekly reports are filed under their ISO week's Monday: one batch a week, about one per running install
    if (day !== isoWeek(day)) continue;
    const reports = Math.round(4 + t * 0.9 + wobble);
    const used = [0.18, 0.12, 0.1, 0.1, 0.1, 0.12, 0.13, 0.15];
    used.forEach((share, v) => { const n = Math.round(reports * share); if (n) rows.push({ day, metric: METRICS.daysUsed, value: String(v), n }); });
    const ages = [0.3, 0.35, 0.25, 0.1];
    ages.forEach((share, k) => { const n = Math.round(reports * share); if (n) rows.push({ day, metric: METRICS.age, value: AGES[k], n }); });
  }
  return rows;
}

/** A trimmed copy of the GitHub releases answer: only the fields the dashboard reads. */
export function sampleReleases() {
  const r = (tag, date, files, prerelease = false) => ({ tag_name: tag, published_at: `${date}T10:00:00Z`, draft: false, prerelease,
    assets: Object.entries(files).map(([name, download_count]) => ({ name, download_count })) });
  return [
    r('v0.1.15-beta', '2026-12-18', { 'Typonik-mac.dmg': 4, 'Typonik-mac.pkg': 1, 'Typonik-windows.zip': 2 }, true),   // a candidate for QA: never counted
    r('v0.1.14-beta', '2026-12-16', { 'Typonik-mac.dmg': 41, 'Typonik-mac.pkg': 12, 'Typonik-windows.zip': 45, 'HOW-TO-INSTALL.txt': 2 }),
    r('v0.1.13-beta', '2026-12-08', { 'reverse.ai-mac.dmg': 18, 'reverse.ai-mac.pkg': 6, 'reverse.ai-windows.zip': 15 }),
    r('v0.1.11-beta', '2026-11-14', { 'reverse.ai-mac.dmg': 9, 'reverse.ai-mac.pkg': 3, 'reverse.ai-windows.zip': 11 }),
  ];
}
