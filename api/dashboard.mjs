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

const brand = '<span class="dash-brand"><img src="/assets/typonik/logo.svg" alt="" width="22" height="22"> Typonik <span class="dash-brand-sub">numbers</span></span>';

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
<div class="dash-tools">
<span class="dash-updated" id="updated"></span>
<button class="dash-icon" type="button" id="refresh" title="Refresh" aria-label="Refresh">↻</button>
<form method="post" action="/dashboard"><input type="hidden" name="action" value="logout"><button class="dash-quiet" type="submit">Sign out</button></form>
</div>
</header>
<main class="dash-main">

<section class="dash-kpis" id="kpis" aria-label="Key numbers"></section>

<section class="dash-card" aria-labelledby="h-web">
<header class="dash-card-head"><h2 id="h-web">Website</h2><span class="dash-meta" id="site-range"></span></header>
<p class="dash-empty" id="site-off" hidden></p>
<div id="site-body">
<div class="dash-chart" id="visits-chart" role="img" aria-label="Visits a day"></div>
<div class="dash-grid">
<div><h3>Top pages <span class="dash-meta">views</span></h3><div class="dash-list" id="pages"></div></div>
<div><h3>Download clicks <span class="dash-meta">by button</span></h3><div class="dash-list" id="places"></div></div>
<div class="dash-wide"><h3>Mac vs Windows</h3><div class="dash-splits" id="site-os"></div></div>
<div class="dash-wide"><h3>Countries <span class="dash-meta">visits per finished month</span></h3><div class="dash-scroll"><table class="dash-table" id="countries"></table></div></div>
</div>
</div>
</section>

<section class="dash-card" aria-labelledby="h-usage">
<header class="dash-card-head"><h2 id="h-usage">App</h2><span class="dash-meta" id="usage-range"></span></header>
<p class="dash-empty" id="usage-off" hidden></p>
<div id="usage-body">
<div class="dash-grid">
<div class="dash-wide"><h3>Update checks a day <span class="dash-meta" id="checks-avg"></span></h3><div class="dash-chart" id="checks-chart" role="img" aria-label="Update checks a day"></div></div>
<div><h3>Mac vs Windows <span class="dash-meta" id="os-day"></span></h3><div id="os-split"></div></div>
<div><h3>Weekly report <span class="dash-meta" id="week-label"></span></h3><div class="dash-minis" id="week-tiles"></div></div>
<div><h3>Days used of 7</h3><div class="dash-list" id="days-used"></div></div>
<div><h3>Install age</h3><div class="dash-list" id="ages"></div></div>
<div class="dash-wide"><h3>By week</h3><div class="dash-scroll"><table class="dash-table" id="weeks"></table></div></div>
</div>
</div>
</section>

<section class="dash-card" aria-labelledby="h-downloads">
<header class="dash-card-head"><h2 id="h-downloads">Downloads</h2><span class="dash-meta">GitHub release files, all time, pre-releases not counted</span></header>
<div id="dl-split"></div>
<div class="dash-scroll"><table class="dash-table" id="downloads"></table></div>
<p class="dash-empty" id="dl-note" hidden></p>
</section>
</main>

<footer class="dash-foot">
<p class="dash-self"><span id="self-state"></span> <button class="dash-quiet" type="button" id="self-toggle" hidden></button></p>
<ul class="dash-notes">
<li><b>UTC days, full days only.</b> Today is left out until it ends; weeks run Monday–Sunday and only finished weeks show.</li>
<li><b>&lt;10 = hidden:</b> under 10, or hidden so a small number can’t be worked out from the others. Hatched = hidden, in charts, lists and split bars.</li>
<li><b>Visits</b> = arriving on typonik.io from another site or a typed address, our own count with no cookies. <b>Download clicks</b> = presses on a Download button. Both start on 17 Dec; earlier days (yours and testing) are kept but not shown.</li>
<li><b>Countries</b> come per finished calendar month, not for the period picked, so no small number shows up by comparing periods. Countries under 10 go into Other.</li>
<li><b>Update checks</b> ≈ installs running that day (the app’s automatic daily check). <b>Active installs</b> = weekly reports with 1+ days used. No install ID, totals only.</li>
<li><b>Downloads</b> are GitHub’s per-file counts of published releases; pre-releases (the candidates for you and QA) and drafts never count. The updater never downloads them itself, but GitHub also counts direct links, retries and bots. “New” leaves out the 130 from before 17 Dec (yours and testing) and the installers this browser started while it isn’t counted.</li>
<li><b>This browser</b>: once not counted, our counts, Umami and Vercel Analytics all skip it on typonik.io (a flag in this browser; set it on each browser you use).</li>
</ul>
<p class="dash-links"><a href="https://cloud.umami.is/" rel="noreferrer" target="_blank">Umami</a> · <a href="https://vercel.com/dashboard" rel="noreferrer" target="_blank">Vercel Analytics</a></p>
</footer>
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
