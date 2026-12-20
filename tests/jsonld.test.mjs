// JSON-LD on the home pages (LLM findability plan §2.3): it parses, and it only restates what the page itself says.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HOMES, withJsonld } from '../scripts/home-jsonld.mjs';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const lds = html => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => JSON.parse(m[1]));
// the page's visible words, independent of the generator: tags out, the few entities the pages use decoded
const words = html => html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, '')
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ');

const FIRST_Q = { en: 'Does it catch a single word?', he: 'הוא מתקן גם מילה בודדת?' };
const LAST_Q = { en: 'Hebrew next to Russian, Ukrainian or Arabic keyboards', he: 'מקלדת עברית לצד מקלדת רוסית, אוקראינית או ערבית' };

for (const home of HOMES) {
  test(`${home.file}: a SoftwareApplication and an FAQPage that parse, in <head> after lang.js`, () => {
    const html = read(home.file);
    const head = html.slice(0, html.indexOf('</head>'));
    const all = lds(html);
    assert.equal(all.length, 2);
    assert.equal(lds(head).length, 2, 'both in <head>');
    assert.ok(head.indexOf('application/ld+json') > head.indexOf('/assets/typonik/lang.js'), 'after lang.js');
    assert.deepEqual(all.map(x => x['@type']), ['SoftwareApplication', 'FAQPage']);
    for (const x of all) assert.equal(x['@context'], 'https://schema.org');
  });

  test(`${home.file}: SoftwareApplication restates the page: name, canonical, meta description, Mac and Windows, /get`, () => {
    const html = read(home.file);
    const app = lds(html)[0];
    assert.equal(app.name, 'Typonik');
    assert.ok(html.includes(`<link rel="canonical" href="${app.url}">`));
    assert.equal(app.inLanguage, home.lang);
    assert.match(html, new RegExp(`<html lang="${home.lang}"`));
    assert.ok(html.includes(`<meta name="description" content="${app.description}">`), 'the meta description, word for word');
    assert.equal(app.applicationCategory, 'UtilitiesApplication');
    assert.equal(app.operatingSystem, 'macOS, Windows');
    const t = words(html);
    assert.ok(home.lang === 'en' ? /Mac and Windows/.test(t) : /במק ובווינדוס|למק ולווינדוס/.test(t), 'the page names both platforms');
    assert.equal(app.downloadUrl, home.get);
    assert.ok(html.includes(`href="${home.get.replace('https://typonik.io', '')}`), 'the page links its download page');
  });

  test(`${home.file}: no price, offer, rating, version or "free" claim in the JSON-LD`, () => {
    for (const x of lds(read(home.file))) {
      const s = JSON.stringify(x);
      assert.doesNotMatch(s, /"(offers|price|priceCurrency|aggregateRating|review|softwareVersion|version)"/, 'no such keys');
      assert.doesNotMatch(s, /\bfree\b|חינם/i, 'no free claim');
      assert.doesNotMatch(s, /\d+\.\d+\.\d+/, 'no version number');
    }
  });

  test(`${home.file}: FAQPage is the "Good to know" list, every question and answer as the page shows it`, () => {
    const html = read(home.file);
    const faq = lds(html)[1];
    assert.equal(faq.url, lds(html)[0].url);
    const sec = html.match(/<section class="faq" id="faq">([\s\S]*?)<\/section>/)[1];
    const summaries = [...sec.matchAll(/<summary>([\s\S]*?)<\/summary>/g)].map(m => words(m[1]).trim());
    assert.equal(faq.mainEntity.length, summaries.length);
    assert.equal(faq.mainEntity.length, 7);
    assert.deepEqual(faq.mainEntity.map(q => q.name), summaries);
    assert.equal(faq.mainEntity[0].name, FIRST_Q[home.lang]);
    assert.equal(faq.mainEntity.at(-1).name, LAST_Q[home.lang]);
    const t = words(sec);
    for (const q of faq.mainEntity) {
      assert.equal(q['@type'], 'Question');
      assert.equal(q.acceptedAnswer['@type'], 'Answer');
      assert.ok(q.acceptedAnswer.text.length > 20, q.name);
      assert.ok(t.includes(q.acceptedAnswer.text), `answer appears on the page as is: ${q.name}`);
      assert.doesNotMatch(q.acceptedAnswer.text, /<|>/);
    }
  });

  test(`${home.file}: the JSON-LD is up to date with the page (re-running the generator changes nothing)`, () => {
    const html = read(home.file);
    assert.equal(withJsonld(home, html), html, 'run: node scripts/home-jsonld.mjs');
  });
}

test('the generator escapes "<" so page text can never close the script tag', () => {
  const home = { file: 'x', lang: 'en', url: 'https://typonik.io/', get: 'https://typonik.io/get' };
  const html = '<html lang="en"><head><meta name="description" content="a &lt;/script&gt; b"></head><body>'
    + '<section class="faq" id="faq"><details><summary>Q?</summary><p>An answer with </script> inside it.</p></details></section></body></html>';
  const out = withJsonld(home, html);
  const blocks = lds(out);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].description, 'a </script> b');
  assert.equal((out.match(/<\/script>/g) || []).length, 3, 'only the two closing tags plus the one in the body');
});
