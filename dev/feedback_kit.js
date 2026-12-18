/* Feedback Kit - test probe 0.1 (development builds only).
   Built from the Feedback Kit specification draft (working file S-14) as a capability probe
   for Felt Castle Siege. Never include this file in index.html or felt_castle_siege.html. */
(function (global) {
  'use strict';
  var S = global.FeedbackKitSettings || {};
  if (S.developmentFlag !== true) return;                      // GEN-001
  var KIT_VERSION = '0.1-probe';
  var OWNER = 'Owner';                                                           // no personal name anywhere in the kit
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
  function ask(container, text, yes, no) {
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
  // ---------- working storage adapter (ARC-004) ----------
  // Claude page: notes in the page's private store (owner-only rules), pictures as assets.
  // Plain file (local testing): notes in this browser only.
  var store = null, mode = 'starting';
  function localList() { try { var v = global.localStorage.getItem(KEY); return v ? JSON.parse(v) : []; } catch (e) { return null; } }
  function localWrite(list) { try { global.localStorage.setItem(KEY, JSON.stringify(list)); return true; } catch (e) { return false; } }
  var LocalStore = {
    list: function () { var l = localList(); return l === null ? Promise.reject(new Error('no device storage')) : Promise.resolve(l); },
    save: function (note) {
      var l = localList(); if (l === null) return Promise.reject(new Error('no device storage'));
      l = l.filter(function (n) { return n.id !== note.id; }); l.unshift(note);
      return localWrite(l) ? Promise.resolve(note) : Promise.reject(new Error('storage full'));
    },
    remove: function (note) { var l = localList() || []; localWrite(l.filter(function (n) { return n.id !== note.id; })); return Promise.resolve(); },
    pictureUrl: function (note) { return note.picture || ''; },
    usage: function () { var v = null; try { v = global.localStorage.getItem(KEY); } catch (e) {} return Promise.resolve('Using ' + ((v ? v.length * 2 : 0) / 1048576).toFixed(2) + ' MB (storage limit not available)'); }
  };
  function dataUrlToBlob(u) {
    var parts = u.split(','), bin = atob(parts[1]), arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: 'image/jpeg' });
  }
  function makeClaudeStore(db, assets) {
    var col = 'devnotes';
    return {
      list: function () {
        return db.collection(col).get().then(function (snap) {
          var out = snap.docs.map(function (d) { return d.data(); });
          out.sort(function (x, y) { return x.created < y.created ? 1 : -1; });
          return out;
        });
      },
      save: function (note) {                                                       // SAV-001: note first, then picture
        var pic = note.picture, rec = JSON.parse(JSON.stringify(note));
        delete rec.picture;
        rec.pictureId = rec.pictureId || '';
        if (pic && !rec.pictureId) rec.pictureStatusUnderlying = rec.pictureStatus, rec.pictureStatus = 'pending';
        return db.doc(col + '/' + note.id).set(rec).then(function () {
          if (!pic || rec.pictureId || !assets) return rec;
          return assets.upload(dataUrlToBlob(pic), { type: 'image/jpeg' }).then(function (r) {
            rec.pictureId = r.id; rec.pictureStatus = rec.pictureStatusUnderlying; delete rec.pictureStatusUnderlying; // SAV-017
            rec.revision += 1;
            return db.doc(col + '/' + note.id).set(rec).then(function () { return rec; });
          }, function (err) {
            rec.pictureStatus = 'failed: upload (' + (err && err.code || 'error') + ')';   // SAV-022
            return db.doc(col + '/' + note.id).set(rec).then(function () { return rec; });
          });
        });
      },
      remove: function (note) {                                                     // SAV-013
        return db.doc(col + '/' + note.id).delete().then(function () {
          if (note.pictureId && assets) return assets.delete(note.pictureId).catch(function () {});
        });
      },
      pictureUrl: function (note) { return note.pictureId ? '/_blob/' + note.pictureId : ''; },
      usage: function () {
        if (!assets) return Promise.resolve('Pictures can\'t be stored here.');
        return assets.list().then(function (r) {
          var u = r.usage; return 'Using ' + (u.bytes / 1048576).toFixed(2) + ' MB of ' + (u.maxBytes / 1048576).toFixed(0) + ' MB';
        }, function () { return 'Using an unknown amount (storage limit not available)'; });
      }
    };
  }
  var downloads = null, sample = null;

  // ---------- Talk to Claude about the frozen moment ----------
  // Claude in the chat box sees the frozen picture, the game's numbers and the shots fired,
  // and can run the game's own rules forward from this moment. It cannot change the code:
  // the fix happens later in a Claude chat that reads the conversation saved with the note.
  function gameFacts() {
    var G = global.FeltSiege, C = global.FeltSiegeCore, ui = G.snapshot(), g = session.game;
    var s = ui.camScale || 1;
    return {
      game: 'Felt Castle Siege (development copy)', screen: session.waypoint.screen,
      world: { width: C.World.width, height: C.World.height, groundY: C.World.groundY, fixedStepSeconds: g.fixedStepSeconds },
      frozenAtStep: g.frozenStep, shotsFired: g.launches,
      camera: { x: ui.camX, y: ui.camY, scale: s, visibleArea: { left: ui.camX, top: ui.camY, right: ui.camX + C.World.width / s, bottom: ui.camY + C.World.height / s } },
      state: g.frozenSnapshot, device: session.waypoint.device, screenSize: session.waypoint.screenSize
    };
  }
  function simulateAhead(steps) {                                                 // replays from round start through the frozen moment, then on
    var C = global.FeltSiegeCore, g = session.game, w = new C.SiegeWorld(), out = [], ev = [];
    steps = Math.max(1, Math.min(2400, Math.floor(Number(steps) || 240)));
    w.reset(g.checkpoint.level);
    for (var s = 0; s < g.frozenStep + steps; s++) {
      for (var i = 0; i < g.launches.length; i++) if (g.launches[i].step === s) w.launch(g.launches[i].pull);
      w.step(C.Defaults.fixedDt);
      w.drain().forEach(function (e) { if (s >= g.frozenStep) ev.push({ step: s, type: e.type, id: e.id }); });
      if (s >= g.frozenStep && (s - g.frozenStep) % 30 === 0) {
        var p = w.projectile; out.push({ step: s, boulder: { x: Math.round(p.x), y: Math.round(p.y), vx: Math.round(p.vx), vy: Math.round(p.vy), alive: p.alive }, state: w.state });
      }
    }
    return { fromStep: g.frozenStep, steps: steps, boulderEvery30Steps: out, events: ev.slice(0, 40), finalState: w.state, score: w.score };
  }
  var CHAT_RULES = 'You are helping the owner of this app, who may not be a programmer, while they use a development copy of it. ' +
    'The game is frozen at the moment they pressed the feedback button. You are shown the frozen picture and the game\'s numbers (JSON). ' +
    'The picture shows the game area only, not the score panel and buttons below it. ' +
    'Answer in plain British English, briefly, with no jargon, in connected sentences. Say what you think is happening and why, using the numbers. ' +
    'You can run the game\'s own rules forward from this moment with the simulate_ahead tool, which is exact. ' +
    'You cannot change the game\'s code: when something needs fixing, say plainly what the fix would be, and that it will be made in their next Claude chat, which reads this conversation. ' +
    'Never claim you have fixed anything.';
  function askClaude(question, log, input, sendBtn) {
    session.chat = session.chat || [];
    session.chat.push({ who: OWNER, text: question, time: isoLocal(new Date()) });
    var mine = el('div', { class: 'fk-me' }, question); log.appendChild(mine);
    var reply = el('div', { class: 'fk-claude' }, 'Thinking…'); log.appendChild(reply);
    reply.scrollIntoView({ block: 'nearest' });
    input.value = ''; sendBtn.disabled = true;
    var msgs = [{ role: 'user', content: CHAT_RULES + '\n\nGame facts at the frozen moment:\n' + JSON.stringify(gameFacts()) +
      (noteBox && noteBox.value.trim() ? '\n\nThe owner\'s note so far: ' + noteBox.value : '') }];
    msgs.push({ role: 'assistant', content: 'Understood. I have the picture and the numbers. What would you like to know?' });
    session.chat.slice(0, -1).forEach(function (m) { msgs.push({ role: m.who === OWNER ? 'user' : 'assistant', content: m.text }); });
    msgs.push({ role: 'user', content: question });
    var opts = { cache: false, onText: function (u) { reply.textContent = u.text; },
      tools: [{ name: 'simulate_ahead', description: 'Run the game\'s own rules forward from the frozen moment and report the boulder\'s position every 30 steps (120 steps = 1 second) and the events that happen.',
        inputSchema: { type: 'object', properties: { steps: { type: 'number', description: 'How many steps to run, 1 to 2400' } } },
        execute: function (inp) { return simulateAhead(inp && inp.steps); } }] };
    var go = function (imgs) {
      if (imgs) opts.images = imgs;
      return sample(msgs, opts);
    };
    var picP = (session.picture && sample.limits) ? sample.limits().then(function (l) {
      return l && l.images ? [dataUrlToBlob(drawCanvas && drawCanvas.width ? drawCanvas.toDataURL('image/jpeg', 0.85) : session.picture)] : null;
    }).catch(function () { return null; }) : Promise.resolve(null);
    picP.then(go).then(function (r) {
      reply.textContent = r.text;
      session.chat.push({ who: 'Claude', text: r.text, time: isoLocal(new Date()) });
    }, function (err) {
      reply.textContent = 'Claude couldn\'t answer just now (' + (err && (err.code || err.message) || 'error') + '). Your question is kept with the note.';
      reply.className = 'fk-msg';
    }).then(function () { sendBtn.disabled = false; reply.scrollIntoView({ block: 'nearest' }); });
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
  var css = '#fk-btn{position:fixed;left:16px;bottom:96px;width:56px;height:56px;border-radius:50%;background:#e8508a;color:#fff;border:3px solid #fff;font:bold 24px sans-serif;z-index:99998;box-shadow:0 2px 8px rgba(0,0,0,.35);cursor:pointer}' +
    '#fk-btn.fk-in{position:absolute;left:auto;right:12px;top:12px;bottom:auto}' +
    '@media (min-width:700px){#fk-btn{width:64px;height:64px;font-size:28px}}' +
    '#fk-badge{position:absolute;top:-6px;right:-6px;min-width:20px;height:20px;border-radius:10px;background:#222;color:#fff;font:12px/20px sans-serif;padding:0 4px}' +
    '#fk-panel{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:99999;display:flex;align-items:flex-start;justify-content:center;overflow:auto;font:15px/1.4 -apple-system,Segoe UI,sans-serif;color:#222}' +
    '#fk-box{background:#fffdf8;margin:12px;padding:14px;border-radius:12px;max-width:720px;width:100%}' +
    '#fk-box button{min-height:44px;min-width:44px;margin:4px 4px 4px 0;padding:0 12px;font:15px sans-serif;border-radius:8px;border:1px solid #999;background:#fff}' +
    '#fk-box button.fk-on{background:#e8508a;color:#fff;border-color:#e8508a}' +
    '#fk-box textarea{width:100%;box-sizing:border-box;min-height:90px;font:16px sans-serif;padding:8px}' +
    '#fk-pic{position:relative;width:100%;touch-action:none}#fk-pic canvas{width:100%;display:block;border-radius:6px}' +
    '.fk-msg{color:#a0003a;margin:6px 0}.fk-small{font-size:15px;color:#555}' +
    '#fk-log{margin:6px 0}.fk-me,.fk-claude{padding:8px 10px;border-radius:10px;margin:6px 0;white-space:pre-wrap}.fk-me{background:#fde3ee;margin-left:15%}.fk-claude{background:#eef3ea;margin-right:15%}' +
    '#fk-chat{border-top:1px solid #ddd;margin-top:10px;padding-top:8px}#fk-chat textarea{min-height:56px}' +
    '.fk-row{display:flex;gap:10px;align-items:center;border-top:1px solid #ddd;padding:8px 0}.fk-row img{width:64px;height:36px;object-fit:cover;border-radius:4px}';
  doc.head.appendChild(el('style', null, css));

  var button = el('button', { id: 'fk-btn', 'aria-label': 'Tell Claude about this screen', onclick: openKit }, '✎'); // OPN-001, OPN-002
  var badge = el('span', { id: 'fk-badge' });
  button.appendChild(badge);
  var panel = null, session = null;

  function updateBadge() {                                                          // OPN-003
    if (!store) return;
    store.list().then(function (list) {
      var n = list.filter(function (x) { return x.status === 'waiting'; }).length;
      badge.textContent = n > 99 ? '99+' : String(n);
      badge.style.display = n ? 'block' : 'none';
    }, function () {});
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
      toast('The feedback panel couldn\'t open. Please try again.');              // OPN-010
    }
  }

  var drawCanvas, strokes = [], current = null, kind = 'problem', noteBox, msg, saveBtnRef = null, saving = false;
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
      box.lastChild.appendChild(el('button', { onclick: function () { if (!strokes.length) return; ask(box, 'Remove all your drawing?', 'Remove', 'Keep').then(function (y) { if (y) { strokes = []; redraw(); } }); } }, 'Clear'));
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
    if (sample) {
      var chat = el('div', { id: 'fk-chat' });
      chat.appendChild(el('label', { for: 'fk-ask' }, 'Talk to Claude about this moment'));
      var log = el('div', { id: 'fk-log' });
      chat.appendChild(log);
      var askBox = el('textarea', { id: 'fk-ask', rows: '2', placeholder: 'For example: why does the boulder go off the screen here?' });
      var send = el('button', { class: 'fk-on', onclick: function () { var q = askBox.value.trim(); if (q) askClaude(q, log, askBox, send); } }, 'Ask Claude');
      chat.appendChild(askBox); chat.appendChild(send);
      chat.appendChild(el('div', { class: 'fk-small' }, 'Claude sees this picture and the game\'s numbers. Each question uses some of your Claude allowance. The conversation is saved with the note.'));
      box.appendChild(chat);
    }
    msg = el('div', { class: 'fk-msg', role: 'status' });
    box.appendChild(msg);
    var saveBtn = el('button', { class: 'fk-on', onclick: saveNote }, 'Save note');
    saveBtnRef = saveBtn; saving = false;
    box.appendChild(saveBtn);
    box.appendChild(el('button', { onclick: showSaved }, 'Saved notes'));
    box.appendChild(el('button', { onclick: function () {
      var dirty = noteBox.value.trim() || strokes.length;
      if (!dirty) { closeKit(); return; }
      ask(box, 'Discard this note?', 'Discard', 'Keep editing').then(function (y) { if (y) { clearDraft(); closeKit(); } });   // EXP-008
    } }, 'Close'));
    box.appendChild(el('div', { class: 'fk-small' }, 'Game ' + session.game.pauseStatus + '. Notes are kept in: ' + mode + '. Feedback Kit ' + KIT_VERSION + ' (test build).'));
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
    if (!words.trim() && !strokes.length && !(session.chat && session.chat.length)) { msg.textContent = 'Add a few words or draw on the picture first.'; return; } // EXP-004
    if (saving) return;                                                             // SAV-002
    saving = true; saveBtnRef.disabled = true; saveBtnRef.textContent = 'Saving…';
    var note = {
      format: '1', id: session.id, revision: 1, app: S.appName, appVersion: S.appVersion, kitVersion: KIT_VERSION,
      kind: kind, note: words, created: isoLocal(new Date()),
      picture: session.picture ? (strokes.length ? drawCanvas.toDataURL('image/jpeg', 0.85) : session.picture) : '',
      pictureStatus: session.capture.result + (session.capture.skipped ? ' (' + session.capture.skipped.join(', ') + ')' : session.capture.reason ? ' (' + session.capture.reason + ')' : ''),
      pictureFlagged: false, drawn: strokes.length > 0,
      waypoint: session.waypoint, game: session.game, chat: session.chat || [], status: 'waiting', reply: '', fixedIn: '',
      history: [{ date: isoLocal(new Date()), who: OWNER, field: 'note', action: 'created' }]
    };
    store.save(note).then(function () {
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
    store.list().then(function (list) { renderSaved(box, list); }, function (err) {
      msg.textContent = 'Saved notes couldn\'t be read (' + (err && (err.code || err.message)) + ').';
    });
  }
  function renderSaved(box, list) {
    var view = el('div', { id: 'fk-saved' });
    view.appendChild(el('h3', null, 'Saved notes'));
    var use = el('div', { class: 'fk-small' }, ' '); view.appendChild(use);
    store.usage().then(function (s) { use.textContent = s; });
    if (!list.length) view.appendChild(el('p', null, 'No notes yet. Tap the pink button on any screen to tell Claude about it.'));
    list.forEach(function (n) {
      var row = el('div', { class: 'fk-row' });
      var src = store.pictureUrl(n);
      row.appendChild(src ? el('img', { src: src, alt: '' }) : el('div', { style: 'width:64px;height:36px;background:#ccc' }));
      row.appendChild(el('div', { style: 'flex:1' }, (n.kind === 'idea' ? 'New idea' : 'Problem') + ' · ' + (n.status === 'waiting' ? 'Waiting' : n.status) + ' · ' + n.created.slice(0, 16).replace('T', ' ') + ' · ' + n.waypoint.screen + ' — ' + cut(n.note, 120)));
      row.appendChild(el('button', { onclick: function () {
        ask(row.parentNode, 'Delete this note and its picture? This can\'t be undone.', 'Delete', 'Cancel').then(function (y) {   // SAV-007
          if (!y) return;
          store.remove(n).then(function () { updateBadge(); view.remove(); showSaved(); });
        });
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
    return store.list().then(function (notes) {
      return Promise.all(notes.map(function (n) {                                   // pictures go into the file (HND-003)
        if (n.picture || !n.pictureId) return n;
        return fetch('/_blob/' + n.pictureId).then(function (r) { return r.blob(); }).then(function (b) {
          return new Promise(function (res) { var fr = new FileReader(); fr.onload = function () { var c = JSON.parse(JSON.stringify(n)); c.picture = fr.result; res(c); }; fr.onerror = function () { res(n); }; fr.readAsDataURL(b); });
        }).catch(function () { return n; });
      })).then(function (full) {
        return JSON.stringify({ exportedBy: 'Feedback Kit ' + KIT_VERSION, app: S.appName, exported: isoLocal(new Date()), notes: full }, null, 1);
      });
    });
  }
  function exportAll(out) {                                                         // HND-002 (one JSON file in this probe, not ZIP)
    var name = S.appName + ' notes ' + isoLocal(new Date()).slice(0, 10) + '.json';
    exportText().then(function (text) {
      if (downloads) {
        return downloads.save({ filename: name, data: text }).then(function () { out.textContent = 'Exported "' + name + '".'; });
      }
      var blob = new Blob([text], { type: 'application/json' });
      var a = el('a', { href: URL.createObjectURL(blob), download: name });
      doc.body.appendChild(a); a.click(); a.remove();
      out.textContent = 'Export started: "' + name + '". If no file appears, use "Copy all notes" instead.';
    }).catch(function (err) { out.textContent = 'The export couldn\'t be saved here (' + (err && (err.code || err.message)) + ').'; }); // HND-005
  }
  function copyAll(out) {
    exportText().then(function (text) { copyText(text, out); });
  }
  function copyText(text, out) {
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
      catch (e) { toast('The game couldn\'t carry on. Please reload it to continue.'); } // CAP-024
    }
    session = null;
    button.style.visibility = 'visible';
    updateBadge();
  }

  function show(m, s) {
    mode = m; store = s;
    var host = S.buttonHost && doc.querySelector(S.buttonHost);              // OPN-011: in a game, on the play area itself
    if (host) {
      if (global.getComputedStyle(host).position === 'static') host.style.position = 'relative';
      button.className = 'fk-in';
      host.appendChild(button);
    } else doc.body.appendChild(button);
    hookWorld();
    updateBadge();
  }
  function start() {
    hookWorld();
    global.FeedbackKit = { version: KIT_VERSION, open: openKit, mode: function () { return mode; },
      notes: function () { return store ? store.list() : Promise.resolve([]); },
      exportText: exportText, errors: function () { return kitErrors.slice(); } };
    var C = global.claude;
    if (!C || typeof C.use !== 'function') { show('local test (this browser only)', LocalStore); return; }
    // Claude page: show the kit only to the owner, and keep notes in the page's private store.
    Promise.all([C.use('user'), C.use('db'), C.use('assets'), C.use('downloads'), C.use('sample')]).then(function (r) {
      var user = r[0], db = r[1];
      downloads = r[3]; sample = r[4];
      return (user ? user.isOwner() : Promise.resolve(false)).then(function (owner) {
        if (owner !== true) { mode = 'hidden (viewer is not the owner)'; return; }      // GEN-003
        if (!db) { show('this device only (the page store is unavailable)', LocalStore); return; }
        show('Claude page store', makeClaudeStore(db, r[2]));
      });
    }, function (err) { kitError('start: ' + (err && err.message)); mode = 'hidden (could not check the viewer)'; });
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', start); else setTimeout(start, 0);
})(typeof window !== 'undefined' ? window : this);
