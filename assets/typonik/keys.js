/* Direction D: the keyboard picture in the hero, and a logo that speaks the visitor's alphabet.
   Uses window.TYPONIK from ../shared/demo.js (visitor's pairs, read from the browser's language list in the page). */
(function () {
  var H = window.TYPONIK; if (!H) return;
  var root = document.documentElement; root.classList.add('js'); var RTL = /[֐-׿؀-ۿ]/;
  // logo: "A" and the letter on the same key in the visitor's alphabet
  var GLYPH = { he: 'ש', ru: 'ф', uk: 'ф', el: 'α', ar: 'ش', es: 'ש', fr: 'ש', de: 'ש', it: 'ש', pt: 'ש', id: 'ש' };
  var g = H.hasHe ? 'ש' : (GLYPH[H.heroPairs[0]] || 'ф');
  document.querySelectorAll('.glyph').forEach(function (el) { el.textContent = g; });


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
      '<div><dt>wrong-keyboard words missed</dt><dd>' + a.missed + '</dd><p>' + a.name + ' typed on the English keyboard and left as it was.</p></div>';
    // Legal claim 9: the "simulated" label sits right under the numbers. [version] still to fill.
    document.getElementById('scopeOther').textContent = 'Tested' + (H.visitor === 'el' ? ' on Mac' : '') + ' on ' + a.words + ' ' + a.name + ' words next to English (version 0.1.14). ' +
      'The wrong-keyboard typing was simulated from real text and hasn’t been tried on a physical ' + a.name + ' keyboard yet. Missed means neither fixed nor offered in the bubble.';
  }

  var art = document.querySelector('.art'), row = document.getElementById('wordRow'), roT = document.getElementById('roTyped'), roF = document.getElementById('roFixed');
  // the keyboard shows the visitor's own languages (Assaf, 2026-12-13); the mix only when none is supported.
  // Picking a pair in the Languages section switches the keyboard to that pair.
  function wordOf(k) {
    var p = H.PAIRS[k], l = p.lines[0];
    return { k: k, src: l[0].split(' ')[0], dst: l[1].split(' ')[0], bubble: p.mode === 'bubble' };
  }
  var mine = (H.found && H.found.length) ? H.found : H.heroPairs;
  var words = mine.map(wordOf), gen = 0;
  function build(w) {
    var n = Math.min(w.src.length, w.dst.length), h = '';
    for (var i = 0; i < n; i++) h += '<span class="cap"><b>' + w.src[i] + '</b><i>' + w.dst[i] + '</i></span>';
    row.innerHTML = h; roT.textContent = ''; roF.textContent = w.dst; roF.dir = RTL.test(w.dst) ? 'rtl' : 'ltr';
    art.dataset.state = 'typing';
  }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  var still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function showStill(w) { build(w); roT.textContent = w.src; row.querySelectorAll('.cap').forEach(function (c) { c.classList.add('on'); }); art.dataset.state = w.bubble ? 'asked' : 'fixed'; }
  async function loop(my) {
    for (var n = 0; my === gen; n++) {
      var w = words[n % words.length]; build(w); await wait(500);
      var caps = row.querySelectorAll('.cap');
      for (var i = 0; i < caps.length && my === gen; i++) {
        caps[i].classList.add('down'); roT.textContent += w.src[i]; await wait(150);
        caps[i].classList.remove('down'); await wait(70 + Math.random() * 80);
      }
      if (my !== gen) return;
      await wait(350);
      for (var j = 0; j < caps.length && my === gen; j++) { caps[j].classList.add('on'); await wait(60); }
      if (my !== gen) return;
      art.dataset.state = w.bubble ? 'asked' : 'fixed';
      await wait(2600);
    }
  }
  function start() { gen++; if (still) showStill(words[0]); else loop(gen); }
  document.addEventListener('typonik:pair', function (e) { words = [wordOf(e.detail)]; start(); });
  start();
})();
