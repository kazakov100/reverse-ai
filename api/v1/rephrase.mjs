// POST /api/v1/rephrase: one style's rewrite for a Rephrase card (contract: code/rephrase/docs/v1-api.md; spec:
// product/prds/rephrase-v1.md, requirements 5 and 6; Legal's conditions: code/rephrase/docs/v1-server-conditions.md).
//
// Per request: check it and its consent version, check the license key and activation with Polar (sandbox) or take
// the Rephrase ID, count the card once and decide it against the limits and the month's budget (db/rephrase.sql,
// failing closed), then ask gpt-oss-120b on Workers AI with the style's prompt, check the rewrite and retry the slot
// once.
//
// Privacy: the text and the rewrite are never logged or stored, and no answer but a 200 carries a rewrite. The model
// gets only our instructions and the text: no key, ID, card, app version or address. A provider's or Polar's error
// body is never read. License keys and Rephrase IDs are stored only as salted hashes. The one log line per request
// holds the status, the provider, the latency and token counts, and from a fixed list a failure's reason and, after a
// retry, why the first call failed.
import { createHmac } from 'node:crypto';
import { getStore } from '../_rephrase_store.mjs';
import { ModelError, PROVIDER, callModel, costMicro, mayHaveRun } from '../_rephrase_model.mjs';
import {
  STYLES, buildSystemPrompt, buildUserMessage, checkRewrite, detectLang, graphemes, normalizeRewrite,
} from '../_rephrase_text.mjs';
import { UUID, clock, limiter, readCapped, reply } from '../_shared.mjs';

const MAX_BYTES = 65_536;          // room for 1,500 characters even of long emoji sequences, and the rest
const MAX_CHARS = 1_500;
const CARD_REQUESTS = 6;           // a card's 3 styles, each retried once by the user, within 5 minutes
// Sandbox only for the friends build. Production Polar needs Assaf's yes and a change here.
const POLAR_API = 'https://sandbox-api.polar.sh';
const POLAR_VERSION = '2026-10';   // pinned, as api/license/claim.mjs and the app do
const POLAR_TIMEOUT_MS = 5_000;
const LICENSE_OK_MS = 10 * 60_000; // a key Polar called valid is not asked about again for 10 minutes (per instance)
const APP = /^(mac|windows)-[0-9][0-9A-Za-z.+-]{0,31}$/;
const LICENSE_KEY = /^[\x21-\x7e]{1,128}$/;
const CONSENT = /^[A-Za-z0-9._-]{1,64}$/;
const LANGS = ['he', 'en', 'mixed'];   // the app's detection; the prompt uses the server's own (detectLang)
const KEYS = ['card', 'style', 'text', 'lang', 'app'];   // and `consent`, which handle() compares, missing or not

/** Time limits; tests shorten them. A call gets `callMs`, and a slot is only retried within `retryBeforeMs`. */
export const timing = { callMs: 9_000, retryBeforeMs: 10_000 };

// per instance: a card is 3 requests and up to 3 retries, so 60 a minute per address, 1,200 a minute in all
const rate = limiter({ windowMs: 60_000, perAddress: 60, perInstance: 1_200 });
let licenses = new Map();

const answer = {
  off: () => reply(503, { error: 'off' }),
  badRequest: () => reply(400, { error: 'bad_request' }),
  tooLong: () => reply(413, { error: 'too_long' }),
  licenseInvalid: () => reply(401, { error: 'license_invalid' }),
  rate: () => reply(429, { error: 'rate' }),
  slotFailed: () => reply(502, { error: 'slot_failed' }),
};

export async function POST(request) {
  const started = performance.now();
  const log = { route: 'rephrase', status: 0, provider: PROVIDER, ms: 0, calls: 0, in_tokens: 0, out_tokens: 0 };
  let res;
  try {
    res = await handle(request, log, started);
  } catch {
    log.reason = 'internal';            // never the error itself: it can hold the text or a provider's reply
    res = answer.slotFailed();
  }
  log.status = res.status;
  log.ms = Math.round(performance.now() - started);
  console.log(JSON.stringify(log));
  return res;
}

async function handle(request, log, started) {
  const fail = (reason, res) => { log.reason = reason; return res; };

  const cfg = settings(process.env);
  const store = cfg && await getStore();
  if (!cfg || !store) return fail('off', answer.off());

  const raw = await readCapped(request, MAX_BYTES);
  if (raw === null) return fail('too_long', answer.tooLong());
  const req = parse(raw);
  if (!req) return fail('bad_request', answer.badRequest());
  // Only text sent under the consent version in force (a server setting): a missing or older one reopens the consent
  // window. Legal (Addendum 10): the version is only compared, here, and goes nowhere else: req.consent is not passed
  // on, stored or logged.
  if (req.consent !== cfg.consent) return fail('consent', reply(409, { error: 'consent', current: cfg.consent }));
  if (graphemes(req.text) > MAX_CHARS) return fail('too_long', answer.tooLong());
  if (!rate.allowed(request, clock.now())) return fail('rate', answer.rate());

  let owner;
  if (req.license) {
    let valid;
    try { valid = await licenseValid(req.license, cfg); } catch { return fail('polar', answer.slotFailed()); }
    if (!valid) return fail('license_invalid', answer.licenseInvalid());
    owner = `k:${hash(cfg.salt, 'key', req.license.key.toUpperCase())}`;   // one cap whatever the key's case
  } else {
    owner = `r:${hash(cfg.salt, 'id', req.rephraseId)}`;
  }

  let card;
  try {
    card = await store.admit({ owner, paid: Boolean(req.license), card: req.card, now: clock.now(), limits: cfg.limits });
  } catch {
    return fail('database', answer.slotFailed());      // can't count the card or check the budget: closed
  }
  if (card.requests > CARD_REQUESTS) return fail('card_rate', answer.rate());
  if (card.verdict === 'limit') return fail('limit', reply(429, { error: 'limit', slice: card.slice, resets_at: card.resetsAt }));
  if (card.verdict === 'budget') return fail('budget', reply(503, { error: 'budget', slice: card.slice, resets_at: card.resetsAt }));
  if (card.verdict !== 'ok') return fail('database', answer.slotFailed());

  const rewrite = await rewriteSlot(req, cfg, store, card.slice, log, started);
  if (rewrite === null) return answer.slotFailed();
  return reply(200, { rewrite, left: { kind: card.slice, remaining: card.remaining, of: card.of } });
}

/**
 * The slot's rewrite after at most one retry, or null when it still failed. The log line gets `retried` (why the first
 * call failed) when there was a retry, and `reason` (why the last one failed) only when the slot failed.
 */
async function rewriteSlot({ text, style }, cfg, store, slice, log, started) {
  const prompt = { system: buildSystemPrompt(style, detectLang(text)), user: buildUserMessage(text) };
  const promptChars = prompt.system.length + prompt.user.length;
  let reason = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (attempt === 2) {
      if (performance.now() - started >= timing.retryBeforeMs) break;
      log.retried = reason;
    }
    log.calls++;
    try {
      const r = await callModel(prompt, { token: cfg.cfToken, account: cfg.cfAccount, timeoutMs: timing.callMs });
      log.in_tokens += r.inputTokens ?? 0;
      log.out_tokens += r.outputTokens ?? 0;
      await addSpend(store, slice, costMicro(r, promptChars), log);
      const out = normalizeRewrite(r.text);
      reason = r.refused ? 'refused' : r.finishReason === 'length' ? 'truncated' : checkRewrite(text, out);
      if (reason === null) return out;
    } catch (e) {
      reason = e instanceof ModelError ? e.reason : 'model';
      // a call that failed after it went out may still have run: count it at its most (fail closed)
      if (mayHaveRun(reason)) await addSpend(store, slice, costMicro({}, promptChars), log);
    }
  }
  log.reason = reason;
  return null;
}

/** Adds a call's cost to the month's spend, trying a failed write once more; the rewrite is kept either way. */
async function addSpend(store, slice, micro, log) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try { await store.addSpend({ now: clock.now(), slice, micro }); return; } catch { /* once more, then give up */ }
  }
  log.spend = 'not_saved';
}

/**
 * Whether Polar (sandbox) says the key is granted, not expired, and holds this activation. Throws when Polar can't
 * be asked or answers oddly, so the request fails closed.
 */
async function licenseValid({ key, activation }, cfg) {
  const now = clock.now();
  const cacheKey = hash(cfg.salt, 'license', `${key.toUpperCase()}\0${activation}`);
  if ((licenses.get(cacheKey) ?? 0) > now) return true;

  const res = await fetch(`${POLAR_API}/v1/customer-portal/license-keys/validate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json', 'polar-version': POLAR_VERSION },
    body: JSON.stringify({ key, organization_id: cfg.polarOrg, activation_id: activation }),   // the key as typed
    signal: AbortSignal.timeout(POLAR_TIMEOUT_MS),
    redirect: 'error',
  });
  if ([400, 404, 422].includes(res.status)) {          // no such key, or not with this activation
    try { await res.body?.cancel(); } catch { /* never read */ }
    return false;
  }
  if (!res.ok) {
    try { await res.body?.cancel(); } catch { /* never read */ }
    throw new Error('polar');
  }
  const lk = await res.json();
  const valid = lk?.status === 'granted'
    && typeof lk.activation?.id === 'string' && lk.activation.id.toLowerCase() === activation
    && (lk.expires_at === null || lk.expires_at === undefined || Date.parse(lk.expires_at) > now);
  if (valid) {
    if (licenses.size >= 10_000) licenses = new Map();
    licenses.set(cacheKey, now + LICENSE_OK_MS);
  }
  return valid;
}

/** The request as checked, or null when anything is missing, extra, of the wrong type or out of range. */
export function parse(raw) {
  let b;
  try { b = JSON.parse(raw); } catch { return null; }
  if (b === null || typeof b !== 'object' || Array.isArray(b)) return null;
  const licensed = Object.hasOwn(b, 'license_key') || Object.hasOwn(b, 'activation_id');
  const keys = licensed ? [...KEYS, 'license_key', 'activation_id'] : [...KEYS, 'rephrase_id'];
  const extra = Object.hasOwn(b, 'consent') ? 1 : 0;
  if (Object.keys(b).length !== keys.length + extra || !keys.every(k => Object.hasOwn(b, k))) return null;
  if (!isUuid(b.card) || typeof b.style !== 'string' || !Object.hasOwn(STYLES, b.style)) return null;
  if (typeof b.text !== 'string' || b.text.trim() === '') return null;
  if (typeof b.app !== 'string' || !APP.test(b.app)) return null;
  if (!LANGS.includes(b.lang)) return null;
  const common = { card: b.card.toLowerCase(), style: b.style, text: b.text, consent: b.consent };
  if (licensed) {
    if (typeof b.license_key !== 'string' || !LICENSE_KEY.test(b.license_key) || !isUuid(b.activation_id)) return null;
    return { ...common, license: { key: b.license_key, activation: b.activation_id.toLowerCase() } };
  }
  if (!isUuid(b.rephrase_id)) return null;
  return { ...common, rephraseId: b.rephrase_id.toLowerCase() };
}

const isUuid = s => typeof s === 'string' && UUID.test(s);
const hash = (salt, kind, value) => createHmac('sha256', salt).update(`${kind}\0${value}`).digest('base64url');

/**
 * The server settings, or null (Rephrase answers "off") when the switch REPHRASE_ON isn't "1", a secret, ID or the
 * consent version is missing, or a limit isn't a number. Defaults: 20 cards to start, then 2 a day; 20 a day with a
 * license; $10 a month, with $2 each for the starting and the daily slice.
 */
function settings(env) {
  if (env.REPHRASE_ON !== '1') return null;
  const {
    REPHRASE_SALT: salt, CLOUDFLARE_API_TOKEN: cfToken, CLOUDFLARE_ACCOUNT_ID: cfAccount, REPHRASE_POLAR_ORG: polarOrg,
    REPHRASE_CONSENT: consent,
  } = env;
  if (!salt || salt.length < 16 || !cfToken || !/^[0-9a-f]{32}$/i.test(cfAccount ?? '') || !isUuid(polarOrg)) return null;
  if (typeof consent !== 'string' || !CONSENT.test(consent)) return null;
  const limits = {
    start: whole(env.REPHRASE_START, 20),
    free: whole(env.REPHRASE_FREE_DAILY, 2),
    cap: whole(env.REPHRASE_PAID_DAILY, 20),
    budgetMicro: dollars(env.REPHRASE_BUDGET_USD, 10),
    sliceMicro: dollars(env.REPHRASE_SLICE_USD, 2),
  };
  if (Object.values(limits).includes(null)) return null;
  return { salt, cfToken, cfAccount, polarOrg, consent, limits };
}
const unset = raw => raw === undefined || raw.trim() === '';
const whole = (raw, fallback) => (unset(raw) ? fallback : /^\d{1,7}$/.test(raw.trim()) ? Number(raw) : null);
/** Dollars as millionths of a dollar. */
function dollars(raw, fallback) {
  if (unset(raw)) return Math.round(fallback * 1e6);
  return /^\d{1,6}(\.\d{1,6})?$/.test(raw.trim()) ? Math.round(Number(raw) * 1e6) : null;
}

/** For tests only: forget the rate-limit counts and the licenses Polar said were valid. */
export function resetForTests() { rate.reset(); licenses = new Map(); }
