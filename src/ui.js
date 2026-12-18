(function (global) {
  'use strict';

  var Core = global.FeltSiegeCore;
  if (!Core) return;
  var doc = global.document;
  if (!doc || typeof doc.getElementById !== 'function') return;

  var World = Core.World;
  var Sling = Core.Sling;

  var COMPONENTS = [
    ['DragBlock', 'Functional', 'Owns one pointer, clamps the pull and returns launch vectors.'],
    ['PhysicsEngine', 'Functional', 'Planck.js (Box2D, MIT licence): rotating blocks that tip, topple and stack, at 120 Hz.'],
    ['MaterialsBlock', 'Functional', 'Wood breaks, stone is heavy and tough, glass shatters; damage from impact speed and weight.'],
    ['TrajectoryPredictorBlock', 'Functional', 'Free-flight preview samples from the flight integrator.'],
    ['SessionStorageBlock', 'Functional', 'Validated progress persistence with safe failure handling.'],
    ['FixedStepClockBlock', 'Functional', 'Fixed 120 Hz simulation stepping independent of drawing.'],
    ['StitchedFeltRendererBlock', 'Visual', 'Layered felt scenery, textured blocks, animated catapult and beads.'],
    ['ParticleEffectsBlock', 'Visual', 'Material fragments, blast smoke, embers and confetti; clears on reset.'],
    ['AudioBlock', 'Visual', 'Sounds made in code: a knock per material, creaks, crashes, cheers, groans, the own-goal trombone; separate music loop. Starts after the first tap.'],
    ['ComedyBlock', 'Visual', 'Felt guards who watch the boulder and panic, the own goal, and the angry neighbour who brings a wrong-way shot back.'],
    ['CatapultLauncherSection', 'Section', 'Pointer capture, drag-to-launch and keyboard aiming.'],
    ['CastleBuilderSection', 'Section', 'Builds live bodies from the authored level layouts.'],
    ['GameHUD', 'Section', 'Score, ammunition, level selector, save status, dialogs and telemetry.']
  ];

  var world = null;
  var storage = null;
  var predictor = null;
  var ctx = null;
  var backdropCache = null;
  var frameCount = 0;
  var lastFrame = null;
  var els = {};

  var ui = {
    paused: false,
    autoPaused: false,
    muted: true,
    angle: 35,
    power: 80,
    dragPointer: null,
    savingAvailable: true,
    inspectorOpen: false,
    hitboxes: false,
    reducedMotion: false,
    unlocked: 0,
    bests: [0, 0, 0],
    best: 0,
    particles: [],
    floats: [],
    trail: [],
    shake: 0,
    banner: null,
    time: 0,
    armSwing: 0,
    bandSnap: 0,
    flash: 0,
    pendingResult: null,
    roundOver: false,
    cam: { x: 0, y: 0, s: 1 },
    camSettled: false,
    camReturn: null,
    camWasFlying: false,
    fade: null,
    reload: 0
  };

  var rngSeed = 987654321;
  function rnd() {
    rngSeed = (rngSeed * 1103515245 + 12345) & 0x7fffffff;
    return rngSeed / 0x7fffffff;
  }

  function hashSeed(str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = (h * 16777619) & 0xffffffff;
    }
    return h & 0x7fffffff;
  }

  function seeded(seed) {
    var s = seed | 0;
    return function () {
      s = (s * 1103515245 + 12345) & 0x7fffffff;
      return s / 0x7fffffff;
    };
  }

  function byId(id) {
    var el = doc.getElementById(id);
    if (!el) throw new Error('missing element: ' + id);
    return el;
  }

  function on(el, type, fn) {
    if (el && typeof el.addEventListener === 'function') {
      el.addEventListener(type, fn);
    }
  }

  function makeAdapter() {
    try {
      var ls = global.localStorage;
      if (!ls || typeof ls.getItem !== 'function' || typeof ls.setItem !== 'function') return null;
      return {
        getItem: function (k) { return ls.getItem(k); },
        setItem: function (k, v) { ls.setItem(k, v); }
      };
    } catch (e) {
      return null;
    }
  }

  function currentBest() {
    var value = ui.bests[world.level];
    return typeof value === 'number' ? value : 0;
  }

  function init() {
    els.canvas = byId('game-canvas');
    els.shotCount = byId('shot-count');
    els.scoreValue = byId('score-value');
    els.bestValue = byId('best-value');
    els.statusText = byId('status-text');
    els.saveStatus = byId('save-status');
    els.angleSlider = byId('angle-slider');
    els.angleValue = byId('angle-value');
    els.powerSlider = byId('power-slider');
    els.powerValue = byId('power-value');
    els.launchBtn = byId('launch-btn');
    els.levelSelect = byId('level-select');
    els.resetBtn = byId('reset-btn');
    els.pauseBtn = byId('pause-btn');
    els.soundBtn = byId('sound-btn');
    els.musicBtn = byId('music-btn');
    els.inspectorToggle = byId('inspector-toggle');
    els.inspectorPanel = byId('inspector-panel');
    els.inspectorBody = byId('inspector-body');
    els.inspectorComponents = byId('inspector-components');
    els.hitboxToggle = byId('hitbox-toggle');
    els.resultDialog = byId('result-dialog');
    els.resultTitle = byId('result-title');
    els.resultDetail = byId('result-detail');
    els.resultNext = byId('result-next');
    els.resultReplay = byId('result-replay');
    els.resultClose = byId('result-close');

    ctx = els.canvas.getContext ? els.canvas.getContext('2d') : null;

    var mq = null;
    try {
      mq = typeof global.matchMedia === 'function' ? global.matchMedia('(prefers-reduced-motion: reduce)') : null;
    } catch (e) {
      mq = null;
    }
    ui.reducedMotion = !!(mq && mq.matches);

    storage = new Core.SessionStorageBlock(makeAdapter(), Core.Levels.length);
    predictor = new Core.TrajectoryPredictorBlock();
    var loaded = storage.load();
    ui.savingAvailable = loaded.available && !storage.lastError;
    ui.unlocked = loaded.state.unlocked;
    ui.bests = loaded.state.bests;
    ui.muted = loaded.state.muted;
    ui.musicMuted = !loaded.state.music;

    world = new Core.SiegeWorld();
    world.reset(loaded.state.selected);
    ui.best = currentBest();

    bindEvents();
    buildInspectorComponents();
    buildLevelSelect();
    updateSoundButton();
    updateSaveStatus();
    syncControls();
    updateHUD();
    setStatus('Ready to aim.');
    global.requestAnimationFrame(frame);
  }

  function bindEvents() {
    on(els.launchBtn, 'click', function () { launchPull(currentAimPull()); });
    on(els.resetBtn, 'click', function () { loadLevel(world.level); });
    on(els.pauseBtn, 'click', togglePause);
    on(els.soundBtn, 'click', toggleSound);
    if (els.musicBtn) on(els.musicBtn, 'click', toggleMusic);
    // sound can only start after a tap or key press
    on(doc, 'pointerdown', unlockAudio);
    on(doc, 'keydown', unlockAudio);
    on(els.inspectorToggle, 'click', toggleInspector);
    on(els.hitboxToggle, 'change', function () {
      ui.hitboxes = !!els.hitboxToggle.checked;
    });
    on(els.angleSlider, 'input', function () {
      setAngle(Number(els.angleSlider.value));
    });
    on(els.powerSlider, 'input', function () {
      setPower(Number(els.powerSlider.value));
    });
    on(els.levelSelect, 'change', onLevelSelect);
    on(els.canvas, 'pointerdown', onPointerDown);
    on(els.canvas, 'pointermove', onPointerMove);
    on(els.canvas, 'pointerup', onPointerUp);
    on(els.canvas, 'pointercancel', onPointerCancel);
    on(els.canvas, 'keydown', onKeydown);
    on(els.resultNext, 'click', onNextLevel);
    on(els.resultReplay, 'click', function () {
      closeResult();
      restartWithFade(world.level);
    });
    on(els.resultClose, 'click', closeResult);
    on(doc, 'visibilitychange', onVisibilityChange);
    if (typeof global.addEventListener === 'function') {
      global.addEventListener('blur', function () {
        pauseForInterruption();
      });
      global.addEventListener('focus', function () {
        resumeFromInterruption();
      });
      global.addEventListener('pointerup', function (e) {
        if (ui.dragPointer !== null && e.pointerId === ui.dragPointer) {
          onPointerUp(e);
        }
      });
      global.addEventListener('pointercancel', function (e) {
        if (ui.dragPointer !== null && e.pointerId === ui.dragPointer) {
          onPointerCancel(e);
        }
      });
    }
  }

  function setStatus(text) {
    els.statusText.textContent = text;
  }

  function updateSaveStatus() {
    els.saveStatus.textContent = ui.savingAvailable
      ? 'Progress saved on this device.'
      : 'Saving unavailable \u2014 progress kept for this session.';
  }

  function updateSoundButton() {
    els.soundBtn.textContent = ui.muted ? 'Sound off' : 'Sound on';
    els.soundBtn.setAttribute('aria-pressed', ui.muted ? 'false' : 'true');
    if (els.musicBtn) {
      els.musicBtn.textContent = ui.musicMuted ? 'Music off' : 'Music on';
      els.musicBtn.setAttribute('aria-pressed', ui.musicMuted ? 'false' : 'true');
    }
  }

  function syncControls() {
    els.angleSlider.value = String(ui.angle);
    els.powerSlider.value = String(ui.power);
    els.angleValue.textContent = ui.angle + '\u00B0';
    els.powerValue.textContent = ui.power + '%';
  }

  function setAngle(value) {
    ui.angle = Math.round(Math.min(Math.max(Number(value) || 0, 0), 80));
    syncControls();
  }

  function setPower(value) {
    ui.power = Math.round(Math.min(Math.max(Number(value) || 0, 10), 100));
    syncControls();
  }

  function updateHUD() {
    els.shotCount.textContent = String(world.shots);
    els.scoreValue.textContent = String(world.score);
    els.bestValue.textContent = String(ui.best);
    els.launchBtn.disabled = ui.paused || world.state !== 'READY' || funBusy();
  }

  function currentAimPull() {
    var rad = ui.angle * Math.PI / 180;
    var p = ui.power / 100;
    return world.drag.aim(
      Sling.x - Math.cos(rad) * p * Core.Defaults.maxPull,
      Sling.y + Math.sin(rad) * p * Core.Defaults.maxPull
    );
  }

  function launchPull(pull) {
    if (ui.paused || funBusy()) return false;
    var ok = world.launch(pull);
    if (ok) setStatus('Boulder away!');
    updateHUD();
    return ok;
  }

  function togglePause() {
    ui.paused = !ui.paused;
    ui.autoPaused = false;
    world.drag.cancel();
    ui.dragPointer = null;
    els.pauseBtn.textContent = ui.paused ? 'Resume' : 'Pause';
    setStatus(ui.paused ? 'Paused.'
      : (roundOverActive() ? roundOverStatus() : 'Ready to aim.'));
    updateHUD();
  }

  function pauseForInterruption() {
    if (!ui.paused) {
      ui.paused = true;
      ui.autoPaused = true;
      els.pauseBtn.textContent = 'Resume';
      setStatus('Paused.');
    }
    world.drag.cancel();
    ui.dragPointer = null;
    updateHUD();
  }

  function resumeFromInterruption() {
    if (!ui.autoPaused || !ui.paused) return;
    ui.paused = false;
    ui.autoPaused = false;
    els.pauseBtn.textContent = 'Pause';
    setStatus(world.state === 'READY' ? 'Ready to aim.' : els.statusText.textContent);
    updateHUD();
  }

  function onVisibilityChange() {
    if (doc.hidden) pauseForInterruption();
    else resumeFromInterruption();
  }

  function toggleSound() {
    ui.muted = !ui.muted;
    updateSoundButton();
    if (!ui.muted) soundHit('timber', 0.6);
    persistState();
  }

  function toggleMusic() {
    ui.musicMuted = !ui.musicMuted;
    updateSoundButton();
    unlockAudio();
    persistState();
  }

  function persistState() {
    var saved = storage.save({
      version: 2,
      unlocked: ui.unlocked,
      selected: world.level,
      bests: ui.bests,
      muted: ui.muted,
      music: !ui.musicMuted
    });
    ui.savingAvailable = storage.available && !storage.lastError;
    if (!saved) ui.savingAvailable = false;
    updateSaveStatus();
  }

  function buildLevelSelect() {
    var select = els.levelSelect;
    select.innerHTML = '';
    for (var i = 0; i < Core.Levels.length; i++) {
      var option = doc.createElement('option');
      option.value = String(i);
      option.textContent = (i + 1) + '. ' + Core.Levels[i].name;
      if (i > ui.unlocked) option.disabled = true;
      if (i === world.level) option.selected = true;
      select.appendChild(option);
    }
  }

  function onLevelSelect() {
    var idx = parseInt(els.levelSelect.value, 10);
    if (isNaN(idx) || idx < 0 || idx > ui.unlocked || idx === world.level) {
      buildLevelSelect();
      return;
    }
    loadLevel(idx);
    persistState();
  }

  function loadLevel(index) {
    closeResult();
    ui.roundOver = false;
    ui.cam.s = 1;
    ui.cam.x = 0;
    ui.cam.y = 0;
    ui.camReturn = null;
    ui.camWasFlying = false;
    world.reset(index);
    ui.particles.length = 0;
    ui.floats.length = 0;
    ui.trail.length = 0;
    ui.best = currentBest();
    buildLevelSelect();
    setStatus('Ready to aim.');
    updateHUD();
  }

  // Starting a round again fades out and back in instead of cutting (the owner's live test,
  // 18 Dec 2026: "Reset is too quick"; games such as Angry Birds dim the level, then fade).
  var FADE_OUT = 0.25, FADE_IN = 0.35;
  function restartWithFade(index, after) {
    if (ui.fade) return;
    if (ui.reducedMotion) { loadLevel(index); if (after) after(); return; }
    ui.fade = { phase: 'out', t: 0, index: index, after: after || null };
  }
  function updateFade(dt) {
    var f = ui.fade;
    if (!f) return;
    f.t += dt;
    if (f.phase === 'out' && f.t >= FADE_OUT) {
      loadLevel(f.index);
      if (f.after) f.after();
      f.phase = 'in'; f.t = 0;
    } else if (f.phase === 'in' && f.t >= FADE_IN) {
      ui.fade = null;
    }
  }

  function onNextLevel() {
    var next = world.level + 1;
    closeResult();
    if (next < Core.Levels.length && next <= ui.unlocked) {
      restartWithFade(next, persistState);
    } else {
      restartWithFade(world.level);
    }
  }

  function showResult(won, score, reason) {
    ui.roundOver = false;
    var ownGoal = !won && reason === 'ownGoal';
    els.resultTitle.textContent = won ? 'Castle taken!' : (ownGoal ? 'Own goal!' : 'Siege failed');
    els.resultDetail.textContent = won
      ? 'Score ' + score + ' \u00B7 Best ' + ui.best + ' \u00B7 Shots left ' + world.shots
      : (ownGoal ? 'The boulder came back down on your own catapult. Score ' + score
        : 'Score ' + score + ' \u00B7 Best ' + ui.best + ' \u00B7 Out of boulders');
    var hasNext = world.level + 1 < Core.Levels.length && world.level + 1 <= ui.unlocked;
    els.resultNext.hidden = !hasNext;
    var dlg = els.resultDialog;
    if (typeof dlg.showModal === 'function') {
      if (!dlg.open) dlg.showModal();
    } else {
      dlg.open = true;
    }
    var target = hasNext ? els.resultNext : els.resultReplay;
    if (typeof target.focus === 'function') target.focus();
  }

  function roundOverActive() {
    return ui.roundOver && (world.state === 'WON' || world.state === 'LOST');
  }

  function roundOverStatus() {
    return 'Round over \u2014 tap the scene or press Reset level to play again.';
  }

  function closeResult() {
    var dlg = els.resultDialog;
    if (!dlg.open) return;
    if (typeof dlg.close === 'function') dlg.close();
    else dlg.open = false;
    if (world.state === 'WON' || world.state === 'LOST') {
      ui.roundOver = true;
      setStatus(roundOverStatus());
      updateHUD();
    }
  }

  function toggleInspector() {
    ui.inspectorOpen = !ui.inspectorOpen;
    els.inspectorPanel.hidden = !ui.inspectorOpen;
    els.inspectorToggle.setAttribute('aria-expanded', ui.inspectorOpen ? 'true' : 'false');
    if (ui.inspectorOpen) refreshInspector();
  }

  function buildInspectorComponents() {
    var html = '';
    for (var i = 0; i < COMPONENTS.length; i++) {
      var c = COMPONENTS[i];
      html += '<li><strong>' + c[0] + '</strong> <span class="kind">' + c[1] +
        '</span> \u2014 ' + c[2] + '</li>';
    }
    els.inspectorComponents.innerHTML = html;
  }

  function refreshInspector() {
    var snap = world.snapshot();
    var liveCount = 0;
    for (var i = 0; i < snap.bodies.length; i++) {
      if (snap.bodies[i].alive) liveCount++;
    }
    var rows = [
      ['State', snap.state],
      ['Level', (snap.level + 1) + '. ' + snap.levelName],
      ['Shots left', String(snap.shots)],
      ['Score', String(snap.score)],
      ['Best', String(ui.best)],
      ['Live bodies', String(liveCount)],
      ['Particles', String(ui.particles.length)],
      ['Explosions', String(snap.explosionCount)],
      ['Shot time', snap.flightTime.toFixed(2) + ' s'],
      ['Projectile', Math.round(snap.projectile.x) + ', ' + Math.round(snap.projectile.y)],
      ['Velocity', Math.round(snap.projectile.vx) + ', ' + Math.round(snap.projectile.vy) + ' px/s'],
      ['Saving available', ui.savingAvailable ? 'yes' : 'no']
    ];
    var html = '';
    for (i = 0; i < rows.length; i++) {
      html += '<dt>' + rows[i][0] + '</dt><dd>' + rows[i][1] + '</dd>';
    }
    els.inspectorBody.innerHTML = html;
  }

  function updateCamera(dt) {
    var target = { x: 0, y: 0, s: 1 };
    var proj = world.projectile;
    // When a shot ends, glide back to the normal view over 1.2 seconds, starting and finishing
    // gently, in place of a quick snap (the owner's live test, 18 Dec 2026: "Reset is too quick").
    var flying = world.state === 'FLYING';
    if (!flying && ui.camWasFlying && !ui.reducedMotion &&
        (ui.cam.s !== 1 || ui.cam.x !== 0 || ui.cam.y !== 0)) {
      ui.camReturn = { x: ui.cam.x, y: ui.cam.y, s: ui.cam.s, t: 0 };
    }
    ui.camWasFlying = flying;
    if (flying) ui.camReturn = null;
    if (ui.camReturn) {
      var r = ui.camReturn;
      r.t += dt;
      var u = Math.min(1, r.t / 1.2), e = u * u * (3 - 2 * u);
      ui.cam.x = r.x * (1 - e);
      ui.cam.y = r.y * (1 - e);
      ui.cam.s = r.s + (1 - r.s) * e;
      if (u >= 1) { ui.camReturn = null; ui.cam.x = 0; ui.cam.y = 0; ui.cam.s = 1; }
      return;
    }
    // Once the boulder starts hitting the castle, hold the normal view unless the boulder leaves it
    // by more than 40px, so small bounces do not make the camera zoom in and out (the owner's live
    // test, 18 Dec 2026: "it seems to wobble like left right ... trying to get the focus correct").
    var settledHere = ui.camSettled && proj.x > -40 && proj.x < World.width + 40 && proj.y > -40;
    if (world.state === 'FLYING' && proj.alive && !ui.reducedMotion && !settledHere) {
      var m = 90;
      var lead = 0.35;
      var px = proj.x + proj.vx * lead;
      var py = Math.min(proj.y + proj.vy * lead, World.groundY);   // never aim below the ground
      var x0 = Math.max(-60, Math.min(0, px - m));
      var y0 = Math.max(-430, Math.min(0, py - m));
      var x1 = Math.min(World.width + 760, Math.max(World.width, px + m));
      var y1 = Math.min(World.height + 40, Math.max(World.height, py + m));
      var s = Math.min(World.width / (x1 - x0), World.height / (y1 - y0));
      target.s = Math.max(0.5, Math.min(1, s));
      var vw = World.width / target.s;
      var vh = World.height / target.s;
      target.x = (x0 + x1) / 2 - vw / 2;
      target.y = (y0 + y1) / 2 - vh / 2;
      target.x = Math.max(x0 - 30, Math.min(target.x, x1 + 30 - vw));
      target.y = Math.max(y0 - 20, Math.min(target.y, y1 + 20 - vh));
    }
    var vwNow = World.width / ui.cam.s;
    var vhNow = World.height / ui.cam.s;
    var outNow = Math.max(ui.cam.x - proj.x, proj.x - (ui.cam.x + vwNow),
      ui.cam.y - proj.y, proj.y - (ui.cam.y + vhNow), 0);
    if (flying && proj.alive && outNow > 40) {
      ui.cam.s = target.s;
      ui.cam.x = target.x;
      ui.cam.y = target.y;
      return;
    }
    var k = Math.min(1, dt * 7);
    ui.cam.s += (target.s - ui.cam.s) * k;
    ui.cam.x += (target.x - ui.cam.x) * k;
    ui.cam.y += (target.y - ui.cam.y) * k;
    if (target.s === 1 && Math.abs(ui.cam.s - 1) < 0.003 &&
        Math.abs(ui.cam.x) < 0.5 && Math.abs(ui.cam.y) < 0.5) {
      ui.cam.s = 1;
      ui.cam.x = 0;
      ui.cam.y = 0;
    }
  }

  function applyCamera() {
    var cs = ui.cam.s;
    if (cs >= 0.999 && Math.abs(ui.cam.x) < 0.5 && Math.abs(ui.cam.y) < 0.5) return;
    ctx.scale(cs, cs);
    ctx.translate(-ui.cam.x, -ui.cam.y);
  }

  function fillFlatBackdrop() {
    var v = visibleRect();
    ctx.fillStyle = '#aecdea';
    ctx.fillRect(v.x - 4, v.y - 4, v.w + 8, v.h + 8);
    ctx.fillStyle = '#6f9450';
    ctx.fillRect(v.x - 4, World.groundY, v.w + 8, 26);
    ctx.fillStyle = '#5d7f44';
    ctx.fillRect(v.x - 4, World.groundY + 26, v.w + 8, v.y + v.h - World.groundY - 26 + 4);
  }

  function toWorldPoint(e) {
    var rect = { left: 0, top: 0, width: World.width, height: World.height };
    try {
      var r = els.canvas.getBoundingClientRect();
      if (r && r.width > 0 && r.height > 0) rect = r;
    } catch (err) {
      rect = { left: 0, top: 0, width: World.width, height: World.height };
    }
    var cx = (e.clientX - rect.left) * (World.width / rect.width);
    var cy = (e.clientY - rect.top) * (World.height / rect.height);
    return {
      x: cx / ui.cam.s + ui.cam.x,
      y: cy / ui.cam.s + ui.cam.y
    };
  }

  function onPointerDown(e) {
    if (roundOverActive() && !ui.paused) {
      restartWithFade(world.level);
      if (typeof e.preventDefault === 'function') e.preventDefault();
      return;
    }
    if (ui.paused || world.state !== 'READY' || funBusy()) return;
    var p = toWorldPoint(e);
    var pull = world.drag.begin(e.pointerId, p.x, p.y);
    if (!pull) return;
    ui.dragPointer = e.pointerId;
    try {
      if (typeof els.canvas.setPointerCapture === 'function') {
        els.canvas.setPointerCapture(e.pointerId);
      }
    } catch (err) {}
    if (typeof e.preventDefault === 'function') e.preventDefault();
  }

  function onPointerMove(e) {
    if (ui.dragPointer === null || e.pointerId !== ui.dragPointer) return;
    var p = toWorldPoint(e);
    world.drag.move(e.pointerId, p.x, p.y);
  }

  function onPointerUp(e) {
    if (ui.dragPointer === null || e.pointerId !== ui.dragPointer) return;
    var pull = world.drag.end(e.pointerId);
    ui.dragPointer = null;
    try {
      if (typeof els.canvas.releasePointerCapture === 'function') {
        els.canvas.releasePointerCapture(e.pointerId);
      }
    } catch (err) {}
    if (pull) launchPull(pull);
  }

  function onPointerCancel(e) {
    if (ui.dragPointer !== null && e.pointerId !== ui.dragPointer) return;
    world.drag.cancel();
    ui.dragPointer = null;
  }

  function onKeydown(e) {
    var key = e.key;
    var step = e.shiftKey ? 5 : 1;
    var handled = true;
    if (roundOverActive() && (key === ' ' || key === 'Spacebar' || key === 'Enter')) {
      restartWithFade(world.level);
    } else if (key === 'ArrowUp') setAngle(ui.angle + step);
    else if (key === 'ArrowDown') setAngle(ui.angle - step);
    else if (key === 'ArrowLeft') setPower(ui.power - step);
    else if (key === 'ArrowRight') setPower(ui.power + step);
    else if (key === ' ' || key === 'Spacebar') {
      if (!ui.paused) launchPull(currentAimPull());
    } else if (key === 'Escape') {
      world.drag.cancel();
      ui.dragPointer = null;
    } else if (key === 'p' || key === 'P') {
      togglePause();
    } else {
      handled = false;
    }
    if (handled && typeof e.preventDefault === 'function') e.preventDefault();
  }

  var audioCtx = null;
  function ensureAudio() {
    if (audioCtx) return audioCtx;
    var AC = global.AudioContext || global.webkitAudioContext;
    if (!AC) return null;
    try {
      audioCtx = new AC();
    } catch (e) {
      audioCtx = null;
    }
    return audioCtx;
  }
  function playTone(freq, duration, type, gain) {
    if (ui.muted) return;
    var ac = ensureAudio();
    if (!ac) return;
    try {
      if (ac.state === 'suspended' && typeof ac.resume === 'function') ac.resume();
      var osc = ac.createOscillator();
      var g = ac.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      g.gain.value = gain;
      osc.connect(g);
      g.connect(ac.destination);
      var t = ac.currentTime;
      osc.start(t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
      osc.stop(t + duration + 0.02);
    } catch (e) {}
  }

  function playMaterialSound(material) {
    if (material === 'glass') playTone(880, 0.09, 'square', 0.035);
    else if (material === 'stone') playTone(95, 0.1, 'triangle', 0.05);
    else if (material === 'powder') playTone(60, 0.35, 'sawtooth', 0.08);
    else if (material === 'crown') playTone(660, 0.2, 'square', 0.05);
    else playTone(140, 0.12, 'triangle', 0.045);
  }

  function spawnParticle(kind, x, y, opts) {
    if (ui.particles.length >= 500) ui.particles.shift();
    ui.particles.push({
      kind: kind,
      x: x,
      y: y,
      vx: (opts && opts.vx) || (rnd() - 0.5) * 220,
      vy: (opts && opts.vy) || (-rnd() * 260 - 40),
      size: (opts && opts.size) || (2 + rnd() * 4),
      rot: rnd() * Math.PI,
      vr: (rnd() - 0.5) * 6,
      age: 0,
      life: (opts && opts.life) || (0.5 + rnd() * 0.7),
      color: opts && opts.color
    });
  }

  // When a block breaks, its pieces fall away as visible chunks that keep the block's motion:
  // wood snaps into a few planks, glass shatters into many small panes, stone cracks into lumps.
  var CHUNK_STYLE = {
    timber: { n: 3, color: '#a4703a', edge: '#6e4620' },
    glass: { n: 9, color: 'rgba(206, 236, 243, 0.9)', edge: 'rgba(120, 170, 185, 0.9)' },
    stone: { n: 4, color: '#9d9ea6', edge: '#66676f' },
    powder: { n: 3, color: '#7a4a2a', edge: '#4a2a14' }
  };
  function spawnChunks(e) {
    if (ui.reducedMotion || !(e.hw > 0)) return;
    var style = CHUNK_STYLE[e.material];
    if (!style) return;
    var ang = e.angle || 0, ca = Math.cos(ang), sa = Math.sin(ang);
    var long = e.hh > e.hw;
    var n = style.n;
    for (var i = 0; i < n; i++) {
      // pieces are laid along the block's long side, in the block's own frame
      var f = (i + 0.5) / n - 0.5;
      var lx = long ? 0 : f * e.hw * 2, ly = long ? f * e.hh * 2 : 0;
      var pw = long ? e.hw * 2 : e.hw * 2 / n, ph = long ? e.hh * 2 / n : e.hh * 2;
      if (e.material === 'glass') { pw *= 0.5 + rnd() * 0.5; ph *= 0.5 + rnd() * 0.5; lx += (rnd() - 0.5) * e.hw; ly += (rnd() - 0.5) * e.hh * 0.3; }
      if (ui.particles.length >= 500) ui.particles.shift();
      ui.particles.push({
        kind: 'chunk', material: e.material,
        x: e.x + lx * ca - ly * sa, y: e.y + lx * sa + ly * ca,
        vx: (e.vx || 0) * 0.6 + (rnd() - 0.5) * 160 + lx * 3,
        vy: (e.vy || 0) * 0.6 - 60 - rnd() * 140 + ly * 2,
        w: Math.max(4, pw * 0.92), h: Math.max(4, ph * 0.92),
        size: 4, rot: ang, vr: (rnd() - 0.5) * 9,
        age: 0, life: 1.4 + rnd() * 0.6,
        color: style.color, edge: style.edge
      });
    }
  }

  var CONFETTI_COLORS = ['#e85d4a', '#f2b134', '#68b06a', '#5a9bd5', '#c77dba', '#f5efdd'];

  function spawnBurst(material, x, y) {
    if (ui.reducedMotion) return;
    var kind = material === 'timber' ? 'sliver'
      : material === 'glass' ? 'shard'
      : material === 'stone' ? 'dust'
      : material === 'crown' ? 'spark'
      : 'smoke';
    var count = kind === 'smoke' ? 18 : 14;
    for (var i = 0; i < count; i++) {
      spawnParticle(kind, x, y, {
        life: kind === 'smoke' ? 0.9 + rnd() * 0.6 : 0.5 + rnd() * 0.6,
        size: kind === 'smoke' ? 6 + rnd() * 12 : 2.5 + rnd() * 5,
        vx: (rnd() - 0.5) * 320,
        vy: -rnd() * 320 - 60
      });
    }
  }

  function spawnExplosion(x, y) {
    if (ui.reducedMotion) return;
    for (var i = 0; i < 30; i++) {
      spawnParticle('smoke', x, y, {
        vx: (rnd() - 0.5) * 460,
        vy: (rnd() - 0.5) * 460 - 90,
        life: 0.8 + rnd() * 0.9,
        size: 9 + rnd() * 18
      });
    }
    for (i = 0; i < 16; i++) {
      spawnParticle('ember', x, y, {
        vx: (rnd() - 0.5) * 620,
        vy: -rnd() * 480,
        life: 0.35 + rnd() * 0.5,
        size: 2 + rnd() * 3.5
      });
    }
    for (i = 0; i < 8; i++) {
      spawnParticle('spark', x, y, {
        vx: (rnd() - 0.5) * 560,
        vy: -rnd() * 420,
        life: 0.3 + rnd() * 0.4,
        size: 2 + rnd() * 3
      });
    }
  }

  function spawnConfetti(x, y) {
    if (ui.reducedMotion) return;
    for (var i = 0; i < 48; i++) {
      spawnParticle('confetti', x, y, {
        vx: (rnd() - 0.5) * 520,
        vy: -rnd() * 520 - 120,
        life: 1.2 + rnd() * 1.2,
        size: 3 + rnd() * 4,
        color: CONFETTI_COLORS[Math.floor(rnd() * CONFETTI_COLORS.length)]
      });
    }
  }

  function spawnHitParticles(material, x, y, damage) {
    if (ui.reducedMotion) return;
    var count = Math.min(10, 3 + Math.floor(damage / 30));
    var kind = material === 'timber' ? 'sliver'
      : material === 'glass' ? 'shard'
      : material === 'stone' ? 'dust'
      : 'smoke';
    for (var i = 0; i < count; i++) {
      spawnParticle(kind, x, y, { life: 0.35 + rnd() * 0.45 });
    }
  }

  function addFloat(text, x, y, big) {
    if (ui.floats.length >= 24) ui.floats.shift();
    ui.floats.push({ text: text, x: x, y: y, age: 0, big: !!big });
  }

  function updateParticles(dt) {
    for (var i = ui.particles.length - 1; i >= 0; i--) {
      var p = ui.particles[i];
      p.age += dt;
      if (p.age >= p.life) {
        ui.particles.splice(i, 1);
        continue;
      }
      p.vy += (p.kind === 'smoke' ? -60 : 350) * dt;
      p.vx *= (p.kind === 'smoke' ? 0.98 : 0.995);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      var floorGap = p.kind === 'chunk' ? Math.min(p.w, p.h) / 2 : 2;
      if (p.kind === 'chunk' && p.y > World.groundY - floorGap) p.vr *= 0.6;
      if (p.kind !== 'smoke' && p.y > World.groundY - floorGap) {
        p.y = World.groundY - floorGap;
        p.vy *= -0.3;
        p.vx *= 0.85;
      }
    }
    for (i = ui.floats.length - 1; i >= 0; i--) {
      var f = ui.floats[i];
      f.age += dt;
      if (f.age > 1.3) ui.floats.splice(i, 1);
    }
    if (ui.shake > 0) ui.shake = Math.max(0, ui.shake - dt * 22);
    if (ui.armSwing > 0) ui.armSwing = Math.max(0, ui.armSwing - dt * 2.4);
    if (ui.bandSnap > 0) ui.bandSnap = Math.max(0, ui.bandSnap - dt * 4);
    if (ui.flash > 0) ui.flash = Math.max(0, ui.flash - dt * 3);
    if (ui.reload > 0) ui.reload = Math.max(0, ui.reload - dt * 2);
    if (ui.banner) {
      ui.banner.age += dt;
      if (ui.banner.age > 2.4) ui.banner = null;
    }
    if (ui.pendingResult) {
      ui.pendingResult.age += dt;
      if (ui.pendingResult.age >= ui.pendingResult.delay) {
        var result = ui.pendingResult;
        ui.pendingResult = null;
        showResult(result.won, result.score, result.reason);
      }
    }
    ui.time += dt;
  }

  var EXT = { left: -340, top: -470, right: 2130, bottom: 810 };

  function visibleRect() {
    return {
      x: ui.cam.x,
      y: ui.cam.y,
      w: World.width / ui.cam.s,
      h: World.height / ui.cam.s
    };
  }

  function buildBackdrop() {
    var canvas = doc.createElement('canvas');
    if (!canvas || !canvas.getContext) return null;
    canvas.width = EXT.right - EXT.left;
    canvas.height = EXT.bottom - EXT.top;
    var g = canvas.getContext('2d');
    if (!g) return null;
    g.translate(-EXT.left, -EXT.top);

    var sky = g.createLinearGradient(0, EXT.top, 0, World.groundY);
    sky.addColorStop(0, '#aecdea');
    sky.addColorStop(0.55, '#cfe3f0');
    sky.addColorStop(1, '#e9f1e3');
    g.fillStyle = sky;
    g.fillRect(EXT.left, EXT.top, EXT.right - EXT.left, World.groundY - EXT.top);

    g.fillStyle = '#f7ecc9';
    g.beginPath();
    g.arc(120, 96, 46, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(247, 236, 201, 0.55)';
    g.lineWidth = 3;
    for (var i = 0; i < 12; i++) {
      var a = (i / 12) * Math.PI * 2;
      g.beginPath();
      g.moveTo(120 + Math.cos(a) * 56, 96 + Math.sin(a) * 56);
      g.lineTo(120 + Math.cos(a) * 72, 96 + Math.sin(a) * 72);
      g.stroke();
    }

    function cloud(cx, cy, s) {
      g.fillStyle = 'rgba(255,255,255,0.85)';
      g.beginPath();
      g.arc(cx, cy, 20 * s, 0, Math.PI * 2);
      g.arc(cx + 22 * s, cy - 8 * s, 16 * s, 0, Math.PI * 2);
      g.arc(cx + 44 * s, cy, 18 * s, 0, Math.PI * 2);
      g.arc(cx + 22 * s, cy + 8 * s, 18 * s, 0, Math.PI * 2);
      g.fill();
    }
    cloud(340, 90, 1);
    cloud(660, 60, 0.8);
    cloud(940, 110, 1.1);

    function hill(base, amp, phase, color) {
      g.fillStyle = color;
      g.beginPath();
      g.moveTo(EXT.left, World.groundY);
      for (var x = EXT.left; x <= EXT.right; x += 20) {
        var y = base - Math.sin(phase + x / World.width * Math.PI * 2) * amp;
        g.lineTo(x, y);
      }
      g.lineTo(EXT.right, World.groundY);
      g.closePath();
      g.fill();
    }
    hill(400, 46, 0.8, '#b9cfa2');
    hill(440, 34, 2.4, '#9dbd85');
    hill(478, 24, 4.6, '#84a869');

    function pine(x, baseY, h) {
      g.fillStyle = '#5f8752';
      g.beginPath();
      g.moveTo(x, baseY - h);
      g.lineTo(x + h * 0.32, baseY);
      g.lineTo(x - h * 0.32, baseY);
      g.closePath();
      g.fill();
      g.fillStyle = '#6d5c44';
      g.fillRect(x - 2.5, baseY - 6, 5, 8);
    }
    function oak(x, baseY, r) {
      g.fillStyle = '#6f9a58';
      g.beginPath();
      g.arc(x, baseY - r, r, 0, Math.PI * 2);
      g.arc(x - r * 0.7, baseY - r * 0.7, r * 0.7, 0, Math.PI * 2);
      g.arc(x + r * 0.7, baseY - r * 0.7, r * 0.7, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#6d5c44';
      g.fillRect(x - 3, baseY - 10, 6, 12);
    }
    pine(-140, 498, 50);
    pine(-90, 502, 38);
    oak(-250, 502, 24);
    pine(40, 496, 54);
    pine(84, 500, 40);
    oak(300, 502, 26);
    oak(352, 506, 20);
    pine(520, 498, 46);
    oak(1075, 500, 24);
    pine(1030, 504, 36);
    pine(1230, 500, 46);
    oak(1400, 498, 28);
    pine(1690, 502, 40);
    oak(1930, 500, 26);
    pine(2060, 504, 34);

    g.fillStyle = '#6f9450';
    g.fillRect(EXT.left, World.groundY, EXT.right - EXT.left, EXT.bottom - World.groundY);
    g.fillStyle = '#5d7f44';
    g.fillRect(EXT.left, World.groundY + 26, EXT.right - EXT.left, EXT.bottom - World.groundY - 26);

    g.strokeStyle = 'rgba(255,255,255,0.35)';
    g.lineWidth = 2;
    if (typeof g.setLineDash === 'function') g.setLineDash([9, 7]);
    g.beginPath();
    g.moveTo(EXT.left, World.groundY);
    g.lineTo(EXT.right, World.groundY);
    g.stroke();
    if (typeof g.setLineDash === 'function') g.setLineDash([]);

    g.strokeStyle = 'rgba(70, 110, 50, 0.8)';
    g.lineWidth = 1.6;
    for (i = 0; i < 280; i++) {
      var gx = EXT.left + rnd() * (EXT.right - EXT.left);
      var gy = World.groundY + 4 + rnd() * 84;
      var lean = (rnd() - 0.5) * 7;
      g.beginPath();
      g.moveTo(gx, gy);
      g.quadraticCurveTo(gx + lean * 0.5, gy - 5, gx + lean, gy - 10 - rnd() * 5);
      g.stroke();
    }

    g.strokeStyle = 'rgba(255,255,255,0.06)';
    g.lineWidth = 1;
    for (i = 0; i < 320; i++) {
      var fx = EXT.left + rnd() * (EXT.right - EXT.left);
      var fy = EXT.top + rnd() * (EXT.bottom - EXT.top);
      g.beginPath();
      g.moveTo(fx, fy);
      g.lineTo(fx + (rnd() - 0.5) * 14, fy + (rnd() - 0.5) * 6);
      g.stroke();
    }

    return canvas;
  }

  function rr(g, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    g.beginPath();
    g.moveTo(x + r, y);
    g.lineTo(x + w - r, y);
    g.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
    g.lineTo(x + w, y + h - r);
    g.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
    g.lineTo(x + r, y + h);
    g.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
    g.lineTo(x, y + r);
    g.arc(x + r, y + r, r, Math.PI, Math.PI * 1.5);
    g.closePath();
  }

  function drawStitched(g, x, y, w, h, r) {
    g.strokeStyle = 'rgba(61, 51, 39, 0.55)';
    g.lineWidth = 1.6;
    if (typeof g.setLineDash === 'function') g.setLineDash([4, 3]);
    rr(g, x + 2, y + 2, w - 4, h - 4, Math.max(1, r - 1));
    g.stroke();
    if (typeof g.setLineDash === 'function') g.setLineDash([]);
  }

  function drawTimber(g, x, y, w, h) {
    var grad = g.createLinearGradient(0, y, 0, y + h);
    grad.addColorStop(0, '#d29a58');
    grad.addColorStop(1, '#b07a3c');
    g.fillStyle = grad;
    rr(g, x, y, w, h, 4);
    g.fill();
    g.save();
    rr(g, x, y, w, h, 4);
    g.clip();
    g.strokeStyle = 'rgba(122, 82, 40, 0.5)';
    g.lineWidth = 1.2;
    var horizontal = w >= h;
    var n = Math.max(2, Math.floor((horizontal ? h : w) / 9));
    for (var i = 1; i < n; i++) {
      g.beginPath();
      if (horizontal) {
        var ly = y + (h / n) * i;
        g.moveTo(x + 2, ly);
        g.bezierCurveTo(x + w * 0.3, ly - 1.5, x + w * 0.7, ly + 1.5, x + w - 2, ly);
      } else {
        var lx = x + (w / n) * i;
        g.moveTo(lx, y + 2);
        g.bezierCurveTo(lx - 1.5, y + h * 0.3, lx + 1.5, y + h * 0.7, lx, y + h - 2);
      }
      g.stroke();
    }
    g.fillStyle = 'rgba(90, 60, 30, 0.55)';
    g.beginPath();
    g.arc(x + 6, y + 6, 1.6, 0, Math.PI * 2);
    g.arc(x + w - 6, y + h - 6, 1.6, 0, Math.PI * 2);
    g.fill();
    g.restore();
    g.strokeStyle = '#7a5228';
    g.lineWidth = 2;
    rr(g, x, y, w, h, 4);
    g.stroke();
    drawStitched(g, x, y, w, h, 4);
  }

  function drawStone(g, x, y, w, h) {
    var grad = g.createLinearGradient(0, y, 0, y + h);
    grad.addColorStop(0, '#adb0b8');
    grad.addColorStop(1, '#8e9099');
    g.fillStyle = grad;
    rr(g, x, y, w, h, 3);
    g.fill();
    g.save();
    rr(g, x, y, w, h, 3);
    g.clip();
    g.strokeStyle = 'rgba(90, 92, 102, 0.75)';
    g.lineWidth = 1.4;
    var course = 15;
    for (var cy = y + course; cy < y + h - 2; cy += course) {
      g.beginPath();
      g.moveTo(x + 1, cy);
      g.lineTo(x + w - 1, cy);
      g.stroke();
    }
    var row = 0;
    for (cy = y; cy < y + h - 2; cy += course) {
      var offset = (row % 2) ? 6 : 0;
      for (var cx = x + offset + 11; cx < x + w - 3; cx += 22) {
        g.beginPath();
        g.moveTo(cx, cy + 1);
        g.lineTo(cx, Math.min(cy + course, y + h - 1));
        g.stroke();
      }
      row++;
    }
    g.strokeStyle = 'rgba(255,255,255,0.25)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(x + 2, y + 2);
    g.lineTo(x + w - 2, y + 2);
    g.stroke();
    g.restore();
    g.strokeStyle = '#6b6d76';
    g.lineWidth = 2;
    rr(g, x, y, w, h, 3);
    g.stroke();
    drawStitched(g, x, y, w, h, 3);
  }

  function drawGlass(g, x, y, w, h) {
    g.fillStyle = 'rgba(207, 236, 242, 0.55)';
    rr(g, x, y, w, h, 3);
    g.fill();
    g.save();
    rr(g, x, y, w, h, 3);
    g.clip();
    g.strokeStyle = 'rgba(255,255,255,0.75)';
    g.lineWidth = 2.2;
    for (var i = -1; i < 3; i++) {
      g.beginPath();
      g.moveTo(x + w * 0.25 * i - 4, y + h + 2);
      g.lineTo(x + w * 0.25 * i + h * 0.4 + 4, y - 2);
      g.stroke();
    }
    g.restore();
    g.strokeStyle = '#8fb9c4';
    g.lineWidth = 2;
    rr(g, x, y, w, h, 3);
    g.stroke();
    drawStitched(g, x, y, w, h, 3);
  }

  function drawPowder(g, x, y, w, h) {
    var grad = g.createLinearGradient(0, y, 0, y + h);
    grad.addColorStop(0, '#8a5a3a');
    grad.addColorStop(1, '#6b4227');
    g.fillStyle = grad;
    rr(g, x, y, w, h, 6);
    g.fill();
    g.strokeStyle = '#4a2c17';
    g.lineWidth = 1.4;
    for (var i = 1; i < 4; i++) {
      var sx = x + (w / 4) * i;
      g.beginPath();
      g.moveTo(sx, y + 2);
      g.lineTo(sx, y + h - 2);
      g.stroke();
    }
    g.fillStyle = '#3f3f46';
    g.fillRect(x - 1, y + h * 0.22, w + 2, 4);
    g.fillRect(x - 1, y + h * 0.66, w + 2, 4);
    g.fillStyle = '#f2e8d5';
    g.font = 'bold ' + Math.round(h * 0.42) + 'px Georgia, serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('\u2738', x + w / 2, y + h / 2 + 1);
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    g.strokeStyle = '#4a2c17';
    g.lineWidth = 2;
    rr(g, x, y, w, h, 6);
    g.stroke();
    drawStitched(g, x, y, w, h, 6);
  }

  function drawCracks(g, body, x, y, w, h) {
    var ratio = body.maxHp > 0 ? body.hp / body.maxHp : 1;
    if (ratio > 0.66) return;
    var tier = ratio > 0.33 ? 1 : 2;
    var gen = seeded(hashSeed(body.id));
    g.strokeStyle = 'rgba(40, 30, 22, 0.6)';
    g.lineWidth = 1.4;
    for (var c = 0; c < tier * 2; c++) {
      var cx = x + w * (0.2 + gen() * 0.6);
      var cy = y + h * (0.2 + gen() * 0.6);
      g.beginPath();
      g.moveTo(cx, cy);
      var segs = 2 + Math.floor(gen() * 2);
      for (var s = 0; s < segs; s++) {
        cx += (gen() - 0.5) * w * 0.4;
        cy += (gen() - 0.5) * h * 0.4;
        g.lineTo(Math.max(x + 1, Math.min(x + w - 1, cx)), Math.max(y + 1, Math.min(y + h - 1, cy)));
      }
      g.stroke();
    }
  }

  function drawCrown(g, body) {
    var x = body.x - body.hw;
    var y = body.y - body.hh;
    var w = body.hw * 2;
    var h = body.hh * 2;
    var grad = g.createLinearGradient(0, y, 0, y + h);
    grad.addColorStop(0, '#f6d867');
    grad.addColorStop(0.5, '#e8c34a');
    grad.addColorStop(1, '#c79a2a');
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(x, y + h);
    g.lineTo(x, y + h * 0.35);
    g.lineTo(x + w * 0.2, y + h * 0.65);
    g.lineTo(x + w * 0.38, y);
    g.lineTo(x + w * 0.55, y + h * 0.6);
    g.lineTo(x + w * 0.72, y);
    g.lineTo(x + w * 0.88, y + h * 0.62);
    g.lineTo(x + w, y + h * 0.3);
    g.lineTo(x + w, y + h);
    g.closePath();
    g.fill();
    g.strokeStyle = '#a8821f';
    g.lineWidth = 2;
    g.stroke();
    var jewels = ['#e85d4a', '#5a9bd5', '#68b06a'];
    for (var i = 0; i < 3; i++) {
      g.fillStyle = jewels[i];
      g.beginPath();
      g.arc(x + w * (0.3 + i * 0.2), y + h * 0.78, 2.6, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = 'rgba(255,255,255,0.5)';
    g.beginPath();
    g.arc(x + w * 0.38, y + h * 0.18, 1.8, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(61, 51, 39, 0.5)';
    g.lineWidth = 1.4;
    if (typeof g.setLineDash === 'function') g.setLineDash([3, 3]);
    g.stroke();
    if (typeof g.setLineDash === 'function') g.setLineDash([]);
  }

  function drawCatapult(g, armAngle) {
    var px = Sling.x;
    var py = Sling.y;

    g.fillStyle = '#4a3a28';
    g.beginPath();
    g.arc(146, 504, 15, 0, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.arc(214, 504, 15, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#7a5c3a';
    g.beginPath();
    g.arc(146, 504, 8, 0, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.arc(214, 504, 8, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#3a2c1e';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(146, 504, 15, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.arc(214, 504, 15, 0, Math.PI * 2);
    g.stroke();

    var base = g.createLinearGradient(0, 482, 0, 502);
    base.addColorStop(0, '#a3764a');
    base.addColorStop(1, '#7a5c3a');
    g.fillStyle = base;
    rr(g, 130, 484, 100, 20, 5);
    g.fill();
    g.strokeStyle = '#4a3a28';
    g.lineWidth = 2;
    rr(g, 130, 484, 100, 20, 5);
    g.stroke();

    g.strokeStyle = '#5d4630';
    g.lineWidth = 7;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(158, 490);
    g.lineTo(px, py + 4);
    g.moveTo(202, 490);
    g.lineTo(px, py + 4);
    g.stroke();

    var tipX = px + Math.cos(armAngle) * 74;
    var tipY = py + Math.sin(armAngle) * 74;
    var armGrad = g.createLinearGradient(px, py, tipX, tipY);
    armGrad.addColorStop(0, '#8a6a44');
    armGrad.addColorStop(1, '#6d5233');
    g.strokeStyle = armGrad;
    g.lineWidth = 8;
    g.beginPath();
    g.moveTo(px, py);
    g.lineTo(tipX, tipY);
    g.stroke();
    g.fillStyle = '#5d4630';
    g.beginPath();
    g.arc(tipX, tipY, 6, 0, Math.PI * 2);
    g.fill();

    g.fillStyle = '#3d3327';
    g.beginPath();
    g.arc(px, py, 5.5, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#8d8d95';
    g.beginPath();
    g.arc(px - 1.5, py - 1.5, 2, 0, Math.PI * 2);
    g.fill();
    g.lineCap = 'butt';
  }

  function drawBoulder(g, x, y, r, spin) {
    var a0 = spin || 0;      // the stitching turns as the boulder rolls; the shine stays put
    var grad = g.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.2, x, y, r);
    grad.addColorStop(0, '#9aa0ad');
    grad.addColorStop(0.6, '#757b88');
    grad.addColorStop(1, '#565c68');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(40, 44, 52, 0.7)';
    g.lineWidth = 1.6;
    if (typeof g.setLineDash === 'function') g.setLineDash([3, 3]);
    g.beginPath();
    g.arc(x, y, r * 0.62, a0 + 0.4, a0 + Math.PI - 0.4);
    g.stroke();
    g.beginPath();
    g.arc(x, y, r * 0.62, a0 + Math.PI + 0.4, a0 + Math.PI * 2 - 0.4);
    g.stroke();
    if (typeof g.setLineDash === 'function') g.setLineDash([]);
    g.strokeStyle = 'rgba(255,255,255,0.4)';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(x - r * 0.25, y - r * 0.3, r * 0.5, Math.PI * 1.05, Math.PI * 1.55);
    g.stroke();
  }

  function armAngleNow() {
    var rest = 2.35;
    var fired = -0.65;
    if (ui.armSwing > 0) {
      var phase = 1 - ui.armSwing;
      return rest + (fired - rest) * Math.sin(Math.min(phase * Math.PI, Math.PI));
    }
    var pull = world.drag.isActive() ? world.drag.getPull() : currentAimPull();
    var mag = Math.hypot(pull.x, pull.y);
    if (world.state === 'READY' && mag > Core.Defaults.minPull) {
      return rest + (fired - rest) * 0.22 * (mag / Core.Defaults.maxPull);
    }
    return rest;
  }

  function render() {
    if (!ctx) return;
    if (!backdropCache) backdropCache = buildBackdrop();
    ctx.save();
    applyCamera();
    if (backdropCache) {
      ctx.drawImage(backdropCache, EXT.left, EXT.top);
    } else {
      fillFlatBackdrop();
    }

    ctx.save();
    if (ui.shake > 0 && !ui.reducedMotion) {
      ctx.translate((rnd() - 0.5) * 2 * ui.shake, (rnd() - 0.5) * 2 * ui.shake);
    }

    var cloudX = ((ui.time * 14) % (World.width + 240)) - 120;
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.beginPath();
    ctx.arc(cloudX, 70, 18, 0, Math.PI * 2);
    ctx.arc(cloudX + 20, 63, 14, 0, Math.PI * 2);
    ctx.arc(cloudX + 40, 70, 16, 0, Math.PI * 2);
    ctx.fill();

    var armAngle = armAngleNow();
    var squash = catapultSquash();
    if (squash !== 1) {                     // after an own goal the catapult is squashed flat
      ctx.save();
      ctx.translate(Sling.x, World.groundY);
      ctx.scale(1 + (1 - squash) * 0.5, squash);
      ctx.translate(-Sling.x, -World.groundY);
      drawCatapult(ctx, armAngle);
      ctx.restore();
    } else {
      drawCatapult(ctx, armAngle);
    }

    var bodies = world.bodies;
    var i, body;
    for (i = 0; i < bodies.length; i++) {
      body = bodies[i];
      if (!body.alive || body.isProjectile) continue;
      // Blocks now tip and spin, so each one is drawn in its own turned frame around its centre.
      var bw = body.hw * 2;
      var bh = body.hh * 2;
      var bx = -body.hw;
      var by = -body.hh;
      ctx.save();
      ctx.translate(body.x, body.y);
      if (body.angle) ctx.rotate(body.angle);
      if (body.material === 'crown') drawCrown(ctx, { x: 0, y: 0, hw: body.hw, hh: body.hh, id: body.id, hp: body.hp, maxHp: body.maxHp });
      else if (body.material === 'timber') drawTimber(ctx, bx, by, bw, bh);
      else if (body.material === 'stone') drawStone(ctx, bx, by, bw, bh);
      else if (body.material === 'glass') drawGlass(ctx, bx, by, bw, bh);
      else if (body.material === 'powder') drawPowder(ctx, bx, by, bw, bh);
      else if (body.material === 'guard') drawGuard(ctx, body);
      else {
        ctx.fillStyle = '#8d8d8d';
        ctx.fillRect(bx, by, bw, bh);
      }
      if (body.material !== 'crown' && body.material !== 'guard') drawCracks(ctx, body, bx, by, bw, bh);
      ctx.restore();
    }

    var proj = world.projectile;
    var boulderX = proj.x;
    var boulderY = proj.y;
    var pullNow = null;
    if (world.state === 'READY') {
      pullNow = world.drag.isActive() ? world.drag.getPull() : currentAimPull();
      boulderX = Sling.x + pullNow.x;
      boulderY = Sling.y + pullNow.y;
    }

    if (world.state === 'READY' && !funBusy() && pullNow && Math.hypot(pullNow.x, pullNow.y) >= Core.Defaults.minPull) {
      var points = predictor.predict(pullNow, 110);
      for (i = 0; i < points.length; i += 5) {
        var fade = 1 - i / points.length;
        ctx.fillStyle = 'rgba(255, 250, 235, ' + (0.28 + fade * 0.55).toFixed(2) + ')';
        ctx.beginPath();
        ctx.arc(points[i].x, points[i].y, 2.4 + fade * 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    for (i = 0; i < ui.trail.length; i++) {
      var t = ui.trail[i];
      var tAlpha = (i / ui.trail.length) * 0.35;
      ctx.fillStyle = 'rgba(120, 126, 138, ' + tAlpha.toFixed(2) + ')';
      ctx.beginPath();
      ctx.arc(t.x, t.y, 4 + (i / ui.trail.length) * 5, 0, Math.PI * 2);
      ctx.fill();
    }

    var tipX = Sling.x + Math.cos(armAngle) * 74;
    var tipY = Sling.y + Math.sin(armAngle) * 74;
    if (world.state === 'READY' && proj.alive && !neighbourHolding()) {
      ctx.strokeStyle = '#4a3a28';
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(boulderX - 6, boulderY);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(boulderX + 6, boulderY + 4);
      ctx.stroke();
      ctx.lineCap = 'butt';
      // The next boulder drops gently into the catapult over 0.5 s instead of appearing at once
      // (the owner's live test, 18 Dec 2026: "the reset to the starting point ... is too brisk").
      if (ui.reload > 0) {
        var u = 1 - ui.reload, e2 = 1 - (1 - u) * (1 - u);
        ctx.globalAlpha = Math.min(1, u * 2);
        drawBoulder(ctx, boulderX, boulderY - 70 * (1 - e2), proj.radius);
        ctx.globalAlpha = 1;
      } else {
        drawBoulder(ctx, boulderX, boulderY, proj.radius);
      }
    } else if (proj.alive && world.state !== 'READY') {
      if (ui.bandSnap > 0) {
        ctx.strokeStyle = 'rgba(74, 58, 40, ' + (ui.bandSnap * 0.8).toFixed(2) + ')';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(tipX, tipY);
        ctx.lineTo(tipX + Math.cos(armAngle) * 30 * ui.bandSnap, tipY + Math.sin(armAngle) * 30 * ui.bandSnap);
        ctx.stroke();
      }
      drawBoulder(ctx, boulderX, boulderY, proj.radius, proj.angle);
    }

    drawFunWorld();
    for (i = 0; i < ui.particles.length; i++) {
      drawParticle(ui.particles[i]);
    }

    ctx.textAlign = 'center';
    for (i = 0; i < ui.floats.length; i++) {
      var f = ui.floats[i];
      var fAlpha = Math.max(0, 1 - f.age / 1.3);
      ctx.globalAlpha = fAlpha;
      ctx.font = (f.big ? 'bold 26px' : 'bold 17px') + ' Georgia, serif';
      ctx.strokeStyle = 'rgba(61, 51, 39, 0.85)';
      ctx.lineWidth = 3;
      ctx.strokeText(f.text, f.x, f.y - f.age * 46);
      ctx.fillStyle = f.big ? '#ffd76a' : '#fff7e0';
      ctx.fillText(f.text, f.x, f.y - f.age * 46);
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = 'left';

    if (ui.flash > 0) {
      var v = visibleRect();
      ctx.fillStyle = 'rgba(255, 240, 200, ' + (ui.flash * 0.35).toFixed(2) + ')';
      ctx.fillRect(v.x - 4, v.y - 4, v.w + 8, v.h + 8);
    }

    if (ui.banner) {
      var bAlpha = ui.banner.age < 0.3 ? ui.banner.age / 0.3
        : (ui.banner.age > 1.8 ? Math.max(0, 1 - (ui.banner.age - 1.8) / 0.6) : 1);
      ctx.globalAlpha = bAlpha * 0.92;
      ctx.fillStyle = 'rgba(61, 51, 39, 0.85)';
      rr(ctx, World.width / 2 - 190, 26, 380, 52, 12);
      ctx.fill();
      ctx.strokeStyle = 'rgba(243, 234, 215, 0.8)';
      ctx.lineWidth = 2;
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([6, 5]);
      rr(ctx, World.width / 2 - 184, 32, 368, 40, 9);
      ctx.stroke();
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
      ctx.fillStyle = '#f3ead7';
      ctx.font = 'bold 20px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.fillText(ui.banner.text, World.width / 2, 59);
      ctx.globalAlpha = 1;
      ctx.textAlign = 'left';
    }

    ctx.restore();

    if (ui.hitboxes) {
      ctx.strokeStyle = 'rgba(255, 60, 60, 0.9)';
      ctx.lineWidth = 1;
      for (i = 0; i < bodies.length; i++) {
        body = bodies[i];
        if (!body.alive) continue;
        if (body.isProjectile) {
          ctx.beginPath();
          ctx.arc(body.x, body.y, body.radius, 0, Math.PI * 2);
          ctx.stroke();
        } else {
          ctx.save();
          ctx.translate(body.x, body.y);
          if (body.angle) ctx.rotate(body.angle);
          ctx.strokeRect(-body.hw, -body.hh, body.hw * 2, body.hh * 2);
          ctx.restore();
        }
      }
    }

    ctx.restore();
  }

  function renderOverlays() {
    if (!ctx) return;
    drawRoundOverlays();
    if (!ui.paused) drawStamp();
    if (ui.fade) {
      var a = ui.fade.phase === 'out' ? ui.fade.t / FADE_OUT : 1 - ui.fade.t / FADE_IN;
      ctx.fillStyle = 'rgba(40, 32, 20, ' + Math.max(0, Math.min(1, a)).toFixed(3) + ')';
      ctx.fillRect(0, 0, World.width, World.height);
    }
  }
  function drawRoundOverlays() {
    if (ui.paused) {
      ctx.fillStyle = 'rgba(40, 32, 20, 0.45)';
      ctx.fillRect(0, 0, World.width, World.height);
      ctx.fillStyle = 'rgba(61, 51, 39, 0.92)';
      rr(ctx, World.width / 2 - 170, World.height / 2 - 46, 340, 92, 14);
      ctx.fill();
      ctx.strokeStyle = 'rgba(243, 234, 215, 0.8)';
      ctx.lineWidth = 2;
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([6, 5]);
      rr(ctx, World.width / 2 - 163, World.height / 2 - 39, 326, 78, 10);
      ctx.stroke();
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
      ctx.fillStyle = '#f3ead7';
      ctx.textAlign = 'center';
      ctx.font = 'bold 26px Georgia, serif';
      ctx.fillText('Paused', World.width / 2, World.height / 2 - 6);
      ctx.font = '15px Georgia, serif';
      ctx.fillText('Press Resume to continue', World.width / 2, World.height / 2 + 22);
      ctx.textAlign = 'left';
    }

    if (roundOverActive() && !ui.paused && !ui.fade) {
      ctx.fillStyle = 'rgba(61, 51, 39, 0.92)';
      rr(ctx, World.width / 2 - 210, World.height - 78, 420, 54, 12);
      ctx.fill();
      ctx.strokeStyle = 'rgba(243, 234, 215, 0.8)';
      ctx.lineWidth = 2;
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([6, 5]);
      rr(ctx, World.width / 2 - 204, World.height - 72, 408, 42, 9);
      ctx.stroke();
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
      ctx.fillStyle = '#f3ead7';
      ctx.font = 'bold 19px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.fillText('Round over \u2014 tap to play again', World.width / 2, World.height - 45);
      ctx.textAlign = 'left';
    }
  }

  function drawParticle(p) {
    var alpha = Math.max(0, 1 - p.age / p.life);
    ctx.globalAlpha = alpha * 0.9;
    if (p.kind === 'chunk') {
      ctx.globalAlpha = Math.min(1, (p.life - p.age) / 0.4);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.strokeStyle = p.edge;
      ctx.lineWidth = 1.2;
      ctx.strokeRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    } else if (p.kind === 'sliver') {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = '#9a6a34';
      ctx.fillRect(-p.size, -1.5, p.size * 2, 3);
      ctx.restore();
    } else if (p.kind === 'shard') {
      ctx.fillStyle = '#d8eef3';
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - p.size);
      ctx.lineTo(p.x + p.size * 0.8, p.y + p.size);
      ctx.lineTo(p.x - p.size * 0.8, p.y + p.size * 0.6);
      ctx.closePath();
      ctx.fill();
    } else if (p.kind === 'dust') {
      ctx.fillStyle = '#b9b9c0';
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.kind === 'spark') {
      ctx.fillStyle = '#ffd76a';
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * 0.7, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.kind === 'ember') {
      ctx.fillStyle = alpha > 0.5 ? '#ff9d4a' : '#d05a2a';
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * 0.8, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.kind === 'confetti') {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color || '#e85d4a';
      ctx.fillRect(-p.size, -p.size * 0.55, p.size * 2, p.size * 1.1);
      ctx.restore();
    } else {
      ctx.fillStyle = 'rgba(96, 86, 76, 0.55)';
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (1 + p.age * 0.8), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function handleEvents(events) {
    for (var i = 0; i < events.length; i++) {
      var e = events[i];
      funEvent(e);
      if (e.type === 'launch') {
        ui.camSettled = false;
        ui.armSwing = 1;
        ui.bandSnap = 1;
        ui.trail.length = 0;
      } else if (e.type === 'hit') {
        ui.camSettled = true;
        spawnHitParticles(e.material, e.x, e.y, e.damage);
      } else if (e.type === 'destroy') {
        spawnBurst(e.material, e.x, e.y);
        spawnChunks(e);
        if (e.material === 'crown') {
          addFloat('+1000 CROWN!', e.x, e.y - 24, true);
          ui.shake = Math.max(ui.shake, 6);
        } else if (e.points > 0) {
          addFloat('+' + e.points, e.x, e.y - 20);
          ui.shake = Math.max(ui.shake, 2.5);
        }
      } else if (e.type === 'explode') {
        spawnExplosion(e.x, e.y);
        ui.shake = Math.max(ui.shake, 9);
        ui.flash = 1;
        playTone(70, 0.4, 'sawtooth', 0.09);
      } else if (e.type === 'ready') {
        // the next boulder drops into the catapult (unless the neighbour is still carrying it back)
        ui.reload = ui.reducedMotion || neighbourHolding() ? 0 : 1;
        if (!ui.neighbour) setStatus('Ready to aim.');
      } else if (e.type === 'win') {
        onWin(e);
      } else if (e.type === 'lose') {
        ui.pendingResult = { won: false, score: e.score, age: 0, delay: 2.6, reason: e.reason };
      } else if (e.type === 'reset') {
        ui.particles.length = 0;
        ui.floats.length = 0;
        ui.trail.length = 0;
        ui.shake = 0;
        ui.flash = 0;
        ui.armSwing = 0;
        ui.bandSnap = 0;
        ui.reload = 0;
        ui.pendingResult = null;
        ui.banner = {
          text: 'Level ' + (e.level + 1) + ' \u00B7 ' + Core.Levels[e.level].name,
          age: 0
        };
      }
    }
  }

  function onWin(e) {
    var result = storage.complete(world.level, e.score);
    if (result && result.state) {
      ui.unlocked = result.state.unlocked;
      ui.bests = result.state.bests;
      ui.best = currentBest();
    }
    ui.savingAvailable = storage.available && !storage.lastError;
    updateSaveStatus();
    buildLevelSelect();
    var crown = world.crown;
    spawnConfetti(crown ? crown.x : World.width / 2, crown ? crown.y : 200);
    setStatus('Castle taken!');
    ui.pendingResult = { won: true, score: e.score, age: 0, delay: 2.6 };   // after the pieces settle
  }

  // ---------------------------------------------------------------------------------------------
  // Fun pass: sound and music, feel (dust, shake, slow motion), felt guards with faces, the own
  // goal and the angry neighbour. Everything here only reacts to the core's events and state, so
  // the physics stays deterministic and testable on its own.
  // ---------------------------------------------------------------------------------------------

  // ----- Sound: everything is made in code with the Web Audio API, so there are no sound files.
  var sfxBus = null, musicBus = null, noiseBuf = null;
  function audioBuses() {
    var ac = ensureAudio();
    if (!ac) return null;
    if (!sfxBus) {
      try {
        sfxBus = ac.createGain(); sfxBus.gain.value = 0.9; sfxBus.connect(ac.destination);
        musicBus = ac.createGain(); musicBus.gain.value = 0.0; musicBus.connect(ac.destination);
        noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
        var d = noiseBuf.getChannelData(0);
        for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      } catch (e) { sfxBus = null; return null; }
    }
    if (ac.state === 'suspended' && typeof ac.resume === 'function') { try { ac.resume(); } catch (e) {} }
    return ac;
  }
  var sfxBudget = 0;
  function sfxAllowed() {
    if (ui.muted) return null;
    if (sfxBudget > 10) return null;          // never pile up dozens of sounds in one moment
    var ac = audioBuses();
    if (!ac || !sfxBus) return null;
    sfxBudget += 1;
    return ac;
  }
  function env(g, t, peak, attack, dur) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  }
  // A burst of hiss through a filter: knocks, crashes, whooshes, dust.
  function noiseHit(ac, o) {
    try {
      var t = ac.currentTime + (o.delay || 0);
      var src = ac.createBufferSource(); src.buffer = noiseBuf;
      var f = ac.createBiquadFilter(); f.type = o.type || 'bandpass';
      f.frequency.setValueAtTime(o.freq, t);
      if (o.to) f.frequency.exponentialRampToValueAtTime(o.to, t + o.dur);
      f.Q.value = o.q || 1;
      var g = ac.createGain(); env(g, t, o.gain, o.attack || 0.004, o.dur);
      src.connect(f); f.connect(g); g.connect(o.bus || sfxBus);
      src.start(t, Math.random() * 0.5); src.stop(t + o.dur + 0.05);
    } catch (e) {}
  }
  // A pitched note that can slide: thuds, pings, voices, music.
  function note(ac, o) {
    try {
      var t = ac.currentTime + (o.delay || 0);
      var osc = ac.createOscillator(); osc.type = o.wave || 'sine';
      osc.frequency.setValueAtTime(o.freq, t);
      if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + (o.slide || o.dur));
      var g = ac.createGain(); env(g, t, o.gain, o.attack || 0.005, o.dur);
      var last = osc;
      if (o.lowpass) {
        var f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = o.lowpass;
        if (o.wah) { f.frequency.setValueAtTime(o.lowpass * 0.4, t); f.frequency.linearRampToValueAtTime(o.lowpass, t + o.dur * 0.35); }
        osc.connect(f); last = f;
      }
      if (o.vibrato) {
        var lfo = ac.createOscillator(); lfo.frequency.value = o.vibrato;
        var lg = ac.createGain(); lg.gain.value = o.freq * 0.03;
        lfo.connect(lg); lg.connect(osc.frequency); lfo.start(t); lfo.stop(t + o.dur + 0.05);
      }
      last.connect(g); g.connect(o.bus || sfxBus);
      osc.start(t); osc.stop(t + o.dur + 0.05);
    } catch (e) {}
  }

  // One knock per material. strength runs from 0 (a tap) to 1 (a full-power smash).
  function soundHit(material, strength) {
    var ac = sfxAllowed();
    if (!ac) return;
    var s = Math.max(0.15, Math.min(1, strength));
    if (material === 'glass') {
      noiseHit(ac, { type: 'highpass', freq: 3500, dur: 0.12 + s * 0.1, gain: 0.12 * s });
      for (var i = 0; i < 2 + Math.round(s * 3); i++) {
        note(ac, { freq: 2200 + Math.random() * 2600, dur: 0.08 + Math.random() * 0.12, gain: 0.05 * s, delay: i * 0.025 });
      }
    } else if (material === 'stone') {
      note(ac, { freq: 95, to: 42, dur: 0.3, gain: 0.35 * s });
      noiseHit(ac, { type: 'lowpass', freq: 500, dur: 0.22, gain: 0.25 * s });
    } else if (material === 'guard') {
      note(ac, { freq: 320, to: 620, slide: 0.07, dur: 0.18, gain: 0.12 * s, wave: 'triangle' });
      note(ac, { freq: 190, to: 120, dur: 0.22, gain: 0.08 * s, wave: 'sawtooth', lowpass: 900, delay: 0.05 });
    } else if (material === 'crown') {
      note(ac, { freq: 1320, dur: 0.5, gain: 0.07 * s });
      note(ac, { freq: 1980, dur: 0.4, gain: 0.04 * s, delay: 0.01 });
    } else if (material === 'boulder' || material === 'ground') {
      note(ac, { freq: 70, to: 38, dur: 0.22, gain: 0.3 * s });
      noiseHit(ac, { type: 'lowpass', freq: 300, dur: 0.15, gain: 0.12 * s });
    } else if (material === 'powder') {
      note(ac, { freq: 130, to: 80, dur: 0.12, gain: 0.18 * s, wave: 'triangle' });
    } else {                                   // timber
      note(ac, { freq: 180 + Math.random() * 40, to: 90, dur: 0.14, gain: 0.22 * s, wave: 'triangle' });
      noiseHit(ac, { freq: 1100, q: 3, dur: 0.07, gain: 0.16 * s });
    }
  }
  function soundBreak(material) {
    var ac = sfxAllowed();
    if (!ac) return;
    if (material === 'glass') {
      noiseHit(ac, { type: 'highpass', freq: 2500, dur: 0.5, gain: 0.2 });
      for (var i = 0; i < 9; i++) note(ac, { freq: 1800 + Math.random() * 3800, dur: 0.1 + Math.random() * 0.25, gain: 0.05, delay: Math.random() * 0.25 });
    } else if (material === 'stone') {
      noiseHit(ac, { type: 'lowpass', freq: 900, to: 150, dur: 0.6, gain: 0.35 });
      note(ac, { freq: 60, to: 35, dur: 0.5, gain: 0.35 });
    } else if (material === 'guard') {
      note(ac, { freq: 520, to: 180, dur: 0.45, gain: 0.12, wave: 'square', lowpass: 1400 });   // a squeaky "ooooh"
      note(ac, { freq: 900, to: 1800, dur: 0.15, gain: 0.05, delay: 0.4 });                  // and a pop
    } else if (material === 'crown') {
      for (var j = 0; j < 4; j++) note(ac, { freq: [1047, 1319, 1568, 2093][j], dur: 0.35, gain: 0.06, delay: j * 0.07 });
    } else {
      noiseHit(ac, { freq: 700, q: 2, dur: 0.25, gain: 0.25 });                                  // splintering wood
      note(ac, { freq: 140, to: 70, dur: 0.25, gain: 0.25, wave: 'triangle' });
      noiseHit(ac, { freq: 2600, q: 6, dur: 0.06, gain: 0.08, delay: 0.05 });
    }
  }
  function soundCreak() {
    var ac = sfxAllowed();
    if (!ac) return;
    note(ac, { freq: 70 + Math.random() * 40, to: 120 + Math.random() * 60, dur: 0.55, gain: 0.06, wave: 'sawtooth', lowpass: 700, vibrato: 13, attack: 0.08 });
  }
  function soundBigCrash() {
    var ac = sfxAllowed();
    if (!ac) return;
    noiseHit(ac, { type: 'lowpass', freq: 2400, to: 160, dur: 1.1, gain: 0.4, attack: 0.01 });
    note(ac, { freq: 55, to: 30, dur: 0.9, gain: 0.4 });
  }
  function soundWhoosh() {
    var ac = sfxAllowed();
    if (!ac) return;
    noiseHit(ac, { freq: 400, to: 1600, q: 1.5, dur: 0.35, gain: 0.18, attack: 0.05 });
    note(ac, { freq: 120, to: 60, dur: 0.1, gain: 0.2, wave: 'triangle' });
  }
  function soundCheer() {
    var ac = sfxAllowed();
    if (!ac) return;
    for (var i = 0; i < 6; i++) noiseHit(ac, { freq: 700 + i * 260, q: 4, dur: 1.4, gain: 0.07, attack: 0.15, delay: i * 0.04 });
    note(ac, { freq: 1200, to: 2400, slide: 0.35, dur: 0.45, gain: 0.05, delay: 0.2 });       // a whistle
    note(ac, { freq: 2400, to: 1500, slide: 0.3, dur: 0.35, gain: 0.04, delay: 0.62 });
    [523, 659, 784, 1047].forEach(function (f, k) { note(ac, { freq: f, dur: 0.28, gain: 0.07, wave: 'triangle', delay: 0.05 + k * 0.11 }); });
  }
  function soundGroan() {
    var ac = sfxAllowed();
    if (!ac) return;
    note(ac, { freq: 240, to: 150, dur: 1.1, gain: 0.08, wave: 'sawtooth', lowpass: 900, vibrato: 5, attack: 0.1 });
    note(ac, { freq: 300, to: 185, dur: 1.0, gain: 0.05, wave: 'sawtooth', lowpass: 800, vibrato: 6, attack: 0.12, delay: 0.05 });
  }
  function soundTrombone() {
    var ac = sfxAllowed();
    if (!ac) return;
    var notes = [233, 220, 208, 196];
    for (var i = 0; i < 4; i++) {
      note(ac, { freq: notes[i], dur: i < 3 ? 0.32 : 1.1, gain: 0.12, wave: 'sawtooth', lowpass: 1500, wah: true, vibrato: i === 3 ? 6 : 0, delay: i * 0.36, attack: 0.03 });
    }
  }
  function soundGrumble() {
    var ac = sfxAllowed();
    if (!ac) return;
    for (var i = 0; i < 7; i++) {
      var f = 110 + Math.random() * 70;
      note(ac, { freq: f, to: f * (0.8 + Math.random() * 0.4), dur: 0.13, gain: 0.1, wave: 'sawtooth', lowpass: 650, delay: i * 0.16, attack: 0.02 });
    }
  }
  function soundBonk() {
    var ac = sfxAllowed();
    if (!ac) return;
    note(ac, { freq: 600, to: 200, dur: 0.25, gain: 0.15, wave: 'square', lowpass: 1800 });
    note(ac, { freq: 1500, to: 900, dur: 0.6, gain: 0.04, vibrato: 9, delay: 0.15 });
  }

  // ----- Music: a short cheerful loop, played by a simple sequencer that schedules a little ahead.
  var MUSIC = {
    bpm: 132,
    // two-bar chords (root of the bass) and a jaunty tune, one entry per eighth note (0 = rest)
    bass: [131, 196, 131, 196, 175, 220, 175, 220, 196, 247, 196, 247, 131, 196, 131, 165],
    tune: [523, 0, 659, 784, 659, 0, 523, 587, 659, 0, 698, 659, 587, 0, 523, 0,
           698, 0, 880, 784, 698, 0, 659, 587, 523, 0, 659, 587, 523, 0, 0, 0,
           784, 0, 988, 880, 784, 0, 698, 659, 587, 0, 659, 698, 784, 0, 587, 0,
           659, 784, 659, 523, 587, 0, 494, 0, 523, 0, 0, 392, 523, 0, 0, 0]
  };
  var musicState = { on: false, step: 0, next: 0, timer: null };
  function musicWanted() {
    return !ui.musicMuted && !ui.paused && !(doc && doc.hidden) && !!audioCtx;
  }
  function musicTick() {
    var ac = audioCtx;
    if (!ac || !musicBus) return;
    var eighth = 60 / MUSIC.bpm / 2;
    if (musicState.next < ac.currentTime) musicState.next = ac.currentTime + 0.05;
    while (musicState.next < ac.currentTime + 0.25) {
      var i = musicState.step, t = musicState.next - ac.currentTime;
      var fq = MUSIC.tune[i % MUSIC.tune.length];
      if (fq) note(ac, { freq: fq, dur: eighth * 1.6, gain: 0.05, wave: 'triangle', delay: t, bus: musicBus });
      if (i % 2 === 0) {
        var b = MUSIC.bass[Math.floor(i / 4) % MUSIC.bass.length] || 131;
        note(ac, { freq: i % 4 === 0 ? b / 2 : b, dur: eighth * 1.2, gain: 0.08, wave: 'triangle', delay: t, bus: musicBus });
      }
      if (i % 2 === 1) noiseHit(ac, { type: 'highpass', freq: 7000, dur: 0.04, gain: 0.025, delay: t, bus: musicBus });
      if (i % 4 === 2) noiseHit(ac, { type: 'bandpass', freq: 1800, q: 1, dur: 0.08, gain: 0.035, delay: t, bus: musicBus });
      musicState.step = (i + 1) % MUSIC.tune.length;
      musicState.next += eighth;
    }
  }
  function updateMusic() {
    var want = musicWanted();
    if (want && !musicState.on) {
      if (!audioBuses() || !musicBus) return;
      musicState.on = true;
      try {
        musicBus.gain.cancelScheduledValues(audioCtx.currentTime);
        musicBus.gain.setTargetAtTime(0.8, audioCtx.currentTime, 0.4);
      } catch (e) {}
      musicState.next = 0;
      musicState.timer = global.setInterval(musicTick, 90);
    } else if (!want && musicState.on) {
      musicState.on = false;
      if (musicState.timer) global.clearInterval(musicState.timer);
      musicState.timer = null;
      try { musicBus.gain.setTargetAtTime(0.0001, audioCtx.currentTime, 0.08); } catch (e) {}
    }
  }
  // Browsers only allow sound after a tap or key press, so the first one switches it on.
  function unlockAudio() {
    if (!ui.muted || !ui.musicMuted) audioBuses();
    updateMusic();
  }

  // ----- Felt guards: who they are, how they look and what they say.
  var GUARD_LINES = ['Uh oh.', 'Is that a boulder?', 'Mum!', 'Not again!', 'Duck!', 'Hold the roof!', 'I\u2019m on my break!'];
  var OUCH_LINES = ['Ow!', 'Not the face!', 'Oof!', 'Me helmet!', 'Rude!', 'I quit!', 'Bonk!'];
  var NEIGHBOUR_LINES = ['Oi! This landed in my petunias!', 'Is this YOURS?!', 'Some of us are trying to sleep!',
    'Keep it down!', 'I\u2019m calling the council!', 'Wrong way, genius!'];
  function pick(list, seed) { return list[Math.abs(Math.floor(seed)) % list.length]; }

  function guardMood(body) {
    var p = world.projectile;
    var speed = Math.hypot(body.vx, body.vy);
    if (Math.abs(body.angle) > 0.4 || speed > 90 || Math.abs(body.av) > 2) return 'panic';
    if (world.state === 'FLYING' && p.alive && p.vx > 0 && Math.abs(p.x - body.x) < 420) return 'worried';
    if (body.hp < body.maxHp * 0.6) return 'grumpy';
    return 'calm';
  }
  function drawGuard(g, body) {
    var hw = body.hw, hh = body.hh;
    var seed = hashSeed(body.id) % 1000;
    var mood = guardMood(body);
    var t = ui.time;
    var bob = mood === 'panic' ? Math.sin(t * 30) * 0.06 : Math.sin(t * 2.4 + seed) * 0.03;
    g.save();
    g.scale(1 - bob * 0.5, 1 + bob);
    // body: a soft felt bean in a red tunic
    g.fillStyle = '#c8553d';
    rr(g, -hw, -hh * 0.55, hw * 2, hh * 1.55, hw * 0.7);
    g.fill();
    g.fillStyle = '#e9c9a6';                                  // face
    rr(g, -hw * 0.8, -hh * 0.75, hw * 1.6, hh * 0.95, hw * 0.6);
    g.fill();
    g.strokeStyle = 'rgba(60, 40, 30, 0.55)';
    g.lineWidth = 1.2;
    if (typeof g.setLineDash === 'function') g.setLineDash([2.5, 2.5]);
    rr(g, -hw + 2, -hh * 0.55 + 2, hw * 2 - 4, hh * 1.55 - 4, hw * 0.6);
    g.stroke();
    if (typeof g.setLineDash === 'function') g.setLineDash([]);
    // helmet with a plume
    g.fillStyle = '#a9afb8';
    g.beginPath();
    g.arc(0, -hh * 0.72, hw * 0.85, Math.PI, 0);
    g.closePath();
    g.fill();
    g.fillStyle = '#e8c34a';
    g.beginPath();
    g.ellipse(0, -hh * 0.72 - hw * 0.85, 3, 7 + Math.sin(t * 6 + seed) * 1.5, 0, 0, Math.PI * 2);
    g.fill();
    // eyes follow the boulder
    var p = world.projectile;
    var dx = p.x - body.x, dy = p.y - body.y;
    var ca = Math.cos(-body.angle), sa = Math.sin(-body.angle);
    var lx = dx * ca - dy * sa, ly = dx * sa + dy * ca;
    var d = Math.hypot(lx, ly) || 1;
    var ex = lx / d * 1.8, ey = ly / d * 1.8;
    var blink = (Math.floor(t * 10 + seed) % 37) === 0 && mood === 'calm';
    var eyeR = mood === 'panic' ? 5 : (mood === 'worried' ? 4.4 : 3.8);
    [-hw * 0.36, hw * 0.36].forEach(function (x0) {
      g.fillStyle = '#fffdf6';
      g.beginPath();
      if (blink) g.ellipse(x0, -hh * 0.3, eyeR, 0.8, 0, 0, Math.PI * 2);
      else g.arc(x0, -hh * 0.3, eyeR, 0, Math.PI * 2);
      g.fill();
      if (!blink) {
        g.fillStyle = '#2b2118';
        g.beginPath();
        g.arc(x0 + ex, -hh * 0.3 + ey, mood === 'panic' ? 1.6 : 2, 0, Math.PI * 2);
        g.fill();
      }
      // eyebrows say how they feel
      g.strokeStyle = '#4a3020';
      g.lineWidth = 1.8;
      g.beginPath();
      var up = mood === 'calm' ? 0 : (mood === 'grumpy' ? -2 : 3);
      var tilt = mood === 'grumpy' ? (x0 < 0 ? -2 : 2) : (mood === 'worried' || mood === 'panic' ? (x0 < 0 ? 2 : -2) : 0);
      g.moveTo(x0 - 4, -hh * 0.3 - eyeR - 2 - up + tilt);
      g.lineTo(x0 + 4, -hh * 0.3 - eyeR - 2 - up - tilt);
      g.stroke();
    });
    // mouth
    g.strokeStyle = '#5a2a1a';
    g.fillStyle = '#5a2a1a';
    g.lineWidth = 1.8;
    g.beginPath();
    if (mood === 'panic') { g.ellipse(0, -hh * 0.02, 3.5, 5, 0, 0, Math.PI * 2); g.fill(); }
    else if (mood === 'worried') { g.arc(0, -hh * 0.02, 2.4, 0, Math.PI * 2); g.fill(); }
    else if (mood === 'grumpy') { g.arc(0, hh * 0.08, 4, Math.PI * 1.15, Math.PI * 1.85); g.stroke(); }
    else { g.arc(0, -hh * 0.12, 4, Math.PI * 0.15, Math.PI * 0.85); g.stroke(); }
    if (mood === 'worried' || mood === 'panic') {             // a bead of sweat
      g.fillStyle = 'rgba(140, 200, 235, 0.9)';
      g.beginPath();
      g.ellipse(hw * 0.75, -hh * 0.45 + (t * 20 % 6), 1.8, 2.8, 0, 0, Math.PI * 2);
      g.fill();
    }
    if (body.hp < body.maxHp * 0.6) {                          // a sticking plaster
      g.save();
      g.translate(-hw * 0.45, -hh * 0.55);
      g.rotate(-0.5);
      g.fillStyle = '#f0d2a0';
      g.fillRect(-6, -2, 12, 4);
      g.restore();
    }
    g.restore();
  }

  // Speech bubbles drawn in the scene (guards and the neighbour).
  var bubbles = [];
  function say(text, x, y, who, life) {
    for (var i = bubbles.length - 1; i >= 0; i--) if (bubbles[i].who === who) bubbles.splice(i, 1);
    bubbles.push({ text: text, x: x, y: y, who: who, age: 0, life: life || 1.6 });
  }
  function drawBubble(b) {
    var a = Math.min(1, b.age / 0.12, (b.life - b.age) / 0.25);
    if (a <= 0) return;
    ctx.globalAlpha = a;
    ctx.font = 'bold 15px Georgia, serif';
    var w = Math.min(260, ctx.measureText(b.text).width + 22);
    var x = Math.max(8, Math.min(World.width - w - 8, b.x - w / 2)), y = b.y - 44;
    ctx.fillStyle = '#fffaf0';
    ctx.strokeStyle = '#4a3a28';
    ctx.lineWidth = 2;
    rr(ctx, x, y, w, 30, 10);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(b.x - 6, y + 29); ctx.lineTo(b.x, y + 40); ctx.lineTo(b.x + 7, y + 29);
    ctx.fillStyle = '#fffaf0';
    ctx.fill();
    ctx.fillStyle = '#3d3327';
    ctx.textAlign = 'center';
    ctx.fillText(b.text, x + w / 2, y + 20, w - 12);
    ctx.textAlign = 'left';
    ctx.globalAlpha = 1;
  }

  // ----- The angry neighbour (firing the wrong way) and the own goal.
  function neighbourHolding() { return !!(ui.neighbour && !ui.neighbour.tossed); }
  function funBusy() { return !!(ui.neighbour && ui.neighbour.t < 3.3); }
  var NB = { walkIn: 1.5, toss: 2.9, leave: 3.4, end: 4.9, stand: 92 };
  function neighbourX(n) {
    if (n.t < NB.walkIn) return -90 + (NB.stand + 90) * (n.t / NB.walkIn);
    if (n.t < NB.leave) return NB.stand;
    return NB.stand - (NB.stand + 110) * ((n.t - NB.leave) / (NB.end - NB.leave));
  }
  function updateNeighbour(dt) {
    var n = ui.neighbour;
    if (!n) return;
    n.t += dt;
    if (!n.spoke && n.t >= NB.walkIn) {
      n.spoke = true;
      say(pick(NEIGHBOUR_LINES, n.seed), NB.stand + 40, 420, 'neighbour', 1.8);
      soundGrumble();
      ui.shake = Math.max(ui.shake, 2);
    }
    if (!n.tossed && n.t >= NB.toss) {
      n.tossed = true;
      ui.reload = ui.reducedMotion ? 0 : 1;
      soundBonk();
    }
    if (n.t >= NB.end) { ui.neighbour = null; setStatus('Ready to aim.'); }
  }
  function drawNeighbour() {
    var n = ui.neighbour;
    if (!n) return;
    var x = neighbourX(n), y = World.groundY;
    var walking = n.t < NB.walkIn || n.t > NB.leave;
    var step = walking ? Math.sin(n.t * 14) : 0;
    var facing = n.t > NB.leave ? -1 : 1;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(facing, 1);
    // slippers and legs
    ctx.fillStyle = '#e88aa0';
    ctx.fillRect(-14 + step * 5, -8, 14, 8);
    ctx.fillRect(2 - step * 5, -8, 14, 8);
    // dressing gown
    ctx.fillStyle = '#5a8fc7';
    ctx.beginPath();
    ctx.moveTo(-18, -8); ctx.lineTo(18, -8); ctx.lineTo(14, -62); ctx.lineTo(-14, -62); ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#f3ead7';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(-16, -34); ctx.lineTo(16, -34); ctx.stroke();       // the belt
    // head, red with fury, with hair curlers
    var fury = n.t > NB.walkIn && n.t < NB.leave ? 0.5 + 0.5 * Math.sin(n.t * 8) : 0.3;
    ctx.fillStyle = 'rgb(' + Math.round(230 + fury * 20) + ',' + Math.round(170 - fury * 70) + ',' + Math.round(140 - fury * 60) + ')';
    ctx.beginPath(); ctx.arc(0, -76, 15, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#f5b9c8';
    [-10, 0, 10].forEach(function (cx) { ctx.beginPath(); ctx.arc(cx, -90, 4.5, 0, Math.PI * 2); ctx.fill(); });
    ctx.strokeStyle = '#2b2118';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(-9, -84); ctx.lineTo(-2, -81); ctx.moveTo(9, -84); ctx.lineTo(2, -81); ctx.stroke();  // cross eyebrows
    ctx.fillStyle = '#2b2118';
    ctx.beginPath(); ctx.arc(-5, -77, 1.8, 0, Math.PI * 2); ctx.arc(5, -77, 1.8, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(0, -66, 4, Math.PI * 1.1, Math.PI * 1.9); ctx.stroke();                        // scowl
    // arms: carrying the boulder overhead, then shaking a fist
    ctx.strokeStyle = '#5a8fc7';
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    if (!n.tossed && n.t < NB.toss) {
      ctx.beginPath(); ctx.moveTo(-10, -56); ctx.lineTo(-8, -104); ctx.moveTo(10, -56); ctx.lineTo(8, -104); ctx.stroke();
      ctx.lineCap = 'butt';
      ctx.restore();
      var lift = n.t > NB.walkIn ? Math.min(1, (n.t - NB.walkIn) / (NB.toss - NB.walkIn)) : 0;
      drawBoulder(ctx, x + lift * lift * (Sling.x - x), y - 118 + lift * (Sling.y - y + 118) - Math.sin(lift * Math.PI) * 60, 18, n.t * 2);
      return;
    }
    var shake = Math.sin(n.t * 22) * 0.5;
    ctx.beginPath(); ctx.moveTo(10, -56); ctx.lineTo(24 + shake * 6, -92 + shake * 4); ctx.stroke();
    ctx.fillStyle = '#e8b294';
    ctx.beginPath(); ctx.arc(24 + shake * 6, -94 + shake * 4, 5, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.moveTo(-10, -56); ctx.lineTo(-16, -30); ctx.stroke();
    ctx.lineCap = 'butt';
    ctx.restore();
    if (n.t > NB.walkIn && n.t < NB.leave) {                     // steam from the ears
      for (var k = 0; k < 2; k++) {
        var ph = (n.t * 1.6 + k * 0.5) % 1;
        ctx.globalAlpha = 0.6 * (1 - ph);
        ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.arc(x + (k ? 18 : -18) + (k ? ph : -ph) * 12, y - 84 - ph * 30, 4 + ph * 6, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }
  function drawOwnGoalStars() {
    var o = ui.ownGoal;
    if (!o) return;
    // the boulder bounces on the squashed catapult, then sits there with stars going round
    var bx = Sling.x + Math.min(1, o.t / 0.9) * 40, by;
    var b = Math.max(0, 1 - o.t / 1.2);
    by = 455 - Math.abs(Math.sin(o.t * 7)) * 50 * b;
    drawBoulder(ctx, bx, by, 18, o.t * 3 * b);
    for (var i = 0; i < 4; i++) {
      var a = o.t * 4 + i * Math.PI / 2;
      var sx = bx + Math.cos(a) * 30, sy = by - 30 + Math.sin(a) * 8;
      ctx.fillStyle = i % 2 ? '#ffd76a' : '#fff3c4';
      ctx.beginPath();
      for (var k = 0; k < 10; k++) {
        var r = k % 2 ? 3 : 7, aa = k * Math.PI / 5 - Math.PI / 2;
        ctx[k ? 'lineTo' : 'moveTo'](sx + Math.cos(aa) * r, sy + Math.sin(aa) * r);
      }
      ctx.closePath();
      ctx.fill();
    }
  }
  // How squashed the catapult is after an own goal (1 = normal).
  function catapultSquash() {
    var o = ui.ownGoal;
    if (!o) return 1;
    var u = Math.min(1, o.t / 0.35);
    return 1 - 0.38 * u + Math.sin(Math.min(o.t, 1.2) * 18) * 0.06 * Math.max(0, 1 - o.t / 1.2);
  }

  // A big stamp across the screen: CASTLE TAKEN!, OWN GOAL!
  function stamp(text, color) { ui.stamp = { text: text, color: color, age: 0 }; }
  function drawStamp() {
    var s = ui.stamp;
    if (!s) return;
    var u = Math.min(1, s.age / 0.25);
    var scale = 2.2 - 1.2 * (1 - Math.pow(1 - u, 3)) + (u >= 1 ? Math.sin(s.age * 9) * 0.02 : 0);
    var a = Math.min(1, s.age / 0.1) * Math.max(0, Math.min(1, (2.4 - s.age) / 0.4));
    if (a <= 0) return;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(World.width / 2, World.height * 0.36);
    ctx.rotate(-0.08);
    ctx.scale(scale, scale);
    ctx.font = 'bold 54px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 8;
    ctx.strokeStyle = '#3d3327';
    ctx.strokeText(s.text, 0, 18);
    ctx.fillStyle = s.color;
    ctx.fillText(s.text, 0, 18);
    ctx.restore();
  }

  // ----- Feel: what happens every frame
  var creakCooldown = 0, crashWindow = [], slowmo = 0, worriedSaid = false;
  function updateFun(dt) {
    sfxBudget = Math.max(0, sfxBudget - dt * 60);
    if (creakCooldown > 0) creakCooldown -= dt;
    if (slowmo > 0) slowmo = Math.max(0, slowmo - dt);
    if (ui.ownGoal) ui.ownGoal.t += dt;
    if (ui.stamp) { ui.stamp.age += dt; if (ui.stamp.age > 2.6) ui.stamp = null; }
    for (var i = bubbles.length - 1; i >= 0; i--) { bubbles[i].age += dt; if (bubbles[i].age > bubbles[i].life) bubbles.splice(i, 1); }
    updateNeighbour(dt);
    var bodies = world.bodies;
    for (i = 0; i < bodies.length; i++) {
      var b = bodies[i];
      if (!b.alive || b.isProjectile) continue;
      // creaks as blocks lean and turn, before they give way
      if (creakCooldown <= 0 && Math.abs(b.av) > 0.35 && Math.abs(b.av) < 3.5 && Math.abs(b.angle) > 0.12 &&
          b.material !== 'guard' && b.material !== 'crown') {
        soundCreak();
        creakCooldown = 0.55 + rnd() * 0.4;
      }
      // a guard who sees the boulder coming says something, once per shot
      if (b.material === 'guard' && !worriedSaid && guardMood(b) === 'worried') {
        worriedSaid = true;
        say(pick(GUARD_LINES, hashSeed(b.id) + world.shots * 7 + world.level), b.x, b.y - b.hh, b.id, 1.4);
      }
    }
    updateMusic();
  }
  // Slow motion for the big moments; the physics still runs in its fixed steps, just fewer per second.
  function timeScale() { return slowmo > 0 && !ui.reducedMotion ? 0.35 : 1; }

  function funEvent(e) {
    if (e.type === 'bump') {
      var strength = Math.min(1, (e.speed - 100) / 650);
      var heavy = e.material === 'stone' ? 1.6 : (e.material === 'boulder' ? 1.2 : 0.7);
      if (strength > 0.05) soundHit(e.material === 'boulder' && e.other !== 'ground' ? e.other : e.material, strength);
      if (e.other === 'ground' || e.material === 'stone') {
        if (!ui.reducedMotion) {
          var n = Math.min(8, 2 + Math.floor(strength * 8));
          for (var i = 0; i < n; i++) spawnParticle('smoke', e.x + (rnd() - 0.5) * 20, Math.min(e.y, World.groundY - 3),
            { vx: (rnd() - 0.5) * 140, vy: -rnd() * 50 - 10, size: 4 + rnd() * 5, life: 0.5 + rnd() * 0.5 });
        }
        ui.shake = Math.max(ui.shake, Math.min(7, strength * 6 * heavy));
      }
    } else if (e.type === 'launch') {
      worriedSaid = false;
      soundWhoosh();
    } else if (e.type === 'destroy') {
      soundBreak(e.material);
      var now = ui.time;
      crashWindow.push(now);
      while (crashWindow.length && now - crashWindow[0] > 0.7) crashWindow.shift();
      if (crashWindow.length === 3) { soundBigCrash(); ui.shake = Math.max(ui.shake, 10); }
      if (e.material === 'guard') {
        addFloat(pick(OUCH_LINES, hashSeed(e.id) + Math.floor(now * 3)), e.x, e.y - 34, false);
        for (var k = 0; k < 6; k++) spawnParticle('spark', e.x, e.y - 10, { vx: (rnd() - 0.5) * 260, vy: -rnd() * 260 - 60, life: 0.7 });
        if (ui.particles.length >= 500) ui.particles.shift();
        ui.particles.push({ kind: 'chunk', material: 'guard', x: e.x, y: e.y - e.hh, vx: (e.vx || 0) * 0.5 + (rnd() - 0.5) * 120,
          vy: -320, w: 26, h: 12, size: 4, rot: 0, vr: (rnd() - 0.5) * 14, age: 0, life: 1.8, color: '#a9afb8', edge: '#6e737b' });
      }
    } else if (e.type === 'win') {
      slowmo = 0.9;
      stamp('CASTLE TAKEN!', '#ffd76a');
      soundCheer();
    } else if (e.type === 'lose') {
      if (e.reason !== 'ownGoal') soundGroan();
    } else if (e.type === 'ownGoal') {
      ui.ownGoal = { t: 0 };
      stamp('OWN GOAL!', '#e85d4a');
      ui.shake = Math.max(ui.shake, 9);
      soundBonk();
      soundTrombone();
      for (var j = 0; j < 14; j++) spawnParticle('sliver', Sling.x + (rnd() - 0.5) * 60, 470, { vx: (rnd() - 0.5) * 300, vy: -rnd() * 300 - 50 });
      setStatus('Own goal! You hit your own catapult.');
    } else if (e.type === 'neighbour') {
      ui.neighbour = { t: 0, seed: hashSeed('n' + world.shots + world.level) + Math.floor(ui.time * 10), spoke: false, tossed: false };
      setStatus('Wrong way! The neighbour is bringing it back\u2026');
    } else if (e.type === 'reset') {
      ui.neighbour = null;
      ui.ownGoal = null;
      ui.stamp = null;
      bubbles.length = 0;
      slowmo = 0;
      crashWindow.length = 0;
    }
  }
  function drawFunWorld() {
    drawNeighbour();
    drawOwnGoalStars();
    for (var i = 0; i < bubbles.length; i++) drawBubble(bubbles[i]);
  }

  function frame(ts) {
    if (lastFrame === null) lastFrame = ts;
    var dt = (ts - lastFrame) / 1000;
    lastFrame = ts;
    if (dt > 0.25) dt = 0.25;
    if (!ui.paused && !doc.hidden) world.step(dt * timeScale());
    handleEvents(world.drain());
    updateFun(dt);
    if (world.state === 'FLYING' && world.projectile.alive) {
      var p = world.projectile;
      var last = ui.trail[ui.trail.length - 1];
      if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 14) {
        ui.trail.push({ x: p.x, y: p.y });
        if (ui.trail.length > 26) ui.trail.shift();
      }
    } else if (world.state !== 'FLYING' && ui.trail.length) {
      ui.trail.length = 0;
    }
    updateParticles(dt);
    updateFade(dt);
    updateCamera(dt);
    render();
    renderOverlays();
    updateHUD();
    frameCount++;
    if (ui.inspectorOpen && frameCount % 15 === 0) refreshInspector();
    global.requestAnimationFrame(frame);
  }

  global.FeltSiege = {
    version: Core.version,
    init: init,
    getWorld: function () { return world; },
    getStorage: function () { return storage; },
    loadLevel: function (index) { loadLevel(index); },
    setPaused: function (paused) {
      if (paused !== ui.paused) togglePause();
    },
    snapshot: function () {
      if (!world) {
        return {
          version: Core.version,
          state: null,
          paused: ui.paused,
          savingAvailable: ui.savingAvailable
        };
      }
      var snap = world.snapshot();
      return {
        version: Core.version,
        state: snap.state,
        level: snap.level,
        levelName: snap.levelName,
        shots: snap.shots,
        score: snap.score,
        simTime: snap.simTime,
        flightTime: snap.flightTime,
        explosionCount: snap.explosionCount,
        projectile: snap.projectile,
        bodyCount: snap.bodies.length,
        paused: ui.paused,
        muted: ui.muted,
        angle: ui.angle,
        power: ui.power,
        dragActive: ui.dragPointer !== null,
        dragPointer: ui.dragPointer,
        savingAvailable: ui.savingAvailable,
        inspectorOpen: ui.inspectorOpen,
        hitboxes: ui.hitboxes,
        roundOver: roundOverActive(),
        camScale: ui.cam.s,
        camX: ui.cam.x,
        camY: ui.cam.y,
        best: ui.best,
        unlocked: ui.unlocked,
        particles: ui.particles.length
      };
    }
  };

  if (doc.readyState === 'loading') {
    doc.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(typeof window !== 'undefined' ? window : this);
