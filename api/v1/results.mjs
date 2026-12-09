// GET /api/v1/results?since=YYYY-MM-DD: the experiment results for the admin page, as aggregates only (never a usage
// ID). Needs `Authorization: Bearer <RESULTS_SECRET>`. `since` defaults to 90 days ago (UTC).
import { getSql } from '../_db.mjs';
import { COUNTS, STATES, daysAgo, hasBearer, isDay, reply } from '../_shared.mjs';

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
    return reply(200, aggregate(rows, since));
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
