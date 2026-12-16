// Usage counts as totals with no install ID (Legal's FINAL sign-off, legal/sign-offs/2026-12-17-usage-counts-on-by-default.md):
// - a report is added to the totals the moment it arrives and is never stored itself;
// - each total is one field on its own (a row is a date + metric + one value), never crossed with another field;
// - no IP address, no time of day, no user agent; weekly reports keep only their ISO week (its Monday), not the day;
// - anything shown that comes from fewer than 10 installs reads "<10", and no shown number lets a hidden one be
//   worked out by subtraction (see `maskGroup` and `summarize`).
// Table: db/usage_totals.sql. Files starting with _ in api/ are not routes on Vercel.

/** Install-age buckets of the weekly report: under 1 week, 1–4 weeks, 1–3 months, over 3 months. */
export const AGES = ['lt1w', '1to4w', '1to3m', 'gt3m'];
/** "Days used in the last 7", 0 to 7. */
export const DAYS_USED = ['0', '1', '2', '3', '4', '5', '6', '7'];
// update_checks rows hold one OS each ('mac' / 'windows'): the day's total is their sum
export const METRICS = { updateChecks: 'update_checks', daysUsed: 'days_used', age: 'install_age' };
/** Totals from fewer installs than this are shown as "<10". */
export const MIN_SHOWN = 10;
export const HIDDEN = `<${MIN_SHOWN}`;

const DAY_MS = 86_400_000;
export const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
/** The Monday (UTC) of the ISO week that holds `day`. */
export const isoWeek = day => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));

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
 * The rows one weekly report adds to: one per field, each +1, filed under the ISO week it arrived in (its Monday),
 * so neither the two numbers nor the day of sending are stored together. [date, metric, value, n]
 */
export const weeklyRows = (today, report) => [
  [isoWeek(today), METRICS.daysUsed, report.daysUsed, 1],
  [isoWeek(today), METRICS.age, report.age, 1],
];

/** The OS values of the update-check ping. */
export const OSES = ['mac', 'windows'];

/** The update-check ping `{"v":1,"os":"mac"|"windows"}`, or null if it is anything else. */
export function parseCheck(raw) {
  let b;
  try { b = JSON.parse(raw); } catch { return null; }
  if (b === null || typeof b !== 'object' || Array.isArray(b)) return null;
  if (Object.keys(b).length !== 2 || b.v !== 1 || !OSES.includes(b.os)) return null;
  return { os: b.os };
}

const SAFE = /^[a-z0-9_]*$/;
const literal = list => `{${list.map(v => `"${v}"`).join(',')}}`;

/**
 * Adds rows `[date, metric, value, n]` to the totals in one statement (any number of rows; equal keys are summed
 * first). Totals only: the report itself is gone. Metrics and values come from fixed lists, checked again here, so
 * the array literals are safe.
 */
export async function addTotals(sql, rows) {
  const merged = new Map();
  for (const [day, metric, value, n] of rows) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !SAFE.test(metric) || !SAFE.test(value) || !Number.isInteger(n) || n < 0) {
      throw new Error('bad total row');
    }
    const key = `${day}|${metric}|${value}`;
    merged.set(key, (merged.get(key) || 0) + n);
  }
  if (merged.size === 0) return [];
  const cols = [[], [], [], []];
  for (const [key, n] of merged) { const [d, m, v] = key.split('|'); cols[0].push(d); cols[1].push(m); cols[2].push(v); cols[3].push(String(n)); }
  return sql`
    insert into usage_totals (day, metric, value, n)
    select * from unnest(${literal(cols[0])}::date[], ${literal(cols[1])}::text[], ${literal(cols[2])}::text[], ${literal(cols[3])}::int[])
    on conflict (day, metric, value) do update set n = usage_totals.n + excluded.n`;
}

/** A count as shown: the number when it is 10 or more, otherwise "<10" (0 included). */
export const mask = n => (Number.isFinite(n) && n >= MIN_SHOWN ? n : HIDDEN);

/**
 * One field's split, masked, with its total. Parts under 10 are hidden. While the total is shown, the hidden parts add
 * up to total − the shown parts (S), and the rule itself is public, so two things must hold for the hidden ones:
 * - S is 10 or more (0 included: "all hidden are zero" is a fact too);
 * - every shown part is at least S. Otherwise a hidden part that was hidden only to cover a small one is known to be
 *   no bigger than the smallest shown part, and with S that can pin it down (9 + 19 = 28 next to a shown 19).
 * So the smallest shown part is hidden as well until both hold. A total under 10 hides everything.
 * `counts` is {value: n}; returns {total, parts: {value: n | "<10"}}.
 */
export function maskGroup(counts) {
  const entries = Object.entries(counts);
  const total = entries.reduce((s, [, n]) => s + n, 0);
  const hidden = new Set(entries.filter(([, n]) => n < MIN_SHOWN).map(([k]) => k));
  if (total < MIN_SHOWN) entries.forEach(([k]) => hidden.add(k));
  for (;;) {
    if (hidden.size === 0) break;
    const shown = entries.filter(([k]) => !hidden.has(k)).sort((x, y) => x[1] - y[1]);
    if (!shown.length) break;                           // all hidden: their sum is the total, 10 or more here
    const sum = entries.filter(([k]) => hidden.has(k)).reduce((s, [, n]) => s + n, 0);
    if (sum >= MIN_SHOWN && shown[0][1] >= sum) break;
    hidden.add(shown[0][0]);
  }
  return {
    total: mask(total),
    parts: Object.fromEntries(entries.map(([k, n]) => [k, hidden.has(k) ? HIDDEN : n])),
  };
}

/**
 * One finished ISO week of weekly reports: the days-used split and the install-age split, each on its own, and the
 * active installs (days used 1–7). "0 days" and "active" are a two-part split of the same total, so active is shown
 * only when "0 days" is shown in the days-used split too. Then total − active is that shown part, and active minus
 * the shown 1–7 parts is the days-used split's hidden sum, which maskGroup keeps at 10 or more.
 */
function week(rows, monday) {
  const pick = (metric, value) => rows.filter(r => r.day === monday && r.metric === metric && r.value === value)
    .reduce((s, r) => s + Number(r.n), 0);
  const daysUsed = maskGroup(Object.fromEntries(DAYS_USED.map(v => [v, pick(METRICS.daysUsed, v)])));
  const ages = maskGroup(Object.fromEntries(AGES.map(v => [v, pick(METRICS.age, v)])));
  const active = DAYS_USED.slice(1).reduce((s, v) => s + pick(METRICS.daysUsed, v), 0);
  return { from: monday, to: addDays(monday, 6), daysUsed, ages, active: daysUsed.parts['0'] === HIDDEN ? HIDDEN : mask(active) };
}

/** How many finished ISO weeks the dashboard shows for a period of `days` days (7 → 1, 30 → 5, 90 → 13). */
export const weeksFor = days => Math.ceil(days / 7);
/** The first date the dashboard needs rows from: the period's first day, or the oldest week's Monday if earlier. */
export function oldestDay(today, days) {
  const from = addDays(today, -days), monday = addDays(isoWeek(today), -7 * weeksFor(days));
  return monday < from ? monday : from;
}

/**
 * What the dashboard shows, from total rows [{day: 'YYYY-MM-DD', metric, value, n}]. Every count leaves here
 * already masked; nothing below 10 is ever sent, and nothing shown gives back a hidden count.
 * - updateChecks: one total a day (Mac + Windows) for the `days` full UTC days ending yesterday (≈ installs running
 *   that day, from the app version that sends the ping on), and yesterday's split by OS. The average a day is shown only when no day of the period is hidden, since average × days
 *   minus the shown days would give the hidden day back.
 * - weekly: the last finished ISO week (Monday–Sunday) of weekly reports; weeks: the finished weeks of the period,
 *   newest first. The week still running is never shown, so no week can be watched filling up report by report.
 */
export function summarize(rows, today, days) {
  // full days only: the `days` days ending yesterday (today is still filling up, check by check)
  const yesterday = addDays(today, -1), from = addDays(today, -days);
  const perDay = new Map();
  for (const r of rows) {
    // the day's total is Mac + Windows only, the same parts as the split below, so nothing else can be subtracted out
    if (r.metric === METRICS.updateChecks && OSES.includes(r.value) && r.day >= from && r.day <= yesterday) {
      perDay.set(r.day, (perDay.get(r.day) || 0) + Number(r.n));
    }
  }
  const series = [];
  for (let i = days; i >= 1; i--) { const d = addDays(today, -i); series.push({ day: d, n: mask(perDay.get(d) || 0) }); }
  const anyHidden = series.some(p => p.n === HIDDEN);
  const dayAverage = anyHidden ? null : Math.round([...perDay.values()].reduce((s, n) => s + n, 0) / days);

  // Mac and Windows for yesterday, the last full day: a split of one field, masked like the others
  const byOs = maskGroup(Object.fromEntries(OSES.map(os => [os, rows
    .filter(r => r.metric === METRICS.updateChecks && r.day === yesterday && r.value === os).reduce((s, r) => s + Number(r.n), 0)])));

  const thisWeek = isoWeek(today);
  const weeks = [];
  for (let i = 1; i <= weeksFor(days); i++) weeks.push(week(rows, addDays(thisWeek, -7 * i)));

  return {
    from, to: yesterday, days,
    updateChecks: { series, dayAverage, yesterday: { day: yesterday, ...byOs } },
    weekly: weeks[0],
    weeks: weeks.map(w => ({ from: w.from, to: w.to, active: w.active, reports: w.daysUsed.total })),
  };
}
