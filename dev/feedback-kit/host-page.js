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
  // Grey boxes over what mustn't be drawn, placed in the copy of the page the picture is made from,
  // so the real page is never touched (GEN-006). Every app: password fields (PRV-002). A sensitive
  // app: everything outside a safe area that shows text, a picture, a chart or a drawing surface
  // (PRV-014), and every text box even inside a safe area (PRV-060). Boxes at least 60 by 16 px
  // say "Private" (PRV-059). Any failure withholds the picture (PRV-016, PRV-070).
  var MEDIA = { IMG: 1, CANVAS: 1, SVG: 1, VIDEO: 1, IFRAME: 1, PICTURE: 1, OBJECT: 1, EMBED: 1 };
  function isTextBox(e) {
    if (e.tagName === 'TEXTAREA' || e.tagName === 'SELECT') return true;
    if (e.tagName !== 'INPUT') return false;
    return ['checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'range', 'color', 'hidden'].indexOf((e.type || 'text').toLowerCase()) < 0;
  }
  function ownText(e) { for (var c = e.firstChild; c; c = c.nextSibling) if (c.nodeType === 3 && c.nodeValue.trim()) return true; return false; }
  function coverClone(cdoc, sens, safe) {
    var win = cdoc.defaultView, body = cdoc.body, targets = [];
    var inSafe = function (e) { return safe.some(function (sel) { try { return !!e.closest(sel); } catch (x) { throw new Error('bad safe area ' + sel); } }); };
    Array.prototype.forEach.call(body.querySelectorAll('*'), function (e) {
      if (e.closest('#fk-btn, #fk-panel')) return;
      var tag = e.tagName.toUpperCase();
      if (tag === 'INPUT' && (e.type || '').toLowerCase() === 'password') { targets.push(e); return; }
      if (!sens) return;
      if (isTextBox(e)) { targets.push(e); return; }
      if (inSafe(e)) return;
      if (MEDIA[tag] || ownText(e)) targets.push(e);
    });
    var style = cdoc.createElement('style');
    style.textContent = '[data-fk-covered],[data-fk-covered] *{visibility:hidden!important}';
    cdoc.head.appendChild(style);
    var boxes = targets.map(function (e) {
      var r = e.getBoundingClientRect();
      e.setAttribute('data-fk-covered', '');
      var b = cdoc.createElement('div'), big = r.width >= 60 && r.height >= 16;
      b.style.cssText = 'position:absolute;z-index:2147483647;background:#9a9a9a;color:#fff;font:12px sans-serif;display:flex;align-items:center;justify-content:center;border-radius:3px;' +
        'left:' + (r.left + win.scrollX) + 'px;top:' + (r.top + win.scrollY) + 'px;width:' + r.width + 'px;height:' + r.height + 'px';
      if (big) b.textContent = 'Private';
      return b;
    });
    boxes.forEach(function (b) { body.appendChild(b); });
    return boxes.length;
  }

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
      var sens = S.sensitive === true, priv = S.privacy || {}, screens = priv.screens || [];
      if (sens && screens.indexOf(this.screenName()) < 0) return Promise.resolve({ result: 'withheld', reason: 'screen not in the privacy survey', covered: 0 }); // PRV-016
      if (typeof h2c !== 'function') return Promise.resolve({ result: 'failed', reason: 'picture library not available' });
      var skipped = [], covered = 0, coverFailed = false;
      if (document.querySelector('video')) skipped.push('video');
      if (document.querySelector('iframe')) skipped.push('embedded frames');
      var timer, timeout = new Promise(function (res, rej) { timer = setTimeout(function () { rej(new Error('took longer than 10 seconds')); }, 10000); });
      var shot = h2c(document.documentElement, {
        x: global.scrollX, y: global.scrollY, width: global.innerWidth, height: global.innerHeight,
        scale: Math.min(global.devicePixelRatio || 1, 2), logging: false, useCORS: false,
        backgroundColor: (function () { var b = global.getComputedStyle(document.body).backgroundColor, h = global.getComputedStyle(document.documentElement).backgroundColor; return /rgba\(0, 0, 0, 0\)|transparent/.test(b) ? (/rgba\(0, 0, 0, 0\)|transparent/.test(h) ? '#ffffff' : h) : b; })(),
        windowWidth: global.innerWidth, windowHeight: global.innerHeight,
        ignoreElements: function (e) { return e.id === 'fk-btn' || e.id === 'fk-panel'; },
        onclone: function (cdoc) {                                                  // cover before anything is drawn (PRV-014)
          try { covered = coverClone(cdoc, sens, priv.safeAreas || []); } catch (e) { coverFailed = true; }
        }
      });
      return Promise.race([shot, timeout]).then(function (canvas) {
        clearTimeout(timer);
        var max = 4096, w = canvas.width, h = canvas.height, k = Math.min(1, max / w, max / h);
        if (k < 1) { var c2 = document.createElement('canvas'); c2.width = Math.round(w * k); c2.height = Math.round(h * k); c2.getContext('2d').drawImage(canvas, 0, 0, c2.width, c2.height); canvas = c2; }
        if (coverFailed) return { result: 'withheld', reason: 'covering failed', covered: 0 };   // PRV-016, PRV-070
        return { picture: canvas.toDataURL('image/jpeg', 0.85), result: skipped.length ? 'known incomplete' : 'complete', skipped: skipped, covered: covered };
      }, function (err) { clearTimeout(timer); return { result: 'failed', reason: String(err && err.message || err) }; });
    },
    chatContext: function (session) {
      return { intro: 'This is an ordinary app, not a game. The picture is a rebuilt copy of the visible page, which can differ slightly from what was on screen.', facts: session.evidence };
    }
  });
})(typeof window !== 'undefined' ? window : this);
