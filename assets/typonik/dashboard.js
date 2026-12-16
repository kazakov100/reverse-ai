// The owner's dashboard (/dashboard). Reads the usage totals from /api/dashboard/data (signed in, already masked:
// "<10" for anything from fewer than 10 installs) and per-file download counts from GitHub's public releases API.
// No analytics and no cookies of its own. The one thing it stores in the browser is Umami's opt-out flag, and only
// when you press "Don't count them" (see SELF below).
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const fmt = n => (typeof n === 'number' ? n.toLocaleString('en-US') : String(n));
  const AGE_LABELS = { lt1w: 'Under 1 week', '1to4w': '1–4 weeks', '1to3m': '1–3 months', gt3m: 'Over 3 months' };
  const RELEASES = 'https://api.github.com/repos/kazakov100/reverse-ai/releases?per_page=100';
  // the release files people download; the names changed from reverse.ai-* to Typonik-* in 0.1.14
  const KINDS = [
    { key: 'dmg', label: 'Mac .dmg', test: n => /-mac\.dmg$/i.test(n) },
    { key: 'pkg', label: 'Mac .pkg', test: n => /-mac\.pkg$/i.test(n) },
    { key: 'win', label: 'Windows .zip', test: n => /-windows\.zip$/i.test(n) },
  ];

  const el = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
  const tile = (label, value, sub) => {
    const t = el('div', null, 'dash-tile');
    t.append(el('span', label, 'dash-tile-label'), el('strong', fmt(value)));
    if (sub) t.append(el('span', sub, 'dash-sub'));
    return t;
  };
  const table = (node, header, rows) => {
    node.replaceChildren();
    const thead = el('thead'), tr = el('tr');
    header.forEach((h, i) => tr.append(el('th', h, i ? 'num' : null)));
    thead.append(tr);
    const tbody = el('tbody');
    rows.forEach(r => {
      const row = el('tr', null, r.cls);
      r.cells.forEach((c, i) => row.append(el(i ? 'td' : 'th', fmt(c), i ? 'num' : null)));
      tbody.append(row);
    });
    node.append(thead, tbody);
  };
  const short = day => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

  function bars(node, series) {
    node.replaceChildren();
    const max = Math.max(10, ...series.map(p => (typeof p.n === 'number' ? p.n : 0)));
    series.forEach(p => {
      const hidden = typeof p.n !== 'number';
      const b = el('span', null, hidden ? 'dash-bar is-hidden' : 'dash-bar');
      b.style.setProperty('--h', `${hidden ? 100 : Math.max(2, (p.n / max) * 100)}%`);
      b.title = `${short(p.day)}: ${fmt(p.n)}`;
      node.append(b);
    });
    const axis = el('div', null, 'dash-axis');
    axis.append(el('span', short(series[0].day)), el('span', `max ${fmt(max)}`), el('span', short(series[series.length - 1].day)));
    node.append(axis);
  }

  function showUsage(data) {
    const tiles = $('usage-tiles');
    tiles.replaceChildren();
    $('usage-body').hidden = !data.usage;
    if (!data.usage) { tiles.append(el('p', data.error || 'No usage totals yet.', 'dash-note')); return; }
    const u = data.usage, last = u.updateChecks.series[u.updateChecks.series.length - 1];
    tiles.append(
      tile('Update checks', last.n, `${short(last.day)}, the last full day`),
      tile('Update checks a day', u.updateChecks.dayAverage ?? '—',
        u.updateChecks.dayAverage == null ? 'hidden: a day under 10 in the period' : `average, last ${u.days} days`),
      tile('Active installs', u.weekly.active, `week of ${short(u.weekly.from)}, 1+ days used`),
      tile('Weekly reports', u.weekly.daysUsed.total, `week of ${short(u.weekly.from)}`),
      tile('Mac', u.updateChecks.yesterday.parts.mac, `update checks, ${short(u.updateChecks.yesterday.day)}`),
      tile('Windows', u.updateChecks.yesterday.parts.windows, `update checks, ${short(u.updateChecks.yesterday.day)}`),
    );
    $('week-label').textContent = `${short(u.weekly.from)} – ${short(u.weekly.to)}`;
    bars($('checks-chart'), u.updateChecks.series);
    table($('days-used'), ['Days used', 'Installs'],
      Object.entries(u.weekly.daysUsed.parts).map(([k, n]) => ({ cells: [`${k} of 7`, n] })));
    table($('ages'), ['Installed', 'Installs'],
      Object.entries(u.weekly.ages.parts).map(([k, n]) => ({ cells: [AGE_LABELS[k] || k, n] })));
    table($('weeks'), ['Week (Mon–Sun)', 'Weekly reports', 'Active installs'],
      u.weeks.map(w => ({ cells: [`${short(w.from)} – ${short(w.to)}`, w.reports, w.active] })));
  }

  const PAGE_LABELS = { home: 'Home', home_he: 'Home (Hebrew)', get: 'Download page', get_he: 'Download page (Hebrew)',
    privacy: 'Privacy', terms: 'Terms', it: 'IT teams', manage: 'Manage', thanks: 'Thanks', other: 'Other' };
  const PLACE_LABELS = { top: 'Top bar', hero: 'Hero', hero_other: 'Hero, other system', bottom: 'Bottom' };
  let countryName = c => c.toUpperCase();
  try { const dn = new Intl.DisplayNames(['en'], { type: 'region' }); countryName = c => (c === 'xx' ? 'Unknown' : dn.of(c.toUpperCase()) || c); } catch { /* codes */ }

  function showSite(data) {
    const s = data.site, off = !s || (s.visits === 0 && s.views === 0);
    $('site-off').textContent = !s ? (data.error || '') : off ? 'No website counts yet. They start once SITE_COUNTS=on is set in Vercel (after the privacy page says so).' : '';
    $('site-body').hidden = off;
    if (off) return;
    const c = s.clicks, n = o => Object.values(o).reduce((a, b) => a + b, 0);
    $('site-tiles').replaceChildren(
      tile('Visits', s.visits, `last ${s.series.length} days`), tile('Page views', s.views),
      tile('Download clicks', n(c.places), 'all buttons'), tile('Downloads started', n(c.started), 'on /get, from a button'),
    );
    bars($('visits-chart'), s.series);
    const month = t => new Date(`${t.from}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    table($('countries'), ['Country', ...s.countries.map(month)], (() => {
      const keys = [...new Set(s.countries.flatMap(t => Object.keys(t.parts)))].sort((a, b) => (a === 'other') - (b === 'other'));
      return keys.map(k => ({ cells: [k === 'other' ? 'Other' : countryName(k), ...s.countries.map(t => t.parts[k] ?? '–')] }));
    })());
    table($('pages'), ['Page', 'Views'], Object.entries(s.pages).map(([k, v]) => ({ cells: [PAGE_LABELS[k] || k, v] })));
    table($('places'), ['Button', 'Clicks'], Object.entries(c.places).map(([k, v]) => ({ cells: [PLACE_LABELS[k] || k, v] })));
    table($('site-os'), ['', 'Mac', 'Windows'], [
      { cells: ['Clicks', c.os.mac || 0, c.os.win || 0] }, { cells: ['Downloads started', c.started.mac || 0, c.started.win || 0] },
      { cells: ['“Download again”', c.again.mac || 0, c.again.win || 0] },
    ]);
  }

  function showDownloads(releases, note) {
    const rows = releases.filter(r => !r.draft).map(r => {
      const per = Object.fromEntries(KINDS.map(k => [k.key, 0]));
      (r.assets || []).forEach(a => { const k = KINDS.find(x => x.test(a.name)); if (k) per[k.key] += a.download_count; });
      return { tag: r.tag_name.replace(/^v/, '').replace(/-beta$/, ''), date: (r.published_at || '').slice(0, 10), per };
    });
    const sum = key => rows.reduce((s, r) => s + r.per[key], 0);
    const mac = sum('dmg') + sum('pkg'), win = sum('win');
    $('dl-tiles').replaceChildren(
      tile('All downloads', mac + win), tile('Mac', mac, '.dmg + .pkg'), tile('Windows', win, '.zip'),
      tile('Latest release', rows.length ? rows[0].per.dmg + rows[0].per.pkg + rows[0].per.win : 0, rows.length ? rows[0].tag : ''),
    );
    const line = r => [`${r.tag}  ·  ${r.date}`, ...KINDS.map(k => r.per[k.key]), KINDS.reduce((s, k) => s + r.per[k.key], 0)];
    table($('downloads'), ['Release', ...KINDS.map(k => k.label), 'Total'], [
      ...rows.map(r => ({ cells: line(r) })),
      { cls: 'is-total', cells: ['All releases', sum('dmg'), sum('pkg'), sum('win'), mac + win] },
    ]);
    $('dl-note').textContent = note;
  }

  async function loadDownloads(sample) {
    if (sample) { showDownloads(sample, 'Sample data.'); return; }
    try {
      const res = await fetch(RELEASES, { headers: { accept: 'application/vnd.github+json' }, credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!res.ok) throw new Error(String(res.status));
      showDownloads(await res.json(), 'Counted by GitHub per file; the app’s updater never downloads them itself, so these are people.');
    } catch (e) {
      $('dl-note').textContent = `Could not read GitHub releases (${e.message}). Try again in a minute.`;
    }
  }

  // Kept up to date: everything is read again once a day while the page is open, and whenever you come back to the
  // tab after a day away (browsers pause timers in background tabs). "Refresh" reads it all again now.
  const DAY_MS = 86_400_000;
  let releasesLoaded = false, period = 30, loadedAt = 0, latest = 0;
  async function load(days, all = false) {
    period = days;
    const ticket = ++latest;           // only the newest request may draw: a slower older one is dropped
    if (all) releasesLoaded = false;
    document.querySelectorAll('.dash-range button').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.days) === days)));
    try {
      const res = await fetch(`/api/dashboard/data?days=${days}`, { credentials: 'same-origin', cache: 'no-store' });
      if (ticket !== latest) return;
      if (res.status === 401) { location.reload(); return; }
      const data = await res.json();
      if (ticket !== latest) return;
      showUsage(data);
      showSite(data);
      if (!releasesLoaded) { releasesLoaded = true; loadDownloads(data.sample ? data.releases : null); }
      loadedAt = Date.now();
      $('updated').textContent = `Updated ${new Date(loadedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`;
    } catch {
      if (ticket !== latest) return;
      $('usage-tiles').replaceChildren(el('p', 'Could not load the usage totals.', 'dash-note'));
    }
  }

  document.querySelectorAll('.dash-range button').forEach(b => b.addEventListener('click', () => load(Number(b.dataset.days))));
  // Your own visits: Umami's documented opt-out (docs.umami.is/docs/exclude-my-own-visits) is a flag in this
  // browser's storage for the site; the site's Vercel Analytics snippet drops events when it is set too (beforeSend).
  // The dashboard lives on the same site (typonik.io), so it can set it for you.
  const SELF = 'umami.disabled';
  function showSelf() {
    let off = false, ok = true;
    try { off = localStorage.getItem(SELF) === '1'; } catch { ok = false; }
    $('self-state').textContent = !ok ? 'this browser blocks site storage, so it can’t be excluded here.'
      : off ? 'not counted in this browser.' : 'counted in this browser.';
    const btn = $('self-toggle');
    btn.hidden = !ok;
    btn.textContent = off ? 'Count them again' : 'Don’t count them';
  }
  $('self-toggle').addEventListener('click', () => {
    try { if (localStorage.getItem(SELF) === '1') localStorage.removeItem(SELF); else localStorage.setItem(SELF, '1'); } catch { /* shown by showSelf */ }
    showSelf();
  });
  showSelf();

  $('refresh').addEventListener('click', () => load(period, true));
  setInterval(() => load(period, true), DAY_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - loadedAt >= DAY_MS) load(period, true);
  });
  load(30);
})();
