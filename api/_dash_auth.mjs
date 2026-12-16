// The owner's dashboard sign-in. One secret, DASHBOARD_TOKEN (a Vercel env var, 32+ characters), typed once into
// the login form; the server then sets an httpOnly cookie holding an expiry and an HMAC of it keyed by the token.
// Nothing is stored server-side, and changing DASHBOARD_TOKEN signs every browser out.
// Files starting with _ in api/ are not routes on Vercel.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { clock } from './_shared.mjs';

export const COOKIE = 'typonik_dash';
export const MAX_AGE_S = 30 * 86_400;
const MIN_TOKEN = 32;

/** The configured token, or null when it is missing or too short (then the dashboard answers 503). */
export function token() {
  const t = process.env.DASHBOARD_TOKEN || '';
  return t.length >= MIN_TOKEN ? t : null;
}

const digest = s => createHash('sha256').update(String(s)).digest();
/** Constant-time comparison of two strings of any length. */
export const same = (a, b) => timingSafeEqual(digest(a), digest(b));

const sign = (secret, exp) => createHmac('sha256', secret).update(`typonik-dashboard|${exp}`).digest('base64url');

/** The cookie value for a fresh sign-in: "<expiry seconds>.<hmac>". */
export function issue(secret) {
  const exp = Math.floor(clock.now() / 1000) + MAX_AGE_S;
  return `${exp}.${sign(secret, exp)}`;
}

/** The Set-Cookie header: httpOnly, Secure, SameSite=Strict, the whole site, 30 days (or cleared). */
export const cookieHeader = value => value
  ? `${COOKIE}=${value}; Path=/; Max-Age=${MAX_AGE_S}; HttpOnly; Secure; SameSite=Strict`
  : `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;

/** Whether the request carries a valid, unexpired dashboard cookie. */
export function signedIn(request) {
  const secret = token();
  if (!secret) return false;
  const raw = (request.headers.get('cookie') || '').split(/;\s*/).find(c => c.startsWith(`${COOKIE}=`));
  const m = /^(\d{1,12})\.([A-Za-z0-9_-]{43})$/.exec(raw ? raw.slice(COOKIE.length + 1) : '');
  if (!m) return false;
  if (Number(m[1]) * 1000 <= clock.now()) return false;
  return same(m[2], sign(secret, m[1]));
}

/** Sample data only on a local machine (never on Vercel), and only when DASHBOARD_SAMPLE=1. */
export const sampleMode = () => process.env.DASHBOARD_SAMPLE === '1' && !process.env.VERCEL;

/** Headers every dashboard answer carries: never cached, never indexed, never framed, no referrer. */
export const PRIVATE_HEADERS = {
  'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY',
};
