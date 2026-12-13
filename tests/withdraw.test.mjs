// node --test tests/   (no dependencies; Polar and the Apps Script are faked)
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { POST, parse, check, resetLimits } from '../api/v1/withdraw.mjs';
import * as confirmApi from '../api/v1/withdraw-confirm.mjs';
import { seal, unseal, linkFor, resetBusy } from '../api/_withdraw.mjs';

const ORG = 'db561dff-6044-4121-a7a4-c012b264a0a6';
const KEY_ID = '11111111-1111-4111-8111-111111111111';
const CUSTOMER = '22222222-2222-4222-8222-222222222222';
const SUB = '33333333-3333-4333-8333-333333333333';
const ORDER = '44444444-4444-4444-8444-444444444444';
const KEY = 'HARFIO-1C285B2D-6CE6-4BC7-B8BE-ADB6A7E304DA';
const SECRET = 'x'.repeat(48);
const SCRIPT = 'https://script.example/exec';
const DAY = 86_400_000;
const ago = days => new Date(Date.now() - days * DAY).toISOString();

let calls, polar, scriptAnswer;

// the buyer, as Polar knows them
const customer = (over = {}) => ({ id: CUSTOMER, email: 'buyer@example.com', billing_address: { country: 'US' }, deleted_at: null, ...over });
// their first payment, $2 a month, 13 days ago, with the checkout consent ticked
const order = (over = {}) => ({
  id: ORDER, subscription_id: SUB, customer_id: CUSTOMER, customer: customer(), created_at: ago(13), paid: true, status: 'paid',
  billing_reason: 'subscription_create', net_amount: 200, tax_amount: 34, refunded_amount: 0, refundable_amount: 200,
  currency: 'usd', billing_address: { country: 'US' }, custom_field_data: { 'consent-monthly': true }, ...over,
});
const PERIOD_END = new Date(Date.now() + 17 * DAY).toISOString();
const subscription = (over = {}) => ({
  id: SUB, customer_id: CUSTOMER, status: 'active', recurring_interval: 'month', recurring_interval_count: 1,
  current_period_start: ago(13), current_period_end: PERIOD_END, cancel_at_period_end: false, ends_at: null,
  ended_at: null, custom_field_data: { 'consent-monthly': true }, ...over,
});

// Polar's answers by step; a test replaces one to change what Polar says
const answers = () => ({
  orderById: () => Response.json({ error: 'ResourceNotFound' }, { status: 404 }),
  validate: () => Response.json({ id: KEY_ID, organization_id: ORG, customer_id: CUSTOMER, key: KEY, status: 'granted', customer: customer() }),
  grants: () => Response.json({
    items: [
      { subscription_id: '66666666-6666-4666-8666-666666666666', properties: { license_key_id: '77777777-7777-4777-8777-777777777777' } },
      { subscription_id: SUB, properties: { license_key_id: KEY_ID, display_key: '****-E304DA' } },
    ],
    pagination: { total_count: 2, max_page: 1 },
  }),
  subscription: () => Response.json(subscription()),
  subscriptions: () => Response.json({ items: [subscription()], pagination: { total_count: 1, max_page: 1 } }),
  orders: () => Response.json({ items: [order()], pagination: { total_count: 1, max_page: 1 } }),
  // the oldest order (sorting=created_at): the original checkout
  firstOrder: () => Response.json({ items: [order({ id: '88888888-8888-4888-8888-888888888888', created_at: ago(400) })], pagination: { total_count: 1, max_page: 1 } }),
  disputes: () => Response.json({ items: [], pagination: { total_count: 0, max_page: 1 } }),
  customersByEmail: () => Response.json({ items: [customer()], pagination: { total_count: 1, max_page: 1 } }),
  customersByQuery: () => Response.json({ items: [], pagination: { total_count: 0, max_page: 1 } }),
  refund: () => Response.json({ id: 'r1', status: 'pending', amount: 113, tax_amount: 19, currency: 'usd' }, { status: 201 }),
  revoke: () => Response.json(subscription({ status: 'canceled', ended_at: new Date().toISOString() })),
  cancel: () => Response.json(subscription({ cancel_at_period_end: true, ends_at: PERIOD_END, canceled_at: new Date().toISOString() })),
});

beforeEach(() => {
  resetLimits(); confirmApi.resetLimits(); resetBusy();
  Object.assign(process.env, { POLAR_TOKEN: 'polar_oat_org', POLAR_ORG: ORG, REPORT_SCRIPT_URL: SCRIPT, REPORT_SECRET: 's3cret', WITHDRAW_SECRET: SECRET });
  delete process.env.POLAR_API; delete process.env.WITHDRAW_AUTO;
  calls = []; polar = answers(); scriptAnswer = () => new Response('ok');
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (String(url) === SCRIPT) return scriptAnswer(JSON.parse(init.body));
    const u = new URL(url), method = init.method || 'GET', p = u.pathname;
    if (method === 'GET' && p === `/v1/orders/${ORDER}`) return polar.orderById();
    if (method === 'POST' && p === '/v1/license-keys/validate') return polar.validate();
    if (method === 'GET' && p === '/v1/benefit-grants/') return polar.grants();
    if (method === 'GET' && p === `/v1/subscriptions/${SUB}`) return polar.subscription();
    if (method === 'GET' && p === '/v1/subscriptions/') return polar.subscriptions();
    if (method === 'GET' && p === '/v1/orders/') return u.searchParams.get('sorting') === 'created_at' ? polar.firstOrder() : polar.orders();
    if (method === 'GET' && p === '/v1/disputes/') return polar.disputes();
    if (method === 'GET' && p === '/v1/customers/') return u.searchParams.has('email') ? polar.customersByEmail() : polar.customersByQuery();
    if (method === 'POST' && p === '/v1/refunds/') return polar.refund();
    if (method === 'DELETE' && p === `/v1/subscriptions/${SUB}`) return polar.revoke();
    if (method === 'PATCH' && p === `/v1/subscriptions/${SUB}`) return polar.cancel(JSON.parse(init.body));
    throw new Error(`unexpected ${method} ${url}`);
  };
});

const form = { name: 'Dana Buyer', email: 'Buyer@Example.com', ref: KEY, mode: 'withdraw' };
const withdraw = (body = form, ip = '1.2.3.4') =>
  POST(new Request('https://reverseai.vercel.app/api/v1/withdraw', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }));
const confirm = (token, ip = '1.2.3.4') =>
  confirmApi.POST(new Request('https://reverseai.vercel.app/api/v1/withdraw-confirm', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify({ token }),
  }));
const json = async res => JSON.parse(await res.text());
const polarCalls = () => calls.filter(c => c.url !== SCRIPT);
const step = (method, path) => polarCalls().find(c => (c.init.method || 'GET') === method && new URL(c.url).pathname === path);
const writes = () => polarCalls().filter(c => ['POST', 'DELETE', 'PATCH'].includes(c.init.method) && !c.url.endsWith('/validate'));
const emails = () => calls.filter(c => c.url === SCRIPT).map(c => JSON.parse(c.init.body));
const email = kind => emails().find(e => e.kind === kind);
const kinds = () => emails().map(e => e.kind);
// the owner's copy of the notice on arrival, and the other owner alerts
const copy = () => emails().find(e => e.kind === 'alert' && e.data.outcome === 'notice')?.data;
const ownerAlert = () => emails().find(e => e.kind === 'alert' && e.data.outcome !== 'notice')?.data;
const forms = (fields, ip = '1.2.3.4') =>
  POST(new Request('https://reverseai.vercel.app/api/v1/withdraw', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': ip },
    body: typeof fields === 'string' ? fields : new URLSearchParams(fields).toString(),
  }));

// ---- the form

test('a match by license key: receipt first, then refund, revoke, and the result with the owner\'s copy', async () => {
  const res = await withdraw();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const body = await json(res);
  assert.deepEqual(Object.keys(body).sort(), ['emailed', 'receivedAt', 'status', 'submitted']);
  assert.equal(body.status, 'received');
  assert.deepEqual(body.submitted, { name: 'Dana Buyer', email: 'buyer@example.com', ref: KEY, mode: 'withdraw' });
  assert.equal(body.emailed, true);

  assert.deepEqual(kinds(), ['receipt', 'alert', 'result']);
  assert.deepEqual(copy(), { name: 'Dana Buyer', email: 'buyer@example.com', ref: KEY, mode: 'withdraw', noticeAt: body.receivedAt,
    outcome: 'notice', status: 'verified', rulesVersion: '2026-12-10-v2' });
  const receipt = email('receipt');
  assert.equal(receipt.secret, 's3cret');
  assert.equal(receipt.type, 'withdrawal');
  assert.deepEqual(receipt.data, { name: 'Dana Buyer', email: 'buyer@example.com', ref: KEY, mode: 'withdraw', noticeAt: body.receivedAt });

  assert.deepEqual(polarCalls().map(c => `${c.init.method || 'GET'} ${new URL(c.url).pathname}`), [
    'POST /v1/license-keys/validate', 'GET /v1/benefit-grants/', `GET /v1/subscriptions/${SUB}`, 'GET /v1/orders/',
    'GET /v1/disputes/', 'POST /v1/refunds/', `DELETE /v1/subscriptions/${SUB}`,
  ]);
  for (const c of polarCalls()) {
    assert.ok(c.url.startsWith('https://api.polar.sh/v1/'), c.url);
    assert.equal(c.init.headers.authorization, 'Bearer polar_oat_org');
    assert.equal(c.init.headers['polar-version'], '2026-10');
  }
  assert.deepEqual(JSON.parse(step('POST', '/v1/license-keys/validate').init.body), { key: KEY, organization_id: ORG });
  assert.equal(new URL(step('GET', '/v1/disputes/').url).searchParams.get('order_id'), ORDER);

  const refund = JSON.parse(step('POST', '/v1/refunds/').init.body);
  assert.equal(refund.order_id, ORDER);
  assert.equal(refund.reason, 'customer_request');
  assert.equal(refund.amount, 113);
  for (const part of ['rule R0', 'table 2026-12-10-v2', `notice ${body.receivedAt}`, '13 days used', 'pro_rata']) assert.ok(refund.comment.includes(part), part);
  assert.deepEqual(refund.metadata, { rule: 'R0', rules_version: '2026-12-10-v2', notice_at: body.receivedAt, basis: 'pro_rata', asked: 'withdraw' });
  assert.equal(refund.revoke_benefits, undefined);   // Polar refuses it on subscription orders

  const result = email('result').data;
  assert.equal(result.outcome, 'refunded');
  assert.equal(result.amount, 113);
  assert.equal(result.tax, 19);
  assert.equal(result.currency, 'usd');
  assert.equal(result.rule, 'R0');
  assert.equal(result.rulesVersion, '2026-12-10-v2');
  assert.equal(result.noticeAt, body.receivedAt);
});

test('the receipt says only what was received and when: no amount, outcome or validity', async () => {
  await withdraw();
  assert.deepEqual(Object.keys(email('receipt').data).sort(), ['email', 'mode', 'name', 'noticeAt', 'ref']);
});

test('the answer is the same whatever matched: match, wrong email, unknown key, no key, Polar down', async () => {
  const shapes = [];
  const cases = [
    () => withdraw(),
    () => withdraw({ ...form, email: 'someone.else@example.com' }),
    () => { polar.validate = () => Response.json({ error: 'ResourceNotFound' }, { status: 404 }); return withdraw(); },
    () => withdraw({ ...form, ref: '' }),
    () => { polar.validate = () => { throw new TypeError('fetch failed'); }; return withdraw(); },
  ];
  for (const run of cases) {
    resetLimits(); polar = answers(); calls = [];
    const res = await run();
    assert.equal(res.status, 200);
    const body = await json(res);
    delete body.receivedAt; delete body.submitted;
    shapes.push(JSON.stringify(body));
  }
  assert.equal(new Set(shapes).size, 1);
  assert.equal(shapes[0], JSON.stringify({ status: 'received', emailed: true }));
});

test('a match by order number', async () => {
  polar.orderById = () => Response.json(order());
  await withdraw({ ...form, ref: ORDER.toUpperCase() });
  assert.ok(step('GET', `/v1/orders/${ORDER}`));
  assert.equal(step('POST', '/v1/license-keys/validate'), undefined);
  assert.equal(email('result').data.outcome, 'refunded');
});

test('an order number with another email: no match, a confirmation link instead', async () => {
  polar.orderById = () => Response.json(order({ customer: customer({ email: 'other@example.com' }) }));
  await withdraw({ ...form, ref: ORDER });
  assert.deepEqual(writes(), []);
  assert.deepEqual(kinds(), ['receipt', 'link', 'alert']);
  assert.deepEqual([copy().status, copy().reason], ['unverified', 'no_match']);
});

test('no match: nothing changes; the address given gets a confirmation link carrying no readable data', async () => {
  const body = await json(await withdraw({ ...form, email: 'someone.else@example.com' }));
  assert.deepEqual(writes(), []);
  assert.deepEqual(kinds(), ['receipt', 'link', 'alert']);
  const link = email('link').data;
  // the owner's copy: unverified, with the date to diarise
  assert.deepEqual(copy(), { name: 'Dana Buyer', email: 'someone.else@example.com', ref: KEY, mode: 'withdraw', noticeAt: body.receivedAt,
    outcome: 'notice', status: 'unverified', reason: 'no_match', expires: link.expires, rulesVersion: '2026-12-10-v2' });
  assert.equal(link.email, 'someone.else@example.com');
  assert.ok(link.link.startsWith('https://reverseai.vercel.app/withdraw-confirm#t='), link.link);
  const token = link.link.split('#t=')[1];
  for (const secret of ['someone', 'example', 'Dana', KEY]) assert.ok(!token.includes(secret), secret);
  const opened = unseal(token, SECRET);
  assert.equal(opened.expired, false);
  assert.deepEqual(opened.req, { name: 'Dana Buyer', email: 'someone.else@example.com', ref: KEY, mode: 'withdraw', noticeAt: body.receivedAt });
  assert.ok(Date.parse(link.expires) - Date.now() > 6.9 * DAY);
});

test('no key or order number: no Polar call at all, a confirmation link', async () => {
  await withdraw({ name: 'Dana Buyer', email: 'buyer@example.com' });
  assert.deepEqual(polarCalls(), []);
  assert.deepEqual(kinds(), ['receipt', 'link', 'alert']);
  assert.deepEqual([copy().status, copy().reason, copy().ref], ['unverified', 'no_reference', '']);
});

test('Polar unreachable while matching: the link instead, and the owner is told', async () => {
  polar.validate = () => Response.json({ detail: 'Server error' }, { status: 500 });
  await withdraw();
  assert.deepEqual(writes(), []);
  assert.deepEqual(kinds(), ['receipt', 'link', 'alert']);
  assert.deepEqual([copy().status, copy().reason], ['unverified', 'polar_unreachable']);
});

test('kill switch WITHDRAW_AUTO=off: receipt and owner alert, no Polar call, no refund', async () => {
  for (const off of ['off', 'OFF', 'false', '0']) {
    calls = []; resetLimits(); process.env.WITHDRAW_AUTO = off;
    const body = await json(await withdraw());
    assert.equal(body.status, 'received');
    assert.deepEqual(polarCalls(), []);
    assert.deepEqual(kinds(), ['receipt', 'alert']);
    assert.deepEqual([copy().status, copy().reason, copy().name, copy().mode], ['manual', 'auto_off', 'Dana Buyer', 'withdraw']);
    assert.equal(writes().length, 0);   // no PATCH either
  }
});

test('Polar not set up (no token, bad org or a foreign POLAR_API): handled by hand, no Polar call', async () => {
  for (const env of [{ POLAR_TOKEN: undefined }, { POLAR_ORG: 'nope' }, { POLAR_API: 'https://evil.example' }]) {
    calls = []; resetLimits();
    Object.assign(process.env, { POLAR_TOKEN: 'polar_oat_org', POLAR_ORG: ORG }); delete process.env.POLAR_API;
    for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    assert.equal((await withdraw()).status, 200);
    assert.deepEqual(polarCalls(), []);
    assert.equal(email('alert').data.reason, 'not_set_up', JSON.stringify(env));
  }
});

test('no WITHDRAW_SECRET: no link can be made, the owner handles it', async () => {
  delete process.env.WITHDRAW_SECRET;
  await withdraw({ ...form, ref: '' });
  assert.deepEqual(kinds(), ['receipt', 'alert']);
  assert.equal(email('alert').data.reason, 'no_link_secret');
});

test('a sanctioned billing country: nothing done, only the owner is alerted', async () => {
  polar.orders = () => Response.json({ items: [order({ billing_address: { country: 'IR' } })] });
  await withdraw();
  assert.deepEqual(writes(), []);
  assert.deepEqual(kinds(), ['receipt', 'alert', 'alert']);
  assert.equal(copy().status, 'verified');
  assert.deepEqual([ownerAlert().outcome, ownerAlert().reason], ['blocked', 'sanctioned_country']);
});

test('a disputed order goes to the owner, no refund', async () => {
  polar.disputes = () => Response.json({ items: [{ id: 'd1', status: 'early_warning', order_id: ORDER }] });
  await withdraw();
  assert.deepEqual(writes(), []);
  assert.deepEqual([email('result').data.outcome, email('result').data.reason], ['manual', 'disputed']);
});

test('late (day 20): no refund; the renewal is stopped at period end, never revoked; the owner gets the copy', async () => {
  polar.orders = () => Response.json({ items: [order({ created_at: ago(20) })] });
  await withdraw();
  assert.deepEqual(writes().map(c => c.init.method), ['PATCH']);
  assert.deepEqual(JSON.parse(step('PATCH', `/v1/subscriptions/${SUB}`).init.body), { cancel_at_period_end: true });
  const r = email('result').data;
  assert.deepEqual([r.outcome, r.reason, r.daysUsed, r.already, r.until], ['renewal_stopped', 'outside_window', 20, false, PERIOD_END]);
});

test('a monthly renewal outside Israel: no refund; the renewal is stopped at period end', async () => {
  polar.orders = () => Response.json({ items: [order({ billing_reason: 'subscription_cycle', created_at: ago(2) })] });
  await withdraw();
  assert.deepEqual(writes().map(c => c.init.method), ['PATCH']);
  assert.equal(step('DELETE', `/v1/subscriptions/${SUB}`), undefined);
  assert.equal(step('POST', '/v1/refunds/'), undefined);
  const r = email('result').data;
  assert.deepEqual([r.outcome, r.reason, r.until], ['renewal_stopped', 'monthly_renewal', PERIOD_END]);
});

test('no money due and the renewal already stopped: no PATCH, the result says so', async () => {
  polar.subscription = () => Response.json(subscription({ cancel_at_period_end: true, ends_at: PERIOD_END }));
  polar.orders = () => Response.json({ items: [order({ billing_reason: 'subscription_cycle', created_at: ago(2) })] });
  await withdraw();
  assert.deepEqual(writes(), []);
  const r = email('result').data;
  assert.deepEqual([r.outcome, r.already, r.until], ['renewal_stopped', true, PERIOD_END]);
  // Polar says it is already cancelling (a race with the portal): the same
  calls = []; resetLimits(); polar = answers();
  polar.orders = () => Response.json({ items: [order({ billing_reason: 'subscription_cycle', created_at: ago(2) })] });
  polar.cancel = () => Response.json({ error: 'AlreadyCanceledSubscription' }, { status: 403 });
  await withdraw();
  assert.deepEqual([email('result').data.outcome, email('result').data.already], ['renewal_stopped', true]);
});

test('stopping the renewal fails: renewal_failed, never a revoke, the owner is told by the copy', async () => {
  for (const cancel of [() => Response.json({ error: 'SubscriptionLocked' }, { status: 409 }), () => Response.json({ detail: 'x' }, { status: 500 }),
    () => { throw new TypeError('fetch failed'); }]) {
    calls = []; resetLimits(); polar.cancel = cancel;
    polar.orders = () => Response.json({ items: [order({ billing_reason: 'subscription_cycle', created_at: ago(2) })] });
    await withdraw();
    assert.equal(step('DELETE', `/v1/subscriptions/${SUB}`), undefined);
    const r = email('result').data;
    assert.deepEqual([r.outcome, r.reason, r.until], ['renewal_failed', 'monthly_renewal', PERIOD_END]);
  }
});

test('Israel, the period used up (day 35 of a monthly plan): nothing to refund; the renewal is stopped', async () => {
  polar.orders = () => Response.json({ items: [order({ created_at: ago(35), billing_address: { country: 'IL' } })] });
  await withdraw({ ...form, mode: 'end_now' });
  assert.deepEqual(writes().map(c => c.init.method), ['PATCH']);
  assert.deepEqual([email('result').data.outcome, email('result').data.reason, email('result').data.rule], ['renewal_stopped', 'nothing_to_refund', 'R3b']);
});

test('Israel, end now on day 200 of a yearly plan: 452 back under R3b, subscription revoked', async () => {
  polar.subscription = () => Response.json(subscription({ recurring_interval: 'year', custom_field_data: { 'consent-yearly': true } }));
  polar.orders = () => Response.json({ items: [order({ created_at: ago(200), net_amount: 1000, refundable_amount: 1000,
    billing_address: { country: 'IL' }, custom_field_data: { 'consent-yearly': true } })] });
  await withdraw({ ...form, mode: 'end_now' });
  const refund = JSON.parse(step('POST', '/v1/refunds/').init.body);
  assert.equal(refund.amount, 452);
  assert.equal(refund.metadata.rule, 'R3b');
  assert.equal(refund.metadata.asked, 'end_now');
  assert.ok(step('DELETE', `/v1/subscriptions/${SUB}`));
  assert.equal(email('result').data.rule, 'R3b');
});

test('"end now" from outside Israel is read as a withdrawal under the buyer\'s own rule', async () => {
  polar.orders = () => Response.json({ items: [order({ created_at: ago(40) })] });
  await withdraw({ ...form, mode: 'end_now' });
  assert.deepEqual(writes().map(c => c.init.method), ['PATCH']);
  assert.deepEqual([email('result').data.outcome, email('result').data.reason], ['renewal_stopped', 'outside_window']);
});

test('no consent ticked at checkout (old link): full refund', async () => {
  polar.subscription = () => Response.json(subscription({ custom_field_data: {} }));
  polar.orders = () => Response.json({ items: [order({ custom_field_data: {} })] });
  await withdraw();
  assert.equal(JSON.parse(step('POST', '/v1/refunds/').init.body).amount, 200);
  assert.equal(email('result').data.basis, 'full_no_consent');
  // the order is the first order itself: no need to look it up
  assert.equal(polarCalls().filter(c => new URL(c.url).searchParams.get('sorting') === 'created_at').length, 0);
});

test('consent: order, then subscription, then the subscription\'s first order', async () => {
  // a yearly renewal: the renewal order and the subscription lack the answer, the original checkout has it
  const renewal = order({ billing_reason: 'subscription_cycle', created_at: ago(13), net_amount: 1000, refundable_amount: 1000, custom_field_data: {} });
  polar.subscription = () => Response.json(subscription({ recurring_interval: 'year', custom_field_data: {} }));
  polar.orders = () => Response.json({ items: [renewal] });
  polar.firstOrder = () => Response.json({ items: [order({ id: '88888888-8888-4888-8888-888888888888', created_at: ago(378), custom_field_data: { 'consent-yearly': true } })] });
  await withdraw();
  const first = polarCalls().find(c => new URL(c.url).searchParams.get('sorting') === 'created_at');
  assert.deepEqual(Object.fromEntries(new URL(first.url).searchParams), { organization_id: ORG, subscription_id: SUB, sorting: 'created_at', limit: '1' });
  assert.equal(JSON.parse(step('POST', '/v1/refunds/').init.body).amount, 964);   // pro rata: consent found
  assert.equal(email('result').data.basis, 'pro_rata');

  // all three lack it: full
  calls = []; resetLimits();
  polar.firstOrder = () => Response.json({ items: [order({ id: '88888888-8888-4888-8888-888888888888', created_at: ago(378), custom_field_data: {} })] });
  await withdraw();
  assert.equal(email('result').data.basis, 'full_no_consent');
  // the oldest order isn't a checkout (or there is none): no answer from it
  for (const items of [[order({ billing_reason: 'subscription_update', custom_field_data: { 'consent-yearly': true } })], []]) {
    calls = []; resetLimits(); polar.firstOrder = () => Response.json({ items });
    await withdraw();
    assert.equal(email('result').data.basis, 'full_no_consent');
  }
  // the subscription has the answer: the first order isn't fetched
  calls = []; resetLimits();
  polar.subscription = () => Response.json(subscription({ recurring_interval: 'year', custom_field_data: { 'consent-yearly': true } }));
  await withdraw();
  assert.equal(polarCalls().filter(c => new URL(c.url).searchParams.get('sorting') === 'created_at').length, 0);
  assert.equal(email('result').data.basis, 'pro_rata');
});

test('Israel, end now on day 300 of a yearly plan with no consent anywhere: still pro rata (R3b), 178', async () => {
  polar.subscription = () => Response.json(subscription({ recurring_interval: 'year', custom_field_data: {} }));
  polar.orders = () => Response.json({ items: [order({ created_at: ago(300), net_amount: 1000, refundable_amount: 1000,
    billing_address: { country: 'IL' }, custom_field_data: {} })] });
  await withdraw({ ...form, mode: 'end_now' });
  const refund = JSON.parse(step('POST', '/v1/refunds/').init.body);
  assert.deepEqual([refund.amount, refund.metadata.rule, refund.metadata.basis], [178, 'R3b', 'pro_rata']);
  assert.ok(step('DELETE', `/v1/subscriptions/${SUB}`));
});

test('one refund per payment: an order already refunded, or Polar saying so, is "already done"', async () => {
  polar.orders = () => Response.json({ items: [order({ status: 'partially_refunded', refunded_amount: 113, refundable_amount: 87 })] });
  await withdraw();
  assert.deepEqual(writes(), []);
  assert.equal(email('result').data.outcome, 'already_done');

  for (const error of ['RefundedAlready', 'RefundPaymentAlreadyRefundedByStripe']) {
    calls = []; resetLimits(); polar = answers();
    polar.refund = () => Response.json({ error, detail: 'x' }, { status: error === 'RefundedAlready' ? 403 : 409 });
    await withdraw();
    assert.equal(step('DELETE', `/v1/subscriptions/${SUB}`), undefined);
    assert.equal(email('result').data.outcome, 'already_done');
  }
});

test('a subscription already revoked after a refund: "already done"', async () => {
  polar.subscription = () => Response.json(subscription({ status: 'canceled', ended_at: ago(1) }));
  polar.orders = () => Response.json({ items: [order({ status: 'partially_refunded', refunded_amount: 113 })] });
  await withdraw();
  assert.deepEqual(writes(), []);
  assert.equal(email('result').data.outcome, 'already_done');
});

test('cancelled at period end in the portal but still running: the withdrawal goes ahead', async () => {
  polar.subscription = () => Response.json(subscription({ cancel_at_period_end: true }));
  await withdraw();
  assert.equal(email('result').data.outcome, 'refunded');
});

test('revoke fails after the refund: partial, and the owner\'s copy carries it', async () => {
  for (const revoke of [() => Response.json({ error: 'SubscriptionLocked' }, { status: 409 }), () => { throw new TypeError('fetch failed'); }]) {
    calls = []; resetLimits(); polar.revoke = revoke;
    await withdraw();
    assert.equal(email('result').data.outcome, 'partial');
    assert.equal(email('result').data.amount, 113);
  }
  calls = []; resetLimits();
  polar.revoke = () => Response.json({ error: 'AlreadyCanceledSubscription' }, { status: 403 });
  await withdraw();
  assert.equal(email('result').data.outcome, 'refunded');
});

test('the refund fails: no revoke; buyer and owner told', async () => {
  for (const refund of [() => Response.json({ detail: 'x' }, { status: 500 }), () => Response.json({ id: 'r', status: 'failed' }, { status: 201 }),
    () => { throw new TypeError('fetch failed'); }]) {
    calls = []; resetLimits(); polar.refund = refund;
    await withdraw();
    assert.equal(step('DELETE', `/v1/subscriptions/${SUB}`), undefined);
    assert.equal(email('result').data.outcome, 'refund_failed');
    assert.equal(email('result').data.amount, 113);
  }
});

test('Polar fails after the match, before any change: the owner handles it, nothing written', async () => {
  for (const name of ['orders', 'disputes']) {
    calls = []; resetLimits(); polar = answers();
    polar[name] = () => Response.json({ detail: 'x' }, { status: 502 });
    await withdraw();
    assert.deepEqual(writes(), [], name);
    assert.deepEqual([email('result')?.data.outcome, email('result')?.data.reason], ['manual', 'polar_error'], name);
  }
  // still matching (the subscription lookup) when Polar fails: the link route, as for any unreachable match
  calls = []; resetLimits(); polar = answers();
  polar.subscription = () => Response.json({ detail: 'x' }, { status: 502 });
  await withdraw();
  assert.deepEqual(writes(), []);
  assert.deepEqual(kinds(), ['receipt', 'link', 'alert']);
  assert.deepEqual([copy().status, copy().reason], ['unverified', 'polar_unreachable']);
});

test('the email script fails: tried twice, the owner alert is tried, the buyer still gets the on-screen receipt', async () => {
  scriptAnswer = () => new Response('error', { status: 500 });
  const body = await json(await withdraw());
  assert.equal(body.status, 'received');
  assert.equal(body.emailed, false);
  assert.deepEqual(body.submitted, { name: 'Dana Buyer', email: 'buyer@example.com', ref: KEY, mode: 'withdraw' });
  assert.deepEqual(kinds(), ['receipt', 'receipt', 'alert', 'alert', 'result', 'result', 'alert', 'alert']);
  assert.ok(step('POST', '/v1/refunds/'));   // the refund stands
});

test('a script refusal (daily cap) is not retried', async () => {
  scriptAnswer = payload => new Response(payload.kind === 'receipt' ? 'full' : 'ok');
  const body = await json(await withdraw());
  assert.equal(body.emailed, false);
  assert.deepEqual(kinds(), ['receipt', 'alert', 'result']);
  assert.deepEqual([copy().status, copy().failed], ['verified', 'receipt email']);   // the owner's copy says so
});

test('a second submit while the first is refunding: one refund, one result email', async () => {
  let release;
  const gate = new Promise(r => { release = r; });
  polar.refund = async () => { await gate; return answers().refund(); };
  const first = withdraw();
  await new Promise(r => setTimeout(r, 20));
  const second = await withdraw();
  assert.equal((await json(second)).status, 'received');
  release();
  await first;
  assert.equal(calls.filter(c => c.init.method === 'POST' && c.url.endsWith('/v1/refunds/')).length, 1);
  assert.equal(emails().filter(e => e.kind === 'result').length, 1);
  assert.equal(emails().filter(e => e.kind === 'receipt').length, 2);
});

test('malformed forms: 400, nothing sent anywhere', async () => {
  const bad = ['not json', '[]', 'null', '{}', { email: 'a@b.co' }, { name: 'A' }, { ...form, email: 'nope' },
    { ...form, name: '' }, { ...form, name: 'x'.repeat(101) }, { ...form, name: 'Visit https://evil.example' },
    { ...form, name: 'www.evil.example' }, { ...form, name: '<b>hi</b>' }, { ...form, name: 'bell\u0007' },
    { ...form, ref: 'has space' }, { ...form, ref: 'abc' }, { ...form, ref: 'evil.example/x' }, { ...form, ref: 'k'.repeat(65) },
    { ...form, mode: 'refund_all' }, { ...form, extra: 1 }, { ...form, email: 42 }];
  for (const body of bad) {
    const res = await withdraw(body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.deepEqual(await json(res), { status: 'invalid' });
  }
  assert.equal((await withdraw(JSON.stringify({ ...form, name: 'n'.repeat(3000) }))).status, 413);
  assert.equal(calls.length, 0);
});

test('parse: trims, lower-cases the email, the key is optional, withdraw by default', () => {
  assert.deepEqual(parse(JSON.stringify({ name: '  Dana \n  Buyer ', email: ' A@B.co ' })), { name: 'Dana Buyer', email: 'a@b.co', ref: '', mode: 'withdraw' });
  assert.deepEqual(parse(JSON.stringify({ name: 'דנה', email: 'a@b.co', ref: ' K-12 ', mode: 'end_now' })), { name: 'דנה', email: 'a@b.co', ref: 'K-12', mode: 'end_now' });
});

test('rate limit: the 7th form in 10 minutes from one address gets 429', async () => {
  const quiet = { name: 'Dana Buyer', email: 'buyer@example.com' };
  for (let i = 0; i < 6; i++) assert.equal((await withdraw(quiet)).status, 200);
  assert.deepEqual(await json(await withdraw(quiet)), { status: 'too_many' });
  assert.equal((await withdraw(quiet, '5.6.7.8')).status, 200);
});

test('POLAR_API: the sandbox when set', async () => {
  process.env.POLAR_API = 'https://sandbox-api.polar.sh';
  await withdraw();
  assert.ok(polarCalls().length > 0 && polarCalls().every(c => c.url.startsWith('https://sandbox-api.polar.sh/v1/')));
});

// ---- the token and the confirm step

test('seal/unseal: a round trip; tampered, foreign or junk tokens are refused; expiry after 7 days', () => {
  const req = { name: 'Dana', email: 'buyer@example.com', ref: '', mode: 'withdraw', noticeAt: '2026-12-09T10:00:00.000Z' };
  const token = seal(req, SECRET, 0);
  assert.deepEqual(unseal(token, SECRET, 1000).req, req);
  assert.equal(unseal(token, SECRET, 7 * DAY - 1).expired, false);
  assert.equal(unseal(token, SECRET, 7 * DAY + 1).expired, true);
  const flipped = Buffer.from(token, 'base64url'); flipped[20] ^= 1;
  assert.equal(unseal(flipped.toString('base64url'), SECRET), null);
  assert.equal(unseal(token, 'y'.repeat(48)), null);
  assert.equal(unseal('abc', SECRET), null);
  assert.notEqual(seal(req, SECRET, 0), token);   // a fresh IV every time
  assert.equal(linkFor('https://x.test', 'TOKEN'), 'https://x.test/withdraw-confirm#t=TOKEN');
});

const tokenFor = (over = {}, now = Date.now()) =>
  seal({ name: 'Dana Buyer', email: 'buyer@example.com', ref: '', mode: 'withdraw', noticeAt: ago(7), ...over }, SECRET, now);

test('confirm: the customer is found by email and settled, counting days to the FORM time', async () => {
  // paid 20 days ago, form sent 7 days ago: 13 days used, in time
  polar.orders = () => Response.json({ items: [order({ created_at: ago(20) })] });
  const noticeAt = ago(7);
  const res = await confirm(tokenFor({ noticeAt }));
  assert.equal(res.status, 200);
  assert.deepEqual(await json(res), { status: 'confirmed' });
  const byEmail = new URL(step('GET', '/v1/customers/').url).searchParams;
  assert.equal(byEmail.get('email'), 'buyer@example.com');
  assert.equal(byEmail.get('organization_id'), ORG);
  assert.equal(new URL(step('GET', '/v1/subscriptions/').url).searchParams.get('customer_id'), CUSTOMER);
  const refund = JSON.parse(step('POST', '/v1/refunds/').init.body);
  assert.equal(refund.amount, 113);
  assert.equal(refund.metadata.notice_at, noticeAt);
  assert.deepEqual(kinds(), ['result']);
  assert.equal(email('result').data.outcome, 'refunded');
});

test('confirm: Polar\'s exact email filter misses a different case; the search finds it', async () => {
  polar.customersByEmail = () => Response.json({ items: [] });
  polar.customersByQuery = () => Response.json({ items: [customer({ email: 'Buyer@Example.COM' }), customer({ id: '99999999-9999-4999-8999-999999999999', email: 'buyer@example.com.evil' })] });
  await confirm(tokenFor());
  assert.equal(email('result').data.outcome, 'refunded');
});

test('confirm: nobody with that email: the buyer is told, and the owner', async () => {
  polar.customersByEmail = () => Response.json({ items: [] });
  assert.deepEqual(await json(await confirm(tokenFor())), { status: 'confirmed' });
  assert.deepEqual(writes(), []);
  assert.equal(email('result').data.outcome, 'not_found');
});

test('confirm: several running subscriptions go to the owner; none running but refunded is "already done"', async () => {
  polar.subscriptions = () => Response.json({ items: [subscription(), subscription({ id: '55555555-5555-4555-8555-555555555555' })] });
  await confirm(tokenFor());
  assert.deepEqual(writes(), []);
  assert.deepEqual([email('result').data.outcome, email('result').data.reason], ['manual', 'several_subscriptions']);

  calls = []; confirmApi.resetLimits(); polar = answers();
  polar.subscriptions = () => Response.json({ items: [subscription({ status: 'canceled', ended_at: ago(1) })] });
  polar.orders = () => Response.json({ items: [order({ status: 'refunded', refunded_amount: 200 })] });
  await confirm(tokenFor());
  assert.equal(email('result').data.outcome, 'already_done');
});

test('confirm: the subscription has already ended: say so, change nothing; a recent payment goes to the owner', async () => {
  const endedAt = ago(3);
  polar.subscriptions = () => Response.json({ items: [subscription({ status: 'canceled', ended_at: endedAt })] });
  polar.orders = () => Response.json({ items: [order({ created_at: ago(33) })] });
  await confirm(tokenFor());
  assert.deepEqual(writes(), []);
  assert.deepEqual([email('result').data.outcome, email('result').data.until], ['ended', endedAt]);

  calls = []; confirmApi.resetLimits();
  polar.orders = () => Response.json({ items: [order({ created_at: ago(10) })] });   // paid 3 days before the notice
  await confirm(tokenFor());
  assert.deepEqual(writes(), []);
  assert.deepEqual([email('result').data.outcome, email('result').data.reason], ['manual', 'ended_recent_payment']);
});

test('confirm: a monthly renewal: the renewal is stopped at period end, never revoked', async () => {
  polar.orders = () => Response.json({ items: [order({ billing_reason: 'subscription_cycle', created_at: ago(9) })] });
  await confirm(tokenFor());
  assert.deepEqual(writes().map(c => c.init.method), ['PATCH']);
  assert.deepEqual([email('result').data.outcome, email('result').data.until], ['renewal_stopped', PERIOD_END]);
});

test('confirm: an expired link does nothing but tell the owner, with the original notice time', async () => {
  const noticeAt = ago(9);
  const res = await confirm(tokenFor({ noticeAt }, Date.now() - 8 * DAY));
  assert.equal(res.status, 410);
  assert.deepEqual(await json(res), { status: 'expired' });
  assert.deepEqual(polarCalls(), []);
  assert.deepEqual([email('alert').data.reason, email('alert').data.noticeAt], ['link_expired', noticeAt]);
});

test('confirm: junk or forged tokens: 400, nothing happens', async () => {
  const forged = seal({ name: 'x', email: 'victim@example.com', ref: '', mode: 'withdraw', noticeAt: ago(1) }, 'z'.repeat(48));
  for (const token of ['', 'short', forged, 'a'.repeat(100), 42]) {
    const res = await confirm(token);
    assert.equal(res.status, 400, String(token).slice(0, 20));
  }
  assert.equal(calls.length, 0);
});

test('confirm: a double click runs once', async () => {
  const token = tokenFor();
  await confirm(token);
  const before = calls.length;
  assert.deepEqual(await json(await confirm(token)), { status: 'confirmed' });
  assert.equal(calls.length, before);
});

test('confirm: Polar down: "retry", the owner is told, and the same link works afterwards', async () => {
  polar.customersByEmail = () => Response.json({ detail: 'x' }, { status: 500 });
  const token = tokenFor();
  const res = await confirm(token);
  assert.equal(res.status, 503);
  assert.deepEqual(await json(res), { status: 'retry' });
  assert.equal(email('alert').data.outcome, 'polar_unreachable');
  polar = answers(); calls = [];
  await confirm(token);
  assert.equal(email('result').data.outcome, 'refunded');
});

test('confirm: kill switch off: the owner is alerted with a verified address, nothing else', async () => {
  process.env.WITHDRAW_AUTO = 'off';
  await confirm(tokenFor());
  assert.deepEqual(polarCalls(), []);
  assert.deepEqual([email('alert').data.reason, email('alert').data.verified], ['auto_off', true]);
});

test('confirm: only POST acts; opening the link (GET) has no handler', () => {
  assert.equal(confirmApi.GET, undefined);
});

test('confirm: no WITHDRAW_SECRET: 503', async () => {
  const token = tokenFor();
  delete process.env.WITHDRAW_SECRET;
  assert.equal((await confirm(token)).status, 503);
  assert.equal(calls.length, 0);
});

// ---- without JavaScript: ordinary HTML form posts

const html = async res => {
  assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.match(res.headers.get('content-security-policy'), /default-src 'none'/);
  const text = await res.text();
  assert.ok(text.startsWith('<!doctype html>'));
  assert.ok(!/<script/i.test(text));
  return text;
};

test('no JS: a form post gets an HTML receipt in English and Hebrew; the flow is the same as with JS', async () => {
  const res = await forms({ name: 'Dana & Co', email: 'Buyer@Example.com', ref: KEY, mode: 'end_now' });
  assert.equal(res.status, 200);
  const page = await html(res);
  for (const part of ['We received your declaration', 'קיבלנו את ההודעה שלכם', 'Dana &amp; Co', 'buyer@example.com', KEY,
    'End my subscription now', 'lang="he" dir="rtl"', '/assets/site.css', "We've emailed this receipt", ' UTC']) {
    assert.ok(page.includes(part), part);
  }
  assert.ok(!page.includes('Dana & Co'));
  // the same as the JSON route: receipt, the owner's copy, refund, revoke, result
  assert.deepEqual(kinds(), ['receipt', 'alert', 'result']);
  assert.deepEqual(email('receipt').data, { name: 'Dana & Co', email: 'buyer@example.com', ref: KEY, mode: 'end_now', noticeAt: email('receipt').data.noticeAt });
  assert.ok(step('POST', '/v1/refunds/') && step('DELETE', `/v1/subscriptions/${SUB}`));
});

test('no JS: no key, the receipt email fails: the page says to keep it; the link is still sent', async () => {
  scriptAnswer = payload => new Response(payload.kind === 'receipt' ? 'error' : 'ok', { status: payload.kind === 'receipt' ? 500 : 200 });
  const page = await html(await forms({ name: 'דנה כהן', email: 'dana@example.com', ref: '', mode: 'withdraw' }));
  assert.ok(page.includes('please keep this page as your receipt'));
  assert.ok(page.includes('דנה כהן'));
  assert.ok(page.includes('not given'));
  assert.deepEqual(kinds(), ['receipt', 'receipt', 'link', 'alert']);
});

test('no JS: bad forms, repeated fields, unknown fields, too many: HTML pages, nothing sent', async () => {
  const bad = ['name=&email=a%40b.co', 'name=Dana&email=nope', 'name=Dana&email=a%40b.co&ref=has+space', 'name=Dana&email=a%40b.co&mode=x',
    'name=Dana&email=a%40b.co&submit=1', 'name=Dana&name=Eve&email=a%40b.co', 'name=%3Cb%3E&email=a%40b.co', ''];
  for (const body of bad) {
    const res = await forms(body);
    assert.equal(res.status, 400, body);
    const page = await html(res);
    assert.ok(page.includes('Please check the form') && page.includes('href="/manage#withdraw"'), body);
  }
  assert.equal(calls.length, 0);
  assert.equal((await forms(`name=${'n'.repeat(3000)}&email=a%40b.co`)).status, 400);   // too large: the "check the form" page
  const quiet = { name: 'Dana', email: 'buyer@example.com' };
  for (let i = 0; i < 6; i++) assert.equal((await forms(quiet)).status, 200);
  const limited = await forms(quiet);
  assert.equal(limited.status, 429);
  assert.ok((await html(limited)).includes('Too many tries'));
});

test('check: the fields as a form sends them; JSON and form posts share it', () => {
  assert.deepEqual(check({ name: 'Dana', email: 'A@B.co', ref: '', mode: 'withdraw' }), { name: 'Dana', email: 'a@b.co', ref: '', mode: 'withdraw' });
  assert.equal(check(null), null);
  assert.equal(check({ name: 'Dana', email: 'a@b.co', other: '' }), null);
});

const confirmForm = (body, ip = '1.2.3.4') =>
  confirmApi.POST(new Request('https://reverseai.vercel.app/api/v1/withdraw-confirm', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': ip },
    body: new URLSearchParams(body).toString(),
  }));

test('no JS: the confirm step takes the pasted code (spaces, line breaks or the whole link are fine)', async () => {
  const token = tokenFor();
  const pasted = token.slice(0, 30) + ' \n ' + token.slice(30, 70) + '\n' + token.slice(70);
  const res = await confirmForm({ token: pasted });
  assert.equal(res.status, 200);
  assert.ok((await html(res)).includes('Thank you, confirmed'));
  assert.equal(email('result').data.outcome, 'refunded');

  calls = []; confirmApi.resetLimits();
  const whole = await confirmForm({ token: `https://reverseai.vercel.app/withdraw-confirm#t=${tokenFor()}` });
  assert.equal(whole.status, 200);
  assert.equal(email('result').data.outcome, 'refunded');
});

test('no JS: confirm with a bad, forged or expired code: HTML pages, nothing done', async () => {
  for (const token of ['', 'abc', 'a'.repeat(100)]) {
    const res = await confirmForm({ token });
    assert.equal(res.status, 400);
    assert.ok((await html(res)).includes('This code doesn'));
  }
  assert.equal(calls.length, 0);
  const res = await confirmForm({ token: tokenFor({}, Date.now() - 8 * DAY) });
  assert.equal(res.status, 410);
  assert.ok((await html(res)).includes('This link has expired'));
  assert.deepEqual(polarCalls(), []);
});
