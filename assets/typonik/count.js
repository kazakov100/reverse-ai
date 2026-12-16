// The website's own counter (api/v1/hit.mjs): sends a page view, a Download click and a download start to our own
// server, as day totals. No cookie, no ID, nothing stored in the browser, nothing sent anywhere else. Off in this
// browser when the owner's flag "umami.disabled" is set (the dashboard's "Don't count them"), with Do Not Track on,
// and for automated browsers.
(function () {
  'use strict';
  try { if (localStorage.getItem('umami.disabled') === '1') return; } catch (e) { /* storage blocked: count */ }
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
