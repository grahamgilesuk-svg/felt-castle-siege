// Replays every game note in a Feedback Kit export against src/core.js and reports the replay level.
// Usage: node dev/replay_notes.cjs "<exported notes file>.json"
// Exact      = the replayed state at the frozen step matches the recorded snapshot exactly.
// Equivalent = same blocks alive/destroyed and state, positions within 0.5 px.
// Diagnostic only = anything else (the evidence is still printed).
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const file = process.argv[2];
if (!file) { console.error('Give the exported notes file.'); process.exit(2); }
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'core.js'), 'utf8');
const ctx = {}; vm.createContext(ctx); vm.runInContext(src, ctx);
const C = ctx.FeltSiegeCore, DT = C.Defaults.fixedDt;

function replay(game) {
  const w = new C.SiegeWorld(); w.reset(game.checkpoint.level);
  const events = [];
  // Run exactly the number of calculation steps the game ran. The game's frame loop finishes the
  // steps of the current frame even after a round ends, so stepping through world.step(), which
  // stops at the end of a round, would stop up to a few steps early.
  for (let s = 0; s < game.frozenStep; s++) {
    for (const l of game.launches) if (l.step === s) w.launch(l.pull);
    w.clock.advance(DT, w.fixedStep, w);
    for (const e of w.drain()) events.push(s + ': ' + e.type + (e.id ? ' ' + e.id : ''));
  }
  return { snap: w.snapshot(), events };
}
// Field order is ignored: the Claude page store returns fields in alphabetical order.
function canon(v) {
  return JSON.stringify(v, (k, x) => x && typeof x === 'object' && !Array.isArray(x)
    ? Object.keys(x).sort().reduce((o, key) => (o[key] = x[key], o), {}) : x);
}
function level(a, b) {
  a = JSON.parse(JSON.stringify(a));
  if (canon(a) === canon(b)) return 'Exact';
  if (a.state !== b.state || a.bodies.length !== b.bodies.length) return 'Diagnostic only';
  for (let i = 0; i < a.bodies.length; i++) {
    const x = a.bodies[i], y = b.bodies[i];
    if (x.alive !== y.alive || Math.abs(x.x - y.x) > 0.5 || Math.abs(x.y - y.y) > 0.5) return 'Diagnostic only';
  }
  return 'Equivalent';
}
const data = JSON.parse(fs.readFileSync(file, 'utf8'));
let n = 0;
for (const note of data.notes || []) {
  if (!note.game) continue; n++;
  const r = replay(note.game), lv = level(r.snap, note.game.frozenSnapshot);
  console.log('Note ' + note.id + ' (' + note.kind + ', ' + note.waypoint.screen + ', ' + note.game.pauseStatus + ')');
  console.log('  Words: ' + (note.note || '(drawing only)'));
  console.log('  Shots replayed: ' + note.game.launches.length + '; replay level: ' + lv);
  console.log('  Game state at the frozen moment: ' + r.snap.state + ', score ' + r.snap.score + ', boulder at ' +
    Math.round(r.snap.projectile.x) + ',' + Math.round(r.snap.projectile.y));
  console.log('  Last events: ' + (r.events.slice(-6).join(' | ') || 'none'));
}
console.log(n + ' game note(s) replayed.');
