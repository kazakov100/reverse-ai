// assets/typonik/lang.js: which language a page shows, and when an English page sends the visitor to its Hebrew twin
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SRC = readFileSync(new URL('../assets/typonik/lang.js', import.meta.url), 'utf8');
const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// lang.js in a pretend browser
function run({ languages = ['en-US'], language, stored = {}, search = '', hash = '', he = null, bilingual = false, storageThrows = false, referrer = '', pathname = '/' } = {}) {
  const store = { ...stored }, replaced = [], listeners = [], history = [];
  const root = { lang: 'en', dir: 'ltr' };
  const localStorage = storageThrows
    ? { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } }
    : { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
  const script = { getAttribute: k => (k === 'data-he' ? he : null), hasAttribute: k => k === 'data-bilingual' && bilingual };
  const ctx = {
    navigator: { languages, language }, localStorage, URLSearchParams,
    location: { search, hash, pathname, host: 'typonik.io', replace: u => replaced.push(u) },
    history: { state: null, replaceState: (s, t, u) => history.push(u) },
    document: { currentScript: script, documentElement: root, referrer, addEventListener: (t, f) => listeners.push(f) }, URL,
  };
  ctx.window = ctx;
  vm.runInNewContext(SRC, ctx);
  const click = attrs => listeners.forEach(f => f({ target: { closest: sel => (sel === '[data-lang-choice]' && attrs['data-lang-choice'] ? { getAttribute: k => attrs[k] ?? null } : null) } }));
  return { api: ctx.TypLang, store, replaced, root, click, history };
}

test('Hebrew anywhere in the browser list, any region, he or iw, any case: Hebrew', () => {
  for (const languages of [['he'], ['he-IL'], ['HE-il'], ['iw'], ['iw-IL'], ['en-US', 'he'], ['en-GB', 'ru', 'he-IL'], ['en', 'iw'], [' he-IL '], ['he_IL']]) {
    assert.equal(run({ languages }).api.want(), 'he', JSON.stringify(languages));
  }
});

test('no Hebrew in the list: English (other languages, look-alike codes, empty or missing lists)', () => {
  for (const languages of [['en-US'], ['ru', 'ar', 'fr'], ['hel'], ['hr'], ['heb-x'], ['ihe'], [], undefined]) {
    assert.equal(run({ languages }).api.want(), 'en', JSON.stringify(languages));
  }
  assert.equal(run({ languages: [], language: 'he-IL' }).api.want(), 'he');   // only navigator.language
  assert.equal(run({ languages: undefined, language: 'en-US' }).api.want(), 'en');
});

test('a stored choice wins over the browser, in both directions', () => {
  assert.equal(run({ languages: ['he-IL'], stored: { 'typonik.lang': 'en' } }).api.want(), 'en');
  assert.equal(run({ languages: ['en-US'], stored: { 'typonik.lang': 'he' } }).api.want(), 'he');
  assert.equal(run({ languages: ['he-IL'], stored: { 'typonik.lang': 'fr' } }).api.want(), 'he');   // junk: ignored
});

test('the old "lang" key, written on every load by the old pages, is not a choice', () => {
  assert.equal(run({ languages: ['he-IL'], stored: { lang: 'en' } }).api.want(), 'he');
  assert.equal(run({ languages: ['en-US'], stored: { lang: 'he' } }).api.want(), 'en');
});

test('?lang=he|en wins for this view only and is not stored; other values are ignored', () => {
  let b = run({ languages: ['en-US'], stored: { 'typonik.lang': 'en' }, search: '?lang=he' });
  assert.equal(b.api.want(), 'he');
  assert.equal(b.store['typonik.lang'], 'en');
  assert.equal(run({ languages: ['he'], search: '?lang=en' }).api.want(), 'en');
  assert.equal(run({ languages: ['he'], search: '?lang=fr' }).api.want(), 'he');   // the home page's ?lang=fr preview
});

test('storage blocked: the browser decides, and nothing throws', () => {
  const b = run({ languages: ['he-IL'], storageThrows: true });
  assert.equal(b.api.want(), 'he');
  b.api.choose('en');
  assert.equal(run({ languages: ['en'], storageThrows: true, he: '/index.he' }).replaced.length, 0);
});

test('an English page with a Hebrew twin: a Hebrew visitor is sent there, keeping the query and the hash', () => {
  let b = run({ languages: ['en-US', 'he'], he: '/index.he' });
  assert.deepEqual(b.replaced, ['/index.he?lr=1']);
  assert.equal(b.api.redirecting, true);
  b = run({ languages: ['he-IL'], he: '/get/he', search: '?update=0.1.15', hash: '#win' });
  assert.deepEqual(b.replaced, ['/get/he?update=0.1.15&lr=1#win']);
  b = run({ languages: ['en-US'], he: '/get/he', stored: { 'typonik.lang': 'he' }, hash: '#mac' });
  assert.deepEqual(b.replaced, ['/get/he?lr=1#mac']);
});

test('no redirect: English visitors, a stored English choice, ?lang=en, and pages without a twin (Hebrew pages)', () => {
  for (const o of [
    { languages: ['en-US'], he: '/index.he' },
    { languages: ['he-IL'], he: '/index.he', stored: { 'typonik.lang': 'en' } },
    { languages: ['he-IL'], he: '/index.he', search: '?lang=en' },
    { languages: ['he-IL'] },                                       // /index.he, /get/he, /he/…: never sent away
    { languages: ['en-US'], stored: { 'typonik.lang': 'en' } },
  ]) {
    const b = run(o);
    assert.deepEqual(b.replaced, [], JSON.stringify(o));
    assert.equal(b.api.redirecting, false);
  }
});

test('a click on a language switch stores the choice; nothing else is stored', () => {
  const b = run({ languages: ['he-IL'] });
  assert.deepEqual(b.store, {});
  b.click({ 'data-lang-choice': 'en' });
  assert.equal(b.store['typonik.lang'], 'en');
  b.click({ 'data-lang-choice': 'xx' });
  assert.equal(b.store['typonik.lang'], 'en');
  b.click({});
  assert.deepEqual(Object.keys(b.store), ['typonik.lang']);
});

test('a bilingual page gets its language set from the head, before the body is drawn', () => {
  assert.deepEqual(run({ languages: ['he-IL'], bilingual: true }).root, { lang: 'he', dir: 'rtl' });
  assert.deepEqual(run({ languages: ['en'], bilingual: true }).root, { lang: 'en', dir: 'ltr' });
  assert.deepEqual(run({ languages: ['he-IL'] }).root, { lang: 'en', dir: 'ltr' });   // other pages: untouched
});

// the pages: every page loads lang.js first thing in <head>, without defer; each English page names its Hebrew twin
const TWINS = {
  'index.html': '/index.he', 'get/index.html': '/get/he',
  'typed-in-the-wrong-keyboard-layout.html': '/he/typed-english-instead-of-hebrew', 'compare.html': '/he/compare',
};
const HEBREW = ['index.he.html', 'get/he.html', 'he/typed-english-instead-of-hebrew.html', 'he/compare.html'];
const BILINGUAL = ['it.html', 'privacy.html', 'terms.html', 'manage.html', 'thanks.html', 'withdraw-confirm.html'];

test('pages: lang.js is in <head>, before any other script, not deferred; twins and bilingual marks are right', () => {
  for (const page of [...Object.keys(TWINS), ...HEBREW, ...BILINGUAL]) {
    const html = read(page), head = html.slice(0, html.indexOf('</head>'));
    const tag = head.match(/<script src="\/assets\/typonik\/lang\.js"([^>]*)><\/script>/);
    assert.ok(tag, page);
    assert.doesNotMatch(tag[1], /defer|async/, page);
    const other = head.search(/<script(?! src="\/assets\/typonik\/lang\.js")/);
    assert.ok(other === -1 || head.indexOf(tag[0]) < other, `${page}: first script`);
    const twin = (tag[1].match(/data-he="([^"]+)"/) || [])[1] || null;
    assert.equal(twin, TWINS[page] || null, page);
    assert.equal(/data-bilingual/.test(tag[1]), BILINGUAL.includes(page), page);
  }
});

test('pages: the old per-page "lang" storage is gone, and the switches record the choice', () => {
  for (const page of BILINGUAL) {
    const html = read(page);
    assert.doesNotMatch(html, /localStorage\.(get|set)Item\('lang'/, page);
    assert.match(html, /TL\.choose\(l\)/, page);
  }
  assert.match(read('index.html'), /id="lang-switch" data-lang-choice="he" href="\/index\.he"/);
  assert.match(read('index.he.html'), /id="lang-switch" data-lang-choice="en" href="\/"/);
});

test('pages: while redirecting, Vercel Analytics, our counter and /get\'s download start stay quiet', () => {
  for (const page of [...Object.keys(TWINS), ...HEBREW, 'it.html', 'privacy.html', 'terms.html']) {
    const html = read(page);
    if (html.includes("window.va('beforeSend'")) assert.match(html, /window\.va\('beforeSend', function \(e\) \{ if \(window\.TypLang && window\.TypLang\.redirecting\) return null;/, page);
  }
  assert.match(read('assets/typonik/count.js'), /if \(typeof TypLang !== 'undefined' && TypLang\.redirecting\) return;/);
  const get = read('get/index.html');
  assert.ok(get.indexOf('TypLang.redirecting) return;') < get.indexOf('location.href = os0'), 'guard before the download');
});

test('website counts: a visit that starts on an English page and is sent to Hebrew still counts as an entry', () => {
  // from our own page (a click to /): no flag
  assert.deepEqual(run({ languages: ['he'], he: '/index.he', referrer: 'https://typonik.io/privacy' }).replaced, ['/index.he']);
  // from a search engine: flagged
  assert.deepEqual(run({ languages: ['he'], he: '/index.he', referrer: 'https://www.google.com/' }).replaced, ['/index.he?lr=1']);
  // the Hebrew page: reads the flag, says entry, and takes it out of the address (query and hash kept)
  let b = run({ languages: ['he'], pathname: '/get/he', search: '?update=0.1.15&lr=1', hash: '#win' });
  assert.equal(b.api.entry, true);
  assert.deepEqual(b.history, ['/get/he?update=0.1.15#win']);
  b = run({ languages: ['he'], pathname: '/index.he', search: '?lr=1' });
  assert.deepEqual(b.history, ['/index.he']);
  b = run({ languages: ['he'], pathname: '/index.he' });
  assert.equal(b.api.entry, false);
  assert.deepEqual(b.history, []);
  assert.match(read('assets/typonik/count.js'), /if \(typeof TypLang !== 'undefined' && TypLang\.entry\) entry = true;/);
});
