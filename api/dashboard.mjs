// /dashboard (rewritten here by vercel.json): the owner's private dashboard.
// GET: the sign-in form, or the dashboard page once signed in. POST (form): sign in with DASHBOARD_TOKEN, or sign out.
// The page holds no numbers itself: /assets/typonik/dashboard.js reads them from /api/dashboard/data (signed in only)
// and the public GitHub releases API. No analytics of any kind on this page, never indexed, never cached.
import { clock, limiter, readCapped } from './_shared.mjs';
import { PRIVATE_HEADERS, cookieHeader, issue, same, sampleMode, signedIn, token } from './_dash_auth.mjs';

// sign-in tries, per instance: 10 an hour per address, 100 in all
const limits = limiter({ windowMs: 3_600_000, perAddress: 10, perInstance: 100 });

const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
  + "connect-src 'self' https://api.github.com; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

const html = (status, body, extra = {}) => new Response(body, {
  status, headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': CSP, ...PRIVATE_HEADERS, ...extra },
});
const back = (cookie) => new Response(null, { status: 303, headers: { location: '/dashboard', ...PRIVATE_HEADERS, ...(cookie ? { 'set-cookie': cookie } : {}) } });

const head = title => `<!doctype html>
<html lang="en" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Typonik</title>
<link rel="icon" href="/assets/typonik/logo.svg" type="image/svg+xml">
<link rel="stylesheet" href="/assets/typonik/style.css">
<link rel="stylesheet" href="/assets/typonik/dashboard.css">
</head>`;

const brand = '<span class="dash-brand"><img src="/assets/typonik/logo.svg" alt="" width="24" height="24"> Typonik numbers</span>';

export function loginPage(message = '') {
  return `${head('Sign in')}
<body class="dash">
<main class="dash-login">
${brand}
<form method="post" action="/dashboard">
<label for="token">Dashboard token</label>
<input id="token" name="token" type="password" autocomplete="current-password" required minlength="32" autofocus>
<input type="hidden" name="action" value="login">
<button class="dash-btn" type="submit">Sign in</button>
${message ? `<p class="dash-error" role="alert">${message}</p>` : ''}
</form>
</main>
</body>
</html>
`;
}

export function dashboardPage(sample) {
  return `${head('Dashboard')}
<body class="dash">
<header class="dash-top">
${brand}
${sample ? '<span class="dash-sample">Sample data</span>' : ''}
<div class="dash-range" role="group" aria-label="Period">
<button type="button" data-days="7">7 days</button><button type="button" data-days="30" aria-pressed="true">30 days</button><button type="button" data-days="90">90 days</button>
</div>
<span class="dash-updated"><span id="updated"></span> <button class="dash-link" type="button" id="refresh">Refresh</button></span>
<form method="post" action="/dashboard"><input type="hidden" name="action" value="logout"><button class="dash-link" type="submit">Sign out</button></form>
</header>
<main class="dash-main">

<section class="dash-card" aria-labelledby="h-web">
<h2 id="h-web">Website <span class="dash-sub">our own counts, no cookies</span></h2>
<p class="dash-note" id="site-off"></p>
<div id="site-body">
<div class="dash-tiles" id="site-tiles"></div>
<h3>Visits a day <span class="dash-sub">full days; a visit = arriving from another site or a typed address</span></h3>
<div class="dash-bars" id="visits-chart" role="img" aria-label="Visits a day"></div>
<div class="dash-split">
<div><h3>Countries <span class="dash-sub">visits per finished calendar month (not the period above); under 10 go into Other, and the smallest join it until Other is 10+</span></h3><table class="dash-table" id="countries"></table></div>
<div><h3>Pages <span class="dash-sub">page views</span></h3><table class="dash-table" id="pages"></table></div>
</div>
<div class="dash-split">
<div><h3>Download clicks <span class="dash-sub">by button</span></h3><table class="dash-table" id="places"></table></div>
<div><h3>Mac vs Windows <span class="dash-sub">clicks that name a system, downloads started on /get, “again” links</span></h3><table class="dash-table" id="site-os"></table></div>
</div>
</div>
<p class="dash-note"><b>Your own visits:</b> <span id="self-state"></span> <button class="dash-link" type="button" id="self-toggle" hidden></button><br>
Once excluded, our counts, Umami and Vercel Analytics all skip this browser on typonik.io (one flag kept in this browser; set it once on each browser and computer you use). Visits already counted stay.</p>
<p class="dash-actions"><a class="dash-link" href="https://cloud.umami.is/" rel="noreferrer" target="_blank">Umami</a>
<a class="dash-link" href="https://vercel.com/dashboard" rel="noreferrer" target="_blank">Vercel → reverseai → Analytics</a></p>
</section>


<section class="dash-card" aria-labelledby="h-usage">
<h2 id="h-usage">App usage</h2>
<p class="dash-note">Totals only, with no install ID. “&lt;10” means hidden: under 10 installs, or hidden so that a small number can’t be worked out from the others. UTC days.</p>
<div class="dash-tiles" id="usage-tiles"></div>
<div id="usage-body">
<h3>Update checks a day <span class="dash-sub">≈ installs running that day (app versions that send the check)</span></h3>
<div class="dash-bars" id="checks-chart" role="img" aria-label="Update checks a day"></div>
<p class="dash-note dash-week-note">Weekly reports, last finished week (<span id="week-label"></span>, Monday–Sunday UTC). Each install sends one a week; the week still running is not shown.</p>
<div class="dash-split">
<div><h3>Days used, last 7 <span class="dash-sub">per report</span></h3><table class="dash-table" id="days-used"></table></div>
<div><h3>Install age <span class="dash-sub">same reports, counted on their own</span></h3><table class="dash-table" id="ages"></table></div>
</div>
<h3>By week <span class="dash-sub">finished weeks; active = reports with 1+ days used</span></h3>
<table class="dash-table" id="weeks"></table>
</div>
</section>

<section class="dash-card" aria-labelledby="h-downloads">
<h2 id="h-downloads">Downloads <span class="dash-sub">GitHub release files, all time</span></h2>
<div class="dash-tiles" id="dl-tiles"></div>
<table class="dash-table" id="downloads"></table>
<p class="dash-note" id="dl-note"></p>
</section>
</main>
<script src="/assets/typonik/dashboard.js"></script>
</body>
</html>
`;
}

export async function GET(request) {
  if (!token() && !sampleMode()) return html(503, loginPage('The dashboard is not set up: DASHBOARD_TOKEN is missing.'));
  return signedIn(request) ? html(200, dashboardPage(sampleMode())) : html(200, loginPage());
}

export async function POST(request) {
  const raw = await readCapped(request, 1024);
  const form = new URLSearchParams(raw ?? '');
  if (form.get('action') === 'logout') return back(cookieHeader(null));
  const secret = token();
  if (!secret) return html(503, loginPage('The dashboard is not set up: DASHBOARD_TOKEN is missing.'));
  if (!limits.allowed(request, clock.now())) return html(429, loginPage('Too many tries. Wait an hour.'));
  if (raw === null || !same(form.get('token') || '', secret)) return html(401, loginPage('That token is not right.'));
  return back(cookieHeader(issue(secret)));
}

/** For tests only: forget the rate-limit counts. */
export function resetLimits() { limits.reset(); }
