// The withdrawal flow shared by api/v1/withdraw.mjs (the form) and api/v1/withdraw-confirm.mjs (the emailed link).
// The leading underscore keeps Vercel from serving it as a function.
//
// 1. The form is always accepted (no login, no matching needed) and acknowledged at once: a receipt email that says
//    only that the declaration was received, what it said and when. The notice time is the form's arrival.
// 2. Verify: email plus license key or order number against Polar (email case-insensitive). On a match: settle().
// 3. No match, no key, or Polar unreachable: email a confirmation link (an AES-GCM token, 7 days). Opening it shows a
//    Confirm button; its POST proves the address, then the customer is found by email in Polar and settle() runs.
// 4. The owner gets a copy of every notice on arrival (notice()): "verified, settling", or "received, unverified
//    (confirmation link sent)" with the link's expiry to diarise, or why it wasn't handled automatically.
// 5. settle() decides with api/_refund_rules.mjs. Money due: refund and revoke. No money due (a monthly renewal, the
//    period used up, a late notice): stop the renewal at period end instead, never revoke. Then the buyer gets the
//    result and the owner a copy. Never on an unverified request. Sanctioned countries, disputes and odd cases go to
//    the owner.
// Answers are the same whatever matched, so the form can't be used to find out which emails or keys exist.
// WITHDRAW_AUTO=off (the kill switch): acknowledge and alert the owner, but no lookups, refunds or revokes.
// Nothing is logged or stored here. IP addresses are only hashed in memory, for the rate limits.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { decide, consentGiven, consentAnswer, isSanctioned, countryCode, utcDay, daysBetween, RULES_VERSION, WINDOW_DAYS, GRACE_DAYS } from './_refund_rules.mjs';

export const APIS = ['https://api.polar.sh', 'https://sandbox-api.polar.sh'];
const VERSION = '2026-10';
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const LINK_DAYS = 7;
// the lookups share this much time; the refund and the revoke get their own, so neither is cut off half-way
const READ_MS = 9_000, WRITE_MS = 10_000, SCRIPT_MS = 10_000, SCRIPT_TRIES = 2, SCRIPT_PAUSE_MS = 400;
// the subscription has ended (revoked, or ran out); one cancelled at period end stays 'active' until then
const ENDED = new Set(['canceled', 'incomplete_expired']);

export const reply = (status, body) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

class PolarError extends Error {}

/** The environment, checked. auto is false when WITHDRAW_AUTO is off or Polar isn't set up. */
export function settings(env = process.env) {
  const api = (env.POLAR_API || APIS[0]).replace(/\/+$/, '');
  const org = (env.POLAR_ORG || '').toLowerCase();
  const polar = Boolean(env.POLAR_TOKEN) && APIS.includes(api) && UUID.test(org);
  const off = /^(off|false|0|no)$/i.test((env.WITHDRAW_AUTO || '').trim());
  const secret = typeof env.WITHDRAW_SECRET === 'string' && env.WITHDRAW_SECRET.length >= 32 ? env.WITHDRAW_SECRET : null;
  return { api, org, token: env.POLAR_TOKEN, polar, auto: polar && !off, why: off ? 'auto_off' : 'not_set_up', secret };
}

// ---- the confirmation link: AES-256-GCM, so it carries nothing readable and can't be forged or altered

const AAD = Buffer.from('harfio-withdraw-link-v1');
const keyOf = secret => createHash('sha256').update('harfio-withdraw-link-v1\0').update(secret).digest();

/** An opaque base64url token for the request (name, email, reference, choice, notice time) and its expiry. */
export function seal(req, secret, now = Date.now()) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyOf(secret), iv);
  cipher.setAAD(AAD);
  const body = JSON.stringify({ v: 1, n: req.name, e: req.email, r: req.ref, m: req.mode, at: req.noticeAt, exp: now + LINK_DAYS * 86_400_000 });
  const ct = Buffer.concat([cipher.update(body, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, ct, cipher.getAuthTag()]).toString('base64url');
}

/** {req, expired} for a genuine token, or null. */
export function unseal(token, secret, now = Date.now()) {
  try {
    const buf = Buffer.from(token, 'base64url');
    if (buf.length < 12 + 16 + 2) return null;
    const decipher = createDecipheriv('aes-256-gcm', keyOf(secret), buf.subarray(0, 12));
    decipher.setAAD(AAD);
    decipher.setAuthTag(buf.subarray(buf.length - 16));
    const p = JSON.parse(Buffer.concat([decipher.update(buf.subarray(12, buf.length - 16)), decipher.final()]).toString('utf8'));
    if (p?.v !== 1 || typeof p.e !== 'string' || typeof p.at !== 'string' || !Number.isFinite(p.exp)) return null;
    return { req: { name: p.n ?? '', email: p.e, ref: p.r ?? '', mode: p.m ?? 'withdraw', noticeAt: p.at }, expired: now > p.exp, expires: new Date(p.exp).toISOString() };
  } catch {
    return null;
  }
}

/** The confirmation link: the token goes in the fragment, which browsers never send to a server or its logs. */
export const linkFor = (origin, token) => `${origin}/withdraw-confirm#t=${token}`;

// ---- Polar

const qs = params => new URLSearchParams(params).toString();
const sameEmail = (a, b) => typeof a === 'string' && typeof b === 'string' && a.trim().toLowerCase() === b.trim().toLowerCase();
const ended = s => Boolean(s?.ended_at) || ENDED.has(s?.status);

/** One call to Polar: {ok, status, json}. Throws only when Polar can't be reached (or the time is up). */
async function call(cfg, path, signal, { method = 'GET', body } = {}) {
  const headers = { authorization: `Bearer ${cfg.token}`, 'polar-version': VERSION, accept: 'application/json' };
  if (body) headers['content-type'] = 'application/json';
  const res = await fetch(`${cfg.api}${path}`, { method, headers, body, signal, redirect: 'error' });
  let json = null;
  try { json = await res.json(); } catch { /* not JSON */ }
  return { ok: res.ok, status: res.status, json };
}

/** A read from Polar: its JSON, or a PolarError. */
async function read(cfg, path, signal) {
  const res = await call(cfg, path, signal);
  if (!res.ok || res.json === null) throw new PolarError();
  return res.json;
}

async function list(cfg, path, signal) {
  const page = await read(cfg, path, signal);
  if (!Array.isArray(page?.items)) throw new PolarError();
  return page;
}

/**
 * Email plus a license key or an order number: {customer, subscriptions} when they match, null when they don't.
 * Throws a PolarError when Polar can't be asked.
 */
export async function matchReference(cfg, email, ref, signal = AbortSignal.timeout(READ_MS)) {
  if (UUID.test(ref)) {   // an order ID (or a license key made without a prefix)
    const found = await call(cfg, `/v1/orders/${ref.toLowerCase()}`, signal);
    if (found.ok && found.json) {
      const order = found.json;
      if (!sameEmail(order.customer?.email, email) || !UUID.test(order.subscription_id ?? '')) return null;
      const sub = await read(cfg, `/v1/subscriptions/${order.subscription_id}`, signal);
      if (sub?.customer_id !== order.customer_id) throw new PolarError();
      return { customer: order.customer, subscriptions: [sub] };
    }
    if (found.status !== 404 && found.status !== 422) throw new PolarError();
  }
  const checked = await call(cfg, '/v1/license-keys/validate', signal, {
    method: 'POST', body: JSON.stringify({ key: ref, organization_id: cfg.org }),
  });
  if (checked.status === 404 || checked.status === 422) return null;   // unknown, revoked, disabled or expired
  if (!checked.ok || !checked.json) throw new PolarError();
  const license = checked.json;
  if (!sameEmail(license.customer?.email, email) || String(license.organization_id).toLowerCase() !== cfg.org
    || !UUID.test(license.id ?? '') || !UUID.test(license.customer_id ?? '')) return null;

  // which subscription granted this key: its benefit grant says so
  let grant = null;
  for (let page = 1, last = 1; page <= Math.min(last, 5) && !grant; page++) {
    const grants = await list(cfg, `/v1/benefit-grants/?${qs({ organization_id: cfg.org, customer_id: license.customer_id, limit: '100', page: String(page) })}`, signal);
    last = grants.pagination?.max_page ?? 1;
    grant = grants.items.find(g => String(g?.properties?.license_key_id ?? '').toLowerCase() === license.id.toLowerCase()) ?? null;
  }
  if (!grant || !UUID.test(grant.subscription_id ?? '')) return { customer: license.customer, subscriptions: [] };
  const sub = await read(cfg, `/v1/subscriptions/${grant.subscription_id}`, signal);
  if (sub?.customer_id !== license.customer_id) throw new PolarError();
  return { customer: license.customer, subscriptions: [sub] };
}

/** After the link: the customer with this email (case-insensitive) and their subscriptions, or null. */
export async function findByEmail(cfg, email, signal = AbortSignal.timeout(READ_MS)) {
  const pick = page => page.items.find(c => sameEmail(c?.email, email) && !c.deleted_at && UUID.test(c.id ?? '')) ?? null;
  let customer = pick(await list(cfg, `/v1/customers/?${qs({ organization_id: cfg.org, email, limit: '10' })}`, signal));
  // Polar's email filter is exact; its documentation doesn't say whether case counts, so search too
  if (!customer) customer = pick(await list(cfg, `/v1/customers/?${qs({ organization_id: cfg.org, query: email, limit: '100' })}`, signal));
  if (!customer) return null;
  const subs = await list(cfg, `/v1/subscriptions/?${qs({ organization_id: cfg.org, customer_id: customer.id, limit: '100' })}`, signal);
  return { customer, subscriptions: subs.items.filter(s => s?.customer_id === customer.id) };
}

/** The subscription's newest paid order (or its newest order, if none is paid), or null. */
async function latestOrder(cfg, subscriptionId, signal) {
  const orders = await list(cfg, `/v1/orders/?${qs({ organization_id: cfg.org, subscription_id: subscriptionId, sorting: '-created_at', limit: '10' })}`, signal);
  const mine = orders.items.filter(o => o && o.subscription_id === subscriptionId && UUID.test(o.id ?? ''));
  return mine.find(o => o.paid === true) ?? mine[0] ?? null;
}

/** The subscription's first order, from the original checkout (billing_reason subscription_create), or null. */
async function firstOrder(cfg, subscriptionId, signal) {
  const orders = await list(cfg, `/v1/orders/?${qs({ organization_id: cfg.org, subscription_id: subscriptionId, sorting: 'created_at', limit: '1' })}`, signal);
  const first = orders.items[0];
  return first?.subscription_id === subscriptionId && first.billing_reason === 'subscription_create' ? first : null;
}

/** Consent: the order, then the subscription, then (only when neither has an answer) the first order. */
async function consentFor(cfg, order, sub, signal) {
  if (consentAnswer(order) !== null || consentAnswer(sub) !== null || order?.billing_reason === 'subscription_create') {
    return consentGiven(order, sub);
  }
  return consentGiven(order, sub, await firstOrder(cfg, sub.id, signal));
}

// no money is due for these, but the buyer asked to end the contract: the renewal is stopped at period end
const STOP_RENEWAL = new Set(['monthly_renewal', 'nothing_to_refund', 'outside_window']);

// subscriptions being settled right now in this instance: a double submit doesn't refund twice
const busy = new Set();

/**
 * Decide and act for a verified buyer. Never throws. Returns the result for the emails:
 *   outcome  refunded | partial (refund made, revoke failed) | refund_failed |
 *            renewal_stopped (no money due; the renewal is stopped, or already was: `until` says when the license
 *            ends, `already` says it was already set) | renewal_failed (no money due; stopping the renewal failed) |
 *            ended (the subscription has already ended) | not_eligible | already_done |
 *            manual (the owner decides) | blocked (sanctioned country: owner only) | in_progress (no email)
 */
export async function settle(cfg, req, customer, subscriptions) {
  const base = { outcome: 'manual', reason: '', amount: 0, tax: null, currency: '', order: '', subscription: '', rule: '',
    basis: '', daysUsed: null, country: countryCode(customer?.billing_address?.country) };
  const signal = AbortSignal.timeout(READ_MS);
  try {
    const subs = subscriptions.filter(s => UUID.test(s?.id ?? ''));
    const live = subs.filter(s => !ended(s));
    if (live.length === 0) {
      if (subs.length === 0) return { ...base, reason: 'no_active_subscription' };
      for (const s of subs.slice(0, 3)) {
        const o = await latestOrder(cfg, s.id, signal);
        if (o && (o.status === 'refunded' || o.status === 'partially_refunded' || o.refunded_amount > 0)) {
          return { ...base, outcome: 'already_done', reason: 'already_refunded', order: o.id, currency: o.currency ?? '', subscription: s.id };
        }
        // ended with a payment so recent that money may be due (say the owner revoked it by hand): the owner decides
        const paidDay = utcDay(o?.created_at), noticeDay = utcDay(req.noticeAt);
        if (o?.paid === true && paidDay && noticeDay && daysBetween(paidDay, noticeDay) <= WINDOW_DAYS + GRACE_DAYS) {
          return { ...base, reason: 'ended_recent_payment', order: o.id, currency: o.currency ?? '', subscription: s.id };
        }
      }
      const last = subs[0];
      return { ...base, outcome: 'ended', reason: 'subscription_ended', subscription: last.id, until: last.ended_at ?? last.ends_at ?? '' };
    }
    if (live.length > 1) return { ...base, reason: 'several_subscriptions' };

    const sub = live[0];
    const order = await latestOrder(cfg, sub.id, signal);
    const country = countryCode(order?.billing_address?.country || sub.customer?.billing_address?.country || customer?.billing_address?.country);
    const info = { ...base, country, subscription: sub.id, order: order?.id ?? '', currency: order?.currency ?? '' };
    if (isSanctioned(country)) return { ...info, outcome: 'blocked', reason: 'sanctioned_country' };
    if (order) {
      const disputes = await list(cfg, `/v1/disputes/?${qs({ organization_id: cfg.org, order_id: order.id })}`, signal);
      if (disputes.items.length > 0) return { ...info, reason: 'disputed' };
    }

    const count = sub.recurring_interval_count ?? 1;
    const interval = count === 1 ? sub.recurring_interval : `${count} ${sub.recurring_interval}`;
    const consent = await consentFor(cfg, order, sub, signal);
    const d = decide({ order, interval, country, notice: req.noticeAt, consent });
    const decided = { ...info, rule: d.ruleId, basis: d.basis ?? '', daysUsed: d.daysUsed, reason: d.reason };
    if (d.reason === 'already_refunded') return { ...decided, outcome: 'already_done' };
    if (!d.eligible && STOP_RENEWAL.has(d.reason)) return { ...decided, ...await stopRenewal(cfg, sub) };
    if (!d.eligible) return { ...decided, outcome: d.owner ? 'manual' : 'not_eligible' };

    if (busy.has(sub.id)) return { ...decided, outcome: 'in_progress' };
    busy.add(sub.id);
    try {
      return { ...decided, ...await refundAndRevoke(cfg, req, sub, order, d) };
    } finally {
      busy.delete(sub.id);
    }
  } catch {
    return { ...base, reason: 'polar_error' };
  }
}

/**
 * No money due, but the buyer asked to end the contract: cancel at period end (PATCH, never a revoke), so the license
 * runs to the end of the period paid for. Already set to cancel: say so. Never throws.
 */
async function stopRenewal(cfg, sub) {
  const until = s => s?.ends_at || s?.current_period_end || '';
  if (sub.cancel_at_period_end === true) return { outcome: 'renewal_stopped', already: true, until: until(sub) };
  const res = await call(cfg, `/v1/subscriptions/${sub.id}`, AbortSignal.timeout(WRITE_MS), {
    method: 'PATCH', body: JSON.stringify({ cancel_at_period_end: true }),
  }).catch(() => null);
  if (res?.ok) return { outcome: 'renewal_stopped', already: false, until: until(res.json) || until(sub) };
  if (res?.status === 403 && res.json?.error === 'AlreadyCanceledSubscription') return { outcome: 'renewal_stopped', already: true, until: until(sub) };
  return { outcome: 'renewal_failed', until: until(sub) };
}

async function refundAndRevoke(cfg, req, sub, order, d) {
  const comment = `Withdrawal via /manage | rule ${d.ruleId} | table ${RULES_VERSION} | notice ${req.noticeAt} | `
    + `${d.daysUsed} days used | ${d.basis} | asked: ${req.mode}`;
  const refund = await call(cfg, '/v1/refunds/', AbortSignal.timeout(WRITE_MS), {
    method: 'POST',
    body: JSON.stringify({
      order_id: order.id, reason: 'customer_request', amount: d.amount, comment,
      metadata: { rule: d.ruleId, rules_version: RULES_VERSION, notice_at: req.noticeAt, basis: d.basis, asked: req.mode },
    }),
  }).catch(() => null);
  const error = refund?.json?.error;
  if (error === 'RefundedAlready' || error === 'RefundPaymentAlreadyRefundedByStripe') return { outcome: 'already_done' };
  // a timeout leaves it unknown whether Polar made the refund: the owner's alert says to check
  if (!refund?.ok || ['failed', 'canceled'].includes(refund.json?.status)) return { outcome: 'refund_failed', amount: d.amount };

  const tax = Number.isInteger(refund.json?.tax_amount) ? refund.json.tax_amount : null;
  const revoke = await call(cfg, `/v1/subscriptions/${sub.id}`, AbortSignal.timeout(WRITE_MS), { method: 'DELETE' }).catch(() => null);
  const revoked = revoke?.ok || (revoke?.status === 403 && revoke.json?.error === 'AlreadyCanceledSubscription');
  return { outcome: revoked ? 'refunded' : 'partial', amount: d.amount, tax };
}

// ---- the emails, through the owner's Apps Script (sheet/withdrawal-email.gs.txt)

/**
 * Asks the Apps Script to send one email kind: receipt, link, result (buyer + owner copy) or alert (owner only).
 * Tries twice. True when the script answered 'ok'.
 */
export async function script(kind, data) {
  const url = process.env.REPORT_SCRIPT_URL, secret = process.env.REPORT_SECRET;
  if (!url || !secret) return false;
  for (let attempt = 1; attempt <= SCRIPT_TRIES; attempt++) {
    try {
      // Apps Script answers with a redirect to the result; following it (as a GET) is what Google expects
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ secret, type: 'withdrawal', kind, data }),
        redirect: 'follow',
        signal: AbortSignal.timeout(SCRIPT_MS),
      });
      const answer = res.ok ? (await res.text()).trim() : '';
      if (answer === 'ok') return true;
      if (answer === 'full' || answer === 'bad' || answer === 'no') return false;   // a refusal: trying again won't help
    } catch { /* try again */ }
    if (attempt < SCRIPT_TRIES) await new Promise(r => setTimeout(r, SCRIPT_PAUSE_MS));
  }
  return false;
}

/** The buyer's result and the owner's copy (or, for a blocked country, only the owner's alert). */
export async function report(req, result) {
  if (result.outcome === 'in_progress') return true;   // the request already running sends them
  const data = { ...req, ...result, rulesVersion: RULES_VERSION };
  const kind = result.outcome === 'blocked' ? 'alert' : 'result';
  if (await script(kind, data)) return true;
  if (kind === 'result') await script('alert', { ...data, failed: 'result email' });
  return false;
}

/** The owner's alert for a request nobody acts on automatically. */
export const alert = (req, outcome, reason, extra = {}) => script('alert', { ...req, outcome, reason, rulesVersion: RULES_VERSION, ...extra });

/**
 * The owner's copy of a notice on arrival (an alert-kind email): name, email, reference, choice and notice time, and
 *   status  'verified' (matched; settling, the result follows) | 'unverified' (confirmation link sent; `expires` is
 *           the date to diarise: a notice in time counts even if never confirmed) | 'manual' (not handled
 *           automatically; `reason` says why).
 * `failed` names an email to the buyer that didn't go out (the receipt).
 */
export const notice = (req, status, extra = {}) => script('alert', { ...req, outcome: 'notice', status, rulesVersion: RULES_VERSION, ...extra });

// ---- rate limits, per instance

export function limiter(windowMs, perAddress, perInstance) {
  const salt = randomBytes(16);
  let hits = new Map(), all = [];
  return {
    allow(request, now = Date.now()) {
      const address = (request.headers.get('x-forwarded-for') || '').split(',')[0].trim();
      const key = createHash('sha256').update(salt).update(address).digest('base64url');
      const recent = (hits.get(key) || []).filter(t => now - t < windowMs);
      all = all.filter(t => now - t < windowMs);
      if (recent.length >= perAddress || all.length >= perInstance) { hits.set(key, recent); return false; }
      recent.push(now); all.push(now); hits.set(key, recent);
      if (hits.size > 10_000) for (const [k, ts] of hits) if (!ts.some(t => now - t < windowMs)) hits.delete(k);
      return true;
    },
    reset() { hits = new Map(); all = []; },
  };
}

/** For tests only. */
export function resetBusy() { busy.clear(); }
