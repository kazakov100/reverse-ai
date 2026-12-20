// IndexNow (LLM findability plan §2.5): tells Bing (and through it ChatGPT search), Yandex and the other IndexNow
// engines that the site's pages changed. The owner runs it by hand after a production deploy; nothing runs it
// automatically (no npm hook, no Vercel build step), and without --send it only prints what it would send.
//   node scripts/indexnow.mjs            dry run: the URLs from sitemap.xml and the request
//   node scripts/indexnow.mjs --send     sends them (only after the deploy is live and the key file below answers)
//   node scripts/indexnow.mjs --send https://typonik.io/compare   sends only the URLs given
// The key is public by design: IndexNow checks it by fetching https://typonik.io/<key>.txt, which holds the key.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const HOST = 'typonik.io';
export const KEY = '2b901e18d386b09f99e9cf64cb8176c2';
export const KEY_LOCATION = `https://${HOST}/${KEY}.txt`;
export const ENDPOINT = 'https://api.indexnow.org/indexnow';

export const sitemapUrls = xml => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].trim());

export function payload(urls) {
  const bad = urls.filter(u => { try { return new URL(u).host !== HOST; } catch { return true; } });
  if (bad.length) throw new Error(`not on ${HOST}: ${bad.join(', ')}`);
  if (!urls.length) throw new Error('no URLs');
  return { host: HOST, key: KEY, keyLocation: KEY_LOCATION, urlList: [...new Set(urls)] };
}

// fetchFn is passed in so tests never touch the network
export async function submit(urls, fetchFn) {
  const body = payload(urls);
  const res = await fetchFn(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(body),
  });
  // 200 OK and 202 Accepted are both success (202: key check still pending)
  return { ok: res.status === 200 || res.status === 202, status: res.status, count: body.urlList.length };
}

export async function main(argv, { fetchFn = globalThis.fetch, log = console.log } = {}) {
  const send = argv.includes('--send');
  const given = argv.filter(a => !a.startsWith('--'));
  const urls = given.length ? given : sitemapUrls(readFileSync(new URL('../sitemap.xml', import.meta.url), 'utf8'));
  const body = payload(urls);
  if (!send) {
    log(`Dry run (add --send to send). POST ${ENDPOINT}`);
    log(JSON.stringify(body, null, 2));
    return 0;
  }
  const r = await submit(urls, fetchFn);
  log(`IndexNow: ${r.status} for ${r.count} URLs${r.ok ? '' : ' (failed: 403 = key file not live yet, 422 = URL not on the host)'}`);
  return r.ok ? 0 : 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code; }, e => { console.error(e.message); process.exitCode = 1; });
}
