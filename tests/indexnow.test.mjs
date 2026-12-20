// IndexNow (LLM findability plan §2.5): the key file matches the script's key, the script sends nothing by default,
// and nothing runs it automatically. Never touches the network: fetch is a fake.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { HOST, KEY, KEY_LOCATION, ENDPOINT, sitemapUrls, payload, submit, main } from '../scripts/indexnow.mjs';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('the key file sits at the site root, named after the key and holding exactly the key', () => {
  assert.match(KEY, /^[0-9a-f]{32}$/);
  assert.equal(read(`${KEY}.txt`), KEY);
  assert.equal(KEY_LOCATION, `https://typonik.io/${KEY}.txt`);
  const keyFiles = readdirSync(new URL('..', import.meta.url)).filter(f => /^[0-9a-f]{8,128}\.txt$/.test(f));
  assert.deepEqual(keyFiles, [`${KEY}.txt`], 'one key file');
  const ignored = read('.vercelignore').split('\n').map(s => s.trim()).filter(s => s && !s.startsWith('#'));
  assert.equal(ignored.some(p => p === `${KEY}.txt` || p === '*.txt' || p === '/'), false, 'the key file is deployed');
});

test('payload: every sitemap URL once, on typonik.io only', () => {
  const urls = sitemapUrls(read('sitemap.xml'));
  assert.ok(urls.length >= 11);
  const p = payload([...urls, urls[0]]);
  assert.deepEqual(Object.keys(p), ['host', 'key', 'keyLocation', 'urlList']);
  assert.equal(p.host, HOST);
  assert.equal(p.urlList.length, urls.length);
  assert.throws(() => payload(['https://example.com/']), /not on typonik\.io/);
  assert.throws(() => payload([]), /no URLs/);
});

test('without --send it prints and sends nothing', async () => {
  let calls = 0, out = '';
  const code = await main([], { fetchFn: async () => { calls++; return { status: 200 }; }, log: s => { out += s; } });
  assert.equal(code, 0);
  assert.equal(calls, 0);
  assert.match(out, /Dry run/);
});

test('with --send it POSTs JSON to the IndexNow endpoint once', async () => {
  const seen = [];
  const fetchFn = async (url, init) => { seen.push({ url, init }); return { status: 202 }; };
  assert.equal(await main(['--send', 'https://typonik.io/compare'], { fetchFn, log: () => {} }), 0);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, ENDPOINT);
  assert.equal(seen[0].init.method, 'POST');
  assert.deepEqual(JSON.parse(seen[0].init.body).urlList, ['https://typonik.io/compare']);
  const r = await submit(['https://typonik.io/'], async () => ({ status: 403 }));
  assert.equal(r.ok, false);
});

test('nothing runs it automatically: no npm lifecycle or build hook, no Vercel build step or cron', () => {
  const pkg = JSON.parse(read('package.json'));
  for (const name of Object.keys(pkg.scripts || {})) {
    assert.ok(!/^(pre|post)|^(build|install|prepare|vercel-build|start)$/.test(name), `npm script "${name}"`);
    assert.doesNotMatch(pkg.scripts[name], /indexnow/i, name);
  }
  const v = read('vercel.json');
  assert.doesNotMatch(v, /indexnow|buildCommand|installCommand/i);
  for (const dir of ['api', 'api/v1']) {
    for (const f of readdirSync(new URL(`../${dir}`, import.meta.url)).filter(f => f.endsWith('.mjs'))) {
      assert.doesNotMatch(read(`${dir}/${f}`), /indexnow/i, `${dir}/${f}`);
    }
  }
});
