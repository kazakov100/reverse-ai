// Usage counts as day totals with no install ID (Legal's FINAL sign-off, legal/sign-offs/2026-12-17-usage-counts-on-by-default.md):
// - a report is added to the day's totals the moment it arrives and is never stored itself;
// - each total is one field on its own (a row is day + metric + one value), never crossed with another field;
// - only the UTC date is kept: no IP address, no time of day, no user agent;
// - anything shown that comes from fewer than 10 installs reads "<10" (see `mask` and `maskGroup`).
// Table: db/usage_totals.sql. Files starting with _ in api/ are not routes on Vercel.

/** Install-age buckets of the weekly report: under 1 week, 1–4 weeks, 1–3 months, over 3 months. */
export const AGES = ['lt1w', '1to4w', '1to3m', 'gt3m'];
/** "Days used in the last 7", 0 to 7. */
export const DAYS_USED = ['0', '1', '2', '3', '4', '5', '6', '7'];
export const METRICS = { updateChecks: 'update_checks', daysUsed: 'days_used', age: 'install_age' };
/** Totals from fewer installs than this are shown as "<10". */
export const MIN_SHOWN = 10;

/** The weekly report `{"v":1,"days_used":0-7,"age":"lt1w"|"1to4w"|"1to3m"|"gt3m"}`, or null if it is anything else. */
export function parseWeekly(raw) {
  let b;
  try { b = JSON.parse(raw); } catch { return null; }
  if (b === null || typeof b !== 'object' || Array.isArray(b)) return null;
  const keys = Object.keys(b);
  if (keys.length !== 3 || !['v', 'days_used', 'age'].every(k => Object.hasOwn(b, k))) return null;
  if (b.v !== 1 || !Number.isInteger(b.days_used) || b.days_used < 0 || b.days_used > 7) return null;
  if (!AGES.includes(b.age)) return null;
  return { daysUsed: String(b.days_used), age: b.age };
}

/**
 * The rows one weekly report adds to: one per field, each +1, so the two numbers are never stored together.
 * [day, metric, value, n]
 */
export const weeklyRows = (day, report) => [
  [day, METRICS.daysUsed, report.daysUsed, 1],
  [day, METRICS.age, report.age, 1],
];

/** Whether a request for update.json comes from an installed app (apps never say "Mozilla"; browsers always do). */
export const isAppCheck = request =>
  request.method === 'GET' && !/mozilla/i.test(request.headers.get('user-agent') || '');

/** Adds rows `[day, metric, value, n]` to the totals in one statement: totals only, the report itself is gone. */
export async function addTotals(sql, rows) {
  const [a, b] = rows.length === 1 ? [rows[0], null] : rows;
  if (!b) {
    return sql`
      insert into usage_totals (day, metric, value, n) values (${a[0]}::date, ${a[1]}, ${a[2]}, ${a[3]})
      on conflict (day, metric, value) do update set n = usage_totals.n + excluded.n`;
  }
  return sql`
    insert into usage_totals (day, metric, value, n)
    values (${a[0]}::date, ${a[1]}, ${a[2]}, ${a[3]}), (${b[0]}::date, ${b[1]}, ${b[2]}, ${b[3]})
    on conflict (day, metric, value) do update set n = usage_totals.n + excluded.n`;
}

/** A count as shown: the number when it is 10 or more, otherwise "<10" (0 included). */
export const mask = n => (Number.isFinite(n) && n >= MIN_SHOWN ? n : `<${MIN_SHOWN}`);

/**
 * One field's split, masked, with its total. When exactly one part is hidden but the total is shown, the next
 * smallest part is hidden too, so nobody can get the hidden one back by subtracting.
 * `counts` is {value: n}; returns {total, parts: {value: n | "<10"}}.
 */
export function maskGroup(counts) {
  const entries = Object.entries(counts);
  const total = entries.reduce((s, [, n]) => s + n, 0);
  const hidden = new Set(entries.filter(([, n]) => n < MIN_SHOWN).map(([k]) => k));
  if (total >= MIN_SHOWN && hidden.size === 1) {
    const next = entries.filter(([k]) => !hidden.has(k)).sort((x, y) => x[1] - y[1])[0];
    if (next) hidden.add(next[0]);
  }
  return {
    total: mask(total),
    parts: Object.fromEntries(entries.map(([k, n]) => [k, hidden.has(k) ? `<${MIN_SHOWN}` : n])),
  };
}

const DAY_MS = 86_400_000;
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/**
 * What the dashboard shows, from total rows [{day: 'YYYY-MM-DD', metric, value, n}], for the `days` days ending
 * `today` (UTC, today included). Every count leaves here already masked; nothing below 10 is ever sent.
 * - updateChecks: one total a day (≈ installs running that day, all versions), plus the average a day;
 * - weekly: the last 7 days of weekly reports (each install sends one a week, so this is ≈ installs this week):
 *   active installs (days used > 0), the days-used split and the install-age split, each on its own;
 * - weeks: the same active-install total for each 7-day block of the window, newest first.
 */
export function summarize(rows, today, days) {
  const from = addDays(today, -(days - 1));
  const inWindow = rows.filter(r => r.day >= from && r.day <= today);
  const sum = (metric, pick = () => true) =>
    inWindow.filter(r => r.metric === metric && pick(r)).reduce((s, r) => s + Number(r.n), 0);

  const perDay = new Map();
  for (const r of inWindow) if (r.metric === METRICS.updateChecks) perDay.set(r.day, (perDay.get(r.day) || 0) + Number(r.n));
  const series = [];
  for (let i = days - 1; i >= 0; i--) { const d = addDays(today, -i); series.push({ day: d, n: mask(perDay.get(d) || 0) }); }
  const checksTotal = [...perDay.values()].reduce((s, n) => s + n, 0);
  const dayAverage = checksTotal / days;

  const weekOf = (start, end) => {
    const pick = r => r.day >= start && r.day <= end;
    const used = Object.fromEntries(DAYS_USED.map(v => [v, sum(METRICS.daysUsed, r => pick(r) && r.value === v)]));
    const ages = Object.fromEntries(AGES.map(v => [v, sum(METRICS.age, r => pick(r) && r.value === v)]));
    const active = DAYS_USED.slice(1).reduce((s, v) => s + used[v], 0);
    return { used, ages, active };
  };
  const last = weekOf(addDays(today, -6), today);
  const weeks = [];
  for (let end = today; end >= from; end = addDays(end, -7)) {
    const start = addDays(end, -6) < from ? from : addDays(end, -6);
    weeks.push({ from: start, to: end, active: mask(weekOf(start, end).active), full: addDays(end, -6) >= from });
  }

  return {
    from, to: today, days,
    updateChecks: { series, dayAverage: dayAverage >= MIN_SHOWN ? Math.round(dayAverage) : `<${MIN_SHOWN}` },
    weekly: { active: mask(last.active), daysUsed: maskGroup(last.used), ages: maskGroup(last.ages) },
    weeks,
  };
}
