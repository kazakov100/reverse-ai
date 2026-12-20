// The website's own counter (api/v1/hit.mjs): sends a page view, a Download click and a download start to our own
// server, as day totals. No cookie, no ID, nothing stored in a visitor's browser, nothing sent anywhere else. Off in this
// browser when the owner's flag "umami.disabled" is set (the dashboard's "Don't count them"), with Do Not Track on,
// and for automated browsers.
(function () {
  'use strict';
  if (typeof TypLang !== 'undefined' && TypLang.redirecting) return; // lang.js is sending this visitor to the Hebrew page, which counts
  // The owner's browser (flag set): nothing is sent. The only thing kept is how many installers this browser itself
  // started, as {mac, win} in this browser's own storage, so the dashboard can take the owner's downloads off GitHub's
  // counts. It adds 1 when /get opens an installer (the same rule as get/index.html) or on a click on a link straight to
// an installer.
  try {
    if (localStorage.getItem('umami.disabled') === '1') {
      var OWN = 'typonik.own_downloads';
      var mine = function (o) {
        try {
          var c = JSON.parse(localStorage.getItem(OWN) || '{}');
          if (!c || typeof c !== 'object' || Array.isArray(c)) c = {};       // anything odd stored: start again
          var n = function (v) { v = Math.floor(Number(v)); return v > 0 ? v : 0; };
          c = { mac: n(c.mac), win: n(c.win) };
          c[o] += 1;
          localStorage.setItem(OWN, JSON.stringify(c));
        } catch (e) { /* not counted */ }
      };
      var ua0 = navigator.userAgent, phone0 = /iPhone|iPad|iPod|Android/.test(ua0) || (/Macintosh/.test(ua0) && navigator.maxTouchPoints > 1);
      if (/^\/get(\/he)?\/?$/.test(location.pathname) && !phone0 && !new URLSearchParams(location.search).get('os')) {
        var h0 = location.hash.slice(1);
        var o0 = h0 === 'mac' || h0 === 'win' ? h0 : h0 === 'phone' ? '' : (/Windows/.test(ua0) ? 'win' : 'mac');
        if (o0) mine(o0);
      }
      // any link straight to an installer on GitHub ("Download again", the .pkg links on /it): Mac or Windows by file
      document.addEventListener('click', function (e) {
        var a = e.target.closest && e.target.closest('a[href*="/releases/"]');
        var f = a && (a.getAttribute('href') || '').split('/').pop();
        if (/-mac\.(dmg|pkg)$/i.test(f)) mine('mac');
        else if (/-windows\.zip$|-win-Setup\.exe$/i.test(f)) mine('win');
      }, true);
      return;
    }
  } catch (e) { /* storage blocked: count */ }
  if (navigator.doNotTrack === '1' || navigator.webdriver) return;
  var send = function (body) {
    try {
      var data = JSON.stringify(body);
      if (navigator.sendBeacon) navigator.sendBeacon('/api/v1/hit', new Blob([data], { type: 'text/plain' }));
      else fetch('/api/v1/hit', { method: 'POST', body: data, keepalive: true, credentials: 'omit' }).catch(function () {});
    } catch (e) { /* a missed count never breaks the page */ }
  };
  var entry = true;
  try { entry = !document.referrer || new URL(document.referrer).host !== location.host; } catch (e) { /* keep true */ }
  if (typeof TypLang !== 'undefined' && TypLang.entry) entry = true;   // sent here from the English page by lang.js on arrival
  send({ v: 1, t: 'view', p: location.pathname, entry: entry });

  // a download starts on /get when it is opened from a home Download button (#mac / #win), as get/index.html does
  var ua = navigator.userAgent, phone = /iPhone|iPad|iPod|Android/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  var os = location.hash.slice(1);
  if (/^\/get(\/he)?\/?$/.test(location.pathname) && !phone && (os === 'mac' || os === 'win') && !new URLSearchParams(location.search).get('os')) {
    send({ v: 1, t: 'start', os: os });
  }

  // Download clicks: the buttons carry data-umami-event="download" / "download-again" with -place and -os
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('[data-umami-event]');
    if (!a) return;
    var name = a.getAttribute('data-umami-event'), place = a.getAttribute('data-umami-event-place'), o = a.getAttribute('data-umami-event-os');
    if (name === 'download' && place) send(o ? { v: 1, t: 'download', place: place, os: o } : { v: 1, t: 'download', place: place });
    else if (name === 'download-again' && o) send({ v: 1, t: 'download-again', os: o });
  }, true);
})();
