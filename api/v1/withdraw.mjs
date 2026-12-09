// POST /api/v1/withdraw: the withdrawal form on /manage ("Withdraw from contract here", then "Confirm withdrawal").
// Body: JSON {name, email, ref (license key or order number, optional), mode ('withdraw' | 'end_now')}.
// Always accepted and acknowledged; the answer is the same whatever matched (see api/_withdraw.mjs for the flow).
import {
  reply, settings, matchReference, settle, report, alert, script, seal, linkFor, limiter, LINK_DAYS,
} from '../_withdraw.mjs';

const MAX_BYTES = 2048;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const REF = /^[A-Za-z0-9-]{4,64}$/;   // a license key (PREFIX-1C285B2D-…) or an order ID
const CONTROL = /[\u0000-\u001f\u007f]/;
const MODES = new Set(['withdraw', 'end_now']);

// a person fills this in by hand: 6 tries in 10 minutes per address, 60 in all per instance
const limit = limiter(600_000, 6, 60);

export async function POST(request) {
  if (Number(request.headers.get('content-length') || 0) > MAX_BYTES) return reply(413, { status: 'invalid' });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > MAX_BYTES) return reply(413, { status: 'invalid' });
  const input = parse(raw);
  if (!input) return reply(400, { status: 'invalid' });
  if (!limit.allow(request)) return reply(429, { status: 'too_many' });

  // the notice time is now, when the declaration arrives, whatever happens next
  const req = { ...input, noticeAt: new Date().toISOString() };
  const emailed = await script('receipt', req);
  if (!emailed) await alert(req, 'receipt_failed', 'receipt email not sent');
  await proceed(req, new URL(request.url).origin);
  return reply(200, { status: 'received', receivedAt: req.noticeAt, submitted: input, emailed });
}

/** Verify and settle, or send the confirmation link, or hand it to the owner. Never throws. */
async function proceed(req, origin) {
  const cfg = settings();
  if (!cfg.auto) return alert(req, 'manual', cfg.why);

  let match = null, unreachable = false;
  if (req.ref) {
    try { match = await matchReference(cfg, req.email, req.ref); } catch { unreachable = true; }
  }
  if (match) return report(req, await settle(cfg, req, match.customer, match.subscriptions));

  // no match, no reference, or Polar unreachable: prove the address first
  if (unreachable) await alert(req, 'polar_unreachable', 'link_sent');
  if (!cfg.secret) return alert(req, 'manual', 'no_link_secret');
  const expires = new Date(Date.now() + LINK_DAYS * 86_400_000).toISOString();
  const sent = await script('link', { ...req, link: linkFor(origin, seal(req, cfg.secret)), expires });
  if (!sent) await alert(req, 'manual', 'link_email_failed');
}

/** {name, email (lower case), ref, mode}, or null if anything is missing, unknown, too long or not plain text. */
export function parse(raw) {
  let body;
  try { body = JSON.parse(raw); } catch { return null; }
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
