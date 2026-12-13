// The automatic-refund rules (table v2, 2026-12-10) and decide(): may this payment be refunded, and how much?
// Spec: ~/Personal/harfio/legal/memos/reverse-ai-subscription-rules-by-market.md, "Automatic refunds: rules table".
// Not legal advice; counsel should read the table before the first EU, UK or Israeli sale.
// Pure: no I/O, no clock (the caller passes the notice time). The leading underscore keeps Vercel from serving it.
//
// Common mechanics
// - Base = the net amount actually paid for that payment (Polar's order.net_amount: after discounts, without tax).
//   Polar refunds the matching tax by itself.
// - Pro rata = round(base × (1 − days used ÷ period days)); 30 days for monthly, 365 for yearly; never more than base.
// - Days used = UTC calendar days from the payment date to the notice date (same day = 0). For a withdrawal it is
//   capped at 14.
// - The notice time is when the buyer submitted the form, not when it was processed.
// - In time = day 0 to 14, plus all of UTC day 15 (time zones). The local full-refund windows of R4 get the same
//   one-day margin.
// - No checkout consent (consentGiven() isn't true): a withdrawal inside its window (R0, R1, R2, R3a, R4) is refunded
//   in FULL, in every country. Israel's "end now" (R3b) is always pro rata, consent or not: the buyer owes for the
//   service already supplied.
// - One refund per payment. A portal cancel is never a withdrawal. A refund also ends the subscription (the caller
//   revokes it).

export const RULES_VERSION = '2026-12-10-v2';

/** Days in a period, for pro rata. */
export const PERIOD_DAYS = { month: 30, year: 365 };

/** The checkout's required consent checkbox, by plan (custom fields, stored under custom_field_data by slug). */
export const CONSENT_FIELDS = { month: 'consent-monthly', year: 'consent-yearly' };

/** The withdrawal window in days, and the extra UTC day that is still in time. */
export const WINDOW_DAYS = 14, GRACE_DAYS = 1;

/** EU 27 plus Iceland, Liechtenstein and Norway (ISO 3166-1 alpha-2, as Polar writes billing_address.country). */
export const EU_EEA = ['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV',
  'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'IS', 'LI', 'NO'];

/**
 * Billing countries we never act on automatically: refuse, alert the owner. Polar's excluded countries (CU, IR, KP,
 * RU, SY), the enemy states of Israel's Trading with the Enemy Ordinance (IR, IQ, SY, LB), and Belarus. Crimea, DNR
 * and LNR can't be told apart from UA by country code: the owner handles those by hand.
 */
export const SANCTIONED = ['CU', 'IR', 'KP', 'RU', 'SY', 'IQ', 'LB', 'BY'];

/**
 * The table. A rule names only what differs from the default. Fields:
 *   id          goes into the refund's comment and metadata, and into the owner's alert.
 *   countries   billing countries it covers (the default covers all others).
 *   from        'YYYY-MM-DD': covers payments made on or after this UTC date.  before: payments made before it.
 *   renewals    which renewals a withdrawal covers, by plan; the first payment is always covered.
 *   fullWithin  days after the payment in which a withdrawal gets the FULL amount (a local cooling-off), plus the
 *               same one UTC day of margin as the 14-day window; then pro rata.
 *   full        true: every in-time withdrawal gets the full amount.
 *   endNow      true: the buyer may also "end now" on any day, for any paid period, and gets the unused part back
 *               (pro rata on the current period, no 14-day cap). The ids get 'a' (withdrawal) or 'b' (end now).
 */
export const RULES = {
  default: { id: 'R0', renewals: { month: false, year: true }, fullWithin: 0, full: false, endNow: false },
  countries: [
    { id: 'R1', countries: EU_EEA, full: true },        // our policy (v2, 2026-12-10); the law allows pro rata with consent
    { id: 'R2', countries: ['GB'], full: true },        // the same, before and after 1 Jan 2027
    { id: 'R3', countries: ['IL'], endNow: true },                         // the s.14ה(ב) fee is allowed but waived
    { id: 'R4-BR', countries: ['BR'], fullWithin: 7 },
    { id: 'R4-AR', countries: ['AR'], fullWithin: 10 },
    { id: 'R4-MX', countries: ['MX'], fullWithin: 7 },                       // the law says 5 business days
    { id: 'R4-KR', countries: ['KR'], fullWithin: 7 },
  ],
};

const DAY_MS = 86_400_000;
const PAID = new Set(['paid', 'partially_refunded', 'refunded']);

/** An ISO country code in upper case, or ''. */
export const countryCode = c => (typeof c === 'string' ? c.trim().toUpperCase() : '');

/** True when the owner must handle this billing country by hand. */
export const isSanctioned = country => SANCTIONED.includes(countryCode(country));

/** The rule for a payment made on `paidDay` ('YYYY-MM-DD') by a buyer billed in `country`. */
export function ruleFor(country, paidDay, rules = RULES) {
  const cc = countryCode(country);
  const hit = rules.countries.find(r => r.countries.includes(cc) && (!r.from || paidDay >= r.from) && (!r.before || paidDay < r.before));
  return hit ? { ...rules.default, ...hit, renewals: { ...rules.default.renewals, ...hit.renewals } } : rules.default;
}

/** The consent answer stored on one Polar object (order or subscription): true, false, or null when it has none. */
export function consentAnswer(record) {
  const data = record?.custom_field_data;
  if (!data || typeof data !== 'object') return null;
  const answers = Object.values(CONSENT_FIELDS).map(slug => data[slug]).filter(v => typeof v === 'boolean');
  return answers.length === 0 ? null : answers.includes(true);
}

/**
 * True only when the checkout's consent checkbox was ticked. Read in this order, the first that has an answer decides:
 * the order itself, then its subscription, then the subscription's FIRST order (billing_reason subscription_create),
 * because the box is ticked once, at the original checkout. None has an answer: false (the "no consent" rule).
 */
export function consentGiven(order, subscription, firstOrder) {
  for (const record of [order, subscription, firstOrder]) {
    const answer = consentAnswer(record);
    if (answer !== null) return answer;
  }
  return false;
}

/** 'YYYY-MM-DD' in UTC, or null for a date that doesn't parse. */
export function utcDay(value) {
  const t = value instanceof Date ? value.getTime() : Date.parse(value ?? '');
  return Number.isNaN(t) ? null : new Date(t).toISOString().slice(0, 10);
}

/** Calendar days in UTC from `from` to `to` (both 'YYYY-MM-DD'); the same day is 0. */
export function daysBetween(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/**
 * May this payment be refunded, and for how much?
 *   order     Polar's Order: created_at, paid, status, billing_reason, net_amount, refunded_amount, refundable_amount.
 *   interval  the plan: 'month' or 'year' (anything else isn't covered).
 *   country   the buyer's billing country (ISO alpha-2), or null.
 *   notice    when the buyer submitted the form: a Date or an ISO string.
 *   consent   true only if the checkout's consent checkbox was ticked (consentGiven()).
 * The buyer's choice ("withdraw" or "end now") doesn't change the answer: in Israel the better of the two applies
 * (R3a when the payment is a withdrawable one and in time, else R3b); elsewhere "end now" is read as a withdrawal.
 * R3a is never less than R3b: inside the window both count the same days, and only R3a has the no-consent full refund.
 * Returns { eligible, amount, basis, reason, ruleId, daysUsed, owner }:
 *   amount   cents, net of tax; 0 when not eligible.
 *   basis    'pro_rata' | 'full_rule' | 'full_local_window' | 'full_no_consent' (eligible only).
 *   reason   'in_time' | 'end_now' (eligible); 'not_paid', 'already_refunded', 'monthly_renewal', 'not_covered',
 *            'outside_window', 'nothing_to_refund' (not).
 *   owner    true when the owner should decide by hand (late withdrawal, payment kind not covered).
 */
export function decide({ order, interval, country = null, notice, consent = false }, rules = RULES) {
  const paidDay = utcDay(order?.created_at), noticeDay = utcDay(notice);
  const rule = ruleFor(country, paidDay ?? '', rules);
  const no = (reason, ruleId = rule.id, daysUsed = null) =>
    ({ eligible: false, amount: 0, basis: null, reason, ruleId, daysUsed, owner: reason === 'outside_window' || reason === 'not_covered' });

  const base = order?.net_amount;
  if (!order || !paidDay || !noticeDay || order.paid !== true || !PAID.has(order.status) || !Number.isInteger(base) || base <= 0) {
    return no('not_paid');
  }
  if (order.status !== 'paid' || (Number.isInteger(order.refunded_amount) && order.refunded_amount > 0)) return no('already_refunded');

  const period = PERIOD_DAYS[interval];
  const kind = order.billing_reason === 'subscription_create' ? 'first'
    : order.billing_reason === 'subscription_cycle' ? 'renewal' : 'other';
  const days = Math.max(0, daysBetween(paidDay, noticeDay));   // a clock a little behind Polar's is day 0
  const refundable = Number.isInteger(order.refundable_amount) ? order.refundable_amount : base;
  const pay = (amount, basis, reason, ruleId, daysUsed) => {
    const capped = Math.min(Math.max(0, amount), base, refundable);
    return capped > 0
      ? { eligible: true, amount: capped, basis, reason, ruleId, daysUsed, owner: false }
      : no('nothing_to_refund', ruleId, daysUsed);
  };
  const proRata = used => Math.round(base * (period - used) / period);

  // the withdrawal (R0, R1, R2, R3a, R4)
  const covered = period && (kind === 'first' || (kind === 'renewal' && rule.renewals[interval]));
  const inTime = days <= WINDOW_DAYS + GRACE_DAYS;
  const withdrawId = rule.endNow ? `${rule.id}a` : rule.id;
  if (covered && inTime) {
    const used = Math.min(days, WINDOW_DAYS);
    if (consent !== true) return pay(base, 'full_no_consent', 'in_time', withdrawId, used);
    if (rule.full) return pay(base, 'full_rule', 'in_time', withdrawId, used);
    if (rule.fullWithin > 0 && days <= rule.fullWithin + GRACE_DAYS) return pay(base, 'full_local_window', 'in_time', withdrawId, used);
    return pay(proRata(used), 'pro_rata', 'in_time', withdrawId, used);
  }

  // Israel: end now, any paid period, any day (R3b). Always pro rata, consent or not.
  if (rule.endNow && period && kind !== 'other') return pay(proRata(days), 'pro_rata', 'end_now', `${rule.id}b`, days);

  if (!period || kind === 'other') return no('not_covered', withdrawId);
  if (!covered) return no(kind === 'renewal' && interval === 'month' ? 'monthly_renewal' : 'not_covered', withdrawId);
  return no('outside_window', withdrawId, days);
}
