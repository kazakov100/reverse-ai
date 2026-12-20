// Structured data (JSON-LD) for the two home pages, built only from what each page already says
// (LLM findability plan, marketing/specs/2026-12-20-llm-discoverability-plan.md §2.3):
// - SoftwareApplication: the name, the canonical URL, the meta description word for word, the platforms the page names
//   ("Mac and Windows"), the download page. No price, offers, rating or version: the home page states none of them
//   (its only version, 0.1.14, is the accuracy test's, not the app's).
// - FAQPage: the "Good to know" questions and answers, as their text appears on the page.
// Run after editing a home page's FAQ or meta description: node scripts/home-jsonld.mjs  (rewrites the blocks in place;
// tests/jsonld.test.mjs fails until it's run). Local only; it sends nothing.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const HOMES = [
  { file: 'index.html', lang: 'en', url: 'https://typonik.io/', get: 'https://typonik.io/get' },
  { file: 'index.he.html', lang: 'he', url: 'https://typonik.io/index.he', get: 'https://typonik.io/get/he' },
];

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', '#39': "'" };
export const plain = html => html
  .replace(/<[^>]+>/g, '')
  .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => e[0] === '#'
    ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
    : (ENT[e.toLowerCase()] ?? m))
  .replace(/\s+/g, ' ').trim();

export function faqItems(html) {
  const sec = html.match(/<section class="faq" id="faq">([\s\S]*?)<\/section>/);
  if (!sec) throw new Error('no #faq section');
  return [...sec[1].matchAll(/<details[^>]*>\s*<summary>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/g)]
    .map(m => ({ q: plain(m[1]), a: plain(m[2]) }));
}

export const metaDescription = html => plain(html.match(/<meta name="description" content="([^"]*)">/)[1]);

export function jsonld(home, html) {
  const app = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'Typonik',
    url: home.url,
    inLanguage: home.lang,
    description: metaDescription(html),
    applicationCategory: 'UtilitiesApplication',
    operatingSystem: 'macOS, Windows',
    downloadUrl: home.get,
  };
  const faq = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    url: home.url,
    inLanguage: home.lang,
    mainEntity: faqItems(html).map(({ q, a }) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
  };
  return [app, faq];
}

// one <script> per object, '<' escaped so no text can close the tag
const tag = o => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`;
const LD = /<script type="application\/ld\+json">[\s\S]*?<\/script>\n/g;

export function withJsonld(home, html) {
  const clean = html.replace(LD, '');
  return clean.replace('</head>', `${jsonld(home, clean).map(tag).join('\n')}\n</head>`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const home of HOMES) {
    const p = new URL(`../${home.file}`, import.meta.url);
    const before = readFileSync(p, 'utf8'), after = withJsonld(home, before);
    if (after !== before) writeFileSync(p, after);
    console.log(`${home.file}: ${after === before ? 'unchanged' : 'updated'}`);
  }
}
