// POST /api/v1/withdraw-confirm: the Confirm button on /withdraw-confirm, the page the emailed link opens.
// Body: JSON {token} from the page's script; or, without JavaScript, an ordinary form post (urlencoded) with the code
// pasted from the email in `token` (the whole link works too), answered with an HTML page instead of JSON.
// The token (api/_withdraw.mjs seal()) holds the original form: name, email, reference, choice and the notice time,
// which stays the form's time. Opening the link does nothing by itself (mail scanners fetch links); only this POST
// acts. It proves the buyer owns the address, so the customer is then found by email in Polar.
import { createHash } from 'node:crypto';
import { reply, settings, unseal, findByEmail, settle, report, alert, limiter } from '../_withdraw.mjs';
import { isFormPost, formFields, statusPage } from '../_pages.mjs';

const TOKEN = /^[A-Za-z0-9_-]{40,2000}$/;
const limit = limiter(600_000, 10, 60);
// tokens confirmed in the last 10 minutes on this instance: a double click runs once
const recent = new Map();

export async function POST(request) {
  const html = isFormPost(request);
  const answer = (code, status) => (html ? statusPage(status === 'invalid' ? 'bad_code' : status) : reply(code, { status }));
  if (Number(request.headers.get('content-length') || 0) > 4096) return answer(413, 'invalid');
  let token = '';
  if (html) {
    // pasted by hand: drop spaces and line breaks; take the code out of a whole link
    const pasted = String(formFields(await request.text())?.token ?? '').replace(/\s+/g, '');
    token = /#t=([A-Za-z0-9_-]+)$/.exec(pasted)?.[1] ?? pasted;
  } else {
    try { token = (await request.json())?.token; } catch { /* below */ }
  }
  if (typeof token !== 'string' || !TOKEN.test(token)) return answer(400, 'invalid');
  if (!limit.allow(request)) return answer(429, 'too_many');

  const cfg = settings();
  if (!cfg.secret) return answer(503, 'unavailable');
  const opened = unseal(token, cfg.secret);
  if (!opened) return answer(400, 'invalid');
  const { req } = opened;
  if (opened.expired) {
    await alert(req, 'manual', 'link_expired', { verified: false });   // the notice still counts from the form time
    return answer(410, 'expired');
  }

  const now = Date.now(), id = createHash('sha256').update(token).digest('base64url');
  for (const [k, t] of recent) if (now - t > 600_000) recent.delete(k);
  if (recent.has(id)) return answer(200, 'confirmed');
  recent.set(id, now);

  if (!cfg.auto) {
    await alert(req, 'manual', cfg.why, { verified: true });
    return answer(200, 'confirmed');
  }
  let found;
  try {
    found = await findByEmail(cfg, req.email);
  } catch {
    recent.delete(id);   // let the buyer try the same link again
    await alert(req, 'polar_unreachable', 'confirm_retry', { verified: true });
    return answer(503, 'retry');
  }
  const result = found
    ? await settle(cfg, req, found.customer, found.subscriptions)
    : { outcome: 'not_found', reason: 'no_customer_with_this_email', amount: 0, tax: null, currency: '', order: '' };
  await report(req, result);
  return answer(200, 'confirmed');
}

/** For tests only. */
export function resetLimits() { limit.reset(); recent.clear(); }
