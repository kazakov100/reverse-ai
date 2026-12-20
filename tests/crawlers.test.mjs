// AI crawler access (LLM findability plan, marketing/specs/2026-12-20-llm-discoverability-plan.md §2.1):
// robots.txt lets the AI search and assistant crawlers in, keeps /api/ and /dashboard closed to them,
// and nothing in vercel.json, .vercelignore or the public pages' tags tells them to stay out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// RFC 9309: consecutive User-agent lines open one group; a crawler uses the group naming it, else the * group
function groups(txt) {
  const out = [];
  let cur = null, lastWasAgent = false;
  for (const raw of txt.split('\n')) {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) continue;
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase(), val = m[2].trim();
    if (key === 'user-agent') {
      if (!lastWasAgent) { cur = { agents: [], rules: [] }; out.push(cur); }
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if ((key === 'allow' || key === 'disallow') && cur) cur.rules.push({ allow: key === 'allow', path: val });
    }
  }
  return out;
}
function groupFor(gs, bot) {
  return gs.find(g => g.agents.includes(bot.toLowerCase())) || gs.find(g => g.agents.includes('*'));
}
// longest matching rule wins; Allow wins a tie; an empty Disallow matches nothing
function allowed(group, path) {
  let best = null;
  for (const r of group.rules) {
    if (!r.path || !path.startsWith(r.path)) continue;
    if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r;
  }
  return best ? best.allow : true;
}

const BOTS = ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot', 'PerplexityBot', 'Google-Extended',
  'Claude-User', 'Perplexity-User', 'Applebot-Extended', 'Bingbot', 'Googlebot'];
const PUBLIC = ['/', '/index.he', '/llms.txt', '/get', '/get/he', '/it', '/privacy', '/terms', '/compare', '/he/compare',
  '/typed-in-the-wrong-keyboard-layout', '/he/typed-english-instead-of-hebrew', '/sitemap.xml'];

const USER_DATA = ['/api/v1/daily', '/api/report', '/api/v1/rephrase', '/api/license/claim', '/dashboard', '/dashboard/x', '/manage', '/thanks', '/withdraw-confirm'];

test('robots.txt: every AI crawler in the plan may read the public pages and llms.txt, not /api/ or /dashboard', () => {
  const gs = groups(read('robots.txt'));
  for (const bot of BOTS) {
    const g = groupFor(gs, bot);
    assert.ok(g, bot);
    for (const p of PUBLIC) assert.equal(allowed(g, p), true, `${bot} ${p}`);
    for (const p of USER_DATA) assert.equal(allowed(g, p), false, `${bot} ${p}`);
    assert.equal(g.rules.some(r => !r.allow && r.path === '/'), false, `${bot}: no blanket Disallow`);
  }
  for (const bot of BOTS.slice(0, 7)) assert.ok(gs.some(g => g.agents.includes(bot.toLowerCase())), `${bot} named`);
  assert.match(read('robots.txt'), /^Sitemap: https:\/\/typonik\.io\/sitemap\.xml$/m);
});

test('user data is closed to every crawler: robots.txt for * and each named bot, plus noindex headers', () => {
  const gs = groups(read('robots.txt'));
  for (const bot of [...BOTS, 'SomeNewBot']) for (const p of USER_DATA) assert.equal(allowed(groupFor(gs, bot), p), false, `${bot} ${p}`);
  const v = JSON.parse(read('vercel.json'));
  const tagged = p => (v.headers || []).some(h => new RegExp('^' + h.source + '$').test(p) && h.headers.some(kv => kv.key.toLowerCase() === 'x-robots-tag' && /noindex/.test(kv.value)));
  for (const p of USER_DATA) assert.ok(tagged(p), `noindex header on ${p}`);
});

test('the robots parser itself: a named group replaces *, longest rule wins', () => {
  const gs = groups('User-agent: *\nDisallow: /\n\nUser-agent: A\nUser-agent: B\nAllow: /\nDisallow: /x\n');
  assert.equal(allowed(groupFor(gs, 'c'), '/'), false);
  assert.equal(allowed(groupFor(gs, 'b'), '/'), true);
  assert.equal(allowed(groupFor(gs, 'a'), '/xy'), false);
});

test('vercel.json: no header or redirect keeps crawlers off the public pages', () => {
  const v = JSON.parse(read('vercel.json'));
  for (const h of v.headers || []) {
    for (const kv of h.headers) {
      if (kv.key.toLowerCase() !== 'x-robots-tag') continue;
      assert.match(kv.value, /noindex/);
      const re = new RegExp('^' + h.source + '$');
      for (const p of PUBLIC) assert.equal(re.test(p), false, `X-Robots-Tag must not cover public ${p}`);
    }
  }
  for (const r of v.redirects || []) {
    // the one redirect moves the old host to typonik.io; it must never match typonik.io itself or depend on a user agent
    assert.ok((r.has || []).every(c => c.type === 'host' && c.value !== 'typonik.io'), JSON.stringify(r));
  }
  assert.equal(JSON.stringify(v).toLowerCase().includes('user-agent'), false, 'no user-agent rules');
  assert.equal(existsSync(new URL('../middleware.js', import.meta.url)) || existsSync(new URL('../middleware.ts', import.meta.url)), false, 'no middleware');
});

test('.vercelignore ships robots.txt, sitemap.xml and llms.txt, and the public pages carry no noindex', () => {
  const ignored = read('.vercelignore').split('\n').map(s => s.trim()).filter(s => s && !s.startsWith('#'));
  for (const f of ['robots.txt', 'sitemap.xml', 'llms.txt']) {
    assert.ok(existsSync(new URL(`../${f}`, import.meta.url)), f);
    assert.equal(ignored.some(p => p === f || f.startsWith(p)), false, f);
  }
  const pages = ['index.html', 'index.he.html', 'get/index.html', 'get/he.html', 'it.html', 'privacy.html', 'terms.html',
    'compare.html', 'he/compare.html', 'typed-in-the-wrong-keyboard-layout.html', 'he/typed-english-instead-of-hebrew.html'];
  for (const p of pages) assert.doesNotMatch(read(p), /<meta[^>]+name="(robots|googlebot|bingbot)"[^>]*noindex/i, p);
});
