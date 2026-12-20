// Sitemap completeness and lastmod (LLM findability plan §2.5: Bing and IndexNow read it).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileFor, withLastmod } from '../scripts/sitemap-lastmod.mjs';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const map = read('sitemap.xml');
const urls = [...map.matchAll(/<url>([\s\S]*?)<\/url>/g)].map(m => ({
  loc: m[1].match(/<loc>([^<]+)<\/loc>/)[1],
  lastmod: (m[1].match(/<lastmod>([^<]*)<\/lastmod>/) || [])[1],
  alts: [...m[1].matchAll(/hreflang="([^"]+)" href="([^"]+)"/g)].map(a => [a[1], a[2]]),
}));

// every .html the deploy serves: not in .vercelignore, not under the folders it ignores
function deployedPages() {
  const ignored = read('.vercelignore').split('\n').map(s => s.trim()).filter(s => s && !s.startsWith('#'));
  const skip = f => ignored.some(p => (p.endsWith('/') ? f.startsWith(p) : f === p)) || f.startsWith('node_modules/');
  const out = [];
  const walk = dir => {
    for (const e of readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true })) {
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.name.startsWith('.') || skip(e.isDirectory() ? `${rel}/` : rel)) continue;
      if (e.isDirectory()) walk(rel);
      else if (rel.endsWith('.html')) out.push(rel);
    }
  };
  walk('');
  return out.sort();
}

test('every deployed page is in the sitemap, and every sitemap URL is a real page', () => {
  const pages = deployedPages();
  assert.ok(pages.length >= 11, pages.join(', '));
  const files = urls.map(u => fileFor(u.loc));
  assert.deepEqual([...files].sort(), pages);
  for (const f of files) assert.ok(existsSync(new URL(`../${f}`, import.meta.url)), f);
  assert.equal(new Set(urls.map(u => u.loc)).size, urls.length, 'no duplicates');
});

test('each sitemap URL is its page\'s canonical address', () => {
  for (const u of urls) assert.ok(read(fileFor(u.loc)).includes(`<link rel="canonical" href="${u.loc}">`), u.loc);
});

test('every URL has a lastmod: a real date, not in the future, not before the site moved to typonik.io', () => {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' });
  for (const u of urls) {
    assert.match(u.lastmod || '', /^\d{4}-\d{2}-\d{2}$/, u.loc);
    assert.equal(new Date(`${u.lastmod}T00:00:00Z`).toISOString().slice(0, 10), u.lastmod, u.loc);
    assert.ok(u.lastmod <= today, `${u.loc}: ${u.lastmod} is in the future`);
    assert.ok(u.lastmod >= '2026-12-01', u.loc);
  }
});

test('hreflang pairs point both ways', () => {
  const byLoc = new Map(urls.map(u => [u.loc, u]));
  for (const u of urls) {
    for (const [, href] of u.alts) {
      assert.ok(byLoc.has(href), `${u.loc} -> ${href} is listed`);
      assert.ok(byLoc.get(href).alts.some(([, h]) => h === u.loc), `${href} points back to ${u.loc}`);
    }
  }
});

test('the lastmod script: one lastmod per URL, re-run safe, the URL-to-file mapping', () => {
  const once = withLastmod(map, () => '2026-12-01');
  assert.equal(withLastmod(once, () => '2026-12-01'), once);
  assert.equal((once.match(/<lastmod>/g) || []).length, urls.length);
  assert.equal(fileFor('https://typonik.io/'), 'index.html');
  assert.equal(fileFor('https://typonik.io/get'), 'get/index.html');
  assert.equal(fileFor('https://typonik.io/get/he'), 'get/he.html');
  assert.equal(fileFor('https://typonik.io/index.he'), 'index.he.html');
  assert.equal(fileFor('https://typonik.io/he/compare'), 'he/compare.html');
});
