/* Typonik site: hero typing loop + "Your languages" switch.
   Runs in the page only. Reads navigator.languages to pick the visitor's pair; nothing is sent.
   Example lines: marketing/drafts/2026-12-10-site-examples-by-language.md (reference detector, 0.2.0 tree;
   Engineering re-checks in the built apps before launch, claim 10). */
(function () {
  var PAIRS = {
    he: { en: 'Hebrew', he: 'עברית', mode: 'auto', kb: ['EN', 'HE'], lines: [
      ['akuo nv akunl', 'שלום מה שלומך'], ['f,uc kh', 'כתוב לי'], ['tbh csrl', 'אני בדרך'] ],
      back: [['דקק טםו אםצםררם׳', 'see you tomorrow'], ['םמ צט ׳שט', 'on my way'], ['אישמלד ש ךםא', 'thanks a lot']] },
    ru: { en: 'Russian', he: 'רוסית', mode: 'auto', kb: ['EN', 'RU'], lines: [
      ['ghbdtn rfr ltkf', 'привет как дела'], [',ele xthtp gznm vbyen', 'буду через пять минут'], ['cgfcb,j ,jkmijt', 'спасибо большое'] ],
      back: [['ыуу нщг ещьщккщц', 'see you tomorrow'], ['ерфтлы ф дще', 'thanks a lot']] },
    uk: { en: 'Ukrainian', he: 'אוקראינית', mode: 'auto', kb: ['EN', 'UK'], lines: [
      ['dct lj,ht lzre.', 'все добре дякую'], ['crjhj ,ele', 'скоро буду'], ['pfhfp ,ele', 'зараз буду'] ],
      back: [['іуу нщг ещьщккщц', 'see you tomorrow']] },
    el: { en: 'Greek', he: 'יוונית', mode: 'auto', kb: ['EN', 'EL'], note: 'greek', lines: [
      ['ti k;aneiw', 'τι κάνεις'], ['kalhm;era se ;oloyw', 'καλημέρα σε όλους'], ['eyxarist;v pol;y', 'ευχαριστώ πολύ'] ],
      back: [['σεε υοθ τομορρος', 'see you tomorrow']] },
    ar: { en: 'Arabic', he: 'ערבית', mode: 'bubble', kb: ['EN', 'AR'], note: 'arabic', lines: [
      [';dt phg;', 'كيف حالك'], ['hjwg fd', 'اتصل بي'], ['a;g; jufhk', 'شكلك تعبان'] ],
      back: [['سثث غخع فخةخققخص', 'see you tomorrow']] },
    // Hebrew next to Russian, Ukrainian and Arabic: in 0.1.14 (main ea3e9c8), automatic both ways when sure (state.md 2026-12-16).
    // Lines checked 2026-12-16 with the 0.1.14 rules (bench/prototype reference + hafuch-bench parity, Smart mode on as shipped),
    // on Hebrew standard, Russian – PC, Ukrainian (PC) and Arabic – PC: each is fixed by itself after its second word. Windows: standard PC keyboards only.
    heru: { en: 'Russian', he: 'רוסית', mode: 'auto', kb: ['HE', 'RU'], note: 'ruwin', lines: [['עינגאמ רכר ךאלכ', 'привет как дела'], ['בעכבנתח תחלצןחא', 'спасибо большое']],
      back: [['флгщ тм флгтд', 'שלום מה שלומך'], ['бгым ксм', 'תודה רבה']] },
    heuk: { en: 'Ukrainian', he: 'אוקראינית', mode: 'auto', kb: ['HE', 'UK'], note: 'ukwin', lines: [['ךקףא ךזרקץ', 'дуже дякую'], ['גבא ךחתיא ךזרקץ', 'все добре дякую']],
      back: [['флгщ тм флгтд', 'שלום מה שלומך'], ['бгім ксм', 'תודה רבה']] },
    hear: { en: 'Arabic', he: 'ערבית', mode: 'auto', kb: ['HE', 'AR'], note: 'arwin', lines: [['ךהפכי ףגא פיעף', 'مرحبا كيف حالك'], ['שףהי עף', 'شكرا لك']],
      back: [['شنعخ ىر شنعىم', 'שלום מה שלומך'], ['وعسر قؤر', 'תודה רבה']] },
    es: { en: 'Spanish', he: 'ספרדית', mode: 'auto', kb: ['HE', 'ES'], lines: [['יםךש /וק אשך', 'hola que tal'], ['מםד הקצםד ךוקעם', 'nos vemos luego']] },
    fr: { en: 'French', he: 'צרפתית', mode: 'auto', kb: ['HE', 'FR'], lines: [['נםמחםור חק דוןד קמ רםואק', 'bonjour je suis en route'], ['חק רקהןקמד אםוא גק דוןאק', 'je reviens tout de suite']] },
    de: { en: 'German', he: 'גרמנית', mode: 'auto', kb: ['HE', 'DE'], lines: [['עואקמ צםרעקמ', 'guten morgen'], ['ןבי לםצצק עךקןבי', 'ich komme gleich']] },
    it: { en: 'Italian', he: 'איטלקית', mode: 'auto', kb: ['HE', 'IT'], lines: [['בןשם בםצק דאשן', 'ciao come stai'], ['שררןהם דונןאם', 'arrivo subito']] },
    pt: { en: 'Portuguese', he: 'פורטוגזית', mode: 'auto', kb: ['HE', 'PT'], lines: [['אוגם נקצ', 'tudo bem'], ['קדאםו ביקעשמגם', 'estou chegando']] },
    id: { en: 'Indonesian', he: 'אינדונזית', mode: 'auto', kb: ['HE', 'ID'], lines: [['שפש לשנשר', 'apa kabar'], ['אקרןצש לשדןי', 'terima kasih']] }
  };
  var ORDER = ['he', 'hear', 'heru', 'heuk', 'ru', 'uk', 'el', 'ar', 'es', 'fr', 'de', 'it', 'pt', 'id'];
  var T = {
    en: { typed: 'Typed in the wrong language', fixed: 'Fixed', arabic: 'English typed on the Arabic keyboard is fixed as you type. Arabic typed on the English keyboard is offered in the bubble.', greek: 'Greek works on Mac only, for now.', ruwin: 'On Windows, only the standard Russian keyboard for now.', arwin: 'On Windows, only the standard Arabic keyboard for now.', ukwin: 'On Windows, only the standard Ukrainian keyboard for now.',
          mean: 'Did you mean', tab: 'Fix', not: 'Not now', oneClick: 'Fixed in one click.' },
    he: { typed: 'הוקלד בשפה הלא נכונה', fixed: 'תוקן', arabic: 'אנגלית שהוקלדה במקלדת ערבית מתוקנת תוך כדי הקלדה. ערבית שהוקלדה במקלדת אנגלית מוצעת בבועה.', greek: 'יוונית עובדת בינתיים רק במק.', ruwin: 'בווינדוס, בינתיים רק עם המקלדת הרוסית הרגילה.', arwin: 'בווינדוס, בינתיים רק עם המקלדת הערבית הרגילה.', ukwin: 'בווינדוס, בינתיים רק עם המקלדת האוקראינית הרגילה.',
          mean: 'Did you mean', tab: 'Fix', not: 'Not now', oneClick: 'מתקנים בלחיצה אחת.' }
  };
  var root = document.documentElement, ui = root.lang === 'he' ? 'he' : 'en', t = T[ui];
  var RTL = /[֐-׿؀-ۿ]/;
  function dirOf(s) { return RTL.test(s) ? 'rtl' : 'ltr'; }

  // the visitor's pair: first supported language in the browser's list (Hebrew page: Hebrew)
  var langs = (navigator.languages || [navigator.language || 'en']).map(function (l) { return l.slice(0, 2).toLowerCase(); });
  // Umami: once per page view, the browser's first languages (2-letter codes only, at most 3), e.g. "he,en". Nothing else.
  window.addEventListener('load', function () { var u = langs.filter(function (l, i) { return /^[a-z]{2}$/.test(l) && langs.indexOf(l) === i; }).slice(0, 3).join(','); if (window.umami && u) window.umami.track('browser-languages', { langs: u }); });
  var q = new URLSearchParams(location.search).get('pair'); // ?pair=ru to preview another visitor
  // the browser can't list installed keyboards, so its language list stands in for them
  // Hebrew shows only to visitors who have Hebrew (for example Arabic speakers in Israel). Without Hebrew, only the
  // pairs that work next to English apply: Spanish, French, Portuguese, German, Italian and Indonesian work next to Hebrew only.
  // Browser set to English only (common: people often keep the browser in English and type in their own language):
  // guess the second keyboard from the time zone, read locally (Assaf, 2026-12-16: the keyboard must match the visitor).
  var SUPPORTED = ['he', 'ru', 'uk', 'el', 'ar', 'es', 'fr', 'pt', 'de', 'it', 'id'];
  if (!q && !langs.some(function (l) { return SUPPORTED.indexOf(l) > -1; })) {
    var tz = ''; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
    var TZ = { 'Asia/Jerusalem': 'he', 'Asia/Tel_Aviv': 'he', 'Europe/Moscow': 'ru', 'Europe/Kyiv': 'uk', 'Europe/Kiev': 'uk',
      'Europe/Athens': 'el', 'Asia/Nicosia': 'el', 'Asia/Riyadh': 'ar', 'Asia/Dubai': 'ar', 'Africa/Cairo': 'ar', 'Asia/Amman': 'ar',
      'Asia/Baghdad': 'ar', 'Asia/Kuwait': 'ar', 'Asia/Qatar': 'ar', 'Asia/Bahrain': 'ar', 'Asia/Muscat': 'ar', 'Asia/Beirut': 'ar',
      'Asia/Damascus': 'ar', 'Africa/Casablanca': 'ar', 'Africa/Algiers': 'ar', 'Africa/Tunis': 'ar', 'Africa/Tripoli': 'ar' };
    if (TZ[tz]) langs.push(TZ[tz]);
  }
  var hasHe = langs.indexOf('he') > -1 || q === 'he' || ui === 'he';
  var WITH_EN = ['ru', 'uk', 'el', 'ar'];
  var avail = hasHe ? ORDER.slice() : WITH_EN.slice();
  root.dataset.he = hasHe ? '1' : '0';
  var found = langs.filter(function (l, i) { return avail.indexOf(l) > -1 && langs.indexOf(l) === i; });
  if (q && PAIRS[q] && avail.indexOf(q) > -1) found = [q];
  else if (q === 'none') found = [];
  var visitor = found[0] || (hasHe ? 'he' : 'ru');
  // no supported language found: the hero rotates through several pairs, so the page reads as global
  // hero: the visitor's pairs first, then Arabic and Russian mixes, each with its own lines (Assaf, 2026-12-13).
  // Hebrew lines only for visitors with Hebrew.
  var mix = hasHe ? ['he', 'ar', 'ru'] : ['ru', 'ar'];
  // Assaf, 2026-12-14: the box shows only the visitor's own languages (the Hebrew page: Hebrew). The mix is only for
  // visitors with no supported language, so the page still reads as global.
  // with Hebrew: Russian, Ukrainian and Arabic mean the Hebrew pairs (0.1.14); Hebrew always first.
  var mine = hasHe ? found.map(function (k) { return k === 'ru' ? 'heru' : k === 'ar' ? 'hear' : k === 'uk' ? 'heuk' : k; }) : found;
  if (hasHe && mine.indexOf('he') > 0) { mine.splice(mine.indexOf('he'), 1); mine.unshift('he'); }
  var heroPairs = mine.length ? mine.slice(0, 4) : (ui === 'he' || hasHe ? ['he'] : mix);
  found = mine;
  window.TYPONIK = { PAIRS: PAIRS, visitor: visitor, hasHe: hasHe, heroPairs: heroPairs, found: found, ui: ui }; // read by the keyboard picture (d-keys)

  // menu language button: the first language in the visitor's list that isn't English, named in that language
  // (Assaf, 2026-12-13). Preview with ?lang=fr. The Hebrew page always links to English.
  // A language without a page falls back to the first of the visitor's languages that has one, else no button.
  var sw = document.getElementById('lang-switch');
  if (sw && ui !== 'he') {
    var lq = new URLSearchParams(location.search).get('lang');
    // shown only for languages that have a translated page (Assaf, 2026-12-13: hide until translated). Add a code here with its page.
    var PAGES = ['he'];
    var local = lq || langs.filter(function (l) { return l !== 'en'; })[0] || (q && q !== 'none' && q !== 'en' ? q : '');
    if (local && PAGES.indexOf(local) < 0) local = langs.filter(function (l) { return PAGES.indexOf(l) > -1; })[0] || '';
    if (local) {
      var label = local;
      try { label = new Intl.DisplayNames([local], { type: 'language' }).of(local); } catch (e) {}
      label = label.charAt(0).toLocaleUpperCase(local) + label.slice(1);
      sw.textContent = label; sw.lang = local; sw.hreflang = local;
      sw.dir = RTL.test(label) ? 'rtl' : 'ltr';
      sw.href = 'index.' + local + '.html';
      sw.hidden = false;
    }
  } else if (sw) sw.hidden = false;

  // system: Mac or Windows (both fix by themselves when sure, 0.1.14; a bubble-only pair says "Fixed in one click.")
  var ua = navigator.userAgent, qs = new URLSearchParams(location.search).get('os');
  var os = qs || (/Windows/.test(ua) ? 'win' : /iPhone|iPad|iPod|Android/.test(ua) ? 'phone' : 'mac');
  root.dataset.os = os;
  document.querySelectorAll('[data-os-only]').forEach(function (el) { el.hidden = el.dataset.osOnly !== (os === 'win' ? 'win' : 'mac'); });
  var promise = document.getElementById('promise');
  if (promise && found.length && PAIRS[found[0]].mode === 'bubble') promise.textContent = t.oneClick;

  // ---------- languages switch ----------
  var tabs = document.getElementById('pair-tabs'), rows = document.getElementById('pair-rows'), note = document.getElementById('pair-note');
  function renderPair(k) {
    var p = PAIRS[k], all = p.lines.concat(p.back || []);
    rows.innerHTML = all.map(function (l) {
      return '<li><span class="typed" dir="' + dirOf(l[0]) + '">' + l[0] + '</span><span class="arrow" aria-hidden="true"></span>' +
             '<span class="fixed" dir="' + dirOf(l[1]) + '">' + l[1] + '</span></li>';
    }).join('');
    note.textContent = p.note ? t[p.note] : '';
    tabs.querySelectorAll('button').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.k === k); });
  }
  if (tabs) {
    // order (Assaf, 2026-12-16): the visitor's own languages first; then, with Hebrew, every Hebrew pair; then the English pairs;
    // inside each group by how widely the language is spoken (speakers in total, rounded public figures).
    var FREQ = ['he', 'hear', 'heru', 'heuk', 'es', 'fr', 'pt', 'id', 'de', 'it', 'ar', 'ru', 'uk', 'el'];
    var mineFirst = found.filter(function (k) { return avail.indexOf(k) > -1; });
    var order = mineFirst.concat(FREQ.filter(function (k) { return avail.indexOf(k) > -1 && mineFirst.indexOf(k) < 0; }));
    // heading for visitors without Hebrew: their language by name, e.g. "Arabic and English, plus three more languages."
    var hNo = document.querySelector('h2.no-he');
    if (hNo && !hasHe && mineFirst.length && order.length >= 3 && order.length <= 4 && !(order[0] === 'el' && os === 'win')) {   // Greek isn't supported on Windows: old heading (Legal)   // 2–3 more: NUM covers them, plural is right
      var more = order.length - 1, NUM = { en: ['', 'one', 'two', 'three'], he: ['', 'אחת', 'שתיים', 'שלוש'] };
      hNo.textContent = ui === 'he'
        ? PAIRS[order[0]].he + ' ואנגלית, ועוד ' + NUM.he[more] + ' שפות. צריך שיהיו במחשב מקלדת בשפה שלכם ומקלדת אנגלית.'
        : PAIRS[order[0]].en + ' and English, plus ' + NUM.en[more] + ' more languages. You need your language’s keyboard and an English keyboard installed.';
    }
    tabs.innerHTML = order.map(function (k) {
      var p = PAIRS[k], other = p.kb[0] === 'HE' ? (ui === 'he' ? 'עברית' : 'Hebrew') : (ui === 'he' ? 'אנגלית' : 'English');
      var name = k === 'he' ? (ui === 'he' ? 'עברית ⇄ אנגלית' : 'Hebrew ⇄ English') : p[ui] + ' ⇄ ' + other;
      return '<button type="button" data-k="' + k + '">' + name + '</button>';
    }).join('');
    tabs.querySelectorAll('button').forEach(function (b) { b.onclick = function () { renderPair(b.dataset.k); document.dispatchEvent(new CustomEvent('typonik:pair', { detail: b.dataset.k })); }; });
    renderPair(mineFirst[0] || visitor);
  }

  // ---------- hero loop: the line typed in an app, then fixed ----------
  var line = document.getElementById('line'), kb = document.getElementById('kb'), ctx = document.getElementById('ctx'),
      appName = document.getElementById('appName'), hint = document.getElementById('hint'),
      bubble = document.getElementById('bubble'), sug = document.getElementById('sug'), fix = document.getElementById('fix'), fixLabel = document.getElementById('fixLabel');
  if (!line) return;
  var NAMES = { EN: 'English', HE: 'Hebrew', RU: 'Russian', UK: 'Ukrainian', EL: 'Greek', AR: 'Arabic', ES: 'Spanish', FR: 'French', DE: 'German', IT: 'Italian', PT: 'Portuguese', ID: 'Indonesian' };
  var NAMES_HE = { EN: 'אנגלית', HE: 'עברית', RU: 'רוסית', UK: 'אוקראינית', EL: 'יוונית', AR: 'ערבית', ES: 'ספרדית', FR: 'צרפתית', DE: 'גרמנית', IT: 'איטלקית', PT: 'פורטוגזית', ID: 'אינדונזית' };
  // app names as text only (no logos); terminals always ask first
  // app badges are a letter on a tile, never the app's logo (Legal: no third-party logos); contexts are the live site's
  var APPS = [
    { app: 'Slack', letter: 'S', color: '#4A154B', ctx: '<p class="ch"># product</p><p class="msg"><span class="av">N</span><span><b>Noa</b> the new build is ready for review</span></p>' },
    { app: 'WhatsApp Web', letter: 'W', color: '#1DA851', ctx: hasHe ? '<p class="bub" dir="rtl">מה התוכניות לסופ״ש?</p>' : '<p class="ch">Dana</p>' },
    { app: 'Gmail', letter: 'G', color: '#D93025', ctx: '<p class="ch">New message</p><p class="to">To <span>team@company.com</span></p>' },
    { app: 'Jira', letter: 'J', color: '#0C66E4', ctx: '<p class="ch">Add a comment</p>' },
    { app: 'Claude Code', letter: 'C', color: '#C15F3C', term: true, ctx: '<p class="tm">~/projects/web-app $</p>' }
  ];
  var script = [];
  heroPairs.forEach(function (k) { // each pair shows its own example lines; Arabic always goes through the bubble (mode 'bubble')
    var p = PAIRS[k];
    script.push([p.lines[0], p.kb[0], p.kb[1], p.mode]);
    if (k === heroPairs[0] && p.back && p.back[0]) script.push([p.back[0], p.kb[1], p.kb[0], p.mode]);
  });

  // the how-it-works keys follow the first line shown
  var first = script[0][0], w0 = first[0].split(' ')[0], w1 = first[1].split(' ')[0];
  var s1 = document.getElementById('step1'), s2 = document.getElementById('step2'), s3 = document.getElementById('step3'), s1w = document.getElementById('step1-word');
  if (s1) { s1.textContent = w0.split('').join(' '); s3.textContent = /[\u0600-\u06FF]/.test(w1) ? w1 : w1.split('').join(' '); // Arabic letters must stay joined s3.dir = dirOf(w1); s3.removeAttribute('lang');
    s2.textContent = script[0][1] + ' ⇄ ' + script[0][2]; if (s1w) { s1w.textContent = w1; s1w.removeAttribute('lang'); }
    var kbn = document.getElementById('step1-kb'); if (kbn) kbn.textContent = (ui === 'he' ? NAMES_HE : NAMES)[script[0][1]]; }

  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function setLine(text, state) { line.textContent = text; line.dir = dirOf(text); line.className = 'line ' + state; }
  function hintFor(auto, to) {
    if (ui === 'he') return auto ? '✓ תוקן לבד.' : '✓ השפה הוחלפה ל' + NAMES_HE[to] + '. ממשיכים להקליד.';
    return auto ? '✓ Fixed by itself.' : '✓ Keyboard switched to ' + NAMES[to] + '. Just keep typing.';
  }
  var badge = document.getElementById('appBadge');
  function scene(n) { var a = APPS[n % APPS.length]; appName.textContent = a.app; badge.textContent = a.letter; badge.style.setProperty('--badge', a.color); ctx.innerHTML = a.ctx;
    root.dataset.app = a.term ? 'term' : a.letter; return a; }

  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    var r = script[0]; scene(0); setLine(r[0][1], 'is-fixed'); kb.textContent = r[2]; hint.textContent = hintFor(r[3] === 'auto', r[2]); hint.classList.add('show');
    return;
  }
  async function type(text, keep) {
    if (!keep) line.textContent = '';
    line.className = 'line is-typed'; line.dir = dirOf(line.textContent + text);
    for (var i = 0; i < text.length; i++) { line.textContent += text[i]; await wait(text[i] === ' ' ? 150 : 70 + Math.random() * 55); }
  }
  // headline: typed in the visitor's other language first, deleted, then typed right: "Stop retyping." (Assaf 2026-12-17).
  // It repeats (loop below), one demo scene between runs, so two animations never run at once. Reduced motion skips it (returns above).
  // While it runs, the h1 keeps its full height (min-height), so nothing below it jumps on phones.
  var GIB_EN = { he: 'דאםפ רקאטפןמעץ', ru: 'ыещз кутнзштпю', uk: 'іещз кутнзштпю', ar: 'سفخح قثفغحهىلز', el: 'στοπ ρετυπινγ.' };
  function headline() {
    var h = document.querySelector('.hero h1');
    if (!h) return Promise.resolve();
    var good = h.dataset.good || (h.dataset.good = h.textContent), k = heroPairs[0] || 'he';
    var bad = ui === 'he' ? 'sh kvekhs njsa/' // די להקליד מחדש. typed on the English keyboard
      : (hasHe || /^he/.test(k) || !GIB_EN[k] ? GIB_EN.he : GIB_EN[k]);
    h.setAttribute('aria-label', good);
    var t = document.createElement('span'); t.className = 'h1-typed'; t.setAttribute('aria-hidden', 'true');
    h.style.minHeight = h.offsetHeight + 'px';
    h.textContent = ''; h.appendChild(t); h.classList.add('h1-anim');
    function dir(x) { t.dir = /[\u0590-\u06FF]/.test(x) ? 'rtl' : 'ltr'; }
    return (async function () {
      dir(bad); h.classList.add('h1-bad');
      for (var i = 0; i < bad.length; i++) { t.textContent += bad[i]; await wait(bad[i] === ' ' ? 120 : 60 + Math.random() * 40); }
      await wait(700);
      while (t.textContent) { t.textContent = t.textContent.slice(0, -1); await wait(28); }
      h.classList.remove('h1-bad'); dir(good); await wait(250);
      for (var j = 0; j < good.length; j++) { t.textContent += good[j]; await wait(good[j] === ' ' ? 110 : 55 + Math.random() * 35); }
      await wait(500);
      h.textContent = good; h.removeAttribute('aria-label'); h.classList.remove('h1-anim'); h.style.minHeight = '';
      await wait(400);
    })();
  }
  // the headline repeats with the same gap every time; one app-demo scene plays inside each gap, so only one animation runs at once
  var GAP = 9000, last = 0;
  var heroIn = true, heroFig = document.querySelector('.hero .demo');
  if (heroFig && 'IntersectionObserver' in window) new IntersectionObserver(function (es) { es.forEach(function (e) { heroIn = e.intersectionRatio > 0.25; }); }, { threshold: [0, 0.25, 0.5] }).observe(heroFig);
  (async function loop() {
    for (var n = 0; ; n++) {
      if (last) { var left = GAP - (Date.now() - last); if (left > 0) await wait(left); }
      // never two animations at once: wait while the frustration band below is playing (keys.js sets ughBusy). The hero takes
      // its turn only while it's on screen, so it never holds up the band for an animation nobody sees.
      while (window.TYPONIK.ughBusy || !heroIn) await wait(250);
      window.TYPONIK.heroBusy = true;
      try {
      await headline(); last = Date.now();
      var s = script[n % script.length], src = s[0][0], dst = s[0][1], a = scene(n);
      var auto = s[3] === 'auto' && !a.term;
      kb.textContent = s[1]; kb.parentNode.classList.remove('flash'); hint.classList.remove('show'); hint.textContent = '';
      setLine('', 'is-typed'); await wait(600);
      if (auto) { // sure after two words: fixed by itself, then you keep typing in the right language
        var sw = src.split(' '), dw = dst.split(' '), k = Math.min(2, sw.length);
        await type(sw.slice(0, k).join(' ') + (sw.length > k ? ' ' : ''));
        await wait(300);
        setLine(dw.slice(0, k).join(' ') + (dw.length > k ? ' ' : ''), 'is-fixed');
        kb.textContent = s[2]; kb.parentNode.classList.add('flash'); hint.textContent = hintFor(true, s[2]); hint.classList.add('show');
        if (dw.length > k) { await wait(500); await type(dw.slice(k).join(' '), true); line.className = 'line is-fixed'; }
      } else { // not sure, or a terminal: the bubble asks, Tab fixes
        await type(src);
        await wait(450); sug.textContent = dst; sug.dir = dirOf(dst); fixLabel.textContent = 'Fix + switch to ' + NAMES[s[2]]; bubble.hidden = false;
        await wait(1900); fix.classList.add('pressed'); await wait(220); fix.classList.remove('pressed'); bubble.hidden = true;
        setLine(dst, 'is-fixed'); kb.textContent = s[2]; kb.parentNode.classList.add('flash'); hint.textContent = hintFor(false, s[2]); hint.classList.add('show');
      }
      await wait(2600);
      } finally { window.TYPONIK.heroBusy = false; }
      await wait(400);   // a gap the band's 300 ms check always sees, even if a scene runs past GAP
    }
  })();
})();
