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
  var KIT_VERSION = '0.2';
  var OWNER = 'Owner';                                                            // no personal name anywhere in the kit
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
  function kitError(msg) { kitErrors.push({ time: isoLocal(new Date()), message: cut(msg, 200) }); if (kitErrors.length > 10) kitErrors.shift(); } // GEN-005, GEN-014

  // ---------- rolling context (CTX-003) ----------
  var taps = [], hostErrors = [];
  function screenName() { try { return cut(host.screenName() || 'unavailable', 80); } catch (e) { return 'unavailable'; } }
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

  // ---------- UI ----------
  var css = '#fk-btn{position:fixed;left:16px;bottom:96px;width:56px;height:56px;border-radius:50%;background:#e8508a;color:#fff;border:3px solid #fff;font:bold 24px sans-serif;z-index:99998;box-shadow:0 2px 8px rgba(0,0,0,.35);cursor:pointer}' +
    '#fk-btn.fk-in{position:absolute;left:auto;right:12px;top:12px;bottom:auto}' +
    '@media (min-width:700px){#fk-btn{width:64px;height:64px;font-size:28px}}' +
    '#fk-badge{position:absolute;top:-6px;right:-6px;min-width:20px;height:20px;border-radius:10px;background:#222;color:#fff;font:12px/20px sans-serif;padding:0 4px}' +
    '#fk-panel{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:99999;display:flex;align-items:flex-start;justify-content:center;overflow:auto;font:15px/1.4 -apple-system,Segoe UI,sans-serif;color:#222}' +
    '#fk-box{background:#fffdf8;margin:12px;padding:14px;border-radius:12px;max-width:720px;width:100%}' +
    '#fk-box button{min-height:44px;min-width:44px;margin:4px 4px 4px 0;padding:0 12px;font:15px sans-serif;border-radius:8px;border:1px solid #999;background:#fff;color:#222}' +
    '#fk-box button.fk-on{background:#e8508a;color:#fff;border-color:#e8508a}' +
    '#fk-box textarea{width:100%;box-sizing:border-box;min-height:90px;font:16px sans-serif;padding:8px}' +
    '#fk-pic{position:relative;width:100%;touch-action:none}#fk-pic canvas{width:100%;display:block;border-radius:6px}' +
    '.fk-msg{color:#a0003a;margin:6px 0}.fk-small{font-size:15px;color:#555}' +
    '#fk-log{margin:6px 0}.fk-me,.fk-ai{padding:8px 10px;border-radius:10px;margin:6px 0;white-space:pre-wrap}.fk-me{background:#fde3ee;margin-left:15%}.fk-ai{background:#eef3ea;margin-right:15%}' +
    '#fk-chat{border-top:1px solid #ddd;margin-top:10px;padding-top:8px}#fk-chat textarea{min-height:56px}' +
    '.fk-row{display:flex;gap:10px;align-items:center;border-top:1px solid #ddd;padding:8px 0}.fk-row img{width:64px;height:36px;object-fit:cover;border-radius:4px}';
  doc.head.appendChild(el('style', null, css));

  var button = el('button', { id: 'fk-btn', 'aria-label': 'Report something about this screen', onclick: openKit }, '✎'); // OPN-001, OPN-002
  var badge = el('span', { id: 'fk-badge' });
  button.appendChild(badge);
  var panel = null, session = null, opening = false;

  function updateBadge() {                                                          // OPN-003
    if (!platform) return;
    platform.store.list().then(function (list) {
      var n = list.filter(function (x) { return x.status === 'waiting'; }).length;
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
        screen: screenName(), heading: cut(doc.title, 80), scroll: Math.round(global.scrollY || 0),
        screenSize: global.innerWidth + ' by ' + global.innerHeight,
        device: cut(global.navigator.userAgent, 160),
        touch: ('ontouchstart' in global || (global.navigator.maxTouchPoints || 0) > 0) ? 'touch screen' : 'no touch screen', // CTX-011
        mode: global.matchMedia && global.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
        time: isoLocal(pressed), appVersion: S.appVersion || 'unavailable', kitVersion: KIT_VERSION,
        taps: taps.slice(), errors: hostErrors.slice()
      };
      try { session.evidence = host.evidence ? host.evidence() : null; } catch (e) { session.evidence = { status: 'unavailable (failed)' }; }
    } catch (err) { return failOpen(err); }
    Promise.resolve().then(function () { return host.capture(); }).then(function (c) {
      session.picture = c && c.picture || null;
      session.capture = c || { result: 'failed', reason: 'no picture' };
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

  var drawCanvas, strokes = [], current = null, kind = 'problem', noteBox, msg, saveBtnRef = null, saving = false;
  function buildPanel() {
    strokes = []; kind = 'problem'; drawCanvas = null;
    panel = el('div', { id: 'fk-panel', tabindex: '-1', role: 'dialog', 'aria-label': 'Feedback' });
    var box = el('div', { id: 'fk-box' });
    panel.appendChild(box);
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
      box.appendChild(picWrap);
      var tools = el('div', null);
      tools.appendChild(el('button', { class: 'fk-on' }, 'Pen'));
      tools.appendChild(el('button', { onclick: function () { strokes.pop(); redraw(); } }, 'Undo'));
      tools.appendChild(el('button', { onclick: function () { if (!strokes.length) return; ask(box, 'Remove all your drawing?', 'Remove', 'Keep').then(function (y) { if (y) { strokes = []; redraw(); } }); } }, 'Clear'));
      box.appendChild(tools);
      if (session.capture.result === 'known incomplete') box.appendChild(el('div', { class: 'fk-small' }, 'Some parts of the screen may be missing from this picture: ' + (session.capture.skipped || []).join(', ') + '.'));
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
    if (platform.ask) buildChat(box);
    msg = el('div', { class: 'fk-msg', role: 'status' });
    box.appendChild(msg);
    var saveBtn = el('button', { class: 'fk-on', onclick: saveNote }, 'Save note');
    saveBtnRef = saveBtn; saving = false;
    box.appendChild(saveBtn);
    box.appendChild(el('button', { onclick: showSaved }, 'Saved notes'));
    box.appendChild(el('button', { onclick: function () {
      var dirty = noteBox.value.trim() || strokes.length || session.chat.length;
      if (!dirty) { closeKit(); return; }
      ask(box, 'Discard this note?', 'Discard', 'Keep editing').then(function (y) { if (y) { clearDraft(); closeKit(); } });   // EXP-008
    } }, 'Close'));
    box.appendChild(el('div', { class: 'fk-small' }, (host.kind === 'game' ? 'Game ' + session.pauseStatus + '. ' : '') + 'Notes are kept in: ' + mode + '. Feedback Kit ' + KIT_VERSION + ' (test build).'));
    doc.body.appendChild(panel);
    panel.focus();
    if (noteBox.value) noteBox.dispatchEvent(new Event('input'));
  }

  function pt(e) {
    var r = drawCanvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };   // EXP-016
  }
  function penDown(e) { current = [pt(e)]; strokes.push(current); if (drawCanvas.setPointerCapture) drawCanvas.setPointerCapture(e.pointerId); }
  function penMove(e) { if (current) { current.push(pt(e)); redraw(); } }
  function penUp() { current = null; }
  function redraw() {
    var img = drawCanvas && drawCanvas._img; if (!img) return;
    var g = drawCanvas.getContext('2d'), W = drawCanvas.width, H = drawCanvas.height;
    g.drawImage(img, 0, 0);
    g.strokeStyle = '#e8508a'; g.lineCap = 'round'; g.lineJoin = 'round';
    g.lineWidth = Math.max(4, W / 160);                                               // EXP-007
    strokes.forEach(function (s) {
      g.beginPath(); s.forEach(function (p, i) { g[i ? 'lineTo' : 'moveTo'](p.x * W, p.y * H); }); g.stroke();
    });
  }
  function currentPicture() { return session.picture ? (strokes.length && drawCanvas && drawCanvas.width ? drawCanvas.toDataURL('image/jpeg', 0.85) : session.picture) : ''; }
  function clearDraft() { try { global.localStorage.removeItem(DRAFT_KEY); } catch (e) {} }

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
    var send = el('button', { class: 'fk-on', onclick: function () { var q = askBox.value.trim(); if (q) askAI(q, log, askBox, send); } }, 'Ask ' + platform.aiName);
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
      reply.textContent = text;
      session.chat.push({ who: platform.aiName, text: text, time: isoLocal(new Date()) });
    }, function (err) {
      reply.textContent = platform.aiName + ' couldn\'t answer just now (' + (err && (err.code || err.message) || 'error') + '). Your question is kept with the note.';
      reply.className = 'fk-msg';
    }).then(function () { sendBtn.disabled = false; reply.scrollIntoView({ block: 'nearest' }); });
  }

  // ---------- F6 save ----------
  function saveNote() {
    var words = noteBox.value;
    if (!words.trim() && !strokes.length && !session.chat.length) { msg.textContent = 'Add a few words or draw on the picture first.'; return; } // EXP-004
    if (saving) return;                                                             // SAV-002
    saving = true; saveBtnRef.disabled = true; saveBtnRef.textContent = 'Saving…';
    var c = session.capture;
    var note = {
      format: '1', id: session.id, revision: 1, app: S.appName, appVersion: S.appVersion, kitVersion: KIT_VERSION,
      kind: kind, note: words, created: isoLocal(new Date()),
      picture: currentPicture(),
      pictureStatus: c.result + (c.skipped && c.skipped.length ? ' (' + c.skipped.join(', ') + ')' : c.reason ? ' (' + c.reason + ')' : ''),
      pictureFlagged: false, drawn: strokes.length > 0,
      waypoint: session.waypoint, chat: session.chat, status: 'waiting', reply: '', fixedIn: '',
      history: [{ date: isoLocal(new Date()), who: OWNER, field: 'note', action: 'created' }]
    };
    note[host.evidenceField || 'state'] = session.evidence;
    platform.store.save(note).then(function () {
      clearDraft();
      msg.textContent = 'Saved';                                                      // SAV-005
      setTimeout(function () { closeKit(); }, 1000);
    }, function (err) {
      saving = false; saveBtnRef.disabled = false; saveBtnRef.textContent = 'Save note';
      msg.textContent = 'This note couldn\'t be saved (' + (err && (err.code || err.message) || 'error') + '). Your words are kept here; try again in a moment.'; // SAV-010
    });
  }

  // ---------- F7 / F8 saved notes, export, delete ----------
  function showSaved() {
    var box = panel.querySelector('#fk-box');
    platform.store.list().then(function (list) { renderSaved(box, list); }, function (err) {
      msg.textContent = 'Saved notes couldn\'t be read (' + (err && (err.code || err.message)) + ').';
    });
  }
  function renderSaved(box, list) {
    var view = el('div', { id: 'fk-saved' });
    view.appendChild(el('h3', null, 'Saved notes'));
    var use = el('div', { class: 'fk-small' }, ' '); view.appendChild(use);
    platform.store.usage().then(function (s) { use.textContent = s; });
    var out = el('div', { class: 'fk-msg', role: 'status' });
    if (!list.length) view.appendChild(el('p', null, 'No notes yet. Tap the pink button on any screen to report something about it.'));
    list.forEach(function (n) {
      var row = el('div', { class: 'fk-row' });
      var src = platform.store.pictureUrl(n);
      row.appendChild(src ? el('img', { src: src, alt: '' }) : el('div', { style: 'width:64px;height:36px;background:#ccc' }));
      row.appendChild(el('div', { style: 'flex:1' }, (n.kind === 'idea' ? 'New idea' : 'Problem') + ' · ' + ({ 'waiting': 'Waiting', 'in progress': 'Claude is working on it', 'needs your decision': 'Needs your decision', 'fixed in development': 'Fixed in the test version – please check', 'done': 'Done', 'won\'t do': 'Won\'t do' }[n.status] || n.status) + ' · ' + n.created.slice(0, 16).replace('T', ' ') + ' · ' + n.waypoint.screen + ' — ' + cut(n.note, 120) + (n.reply ? ' — Reply: ' + cut(n.reply, 160) : '')));
      if (n.status === 'fixed in development') {                                     // LOOP-004, LOOP-011
        var answer = function (yes) {
          var now = isoLocal(new Date()), status = yes ? 'done' : 'waiting', confirmed = yes ? 'yes, fixed' : 'not fixed';
          var fields = { status: status, confirmed: confirmed,
            history: (n.history || []).concat([                                         // LOOP-007, LOOP-024: add only, never rewrite
              { date: now, who: OWNER, field: 'confirmed', action: 'changed', previous: n.confirmed || '', new: confirmed },
              { date: now, who: OWNER, field: 'status', action: 'changed', previous: n.status, new: status }]) };
          platform.store.change(n, fields).then(function () { updateBadge(); view.remove(); showSaved(); }, function (err) {
            if (err && err.code === 'changed elsewhere') {                              // SAV-011
              toast('This note was changed elsewhere, so your answer wasn\'t saved. It has been reloaded; please answer again.');
              view.remove(); showSaved();
            } else out.textContent = 'Your answer couldn\'t be saved (' + (err && (err.code || err.message)) + '). Please try again.';
          });
        };
        row.appendChild(el('button', { class: 'fk-on', onclick: function () { answer(true); } }, 'Yes, fixed'));
        row.appendChild(el('button', { onclick: function () { answer(false); } }, 'Not fixed'));
      }
      row.appendChild(el('button', { onclick: function () {
        ask(row.parentNode, 'Delete this note and its picture? This can\'t be undone.', 'Delete', 'Cancel').then(function (y) {   // SAV-007
          if (!y) return;
          platform.store.remove(n).then(function () { updateBadge(); view.remove(); showSaved(); });
        });
      } }, 'Delete'));
      view.appendChild(row);
    });
    view.appendChild(el('button', { onclick: function () { exportAll(out); } }, 'Export all notes'));
    view.appendChild(el('button', { onclick: function () { copyAll(out); } }, 'Copy all notes'));
    view.appendChild(el('button', { onclick: function () { view.remove(); } }, 'Back'));
    view.appendChild(out);
    var old = box.querySelector('#fk-saved'); if (old) old.remove();
    box.appendChild(view);
    view.scrollIntoView();
  }
  function exportText() {
    return platform.store.list().then(function (notes) {
      return Promise.all(notes.map(function (n) { return platform.store.withPicture ? platform.store.withPicture(n) : n; })) // HND-003
        .then(function (full) {
          return JSON.stringify({ exportedBy: 'Feedback Kit ' + KIT_VERSION, app: S.appName, exported: isoLocal(new Date()), notes: full }, null, 1);
        });
    });
  }
  function exportAll(out) {                                                         // HND-002 (one JSON file in this test build, not ZIP)
    var name = S.appName + ' notes ' + isoLocal(new Date()).slice(0, 10) + '.json';
    exportText().then(function (text) { return platform.saveFile(name, text); }).then(function (m) {
      out.textContent = m || ('Exported "' + name + '".');
    }).catch(function (err) { out.textContent = 'The export couldn\'t be saved here (' + (err && (err.code || err.message)) + ').'; }); // HND-005, HND-015
  }
  function copyAll(out) {
    exportText().then(function (text) {
      var done = function () { out.textContent = 'All notes copied. Paste them into your next chat with the developer AI.'; };
      var fail = function (err) { out.textContent = 'Copying didn\'t work here (' + (err && err.message || 'blocked') + ').'; };
      try {
        if (global.navigator.clipboard && global.navigator.clipboard.writeText) global.navigator.clipboard.writeText(text).then(done, fail);
        else fail();
      } catch (err) { fail(err); }
    });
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
      });
    });
  }
  function start() {
    if (!host) { mode = 'hidden (no app connection)'; kitError('no app connection'); return; }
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
    errors: function () { return kitErrors.slice(); }
  };
  // Start after every connector script has loaded.
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', function () { setTimeout(start, 0); });
  else setTimeout(start, 0);
})(typeof window !== 'undefined' ? window : this);
