// The owner's dashboard (/dashboard). Reads the usage totals from /api/dashboard/data (signed in, already masked:
// "<10" for anything from fewer than 10 installs) and per-file download counts from GitHub's public releases API.
// No analytics and no cookies of its own. The one thing it stores in the browser is the owner's opt-out flag, and only
// when you press "Stop counting it" (see SELF below). It reads one more thing: the owner's own-download tally that
// count.js keeps in this browser while the flag is set (see OWN), to take those downloads off GitHub's counts.
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const fmt = n => (typeof n === 'number' ? n.toLocaleString('en-US') : String(n));
  const AGE_LABELS = { lt1w: 'Under 1 week', '1to4w': '1–4 weeks', '1to3m': '1–3 months', gt3m: 'Over 3 months' };
  const RELEASES = 'https://api.github.com/repos/kazakov100/reverse-ai/releases?per_page=100';
  // the release files people download; the names changed from reverse.ai-* to Typonik-* in 0.1.14
  // GitHub's totals when Assaf set the baseline (17 Dec 2026, 23:09 UTC 16 Dec): all his own and test downloads (dmg +2 on 17 Dec: two test downloads by a screenshot run)
  const BASELINE = { day: '2026-12-17', dmg: 53, pkg: 17, win: 60 };
  const OWN = 'typonik.own_downloads';
  const KINDS = [
    { key: 'dmg', label: 'Mac .dmg', test: n => /-mac\.dmg$/i.test(n) },
    { key: 'pkg', label: 'Mac .pkg', test: n => /-mac\.pkg$/i.test(n) },
    { key: 'win', label: 'Windows .zip', test: n => /-windows\.zip$/i.test(n) },
  ];

  // Downloads by real users: published releases only. Drafts and pre-releases (GitHub's own `prerelease` flag, as the
  // 0.1.15 candidate published for Assaf and QA) never count; their rows show, marked, outside the totals. Then the
  // baseline (everything up to 17 Dec was Assaf and testing) and this browser's own installers (`own`, see OWN) come off.
  // The public site only links to releases/latest/download/..., which is never a pre-release, so `own` is always
  // downloads of counted releases.
  function downloadTotals(releases, own) {
    const n = v => Math.max(0, Math.floor(Number(v)) || 0);
    const mine = own && typeof own === 'object' && !Array.isArray(own) ? { mac: n(own.mac), win: n(own.win) } : { mac: 0, win: 0 };
    const rows = (Array.isArray(releases) ? releases : []).filter(r => r && !r.draft).map(r => {
      const per = Object.fromEntries(KINDS.map(k => [k.key, 0]));
      (r.assets || []).forEach(a => { const k = KINDS.find(x => x.test(a.name)); if (k) per[k.key] += n(a.download_count); });
      return { tag: String(r.tag_name || '').replace(/^v/, '').replace(/-beta$/, ''), date: (r.published_at || '').slice(0, 10), per, counted: !r.prerelease };
    });
    const sums = Object.fromEntries(KINDS.map(k => [k.key, rows.reduce((s, r) => s + (r.counted ? r.per[k.key] : 0), 0)]));
    const mac = sums.dmg + sums.pkg, win = sums.win;
    return { rows, sums, mac, win, own: mine,
      newMac: Math.max(0, mac - BASELINE.dmg - BASELINE.pkg - mine.mac), newWin: Math.max(0, win - BASELINE.win - mine.win) };
  }
  // under node (the unit tests) there is no page: hand over the pure parts and stop
  if (typeof document === 'undefined') { globalThis.typonikDashboard = { downloadTotals, BASELINE }; return; }

  const el = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
  const isNum = v => typeof v === 'number';
  const short = day => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const span = (from, to) => (from === to ? short(from) : `${short(from)} – ${short(to)}`);
  const NO_DATA = 'No data yet: counts appear after the first full day (UTC).';
  // the website's period; it starts no earlier than the day the counts start (site.since), so it can be empty
  const siteSpan = s => (s.series.length ? span(s.series[0].day, s.series[s.series.length - 1].day) : s.since ? `from ${short(s.since)}` : '');

  const kpi = (label, value, meta) => {
    const t = el('div', null, 'dash-kpi');
    t.append(el('span', label, 'dash-kpi-label'), el('strong', fmt(value), isNum(value) ? null : 'is-hidden'), el('span', meta, 'dash-meta'));
    return t;
  };
  const mini = (label, value) => { const t = el('div', null, 'dash-mini'); t.append(el('span', label), el('strong', fmt(value), isNum(value) ? null : 'is-hidden')); return t; };
  const table = (node, header, rows) => {
    node.replaceChildren();
    const thead = el('thead'), tr = el('tr');
    header.forEach((h, i) => tr.append(el('th', h, i ? 'num' : null)));
    thead.append(tr);
    const tbody = el('tbody');
    rows.forEach(r => {
      const row = el('tr', null, r.cls);
      r.cells.forEach((c, i) => row.append(el(i ? 'td' : 'th', fmt(c), i ? (isNum(c) || c === '–' ? 'num' : 'num is-hidden') : null)));
      tbody.append(row);
    });
    node.append(thead, tbody);
  };
  // a ranked list: label, number, and a thin bar against the biggest; "<10" gets a light hatched bar
  function list(node, entries, labels = {}) {
    node.replaceChildren();
    if (!entries.length) { node.append(el('p', 'None yet.', 'dash-meta')); return; }
    const max = Math.max(1, ...entries.map(([, v]) => (isNum(v) ? v : 0)));
    entries.forEach(([k, v]) => {
      const row = el('div', null, 'dash-row'), track = el('div', null, 'dash-track'), fill = el('i', null, isNum(v) ? null : 'is-hidden');
      if (isNum(v)) fill.style.setProperty('--w', `${Math.max(1, (v / max) * 100)}%`);
      track.append(fill);
      row.append(el('b', labels[k] || k), el('span', fmt(v), isNum(v) ? null : 'is-hidden'), track);
      node.append(row);
    });
  }
  // Mac | Windows as one bar; if either side is hidden, the bar is hatched and only the labels show
  function split(node, title, mac, win) {
    const box = el('div', null, 'dash-split');
    if (title) box.append(el('span', title, 'dash-split-title'));
    const shown = isNum(mac) && isNum(win), sum = shown ? mac + win : 0;
    const bar = el('div', null, shown ? 'dash-split-bar' : 'dash-split-bar is-hidden');   // 0 + 0 is an empty bar, not hatched
    if (shown && sum) { const m = el('i'), w = el('i'); m.style.width = `${(mac / sum) * 100}%`; w.style.width = `${(win / sum) * 100}%`; bar.append(m, w); }
    const legend = el('div', null, 'dash-split-legend'), side = (name, v) => {
      const s = el('span'); s.append(el('i', null, 'dot'), `${name} `, el('b', fmt(v)));
      if (shown && sum) s.append(` · ${Math.round((v / sum) * 100)}%`);
      return s;
    };
    legend.append(side('Mac', mac), side('Windows', win));
    box.append(bar, legend);
    node.append(box);
  }

  // daily bars: max labelled at the top of the y-axis; a hidden day is drawn up to the 10 line, light and hatched
  function bars(node, series) {
    node.replaceChildren();
    const max = Math.max(10, ...series.map(p => (isNum(p.n) ? p.n : 0)));
    const nice = max <= 10 ? 10 : Math.ceil(max / 10 ** Math.floor(Math.log10(max))) * 10 ** Math.floor(Math.log10(max));
    const y = el('div', null, 'dash-y'), plot = el('div', null, 'dash-plot'), x = el('div', null, 'dash-x');
    y.append(el('span', fmt(nice)), el('span', fmt(nice / 2)), el('span', '0'));
    series.forEach(p => {
      const b = el('span', null, isNum(p.n) ? 'dash-bar' : 'dash-bar is-hidden');
      b.style.setProperty('--h', `${isNum(p.n) ? (p.n ? Math.max(1.5, (p.n / nice) * 100) : 0) : Math.max(8, (10 / nice) * 100)}%`);
      b.title = `${short(p.day)}: ${fmt(p.n)}`;
      plot.append(b);
    });
    x.append(el('span', short(series[0].day)), el('span', short(series[series.length - 1].day)));
    node.append(y, plot, x);
  }
  const empty = (id, text) => { const e = $(id); e.textContent = text || ''; e.hidden = !text; };

  // the KPI row: one number each from the site, the downloads clicks, the weekly reports and the update checks
  function showKpis(data) {
    const s = data.site, u = data.usage, k = $('kpis');
    const clicks = s ? Object.values(s.clicks.places).reduce((a, b) => a + b, 0) : null;
    const last = u ? u.updateChecks.series[u.updateChecks.series.length - 1] : null;
    k.replaceChildren(
      kpi('Website visits', s ? s.visits : '—', s ? siteSpan(s) : 'not available'),
      kpi('Download clicks', s ? clicks : '—', s ? siteSpan(s) : 'not available'),
      kpi('Active installs', u ? u.weekly.active : '—', u ? `week ${span(u.weekly.from, u.weekly.to)}` : 'not available'),
      kpi('Update checks', last ? last.n : '—', last ? `${short(last.day)}, last full day` : 'not available'),
    );
  }

  function showUsage(data) {
    const u = data.usage;
    // the empty state only when there is nothing at all: no day, no week (the last one or an older one) with a number
    const nothing = u && u.updateChecks.series.every(p => !isNum(p.n)) && !isNum(u.weekly.daysUsed.total)
      && u.weeks.every(w => !isNum(w.reports));
    empty('usage-off', !u ? (data.error || 'Could not load the app numbers.') : nothing ? `${NO_DATA} Anything under 10 stays hidden.` : '');
    $('usage-body').hidden = !u || nothing;
    if (!u || nothing) { $('usage-range').textContent = ''; return; }
    const c = u.updateChecks, ser = c.series;
    $('usage-range').textContent = span(ser[0].day, ser[ser.length - 1].day);
    $('checks-avg').textContent = c.dayAverage == null ? '' : `${fmt(c.dayAverage)} a day on average`;
    bars($('checks-chart'), ser);
    $('os-day').textContent = short(c.yesterday.day);
    $('os-split').replaceChildren();
    split($('os-split'), null, c.yesterday.parts.mac, c.yesterday.parts.windows);
    $('week-label').textContent = span(u.weekly.from, u.weekly.to);
    $('week-tiles').replaceChildren(mini('Reports', u.weekly.daysUsed.total), mini('Active installs', u.weekly.active));
    list($('days-used'), Object.entries(u.weekly.daysUsed.parts).map(([k, n]) => [`${k} day${k === '1' ? '' : 's'}`, n]));
    list($('ages'), Object.entries(u.weekly.ages.parts), AGE_LABELS);
    table($('weeks'), ['Week (Mon–Sun)', 'Reports', 'Active'], u.weeks.map(w => ({ cells: [span(w.from, w.to), w.reports, w.active] })));
  }

  const PAGE_LABELS = { home: 'Home', home_he: 'Home (Hebrew)', get: 'Download page', get_he: 'Download page (Hebrew)',
    privacy: 'Privacy', terms: 'Terms', it: 'IT teams', other: 'Other' };
  const PLACE_LABELS = { top: 'Top bar', hero: 'Hero', hero_other: 'Hero, other system', bottom: 'Bottom' };
  let countryName = c => c.toUpperCase();
  try { const dn = new Intl.DisplayNames(['en'], { type: 'region' }); countryName = c => (c === 'xx' ? 'Unknown' : dn.of(c.toUpperCase()) || c); } catch { /* codes */ }
  const ranked = o => Object.entries(o).sort((a, b) => (isNum(b[1]) ? b[1] : 0) - (isNum(a[1]) ? a[1] : 0));

  function showSite(data) {
    const s = data.site, none = s && ((s.visits === 0 && s.views === 0) || !s.series.length);
    empty('site-off', !s ? (data.error || 'Could not load the website numbers.') : none ? NO_DATA : '');
    $('site-body').hidden = !s || none;
    $('site-range').textContent = s ? siteSpan(s) : '';
    if (!s || none) return;
    const c = s.clicks;
    bars($('visits-chart'), s.series);
    list($('pages'), ranked(s.pages), PAGE_LABELS);
    list($('places'), ranked(c.places), PLACE_LABELS);
    const os = $('site-os');
    os.replaceChildren();
    split(os, 'Download clicks that name a system', c.os.mac || 0, c.os.win || 0);
    split(os, 'Downloads started on /get', c.started.mac || 0, c.started.win || 0);
    if ((c.again.mac || 0) + (c.again.win || 0)) split(os, '“Download again” links', c.again.mac || 0, c.again.win || 0);
    const month = t => new Date(`${t.from}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    const keys = [...new Set(s.countries.flatMap(t => Object.keys(t.parts)))].sort((a, b) => (a === 'other') - (b === 'other'));
    if (!keys.length) { $('countries').replaceChildren(el('caption', 'None yet: the first finished month shows here.', 'dash-meta')); return; }
    table($('countries'), ['Country', ...s.countries.map(month)],
      keys.map(k => ({ cells: [k === 'other' ? 'Other' : countryName(k), ...s.countries.map(t => t.parts[k] ?? '–')] })));
  }

  function showDownloads(releases) {
    // this browser's own installers: count.js keeps that number only in the owner's browser
    let own = null;
    try { own = JSON.parse(localStorage.getItem(OWN) || 'null'); } catch { /* none */ }
    const t = downloadTotals(releases, own), { rows, sums, mac, win, newMac, newWin } = t;
    const box = $('dl-split');
    box.replaceChildren();
    const mineNote = t.own.mac + t.own.win ? `, less ${fmt(t.own.mac + t.own.win)} of yours from this browser` : '';
    split(box, `${fmt(newMac + newWin)} new since ${short(BASELINE.day)}${mineNote}`, newMac, newWin);
    box.append(el('p', 'GitHub counts every file download (direct links, retries, bots), so it can be higher than clicks on the site.', 'dash-meta'));
    box.append(el('p', `${fmt(mac + win)} in all, including ${fmt(BASELINE.dmg + BASELINE.pkg + BASELINE.win)} before ${short(BASELINE.day)} (yours and testing).`, 'dash-meta'));
    const line = r => [`${r.tag} · ${r.date ? short(r.date) : ''}${r.counted ? '' : ' · pre-release, not counted'}`, ...KINDS.map(k => r.per[k.key]), KINDS.reduce((s, k) => s + r.per[k.key], 0)];
    table($('downloads'), ['Release', ...KINDS.map(k => k.label), 'Total'], [
      ...rows.map(r => ({ cells: line(r), cls: r.counted ? null : 'is-muted' })),
      { cls: 'is-total', cells: ['All counted releases', sums.dmg, sums.pkg, sums.win, mac + win] },
    ]);
    empty('dl-note', '');
  }

  async function loadDownloads(sample) {
    if (sample) { showDownloads(sample); return; }
    try {
      const res = await fetch(RELEASES, { headers: { accept: 'application/vnd.github+json' }, credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!res.ok) throw new Error(String(res.status));
      showDownloads(await res.json());
    } catch (e) {
      empty('dl-note', `Could not read GitHub releases (${e.message}). Try again in a minute.`);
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
      showKpis(data);
      showUsage(data);
      showSite(data);
      if (!releasesLoaded) { releasesLoaded = true; loadDownloads(data.sample ? data.releases : null); }
      loadedAt = Date.now();
      $('updated').textContent = `Updated ${new Date(loadedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`;
    } catch {
      if (ticket !== latest) return;
      const failed = { error: 'Could not load the numbers. Try Refresh.' };
      showKpis(failed);
      showUsage(failed);
      showSite(failed);
      if (!releasesLoaded) { releasesLoaded = true; loadDownloads(null); }   // GitHub is read on its own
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
    $('self-state').textContent = !ok ? 'This browser blocks site storage, so it can’t be left out of the counts.'
      : off ? 'This browser isn’t counted ✓' : 'This browser is counted.';
    const btn = $('self-toggle');
    btn.hidden = !ok;
    btn.textContent = off ? 'Count it again' : 'Stop counting it';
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
