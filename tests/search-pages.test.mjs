// The search pages (0.1.15 promote): how-to EN/HE, comparison EN/HE and llms.txt, from Marketing's final drafts
// (marketing/drafts/2026-12-20-*.md; Legal: legal/sign-offs/2026-12-20-search-pages-compare.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const PAIRS = [
  ['/typed-in-the-wrong-keyboard-layout', '/he/typed-english-instead-of-hebrew'],
  ['/compare', '/he/compare'],
];
const file = p => `${p.slice(1)}.html`;
const text = html => html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('each page: its language, canonical, hreflang pair, the site template and valid JSON-LD', () => {
  for (const [en, he] of PAIRS) {
    for (const [path, lang] of [[en, 'en'], [he, 'he']]) {
      const html = read(file(path));
      assert.match(html, new RegExp(`<html lang="${lang}" dir="${lang === 'he' ? 'rtl' : 'ltr'}">`), path);
      assert.ok(html.includes(`<link rel="canonical" href="https://typonik.io${path}">`), path);
      assert.ok(html.includes(`<link rel="alternate" hreflang="en" href="https://typonik.io${en}">`), path);
      assert.ok(html.includes(`<link rel="alternate" hreflang="he" href="https://typonik.io${he}">`), path);
      for (const css of ['/assets/typonik/base.css', '/assets/typonik/style.css']) assert.ok(html.includes(`href="${css}"`), path);
      assert.match(html, /<header class="nav">/, path);
      assert.match(html, /<footer class="foot">/, path);
      assert.match(html, /<script defer src="\/assets\/typonik\/count\.js"><\/script>/, path);
      const lds = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => JSON.parse(m[1]));
      assert.ok(lds.some(x => x['@type'] === 'FAQPage' && x.mainEntity.length >= 3), path);
      for (const x of lds) assert.equal(JSON.stringify(x).includes('offers'), false, `${path}: no price in JSON-LD`);
    }
  }
});

test('the sitemap lists every new page with its pair', () => {
  const map = read('sitemap.xml');
  for (const [en, he] of PAIRS) {
    for (const loc of [en, he]) assert.ok(map.includes(`<url><loc>https://typonik.io${loc}</loc>`), loc);
    assert.ok(map.includes(`hreflang="he" href="https://typonik.io${he}"`), he);
  }
});

test('copy rules: no draft markers, no Typonik price, accuracy with its scope, no converter promise, no Caps Lock', () => {
  const pages = PAIRS.flat().map(p => [p, text(read(file(p)))]);
  for (const [p, t] of pages) {
    assert.doesNotMatch(t, /⟦|⟧|\[RE-MEASURE\]|only once 0\.1\.15 is live|Engineering/, p);
    assert.doesNotMatch(t, /Caps Lock|converter|coming soon/i, p);
  }
  for (const p of ['/typed-in-the-wrong-keyboard-layout', '/compare']) {
    assert.ok(text(read(file(p))).includes('In our test of version 0.1.14 on Mac and Windows, 3 of 213,582 correctly typed Hebrew and English words were changed automatically.'), p);
  }
  for (const p of ['/he/typed-english-instead-of-hebrew', '/he/compare']) {
    assert.ok(text(read(file(p))).includes('בבדיקה שלנו של גרסה 0.1.14 במק ובווינדוס, 3 מתוך 213,582 מילים בעברית ובאנגלית שהוקלדו נכון שונו לבד.'), p);
  }
  const cmp = read('compare.html');
  assert.match(cmp, /<th scope="row">Latest version shown<\/th><td>0\.1\.15<\/td>/);
  assert.match(cmp, /<th scope="row">Price \(per its page\)<\/th><td>—<\/td>/);
  assert.ok(text(cmp).includes('as of 20 December 2026'), 'the dated competitor note');
  assert.ok(text(read('he/compare.html')).includes('נכון ל-20 בדצמבר 2026'), 'the dated competitor note, HE');
});

test('llms.txt: the final draft with the 0.1.15 Windows line, no markers, links to live pages only', () => {
  const t = read('llms.txt');
  assert.match(t, /^# Typonik\n/);
  assert.ok(t.includes('Windows 10 (version 1809 or later) or 11 (64-bit).'));
  assert.ok(t.includes('version 0.1.14 on Mac and Windows'));
  assert.doesNotMatch(t, /⟦|⟧|Rephrase|free|price/i);
  for (const m of t.matchAll(/\(https:\/\/typonik\.io(\/[^)]*)\)/g)) {
    const p = m[1];
    const f = p === '/get' ? 'get/index.html' : p === '/index.he' ? 'index.he.html' : `${p.slice(1)}.html`;
    assert.ok(read(f).length > 0, p);
  }
  const vercel = JSON.parse(read('vercel.json'));
  const h = vercel.headers.find(x => x.source === '/llms.txt');
  assert.deepEqual(h.headers, [{ key: 'Content-Type', value: 'text/plain; charset=utf-8' }]);
});
