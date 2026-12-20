// Sets each sitemap URL's <lastmod> to the date its page last changed: the last commit touching the file, or today
// if the file has uncommitted changes. Run before a deploy that changes pages: node scripts/sitemap-lastmod.mjs
// Local only; it sends nothing. tests/sitemap.test.mjs checks the result.
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

// https://typonik.io/get -> get/index.html; /index.he -> index.he.html; /compare -> compare.html; / -> index.html
export function fileFor(loc) {
  const p = new URL(loc).pathname.replace(/^\//, '');
  if (!p) return 'index.html';
  if (p === 'get') return 'get/index.html';
  return `${p}.html`;
}

const git = args => execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8' }).trim();
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' });

export function lastChanged(file) {
  if (git(['status', '--porcelain', '--', file])) return today();
  return git(['log', '-1', '--format=%cs', '--', file]) || today();
}

export function withLastmod(xml, dateOf) {
  return xml
    .replace(/\n?\s*<lastmod>[^<]*<\/lastmod>/g, '')
    .replace(/<url><loc>([^<]+)<\/loc>/g, (m, loc) => `${m}<lastmod>${dateOf(fileFor(loc))}</lastmod>`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const p = new URL('../sitemap.xml', import.meta.url);
  const before = readFileSync(p, 'utf8'), after = withLastmod(before, lastChanged);
  if (after !== before) writeFileSync(p, after);
  console.log(`sitemap.xml: ${after === before ? 'unchanged' : 'updated'}`);
}
