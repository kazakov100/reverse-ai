// GET /api/v1/results?since=YYYY-MM-DD: the experiment results for the admin page, as aggregates only (never a usage
// ID). Needs `Authorization: Bearer <RESULTS_SECRET>`. `since` defaults to 90 days ago (UTC).
import { getSql } from '../_db.mjs';
import { COUNTS, STATES, clock, daysAgo, hasBearer, isDay, reply, utcDay } from '../_shared.mjs';
import { cutoff } from './cleanup.mjs';

const DEFAULT_DAYS = 90;

export async function GET(request) {
  const secret = process.env.RESULTS_SECRET;
  if (!secret) return reply(503, { error: 'results are not set up' });
  if (!hasBearer(request, secret)) return reply(401, { error: 'wrong or missing secret' });
  const since = new URL(request.url).searchParams.get('since') ?? daysAgo(DEFAULT_DAYS);
  if (!isDay(since)) return reply(400, { error: 'since must be a day like 2026-09-01' });

  try {
    const sql = await getSql();
    if (!sql) return reply(503, { error: 'usage counts are not set up' });
    const rows = await sql`
      select usage_id, to_char(day, 'YYYY-MM-DD') as day, platform, arms, counts, state
      from daily where day >= ${since}::date`;
    // "active at 14 days": each ID's first stored day, and its rows up to day 20 after it
    const { from, to } = cohortWindow(since, clock.now());
    const cohortRows = await sql`
      select d.usage_id, to_char(d.day, 'YYYY-MM-DD') as day, to_char(f.first, 'YYYY-MM-DD') as first, d.platform,
             d.counts, d.state
      from daily d join (select usage_id, min(day) as first from daily group by usage_id) f using (usage_id)
      where f.first between ${from}::date and ${to}::date and d.day <= f.first + 20`;
    return reply(200, { ...aggregate(rows, since), cohort: cohort(cohortRows, from, to) });
  } catch {
    return reply(500, { error: 'could not read the counts' });
  }
}

/**
 * The results from the stored rows: totals, each experiment arm's summed counts (ids = distinct usage IDs, days =
 * rows) and the trial funnel by each usage ID's latest row (its state and its arms). Keys are sorted. `undo_base` is
 * the automatic fixes made where Backspace can undo one (the Mac app only), the base for the undo rate.
 */
export function aggregate(rows, since) {
  const ids = new Set(), groups = new Map(), latest = new Map();
  let first = null, last = null;
  for (const row of rows) {
    const id = String(row.usage_id), day = dayText(row.day);
    const arms = json(row.arms) ?? {}, counts = json(row.counts) ?? {};
    ids.add(id);
    if (first === null || day < first) first = day;
    if (last === null || day > last) last = day;
    for (const [exp, arm] of Object.entries(arms)) {
      const cell = slot(slot(groups, exp, () => new Map()), String(arm), emptyCell);
      cell.ids.add(id);
      cell.days += 1;
      for (const k of COUNTS) cell[k] += Number(counts[k]) || 0;
      if (UNDOABLE.has(row.platform)) cell.undo_base += Number(counts.auto) || 0;
    }
    const seen = latest.get(id);
    if (!seen || day > seen.day) latest.set(id, { day, arms, state: row.state });
  }

  // the funnel has a cell for every arm in the experiments, so the two line up
  const funnel = new Map([...groups].map(([exp, arms]) => [
    exp, new Map([...arms.keys()].map(arm => [arm, Object.fromEntries(STATES.map(s => [s, 0]))])),
  ]));
  for (const { arms, state } of latest.values()) {
    if (!STATES.includes(state)) continue;
    for (const [exp, arm] of Object.entries(arms)) funnel.get(exp).get(String(arm))[state] += 1;
  }

  const counted = cell => ({ ids: cell.ids.size, days: cell.days, ...Object.fromEntries(COUNTS.map(k => [k, cell[k]])),
                            undo_base: cell.undo_base });
  return {
    since,
    totals: { ids: ids.size, rows: rows.length, first, last },
    experiments: nested(groups, counted),
    funnel: nested(funnel, cell => cell),
  };
}

const DAY_MS = 86_400_000;
const PLATFORMS = ['mac', 'windows'];
const COHORT_RULE = 'lines > 0 on days 14-20 after the first sent day';
const dayNumber = day => Date.parse(`${day}T00:00:00Z`) / DAY_MS;

/**
 * The first sent days the "active at 14 days" cohort takes: from `since` to 21 days ago (UTC), so every ID in it has
 * had its days 14–20. Never from before the day after the 6-month cleanup cutoff: an ID whose first days were deleted
 * would look new there.
 */
export function cohortWindow(since, now) {
  const floor = utcDay(Date.parse(`${cutoff(now)}T00:00:00Z`) + DAY_MS);
  return { from: since > floor ? since : floor, to: utcDay(now - 21 * DAY_MS) };
}

/**
 * "Active at 14 days" (product/metrics.md, chosen by Business 2026-12-10), from rows carrying each ID's `first` stored
 * day: of the IDs whose first day is in [from, to], per platform, how many send a day with lines > 0 on days 14–20
 * after it (`active`) and how many get a fix then (auto + bubble > 0, `fixes`). `by_state` splits the same three
 * numbers by the state on the ID's last day up to day 20 (the trial is 14 days, so that's mostly free or licensed).
 */
export function cohort(rows, from, to) {
  const perId = new Map();
  for (const row of rows) {
    const first = dayText(row.first), offset = dayNumber(dayText(row.day)) - dayNumber(first);
    if (first < from || first > to || offset < 0 || offset > 20) continue;
    const id = slot(perId, String(row.usage_id), () => ({ platform: row.platform, active: false, fixes: false, last: -1, state: null }));
    const counts = json(row.counts) ?? {};
    if (offset >= 14 && (Number(counts.lines) || 0) > 0) id.active = true;
    if (offset >= 14 && (Number(counts.auto) || 0) + (Number(counts.bubble) || 0) > 0) id.fixes = true;
    if (offset > id.last) { id.last = offset; id.state = row.state; }
  }
  const zero = () => ({ ids: 0, active: 0, fixes: 0 });
  const add = (cell, id) => { cell.ids += 1; cell.active += id.active ? 1 : 0; cell.fixes += id.fixes ? 1 : 0; };
  const out = { rule: COHORT_RULE, from, to };
  for (const p of PLATFORMS) out[p] = { ...zero(), by_state: Object.fromEntries(STATES.map(s => [s, zero()])) };
  for (const id of perId.values()) {
    if (!PLATFORMS.includes(id.platform)) continue;
    add(out[id.platform], id);
    if (STATES.includes(id.state)) add(out[id.platform].by_state[id.state], id);
  }
  return out;
}

const emptyCell = () => ({ ids: new Set(), days: 0, undo_base: 0, ...Object.fromEntries(COUNTS.map(k => [k, 0])) });
// platforms whose app undoes an automatic fix with Backspace (the Windows app has no undo, so it always sends undone 0)
const UNDOABLE = new Set(['mac']);

function slot(map, key, make) {
  if (!map.has(key)) map.set(key, make());
  return map.get(key);
}

// Maps → plain objects with sorted keys (built with fromEntries, so a key like "__proto__" stays an ordinary key)
const byKey = ([a], [b]) => (a < b ? -1 : a > b ? 1 : 0);
const nested = (outer, leaf) => Object.fromEntries([...outer].sort(byKey).map(([exp, arms]) =>
  [exp, Object.fromEntries([...arms].sort(byKey).map(([arm, cell]) => [arm, leaf(cell)]))]));

const json = value => (typeof value === 'string' ? JSON.parse(value) : value);

/** A row's day as YYYY-MM-DD, whether the driver gave a string or a Date (midnight in UTC or in local time). */
export function dayText(value) {
  if (!(value instanceof Date)) return String(value).slice(0, 10);
  const utc = value.getUTCHours() === 0 && value.getUTCMinutes() === 0;
  const parts = utc
    ? [value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate()]
    : [value.getFullYear(), value.getMonth() + 1, value.getDate()];
  return parts.map((n, i) => String(n).padStart(i === 0 ? 4 : 2, '0')).join('-');
}
