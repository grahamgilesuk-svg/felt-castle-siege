/* Feedback Kit app connection for ordinary apps (0.2).
   Used when the app supplies no connection of its own. It takes the picture by rebuilding the
   visible page with the html2canvas library (bundled with the app, never loaded from another
   website: GEN-009), never pauses anything, and records the app's optional state report.
   An app can add facts by defining window.FeedbackKitStateReport = function () { return {...}; }
   (at most 4 KB of plain facts, never passwords, keys or private details: CTX-004). */
(function (global) {
  'use strict';
  if (!global.FeedbackKit) return;
  var S = global.FeedbackKitSettings || {};
  global.FeedbackKit.setHost({
    kind: 'page',
    evidenceField: 'state',
    screenName: function () {
      var h = document.querySelector(S.screenNameSelector || 'h1, h2');
      return (h && h.textContent.trim()) || document.title || 'unavailable';
    },
    evidence: function () {                                                         // CTX-004, CTX-009
      var f = global.FeedbackKitStateReport;
      if (typeof f !== 'function') return { status: 'not supplied' };
      var r;
      try { r = f(); } catch (e) { return { status: 'unavailable (failed)' }; }
      var text = JSON.stringify(r);
      if (text && text.length > 4096) return { status: 'unavailable (too large)' };
      return { status: 'supplied', report: r };
    },
    capture: function () {                                                          // ARC-002, CAP-002, CAP-004 to CAP-010
      var h2c = global.html2canvas;
      if (typeof h2c !== 'function') return Promise.resolve({ result: 'failed', reason: 'picture library not available' });
      var skipped = [];
      if (document.querySelector('video')) skipped.push('video');
      if (document.querySelector('iframe')) skipped.push('embedded frames');
      var timer, timeout = new Promise(function (res, rej) { timer = setTimeout(function () { rej(new Error('took longer than 10 seconds')); }, 10000); });
      var shot = h2c(document.documentElement, {
        x: global.scrollX, y: global.scrollY, width: global.innerWidth, height: global.innerHeight,
        scale: Math.min(global.devicePixelRatio || 1, 2), logging: false, useCORS: false,
        backgroundColor: (function () { var b = global.getComputedStyle(document.body).backgroundColor, h = global.getComputedStyle(document.documentElement).backgroundColor; return /rgba\(0, 0, 0, 0\)|transparent/.test(b) ? (/rgba\(0, 0, 0, 0\)|transparent/.test(h) ? '#ffffff' : h) : b; })(),
        windowWidth: global.innerWidth, windowHeight: global.innerHeight,
        ignoreElements: function (e) { return e.id === 'fk-btn' || e.id === 'fk-panel'; }
      });
      return Promise.race([shot, timeout]).then(function (canvas) {
        clearTimeout(timer);
        var max = 4096, w = canvas.width, h = canvas.height, k = Math.min(1, max / w, max / h);
        if (k < 1) { var c2 = document.createElement('canvas'); c2.width = Math.round(w * k); c2.height = Math.round(h * k); c2.getContext('2d').drawImage(canvas, 0, 0, c2.width, c2.height); canvas = c2; }
        return { picture: canvas.toDataURL('image/jpeg', 0.85), result: skipped.length ? 'known incomplete' : 'complete', skipped: skipped };
      }, function (err) { clearTimeout(timer); return { result: 'failed', reason: String(err && err.message || err) }; });
    },
    chatContext: function (session) {
      return { intro: 'This is an ordinary app, not a game. The picture is a rebuilt copy of the visible page, which can differ slightly from what was on screen.', facts: session.evidence };
    }
  });
})(typeof window !== 'undefined' ? window : this);
