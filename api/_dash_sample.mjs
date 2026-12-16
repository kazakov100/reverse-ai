// Made-up numbers for trying the dashboard on this Mac (DASHBOARD_SAMPLE=1, never on Vercel). Not real data.
import { AGES, METRICS } from './_usage_totals.mjs';

const DAY_MS = 86_400_000;
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** Total rows like the usage_totals table, for `days` days up to `today`: a slow climb from a few installs. */
export function sampleRows(today, days) {
  const rows = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = addDays(today, -i), t = days - i;                    // t grows towards today
    const wobble = (t * 37) % 7;
    rows.push({ day, metric: METRICS.updateChecks, value: '', n: Math.round(4 + t * 0.9 + wobble) });
    // weekly reports land on every day (each install on its own weekday): about a seventh of the installs a day
    const reports = Math.round((4 + t * 0.9) / 7 + (wobble % 3));
    const used = [0.18, 0.12, 0.1, 0.1, 0.1, 0.12, 0.13, 0.15];
    used.forEach((share, v) => { const n = Math.round(reports * share * 1.4); if (n) rows.push({ day, metric: METRICS.daysUsed, value: String(v), n }); });
    const ages = [0.3, 0.35, 0.25, 0.1];
    ages.forEach((share, k) => { const n = Math.round(reports * share * 1.2); if (n) rows.push({ day, metric: METRICS.age, value: AGES[k], n }); });
  }
  return rows;
}

/** A trimmed copy of the GitHub releases answer: only the fields the dashboard reads. */
export function sampleReleases() {
  const r = (tag, date, files) => ({ tag_name: tag, published_at: `${date}T10:00:00Z`, draft: false,
    assets: Object.entries(files).map(([name, download_count]) => ({ name, download_count })) });
  return [
    r('v0.1.14-beta', '2026-12-16', { 'Typonik-mac.dmg': 41, 'Typonik-mac.pkg': 12, 'Typonik-windows.zip': 33, 'HOW-TO-INSTALL.txt': 2 }),
    r('v0.1.13-beta', '2026-12-08', { 'reverse.ai-mac.dmg': 18, 'reverse.ai-mac.pkg': 6, 'reverse.ai-windows.zip': 15 }),
    r('v0.1.11-beta', '2026-11-14', { 'reverse.ai-mac.dmg': 9, 'reverse.ai-mac.pkg': 3, 'reverse.ai-windows.zip': 11 }),
  ];
}
