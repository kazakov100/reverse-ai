/* Direction D: the keyboard picture in the hero, and a logo that speaks the visitor's alphabet.
   Uses window.TYPONIK from ../shared/demo.js (visitor's pairs, read from the browser's language list in the page). */
(function () {
  var H = window.TYPONIK; if (!H) return;
  var root = document.documentElement; root.classList.add('js'); var RTL = /[֐-׿؀-ۿ]/;
  // logo: "A" and the letter on the same key in the visitor's alphabet
  var GLYPH = { he: 'ש', ru: 'ф', uk: 'ф', el: 'α', ar: 'ش', es: 'ש', fr: 'ש', de: 'ש', it: 'ש', pt: 'ש', id: 'ש' };
  var g = H.hasHe ? 'ש' : (GLYPH[H.heroPairs[0]] || 'ф');
  document.querySelectorAll('.glyph').forEach(function (el) { el.textContent = g; });


  // hero: the old way, played out: type, gibberish, delete, switch, type it all again; then the three chores are crossed out
  (function () {
    var box = document.getElementById('ugh'), txt = document.getElementById('ughText'), kbEl = document.getElementById('ughKb'), ch = document.getElementById('chores');
    if (!box || !ch) return;
    var k = H.hasHe ? 'he' : ((H.heroPairs && H.heroPairs[0]) || 'he'), p = H.PAIRS[k], LONG = {
          // one long line per visitor language, typed on the English keyboard by mistake (standard layouts; Assaf 2026-12-17:
          // the animation follows the visitor's keyboards, like the app demo; any visitor with Hebrew gets the Hebrew line).
          // Pairs without one join their example lines.
          he: ['tbh csrl vch,v utdhg cgus gar seu,', 'אני בדרך הביתה ואגיע בעוד עשר דקות'],
          ru: ['z e;t tle ljvjq b ,ele xthtp ltcznm vbyen', 'я уже еду домой и буду через десять минут'],
          uk: ['z d;t ]le ljljve s ,ele pf ltcznm [dbkby', 'я вже їду додому і буду за десять хвилин'],
          ar: ["hkh td hg'vdr hgn hgfdj ,kgjrd fu] uav ]rhzr", 'انا في الطريق الى البيت ونلتقي بعد عشر دقائق'],
          el: ['ua e;imai eke;i se d;eka lept;a', 'θα είμαι εκεί σε δέκα λεπτά']
        },
        // a long line, so the retyping feels long (Assaf 2026-12-17); other pairs join their example lines
        ln = LONG[k] || [p.lines.map(function (l) { return l[0]; }).join(' '), p.lines.map(function (l) { return l[1]; }).join(' ')],
        bad = ln[0], good = ln[1];
    var lis = ch.querySelectorAll('li'), field = box.querySelector('.ugh-field');
    function dirFor(t) { field.dir = RTL.test(t) ? 'rtl' : 'ltr'; }
    function now(i) { lis.forEach(function (l, j) { l.classList.toggle('now', j === i); }); }
    function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { dirFor(good); txt.textContent = good; kbEl.textContent = p.kb[1]; ch.classList.add('done'); return; }
    // loops with a pause (Assaf 2026-12-17: "this part should run in loops with some pause as well"). Each round starts only
    // while the field is fully in view and the hero isn't mid-animation; the hero waits for this round in turn (shared/demo.js),
    // so the two take turns and never move at the same time. Until the first round the markup's crossed-out end state shows.
    var fieldIn = false;
    async function round() {
      H.ughBusy = true;
      try {
      ch.classList.remove('done'); box.className = 'ugh'; kbEl.textContent = p.kb[0]; txt.textContent = ''; dirFor(bad); now(-1);
      await wait(900);
      for (var i = 0; i < bad.length; i++) { txt.textContent += bad[i]; await wait(55 + Math.random() * 45); }
      await wait(500); box.classList.add('bad'); await wait(1100);
      now(0); box.classList.remove('bad');
      while (txt.textContent.length) { txt.textContent = txt.textContent.slice(0, -1); await wait(30); }
      await wait(300); now(1); await wait(350); box.classList.add('flip'); kbEl.textContent = p.kb[1]; await wait(600); box.classList.remove('flip');
      now(2); dirFor(good); await wait(250);
      for (var j = 0; j < good.length; j++) { txt.textContent += good[j]; await wait(110 + Math.random() * 70); }
      await wait(500); now(-1); ch.classList.add('done');
      } finally { H.ughBusy = false; }   // a failed round never blocks the hero for good
    }
    async function run() {
      for (;;) {
        while (!fieldIn || H.heroBusy) await wait(300);
        await round();
        await wait(4000); // the pause between rounds, on the finished line
      }
    }
    // reserve the field's tallest height (both lines) so a wrapped line never pushes the keys down mid-animation
    function reserve() {
      var keep = txt.textContent, kd = field.dir; field.style.minHeight = '';
      txt.textContent = bad; dirFor(bad); var h1 = field.offsetHeight;
      txt.textContent = good; dirFor(good); var h2 = field.offsetHeight;
      field.style.minHeight = Math.max(h1, h2) + 'px'; txt.textContent = keep; field.dir = kd;
    }
    txt.textContent = good; kbEl.textContent = p.kb[1]; dirFor(good); ch.classList.add('done');
    reserve(); addEventListener('resize', reserve);
    if ('IntersectionObserver' in window) new IntersectionObserver(function (es) { es.forEach(function (e) { fieldIn = e.intersectionRatio >= 0.99; }); }, { threshold: [0, 0.99, 1] }).observe(field);
    else fieldIn = true;
    run();
  })();

  // install: Mac / Windows switch, starting on the visitor's system
  var tm = document.getElementById('t-mac'), tw = document.getElementById('t-win');
  function inst(which) {
    tm.setAttribute('aria-selected', which === 'mac'); tw.setAttribute('aria-selected', which === 'win');
    document.getElementById('p-mac').hidden = which !== 'mac'; document.getElementById('p-win').hidden = which !== 'win';
    document.querySelectorAll('[data-panel]').forEach(function (el) { el.hidden = el.dataset.panel !== which; });
  }
  if (tm) { tm.onclick = function () { inst('mac'); }; tw.onclick = function () { inst('win'); }; inst(root.dataset.os === 'win' ? 'win' : 'mac'); }

  // accuracy for visitors without Hebrew: their own language's numbers, with the "simulated" label on the same line (Legal, claim 9).
  // Source: code/app/README.md "Accuracy" (Russian, Ukrainian, Greek next to English; Arabic next to English). [version] and [date] still to fill.
  // Source: code/app/README.md "Accuracy": Russian, Ukrainian, Greek next to English (62,000–77,000 words of each language,
  // 99,000–112,000 English words per keyboard); Arabic next to English (about 74,600 Arabic words). All simulated typing.
  var ACC = {
    ru: { name: 'Russian', changed: '0', missed: '0.61%', words: 'over 60,000' },
    uk: { name: 'Ukrainian', changed: '0', missed: '0.58%', words: 'over 60,000' },
    el: { name: 'Greek', changed: '0', missed: '0.95%', words: 'over 60,000' },
    ar: { name: 'Arabic', changed: '0', missed: '0.18%–0.28%', words: 'about 74,600' }
  };
  var fo = document.getElementById('figsOther');
  if (fo && !H.hasHe) {
    var a = ACC[H.visitor] || ACC.ru;
    fo.innerHTML = '<div><dt>correct words changed by mistake</dt><dd>' + a.changed + '</dd><p>Not one of the ' + a.name + ' words typed correctly in the test was changed.</p></div>' +
      '<div><dt>wrong-language words missed</dt><dd>' + a.missed + '</dd><p>' + a.name + ' typed in the wrong language and left as it was.</p></div>';
    // Legal claim 9: the "simulated" label sits right under the numbers. [version] still to fill.
    document.getElementById('scopeOther').textContent = 'Tested' + (H.visitor === 'el' ? ' on Mac' : '') + ' on ' + a.words + ' ' + a.name + ' words next to English (version 0.1.14). ' +
      'The wrong-language typing was simulated from real text and hasn’t been tried on a physical ' + a.name + ' keyboard yet. Missed means neither fixed nor offered in the bubble.';
  }

})();
