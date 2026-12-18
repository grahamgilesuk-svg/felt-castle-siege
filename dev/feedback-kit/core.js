/* Feedback Kit core 0.2 (development builds only).
   The same file in every app. It holds the button, the panel, drawing, the note, saving rules,
   the change history, the chat box, export and the owner check. It knows nothing about any
   particular app or platform: those come from connectors (ARC-001 to ARC-007).

   Connectors register themselves after this file loads:
     FeedbackKit.addPlatform(platform)   where notes are kept, who the owner is, files, asking an AI
     FeedbackKit.setHost(host)           the app itself: picture, pause, state, chat context
   Settings come from window.FeedbackKitSettings. Never ship this file in a public release. */
(function (global) {
  'use strict';
  var S = global.FeedbackKitSettings || {};
  if (S.developmentFlag !== true) return;                                         // GEN-001
  var KIT_VERSION = '0.5';
  var OWNER = 'Owner';                                                            // no personal name anywhere in the kit
  var DEV_AI = S.developerAIName || 'The developer AI';                            // CON-015, CON-014
  // The output contract's status table (LOOP-006) and who may write which field (LOOP-010).
  var MOVES = { 'waiting>in progress': 'dev', 'in progress>needs your decision': 'dev', 'needs your decision>in progress': 'owner',
    'needs your decision>won\'t do': 'owner', 'in progress>fixed in development': 'dev', 'fixed in development>done': 'owner',
    'fixed in development>waiting': 'owner', 'in progress>won\'t do': 'dev' };
  var FIELDS = { owner: ['note', 'kind', 'severity', 'expected', 'drawn', 'pictureFlagged', 'confirmed', 'decisionAnswer', 'status', 'history'],
    dev: ['status', 'reply', 'fixedIn', 'replyBy', 'approval', 'replayLevel', 'history'] };
  function checkChange(old, fields, who) {                                         // LOOP-021: refused in the update itself
    var e = null;
    Object.keys(fields).forEach(function (k) { if (!e && FIELDS[who].indexOf(k) < 0) e = k + ' can\'t be changed by ' + (who === 'owner' ? 'the owner' : 'the developer AI'); });
    if (!e && 'status' in fields && fields.status !== old.status && MOVES[old.status + '>' + fields.status] !== who)
      e = 'the status can\'t go from "' + old.status + '" to "' + fields.status + '" this way';
    if (!e && 'history' in fields) {                                                 // LOOP-024: earlier entries kept exactly
      var h = old.history || [], nh = fields.history || [];
      if (nh.length < h.length || JSON.stringify(nh.slice(0, h.length)) !== JSON.stringify(h)) e = 'earlier history entries can\'t be changed';
    }
    if (!e) return null;
    var err = new Error(e); err.code = 'not allowed'; return err;
  }
  function statusLabel(n) {                                                        // LOOP-003
    return { 'waiting': 'Waiting', 'in progress': DEV_AI + ' is working on it', 'needs your decision': 'Needs your decision',
      'fixed in development': 'Fixed in version ' + (n.fixedIn || '(not given)') + ' – please check', 'done': 'Done', 'won\'t do': 'Won\'t do' }[n.status] || n.status;
  }
  var NOTE_LIMIT = 2000;
  var DRAFT_KEY = 'feedbackkit-draft-' + (S.appId || 'app');
  var doc = global.document;
  var platforms = [], host = null, platform = null, mode = 'starting';

  // ---------- small helpers ----------
  function el(tag, attrs, text) {
    var e = doc.createElement(tag);
    if (attrs) for (var k in attrs) {
      if (k === 'style') e.style.cssText = attrs[k];
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]);
      else e.setAttribute(k, attrs[k]);
    }
    if (text != null) e.textContent = text;
    return e;
  }
  function ask(container, text, yes, no) {                                        // GEN-020: questions inside the panel
    return new Promise(function (resolve) {
      var q = el('div', { style: 'border:2px solid #e8508a;border-radius:8px;padding:8px;margin:8px 0;background:#fff' });
      q.appendChild(el('div', null, text));
      q.appendChild(el('button', { class: 'fk-on', onclick: function () { q.remove(); resolve(true); } }, yes));
      q.appendChild(el('button', { onclick: function () { q.remove(); resolve(false); } }, no));
      container.appendChild(q); q.scrollIntoView({ block: 'nearest' });
    });
  }
  function toast(text) {
    var t = el('div', { role: 'status', style: 'position:fixed;left:16px;right:16px;bottom:16px;background:#222;color:#fff;padding:12px;border-radius:8px;z-index:100000;font:15px sans-serif' }, text);
    doc.body.appendChild(t); setTimeout(function () { t.remove(); }, 5000);
  }
  function cut(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
  function isoLocal(d) {
    var off = -d.getTimezoneOffset(), sign = off >= 0 ? '+' : '-', a = Math.abs(off);
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' +
      p(d.getMinutes()) + ':' + p(d.getSeconds()) + sign + p(Math.floor(a / 60)) + ':' + p(a % 60);
  }
  function newId() { return 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function dataUrlToBlob(u) {
    var parts = u.split(','), bin = atob(parts[1]), arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: (parts[0].match(/data:([^;]+)/) || [])[1] || 'image/jpeg' });
  }
  var kitErrors = [];
  var SENS = S.sensitive === true, PRIV = S.privacy || {}, PV = global.FeedbackKitPrivacy;
  // Only the kit's own fixed messages go in its error list in a sensitive app (PRV-072).
  function kitError(msg, fixed) { kitErrors.push({ time: isoLocal(new Date()), message: SENS ? (fixed || 'Unexpected kit error') : cut(msg, 200) }); if (kitErrors.length > 10) kitErrors.shift(); } // GEN-005, GEN-014
  // ---------- privacy for automatic evidence in a sensitive app (PRV-018 to PRV-023, PRV-031, PRV-062, PRV-063, PRV-071) ----------
  var hiddenCount = 0;
  function safeText(s, field) {                                                   // PRV-018, PRV-022: check before shortening (PRV-023)
    if (!SENS) return s;
    try { var r = PV.hide(s, S); hiddenCount += r.count; return r.text; } catch (e) { kitError('', 'Privacy check failed on ' + (field || 'a text item')); return 'withheld (privacy check failed)'; }  // PRV-037
  }
  function inSafeArea(node) {
    var areas = PRIV.safeAreas || [];
    return !!(node && node.closest && areas.some(function (sel) { try { return !!node.closest(sel); } catch (e) { return false; } }));
  }
  function safeReason(r) {                                                        // PRV-063
    if (!SENS || !r) return r;
    r = String(r);
    return /second|time/i.test(r) ? 'timed out' : /permission|grant/i.test(r) ? 'no permission' : /network|connection|offline/i.test(r) ? 'no connection' :
      /full|quota/i.test(r) ? 'storage full' : /refus|reject/i.test(r) ? 'refused by the store' : /survey|covering/i.test(r) ? r : 'unknown error';
  }
  function typesSafe() {                                                          // PRV-038: number, yes or no, or one of listed words
    var named = PRIV.safeState || {};
    return Object.keys(named).every(function (k) {
      var ty = named[k];
      return ty === 'number' || ty === 'yes or no' || (ty && Array.isArray(ty.oneOf) && ty.oneOf.length > 0 && ty.oneOf.every(function (w) { return typeof w === 'string'; }));
    });
  }
  function safeState(ev) {
    try { return safeState1(ev); } catch (e) { kitError('', 'Privacy check failed on the state report'); return { status: 'withheld (privacy check failed)' }; }   // PRV-022
  }
  function safeState1(ev) {                                                       // PRV-021, PRV-038 to PRV-041
    if (!SENS || !ev || !ev.report || typeof ev.report !== 'object') return ev;
    var named = PRIV.safeState || {}, kept = {}, out = 0;
    Object.keys(ev.report).forEach(function (k) {
      var type = named[k], v = ev.report[k];
      if (!type) { out++; return; }
      var okv = type === 'number' ? typeof v === 'number' && isFinite(v) : type === 'yes or no' ? typeof v === 'boolean' :
        (type && Array.isArray(type.oneOf)) ? type.oneOf.indexOf(v) >= 0 : false;
      kept[k] = okv ? v : 'withheld (not a safe value)';
    });
    var r = { status: ev.status, report: kept };
    if (out) r.leftOut = out + ' items left out for privacy';
    return r;
  }

  // ---------- local queue: notes waiting to save (SAV-004, SAV-012, SAV-018, GEN-015, PRV-033, PRV-076) ----------
  // One stored item per note, so two open copies of the app can't overwrite each other's queue (R-028 finding 25).
  var QPRE = 'feedbackkit-q-' + (S.appId || 'app') + '-', QMAX = 20, SAVE_MS = S.saveTimeoutMs || 15000;
  (function migrateQueue() {
    try {
      var oldKey = 'feedbackkit-queue-' + (S.appId || 'app'), q = JSON.parse(global.localStorage.getItem(oldKey) || 'null');
      if (Array.isArray(q)) { q.forEach(function (e) { if (e && e.note && e.note.id) global.localStorage.setItem(QPRE + e.note.id, JSON.stringify(e)); }); global.localStorage.removeItem(oldKey); }
    } catch (e) {}
  })();
  function queueAll() {
    var out = [];
    try { for (var i = 0; i < global.localStorage.length; i++) { var k = global.localStorage.key(i); if (k && k.indexOf(QPRE) === 0) { var e = JSON.parse(global.localStorage.getItem(k)); if (e && e.appId === (S.appId || 'app') && e.note) { Object.defineProperty(e, '__key', { value: k }); out.push(e); } } } } catch (e) {}
    return out;
  }
  function queuePut(note) {                                                       // one slot per distinct version: a different version never replaces another (0.5.4 late save)
    var have = queueAll(), same = have.filter(function (e) { return e.note.id === note.id && plain(e.note) === plain(note); })[0];
    if (same) return true;                                                          // this exact version is already kept
    if (have.length >= QMAX) return false;                                          // refuse rather than discard (GEN-015)
    var key = have.some(function (e) { return e.__key === QPRE + note.id; }) ? QPRE + note.id + '~' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) : QPRE + note.id;
    try { global.localStorage.setItem(key, JSON.stringify({ appId: S.appId || 'app', queued: isoLocal(new Date()), note: note })); return true; } catch (e) { return false; }
  }
  var failedHere = {};                                                            // refusals remembered even when the device can't record them (25b)
  function queueMark(entry, failed) { failedHere[entry.__key] = failed; try { var e = JSON.parse(global.localStorage.getItem(entry.__key)); if (e) { e.failed = failed; global.localStorage.setItem(entry.__key, JSON.stringify(e)); } } catch (e) {} }
  function plain(note) { var o = {}; Object.keys(note || {}).forEach(function (k) { if (k.indexOf('__') !== 0) o[k] = note[k]; }); return JSON.stringify(o); }
  function queueDropSame(note) {                                                  // drop only the exact waiting copy that was confirmed, never newer words
    queueAll().forEach(function (e) { if (e.note.id === note.id && plain(e.note) === plain(note)) { try { global.localStorage.removeItem(e.__key); } catch (x) {} } });
  }
  function dropIfKept(n, res) { if (n && n.__queued && res && res.kept === true) queueDropSame(n); }   // never discard a waiting note without another lasting copy of it (K04a)
  function queueDrop(id) { queueAll().forEach(function (e) { if (e.note.id === id) { try { global.localStorage.removeItem(e.__key); } catch (x) {} } }); }   // kept for test tools only; the kit itself uses queueDropSame
  function withTimeout(pr, ms) {
    var timer;
    return Promise.race([pr, new Promise(function (res, rej) { timer = setTimeout(function () { var e = new Error('no answer within ' + (ms / 1000) + ' seconds'); e.code = 'timeout'; rej(e); }, ms); })])
      .then(function (v) { clearTimeout(timer); return v; }, function (e) { clearTimeout(timer); throw e; });
  }
  function isTemporary(err) { return platform.store.temporary ? platform.store.temporary(err) : (err && err.code === 'timeout'); }
  var retrying = false;
  function retryQueue() {                                                         // every 30 s and at start (SAV-012), silently (SAV-023)
    if (!platform || retrying) return Promise.resolve();
    retrying = true;
    var work = function () {
      return queueAll().filter(function (e) { return !e.failed && !failedHere[e.__key]; }).reduce(function (c, e) {
        return c.then(function () {
          // A retry goes through the store's guarded save, which never replaces a copy already
          // stored at the same or a higher revision, so an old queued copy can't overwrite a newer note.
          return withTimeout(platform.store.save(e.note), SAVE_MS).then(function () { queueDropSame(e.note); }, function (err) {
            if (err && err.code === 'deleted' && err.kept === true) queueDropSame(e.note);   // SAV-019; only once the kit holds a lasting copy
            else if (!isTemporary(err)) queueMark(e, (err && (err.code || err.message)) || 'refused');   // stop retrying a permanent refusal
          });
        });
      }, Promise.resolve()).then(function () { return platform.store.retryPictures ? platform.store.retryPictures().catch(function () {}) : null; });
    };
    var L = global.navigator && global.navigator.locks;                           // one retrying window at a time
    var run = L && L.request ? L.request('feedbackkit-retry-' + (S.appId || 'app'), { ifAvailable: true }, function (lock) { return lock ? work() : null; }) : work();
    return Promise.resolve(run).then(function () { retrying = false; updateBadge(); refreshOpenList(); }, function () { retrying = false; });
  }

  function refreshOpenList() {                                                    // the open list shows what just happened (25a)
    var v = panel && panel.querySelector('#fk-saved');
    if (v && v.style.display !== 'none' && !panel.querySelector('#fk-note-view')) { var m = v.querySelector('.fk-msg'); showSaved(m ? m.textContent : ''); }
  }

  // ---------- rolling context (CTX-003) ----------
  var taps = [], hostErrors = [];
  function screenName() {
    try {
      var n = host.screenName() || 'unavailable';
      if (SENS) return (PRIV.screens || []).indexOf(n) >= 0 ? cut(n, 80) : '[hidden]';                 // PRV-062
      return cut(n, 80);
    } catch (e) { return 'unavailable'; }
  }
  doc.addEventListener('pointerdown', function (e) {
    if (panel && panel.contains(e.target)) return;
    if (button && button.contains(e.target)) return;
    var t = e.target, label = t.getAttribute && (t.getAttribute('aria-label') || t.id || t.textContent) || t.tagName;
    label = String(label).trim();
    if (SENS) label = inSafeArea(t) ? safeText(label, 'a tap\'s control label') : '[hidden]';                                     // PRV-019, PRV-018
    taps.push({ time: isoLocal(new Date()), screen: screenName(), control: cut(label, 50) });
    if (taps.length > 15) taps.shift();
  }, true);
  global.addEventListener('error', function (e) {
    var m = e.message;
    if (SENS && (PRIV.safeErrors || []).indexOf(String(m).replace(/^Uncaught (\w*Error: )?/, '')) < 0) {   // PRV-071
      var file = String(e.filename || '').split('/').pop().split('?')[0] || 'unknown file';
      m = 'Error message withheld (' + ((e.error && e.error.name) || 'Error') + ', ' + file + ':' + (e.lineno || 0) + ')';
    }
    hostErrors.push({ time: isoLocal(new Date()), message: cut(m, 200) });
    if (hostErrors.length > 10) hostErrors.shift();
  });

  // ---------- UI ----------
  var css = '#fk-btn{position:fixed;left:16px;bottom:96px;width:56px;height:56px;border-radius:50%;background:#e8508a;color:#fff;border:3px solid #fff;font:bold 24px sans-serif;z-index:99998;box-shadow:0 2px 8px rgba(0,0,0,.35);cursor:pointer}' +
    '#fk-btn.fk-in{position:absolute;left:auto;right:12px;top:12px;bottom:auto}' +
    '@media (min-width:700px){#fk-btn{width:64px;height:64px;font-size:28px}}' +
    '#fk-btn.fk-tab{width:44px;height:44px;left:0;border:0;border-radius:0;box-shadow:none;font-size:0;background:linear-gradient(to right,#e8508a 0,#e8508a 12px,transparent 12px)}#fk-btn.fk-tab #fk-badge{display:none!important}' +
    '#fk-badge{position:absolute;top:-6px;right:-6px;min-width:20px;height:20px;border-radius:10px;background:#222;color:#fff;font:12px/20px sans-serif;padding:0 4px}' +
    '#fk-panel{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:99999;display:flex;align-items:flex-start;justify-content:center;overflow:auto;font:15px/1.4 -apple-system,Segoe UI,sans-serif;color:#222}' +
    '#fk-box{background:#fffdf8;margin:12px;padding:14px;border-radius:12px;max-width:720px;width:100%}' +
    '#fk-box button{min-height:44px;min-width:44px;margin:4px 4px 4px 0;padding:0 12px;font:15px sans-serif;border-radius:8px;border:1px solid #999;background:#fff;color:#222}' +
    '#fk-box button.fk-on{background:#e8508a;color:#fff;border-color:#e8508a}' +
    '#fk-box textarea{width:100%;box-sizing:border-box;min-height:90px;font:16px sans-serif;padding:8px}' +
    '#fk-pic{position:relative;width:100%;touch-action:none}#fk-pic canvas{display:block;margin:0 auto;max-width:100%;max-height:42vh;width:auto;height:auto;border-radius:6px}' +   // the note box stays in view on tall screens
    '#fk-box button.fk-open{color:#222;font:15px sans-serif;padding:4px 0;min-height:44px}.fk-msg{color:#a0003a;margin:6px 0}.fk-warn{background:#fff4d6;border-left:4px solid #b26b00;padding:6px 8px;margin:6px 0;font-size:15px}.fk-small{font-size:15px;color:#555}' +
    '#fk-log{margin:6px 0}.fk-me,.fk-ai{padding:8px 10px;border-radius:10px;margin:6px 0;white-space:pre-wrap}.fk-me{background:#fde3ee;margin-left:15%}.fk-ai{background:#eef3ea;margin-right:15%}' +
    '#fk-chat{border-top:1px solid #ddd;margin-top:10px;padding-top:8px}#fk-chat textarea{min-height:56px}' +
    '.fk-row{display:flex;gap:10px;align-items:center;border-top:1px solid #ddd;padding:8px 0}.fk-row img{width:64px;height:36px;object-fit:cover;border-radius:4px}';
  doc.head.appendChild(el('style', null, css));

  var HIDE_KEY = 'feedbackkit-hidden-' + (S.appId || 'app');
  var button = el('button', { id: 'fk-btn', 'aria-label': 'Report something about this screen', onclick: function () { if (button.classList.contains('fk-tab')) setHidden(false); else openKit(); } }, '✎'); // OPN-001, OPN-002
  function setHidden(h) {                                                          // OPN-005, OPN-008: remembered on this device
    button.classList.toggle('fk-tab', h);
    button.setAttribute('aria-label', h ? 'Show the feedback button' : 'Report something about this screen');
    try { if (h) global.localStorage.setItem(HIDE_KEY, '1'); else global.localStorage.removeItem(HIDE_KEY); } catch (e) {}
  }
  var badge = el('span', { id: 'fk-badge' });
  button.appendChild(badge);
  var panel = null, session = null, opening = false;

  function updateBadge() {                                                          // OPN-003
    if (!platform) return;
    platform.store.list().then(function (list) {
      var ids = {}; list.forEach(function (x) { ids[x.id] = true; });
      var n = list.filter(function (x) { return x.status === 'waiting'; }).length + queueAll().length;
      badge.textContent = n > 99 ? '99+' : String(n);
      badge.style.display = n ? 'block' : 'none';
    }, function () {});
  }
  global.addEventListener('keydown', function (e) {                                 // OPN-007
    if (!platform) return;
    if (e.key === 'F1' || (e.metaKey && e.shiftKey && (e.key === 'f' || e.key === 'F'))) {
      e.preventDefault();
      if (panel) { panel.focus(); return; }
      openKit();
    }
  });

  // ---------- F1 open + F2 capture + F3 context ----------
  function openKit() {
    if (panel) { panel.focus(); return; }                                          // OPN-009
    if (opening) return;
    opening = true;
    var pressed = new Date();
    session = { id: newId(), chat: [] };
    try {
      session.wasPaused = host.isPaused ? !!host.isPaused() : true;
      button.style.visibility = 'hidden';                                            // CAP-001
      if (!session.wasPaused && host.pause) host.pause();                            // CAP-019 (games)
      session.pauseStatus = host.pauseStatus ? host.pauseStatus() : 'not applicable';
      session.waypoint = {                                                           // CTX-001: at the press
        screen: screenName(), heading: SENS ? screenName() : cut(doc.title, 80), scroll: Math.round(global.scrollY || 0),   // PRV-019: in a sensitive app only a surveyed screen name
        screenSize: global.innerWidth + ' by ' + global.innerHeight,
        device: cut(safeText(global.navigator.userAgent, 'the device description'), 160),
        touch: ('ontouchstart' in global || (global.navigator.maxTouchPoints || 0) > 0) ? 'touch screen' : 'no touch screen', // CTX-011
        mode: global.matchMedia && global.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
        time: isoLocal(pressed), appVersion: S.appVersion || 'unavailable', kitVersion: KIT_VERSION,
        taps: taps.slice(), errors: hostErrors.slice()
      };
      try { session.evidence = host.evidence ? host.evidence() : null; } catch (e) { session.evidence = { status: 'unavailable (failed)' }; }
      if (host.kind !== 'game') session.evidence = safeState(session.evidence);
      if (SENS && host.kind === 'game' && session.evidence) session.evidence = { status: 'withheld' };   // PRV-067 until a game names its safe fields
    } catch (err) { return failOpen(err); }
    Promise.resolve().then(function () { return host.capture(); }).then(function (c) {
      session.picture = c && c.picture || null;
      session.capture = c || { result: 'failed', reason: 'no picture' };
      if (SENS && host.kind === 'game' && !(c && c.covered === true)) { session.picture = null; session.capture = { result: 'withheld', reason: 'game frame not covered' }; } // PRV-068
      if (session.capture.reason) session.capture.reason = safeReason(session.capture.reason);
    }, function (err) {
      session.picture = null; session.capture = { result: 'failed', reason: String(err && err.message || err) };
    }).then(function () {
      opening = false;
      buildPanel();
    }).catch(failOpen);
  }
  function failOpen(err) {
    opening = false;
    kitError(err && err.message);
    closeKit();
    toast('The feedback panel couldn\'t open. Please try again.');                // OPN-010
  }

  var drawCanvas, strokes = [], current = null, kind = 'problem', noteBox, expBox = null, severity = '', msg, saveBtnRef = null, saving = false, EXP_LIMIT = 1000;
  function buildPanel() {
    strokes = []; kind = 'problem'; drawCanvas = null;
    panel = el('div', { id: 'fk-panel', tabindex: '-1', role: 'dialog', 'aria-label': 'Feedback' });
    var box = el('div', { id: 'fk-box' });
    panel.appendChild(box);
    var picArea = el('div', { id: 'fk-picarea' }); box.appendChild(picArea);
    renderPicture(picArea, box);
    var kinds = el('div', null);
    var bP = el('button', { class: 'fk-on', onclick: function () { kind = 'problem'; bP.className = 'fk-on'; bI.className = ''; } }, 'Problem');
    var bI = el('button', { onclick: function () { kind = 'idea'; bI.className = 'fk-on'; bP.className = ''; } }, 'New idea');
    kinds.appendChild(bP); kinds.appendChild(bI); box.appendChild(kinds);
    box.appendChild(el('label', { for: 'fk-note' }, 'What\'s wrong, or what would you like?'));
    noteBox = el('textarea', { id: 'fk-note' });
    try { noteBox.value = global.localStorage.getItem(DRAFT_KEY) || ''; } catch (e) {}  // EXP-005
    var counter = el('div', { class: 'fk-small' }), warn = el('div', { id: 'fk-warn' }), warnTimer = null;
    function showWarnings() {                                                       // PRV-042: a line, nothing more
      warn.textContent = '';
      if (!SENS) return;
      PV.find(noteBox.value + '\n' + (expBox ? expBox.value : ''), S).forEach(function (d) {
        var line = el('div', { class: 'fk-small' }, 'This may be a private detail: ' + d.text + ' ');
        line.appendChild(el('button', { onclick: function () { removeDetail(d.text); } }, 'Remove'));
        warn.appendChild(line);
      });
    }
    function removeDetail(detail) {                                                 // PRV-026, PRV-028, PRV-029
      if (noteBox.value.indexOf(detail) >= 0) noteBox.value = PV.remove(noteBox.value, detail);
      else if (expBox) expBox.value = PV.remove(expBox.value, detail);
      try { global.localStorage.setItem(DRAFT_KEY, noteBox.value); if (expBox) global.localStorage.setItem(DRAFT_KEY + '-expected', expBox.value); } catch (e) {}
      session.removals = (session.removals || 0) + 1;
      showWarnings();
      if (session.chat.length) warn.appendChild(el('div', { class: 'fk-small' }, 'Anything already sent to ' + (platform.aiName || 'the AI') + ' can\'t be taken back.'));   // CHT-012
    }
    session.removeDetail = removeDetail;
    noteBox.addEventListener('input', function () {
      clearTimeout(warnTimer); warnTimer = setTimeout(showWarnings, 2000);
      try { global.localStorage.setItem(DRAFT_KEY, noteBox.value); } catch (e) {}
      var left = NOTE_LIMIT - noteBox.value.length;
      counter.textContent = left < 0 ? 'Your note is ' + (-left) + ' characters over the limit. Shorten it to save.' : (left <= 200 ? left + ' characters left' : '');
      saveBtn.disabled = left < 0 || (expBox && EXP_LIMIT - expBox.value.length < 0);
    });
    box.appendChild(noteBox); box.appendChild(counter); box.appendChild(warn);
    box.appendChild(el('label', { for: 'fk-expected' }, 'What did you expect? (optional)'));                  // EXP-002
    expBox = el('textarea', { id: 'fk-expected', style: 'min-height:56px' });
    try { expBox.value = global.localStorage.getItem(DRAFT_KEY + '-expected') || ''; } catch (e) {}
    var expCounter = el('div', { class: 'fk-small' });
    expBox.addEventListener('input', function () {
      clearTimeout(warnTimer); warnTimer = setTimeout(showWarnings, 2000);
      try { global.localStorage.setItem(DRAFT_KEY + '-expected', expBox.value); } catch (e) {}
      var left = EXP_LIMIT - expBox.value.length;                                       // EXP-003, EXP-014, EXP-019
      expCounter.textContent = left < 0 ? 'Your note is ' + (-left) + ' characters over the limit. Shorten it to save.' : (left <= 200 ? left + ' characters left' : '');
      saveBtn.disabled = left < 0 || NOTE_LIMIT - noteBox.value.length < 0;
    });
    box.appendChild(expBox); box.appendChild(expCounter);
    var sev = el('div', null); severity = '';
    ['Stops me', 'Annoying', 'Cosmetic'].forEach(function (label) {                   // EXP-012: optional, tap again to clear
      var b = el('button', { onclick: function () {
        severity = severity === label ? '' : label;
        Array.prototype.forEach.call(sev.children, function (x) { x.className = x.textContent === severity ? 'fk-on' : ''; });
      } }, label);
      sev.appendChild(b);
    });
    box.appendChild(el('div', { class: 'fk-small' }, 'How bad is it? (optional)')); box.appendChild(sev);
    if (expBox.value) expBox.dispatchEvent(new Event('input'));
    if (noteBox.value) setTimeout(showWarnings, 0);                                // a kept draft put back (PRV-042)
    if (platform.ask) buildChat(box);
    msg = el('div', { class: 'fk-msg', role: 'status' });
    box.appendChild(msg);
    var saveBtn = el('button', { class: 'fk-on', onclick: saveNote }, 'Save note');
    saveBtnRef = saveBtn; saving = false;
    box.appendChild(saveBtn);
    box.appendChild(el('button', { onclick: showSaved }, 'Saved notes'));
    box.appendChild(el('button', { onclick: function () {
      var dirty = noteBox.value.trim() || (expBox && expBox.value.trim()) || strokes.length || session.chat.length;
      if (saving && saveBtn.textContent === 'Saving…') { ask(box, 'This note is still saving. Your words stay in this panel\'s draft until the save is confirmed.', 'Close', 'Keep open').then(function (y) { if (y) closeKit(); }); return; }
      if (!dirty) { closeKit(); return; }
      ask(box, 'Discard this note?', 'Discard', 'Keep editing').then(function (y) { if (y) { clearDraft(); closeKit(); } });   // EXP-008
    } }, 'Close'));
    box.appendChild(el('button', { onclick: function () {
      var dirty = noteBox.value.trim() || (expBox && expBox.value.trim()) || strokes.length || session.chat.length;
      var go = function () { setHidden(true); closeKit(); };
      if (saving && saveBtn.textContent === 'Saving…') { ask(box, 'This note is still saving. Your words stay in this panel\'s draft until the save is confirmed.', 'Hide', 'Keep open').then(function (y) { if (y) go(); }); return; }
      if (!dirty) { go(); return; }
      ask(box, 'Discard this note?', 'Discard', 'Keep editing').then(function (y) { if (y) { clearDraft(); go(); } });
    } }, 'Hide button'));                                                              // OPN-005
    box.appendChild(el('div', { class: 'fk-small' }, (host.kind === 'game' ? 'Game ' + session.pauseStatus + '. ' : '') + 'Notes are kept in: ' + mode + '. Feedback Kit ' + KIT_VERSION + ' (test build).'));
    doc.body.appendChild(panel);
    panel.focus();
    if (noteBox.value) noteBox.dispatchEvent(new Event('input'));
  }

  // ---------- the picture: drawing tools, flag, own screenshot (CAP-006 to CAP-018, EXP-001, EXP-013) ----------
  var tool = 'pen';
  function renderPicture(area, box) {
    area.textContent = ''; drawCanvas = null;
    if (session.picture) {
      var picWrap = el('div', { id: 'fk-pic' });
      drawCanvas = el('canvas');
      var img = new Image();
      img.onload = function () { drawCanvas.width = img.width; drawCanvas.height = img.height; drawCanvas._img = img; redraw(); };
      img.src = session.picture;
      picWrap.appendChild(drawCanvas);
      drawCanvas.addEventListener('pointerdown', penDown);
      drawCanvas.addEventListener('pointermove', penMove);
      global.addEventListener('pointerup', penUp);
      area.appendChild(picWrap);
      var tools = el('div', null);
      var bPen = el('button', { class: tool === 'pen' ? 'fk-on' : '', onclick: function () { tool = 'pen'; bPen.className = 'fk-on'; bArrow.className = ''; } }, 'Pen');
      var bArrow = el('button', { class: tool === 'arrow' ? 'fk-on' : '', onclick: function () { tool = 'arrow'; bArrow.className = 'fk-on'; bPen.className = ''; } }, 'Arrow');
      tools.appendChild(bPen); tools.appendChild(bArrow);
      tools.appendChild(el('button', { onclick: function () { strokes.pop(); redraw(); } }, 'Undo'));            // EXP-017
      tools.appendChild(el('button', { onclick: function () { if (!strokes.length) return; ask(box, 'Remove all your drawing?', 'Remove', 'Keep').then(function (y) { if (y) { strokes = []; redraw(); } }); } }, 'Clear'));   // EXP-018
      area.appendChild(tools);
      if (session.capture.result === 'known incomplete') area.appendChild(el('div', { class: 'fk-small' }, 'Some parts of the screen may be missing from this picture: ' + (session.capture.skipped || []).join(', ') + '.'));   // CAP-013
      if (session.capture.result === 'own screenshot') area.appendChild(el('div', { class: 'fk-small' }, 'Check your screenshot for private details before saving.'));   // CAP-017
      else {
        var flag = el('label', { class: 'fk-small', style: 'display:flex;align-items:center;gap:8px;min-height:44px' });
        var tick = el('input', { type: 'checkbox', style: 'width:24px;height:24px' });
        tick.checked = !!session.flagged; tick.addEventListener('change', function () { session.flagged = tick.checked; });
        flag.appendChild(tick); flag.appendChild(doc.createTextNode('Picture doesn\'t match what I saw'));          // CAP-006
        area.appendChild(flag);
      }
    } else {
      area.appendChild(el('div', { style: 'background:#ccc;padding:28px;text-align:center;border-radius:6px' }, 'No picture'));   // EXP-013
      area.appendChild(el('div', { class: 'fk-msg' }, session.capture && session.capture.result === 'withheld' ?
        'The picture wasn\'t kept because private parts of the screen couldn\'t be covered. Your note and where you were will still be saved.' :   // PRV-054
        'The screen couldn\'t be captured this time. Your note and where you were will still be saved.'));   // CAP-005
    }
    var own = el('button', { onclick: function () { chooseOwn(area, box); } }, 'Use my own screenshot');       // CAP-007
    area.appendChild(own);
    var ownMsg = el('div', { class: 'fk-msg', id: 'fk-ownmsg' }); area.appendChild(ownMsg);
  }
  function chooseOwn(area, box) {
    var input = el('input', { type: 'file', accept: 'image/jpeg,image/png', style: 'display:none' });
    input.addEventListener('change', function () {
      var f = input.files && input.files[0]; input.remove();
      if (!f) return;                                                                 // CAP-015: cancel changes nothing
      var say = function (m) { var o = doc.getElementById('fk-ownmsg'); if (o) o.textContent = m; };
      if (!/^image\/(jpeg|png)$/.test(f.type)) { say('Please choose a JPEG or PNG picture.'); return; }      // CAP-011, CAP-014
      if (f.size > 10 * 1048576) { say('That picture is larger than 10 MB. Please choose a smaller one.'); return; }
      var url = URL.createObjectURL(f), im = new Image();
      im.onload = function () {
        URL.revokeObjectURL(url);
        var k = Math.min(1, 4096 / im.width, 4096 / im.height), c = doc.createElement('canvas');
        c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
        var use = function () {
          session.picture = c.toDataURL('image/jpeg', 0.85); session.capture = { result: 'own screenshot' }; session.flagged = false;   // CAP-016, PRV-017
          strokes = []; renderPicture(area, box);
        };
        if (strokes.length) ask(area, 'Replacing the picture will remove your drawing. Carry on?', 'Replace', 'Keep this picture').then(function (y) { if (y) use(); });   // CAP-018
        else use();
      };
      im.onerror = function () { URL.revokeObjectURL(url); say('That picture couldn\'t be opened.'); };
      im.src = url;
    });
    doc.body.appendChild(input); input.click();
  }

  function pt(e) {
    var r = drawCanvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };   // EXP-016
  }
  function penDown(e) { current = [pt(e)]; current.type = tool; strokes.push(current); if (drawCanvas.setPointerCapture) drawCanvas.setPointerCapture(e.pointerId); }
  function penMove(e) { if (current) { current.push(pt(e)); redraw(); } }
  function penUp() { current = null; }
  function redraw() {
    var img = drawCanvas && drawCanvas._img; if (!img) return;
    var g = drawCanvas.getContext('2d'), W = drawCanvas.width, H = drawCanvas.height;
    g.drawImage(img, 0, 0);
    g.strokeStyle = '#e8508a'; g.lineCap = 'round'; g.lineJoin = 'round';
    g.lineWidth = Math.max(4, W / 160);                                               // EXP-007
    strokes.forEach(function (s) {
      if (s.type === 'arrow' && s.length > 1) {                                       // EXP-001, EXP-007: a straight arrow, tip at the end
        var a = s[0], b = s[s.length - 1], ax = a.x * W, ay = a.y * H, bx = b.x * W, by = b.y * H, ang = Math.atan2(by - ay, bx - ax), hl = g.lineWidth * 4;
        g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by);
        g.moveTo(bx, by); g.lineTo(bx - hl * Math.cos(ang - 0.5), by - hl * Math.sin(ang - 0.5));
        g.moveTo(bx, by); g.lineTo(bx - hl * Math.cos(ang + 0.5), by - hl * Math.sin(ang + 0.5)); g.stroke();
        return;
      }
      g.beginPath(); s.forEach(function (p, i) { g[i ? 'lineTo' : 'moveTo'](p.x * W, p.y * H); }); g.stroke();
    });
  }
  function currentPicture() { return session.picture ? (strokes.length && drawCanvas && drawCanvas.width ? drawCanvas.toDataURL('image/jpeg', 0.85) : session.picture) : ''; }
  function clearDraftIf(note) {                                                    // the draft goes only when it holds exactly the words just confirmed
    try { if ((global.localStorage.getItem(DRAFT_KEY) || '') === (note.note || '') && (global.localStorage.getItem(DRAFT_KEY + '-expected') || '') === (note.expected || '')) clearDraft(); } catch (e) {}
  }
  function clearDraft() { try { global.localStorage.removeItem(DRAFT_KEY); global.localStorage.removeItem(DRAFT_KEY + '-expected'); } catch (e) {} }   // EXP-015

  // ---------- Talk to an AI about the frozen moment ----------
  // The AI sees the picture and the facts the app's connection supplies, and may use the
  // app's tools (for a game, its own rules run forward). It cannot change the code: the fix
  // happens later in a chat that reads the conversation saved with the note.
  function buildChat(box) {
    var chat = el('div', { id: 'fk-chat' });
    chat.appendChild(el('label', { for: 'fk-ask' }, 'Talk to ' + platform.aiName + ' about this moment'));
    var log = el('div', { id: 'fk-log' });
    chat.appendChild(log);
    var askBox = el('textarea', { id: 'fk-ask', rows: '2', placeholder: (host.chatPlaceholder || 'For example: why does this look wrong?') });
    var send = el('button', { class: 'fk-on', onclick: function () {
      var q = askBox.value.trim(); if (!q) return;
      if (SENS) {                                                                     // CHT-009, CHT-010
        var words = [q, noteBox ? noteBox.value : ''].concat(session.chat.map(function (m) { return m.who === OWNER ? m.text : ''; })).join('\n');
        var found = PV.find(words, S);
        if (found.length) {
          var old = doc.getElementById('fk-chatcheck'); if (old) old.remove();
          var c2 = el('div', { id: 'fk-chatcheck', style: 'border:2px solid #e8508a;border-radius:8px;padding:8px;margin:8px 0;background:#fff' });
          found.forEach(function (d) { c2.appendChild(el('div', { class: 'fk-small' }, 'This may be a private detail: ' + d.text)); });
          c2.appendChild(el('button', { class: 'fk-on', onclick: function () {
            var q2 = PV.removeAll(askBox.value, S);
            if (noteBox) { var before = noteBox.value; noteBox.value = PV.removeAll(noteBox.value, S); if (noteBox.value !== before) { session.removals = (session.removals || 0) + 1; try { global.localStorage.setItem(DRAFT_KEY, noteBox.value); } catch (e) {} } }
            session.chat.forEach(function (m) { if (m.who === OWNER) m.text = PV.removeAll(m.text, S); });
            c2.remove(); askAI(q2.trim(), log, askBox, send);
          } }, 'Remove and send'));
          c2.appendChild(el('button', { onclick: function () { c2.remove(); askAI(q, log, askBox, send); } }, 'Send as written'));
          c2.appendChild(el('button', { onclick: function () { c2.remove(); } }, 'Cancel'));
          chat.insertBefore(c2, send.nextSibling);
          return;
        }
      }
      askAI(q, log, askBox, send);
    } }, 'Ask ' + platform.aiName);
    chat.appendChild(askBox); chat.appendChild(send);
    chat.appendChild(el('div', { class: 'fk-small' }, platform.aiName + ' sees this picture and the facts about this moment. ' + (platform.aiCostNote || '') + ' The conversation is saved with the note.'));
    box.appendChild(chat);
  }
  function askAI(question, log, input, sendBtn) {
    session.chat.push({ who: OWNER, text: question, time: isoLocal(new Date()) });
    log.appendChild(el('div', { class: 'fk-me' }, question));
    var reply = el('div', { class: 'fk-ai' }, 'Thinking…'); log.appendChild(reply);
    reply.scrollIntoView({ block: 'nearest' });
    input.value = ''; sendBtn.disabled = true;
    var ctx = {};
    try { ctx = host.chatContext ? host.chatContext(session) : {}; } catch (e) { ctx = {}; }
    var rules = 'You are helping the owner of this app, who may not be a programmer, while they use a development copy of it. ' +
      'They pressed the feedback button at this moment. You are shown a picture of the screen at that moment and facts about it (JSON). ' +
      (ctx.intro ? ctx.intro + ' ' : '') +
      'Answer in plain British English, briefly, with no jargon, in connected sentences. Say what you think is happening and why, using the facts. ' +
      'You cannot change the app\'s code: when something needs fixing, say plainly what the fix would be, and that it will be made in their next chat with the developer AI, which reads this conversation. ' +
      'Never claim you have fixed anything.';
    var facts = { screen: session.waypoint.screen, screenSize: session.waypoint.screenSize, device: session.waypoint.device, touch: session.waypoint.touch, facts: ctx.facts || session.evidence };
    var msgs = [{ role: 'user', content: rules + '\n\nFacts at this moment:\n' + JSON.stringify(facts) +
      (noteBox && noteBox.value.trim() ? '\n\nThe owner\'s note so far: ' + noteBox.value : '') },
      { role: 'assistant', content: 'Understood. I have the picture and the facts. What would you like to know?' }];
    session.chat.slice(0, -1).forEach(function (m) { msgs.push({ role: m.who === OWNER ? 'user' : 'assistant', content: m.text }); });
    msgs.push({ role: 'user', content: question });
    var pic = currentPicture();
    platform.ask(msgs, { tools: ctx.tools || [], picture: pic ? dataUrlToBlob(pic) : null, onText: function (t) { reply.textContent = t; } }).then(function (text) {
      if (SENS) text = PV.hide(text, S).text;                                        // CHT-011
      reply.textContent = text;
      session.chat.push({ who: platform.aiName, text: text, time: isoLocal(new Date()) });
    }, function (err) {
      reply.textContent = platform.aiName + ' couldn\'t answer just now (' + (err && (err.code || err.message) || 'error') + '). Your question is kept with the note.';
      reply.className = 'fk-msg';
    }).then(function () { sendBtn.disabled = false; reply.scrollIntoView({ block: 'nearest' }); });
  }

  // ---------- F6 save ----------
  function saveNote(asWritten) {
    var words = noteBox.value;
    if (SENS && asWritten !== true && !saving) {                                    // PRV-024, PRV-025, PRV-055
      var found = PV.find(words + '\n' + (expBox ? expBox.value : ''), S);
      if (found.length) {
        var old = doc.getElementById('fk-check'); if (old) old.remove();
        var q = el('div', { id: 'fk-check', style: 'border:2px solid #e8508a;border-radius:8px;padding:8px;margin:8px 0;background:#fff' });
        q.appendChild(el('div', null, 'This note may contain private details:'));
        found.forEach(function (d) {
          var line = el('div', { class: 'fk-small' }, d.text + ' ');
          line.appendChild(el('button', { onclick: function () { session.removeDetail(d.text); line.remove(); } }, 'Remove'));
          q.appendChild(line);
        });
        q.appendChild(el('button', { class: 'fk-on', onclick: function () {
          PV.find(noteBox.value + '\n' + (expBox ? expBox.value : ''), S).forEach(function (d) { session.removeDetail(d.text); });
          q.remove(); saveNote(true);
        } }, 'Remove all and save'));
        q.appendChild(el('button', { onclick: function () { q.remove(); saveNote(true); } }, 'Save as written'));
        q.appendChild(el('button', { onclick: function () { q.remove(); } }, 'Keep editing'));
        msg.parentNode.insertBefore(q, msg);
        return;
      }
    }
    if (!words.trim() && !(expBox && expBox.value.trim()) && !strokes.length && !session.chat.length) { msg.textContent = 'Add a few words or draw on the picture first.'; return; } // EXP-004
    if (saving) return;                                                             // SAV-002
    saving = true; saveBtnRef.disabled = true; saveBtnRef.textContent = 'Saving…';
    // A save belongs to the panel it started in: a late answer never changes another panel (0.5.4 late save)
    var myPanel = panel, myBtn = saveBtnRef, myMsg = msg, myBox = noteBox, myExp = expBox, mySession = session;
    function here() { return panel === myPanel && session === mySession; }
    var c = session.capture;
    var note = {
      format: '1', id: session.id, revision: 1, app: S.appName, appVersion: S.appVersion, kitVersion: KIT_VERSION,
      kind: kind, note: words, expected: expBox ? expBox.value : '', severity: severity, created: isoLocal(new Date()),
      picture: currentPicture(),
      pictureStatus: c.result + (c.skipped && c.skipped.length ? ' (' + c.skipped.join(', ') + ')' : c.reason ? ' (' + c.reason + ')' : ''),
      pictureFlagged: !!session.flagged, drawn: strokes.length > 0,
      waypoint: session.waypoint, chat: session.chat, status: 'waiting', reply: '', fixedIn: '',
      protection: SENS ? 'sensitive app' : 'ordinary app',                          // read by restore (PRV-048, PRV-074)
      history: [{ date: isoLocal(new Date()), who: OWNER, field: 'note', action: 'created' }]
    };
    for (var ri = 0; ri < (session.removals || 0); ri++) note.history.push({ date: isoLocal(new Date()), who: OWNER, field: 'note', action: 'removed a private detail' }); // PRV-029, never the words
    if (SENS) {                                                                       // PRV-031, PRV-053
      var withheld = (c.result === 'withheld' ? 1 : 0) + (session.evidence && session.evidence.leftOut ? parseInt(session.evidence.leftOut, 10) : 0);
      var hid = JSON.stringify(note.waypoint).split('[hidden]').length - 1;
      note.privacy = (hid || c.covered || withheld) ? hid + ' details hidden, ' + (c.covered || 0) + ' areas covered, ' + withheld + ' items withheld or left out' : 'Nothing hidden';
    }
    note[host.evidenceField || 'state'] = session.evidence;
    fitPicture(note.picture).then(function (pic) { note.picture = pic; return withTimeout(platform.store.save(note), SAVE_MS); }).then(function (res) {
      clearDraftIf(note);                                                             // saved: its draft copy is no longer needed
      if (!here()) { updateBadge(); return; }                                         // that panel has gone; its note is saved
      if (res && res.pictureLost) {                                                   // A3: told before the panel closes
        myBtn.textContent = 'Saved';
        myMsg.textContent = 'Note saved, but the picture couldn\'t be uploaded or kept on this device, so the picture was lost.';
        setTimeout(function () { if (here()) closeKit(); }, 8000);                    // long enough to read before it closes
        return;
      }
      myMsg.textContent = res && res.picture === 'waiting' ? 'Saved. The picture is still uploading and will be added by itself.'
        : res && res.picture === 'refused, kept' ? 'Saved. The picture couldn\'t be uploaded yet; it is kept on this device and will be tried again.' : 'Saved';   // SAV-005
      setTimeout(function () { if (here()) closeKit(); }, 1000);
    }, function (err) {
      var kept = isTemporary(err) && queuePut(note);                                  // SAV-004: kept on the device, beside any other waiting version
      if (kept) { updateBadge(); clearDraftIf(note); }                                 // a lasting waiting copy exists, so the draft may go
      if (!here()) return;                                                            // never re-enable or clear another panel
      if (isTemporary(err)) {
        if (kept) {
          session.chat = []; strokes = []; myBox.value = ''; if (myExp) myExp.value = '';
          myBtn.textContent = 'Waiting to save';
          myMsg.textContent = 'Waiting to save. The note is kept on this device and will save by itself when the connection is back. You can close the panel.';
          return;
        }
        saving = false; myBtn.disabled = false; myBtn.textContent = 'Save note';
        myMsg.textContent = 'This note can\'t be kept on this device yet. Keep this panel open until it saves.';   // SAV-018
        return;
      }
      saving = false; myBtn.disabled = false; myBtn.textContent = 'Save note';
      if (err && err.code === 'quota_exceeded') { myMsg.textContent = 'Storage is full. To make room, delete old notes. You can export them first to keep a copy.'; return; } // SAV-020
      myMsg.textContent = (err && err.code === 'unguarded')
        ? 'Notes can\'t be saved safely in this copy: its storage can\'t stop one save overwriting another, so nothing was saved. Your words are kept here; copy them somewhere else before closing.'
        : 'This note couldn\'t be saved (' + (err && (err.code || err.message) || 'error') + '). Your words are kept here; try again in a moment.'; // SAV-010
    });
  }

  // A picture is kept inside its note's record, so it is made small enough to fit (S-38): smaller and
  // a little softer until it is no more than about 180 KB. The note is never refused because of its size.
  function fitPicture(url) {
    var MAX = 180000;
    if (!url || url.length <= MAX || typeof Image === 'undefined') return Promise.resolve(url);
    return new Promise(function (res) {
      var img = new Image();
      img.onload = function () {
        var scale = Math.min(1, 1600 / Math.max(img.width, img.height)), q = 0.8, out = url;
        for (var i = 0; i < 12; i++) {
          var c = doc.createElement('canvas'); c.width = Math.max(1, Math.round(img.width * scale)); c.height = Math.max(1, Math.round(img.height * scale));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          out = c.toDataURL('image/jpeg', q);
          if (out.length <= MAX) break;
          if (q > 0.55) q -= 0.1; else scale *= 0.8;
        }
        res(out);
      };
      img.onerror = function () { res(url); };
      img.src = url;
    });
  }

  // ---------- F7 / F8 saved notes, export, delete ----------
  function withQueued(list) {                                                     // notes still waiting to save show too
    var ids = {}; list.forEach(function (x) { ids[x.id] = true; });
    var h = platform.store.health ? platform.store.health() : {}, gone = {}; (h.deleted || []).forEach(function (id) { gone[id] = true; });
    var q = queueAll().filter(function (e) { return !gone[e.note.id]; }).map(function (e) { var c = JSON.parse(JSON.stringify(e.note)); c.__queued = true; if (e.failed || failedHere[e.__key]) c.__failed = e.failed || failedHere[e.__key]; return c; });
    return q.concat(list).sort(function (x, y) { return x.created < y.created ? 1 : -1; });            // LOOP-001: one list, newest first
  }
  function showSaved(message) {
    if (typeof message !== 'string') message = '';                                    // a button press passes an event, not a message
    var box = panel.querySelector('#fk-box');
    platform.store.list().then(function (list) { renderSaved(box, withQueued(list), message); }, function (err) {
      renderSaved(box, withQueued([]), 'Saved notes couldn\'t be read (' + (err && (err.code || err.message)) + '). Only notes kept on this device are shown.');
    });
  }
  function renderSaved(box, list, message) {
    var view = el('div', { id: 'fk-saved' });
    view.appendChild(el('h3', null, 'Saved notes'));
    var use = el('div', { class: 'fk-small' }, ' '); view.appendChild(use);
    platform.store.usage().then(function (s) { use.textContent = s; });
    var out = el('div', { class: 'fk-msg', role: 'status' }, message || null);
    var hl = platform.store.health ? platform.store.health() : null;
    if (hl) {
      if (hl.incomplete) view.appendChild(el('p', { class: 'fk-warn' }, 'Storage couldn\'t be read completely, so notes are not shown until it can be. Nothing has been removed.'));
      if (hl.withheld && hl.withheld.length) view.appendChild(el('p', { class: 'fk-warn' }, hl.withheld.length + (hl.withheld.length === 1 ? ' note is' : ' notes are') + ' hidden until its stored history checks out. Nothing has been removed.'));
      if (hl.moveProblem) view.appendChild(el('p', { class: 'fk-warn' }, hl.moveProblem));
      var goneIds = {}; (hl.deleted || []).forEach(function (id) { goneIds[id] = true; });
      var heldN = (hl.held || []).length + (hl.onDevice || []).length + queueAll().filter(function (e) { return goneIds[e.note.id]; }).length;   // versions kept on this device count too (K03, K04a)
      if (heldN) view.appendChild(el('button', { onclick: function () { showHeld(view, out); } }, heldN + (heldN === 1 ? ' change is' : ' changes are') + ' held for your review'));
    }
    if (!list.length) view.appendChild(el('p', null, 'No notes yet. Tap the pink button on any screen to report something about it.'));
    list.forEach(function (n) {
      var row = el('div', { class: 'fk-row' });
      var src = n.__queued ? (n.picture || '') : platform.store.pictureUrl(n);
      row.appendChild(src ? el('img', { src: src, alt: '' }) : el('div', { style: 'width:64px;height:36px;background:#ccc' }));
      var summary = el('button', { class: 'fk-open', 'data-note': n.id, style: 'flex:1;text-align:left;border:none;background:none', onclick: function () { renderNote(view, n, out); } },
        (n.kind === 'idea' ? 'New idea' : 'Problem') + ' · ' + statusLabel(n) + (n.__queued ? (n.__failed ? ' · Couldn\'t save: ' + n.__failed : ' · Waiting to save') : '') + (n.__conflict ? ' · Changed in two places' : '') + (n.__legacy ? ' · Moving to the new format' : '') + ' · ' + n.created.slice(0, 16).replace('T', ' ') + ' · ' + n.waypoint.screen + ' — ' + cut(n.note, 120)); // LOOP-013
      row.appendChild(summary);
      view.appendChild(row);
    });
    var OLD = 90 * 24 * 3600 * 1000, now = Date.now();
    var oldDone = list.filter(function (n) {
      if (n.__queued || n.status !== 'done') return false;
      var last = (n.history || []).filter(function (h) { return h.field === 'status' && h.new === 'done'; }).pop();
      return last && now - Date.parse(last.date) > OLD;
    });
    if (oldDone.length) view.appendChild(el('button', { onclick: function () {
      ask(view, 'Clear ' + oldDone.length + ' finished notes and their pictures? This can\'t be undone.', 'Clear', 'Cancel').then(function (y) {   // SAV-016
        if (!y) return;
        var done = 0, partly = 0;
        oldDone.reduce(function (c, n) { return c.then(function () { return platform.store.remove(n).then(function (res) { done++; dropIfKept(n, res); }, function (e) { if (e && e.code === 'partial') { done++; partly++; } }); }); }, Promise.resolve()).then(function () {
          updateBadge(); view.remove();
          var tail = partly ? ' ' + partly + (partly === 1 ? ' of them still has' : ' of them still have') + ' a picture or stored record to remove; it will be tried again.' : '';
          showSaved((done === oldDone.length ? 'Cleared ' + done + ' notes.' : 'Cleared ' + done + ' of ' + oldDone.length + ' notes. ' + (oldDone.length - done) + ' couldn\'t be cleared; please try again.') + tail);   // SAV-021
        });
      });
    } }, 'Clear ' + oldDone.length + ' finished notes older than 90 days'));               // SAV-009, never automatic
    view.appendChild(el('button', { onclick: function () { exportAll(out); } }, 'Export all notes'));
    view.appendChild(el('button', { onclick: function () { copyAll(out); } }, 'Copy all notes'));
    view.appendChild(el('button', { onclick: function () { pickRestoreFile(out, view); } }, 'Restore notes from a file'));
    view.appendChild(el('button', { onclick: function () { view.remove(); } }, 'Back'));
    view.appendChild(out);
    var old = box.querySelector('#fk-saved'); if (old) old.remove();
    box.appendChild(view);
    view.scrollIntoView();
  }
  function showHeld(view, out) {
    platform.store.heldChanges().then(function (items) {
      var hl = platform.store.health ? platform.store.health() : {}, gone = {}; (hl.deleted || []).forEach(function (id) { gone[id] = true; });
      queueAll().forEach(function (e) { if (gone[e.note.id]) items.push({ note: e.note.id, why: 'kept on this device; the note was deleted', state: e.note, at: e.queued }); });   // copies the screen still holds
      var box = el('div', { id: 'fk-held' });
      box.appendChild(el('h3', null, 'Changes held for your review'));
      box.appendChild(el('p', { class: 'fk-small' }, 'These changes were made somewhere you couldn\'t see when you deleted a note or removed a detail. They are kept, not shown in the list, and not sent to the developer AI.'));
      items.forEach(function (it) {
        var s = it.state || {};
        box.appendChild(el('div', { class: 'fk-row' }, (it.at || '').replace('T', ' ').slice(0, 16) + ' · ' + it.why + ' — ' + cut(s.note || '(no words)', 200)));
      });
      box.appendChild(el('button', { onclick: function () { box.remove(); } }, 'Back'));
      var old = view.querySelector('#fk-held'); if (old) old.remove();
      view.appendChild(box); box.scrollIntoView();
    }, function (e) { out.textContent = 'Held changes couldn\'t be read (' + (e.code || e.message) + ').'; });
  }

  // ---------- F7 export and restore: one ZIP file, readable anywhere (HND-002 to HND-012) ----------
  var CRC = (function () { var c, tab = []; for (var n = 0; n < 256; n++) { c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; tab[n] = c >>> 0; } return tab; })();
  function crc32(b) { var c = 0xFFFFFFFF; for (var i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  function utf8(s) { return new TextEncoder().encode(s); }
  function zipBuild(files) {                                                        // stored (uncompressed) ZIP, opens on any computer
    var parts = [], central = [], off = 0, now = new Date();
    var dt = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)) & 0xFFFF;
    var dd = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xFFFF;
    files.forEach(function (f) {
      var name = utf8(f.name), data = f.bytes, crc = crc32(data);
      var h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
      h.setUint16(10, dt, true); h.setUint16(12, dd, true); h.setUint32(14, crc, true); h.setUint32(18, data.length, true);
      h.setUint32(22, data.length, true); h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
      parts.push(new Uint8Array(h.buffer), name, data);
      var c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
      c.setUint16(12, dt, true); c.setUint16(14, dd, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
      c.setUint16(28, name.length, true); c.setUint32(42, off, true);
      central.push(new Uint8Array(c.buffer), name);
      off += 30 + name.length + data.length;
    });
    var csize = central.reduce(function (a, b) { return a + b.length; }, 0);
    var e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
    e.setUint32(12, csize, true); e.setUint32(16, off, true);
    var all = parts.concat(central, [new Uint8Array(e.buffer)]), total = all.reduce(function (a, b) { return a + b.length; }, 0);
    var out = new Uint8Array(total), p = 0; all.forEach(function (b) { out.set(b, p); p += b.length; });
    return out;
  }
  function zipRead(u8) {                                                            // reads ZIPs made by this kit (stored entries)
    var v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), i = u8.length - 22;
    while (i >= 0 && v.getUint32(i, true) !== 0x06054b50) i--;
    if (i < 0) throw new Error('it isn\'t a ZIP file');
    var n = v.getUint16(i + 10, true), p = v.getUint32(i + 16, true), files = {};
    for (var k = 0; k < n; k++) {
      if (v.getUint32(p, true) !== 0x02014b50) throw new Error('the file is damaged');
      var method = v.getUint16(p + 10, true), crc = v.getUint32(p + 16, true), size = v.getUint32(p + 20, true);
      var nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true), loc = v.getUint32(p + 42, true);
      var name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nlen));
      if (method !== 0) throw new Error('it wasn\'t made by the Feedback Kit');
      var start = loc + 30 + v.getUint16(loc + 26, true) + v.getUint16(loc + 28, true), data = u8.subarray(start, start + size);
      if (data.length !== size || crc32(data) !== crc) throw new Error('the file is damaged');
      files[name] = data; p += 46 + nlen + xlen + clen;
    }
    return files;
  }
  function b64ToU8(b) { var s = atob(b), a = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; }
  function u8ToB64(a) { var s = '', i, step = 0x8000; for (i = 0; i < a.length; i += step) s += String.fromCharCode.apply(null, a.subarray(i, i + step)); return btoa(s); }
  function fullNotes(notes) {
    return Promise.all(notes.map(function (n) { return platform.store.withPicture ? platform.store.withPicture(n) : Promise.resolve(n); }));
  }
  function buildZip(notes) {                                                        // HND-003, HND-010
    return fullNotes(notes).then(function (full) {
      var files = [], records = [], missing = [];
      full.forEach(function (n) {
        var r = JSON.parse(JSON.stringify(n)), pic = r.picture; delete r.picture;
        r.pictureFile = '';
        if (pic && /^data:image\/(jpeg|png);base64,/.test(pic)) {
          r.pictureFile = 'pictures/' + r.id + '.jpg';
          files.push({ name: r.pictureFile, bytes: b64ToU8(pic.split(',')[1]) });
        } else if (r.pictureId || /pending|failed/.test(r.pictureStatus || '')) missing.push(r.id + ' (' + (r.pictureStatus || 'picture missing') + ')');
        records.push(r);
      });
      var stamp = isoLocal(new Date());
      var readme = 'Feedback Kit ' + KIT_VERSION + ' export from ' + S.appName + ', made ' + stamp + '.\n\n' +
        'notes.json holds ' + records.length + ' note(s) in the kit\'s record format, version 1. Each note\'s picture, where there is one, is in the pictures folder, named by note ID, and the note\'s "pictureFile" gives its name.\n' +
        'Give this file to any AI or person who is helping with the app. It can also be loaded back into the app with "Restore notes from a file".\n' +
        (missing.length ? '\nNotes whose picture is missing or still uploading:\n' + missing.map(function (m) { return '- ' + m; }).join('\n') + '\n' : '\nEvery note\'s picture is included.\n');
      files.unshift({ name: 'read-me.txt', bytes: utf8(readme) });
      files.unshift({ name: 'notes.json', bytes: utf8(JSON.stringify({ format: '1', exportedBy: 'Feedback Kit ' + KIT_VERSION, app: S.appName, appId: S.appId, exported: stamp, notes: records }, null, 1)) });
      return zipBuild(files);
    });
  }
  function saveZip(name, out, notes, confirmed) {                                   // HND-002, HND-005, HND-006, HND-015
    if (SENS && !confirmed) {                                                        // PRV-034
      ask(out.parentNode || panel, 'This file may hold health, money or case details. Keep it somewhere private.', 'Export', 'Cancel').then(function (y) { if (y) saveZip(name, out, notes, true); });
      return;
    }
    buildZip(notes).then(function (bytes) { return platform.saveFile(name, new Blob([bytes], { type: 'application/zip' })); }).then(function (m) {
      out.textContent = m || ('Exported "' + name + '".');
    }).catch(function (err) { out.textContent = 'The export couldn\'t be saved here (' + (err && (err.code || err.message)) + ').'; });
  }
  function exportAll(out) {
    platform.store.list().then(function (l) { return withQueued(l).map(function (n) { if (n.__queued) { delete n.__queued; n.savedToApp = 'not yet saved to the app'; } return n; }); }).then(function (notes) { saveZip(S.appName + ' notes ' + isoLocal(new Date()).slice(0, 10) + '.zip', out, notes); });
  }
  function exportOne(n, out) { saveZip(S.appName + ' note ' + n.id + '.zip', out, [n]); }
  // ---------- full view of one note (LOOP-012, LOOP-020, LOOP-023, LOOP-005, LOOP-014) ----------
  function act(n, fields, view, out, label) {
    var now = isoLocal(new Date()), add = [];
    ['confirmed', 'decisionAnswer', 'status'].forEach(function (k) {
      if (k in fields) add.push({ date: now, who: OWNER, field: k, action: 'changed', previous: n[k] || '', new: fields[k] });  // LOOP-007
    });
    fields.history = (n.history || []).concat(add);                               // LOOP-024: add only, never rewrite
    var bad = checkChange(n, fields, 'owner');
    if (bad) { out.textContent = 'That change isn\'t allowed: ' + bad.message + '.'; return; }
    platform.store.change(n, fields, function (fresh) { return checkChange(fresh, fields, 'owner'); }).then(function () {
      updateBadge(); view.remove(); showSaved(label);
    }, function (err) {
      if (err && err.code === 'changed elsewhere') {                                // SAV-011
        toast('This note was changed elsewhere, so your answer wasn\'t saved. It has been reloaded; please answer again.');
        view.remove(); showSaved();
      } else out.textContent = 'Your answer couldn\'t be saved (' + (err && (err.code || err.message)) + '). Please try again.';
    });
  }
  function renderNote(view, n, out) {
    var full = el('div', { id: 'fk-note-view' });
    var back = function () { full.remove(); Array.prototype.forEach.call(view.children, function (c) { c.style.display = ''; }); view.appendChild(out); };
    Array.prototype.forEach.call(view.children, function (c) { c.style.display = 'none'; });
    full.appendChild(el('button', { onclick: back }, 'Back to the list'));
    full.appendChild(el('h3', null, (n.kind === 'idea' ? 'New idea' : 'Problem') + ' · ' + statusLabel(n)));
    var src = n.__queued ? (n.picture || '') : platform.store.pictureUrl(n);
    full.appendChild(src ? el('img', { src: src, alt: 'Picture saved with the note', style: 'width:100%;border-radius:6px' }) : el('div', { style: 'background:#ddd;padding:24px;text-align:center;border-radius:6px' }, 'No picture'));
    function line(label, value) { var d = el('div', { style: 'margin:6px 0' }); d.appendChild(el('strong', null, label + ': ')); d.appendChild(doc.createTextNode(value)); full.appendChild(d); }
    line('Note', n.note || '(no words)');
    if (n.expected) line('Expected', n.expected);
    if (n.severity) line('How bad', n.severity);
    line('Screen', n.waypoint.screen); line('Time', n.created.replace('T', ' '));
    line('Device', (n.waypoint.device || 'unavailable') + ' · ' + (n.waypoint.touch || '') + ' · ' + (n.waypoint.screenSize || ''));
    line('Versions', 'app ' + (n.appVersion || 'unavailable') + ' · kit ' + (n.kitVersion || 'unavailable'));
    line('Picture', n.pictureStatus || 'none');
    if (n.privacy) line('Privacy', n.privacy);                                     // PRV-032
    if (n.pictureFlagged) line('Picture flag', 'Picture doesn\'t match what I saw');
    if (n.game) {                                                                   // LOOP-023
      line('Game package', n.game.packageStatus || 'unavailable'); line('Pause', n.game.pauseStatus || 'unavailable');
      line('Replay level', n.replayLevel || n.game.replayLevel || 'Not replayed yet');
    }
    line('Reply', n.reply || 'No reply yet');
    if (n.fixedIn) line('Fixed in', n.fixedIn);
    if (n.chat && n.chat.length) {
      full.appendChild(el('strong', null, 'Conversation'));
      n.chat.forEach(function (m) { full.appendChild(el('div', { class: m.who === OWNER ? 'fk-me' : 'fk-ai' }, m.who + ' (' + (m.time || '').slice(11, 16) + '): ' + m.text)); });
    }
    full.appendChild(el('strong', null, 'History'));
    (n.history || []).forEach(function (h) {
      full.appendChild(el('div', { class: 'fk-small' }, (h.date || '').replace('T', ' ').slice(0, 16) + ' · ' + h.who + ' · ' + h.field + ' ' + h.action + ('new' in h ? ': ' + (h.previous || '(empty)') + ' → ' + h.new : '')));
    });
    var acts = el('div', { style: 'margin-top:10px' });
    if (n.__conflict) {                                                             // v1.1 section 1: the owner chooses, nothing is lost
      var cf = el('div', { class: 'fk-warn' }); cf.appendChild(el('strong', null, 'This note was changed in two places. Choose the version to keep; the other is kept in storage.'));
      n.__conflict.forEach(function (hd) {
        var s = hd.state || {};
        cf.appendChild(el('div', { class: 'fk-small' }, 'Version from ' + (hd.at || '').replace('T', ' ').slice(0, 16) + ': ' + statusLabel(s) + ' — ' + cut(s.note || '', 100) + (s.reply ? ' · Reply: ' + cut(s.reply, 60) : '')));
        cf.appendChild(el('button', { onclick: function () {
          platform.store.keepVersion(n, hd.id).then(function () { view.remove(); showSaved('Version kept. The other version is still stored.'); }, function (e) { out.textContent = 'That couldn\'t be saved (' + (e.message || e.code) + ').'; });
        } }, 'Keep this version'));
      });
      acts.appendChild(cf);
    }
    if (!n.__queued && !n.__conflict && n.status === 'fixed in development') {                      // LOOP-004, LOOP-011
      acts.appendChild(el('button', { class: 'fk-on', onclick: function () { act(n, { status: 'done', confirmed: 'yes, fixed' }, view, out); } }, 'Yes, fixed'));
      acts.appendChild(el('button', { onclick: function () { act(n, { status: 'waiting', confirmed: 'not fixed' }, view, out); } }, 'Not fixed'));
    }
    if (!n.__queued && !n.__conflict && n.status === 'needs your decision') {
      if (n.approval === true) {                                                    // LOOP-005
        acts.appendChild(el('button', { class: 'fk-on', onclick: function () { act(n, { status: 'in progress', decisionAnswer: 'go ahead' }, view, out); } }, 'Go ahead'));
        acts.appendChild(el('button', { onclick: function () { act(n, { status: 'won\'t do', decisionAnswer: 'don\'t do it' }, view, out); } }, 'Don\'t do it'));
      } else acts.appendChild(el('div', { class: 'fk-small' }, DEV_AI + ' needs your answer in your next chat.'));   // LOOP-014
    }
    acts.appendChild(el('button', { onclick: function () { exportOne(n, out); } }, 'Export this note'));   // HND-002
    acts.appendChild(el('button', { onclick: function () {
      ask(acts, 'Delete this note and its picture? This can\'t be undone.', 'Delete', 'Cancel').then(function (y) {   // SAV-007
        if (!y) return;
        platform.store.remove(n).then(function (res) { dropIfKept(n, res); updateBadge(); view.remove(); showSaved(n.__queued && !(res && res.kept === true) ? 'Deleted. A copy is kept on this device and listed for your review.' : 'Deleted.'); }, function (err) {   // SAV-013: the waiting copy goes only once another lasting copy exists
          if (err && err.code === 'partial') { updateBadge(); view.remove(); showSaved(err.message.charAt(0).toUpperCase() + err.message.slice(1) + '.'); return; }
          out.textContent = 'This note couldn\'t be deleted (' + (err && (err.code || err.message)) + '). Nothing was removed; please try again.';
        });
      });
    } }, 'Delete'));
    full.appendChild(acts); full.appendChild(out);
    view.appendChild(full); full.scrollIntoView();
  }

  function exportText() {                                                           // "Copy all notes": words and facts, pictures left out
    return platform.store.list().then(function (notes) {
      var slim = notes.map(function (n) { var c = JSON.parse(JSON.stringify(n)); if (c.picture) c.picture = '(picture left out: use Export to include it)'; return c; });
      return JSON.stringify({ exportedBy: 'Feedback Kit ' + KIT_VERSION, app: S.appName, exported: isoLocal(new Date()), notes: slim }, null, 1);
    });
  }
  function copyAll(out) {
    exportText().then(function (text) {
      var done = function () { out.textContent = 'All notes copied, without their pictures. Paste them into your next chat with the developer AI.'; };
      var fail = function (err) { out.textContent = 'Copying didn\'t work here (' + (err && err.message || 'blocked') + ').'; };
      try {
        if (global.navigator.clipboard && global.navigator.clipboard.writeText) global.navigator.clipboard.writeText(text).then(done, fail);
        else fail();
      } catch (err) { fail(err); }
    });
  }
  function checkRestore(u8) {                                                       // HND-007: check the whole file first
    var files = zipRead(u8);
    if (!files['notes.json']) throw new Error('it has no notes.json');
    var data;
    try { data = JSON.parse(new TextDecoder().decode(files['notes.json'])); } catch (e) { throw new Error('its notes.json is damaged'); }
    if (data.format !== '1') throw new Error('it is from an unsupported format version (' + data.format + ')');
    if (S.appId && data.appId && data.appId !== S.appId) throw new Error('it holds notes from another app (' + cut(data.app, 60) + ')');
    if (!Array.isArray(data.notes)) throw new Error('it holds no list of notes');
    data.notes.forEach(function (n, i) {
      if (!n || typeof n.id !== 'string' || !n.id || typeof n.created !== 'string' || typeof n.revision !== 'number') throw new Error('note ' + (i + 1) + ' is incomplete');
      if (n.pictureFile && !files[n.pictureFile]) throw new Error('the picture for note ' + (i + 1) + ' is missing');
    });
    return { notes: data.notes, files: files };
  }
  function restoreBytes(u8) {                                                       // HND-011, HND-012
    var pack;
    try { pack = checkRestore(u8); } catch (e) { return Promise.reject(new Error('This file can\'t be restored: ' + e.message + '. Nothing was changed.')); }
    return platform.store.list().then(function (have) {
      var ids = {}; have.forEach(function (n) { ids[n.id] = true; });
      var added = 0, kept = 0, gone = 0, versions = 0, chain = Promise.resolve();
      pack.notes.forEach(function (r) {
        chain = chain.then(function () {
          if (ids[r.id]) {                                                            // already here: only versions still missing are added (K05)
            kept++;
            if (!r.__conflict || !platform.store.saveMissingVersions) return;
            var rv = JSON.parse(JSON.stringify(r)); (rv.__conflict || []).forEach(function (c) { if (c.state) { delete c.state.pictureFile; } });
            return platform.store.saveMissingVersions(rv).then(function (k) { versions += k; });
          }
          return Promise.resolve(platform.store.isDeleted ? platform.store.isDeleted(r.id) : false).then(function (deleted) {
            if (deleted) { gone++; return; }
            var n = JSON.parse(JSON.stringify(r)), f = n.pictureFile; delete n.pictureFile; delete n.pictureId;
            n.picture = f ? 'data:image/jpeg;base64,' + u8ToB64(pack.files[f]) : '';
            if (SENS) recheck(n);                                                     // PRV-047, PRV-048, PRV-074
            n.history = (n.history || []).concat([{ date: isoLocal(new Date()), who: OWNER, field: 'note', action: 'restored from a file' }]);
            return platform.store.save(n).then(function () { added++; ids[r.id] = true; });
          });
        });
      });
      return chain.then(function () {                                               // HND-012
        return 'Restored ' + added + ' notes. ' + kept + ' were already here and were left as they are.' +
          (versions ? ' ' + versions + (versions === 1 ? ' missing version was' : ' missing versions were') + ' added to them.' : '') +
          (gone ? ' ' + gone + ' had been deleted, so weren\'t brought back.' : '');
      });
    });
  }
  function recheck(n) {                                                             // a note coming into a sensitive app
    var protectedNote = n.protection === 'sensitive app', w = n.waypoint || {};
    var surveyed = function (name) { return (PRIV.screens || []).indexOf(name) >= 0 ? name : '[hidden]'; };
    w.screen = surveyed(w.screen);
    w.heading = protectedNote ? surveyed(w.heading) : '[hidden]';                   // PRV-074
    w.device = safeText(w.device || '', 'the device description');
    w.taps = (w.taps || []).map(function (tp) { return { time: tp.time, screen: surveyed(tp.screen), control: protectedNote ? safeText(tp.control, 'a tap\'s control label') : '[hidden]' }; });
    w.errors = (w.errors || []).map(function (er) { return { time: er.time, message: (PRIV.safeErrors || []).indexOf(er.message) >= 0 || /^Error message withheld/.test(er.message) ? er.message : 'Error message withheld' }; });
    n.waypoint = w;
    if (n.state) n.state = safeState(n.state);
    if (n.game) n.game = { status: 'withheld' };                                      // PRV-067
    if (!protectedNote && !/^own screenshot/.test(n.pictureStatus || '') && n.picture) {  // PRV-048
      n.picture = ''; n.pictureStatus = 'withheld (restored from a copy without privacy protection)';
    }
    (n.chat || []).forEach(function (m) { if (m.who !== OWNER) m.text = PV.hide(m.text, S).text; });   // CHT-011
    n.protection = 'sensitive app';
    return n;
  }
  function pickRestoreFile(out, view) {                                             // HND-004
    var input = el('input', { type: 'file', accept: '.zip,application/zip', style: 'display:none' });
    input.addEventListener('change', function () {
      var file = input.files && input.files[0]; input.remove();
      if (!file) return;                                                            // cancelled: nothing changes
      out.textContent = 'Restoring…';
      file.arrayBuffer().then(function (buf) { return restoreBytes(new Uint8Array(buf)); }).then(function (msgText) {
        updateBadge(); view.remove(); showSaved(msgText);
      }, function (err) { out.textContent = err.message; });
    });
    doc.body.appendChild(input); input.click();
  }

  function closeKit() {
    global.removeEventListener('pointerup', penUp);
    if (panel) { panel.remove(); panel = null; }
    if (session && !session.wasPaused && host && host.resume) {
      try { host.resume(); }                                                          // CAP-023
      catch (e) { toast('The game couldn\'t carry on. Please reload it to continue.'); } // CAP-024
    }
    session = null;
    button.style.visibility = 'visible';
    updateBadge();
  }

  // ---------- start: pick the first platform that is available, then show the button ----------
  function placeButton() {
    var spot = host.buttonHost && doc.querySelector(host.buttonHost);              // OPN-011: in a game, on the play area itself
    if (spot) {
      if (global.getComputedStyle(spot).position === 'static') spot.style.position = 'relative';
      button.className = 'fk-in';
      spot.appendChild(button);
    } else doc.body.appendChild(button);
  }
  function tryPlatforms(i) {
    if (i >= platforms.length) { mode = 'hidden (no platform available)'; return Promise.resolve(); }
    return Promise.resolve(platforms[i].detect(S)).then(function (p) {
      if (!p) return tryPlatforms(i + 1);
      return p.isOwner().then(function (owner) {
        if (owner !== true) { mode = 'hidden (viewer is not the owner)'; return; }    // GEN-003
        platform = p; mode = p.name;
        placeButton(); updateBadge();
        try { if (global.localStorage.getItem(HIDE_KEY) === '1') setHidden(true); } catch (e) {}
        retryQueue(); setInterval(retryQueue, 30000);                                 // SAV-012
      });
    });
  }
  function start() {
    if (!host) { mode = 'hidden (no app connection)'; kitError('no app connection'); return; }
    if (SENS && (!PV || !(PRIV.screens || []).length || !(PRIV.safeAreas || []).length)) {         // PRV-004
      mode = 'hidden (privacy settings missing)'; kitError('', 'Privacy settings missing'); return;
    }
    if (SENS && !typesSafe()) { mode = 'hidden (privacy settings unsafe)'; kitError('', 'Privacy settings unsafe: a safe state name has no allowed type'); return; } // PRV-038
    try { if (host.attach) host.attach(); } catch (e) { kitError('attach: ' + e.message); }
    tryPlatforms(0).catch(function (err) { kitError('start: ' + (err && err.message)); mode = 'hidden (could not start)'; });
  }

  global.FeedbackKit = {
    version: KIT_VERSION,
    addPlatform: function (p) { platforms.push(p); platforms.sort(function (a, b) { return (b.priority || 0) - (a.priority || 0); }); },
    setHost: function (h) { host = h; },
    open: function () { openKit(); },
    mode: function () { return mode; },
    notes: function () { return platform ? platform.store.list() : Promise.resolve([]); },
    exportText: function () { return exportText(); },
    exportZip: function () { return platform.store.list().then(buildZip); },          // for tests and the pick-up chat
    restoreZip: function (u8) { return restoreBytes(u8); },
    checkChange: function (old, fields, who) { return checkChange(old, fields, who); },
    change: function (id, fields) {                                                   // for tests: an owner change through the store
      return platform.store.list().then(function (l) { var n = l.filter(function (x) { return x.id === id; })[0]; var bad = checkChange(n, fields, 'owner'); if (bad) throw bad;
        return platform.store.change(n, fields, function (fresh) { return checkChange(fresh, fields, 'owner'); }); });
    },
    retryNow: function () { return retryQueue(); },
    queued: function () { return queueAll().map(function (e) { return e.note.id; }); },
    errors: function () { return kitErrors.slice(); }
  };
  // Start after every connector script has loaded.
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', function () { setTimeout(start, 0); });
  else setTimeout(start, 0);
})(typeof window !== 'undefined' ? window : this);
