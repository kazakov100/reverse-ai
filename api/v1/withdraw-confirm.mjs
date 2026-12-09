// POST /api/v1/withdraw-confirm: the Confirm button on /withdraw-confirm, the page the emailed link opens.
// Body: JSON {token}. The token (api/_withdraw.mjs seal()) holds the original form: name, email, reference, choice and
// the notice time, which stays the form's time. Opening the link does nothing by itself (mail scanners fetch links);
// only this POST acts. It proves the buyer owns the address, so the customer is then found by email in Polar.
import { createHash } from 'node:crypto';
import { reply, settings, unseal, findByEmail, settle, report, alert, limiter } from '../_withdraw.mjs';

const TOKEN = /^[A-Za-z0-9_-]{40,2000}$/;
const limit = limiter(600_000, 10, 60);
// tokens confirmed in the last 10 minutes on this instance: a double click runs once
const recent = new Map();

export async function POST(request) {
  if (Number(request.headers.get('content-length') || 0) > 4096) return reply(413, { status: 'invalid' });
  let token = '';
  try { token = (await request.json())?.token; } catch { /* below */ }
  if (typeof token !== 'string' || !TOKEN.test(token)) return reply(400, { status: 'invalid' });
  if (!limit.allow(request)) return reply(429, { status: 'too_many' });

  const cfg = settings();
  if (!cfg.secret) return reply(503, { status: 'unavailable' });
  const opened = unseal(token, cfg.secret);
  if (!opened) return reply(400, { status: 'invalid' });
  const { req } = opened;
  if (opened.expired) {
    await alert(req, 'manual', 'link_expired', { verified: false });   // the notice still counts from the form time
    return reply(410, { status: 'expired' });
  }

  const now = Date.now(), id = createHash('sha256').update(token).digest('base64url');
  for (const [k, t] of recent) if (now - t > 600_000) recent.delete(k);
  if (recent.has(id)) return reply(200, { status: 'confirmed' });
  recent.set(id, now);

  if (!cfg.auto) {
    await alert(req, 'manual', cfg.why, { verified: true });
    return reply(200, { status: 'confirmed' });
  }
  let found;
  try {
    found = await findByEmail(cfg, req.email);
  } catch {
    recent.delete(id);   // let the buyer try the same link again
    await alert(req, 'polar_unreachable', 'confirm_retry', { verified: true });
    return reply(503, { status: 'retry' });
  }
  const result = found
    ? await settle(cfg, req, found.customer, found.subscriptions)
    : { outcome: 'not_found', reason: 'no_customer_with_this_email', amount: 0, tax: null, currency: '', order: '' };
  await report(req, result);
  return reply(200, { status: 'confirmed' });
}

/** For tests only. */
export function resetLimits() { limit.reset(); recent.clear(); }
