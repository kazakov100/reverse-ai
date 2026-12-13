// node --test tests/*.test.mjs   POST /api/v1/rephrase (contract: code/rephrase/docs/v1-api.md). The model
// (Cloudflare Workers AI) and Polar are mocked at fetch; the store is the in-memory stand-in for db/rephrase.sql.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { format } from 'node:util';
import * as rephrase from '../api/v1/rephrase.mjs';
import { setStore } from '../api/_rephrase_store.mjs';
import { clock } from '../api/_shared.mjs';
import { memoryStore } from './helpers/rephrase-memory-store.mjs';

const NOW = Date.parse('2026-12-13T10:00:00Z');
const ACCOUNT = '0123456789abcdef0123456789abcdef';
const CF_TOKEN = 'cf-test-token-not-real';
const ORG = '11111111-2222-4333-8444-555555555555';
const RID = '3f0c8a2e-7b1d-4c5e-9a6f-0123456789ab';
const KEY = 'HARFIO-TEST-KEY-0001';
const ACTIVATION = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const HE = 'שלום לכולם הפגישה מחר בעשר';
const CONSENT = '2026-12-13-a';
const ENV = {
  REPHRASE_ON: '1', REPHRASE_SALT: 'test-salt-0123456789abcdef', CLOUDFLARE_API_TOKEN: CF_TOKEN,
  CLOUDFLARE_ACCOUNT_ID: ACCOUNT, REPHRASE_POLAR_ORG: ORG, REPHRASE_CONSENT: CONSENT,
};
const SETTINGS = ['REPHRASE_START', 'REPHRASE_FREE_DAILY', 'REPHRASE_PAID_DAILY', 'REPHRASE_BUDGET_USD', 'REPHRASE_SLICE_USD'];

const realFetch = globalThis.fetch;
const timing = { ...rephrase.timing };
let store, model, polar, calls;

/** The text the model was asked to rewrite. */
const textOf = body => body.messages[1].content.slice('<text>\n'.length, -'\n</text>'.length);
const completion = (content, { finish = 'stop', usage = { prompt_tokens: 300, completion_tokens: 100 }, refusal } = {}) =>
  Response.json({ choices: [{ index: 0, message: { role: 'assistant', content, refusal }, finish_reason: finish }], usage });
/** A model that answers each call in turn with the next of `answers` (the last one repeats). */
const inTurn = (...answers) => { let i = 0; return body => answers[Math.min(i++, answers.length - 1)](body); };
const echo = body => completion(textOf(body));
const license = (over = {}) => Response.json({
  id: 'lk_1', organization_id: ORG, status: 'granted', expires_at: null, activation: { id: ACTIVATION }, ...over,
});

beforeEach(() => {
  for (const k of [...Object.keys(ENV), ...SETTINGS, 'DATABASE_URL']) delete process.env[k];
  Object.assign(process.env, ENV);
  clock.now = () => NOW;
  Object.assign(rephrase.timing, timing);
  rephrase.resetForTests();
  store = memoryStore();
  setStore(store);
  calls = { model: [], polar: [] };
  model = echo;
  polar = () => license();
  globalThis.fetch = async (url, init = {}) => {
    url = String(url);
    if (url.startsWith('https://api.cloudflare.com/')) {
      calls.model.push({ url, init, body: JSON.parse(init.body) });
      return model(JSON.parse(init.body), init);
    }
    if (url.startsWith('https://sandbox-api.polar.sh/')) {
      calls.polar.push({ url, init, body: JSON.parse(init.body) });
      return polar(JSON.parse(init.body), init);
    }
    throw new Error(`unexpected fetch: ${url}`);
  };
});
afterEach(() => { globalThis.fetch = realFetch; setStore(null); });

const body = (over = {}) => ({
  card: randomUUID(), style: 'fix', text: HE, rephrase_id: RID, lang: 'he', consent: CONSENT, app: 'mac-0.2.0', ...over,
});
const paidBody = (over = {}) => {
  const b = { ...body(), license_key: KEY, activation_id: ACTIVATION, ...over };
  delete b.rephrase_id;
  return b;
};
const send = (b, ip = '1.2.3.4') => rephrase.POST(new Request('https://reverseai.vercel.app/api/v1/rephrase', {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
  body: typeof b === 'string' ? b : JSON.stringify(b),
}));
const json = async res => JSON.parse(await res.text());
async function expect(res, status, payload) {
  assert.equal(res.status, status);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await json(res), payload);
}

/** Everything written to the console, stdout and stderr while `fn` runs. */
async function captureLogs(fn) {
  const out = [];
  const saved = { log: console.log, info: console.info, warn: console.warn, error: console.error, debug: console.debug };
  const savedOut = process.stdout.write, savedErr = process.stderr.write;
  // formatted as the console itself would print them, so an Error shows its message and stack
  for (const k of Object.keys(saved)) console[k] = (...args) => out.push(format(...args));
  process.stdout.write = chunk => { out.push(String(chunk)); return true; };
  process.stderr.write = chunk => { out.push(String(chunk)); return true; };
  try { return { result: await fn(), logs: out.join('\n') }; }
  finally { Object.assign(console, saved); process.stdout.write = savedOut; process.stderr.write = savedErr; }
}

// --- the good path ---------------------------------------------------------------------------------------------

test('a request with a Rephrase ID: 200 with the rewrite and what is left of the starting allowance', async () => {
  model = () => completion('שלום לכולם, הפגישה מחר בעשר');
  await expect(await send(body()), 200,
    { rewrite: 'שלום לכולם, הפגישה מחר בעשר', left: { kind: 'start', remaining: 19, of: 20 } });
});

test('the model gets only our instructions and the text: gpt-oss-120b on Workers AI, no gateway, effort low', async () => {
  await send(body({ style: 'shorter' }));
  assert.equal(calls.model.length, 1);
  const [{ url, init, body: sent }] = calls.model;
  assert.equal(url, `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/ai/v1/chat/completions`);
  assert.equal(init.method, 'POST');
  assert.equal(init.headers.authorization, `Bearer ${CF_TOKEN}`);
  assert.deepEqual(Object.keys(sent).sort(), ['max_completion_tokens', 'messages', 'model', 'reasoning_effort']);
  assert.equal(sent.model, '@cf/openai/gpt-oss-120b');
  assert.equal(sent.reasoning_effort, 'low');
  assert.deepEqual(sent.messages.map(m => m.role), ['system', 'user']);
  assert.match(sent.messages[0].content, /Style for this request: Make it shorter/);
  assert.match(sent.messages[0].content, /as Hebrew\./);
  assert.equal(sent.messages[1].content, `<text>\n${HE}\n</text>`);
  const everything = JSON.stringify(init);
  for (const secret of [RID, '1.2.3.4', 'mac-0.2.0', CONSENT, ENV.REPHRASE_SALT]) assert.ok(!everything.includes(secret), secret);
});

test('the consent version is only compared: the store, the model, Polar and the logs never get it', async () => {
  const VERSION = 'consent-marker-v9';
  process.env.REPHRASE_CONSENT = VERSION;
  const seen = [];
  const spy = name => async (...args) => { seen.push(`${name} ${JSON.stringify(args)}`); return store[name](...args); };
  setStore({ admit: spy('admit'), addSpend: spy('addSpend'), cleanup: spy('cleanup') });
  const { logs } = await captureLogs(async () => {
    assert.equal((await send(body({ consent: VERSION }))).status, 200);
    assert.equal((await send(paidBody({ consent: VERSION }))).status, 200);
    assert.equal((await send(body({ consent: 'consent-marker-v8' }))).status, 409);
  });
  assert.ok(seen.some(c => c.startsWith('admit ')) && seen.some(c => c.startsWith('addSpend ')));
  for (const call of seen) assert.ok(!call.includes('consent-marker'), call);
  const tables = JSON.stringify([...store.tables.days, ...store.tables.ids, ...store.tables.cards, ...store.tables.spend]);
  assert.ok(!tables.includes('consent-marker'));
  assert.ok(!logs.includes('consent-marker'));
  for (const c of [...calls.model, ...calls.polar]) assert.ok(!JSON.stringify(c.init).includes('consent-marker'));
});

test('the prompt\'s language comes from the server\'s own detection, not the app\'s lang', async () => {
  await send(body({ lang: 'en' }));
  assert.match(calls.model[0].body.messages[0].content, /as Hebrew\./);
  await send(body({ lang: 'he', text: 'hi all the meeting is tomorrow' }));
  assert.match(calls.model[1].body.messages[0].content, /as English\./);
});

test('409 consent for a missing or any other consent version, before anything is counted or sent', async () => {
  for (const consent of [undefined, '2026-12-10-a', '2026-12-13-A', '2026-12-13-b', '', 3, null, [CONSENT]]) {
    await expect(await send(body({ consent })), 409, { error: 'consent', current: CONSENT });
    await expect(await send(paidBody({ consent })), 409, { error: 'consent', current: CONSENT });
  }
  assert.equal(calls.model.length + calls.polar.length, 0);
  assert.equal(store.tables.cards.size + store.tables.ids.size + store.tables.days.size, 0);
  process.env.REPHRASE_CONSENT = '2026-12-13-b';
  assert.equal((await send(body({ consent: '2026-12-13-b' }))).status, 200);
});

test('each style asks with its own prompt', async () => {
  for (const style of ['fix', 'polished', 'shorter']) await send(body({ style }));
  const styles = calls.model.map(c => /Style for this request: (\w+ \w+)/.exec(c.body.messages[0].content)[1]);
  assert.deepEqual(styles, ['Fix only', 'Improve the', 'Make it']);
});

test('the starting allowance comes from the server setting', async () => {
  process.env.REPHRASE_START = '300';
  await expect(await send(body()), 200, { rewrite: HE, left: { kind: 'start', remaining: 299, of: 300 } });
});

test('a card counts once over its 3 styles and their retries; a 7th request is refused as rate', async () => {
  const card = randomUUID();
  for (const style of ['fix', 'polished', 'shorter', 'fix', 'polished', 'shorter']) {
    await expect(await send(body({ card, style })), 200, { rewrite: HE, left: { kind: 'start', remaining: 19, of: 20 } });
  }
  await expect(await send(body({ card })), 429, { error: 'rate' });
  assert.equal(calls.model.length, 6);
  await expect(await send(body()), 200, { rewrite: HE, left: { kind: 'start', remaining: 18, of: 20 } });
});

test('a license key: Polar sandbox checks the key and activation; 200 with the paid count', async () => {
  await expect(await send(paidBody()), 200, { rewrite: HE, left: { kind: 'paid', remaining: 19, of: 20 } });
  assert.equal(calls.polar.length, 1);
  const [{ url, init, body: sent }] = calls.polar;
  assert.equal(url, 'https://sandbox-api.polar.sh/v1/customer-portal/license-keys/validate');
  assert.equal(init.method, 'POST');
  assert.deepEqual(sent, { key: KEY, organization_id: ORG, activation_id: ACTIVATION });
  assert.ok(!init.body.includes(HE), 'the text never goes to Polar');
  assert.ok(!JSON.stringify(calls.model[0].init).includes(KEY), 'the key never goes to the model');
});

test('a license key counts as one whatever its case; Polar gets it as typed', async () => {
  const left = async key => (await json(await send(paidBody({ license_key: key })))).left.remaining;
  assert.equal(await left('HARFIO-ABC-123'), 19);
  assert.equal(await left('harfio-abc-123'), 18);
  assert.equal(calls.polar.length, 1);                     // the same key for the cache too
  rephrase.resetForTests();
  assert.equal(await left('Harfio-Abc-123'), 17);
  assert.deepEqual(calls.polar.map(c => c.body.key), ['HARFIO-ABC-123', 'Harfio-Abc-123']);
});

test('Polar is asked with its API version pinned, as the app and claim.mjs do', async () => {
  await send(paidBody());
  assert.equal(calls.polar[0].init.headers['polar-version'], '2026-10');
});

test('a license Polar said was valid is not asked again for 10 minutes', async () => {
  await send(paidBody());
  await send(paidBody());
  assert.equal(calls.polar.length, 1);
  clock.now = () => NOW + 10 * 60_000;
  await send(paidBody());
  assert.equal(calls.polar.length, 2);
});

test('license keys and Rephrase IDs are stored only as salted hashes', async () => {
  await send(paidBody());
  await send(body());
  const stored = JSON.stringify([...store.tables.days.entries(), ...store.tables.ids.entries(), ...store.tables.cards.entries()]);
  for (const raw of [KEY, RID, ACTIVATION, HE]) assert.ok(!stored.includes(raw), raw);
  assert.match(stored, /"k:[A-Za-z0-9_-]{43}/);
  assert.match(stored, /"r:[A-Za-z0-9_-]{43}/);
});

test('the model spend is added to the card\'s slice for the month, per call', async () => {
  await send(body());
  // 300 input tokens at $0.35 and 100 output tokens at $0.75 per million: 180 millionths of a dollar
  assert.equal(store.tables.spend.get('2026-12-01 start'), 180);
  model = inTurn(() => completion('Hello all, the meeting is tomorrow at ten'), echo);   // wrong script, then fine
  await send(paidBody());
  assert.equal(store.tables.spend.get('2026-12-01 paid'), 360);
});

test('only text parts of a reply make the rewrite, never reasoning parts', async () => {
  model = () => Response.json({ choices: [{ message: { content: [
    { type: 'reasoning', text: 'The user wants a fix. ' }, { type: 'text', text: HE }, { text: '' },
  ] }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 10 } });
  await expect(await send(body()), 200, { rewrite: HE, left: { kind: 'start', remaining: 19, of: 20 } });
});

test('a reply wrapped in Cloudflare\'s {result} is read too', async () => {
  model = body => Response.json({ result: { choices: [{ message: { content: textOf(body) }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 10, completion_tokens: 10 } }, success: true });
  assert.equal((await send(body())).status, 200);
});

// --- 400, 413, 401 ---------------------------------------------------------------------------------------------

test('400 bad_request for anything not in the contract, before any call out', async () => {
  const bad = [
    'not json', '[]', '{}', JSON.stringify(null),
    body({ style: 'formal' }), body({ style: 'default' }), body({ card: 'nope' }), body({ text: '   ' }), body({ text: 7 }),
    body({ app: undefined }), body({ app: 'linux-1.0' }), body({ rephrase_id: 'not-a-uuid' }), body({ extra: 1 }),
    body({ lang: undefined }), body({ lang: 'fr' }), body({ lang: 'HE' }), body({ lang: 7 }),
    { ...body(), license_key: KEY, activation_id: ACTIVATION },                // both identities
    (({ rephrase_id, ...b }) => b)(body()),                                    // neither
    paidBody({ activation_id: undefined }), paidBody({ activation_id: 'x' }), paidBody({ license_key: 'has space' }),
  ];
  for (const b of bad) await expect(await send(typeof b === 'string' ? b : JSON.stringify(b)), 400, { error: 'bad_request' });
  assert.equal(calls.model.length + calls.polar.length, 0);
});

test('413 too_long over 1,500 characters, counted as a person sees them; a 64 KB body cap', async () => {
  await expect(await send(body({ text: 'א'.repeat(1501) })), 413, { error: 'too_long' });
  await expect(await send('{"text": "' + 'x'.repeat(66_000) + '"}'), 413, { error: 'too_long' });
  assert.equal(calls.model.length, 0);
  assert.equal((await send(body({ text: 'א'.repeat(1500) }))).status, 200);
  // 1,499 characters with vowel marks are 2,399 code points: still allowed
  assert.equal((await send(body({ text: 'שָׁלוֹם '.repeat(300).trim() }))).status, 200);
  // family emoji: 1,500 characters (37 KB) pass, 1,501 do not
  const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}';
  assert.equal((await send(body({ text: `שלום לכולם ${family.repeat(1489)}` }))).status, 200);
  assert.equal((await send(body({ text: `שלום לכולם ${family.repeat(1490)}` }))).status, 413);
});

test('401 license_invalid when Polar does not know the key, or it is revoked, expired or another activation', async () => {
  const answers = [
    () => Response.json({ detail: 'not found' }, { status: 404 }),
    () => Response.json({ detail: [] }, { status: 422 }),
    () => license({ status: 'revoked' }),
    () => license({ status: 'disabled' }),
    () => license({ expires_at: '2026-12-13T09:59:59Z' }),
    () => license({ activation: { id: 'ffffffff-bbbb-4ccc-8ddd-eeeeeeeeeeee' } }),
    () => license({ activation: null }),
  ];
  for (const answer of answers) {
    polar = answer;
    await expect(await send(paidBody()), 401, { error: 'license_invalid' });
  }
  assert.equal(calls.model.length, 0);
});

test('Polar unreachable or failing: 502 slot_failed, failing closed with no model call', async () => {
  polar = () => { throw new TypeError('fetch failed'); };
  await expect(await send(paidBody()), 502, { error: 'slot_failed' });
  polar = () => new Response('oops', { status: 500 });
  await expect(await send(paidBody()), 502, { error: 'slot_failed' });
  polar = () => new Response('not json', { status: 200 });
  await expect(await send(paidBody()), 502, { error: 'slot_failed' });
  assert.equal(calls.model.length, 0);
});

// --- limits and budget -----------------------------------------------------------------------------------------

test('cap: the 21st card of a license key in a UTC day is refused with the paid slice and the reset', async () => {
  for (let i = 0; i < 20; i++) assert.equal((await send(paidBody())).status, 200);
  await expect(await send(paidBody()), 429, { error: 'limit', slice: 'paid', resets_at: '2026-12-14T00:00:00Z' });
  assert.equal(calls.model.length, 20);
});

test('the 21st card of a Rephrase ID is refused naming the start slice; the 3rd daily one names the daily slice', async () => {
  for (let i = 0; i < 20; i++) await send(body());
  await expect(await send(body()), 429, { error: 'limit', slice: 'start', resets_at: '2026-12-14T00:00:00Z' });
  clock.now = () => Date.parse('2026-12-14T00:00:00Z');
  await expect(await send(body()), 200, { rewrite: HE, left: { kind: 'daily', remaining: 1, of: 2 } });
  await expect(await send(body()), 200, { rewrite: HE, left: { kind: 'daily', remaining: 0, of: 2 } });
  await expect(await send(body()), 429, { error: 'limit', slice: 'daily', resets_at: '2026-12-15T00:00:00Z' });
});

test('budget closed: a used-up slice refuses free requests with 503 until the 1st, but not paid ones', async () => {
  await store.addSpend({ now: NOW, slice: 'start', micro: 2_000_000 });
  await expect(await send(body()), 503, { error: 'budget', slice: 'start', resets_at: '2027-01-01T00:00:00Z' });
  assert.equal((await send(paidBody())).status, 200);
  await store.addSpend({ now: NOW, slice: 'paid', micro: 8_000_000 });
  await expect(await send(paidBody()), 503, { error: 'budget', slice: 'paid', resets_at: '2027-01-01T00:00:00Z' });
  assert.equal(calls.model.length, 1);
});

test('the budget amounts come from the server settings', async () => {
  process.env.REPHRASE_SLICE_USD = '0.5';
  await store.addSpend({ now: NOW, slice: 'start', micro: 500_000 });
  await expect(await send(body()), 503, { error: 'budget', slice: 'start', resets_at: '2027-01-01T00:00:00Z' });
  process.env.REPHRASE_SLICE_USD = '2';
  process.env.REPHRASE_BUDGET_USD = '0.5';
  await expect(await send(paidBody()), 503, { error: 'budget', slice: 'paid', resets_at: '2027-01-01T00:00:00Z' });
});

test('429 rate after 60 requests a minute from one address', async () => {
  process.env.REPHRASE_START = '1000';
  for (let i = 0; i < 60; i++) assert.equal((await send(body())).status, 200, `request ${i + 1}`);
  await expect(await send(body()), 429, { error: 'rate' });
  assert.equal((await send(body(), '5.6.7.8')).status, 200);
});

// --- the rewrite's checks and the one retry --------------------------------------------------------------------

test('wrong-script retry: an English rewrite of Hebrew text is asked again, and the second one is sent', async () => {
  model = inTurn(() => completion('Hello everyone, the meeting is tomorrow at ten'), () => completion('שלום לכולם, הפגישה מחר בעשר'));
  await expect(await send(body()), 200, { rewrite: 'שלום לכולם, הפגישה מחר בעשר', left: { kind: 'start', remaining: 19, of: 20 } });
  assert.equal(calls.model.length, 2);
});

test('lost-line-break retry: a rewrite that drops a line is asked again', async () => {
  const text = 'hi all\nthe meeting is tomorrow at ten';
  model = inTurn(() => completion('Hi all, the meeting is tomorrow at ten.'), () => completion('Hi all,\nthe meeting is tomorrow at ten.'));
  await expect(await send(body({ text })), 200, { rewrite: 'Hi all,\nthe meeting is tomorrow at ten.', left: { kind: 'start', remaining: 19, of: 20 } });
  assert.equal(calls.model.length, 2);
});

test('a slot still failing after its retry is 502 slot_failed, never the rewrite', async () => {
  const bad = 'Hello everyone, the meeting is tomorrow at ten';
  model = () => completion(bad);
  const res = await send(body());
  assert.equal(res.status, 502);
  const text = await res.text();
  assert.deepEqual(JSON.parse(text), { error: 'slot_failed' });
  assert.ok(!text.includes('Hello'));
  assert.equal(calls.model.length, 2);
});

test('the other failed checks are retried too: empty, too long, preamble, cut off, refused', async () => {
  const fails = [
    () => completion(''),
    () => completion('א'.repeat(2 * HE.length + 201)),
    () => completion(`הנה הניסוח: ${HE}`),
    () => completion(HE, { finish: 'length' }),
    () => completion(HE, { refusal: 'I can not help with that' }),
  ];
  for (const fail of fails) {
    model = inTurn(fail, echo);
    assert.equal((await send(body())).status, 200);
    model = fail;
    await expect(await send(body()), 502, { error: 'slot_failed' });
  }
});

test('U+2011 in a rewrite is turned into "-"', async () => {
  model = () => completion('שלחתי את ה\u2011PR ל\u2011review');
  await expect(await send(body({ text: 'שלחתי את ה-PR ל-review' })), 200,
    { rewrite: 'שלחתי את ה-PR ל-review', left: { kind: 'start', remaining: 19, of: 20 } });
});

test('a provider error is retried once; its error body is never echoed', async () => {
  const echoing = body => Response.json({ errors: [{ message: `cannot process: ${textOf(body)}` }] }, { status: 500 });
  model = inTurn(echoing, echo);
  await expect(await send(body()), 200, { rewrite: HE, left: { kind: 'start', remaining: 19, of: 20 } });
  model = echoing;
  const res = await send(body());
  const text = await res.text();
  assert.equal(res.status, 502);
  assert.equal(text, JSON.stringify({ error: 'slot_failed' }));
  model = () => new Response(`<html>${HE}</html>`, { status: 200 });
  await expect(await send(body()), 502, { error: 'slot_failed' });
});

test('a call that takes too long is given up and retried once', async () => {
  rephrase.timing.callMs = 30;
  model = (body, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
  await expect(await send(body()), 502, { error: 'slot_failed' });
  assert.equal(calls.model.length, 2);
});

test('no retry once the request has used up its time', async () => {
  rephrase.timing.retryBeforeMs = 0;
  model = () => completion('Hello everyone, the meeting is tomorrow');
  await expect(await send(body()), 502, { error: 'slot_failed' });
  assert.equal(calls.model.length, 1);
});

// --- off, failing closed, and the logs -------------------------------------------------------------------------

test('503 off when the server switch is off or Rephrase is not set up', async () => {
  for (const unset of ['REPHRASE_ON', 'REPHRASE_SALT', 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'REPHRASE_POLAR_ORG', 'REPHRASE_CONSENT']) {
    delete process.env[unset];
    await expect(await send(body()), 503, { error: 'off' });
    Object.assign(process.env, ENV);
  }
  process.env.REPHRASE_ON = 'true';
  await expect(await send(body()), 503, { error: 'off' });
  process.env.REPHRASE_ON = '1';
  process.env.REPHRASE_BUDGET_USD = 'ten';                   // a setting that is not a number: closed
  await expect(await send(body()), 503, { error: 'off' });
  delete process.env.REPHRASE_BUDGET_USD;
  setStore(null);                                            // no database (DATABASE_URL unset)
  await expect(await send(body()), 503, { error: 'off' });
  assert.equal(calls.model.length + calls.polar.length, 0);
});

test('the database failing: 502 slot_failed, with no model call', async () => {
  setStore({ ...store, admit: async () => { throw new Error('connection refused'); } });
  await expect(await send(body()), 502, { error: 'slot_failed' });
  assert.equal(calls.model.length, 0);
});

test('a spend write that fails is tried once more; failing twice does not lose the rewrite', async () => {
  let fails = 1;
  const flaky = async args => { if (fails-- > 0) throw new Error('connection reset'); return store.addSpend(args); };
  setStore({ ...store, addSpend: flaky });
  const first = await captureLogs(() => send(body()));
  assert.equal(first.result.status, 200);
  assert.equal(store.tables.spend.get('2026-12-01 start'), 180);
  assert.equal(JSON.parse(first.logs).spend, undefined);

  let tries = 0;
  setStore({ ...store, addSpend: async () => { tries++; throw new Error('connection refused'); } });
  const second = await captureLogs(() => send(body()));
  assert.equal(second.result.status, 200);
  assert.equal(tries, 2);
  assert.equal(JSON.parse(second.logs).spend, 'not_saved');
});

test('a failed call that may have run is counted at its most; a 4xx other than 408 is not counted', async () => {
  /** The worst-case cost of one call: a token per prompt character and the whole output allowance. */
  const worst = sent => Math.ceil(((sent.messages[0].content.length + sent.messages[1].content.length) * 35 + 4096 * 75) / 100);
  const failures = {
    timeout: (b, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason))),
    network: () => { throw new TypeError('fetch failed'); },
    bad_reply: () => new Response('not json', { status: 200 }),
    http_500: () => new Response('down', { status: 500 }),
    http_503: () => new Response('busy', { status: 503 }),
    http_400: () => new Response('bad', { status: 400 }),
    http_429: () => new Response('slow down', { status: 429 }),
    http_408: () => new Response('timed out', { status: 408 }),   // Workers AI timed out: the model may have run
  };
  rephrase.timing.callMs = 30;
  for (const [name, fail] of Object.entries(failures)) {
    store = memoryStore();
    setStore(store);
    calls.model = [];
    model = fail;
    await expect(await send(body()), 502, { error: 'slot_failed' });
    const charged = name.startsWith('http_4') && name !== 'http_408' ? 0 : 2 * worst(calls.model[0].body);
    assert.equal(store.tables.spend.get('2026-12-01 start') ?? 0, charged, name);
  }
});

test('marker: a text with a marker and a forced provider error reach neither the logs nor any answer', async () => {
  const MARKER = 'ZQX-MARKER-7731';
  const text = `תקן בבקשה ${MARKER} את השורה הזאת`;
  const { result: answers, logs } = await captureLogs(async () => {
    const out = [];
    const ask = async b => { const res = await send(b); out.push(`${res.status} ${await res.text()}`); };
    // the provider fails twice, its error body echoing the prompt
    model = b => new Response(JSON.stringify({ errors: [{ message: `bad input: ${textOf(b)}` }] }), { status: 400 });
    await ask(body({ text }));
    // the provider answers with something that is not JSON, echoing it
    model = b => new Response(`upstream: ${textOf(b)}`, { status: 200 });
    await ask(body({ text }));
    // the rewrite fails its checks twice
    model = b => completion(`Here is the rewrite: ${textOf(b)}`);
    await ask(body({ text }));
    // the provider throws, with the marker in the error
    model = () => { throw new Error(`socket closed while sending ${MARKER}`); };
    await ask(body({ text }));
    // Polar fails with the marker in its body, and the database throws an error naming it
    polar = () => new Response(`bad key ${MARKER}`, { status: 500 });
    await ask(paidBody({ text }));
    setStore({ ...store, admit: async () => { throw new Error(`insert failed: ${MARKER}`); } });
    await ask(body({ text }));
    // something unexpected throws, naming it
    setStore({ ...store, admit: async () => ({ get requests() { throw new Error(`unexpected: ${MARKER}`); } }) });
    await ask(body({ text }));
    return out;
  });
  assert.equal(answers.length, 7);
  for (const answer of answers) {
    assert.ok(!answer.includes(MARKER), answer);
    assert.match(answer, /^50[23] \{"error":"slot_failed"\}$/);
  }
  assert.ok(logs.length > 0, 'each request logs a status line');
  assert.ok(!logs.includes(MARKER), 'the marker is in the logs');
  assert.ok(!logs.includes('תקן'), 'some of the text is in the logs');
});

test('a retry that worked is logged as retried, with no failure reason; one that failed has both', async () => {
  model = inTurn(() => completion('Hello everyone, the meeting is tomorrow'), echo);
  const ok = JSON.parse((await captureLogs(() => send(body()))).logs);
  assert.equal(ok.status, 200);
  assert.equal(ok.retried, 'script');
  assert.equal(ok.reason, undefined);
  assert.equal(ok.calls, 2);
  model = inTurn(() => completion('Hello everyone, the meeting is tomorrow'), () => completion(''));
  const failed = JSON.parse((await captureLogs(() => send(body()))).logs);
  assert.equal(failed.status, 502);
  assert.equal(failed.retried, 'script');
  assert.equal(failed.reason, 'empty');
});

test('the log line holds only status, provider, latency and token counts', async () => {
  const { logs } = await captureLogs(() => send(body()));
  const line = JSON.parse(logs.trim());
  assert.deepEqual(Object.keys(line).sort(), ['calls', 'in_tokens', 'ms', 'out_tokens', 'provider', 'route', 'status']);
  assert.equal(line.route, 'rephrase');
  assert.equal(line.status, 200);
  assert.equal(line.provider, 'cloudflare');
  assert.equal(line.calls, 1);
  assert.equal(line.in_tokens, 300);
  assert.equal(line.out_tokens, 100);
});
