(function (global) {
  'use strict';

  // Version 3: real rigid-body physics. Blocks tip, topple, spin and fall, using Planck.js
  // (a JavaScript version of the Box2D engine, MIT licence), which is inlined in the page
  // as its own script before this one. Everything here stays in screen pixels; the engine
  // works in metres, so positions are divided by SCALE on the way in and multiplied on the way out.
  var VERSION = '3.0.0';

  var planck = global.planck;
  if (!planck || typeof planck.World !== 'function') {
    throw new Error('Felt Castle Siege needs the Planck.js physics script loaded first');
  }

  var SCALE = 30;                       // pixels per metre
  var World = { width: 1100, height: 620, groundY: 520 };
  var Sling = { x: 180, y: 400 };
  var BoulderSpec = { radius: 18, mass: 5.65 };
  // Where the catapult stands: a boulder coming back down in here is an own goal.
  var CatapultZone = { left: 126, right: 230, top: 345, minRise: 60 };

  var Defaults = {
    gravity: 650,                       // pixels per second squared
    maxPull: 110,
    minPull: 12,
    pullVelocity: 9,
    fixedDt: 1 / 120,
    velocityIterations: 10,
    positionIterations: 6,
    damageMinSpeed: 200,                // contact speed (px/s) below which nothing is damaged
    damageBase: 250,
    damageScale: 0.04,
    damageCooldown: 0.15,
    maxHitWeight: 6,
    blastRadius: 150,
    blastDamage: 170,
    blastImpulse: 55,                   // kilogram metres per second at the centre of the blast
    blastLift: 18,
    crownDisplacement: 42,
    shotTimeout: 12,
    quietTime: 0.65,
    minFlightTime: 1,
    settleTime: 1,
    restSpeed: 20,
    restSpin: 0.6,                      // radians per second
    endSettle: 2.5,
    maxFrame: 0.1,
    scorePerBlock: 200,
    scorePerGuard: 500,
    bumpMinSpeed: 110,                  // contact speed (px/s) that makes a sound or a puff of dust
    bumpCooldown: 0.12,
    scoreCrown: 1000,
    scoreUnusedShot: 100,
    shotsPerAttempt: 3,
    scoreCap: 100000
  };

  // density: kilograms per square metre (so a big stone slab is far heavier than a small one)
  // toughness: how much of an impact's damage the material takes (stone shrugs off most of it)
  var Materials = {
    glass:   { density: 1.1, friction: 0.25, restitution: 0.05, hp: 15,  toughness: 3 },
    timber:  { density: 0.9, friction: 0.65, restitution: 0.08, hp: 90,  toughness: 1 },
    stone:   { density: 5,   friction: 0.85, restitution: 0.02, hp: 320, toughness: 0.3 },
    powder:  { density: 0.8, friction: 0.6,  restitution: 0.05, hp: 25,  toughness: 1 },
    guard:   { density: 0.7, friction: 0.8,  restitution: 0.2,  hp: 40,  toughness: 1 },
    crown:   { density: 0.6, friction: 0.7,  restitution: 0.1,  hp: 30,  toughness: 1 },
    boulder: { density: 5,   friction: 0.6,  restitution: 0.25, hp: Infinity, toughness: 0 }
  };

  var Levels = [
    {
      name: 'Wooden outpost',
      blocks: [
        { id: 'barrier', material: 'glass', x: 690, y: 485, w: 18, h: 70 },
        { id: 'post-left', material: 'timber', x: 745, y: 475, w: 22, h: 90 },
        { id: 'post-right', material: 'timber', x: 855, y: 475, w: 22, h: 90 },
        { id: 'roof', material: 'timber', x: 800, y: 419, w: 150, h: 22 },
        { id: 'crown', material: 'crown', x: 800, y: 393, w: 34, h: 26 },
        { id: 'guard', material: 'guard', x: 800, y: 502, w: 30, h: 36 }
      ]
    },
    {
      name: 'Powder bastion',
      blocks: [
        { id: 'barrier', material: 'glass', x: 690, y: 485, w: 18, h: 70 },
        { id: 'post-left', material: 'stone', x: 750, y: 475, w: 24, h: 90 },
        { id: 'post-right', material: 'stone', x: 870, y: 475, w: 24, h: 90 },
        { id: 'roof', material: 'timber', x: 810, y: 419, w: 180, h: 22 },
        { id: 'crown', material: 'crown', x: 810, y: 393, w: 34, h: 26 },
        { id: 'guard-roof', material: 'guard', x: 865, y: 390, w: 30, h: 36 },
        { id: 'guard', material: 'guard', x: 810, y: 502, w: 30, h: 36 },
        { id: 'barrel', material: 'powder', x: 940, y: 506, w: 28, h: 28 }
      ]
    },
    {
      name: 'Grand fortress',
      blocks: [
        { id: 'barrier', material: 'glass', x: 620, y: 485, w: 18, h: 70 },
        { id: 'barrel-a', material: 'powder', x: 664, y: 506, w: 28, h: 28 },
        { id: 'barrel-b', material: 'powder', x: 700, y: 506, w: 28, h: 28 },
        { id: 'post-left', material: 'stone', x: 770, y: 475, w: 24, h: 90 },
        { id: 'post-mid', material: 'stone', x: 870, y: 475, w: 24, h: 90 },
        { id: 'post-right', material: 'stone', x: 970, y: 475, w: 24, h: 90 },
        { id: 'deck', material: 'stone', x: 870, y: 419, w: 240, h: 22 },
        { id: 'upper-left', material: 'timber', x: 800, y: 373, w: 20, h: 70 },
        { id: 'upper-glass', material: 'glass', x: 870, y: 373, w: 18, h: 70 },
        { id: 'upper-right', material: 'timber', x: 940, y: 373, w: 20, h: 70 },
        { id: 'upper-roof', material: 'timber', x: 870, y: 338, w: 200, h: 22 },
        { id: 'crown', material: 'crown', x: 870, y: 312, w: 34, h: 26 },
        { id: 'guard-low', material: 'guard', x: 820, y: 502, w: 30, h: 36 },
        { id: 'guard-high', material: 'guard', x: 835, y: 390, w: 30, h: 36 }
      ]
    }
  ];

  function clamp(value, min, max) {
    return value < min ? min : (value > max ? max : value);
  }

  // A plain record the screen code can read (x, y, angle, half sizes, health). The physics
  // engine's own body is kept on a hidden property so snapshots stay plain data.
  function createBody(options) {
    var materialName = options.material || 'timber';
    if (!Materials[materialName]) materialName = 'timber';
    var material = Materials[materialName];
    var isProjectile = !!options.isProjectile;
    var body = {
      id: options.id || 'body',
      material: materialName,
      x: options.x,
      y: options.y,
      angle: options.angle || 0,
      hw: options.w / 2,
      hh: options.h / 2,
      vx: 0,
      vy: 0,
      av: 0,
      mass: isProjectile ? BoulderSpec.mass : material.density * (options.w / SCALE) * (options.h / SCALE),
      hp: isProjectile ? Infinity : material.hp,
      maxHp: isProjectile ? Infinity : material.hp,
      alive: true,
      isProjectile: isProjectile,
      radius: isProjectile ? BoulderSpec.radius : 0,
      grounded: false,
      exploded: false
    };
    Object.defineProperty(body, 'pb', { value: null, writable: true, enumerable: false });
    return body;
  }

  function pullFromAim(angleDeg, powerPct) {
    var rad = (clamp(Number(angleDeg) || 0, 0, 90)) * Math.PI / 180;
    var p = clamp(Number(powerPct) || 0, 0, 100) / 100;
    return {
      x: -Math.cos(rad) * p * Defaults.maxPull,
      y: Math.sin(rad) * p * Defaults.maxPull
    };
  }

  function DragBlock(config) {
    this.config = Object.assign({}, Defaults, config || {});
    this.pointerId = null;
    this.pull = { x: 0, y: 0 };
  }
  DragBlock.prototype.clampPull = function (x, y) {
    var mag = Math.hypot(x, y);
    var max = this.config.maxPull;
    if (mag > max) {
      x = x / mag * max;
      y = y / mag * max;
    }
    return { x: x, y: y };
  };
  DragBlock.prototype.getPull = function () {
    return { x: this.pull.x, y: this.pull.y };
  };
  DragBlock.prototype.isActive = function () {
    return this.pointerId !== null;
  };
  DragBlock.prototype.begin = function (id, x, y) {
    if (this.pointerId !== null) return null;
    if (typeof x !== 'number' || typeof y !== 'number' || !isFinite(x) || !isFinite(y)) return null;
    this.pointerId = id;
    this.pull = this.clampPull(x - Sling.x, y - Sling.y);
    return this.getPull();
  };
  DragBlock.prototype.move = function (id, x, y) {
    if (this.pointerId === null || id !== this.pointerId) return null;
    if (typeof x !== 'number' || typeof y !== 'number' || !isFinite(x) || !isFinite(y)) return null;
    this.pull = this.clampPull(x - Sling.x, y - Sling.y);
    return this.getPull();
  };
  DragBlock.prototype.end = function (id) {
    if (this.pointerId === null || id !== this.pointerId) return null;
    var pull = this.getPull();
    var valid = Math.hypot(pull.x, pull.y) >= this.config.minPull;
    this.pointerId = null;
    this.pull = { x: 0, y: 0 };
    return valid ? pull : null;
  };
  DragBlock.prototype.cancel = function () {
    this.pointerId = null;
    this.pull = { x: 0, y: 0 };
  };
  DragBlock.prototype.aim = function (x, y) {
    if (typeof x !== 'number' || typeof y !== 'number' || !isFinite(x) || !isFinite(y)) {
      return { x: 0, y: 0 };
    }
    return this.clampPull(x - Sling.x, y - Sling.y);
  };

  function TrajectoryPredictorBlock(config) {
    this.config = Object.assign({}, Defaults, config || {});
  }
  TrajectoryPredictorBlock.prototype.predict = function (pull, steps) {
    if (!pull || !isFinite(pull.x) || !isFinite(pull.y)) return [];
    var cfg = this.config;
    var dt = cfg.fixedDt;
    var x = Sling.x + pull.x;
    var y = Sling.y + pull.y;
    var vx = -pull.x * cfg.pullVelocity;
    var vy = -pull.y * cfg.pullVelocity;
    var r = BoulderSpec.radius;
    var points = [];
    for (var i = 0; i < steps; i++) {
      vy += cfg.gravity * dt;
      x += vx * dt;
      y += vy * dt;
      points.push({ x: x, y: y });
      if (y + r >= World.groundY) break;
    }
    return points;
  };

  function SessionStorageBlock(adapter, levelCount) {
    this.adapter = adapter || null;
    this.levelCount = Math.max(1, levelCount | 0);
    this.key = 'feltCastleProgress.v2';
    this.legacyKey = 'feltCastleProgress';
    this.available = !!(this.adapter &&
      typeof this.adapter.getItem === 'function' &&
      typeof this.adapter.setItem === 'function');
    this.lastError = null;
  }
  SessionStorageBlock.prototype.defaults = function () {
    var bests = [];
    for (var i = 0; i < this.levelCount; i++) bests.push(0);
    return { version: 2, unlocked: 0, selected: 0, bests: bests, muted: false, music: true };
  };
  SessionStorageBlock.prototype.clampInt = function (value, min, max, fallback) {
    var n = Number(value);
    if (!isFinite(n)) return fallback;
    n = Math.floor(n);
    return clamp(n, min, max);
  };
  SessionStorageBlock.prototype.normalize = function (raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if (Number(raw.version) !== 2) return null;
    var state = this.defaults();
    state.unlocked = this.clampInt(raw.unlocked, 0, this.levelCount - 1, 0);
    state.selected = this.clampInt(raw.selected, 0, state.unlocked, 0);
    if (Array.isArray(raw.bests)) {
      for (var i = 0; i < this.levelCount && i < raw.bests.length; i++) {
        var score = Number(raw.bests[i]);
        if (isFinite(score) && score > 0) {
          state.bests[i] = clamp(Math.floor(score), 0, Defaults.scoreCap);
        }
      }
    }
    state.muted = raw.muted === undefined ? false : !!raw.muted;
    state.music = raw.music === undefined ? true : !!raw.music;
    return state;
  };
  SessionStorageBlock.prototype.readRaw = function (key) {
    if (!this.available) return undefined;
    try {
      var text = this.adapter.getItem(key);
      if (text === null || text === undefined) return null;
      return JSON.parse(text);
    } catch (e) {
      this.lastError = e;
      return undefined;
    }
  };
  SessionStorageBlock.prototype.load = function () {
    this.lastError = null;
    var raw = this.readRaw(this.key);
    if (raw === null) {
      var legacy = this.readRaw(this.legacyKey);
      if (legacy && typeof legacy === 'object' && !Array.isArray(legacy)) {
        var migrated = this.defaults();
        migrated.unlocked = this.clampInt(legacy.unlocked, 0, this.levelCount - 1, 0);
        return { state: migrated, available: this.available, migrated: true };
      }
      return { state: this.defaults(), available: this.available, migrated: false };
    }
    var state = this.normalize(raw);
    if (!state) return { state: this.defaults(), available: this.available, migrated: false };
    return { state: state, available: this.available, migrated: false };
  };
  SessionStorageBlock.prototype.save = function (state) {
    this.lastError = null;
    if (!this.available) {
      this.lastError = new Error('storage-unavailable');
      return false;
    }
    var clean = this.normalize(state) || this.defaults();
    try {
      this.adapter.setItem(this.key, JSON.stringify(clean));
      return true;
    } catch (e) {
      this.lastError = e;
      return false;
    }
  };
  SessionStorageBlock.prototype.complete = function (level, score) {
    var result = this.load();
    var state = result.state;
    var idx = clamp(Math.floor(Number(level) || 0), 0, this.levelCount - 1);
    var value = Number(score);
    value = isFinite(value) && value > 0 ? clamp(Math.floor(value), 0, Defaults.scoreCap) : 0;
    if (value > state.bests[idx]) state.bests[idx] = value;
    state.unlocked = Math.max(state.unlocked, Math.min(idx + 1, this.levelCount - 1));
    var saved = this.save(state);
    return { state: state, saved: saved };
  };

  function FixedStepClockBlock(dt, maxFrame) {
    this.dt = dt > 0 ? dt : 1 / 120;
    this.maxFrame = maxFrame > 0 ? maxFrame : 0.1;
    this.accumulator = 0;
    this.stepsRun = 0;
  }
  FixedStepClockBlock.prototype.advance = function (elapsed, stepFn, thisArg) {
    if (!(elapsed > 0) || typeof stepFn !== 'function') return 0;
    if (elapsed > this.maxFrame) elapsed = this.maxFrame;
    this.accumulator += elapsed;
    var ran = 0;
    while (this.accumulator >= this.dt) {
      stepFn.call(thisArg, this.dt);
      this.accumulator -= this.dt;
      ran++;
      this.stepsRun++;
    }
    return ran;
  };
  FixedStepClockBlock.prototype.reset = function () {
    this.accumulator = 0;
    this.stepsRun = 0;
  };

  function v2(x, y) { return planck.Vec2(x, y); }

  function SiegeWorld(config) {
    this.config = Object.assign({}, Defaults, config || {});
    this.drag = new DragBlock(this.config);
    this.clock = new FixedStepClockBlock(this.config.fixedDt, this.config.maxFrame);
    this.levelCount = Levels.length;
    this.events = [];
    this.pendingDamage = Object.create(null);
    this.damagePairs = Object.create(null);
    this.physics = null;
    this.reset(0);
  }
  SiegeWorld.prototype.emit = function (event) {
    this.events.push(event);
    if (this.events.length > 200) this.events.shift();
  };
  SiegeWorld.prototype.drain = function () {
    var events = this.events;
    this.events = [];
    return events;
  };

  // Builds a fresh physics world: a wide static ground plus one body per block.
  SiegeWorld.prototype.buildPhysics = function () {
    var self = this;
    var pw = new planck.World({ gravity: v2(0, this.config.gravity / SCALE) });
    var ground = pw.createBody({ type: 'static', position: v2(World.width / 2 / SCALE, (World.groundY + 50) / SCALE) });
    ground.createFixture(new planck.Box((World.width / 2 + 1200) / SCALE, 50 / SCALE), { friction: 0.9, restitution: 0 });
    ground.setUserData(null);
    this.ground = ground;
    pw.on('pre-solve', function (contact) { self.onPreSolve(contact); });
    this.physics = pw;
  };
  SiegeWorld.prototype.addPhysicsBody = function (body) {
    var material = Materials[body.material];
    var pb = this.physics.createBody({
      type: 'dynamic',
      position: v2(body.x / SCALE, body.y / SCALE),
      angle: body.angle,
      bullet: body.isProjectile,
      angularDamping: body.isProjectile ? 1.2 : 0.05
    });
    var shape = body.isProjectile
      ? new planck.Circle(body.radius / SCALE)
      : new planck.Box(body.hw / SCALE, body.hh / SCALE);
    pb.createFixture(shape, {
      density: material.density,
      friction: material.friction,
      restitution: material.restitution
    });
    pb.setUserData(body);
    body.pb = pb;
    body.mass = pb.getMass();
    return pb;
  };
  SiegeWorld.prototype.removePhysicsBody = function (body) {
    if (body.pb && this.physics) this.physics.destroyBody(body.pb);
    body.pb = null;
  };
  SiegeWorld.prototype.syncBody = function (body) {
    var pb = body.pb;
    if (!pb) return;
    var p = pb.getPosition();
    var v = pb.getLinearVelocity();
    body.x = p.x * SCALE;
    body.y = p.y * SCALE;
    body.angle = pb.getAngle();
    body.vx = v.x * SCALE;
    body.vy = v.y * SCALE;
    body.av = pb.getAngularVelocity();
  };

  // Called by the engine for every touching pair just before it is solved. The speed at which the
  // two surfaces are closing (in px/s) decides the damage, as in the earlier versions.
  SiegeWorld.prototype.onPreSolve = function (contact) {
    if (this.isTerminal()) return;
    var fa = contact.getFixtureA(), fb = contact.getFixtureB();
    var ba = fa.getBody(), bb = fb.getBody();
    var a = ba.getUserData(), b = bb.getUserData();
    if (!a && !b) return;
    var wm = contact.getWorldManifold(null);
    if (!wm || !contact.getManifold().pointCount) return;
    var n = wm.normal, pt = wm.points[0];
    var va = ba.getLinearVelocityFromWorldPoint(pt);
    var vb = bb.getLinearVelocityFromWorldPoint(pt);
    var closing = ((va.x - vb.x) * n.x + (va.y - vb.y) * n.y) * SCALE;
    if (closing > this.config.bumpMinSpeed && !this.settling) {
      this.recordBump(a, b, closing, pt.x * SCALE, pt.y * SCALE);
    }
    if (closing > this.config.damageMinSpeed) {
      this.recordDamage(a, b, closing, pt.x * SCALE, pt.y * SCALE);
    }
  };

  SiegeWorld.prototype.reset = function (levelIndex) {
    var index = clamp(Math.floor(Number(levelIndex) || 0), 0, Levels.length - 1);
    this.level = index;
    var definition = Levels[index];
    this.buildPhysics();
    this.bodies = [];
    var i;
    for (i = 0; i < definition.blocks.length; i++) {
      var block = definition.blocks[i];
      var body = createBody({
        id: block.id || 'b' + i,
        material: block.material,
        x: block.x,
        y: block.y,
        angle: block.angle || 0,
        w: block.w,
        h: block.h
      });
      this.addPhysicsBody(body);
      this.bodies.push(body);
    }
    this.crown = null;
    for (i = 0; i < this.bodies.length; i++) {
      if (this.bodies[i].material === 'crown') this.crown = this.bodies[i];
    }
    this.projectile = createBody({
      id: 'boulder',
      material: 'boulder',
      x: Sling.x,
      y: Sling.y,
      w: BoulderSpec.radius * 2,
      h: BoulderSpec.radius * 2,
      isProjectile: true
    });
    this.bodies.push(this.projectile);
    this.shots = this.config.shotsPerAttempt;
    this.score = 0;
    this.state = 'READY';
    this.flightTime = 0;
    this.quietTimer = 0;
    this.simTime = 0;
    this.crownScored = false;
    this.explosionCount = 0;
    this.settleLeft = 0;
    this.damagePairs = Object.create(null);
    this.bumpPairs = Object.create(null);
    this.pendingDamage = Object.create(null);
    this.events = [];
    this.backwards = false;
    this.loseReason = null;
    this.drag.cancel();
    this.clock.reset();
    this.settling = true;
    var settleSteps = Math.round(this.config.settleTime / this.config.fixedDt);
    for (i = 0; i < settleSteps; i++) this.fixedStep(this.config.fixedDt);
    this.settling = false;
    this.simTime = 0;
    this.damagePairs = Object.create(null);
    this.bumpPairs = Object.create(null);
    this.crownBaseline = this.crown ? { x: this.crown.x, y: this.crown.y } : { x: 0, y: 0 };
    this.emit({ type: 'reset', level: this.level });
  };
  SiegeWorld.prototype.isTerminal = function () {
    return this.state === 'WON' || this.state === 'LOST';
  };
  SiegeWorld.prototype.step = function (dtSeconds) {
    if (this.isTerminal() && !(this.settleLeft > 0)) return;
    if (typeof dtSeconds !== 'number' || !isFinite(dtSeconds) || dtSeconds <= 0) return;
    this.clock.advance(dtSeconds, this.fixedStep, this);
  };
  SiegeWorld.prototype.runPhysics = function (dt) {
    this.pendingDamage = Object.create(null);
    this.physics.step(dt, this.config.velocityIterations, this.config.positionIterations);
    var bodies = this.bodies;
    for (var i = 0; i < bodies.length; i++) {
      var body = bodies[i];
      if (body.alive) this.syncBody(body);
    }
  };
  SiegeWorld.prototype.fixedStep = function (dt) {
    if (this.isTerminal()) { this.settleStep(dt); return; }
    this.simTime += dt;
    var flying = this.state === 'FLYING';
    if (flying) this.flightTime += dt;
    this.runPhysics(dt);
    if (!this.settling) {
      this.processDamageQueue();
      this.removeFallen();
    }
    if (flying) {
      this.checkCrownDisplacement();
      if (this.state === 'FLYING') this.checkShotResolution(dt);
    }
  };
  // After a round ends, the pieces keep moving and settle for endSettle seconds so nothing freezes
  // in mid-air. No damage, score or state changes happen.
  SiegeWorld.prototype.settleStep = function (dt) {
    if (!(this.settleLeft > 0)) return;
    this.settleLeft -= dt;
    this.simTime += dt;
    this.runPhysics(dt);
  };
  // Blocks that fall off either end of the ground count as knocked out.
  SiegeWorld.prototype.removeFallen = function () {
    for (var i = 0; i < this.bodies.length; i++) {
      var body = this.bodies[i];
      if (body.alive && !body.isProjectile && body.y > World.height + 150) this.destroyBody(body, 'fall');
    }
  };
  // A bump is any contact hard enough to hear: the screen uses these for knocks, thuds and dust.
  SiegeWorld.prototype.recordBump = function (a, b, speed, x, y) {
    var ida = a ? a.id : 'ground', idb = b ? b.id : 'ground';
    var key = ida < idb ? ida + '|' + idb : idb + '|' + ida;
    var last = this.bumpPairs[key];
    if (last !== undefined && this.simTime - last < this.config.bumpCooldown) return;
    this.bumpPairs[key] = this.simTime;
    var main = a && b ? (a.mass >= b.mass ? a : b) : (a || b);
    this.emit({
      type: 'bump', x: x, y: y, speed: speed,
      material: main.material,
      other: (main === a ? (b ? b.material : 'ground') : (a ? a.material : 'ground')),
      ids: [ida, idb]
    });
  };
  SiegeWorld.prototype.recordDamage = function (a, b, closingSpeed, x, y) {
    if (!(closingSpeed > this.config.damageMinSpeed)) return;
    var ida = a ? a.id : 'ground', idb = b ? b.id : 'ground';
    var key = ida < idb ? ida + '|' + idb : idb + '|' + ida;
    var existing = this.pendingDamage[key];
    if (!existing || closingSpeed > existing.closingSpeed) {
      this.pendingDamage[key] = { a: a, b: b, closingSpeed: closingSpeed, x: x, y: y };
    }
  };
  SiegeWorld.prototype.processDamageQueue = function () {
    var queue = this.pendingDamage;
    this.pendingDamage = Object.create(null);
    var now = this.simTime;
    for (var key in queue) {
      if (!Object.prototype.hasOwnProperty.call(queue, key)) continue;
      var entry = queue[key];
      var last = this.damagePairs[key];
      if (last !== undefined && now - last < this.config.damageCooldown) continue;
      this.damagePairs[key] = now;
      this.applyImpactDamage(entry.a, entry.b, entry.closingSpeed);
    }
  };
  // Damage grows with impact speed and with how heavy the other thing is (the ground counts as
  // the block's own weight), scaled by the material's toughness.
  SiegeWorld.prototype.applyImpactDamage = function (a, b, closingSpeed) {
    var cfg = this.config;
    var excess = closingSpeed - cfg.damageBase;
    if (!(excess > 0)) return;
    var cap = cfg.maxHitWeight;
    if (a && !a.isProjectile) {
      var wa = b ? b.mass : a.mass;
      this.applyDamage(a, excess * cfg.damageScale * Math.min(wa, cap) * Materials[a.material].toughness, 'impact');
    }
    if (b && !b.isProjectile) {
      var wb = a ? a.mass : b.mass;
      this.applyDamage(b, excess * cfg.damageScale * Math.min(wb, cap) * Materials[b.material].toughness, 'impact');
    }
  };
  SiegeWorld.prototype.applyDamage = function (body, damage, cause) {
    if (!body || !body.alive || body.isProjectile) return false;
    if (!(damage > 0)) return false;
    body.hp -= damage;
    this.emit({
      type: 'hit',
      id: body.id,
      material: body.material,
      x: body.x,
      y: body.y,
      damage: damage,
      cause: cause
    });
    if (body.hp <= 0) {
      this.destroyBody(body, cause);
      return true;
    }
    return false;
  };
  SiegeWorld.prototype.damageBody = function (id, damage) {
    for (var i = 0; i < this.bodies.length; i++) {
      if (this.bodies[i].id === id) return this.applyDamage(this.bodies[i], damage, 'diagnostic');
    }
    return false;
  };
  SiegeWorld.prototype.destroyBody = function (body, cause) {
    if (!body.alive) return;
    body.alive = false;
    body.hp = 0;
    this.removePhysicsBody(body);
    var isCrown = body.material === 'crown';
    var points = 0;
    if (isCrown) {
      if (!this.crownScored) {
        points = this.config.scoreCrown;
        this.crownScored = true;
        this.score += points;
      }
    } else {
      points = body.material === 'guard' ? this.config.scorePerGuard : this.config.scorePerBlock;
      this.score += points;
    }
    this.emit({
      type: 'destroy',
      id: body.id,
      material: body.material,
      x: body.x,
      y: body.y,
      angle: body.angle,
      hw: body.hw,
      hh: body.hh,
      vx: body.vx,
      vy: body.vy,
      points: points,
      cause: cause
    });
    if (body.material === 'powder') this.detonate(body);
  };
  // A barrel blast pushes nearby blocks away and slightly upward. The push is applied above each
  // block's centre, so tall pieces are tipped over rather than just slid.
  SiegeWorld.prototype.detonate = function (body) {
    if (body.exploded) return;
    body.exploded = true;
    this.explosionCount += 1;
    this.emit({ type: 'explode', id: body.id, x: body.x, y: body.y });
    var cfg = this.config;
    for (var i = 0; i < this.bodies.length; i++) {
      var other = this.bodies[i];
      if (other === body || !other.alive || other.isProjectile || !other.pb) continue;
      var dx = other.x - body.x;
      var dy = other.y - body.y;
      var d = Math.hypot(dx, dy);
      if (d >= cfg.blastRadius) continue;
      var falloff = 1 - d / cfg.blastRadius;
      var nx = 0, ny = -1;
      if (d > 0.001) {
        nx = dx / d;
        ny = dy / d;
      }
      var j = cfg.blastImpulse * falloff;
      var c = other.pb.getWorldCenter();
      var at = v2(c.x, c.y - other.hh * 0.5 / SCALE);
      other.pb.applyLinearImpulse(v2(nx * j, ny * j - cfg.blastLift * falloff), at, true);
      this.applyDamage(other, cfg.blastDamage * falloff, 'blast');
    }
  };
  SiegeWorld.prototype.checkCrownDisplacement = function () {
    var crown = this.crown;
    if (!crown) return;
    if (!crown.alive) {
      this.winRound();
      return;
    }
    var dx = crown.x - this.crownBaseline.x;
    var dy = crown.y - this.crownBaseline.y;
    var limit = this.config.crownDisplacement;
    if (dx * dx + dy * dy >= limit * limit) this.winRound();
  };
  SiegeWorld.prototype.winRound = function () {
    if (this.isTerminal()) return;
    this.state = 'WON';
    this.settleLeft = this.config.endSettle;
    this.score += this.config.scoreUnusedShot * this.shots;
    this.emit({
      type: 'win',
      level: this.level,
      score: this.score,
      shotsLeft: this.shots
    });
  };
  SiegeWorld.prototype.loseRound = function () {
    if (this.isTerminal()) return;
    this.state = 'LOST';
    this.settleLeft = this.config.endSettle;
    this.emit({ type: 'lose', level: this.level, score: this.score, reason: this.loseReason || 'shots' });
  };
  SiegeWorld.prototype.checkShotResolution = function (dt) {
    var cfg = this.config;
    var p = this.projectile;
    // Own goal: the boulder comes back down onto the player's own catapult. The round is lost.
    if (p.y < this.highest) this.highest = p.y;
    if (this.flightTime > 0.4 && p.vy > 0 && this.highest < Sling.y - CatapultZone.minRise &&
        p.x > CatapultZone.left && p.x < CatapultZone.right &&
        p.y > CatapultZone.top && p.y < World.groundY) {
      this.ownGoal();
      return;
    }
    var gone = p.x < -60 || p.x > World.width + 60 || p.y > World.height + 60;
    if (gone && p.pb) this.removePhysicsBody(p);
    var castleQuiet = true;
    var i, body;
    for (i = 0; i < this.bodies.length; i++) {
      body = this.bodies[i];
      if (!body.alive || body.isProjectile) continue;
      if (Math.hypot(body.vx, body.vy) > cfg.restSpeed || Math.abs(body.av) > cfg.restSpin) {
        castleQuiet = false;
        break;
      }
    }
    var boulderQuiet = gone || Math.hypot(p.vx, p.vy) < cfg.restSpeed;
    if (this.flightTime >= cfg.minFlightTime && castleQuiet && boulderQuiet) {
      this.quietTimer += dt;
    } else {
      this.quietTimer = 0;
    }
    if (this.quietTimer >= cfg.quietTime || this.flightTime >= cfg.shotTimeout) {
      this.resolveShot();
    }
  };
  SiegeWorld.prototype.ownGoal = function () {
    if (this.state !== 'FLYING') return;
    var p = this.projectile;
    this.emit({ type: 'ownGoal', x: p.x, y: p.y });
    this.removePhysicsBody(p);
    p.alive = false;
    this.loseReason = 'ownGoal';
    this.loseRound();
  };
  SiegeWorld.prototype.resolveShot = function () {
    if (this.state !== 'FLYING') return;
    // Fired the wrong way (to the left): the neighbour brings the boulder back, so the shot is not lost.
    if (this.backwards) {
      this.backwards = false;
      this.shots += 1;
      this.emit({ type: 'neighbour', shotsLeft: this.shots });
    }
    if (this.shots > 0) {
      this.state = 'READY';
      this.resetProjectile();
      this.emit({ type: 'ready', shotsLeft: this.shots });
    } else {
      this.loseRound();
    }
  };
  SiegeWorld.prototype.resetProjectile = function () {
    var p = this.projectile;
    this.removePhysicsBody(p);
    p.x = Sling.x;
    p.y = Sling.y;
    p.vx = 0;
    p.vy = 0;
    p.angle = 0;
    p.av = 0;
    p.alive = true;
    p.grounded = false;
  };
  SiegeWorld.prototype.launch = function (pull) {
    if (this.state !== 'READY') return false;
    if (!pull || typeof pull.x !== 'number' || typeof pull.y !== 'number' ||
        !isFinite(pull.x) || !isFinite(pull.y)) {
      return false;
    }
    var cfg = this.config;
    var mx = pull.x;
    var my = pull.y;
    var mag = Math.hypot(mx, my);
    if (mag < cfg.minPull) return false;
    if (mag > cfg.maxPull) {
      mx = mx / mag * cfg.maxPull;
      my = my / mag * cfg.maxPull;
    }
    this.state = 'FLYING';
    this.shots -= 1;
    this.backwards = mx > 0;            // pulled to the right of the catapult, so it flies left
    this.highest = Sling.y + my;
    this.flightTime = 0;
    this.quietTimer = 0;
    var p = this.projectile;
    this.removePhysicsBody(p);
    p.x = Sling.x + mx;
    p.y = Sling.y + my;
    p.vx = -mx * cfg.pullVelocity;
    p.vy = -my * cfg.pullVelocity;
    p.angle = 0;
    p.av = 0;
    p.alive = true;
    p.grounded = false;
    var pb = this.addPhysicsBody(p);
    pb.setLinearVelocity(v2(p.vx / SCALE, p.vy / SCALE));
    this.emit({ type: 'launch', x: p.x, y: p.y, vx: p.vx, vy: p.vy });
    return true;
  };
  SiegeWorld.prototype.snapshot = function () {
    return {
      version: VERSION,
      level: this.level,
      levelName: Levels[this.level].name,
      state: this.state,
      shots: this.shots,
      score: this.score,
      simTime: this.simTime,
      flightTime: this.flightTime,
      explosionCount: this.explosionCount,
      crownBaseline: { x: this.crownBaseline.x, y: this.crownBaseline.y },
      projectile: {
        x: this.projectile.x,
        y: this.projectile.y,
        vx: this.projectile.vx,
        vy: this.projectile.vy,
        alive: this.projectile.alive
      },
      bodies: this.bodies.map(function (b) {
        return {
          id: b.id,
          material: b.material,
          x: b.x,
          y: b.y,
          angle: b.angle,
          hw: b.hw,
          hh: b.hh,
          vx: b.vx,
          vy: b.vy,
          av: b.av,
          hp: b.hp,
          maxHp: b.maxHp,
          alive: b.alive,
          isProjectile: b.isProjectile
        };
      })
    };
  };

  global.FeltSiegeCore = {
    version: VERSION,
    SCALE: SCALE,
    World: World,
    Sling: Sling,
    CatapultZone: CatapultZone,
    BoulderSpec: BoulderSpec,
    Defaults: Defaults,
    Materials: Materials,
    Levels: Levels,
    createBody: createBody,
    pullFromAim: pullFromAim,
    DragBlock: DragBlock,
    TrajectoryPredictorBlock: TrajectoryPredictorBlock,
    SessionStorageBlock: SessionStorageBlock,
    FixedStepClockBlock: FixedStepClockBlock,
    SiegeWorld: SiegeWorld
  };
})(typeof window !== 'undefined' ? window : this);
