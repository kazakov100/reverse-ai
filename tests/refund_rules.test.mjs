// node --test tests/   (no dependencies; pure functions)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  decide, ruleFor, consentGiven, daysBetween, utcDay, isSanctioned, RULES_VERSION, EU_EEA,
} from '../api/_refund_rules.mjs';

const PAID = '2026-12-01T10:00:00Z';
// a paid first payment as Polar returns it (only the fields decide() reads): $2 a month
const order = (over = {}) => ({
  created_at: PAID, paid: true, status: 'paid', billing_reason: 'subscription_create',
  net_amount: 200, refunded_amount: 0, refundable_amount: 200, ...over,
});
const yearly = (over = {}) => order({ net_amount: 1000, refundable_amount: 1000, ...over });
const day = n => new Date(Date.parse('2026-12-01T12:00:00Z') + n * 86_400_000);
const ask = (over = {}) => decide({ order: order(), interval: 'month', country: 'US', notice: day(0), consent: true, ...over });

test('the table has a version', () => assert.equal(RULES_VERSION, '2026-12-10-v2'));

test('R0 default: day 13 on $2 monthly = 113, on $10 yearly = 964, day 0 = full', () => {
  assert.deepEqual(ask({ notice: day(13) }),
    { eligible: true, amount: 113, basis: 'pro_rata', reason: 'in_time', ruleId: 'R0', daysUsed: 13, owner: false });
  assert.equal(ask({ order: yearly(), interval: 'year', notice: day(13) }).amount, 964);
  assert.equal(ask({ notice: '2026-12-01T23:59:59Z' }).amount, 200);
});

test('in time: day 14, and all of UTC day 15; day 16 is late and goes to the owner', () => {
  assert.equal(ask({ notice: day(14) }).amount, 107);                       // 200 × 16/30
  const d15 = ask({ notice: '2026-12-16T23:59:59Z' });
  assert.equal(d15.eligible, true);
  assert.equal(d15.daysUsed, 14);                                           // capped at 14
  assert.equal(d15.amount, 107);
  const d16 = ask({ notice: '2026-12-17T00:00:00Z' });
  assert.deepEqual(d16, { eligible: false, amount: 0, basis: null, reason: 'outside_window', ruleId: 'R0', daysUsed: 16, owner: true });
});

test('the cap at 14 days used holds on a yearly plan too', () => {
  assert.equal(ask({ order: yearly(), interval: 'year', notice: day(15) }).amount, 962);   // 1000 × 351/365
});

test('no consent (field missing, false or not exactly true): a withdrawal in its window is full, in every country', () => {
  for (const country of ['US', 'DE', 'GB', 'IL', 'BR', null]) {
    const d = ask({ notice: day(13), consent: false, country });
    assert.equal(d.amount, 200, String(country));
    assert.equal(d.basis, 'full_no_consent');
  }
});

test('consentGiven: the order, then the subscription, then the first order; the first with an answer decides', () => {
  const yes = { custom_field_data: { 'consent-monthly': true } }, no = { custom_field_data: { 'consent-monthly': false } };
  const none = { custom_field_data: {} };
  assert.equal(consentGiven(yes), true);
  assert.equal(consentGiven({ custom_field_data: { 'consent-yearly': true } }), true);
  assert.equal(consentGiven(none, { custom_field_data: { 'consent-yearly': true } }), true);   // the subscription
  assert.equal(consentGiven(none, none, yes), true);                                           // the first order
  assert.equal(consentGiven({}, { custom_field_data: null }, yes), true);
  assert.equal(consentGiven(none, none, none), false);                                         // all three lack it
  assert.equal(consentGiven(no, yes, yes), false);                                             // the order answers first
  assert.equal(consentGiven(none, no, yes), false);
  for (const v of ['true', 1, null, undefined]) assert.equal(consentGiven({ custom_field_data: { 'consent-monthly': v } }, none, yes), true, String(v));
  for (const v of [false, 'true', 1, null, undefined]) assert.equal(consentGiven({ custom_field_data: { 'consent-monthly': v } }), false, String(v));
  assert.equal(consentGiven(undefined, undefined, undefined), false);
});

test('monthly renewals: nothing outside Israel; yearly renewals are covered', () => {
  assert.deepEqual(ask({ order: order({ billing_reason: 'subscription_cycle' }), notice: day(2) }),
    { eligible: false, amount: 0, basis: null, reason: 'monthly_renewal', ruleId: 'R0', daysUsed: null, owner: false });
  assert.equal(ask({ order: yearly({ billing_reason: 'subscription_cycle' }), interval: 'year', notice: day(13) }).amount, 964);
});

// Table v2 (2026-12-10, legal/sign-offs/2026-12-10-refund-table-v2.md): EU, EEA and UK withdrawals in time get the full price.
test('v2: an EU buyer with consent, day 10: full, R1 (all 30 countries; CH is not one)', () => {
  assert.equal(EU_EEA.length, 30);
  for (const cc of ['DE', 'FR', 'GR', 'NO', 'IS', 'LI', 'de']) {
    assert.deepEqual(ask({ country: cc, notice: day(10) }),
      { eligible: true, amount: 200, basis: 'full_rule', reason: 'in_time', ruleId: 'R1', daysUsed: 10, owner: false }, cc);
  }
  assert.equal(ask({ country: 'FR', order: yearly(), interval: 'year', notice: day(13) }).amount, 1000);
  assert.equal(ask({ country: 'DE', notice: day(16) }).reason, 'outside_window');
  assert.equal(ask({ country: 'CH', notice: day(10) }).ruleId, 'R0');
});

test('v2: a UK buyer with consent, paid 2026-12-15, day 10: full, R2 (before and after 1 Jan 2027 alike)', () => {
  assert.deepEqual(ask({ country: 'GB', order: order({ created_at: '2026-12-15T09:00:00Z' }), notice: '2026-12-25T09:00:00Z' }),
    { eligible: true, amount: 200, basis: 'full_rule', reason: 'in_time', ruleId: 'R2', daysUsed: 10, owner: false });
  assert.equal(ask({ country: 'GB', order: order({ created_at: '2027-01-02T09:00:00Z' }), notice: '2027-01-12T09:00:00Z' }).ruleId, 'R2');
  assert.equal(ask({ country: 'GB', order: yearly({ created_at: '2027-02-01T00:00:00Z', billing_reason: 'subscription_cycle' }),
    interval: 'year', notice: '2027-02-14T00:00:00Z' }).amount, 1000);
  assert.equal(ask({ country: 'GB', order: order({ created_at: '2027-01-02T09:00:00Z' }), notice: '2027-01-19T00:00:00Z' }).reason, 'outside_window');
});

test('v2: an EU monthly renewal is still not covered', () => {
  assert.deepEqual(ask({ country: 'DE', order: order({ billing_reason: 'subscription_cycle' }), notice: day(2) }),
    { eligible: false, amount: 0, basis: null, reason: 'monthly_renewal', ruleId: 'R1', daysUsed: null, owner: false });
});

test('v2: an Israeli and a US buyer are still pro rata', () => {
  for (const cc of ['IL', 'US']) {
    const d = ask({ country: cc, notice: day(13) });
    assert.equal(d.basis, 'pro_rata', cc);
    assert.equal(d.amount, 113, cc);
  }
});

test('R3a Israel: a withdrawal within 14 days is pro rata, no fee', () => {
  const d = ask({ country: 'IL', notice: day(13) });
  assert.deepEqual(d, { eligible: true, amount: 113, basis: 'pro_rata', reason: 'in_time', ruleId: 'R3a', daysUsed: 13, owner: false });
  assert.equal(ask({ country: 'IL', notice: day(15) }).ruleId, 'R3a');      // day 15 still in time, 14 used
  assert.equal(ask({ country: 'IL', notice: day(15) }).amount, 107);
});

test('R3b Israel: end now on day 200 of a yearly plan = 452 (no 14-day cap)', () => {
  const d = ask({ country: 'IL', order: yearly(), interval: 'year', notice: day(200) });
  assert.deepEqual(d, { eligible: true, amount: 452, basis: 'pro_rata', reason: 'end_now', ruleId: 'R3b', daysUsed: 200, owner: false });
});

test('R3b Israel: any paid period, any day; a monthly renewal too; nothing once the period is used up', () => {
  const renewal = order({ billing_reason: 'subscription_cycle' });
  assert.deepEqual(ask({ country: 'IL', order: renewal, notice: day(10) }),
    { eligible: true, amount: 133, basis: 'pro_rata', reason: 'end_now', ruleId: 'R3b', daysUsed: 10, owner: false });
  assert.equal(ask({ country: 'IL', notice: day(20) }).amount, 67);         // first payment, day 20: 200 × 10/30
  assert.equal(ask({ country: 'IL', notice: day(30) }).reason, 'nothing_to_refund');
  assert.equal(ask({ country: 'IL', notice: day(45) }).reason, 'nothing_to_refund');
  assert.equal(ask({ country: 'IL', order: order({ billing_reason: 'subscription_update' }), notice: day(1) }).reason, 'not_covered');
});

test('R3b is always pro rata, even with no consent: day 300 of a yearly plan, day 25 of a monthly renewal', () => {
  for (const consent of [false, undefined]) {
    assert.deepEqual(ask({ country: 'IL', order: yearly(), interval: 'year', notice: day(300), consent }),
      { eligible: true, amount: 178, basis: 'pro_rata', reason: 'end_now', ruleId: 'R3b', daysUsed: 300, owner: false });   // 1000 × 65/365
    assert.deepEqual(ask({ country: 'IL', order: order({ billing_reason: 'subscription_cycle' }), notice: day(25), consent }),
      { eligible: true, amount: 33, basis: 'pro_rata', reason: 'end_now', ruleId: 'R3b', daysUsed: 25, owner: false });     // 200 × 5/30
  }
  assert.equal(ask({ country: 'IL', order: yearly({ billing_reason: 'subscription_cycle' }), interval: 'year', notice: day(300), consent: false }).amount, 178);
  assert.equal(ask({ country: 'IL', notice: day(30), consent: false }).reason, 'nothing_to_refund');
});

test('Israel within 14 days with no consent: full through R3a, the better of R3a and R3b', () => {
  for (const n of [0, 13, 15]) {
    const d = ask({ country: 'IL', notice: day(n), consent: false });
    assert.deepEqual([d.amount, d.basis, d.ruleId], [200, 'full_no_consent', 'R3a'], `day ${n}`);
  }
  assert.equal(ask({ country: 'IL', order: yearly(), interval: 'year', notice: day(10), consent: false }).amount, 1000);
  // day 16: past the window, so R3b, pro rata
  const late = ask({ country: 'IL', notice: day(16), consent: false });
  assert.deepEqual([late.amount, late.basis, late.ruleId], [93, 'pro_rata', 'R3b']);            // 200 × 14/30
  // with consent, R3a never pays less than R3b would on the same day
  for (let n = 0; n <= 15; n++) {
    const a = ask({ country: 'IL', notice: day(n) });
    assert.ok(a.ruleId === 'R3a' && a.amount >= Math.round(200 * (30 - n) / 30), `day ${n}`);
  }
});

test('R4 Brazil: full to day 7 plus all of UTC day 8 (the margin), day 9 pro rata, day 16 late', () => {
  assert.deepEqual(ask({ country: 'BR', notice: day(6) }),
    { eligible: true, amount: 200, basis: 'full_local_window', reason: 'in_time', ruleId: 'R4-BR', daysUsed: 6, owner: false });
  assert.equal(ask({ country: 'BR', notice: day(7) }).basis, 'full_local_window');
  assert.equal(ask({ country: 'BR', notice: '2026-12-09T23:59:59Z' }).basis, 'full_local_window');   // day 8, last second
  const d9 = ask({ country: 'BR', notice: '2026-12-10T00:00:00Z' });
  assert.equal(d9.basis, 'pro_rata');
  assert.equal(d9.amount, 140);                                             // 200 × 21/30
  assert.equal(ask({ country: 'BR', notice: day(16) }).reason, 'outside_window');
  assert.equal(ask({ country: 'BR', order: order({ billing_reason: 'subscription_cycle' }), notice: day(1) }).reason, 'monthly_renewal');
});

test('R4 Argentina 10, Mexico 7, South Korea 7, each with the one-day margin', () => {
  assert.equal(ask({ country: 'AR', notice: day(11) }).amount, 200);
  assert.equal(ask({ country: 'AR', notice: day(12) }).amount, 120);        // 200 × 18/30
  for (const cc of ['MX', 'KR']) {
    assert.equal(ask({ country: cc, notice: day(8) }).amount, 200, cc);
    assert.equal(ask({ country: cc, notice: day(9) }).basis, 'pro_rata', cc);
    assert.equal(ask({ country: cc, notice: day(9) }).ruleId, `R4-${cc}`);
  }
  assert.equal(ask({ country: 'US', notice: day(1) }).basis, 'pro_rata');   // no local window, no margin to add
  assert.equal(ask({ country: 'BR', order: yearly({ billing_reason: 'subscription_cycle' }), interval: 'year', notice: day(5) }).amount, 1000);
});

test('one refund per payment: an order with any refund is already refunded', () => {
  for (const o of [order({ status: 'refunded', refunded_amount: 200 }), order({ status: 'partially_refunded', refunded_amount: 50 }), order({ refunded_amount: 1 })]) {
    assert.equal(ask({ order: o, notice: day(1) }).reason, 'already_refunded');
    assert.equal(ask({ order: o, notice: day(1), country: 'IL' }).reason, 'already_refunded');
  }
});

test('not paid: no order, unpaid, pending, void, free, or no date', () => {
  for (const o of [null, order({ paid: false }), order({ status: 'pending', paid: false }), order({ status: 'void' }),
    order({ net_amount: 0 }), order({ net_amount: '200' }), order({ created_at: null })]) {
    const d = ask({ order: o, notice: day(1) });
    assert.equal(d.reason, 'not_paid', JSON.stringify(o));
    assert.equal(d.eligible, false);
    assert.equal(d.owner, false);
  }
});

test('not covered goes to the owner: one-time purchases, plan changes, metered cycles, other intervals', () => {
  for (const billing_reason of ['purchase', 'subscription_update', 'subscription_meter_cycle']) {
    const d = ask({ order: order({ billing_reason }), notice: day(1) });
    assert.equal(d.reason, 'not_covered');
    assert.equal(d.owner, true);
  }
  for (const interval of ['week', 'day', '3 month', undefined]) assert.equal(ask({ interval, notice: day(1) }).reason, 'not_covered', String(interval));
});

test('the base is the net amount after discounts; never more than Polar says is refundable', () => {
  assert.equal(ask({ order: order({ net_amount: 150, refundable_amount: 150 }), notice: day(0) }).amount, 150);
  assert.equal(ask({ order: order({ refundable_amount: 100 }), notice: day(0) }).amount, 100);
  assert.equal(ask({ order: order({ refundable_amount: 0 }), notice: day(0) }).reason, 'nothing_to_refund');
});

test('calendar days in UTC; a notice stamped before the payment (clock skew) is day 0', () => {
  assert.equal(ask({ order: order({ created_at: '2026-12-01T23:30:00Z' }), notice: '2026-12-02T00:10:00Z' }).daysUsed, 1);
  assert.equal(ask({ notice: '2026-11-30T23:59:00Z' }).amount, 200);
  assert.equal(daysBetween('2026-12-31', '2027-01-14'), 14);
  assert.equal(daysBetween('2027-02-20', '2027-03-06'), 14);
  assert.equal(utcDay('2026-12-01T23:59:59-05:00'), '2026-12-02');
  assert.equal(utcDay('nope'), null);
});

test('ruleFor and isSanctioned', () => {
  assert.equal(ruleFor('IL', '2026-12-01').id, 'R3');
  assert.equal(ruleFor(null, '2026-12-01').id, 'R0');
  assert.equal(ruleFor('gb', '2027-01-01').id, 'R2');
  assert.equal(ruleFor('GB', '2026-12-31').id, 'R2');
  for (const cc of ['IR', 'ru', 'KP', 'SY', 'CU', 'LB', 'IQ', 'BY']) assert.equal(isSanctioned(cc), true, cc);
  for (const cc of ['IL', 'US', 'UA', '', null]) assert.equal(isSanctioned(cc), false, String(cc));
});
