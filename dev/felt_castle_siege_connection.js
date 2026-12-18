/* Felt Castle Siege connection for the Feedback Kit (development builds only).
   This is the game's own part, kept with the game: it tells the kit how to pause this game,
   take its picture, record its shots for exact replay, and what facts and tools to give the
   AI in the chat box (GAM-004 to GAM-016, HIS-008, RPL-001 to RPL-006). */
(function (global) {
  'use strict';
  if (!global.FeedbackKit) return;
  var rec = { level: null, launches: [] };
  function G() { return global.FeltSiege; }
  function W() { var g = G(); return g && g.getWorld && g.getWorld(); }
  function hook() {
    var w = W();
    if (!w || w.__kitHooked) return;
    var origLaunch = w.launch, origReset = w.reset;
    w.launch = function (pull) {                                                    // GAM-012: every input with its step
      var step = w.clock.stepsRun, ok = origLaunch.apply(w, arguments);
      if (ok) rec.launches.push({ step: step, pull: { x: pull.x, y: pull.y } });
      return ok;
    };
    w.reset = function () {                                                         // HIS-008: round start is the checkpoint
      var r = origReset.apply(w, arguments);
      rec = { level: w.level, launches: [] };
      return r;
    };
    rec = { level: w.level, launches: [] };
    w.__kitHooked = true;
  }
  function simulateAhead(session, steps) {                                         // the game's own rules, run forward exactly
    var C = global.FeltSiegeCore, g = session.evidence, w = new C.SiegeWorld(), out = [], ev = [];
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
  global.FeedbackKit.setHost({
    kind: 'game',
    evidenceField: 'game',
    buttonHost: '.stage',                                                           // OPN-011
    chatPlaceholder: 'For example: why does the boulder go off the screen here?',
    attach: hook,
    screenName: function () {
      var w = W(), L = global.FeltSiegeCore && global.FeltSiegeCore.Levels;
      return w ? 'Level ' + (w.level + 1) + (L && L[w.level] ? ': ' + L[w.level].name : '') : 'unavailable';
    },
    isPaused: function () { return !!G().snapshot().paused; },
    pause: function () { hook(); G().setPaused(true); },                           // GAM-004
    resume: function () { G().setPaused(false); },                                  // GAM-005
    pauseStatus: function () { return G().snapshot().paused ? 'paused at step ' + W().clock.stepsRun : 'not paused'; }, // CAP-021
    evidence: function () {                                                         // RPL-001 to RPL-006
      hook();
      var w = W();
      return {
        pauseStatus: G().snapshot().paused ? 'paused at step ' + w.clock.stepsRun : 'not paused',
        frozenStep: w.clock.stepsRun, fixedStepSeconds: w.clock.dt,
        checkpoint: { kind: 'round start', level: rec.level, step: 0 },
        launches: rec.launches.slice(), frozenSnapshot: w.snapshot(),
        randomNumberState: 'none (the game rules use no randomness)',              // GAM-016
        packageStatus: 'complete', replayLevel: 'Not replayed yet'
      };
    },
    capture: function () {                                                          // GAM-006, CAP-020
      try {
        var c = document.getElementById('game-canvas');
        return Promise.resolve({ picture: c.toDataURL('image/jpeg', 0.85), result: 'known incomplete', skipped: ['score panel, buttons and sliders (drawn outside the game picture)'] });
      } catch (err) { return Promise.resolve({ result: 'failed', reason: String(err && err.message || err) }); }
    },
    chatContext: function (session) {
      var ui = G().snapshot(), C = global.FeltSiegeCore, s = ui.camScale || 1, g = session.evidence;
      return {
        intro: 'This is a web game, frozen at the moment of the press. The picture shows the game area only, not the score panel and buttons below it. ' +
          'You can run the game\'s own rules forward from this moment with the simulate_ahead tool, which is exact.',
        facts: {
          game: 'Felt Castle Siege (development copy)',
          world: { width: C.World.width, height: C.World.height, groundY: C.World.groundY, fixedStepSeconds: g.fixedStepSeconds },
          frozenAtStep: g.frozenStep, shotsFired: g.launches,
          camera: { x: ui.camX, y: ui.camY, scale: s, visibleArea: { left: ui.camX, top: ui.camY, right: ui.camX + C.World.width / s, bottom: ui.camY + C.World.height / s } },
          state: g.frozenSnapshot
        },
        tools: [{ name: 'simulate_ahead', description: 'Run the game\'s own rules forward from the frozen moment and report the boulder\'s position every 30 steps (120 steps = 1 second) and the events that happen.',
          inputSchema: { type: 'object', properties: { steps: { type: 'number', description: 'How many steps to run, 1 to 2400' } } },
          execute: function (inp) { return simulateAhead(session, inp && inp.steps); } }]
      };
    }
  });
})(typeof window !== 'undefined' ? window : this);
