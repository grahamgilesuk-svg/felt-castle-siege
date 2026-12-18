/* Feedback Kit - test probe 0.1 (development builds only).
   Built from the Feedback Kit specification draft (working file S-14) as a capability probe
   for Felt Castle Siege. Never include this file in index.html or felt_castle_siege.html. */
(function (global) {
  'use strict';
  var S = global.FeedbackKitSettings || {};
  if (S.developmentFlag !== true) return;                      // GEN-001
  var KIT_VERSION = '0.1-probe';
  var NOTE_LIMIT = 2000;
  var KEY = 'feedbackkit-notes-' + (S.appId || 'app');
  var DRAFT_KEY = 'feedbackkit-draft-' + (S.appId || 'app');
  var doc = global.document;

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
  function cut(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
  function isoLocal(d) {
    var off = -d.getTimezoneOffset(), sign = off >= 0 ? '+' : '-', a = Math.abs(off);
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' +
      p(d.getMinutes()) + ':' + p(d.getSeconds()) + sign + p(Math.floor(a / 60)) + ':' + p(a % 60);
  }
  function newId() { return 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function readNotes() {
    try { var v = global.localStorage.getItem(KEY); return v ? JSON.parse(v) : []; } catch (e) { return null; }
  }
  function writeNotes(list) {
    try { global.localStorage.setItem(KEY, JSON.stringify(list)); return true; } catch (e) { return false; }
  }
  function storageBytes() {
    try { var v = global.localStorage.getItem(KEY); return v ? v.length * 2 : 0; } catch (e) { return 0; }
  }
  var kitErrors = [];
  function kitError(msg) { kitErrors.push({ time: isoLocal(new Date()), message: cut(msg, 200) }); if (kitErrors.length > 10) kitErrors.shift(); } // GEN-005, GEN-014

  // ---------- rolling context (CTX-003) ----------
  var taps = [], hostErrors = [];
  doc.addEventListener('pointerdown', function (e) {
    if (panel && panel.contains(e.target)) return;
    if (button && button.contains(e.target)) return;
    var t = e.target, label = t.getAttribute && (t.getAttribute('aria-label') || t.id || t.textContent) || t.tagName;
    taps.push({ time: isoLocal(new Date()), screen: screenName(), control: cut(String(label).trim(), 50) });
    if (taps.length > 15) taps.shift();
  }, true);
  global.addEventListener('error', function (e) {
    hostErrors.push({ time: isoLocal(new Date()), message: cut(e.message, 200) });
    if (hostErrors.length > 10) hostErrors.shift();
  });

  // ---------- game interface (GAM) : record every launch with its calculation step ----------
  var rec = { level: null, launches: [] };
  function hookWorld() {
    var G = global.FeltSiege, w = G && G.getWorld && G.getWorld();
    if (!w) return false;
    if (w.__kitHooked) return true;
    var origLaunch = w.launch, origReset = w.reset;
    w.launch = function (pull) {
      var step = w.clock.stepsRun, ok = origLaunch.apply(w, arguments);
      if (ok) rec.launches.push({ step: step, pull: { x: pull.x, y: pull.y } });   // GAM-012
      return ok;
    };
    w.reset = function (level) {
      var r = origReset.apply(w, arguments);
      rec = { level: w.level, launches: [] };                                       // checkpoint at round start
      return r;
    };
    rec = { level: w.level, launches: [] };
    w.__kitHooked = true;
    return true;
  }
  function screenName() {
    var G = global.FeltSiege, w = G && G.getWorld && G.getWorld();
    if (!w) return 'unavailable';
    var lv = G.getWorld().level, L = global.FeltSiegeCore && global.FeltSiegeCore.Levels;
    return 'Level ' + (lv + 1) + (L && L[lv] ? ': ' + L[lv].name : '');
  }

  // ---------- UI ----------
  var css = '#fk-btn{position:fixed;left:16px;bottom:96px;width:46px;height:46px;border-radius:50%;background:#e8508a;color:#fff;border:2px solid #fff;font:bold 20px sans-serif;z-index:99998;box-shadow:0 2px 8px rgba(0,0,0,.35);cursor:pointer}' +
    '#fk-badge{position:absolute;top:-6px;right:-6px;min-width:20px;height:20px;border-radius:10px;background:#222;color:#fff;font:12px/20px sans-serif;padding:0 4px}' +
    '#fk-panel{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:99999;display:flex;align-items:flex-start;justify-content:center;overflow:auto;font:15px/1.4 -apple-system,Segoe UI,sans-serif;color:#222}' +
    '#fk-box{background:#fffdf8;margin:12px;padding:14px;border-radius:12px;max-width:720px;width:100%}' +
    '#fk-box button{min-height:44px;min-width:44px;margin:4px 4px 4px 0;padding:0 12px;font:15px sans-serif;border-radius:8px;border:1px solid #999;background:#fff}' +
    '#fk-box button.fk-on{background:#e8508a;color:#fff;border-color:#e8508a}' +
    '#fk-box textarea{width:100%;box-sizing:border-box;min-height:90px;font:16px sans-serif;padding:8px}' +
    '#fk-pic{position:relative;width:100%;touch-action:none}#fk-pic canvas{width:100%;display:block;border-radius:6px}' +
    '.fk-msg{color:#a0003a;margin:6px 0}.fk-small{font-size:15px;color:#555}' +
    '.fk-row{display:flex;gap:10px;align-items:center;border-top:1px solid #ddd;padding:8px 0}.fk-row img{width:64px;height:36px;object-fit:cover;border-radius:4px}';
  doc.head.appendChild(el('style', null, css));

  var button = el('button', { id: 'fk-btn', 'aria-label': 'Tell Claude about this screen', onclick: openKit }, '✎'); // OPN-001, OPN-002
  var badge = el('span', { id: 'fk-badge' });
  button.appendChild(badge);
  var panel = null, session = null;

  function updateBadge() {                                                          // OPN-003
    var list = readNotes() || [], n = list.filter(function (x) { return x.status === 'waiting'; }).length;
    badge.textContent = n > 99 ? '99+' : String(n);
    badge.style.display = n ? 'block' : 'none';
  }
  global.addEventListener('keydown', function (e) {                                 // OPN-007
    if (e.key === 'F1' || (e.metaKey && e.shiftKey && (e.key === 'f' || e.key === 'F'))) {
      e.preventDefault();
      if (panel) { panel.focus(); return; }
      openKit();
    }
  });

  // ---------- F1 open + F2 capture + F3 context (+ game pause) ----------
  function openKit() {
    if (panel) { panel.focus(); return; }                                          // OPN-009
    try {
      hookWorld();
      var G = global.FeltSiege, w = G.getWorld();
      var pressed = new Date();
      var wasPaused = !!G.snapshot().paused;
      button.style.visibility = 'hidden';                                            // CAP-001
      if (!wasPaused) G.setPaused(true);                                             // CAP-019
      var frozenStep = w.clock.stepsRun;
      var pauseStatus = G.snapshot().paused ? 'paused at step ' + frozenStep : 'not paused';  // CAP-021
      var pic = null, capture;
      try {
        var c = doc.getElementById('game-canvas');
        pic = c.toDataURL('image/jpeg', 0.85);                                       // CAP-020, CAP-008
        capture = { result: 'known incomplete', skipped: ['score panel, buttons and sliders (drawn outside the game picture)'] };
      } catch (err) { capture = { result: 'failed', reason: String(err && err.message || err) }; }
      var frozenSnapshot = w.snapshot();
      session = {
        id: newId(), wasPaused: wasPaused, picture: pic, capture: capture,
        waypoint: {
          screen: screenName(), heading: cut(doc.title, 80), scroll: Math.round(global.scrollY || 0),
          screenSize: global.innerWidth + ' by ' + global.innerHeight,
          device: cut(global.navigator.userAgent, 160),
          mode: global.matchMedia && global.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
          time: isoLocal(pressed), appVersion: S.appVersion || 'unavailable', kitVersion: KIT_VERSION,
          taps: taps.slice(), errors: hostErrors.slice(), stateReport: 'not supplied'
        },
        game: {
          pauseStatus: pauseStatus, frozenStep: frozenStep, fixedStepSeconds: w.clock.dt,
          checkpoint: { kind: 'round start', level: rec.level, step: 0 },
          launches: rec.launches.slice(), frozenSnapshot: frozenSnapshot,
          randomNumberState: 'none (the game rules use no randomness)',
          packageStatus: 'complete', replayLevel: 'Not replayed yet'
        }
      };
      buildPanel();
    } catch (err) {
      kitError(err && err.message);
      closeKit(true);
      alert('The feedback panel couldn\'t open. Please try again.');              // OPN-010
    }
  }

  var drawCanvas, strokes = [], current = null, kind = 'problem', noteBox, msg;
  function buildPanel() {
    strokes = []; kind = 'problem';
    panel = el('div', { id: 'fk-panel', tabindex: '-1', role: 'dialog', 'aria-label': 'Feedback' });
    var box = el('div', { id: 'fk-box' });
    panel.appendChild(box);
    var picWrap = el('div', { id: 'fk-pic' });
    if (session.picture) {
      drawCanvas = el('canvas');
      var img = new Image();
      img.onload = function () { drawCanvas.width = img.width; drawCanvas.height = img.height; redraw(img); drawCanvas._img = img; };
      img.src = session.picture;
      picWrap.appendChild(drawCanvas);
      drawCanvas.addEventListener('pointerdown', penDown);
      drawCanvas.addEventListener('pointermove', penMove);
      global.addEventListener('pointerup', penUp);
      box.appendChild(picWrap);
      box.appendChild(el('div', null));
      box.lastChild.appendChild(el('button', { class: 'fk-on' }, 'Pen'));
      box.lastChild.appendChild(el('button', { onclick: function () { strokes.pop(); redraw(); } }, 'Undo'));
      box.lastChild.appendChild(el('button', { onclick: function () { if (strokes.length && confirm('Remove all your drawing?')) { strokes = []; redraw(); } } }, 'Clear'));
      box.appendChild(el('div', { class: 'fk-small' }, 'Some parts of the screen may be missing from this picture: ' + session.capture.skipped.join(', ') + '.'));
    } else {
      box.appendChild(el('div', { class: 'fk-msg' }, 'The screen couldn\'t be captured this time. Your note and where you were will still be saved.'));
    }
    var kinds = el('div', null);
    var bP = el('button', { class: 'fk-on', onclick: function () { kind = 'problem'; bP.className = 'fk-on'; bI.className = ''; } }, 'Problem');
    var bI = el('button', { onclick: function () { kind = 'idea'; bI.className = 'fk-on'; bP.className = ''; } }, 'New idea');
    kinds.appendChild(bP); kinds.appendChild(bI); box.appendChild(kinds);
    box.appendChild(el('label', { for: 'fk-note' }, 'What\'s wrong, or what would you like?'));
    noteBox = el('textarea', { id: 'fk-note' });
    try { noteBox.value = global.localStorage.getItem(DRAFT_KEY) || ''; } catch (e) {}  // EXP-005
    var counter = el('div', { class: 'fk-small' });
    noteBox.addEventListener('input', function () {
      try { global.localStorage.setItem(DRAFT_KEY, noteBox.value); } catch (e) {}
      var left = NOTE_LIMIT - noteBox.value.length;
      counter.textContent = left < 0 ? 'Your note is ' + (-left) + ' characters over the limit. Shorten it to save.' : (left <= 200 ? left + ' characters left' : '');
      saveBtn.disabled = left < 0;
    });
    box.appendChild(noteBox); box.appendChild(counter);
    msg = el('div', { class: 'fk-msg', role: 'status' });
    box.appendChild(msg);
    var saveBtn = el('button', { class: 'fk-on', onclick: saveNote }, 'Save note');
    box.appendChild(saveBtn);
    box.appendChild(el('button', { onclick: showSaved }, 'Saved notes'));
    box.appendChild(el('button', { onclick: function () {
      var dirty = noteBox.value.trim() || strokes.length;
      if (!dirty || confirm('Discard this note?')) { clearDraft(); closeKit(); }   // EXP-008
    } }, 'Close'));
    box.appendChild(el('div', { class: 'fk-small' }, 'Game ' + session.game.pauseStatus + '. Feedback Kit ' + KIT_VERSION + ' (test build).'));
    doc.body.appendChild(panel);
    panel.focus();
    if (noteBox.value) noteBox.dispatchEvent(new Event('input'));
  }

  function pt(e) {
    var r = drawCanvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };   // EXP-016
  }
  function penDown(e) { current = [pt(e)]; strokes.push(current); drawCanvas.setPointerCapture && drawCanvas.setPointerCapture(e.pointerId); }
  function penMove(e) { if (current) { current.push(pt(e)); redraw(); } }
  function penUp() { current = null; }
  function redraw(img) {
    img = img || drawCanvas._img; if (!img) return;
    var g = drawCanvas.getContext('2d'), W = drawCanvas.width, H = drawCanvas.height;
    g.drawImage(img, 0, 0);
    g.strokeStyle = '#e8508a'; g.lineCap = 'round'; g.lineJoin = 'round';
    g.lineWidth = Math.max(4, W / 160);                                               // EXP-007
    strokes.forEach(function (s) {
      g.beginPath(); s.forEach(function (p, i) { g[i ? 'lineTo' : 'moveTo'](p.x * W, p.y * H); }); g.stroke();
    });
  }
  function clearDraft() { try { global.localStorage.removeItem(DRAFT_KEY); } catch (e) {} }

  // ---------- F6 save ----------
  function saveNote() {
    var words = noteBox.value;
    if (!words.trim() && !strokes.length) { msg.textContent = 'Add a few words or draw on the picture first.'; return; } // EXP-004
    var list = readNotes();
    if (list === null) { msg.textContent = 'This note can\'t be kept on this device yet. Keep this panel open until it saves.'; return; }
    var note = {
      format: '1', id: session.id, revision: 1, app: S.appName, appVersion: S.appVersion, kitVersion: KIT_VERSION,
      kind: kind, note: words, created: isoLocal(new Date()),
      picture: session.picture ? (strokes.length ? drawCanvas.toDataURL('image/jpeg', 0.85) : session.picture) : '',
      pictureStatus: session.capture.result + (session.capture.skipped ? ' (' + session.capture.skipped.join(', ') + ')' : session.capture.reason ? ' (' + session.capture.reason + ')' : ''),
      pictureFlagged: false, drawn: strokes.length > 0,
      waypoint: session.waypoint, game: session.game, status: 'waiting', reply: '', fixedIn: '',
      history: [{ date: isoLocal(new Date()), who: 'Graham', field: 'note', action: 'created' }]
    };
    var existing = list.filter(function (n) { return n.id === note.id; }).length;    // SAV-002: same ID, no duplicate
    if (!existing) list.unshift(note);
    if (!writeNotes(list)) { msg.textContent = 'Storage is full. To make room, delete old notes. You can export them first to keep a copy.'; return; }
    var check = (readNotes() || []).filter(function (n) { return n.id === note.id; }).length;
    if (!check) { msg.textContent = 'This note couldn\'t be saved (not found after saving). Your words are kept here; try again in a moment.'; return; }
    clearDraft();
    msg.textContent = 'Saved';                                                        // SAV-005
    setTimeout(function () { closeKit(); }, 1000);
  }

  // ---------- F7 / F8 saved notes, export, delete ----------
  function showSaved() {
    var list = readNotes() || [];
    var box = panel.querySelector('#fk-box');
    var view = el('div', { id: 'fk-saved' });
    view.appendChild(el('h3', null, 'Saved notes'));
    view.appendChild(el('div', { class: 'fk-small' }, 'Using ' + (storageBytes() / 1048576).toFixed(2) + ' MB (storage limit not available)'));
    if (!list.length) view.appendChild(el('p', null, 'No notes yet. Tap the pink button on any screen to tell Claude about it.'));
    list.forEach(function (n) {
      var row = el('div', { class: 'fk-row' });
      row.appendChild(n.picture ? el('img', { src: n.picture, alt: '' }) : el('div', { style: 'width:64px;height:36px;background:#ccc' }));
      row.appendChild(el('div', { style: 'flex:1' }, (n.kind === 'idea' ? 'New idea' : 'Problem') + ' · ' + (n.status === 'waiting' ? 'Waiting' : n.status) + ' · ' + n.created.slice(0, 16).replace('T', ' ') + ' · ' + n.waypoint.screen + ' — ' + cut(n.note, 120)));
      row.appendChild(el('button', { onclick: function () {
        if (!confirm('Delete this note and its picture? This can\'t be undone.')) return;   // SAV-007
        writeNotes((readNotes() || []).filter(function (x) { return x.id !== n.id; })); updateBadge(); view.remove(); showSaved();
      } }, 'Delete'));
      view.appendChild(row);
    });
    var out = el('div', { class: 'fk-msg', role: 'status' });
    view.appendChild(el('button', { onclick: function () { exportAll(out); } }, 'Export all notes'));
    view.appendChild(el('button', { onclick: function () { copyAll(out); } }, 'Copy all notes'));
    view.appendChild(el('button', { onclick: function () { view.remove(); } }, 'Back'));
    view.appendChild(out);
    var old = box.querySelector('#fk-saved'); if (old) old.remove();
    box.appendChild(view);
    view.scrollIntoView();
  }
  function exportText() {
    return JSON.stringify({ exportedBy: 'Feedback Kit ' + KIT_VERSION, app: S.appName, exported: isoLocal(new Date()), notes: readNotes() || [] }, null, 1);
  }
  function exportAll(out) {                                                           // HND-002 (JSON file in this probe, not ZIP)
    try {
      var d = new Date(), name = S.appName + ' notes ' + isoLocal(d).slice(0, 10) + '.json';
      var blob = new Blob([exportText()], { type: 'application/json' });
      var a = el('a', { href: URL.createObjectURL(blob), download: name });
      doc.body.appendChild(a); a.click(); a.remove();
      out.textContent = 'Export started: "' + name + '". If no file appears, use "Copy all notes" instead.';
    } catch (err) { out.textContent = 'The export couldn\'t be saved here (' + (err && err.message) + ').'; }
  }
  function copyAll(out) {
    var text = exportText();
    var done = function () { out.textContent = 'All notes copied. Paste them into a new Claude chat.'; };
    var fail = function (err) { out.textContent = 'Copying didn\'t work here (' + (err && err.message || 'blocked') + ').'; };
    try {
      if (global.navigator.clipboard && global.navigator.clipboard.writeText) global.navigator.clipboard.writeText(text).then(done, fail);
      else fail();
    } catch (err) { fail(err); }
  }

  function closeKit(failed) {
    global.removeEventListener('pointerup', penUp);
    if (panel) { panel.remove(); panel = null; }
    if (session && !session.wasPaused && global.FeltSiege) {
      try { global.FeltSiege.setPaused(false); }                                      // CAP-023
      catch (e) { alert('The game couldn\'t carry on. Please reload it to continue.'); } // CAP-024
    }
    session = null;
    button.style.visibility = 'visible';
    updateBadge();
  }

  function start() {
    doc.body.appendChild(button);
    hookWorld();
    updateBadge();
    global.FeedbackKit = { version: KIT_VERSION, open: openKit, notes: readNotes, exportText: exportText, errors: function () { return kitErrors.slice(); } };
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', start); else setTimeout(start, 0);
})(typeof window !== 'undefined' ? window : this);
