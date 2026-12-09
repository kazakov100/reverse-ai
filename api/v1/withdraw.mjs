// POST /api/v1/withdraw: the withdrawal form on /manage ("Withdraw from contract here", then "Confirm withdrawal").
// Body: JSON {name, email, ref (license key or order number, optional), mode ('withdraw' | 'end_now')} from the
// page's script, or the same fields as an ordinary form post (application/x-www-form-urlencoded) when the browser runs
// no JavaScript; that one gets an HTML receipt page back instead of JSON.
// Always accepted and acknowledged; the answer is the same whatever matched (see api/_withdraw.mjs for the flow).
import {
  reply, settings, matchReference, settle, report, notice, script, seal, linkFor, limiter, LINK_DAYS,
} from '../_withdraw.mjs';
import { isFormPost, formFields, receiptPage, statusPage } from '../_pages.mjs';

const MAX_BYTES = 2048;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const REF = /^[A-Za-z0-9-]{4,64}$/;   // a license key (PREFIX-1C285B2D-…) or an order ID
const CONTROL = /[\u0000-\u001f\u007f]/;
const MODES = new Set(['withdraw', 'end_now']);

// a person fills this in by hand: 6 tries in 10 minutes per address, 60 in all per instance
const limit = limiter(600_000, 6, 60);

export async function POST(request) {
  const html = isFormPost(request);
  const fail = (code, status) => (html ? statusPage(status) : reply(code, { status }));
  if (Number(request.headers.get('content-length') || 0) > MAX_BYTES) return fail(413, 'invalid');
  const raw = await request.text();
  if (Buffer.byteLength(raw) > MAX_BYTES) return fail(413, 'invalid');
  const input = html ? check(formFields(raw)) : parse(raw);
  if (!input) return fail(400, 'invalid');
  if (!limit.allow(request)) return fail(429, 'too_many');

  // the notice time is now, when the declaration arrives, whatever happens next
  const req = { ...input, noticeAt: new Date().toISOString() };
  const emailed = await script('receipt', req);
  await proceed(req, new URL(request.url).origin, emailed);
  const answer = { status: 'received', receivedAt: req.noticeAt, submitted: input, emailed };
  return html ? receiptPage(answer) : reply(200, answer);
}

/**
 * Verify and settle, or send the confirmation link, or hand it to the owner; the owner gets a copy of the notice in
 * every case (notice()). Never throws.
 */
async function proceed(req, origin, emailed) {
  const failed = emailed ? {} : { failed: 'receipt email' };
  const cfg = settings();
  if (!cfg.auto) return notice(req, 'manual', { reason: cfg.why, ...failed });

  let match = null, unreachable = false;
  if (req.ref) {
    try { match = await matchReference(cfg, req.email, req.ref); } catch { unreachable = true; }
  }
  if (match) {
    await notice(req, 'verified', failed);
    return report(req, await settle(cfg, req, match.customer, match.subscriptions));
  }

  // no match, no reference, or Polar unreachable: prove the address first
  const why = unreachable ? 'polar_unreachable' : req.ref ? 'no_match' : 'no_reference';
  if (!cfg.secret) return notice(req, 'manual', { reason: 'no_link_secret', ...failed });
  const expires = new Date(Date.now() + LINK_DAYS * 86_400_000).toISOString();
  const sent = await script('link', { ...req, link: linkFor(origin, seal(req, cfg.secret)), expires });
  return notice(req, sent ? 'unverified' : 'manual', { reason: sent ? why : 'link_email_failed', expires, ...failed });
}

/** {name, email (lower case), ref, mode} from the script's JSON, or null if anything is wrong. */
export function parse(raw) {
  let body;
  try { body = JSON.parse(raw); } catch { return null; }
  return check(body);
}

/** The fields, checked: {name, email (lower case), ref, mode}, or null if anything is missing, unknown, too long or not plain text. */
export function check(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  if (Object.keys(body).some(k => !['name', 'email', 'ref', 'mode'].includes(k))) return null;
  const { name, email, ref = '', mode = 'withdraw' } = body;
  if (typeof name !== 'string' || typeof email !== 'string' || typeof ref !== 'string' || !MODES.has(mode)) return null;
  const n = name.trim().replace(/\s+/g, ' '), e = email.trim().toLowerCase(), r = ref.trim();
  // a name, not a message: these emails go to whatever address is typed in, so no links or markup ride along
  if (n.length < 1 || n.length > 100 || CONTROL.test(n) || /[<>]|https?:|www\.|\/\//i.test(n)) return null;
  if (e.length > 254 || !EMAIL.test(e)) return null;
  if (r !== '' && !REF.test(r)) return null;
  return { name: n, email: e, ref: r, mode };
}

/** For tests only. */
export function resetLimits() { limit.reset(); }
