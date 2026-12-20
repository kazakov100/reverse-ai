/* Page language (0.1.15): the visitor's own choice wins, then the browser. Runs in the page only; nothing is sent.
   - Browser: Hebrew when Hebrew ("he", or the old code "iw", any region) is anywhere in navigator.languages; else English.
   - Choice: stored only when the visitor clicks a language switch (an element with data-lang-choice="he|en", or the
     bilingual pages' button through TypLang.choose), under "typonik.lang". The old "lang" key is ignored: the bilingual
     pages wrote it on every load, so it records what was shown, not what anyone chose.
   - ?lang=he or ?lang=en sets the language for this view only (links from the app); anything else is ignored.
   - An English page with a Hebrew twin names it: <script src="/assets/typonik/lang.js" data-he="/index.he"></script>.
     A visitor who should see Hebrew is sent there with location.replace, keeping the query and the hash (/get#win,
     /get?update=…). Hebrew pages never send anyone away, so direct links to /index.he, /get/he and /he/… keep working.
   - Loaded without defer at the top of <head>, so the redirect happens before analytics and /get's download start.
     While it redirects, TypLang.redirecting is true; the page's own scripts check it. */
(function (w) {
  'use strict';
  var KEY = 'typonik.lang';
  function norm(v) { return v === 'he' || v === 'en' ? v : null; }
  function isHe(tag) { return /^(he|iw)(?:[-_]|$)/i.test(String(tag == null ? '' : tag).trim()); }
  function browserLang(list) {
    list = list || [];
    for (var i = 0; i < list.length; i++) if (isHe(list[i])) return 'he';
    return 'en';
  }
  // o: { asked: ?lang= value, chosen: the stored choice, languages: navigator.languages }
  function pick(o) { return norm(o.asked) || norm(o.chosen) || browserLang(o.languages); }
  function chosen() { try { return norm(w.localStorage.getItem(KEY)); } catch (e) { return null; } }
  function choose(l) { if (norm(l)) { try { w.localStorage.setItem(KEY, l); } catch (e) { /* not kept */ } } }
  function asked() { try { return norm(new URLSearchParams(w.location.search).get('lang')); } catch (e) { return null; } }
  function languages() {
    var n = w.navigator || {};
    return n.languages && n.languages.length ? n.languages : [n.language];
  }
  function want() { return pick({ asked: asked(), chosen: chosen(), languages: languages() }); }

  var api = { KEY: KEY, isHe: isHe, browserLang: browserLang, pick: pick, want: want, choose: choose, redirecting: false };
  w.TypLang = api;

  var doc = w.document, me = doc && doc.currentScript, he = me && me.getAttribute('data-he');
  // a page with both languages in one file (privacy, terms, it…) marks the tag data-bilingual: set the language here,
  // before the body is drawn, so a Hebrew visitor doesn't see the English text first
  if (me && me.hasAttribute('data-bilingual')) {
    var l = want(), root = doc.documentElement;
    root.lang = l; root.dir = l === 'he' ? 'rtl' : 'ltr';
  }
  if (he && want() === 'he') {
    api.redirecting = true;
    // a visit that starts here (no referrer, or another site's) still starts on the Hebrew page: after replace() its
    // referrer is this page, so a one-off ?lr=1 tells count.js; the Hebrew page removes it before anything else reads it
    var q = w.location.search || '', ref = (doc && doc.referrer) || '', outside = true;
    try { outside = !ref || new URL(ref).host !== w.location.host; } catch (e) { /* treat as outside */ }
    if (outside) q += (q ? '&' : '?') + 'lr=1';
    w.location.replace(he + q + (w.location.hash || ''));
    return;
  }
  // arrived through that redirect: an entry (read by count.js); the flag leaves the address bar at once
  api.entry = false;
  try {
    var sp = new URLSearchParams(w.location.search);
    if (sp.get('lr') === '1') {
      api.entry = true;
      sp.delete('lr');
      var rest = sp.toString();
      w.history.replaceState(w.history.state, '', w.location.pathname + (rest ? '?' + rest : '') + (w.location.hash || ''));
    }
  } catch (e) { /* no history API: the flag stays, harmless */ }
  if (doc && doc.addEventListener) {
    doc.addEventListener('click', function (e) {
      var el = e.target && e.target.closest && e.target.closest('[data-lang-choice]');
      if (el) choose(el.getAttribute('data-lang-choice'));
    }, true);
  }
})(window);
