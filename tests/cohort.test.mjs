// node --test tests/*.test.mjs. "Active at 14 days" (product/metrics.md, chosen by Business 2026-12-10): of the usage
// IDs whose first sent day is in [from, to], how many send a day with lines > 0 on days 14–20 after it ("active"), and
// how many get a fix then (auto + bubble > 0, "fixes"). Per platform, and split by the state on the ID's last day ≤ 20.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cohort, cohortWindow } from '../api/v1/results.mjs';

const A = 'aaaaaaaa-0000-4000-8000-000000000001', B = 'bbbbbbbb-0000-4000-8000-000000000002';
const C = 'cccccccc-0000-4000-8000-000000000003', D = 'dddddddd-0000-4000-8000-000000000004';
const counts = (lines, auto = 0, bubble = 0) => ({ lines, auto, bubble, shown: 0, declined: 0, undone: 0, reports: 0 });
const zero = () => ({ ids: 0, active: 0, fixes: 0 });
const cell = (ids, active, fixes) => ({ ids, active, fixes });
const empty = () => ({ ...zero(), by_state: { trial: zero(), free: zero(), licensed: zero() } });

test('cohort: active and fixes on days 14–20, per platform, by the state on the last day up to 20', () => {
  const rows = [
    // A (mac): first day 11-01; day 14 (11-15) has lines and a fix; its state then is free
    { usage_id: A, day: '2026-11-01', first: '2026-11-01', platform: 'mac', counts: counts(5, 1), state: 'trial' },
    { usage_id: A, day: '2026-11-15', first: '2026-11-01', platform: 'mac', counts: counts(3, 0, 1), state: 'free' },
    // B (mac): lines on day 20 (11-22) but no fix; licensed then
    { usage_id: B, day: '2026-11-02', first: '2026-11-02', platform: 'mac', counts: JSON.stringify(counts(5, 2)), state: 'trial' },
    { usage_id: B, day: '2026-11-22', first: '2026-11-02', platform: 'mac', counts: JSON.stringify(counts(4)), state: 'licensed' },
    // C (mac): seen on day 13 and day 21 only: not active (day 21 is outside, if the query let it through)
    { usage_id: C, day: '2026-11-03', first: '2026-11-03', platform: 'mac', counts: counts(2, 1), state: 'trial' },
    { usage_id: C, day: '2026-11-16', first: '2026-11-03', platform: 'mac', counts: counts(9, 3), state: 'trial' },
    { usage_id: C, day: '2026-11-24', first: '2026-11-03', platform: 'mac', counts: counts(9, 3), state: 'free' },
    // D (windows): a day 15 row with 0 lines is not "active"
    { usage_id: D, day: new Date(Date.UTC(2026, 10, 4)), first: '2026-11-04', platform: 'windows', counts: counts(1), state: 'trial' },
    { usage_id: D, day: '2026-11-19', first: '2026-11-04', platform: 'windows', counts: counts(0), state: 'free' },
  ];
  const mac = { ids: 3, active: 2, fixes: 1, by_state: { trial: cell(1, 0, 0), free: cell(1, 1, 1), licensed: cell(1, 1, 0) } };
  const windows = { ids: 1, active: 0, fixes: 0, by_state: { trial: zero(), free: cell(1, 0, 0), licensed: zero() } };
  const want = { rule: 'lines > 0 on days 14-20 after the first sent day', from: '2026-10-01', to: '2026-11-17', mac, windows };
  assert.deepEqual(cohort(rows, '2026-10-01', '2026-11-17'), want);
  assert.deepEqual(cohort([...rows].reverse(), '2026-10-01', '2026-11-17'), want);   // row order does not matter
});

test('cohort: IDs whose first day is outside [from, to] are left out; nothing stored gives zeros', () => {
  const rows = [
    { usage_id: A, day: '2026-11-20', first: '2026-11-20', platform: 'mac', counts: counts(5), state: 'trial' },
    { usage_id: B, day: '2026-09-30', first: '2026-09-30', platform: 'windows', counts: counts(5), state: 'trial' },
  ];
  const none = { rule: 'lines > 0 on days 14-20 after the first sent day', from: '2026-10-01', to: '2026-11-17',
                 mac: empty(), windows: empty() };
  assert.deepEqual(cohort(rows, '2026-10-01', '2026-11-17'), none);
  assert.deepEqual(cohort([], '2026-10-01', '2026-11-17'), none);
});

test('cohort: an unknown platform or state is not counted', () => {
  const rows = [
    { usage_id: A, day: '2026-11-01', first: '2026-11-01', platform: 'linux', counts: counts(5), state: 'trial' },
    { usage_id: B, day: '2026-11-01', first: '2026-11-01', platform: 'mac', counts: counts(5), state: 'beta' },
  ];
  const got = cohort(rows, '2026-10-01', '2026-11-17');
  assert.deepEqual(got.mac, { ids: 1, active: 0, fixes: 0, by_state: { trial: zero(), free: zero(), licensed: zero() } });
  assert.deepEqual(got.windows, empty());
  assert.deepEqual(Object.keys(got), ['rule', 'from', 'to', 'mac', 'windows']);
});

test('cohortWindow: first days from `since` (no earlier than the day after the 6-month cleanup cutoff) to 21 days ago', () => {
  const now = Date.parse('2026-12-08T12:00:00Z');
  assert.deepEqual(cohortWindow('2026-09-09', now), { from: '2026-09-09', to: '2026-11-17' });
  // since before the cleanup cutoff (2026-06-08): an ID's first stored day could be a deleted ID's later day
  assert.deepEqual(cohortWindow('2026-01-01', now), { from: '2026-06-09', to: '2026-11-17' });
});
