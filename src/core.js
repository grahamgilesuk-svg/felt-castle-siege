(function (global) {
  'use strict';

  var VERSION = '2.0.0';

  var World = { width: 1100, height: 620, groundY: 520 };
  var Sling = { x: 180, y: 400 };
  var BoulderSpec = { radius: 18, mass: 5 };

  var Defaults = {
    gravity: 650,
    maxPull: 110,
    minPull: 12,
    pullVelocity: 9,
    fixedDt: 1 / 120,
    solverIterations: 8,
    restitution: 0.12,
    restitutionMinSpeed: 120,
    friction: 0.35,
    correctionPercent: 0.8,
    correctionSlop: 0.05,
    groundDamping: 0.996,
    boulderBounce: 0.22,
    boulderBounceMinSpeed: 110,
    damageMinSpeed: 85,
    damageBase: 70,
    damageScale: 0.32,
    damageCooldown: 0.15,
    blastRadius: 150,
    blastDamage: 170,
    blastImpulse: 620,
    blastLift: 260,
    crownDisplacement: 42,
    shotTimeout: 12,
    quietTime: 0.65,
    minFlightTime: 1,
    settleTime: 1,
    restSpeed: 20,
    endSettle: 2.5,
    maxFrame: 0.1,
    scorePerBlock: 200,
    scoreCrown: 1000,
    scoreUnusedShot: 100,
    shotsPerAttempt: 3,
    scoreCap: 100000
  };

  var Materials = {
    glass: { mass: 1, hp: 24 },
    timber: { mass: 3, hp: 110 },
    stone: { mass: 11, hp: 240 },
    powder: { mass: 2, hp: 25 },
    crown: { mass: 1.5, hp: 30 },
    boulder: { mass: 5, hp: Infinity }
  };

  var Levels = [
    {
      name: 'Wooden outpost',
      blocks: [
        { id: 'barrier', material: 'glass', x: 690, y: 485, w: 18, h: 70 },
        { id: 'post-left', material: 'timber', x: 745, y: 475, w: 22, h: 90 },
        { id: 'post-right', material: 'timber', x: 855, y: 475, w: 22, h: 90 },
        { id: 'roof', material: 'timber', x: 800, y: 419, w: 150, h: 22 },
        { id: 'crown', material: 'crown', x: 800, y: 393, w: 34, h: 26 }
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
        { id: 'crown', material: 'crown', x: 870, y: 312, w: 34, h: 26 }
      ]
    }
  ];

  function clamp(value, min, max) {
    return value < min ? min : (value > max ? max : value);
  }

  function createBody(options) {
    var materialName = options.material || 'timber';
    var material = Materials[materialName] || Materials.timber;
    var isProjectile = !!options.isProjectile;
    var mass = isProjectile ? BoulderSpec.mass : material.mass;
    return {
      id: options.id || 'body',
      material: materialName,
      x: options.x,
      y: options.y,
      hw: options.w / 2,
      hh: options.h / 2,
      vx: 0,
      vy: 0,
      mass: mass,
      invMass: 1 / mass,
      hp: isProjectile ? Infinity : material.hp,
      maxHp: isProjectile ? Infinity : material.hp,
      alive: true,
      isProjectile: isProjectile,
      radius: isProjectile ? BoulderSpec.radius : 0,
      grounded: false,
      exploded: false
    };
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

  function PhysicsIntegratorBlock(config) {
    this.config = Object.assign({}, Defaults, config || {});
  }
  PhysicsIntegratorBlock.prototype.integrate = function (body, dt) {
    body.vy += this.config.gravity * dt;
    body.x += body.vx * dt;
    body.y += body.vy * dt;
  };
  PhysicsIntegratorBlock.prototype.ground = function (body, groundY) {
    body.grounded = false;
    var bottom = body.y + body.hh;
    if (bottom <= groundY) return;
    body.y = groundY - body.hh;
    if (body.vy > 0) {
      var bounce = 0;
      if (body.isProjectile && body.vy > this.config.boulderBounceMinSpeed) {
        bounce = this.config.boulderBounce;
      }
      body.vy = -body.vy * bounce;
      if (body.vy > -20) body.vy = 0;
    }
    body.grounded = true;
    body.vx *= this.config.groundDamping;
  };
  PhysicsIntegratorBlock.prototype.groundClamp = function (body, groundY) {
    var bottom = body.y + body.hh;
    if (bottom > groundY) {
      body.y = groundY - body.hh;
      if (body.vy > 0) body.vy = 0;
    }
  };

  function CollisionBlock(config) {
    this.config = Object.assign({}, Defaults, config || {});
  }
  CollisionBlock.prototype.circleBox = function (circle, box) {
    var r = circle.radius;
    var minX = box.x - box.hw, maxX = box.x + box.hw;
    var minY = box.y - box.hh, maxY = box.y + box.hh;
    var cx = clamp(circle.x, minX, maxX);
    var cy = clamp(circle.y, minY, maxY);
    var dx = circle.x - cx;
    var dy = circle.y - cy;
    var d2 = dx * dx + dy * dy;
    if (d2 > r * r) return null;
    var nx, ny, pen;
    if (d2 > 1e-9) {
      var d = Math.sqrt(d2);
      nx = dx / d;
      ny = dy / d;
      pen = r - d;
    } else {
      var left = circle.x - minX;
      var right = maxX - circle.x;
      var top = circle.y - minY;
      var bottom = maxY - circle.y;
      var minPen = Math.min(left, right, top, bottom);
      if (minPen === left) { nx = -1; ny = 0; pen = left + r; }
      else if (minPen === right) { nx = 1; ny = 0; pen = right + r; }
      else if (minPen === top) { nx = 0; ny = -1; pen = top + r; }
      else { nx = 0; ny = 1; pen = bottom + r; }
    }
    return { nx: nx, ny: ny, pen: pen };
  };
  CollisionBlock.prototype.boxBox = function (a, b) {
    var dx = b.x - a.x;
    var dy = b.y - a.y;
    var px = a.hw + b.hw - Math.abs(dx);
    var py = a.hh + b.hh - Math.abs(dy);
    if (px <= 0 || py <= 0) return null;
    var nx, ny, pen;
    if (px < py) {
      nx = dx < 0 ? -1 : 1;
      ny = 0;
      pen = px;
    } else {
      nx = 0;
      ny = dy < 0 ? -1 : 1;
      pen = py;
    }
    return { nx: nx, ny: ny, pen: pen };
  };
  CollisionBlock.prototype.contact = function (a, b) {
    var c = null;
    if (a.isProjectile && !b.isProjectile) {
      c = this.circleBox(a, b);
      if (c) { c.nx = -c.nx; c.ny = -c.ny; }
    } else if (b.isProjectile && !a.isProjectile) {
      c = this.circleBox(b, a);
    } else if (!a.isProjectile && !b.isProjectile) {
      c = this.boxBox(a, b);
    }
    if (!c) return null;
    var rvx = b.vx - a.vx;
    var rvy = b.vy - a.vy;
    c.closingSpeed = -(rvx * c.nx + rvy * c.ny);
    return c;
  };
  CollisionBlock.prototype.resolve = function (a, b, c) {
    var cfg = this.config;
    if (!(c.pen > 0)) return 0;
    var invSum = a.invMass + b.invMass;
    if (invSum <= 0) return 0;
    var correction = Math.max(c.pen - cfg.correctionSlop, 0) * cfg.correctionPercent / invSum;
    a.x -= c.nx * correction * a.invMass;
    a.y -= c.ny * correction * a.invMass;
    b.x += c.nx * correction * b.invMass;
    b.y += c.ny * correction * b.invMass;
    var rvx = b.vx - a.vx;
    var rvy = b.vy - a.vy;
    var rv = rvx * c.nx + rvy * c.ny;
    if (rv >= 0) return 0;
    var closing = -rv;
    var e = closing > cfg.restitutionMinSpeed ? cfg.restitution : 0;
    var j = -(1 + e) * rv / invSum;
    a.vx -= c.nx * j * a.invMass;
    a.vy -= c.ny * j * a.invMass;
    b.vx += c.nx * j * b.invMass;
    b.vy += c.ny * j * b.invMass;
    rvx = b.vx - a.vx;
    rvy = b.vy - a.vy;
    var rn = rvx * c.nx + rvy * c.ny;
    var tx = rvx - rn * c.nx;
    var ty = rvy - rn * c.ny;
    var tlen = Math.hypot(tx, ty);
    if (tlen > 1e-6) {
      tx /= tlen;
      ty /= tlen;
      var jt = -(rvx * tx + rvy * ty) / invSum;
      var maxFriction = cfg.friction * j;
      if (jt > maxFriction) jt = maxFriction;
      else if (jt < -maxFriction) jt = -maxFriction;
      a.vx -= tx * jt * a.invMass;
      a.vy -= ty * jt * a.invMass;
      b.vx += tx * jt * b.invMass;
      b.vy += ty * jt * b.invMass;
    }
    return closing;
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
    return { version: 2, unlocked: 0, selected: 0, bests: bests, muted: true };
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
    state.muted = raw.muted === undefined ? true : !!raw.muted;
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

  function SiegeWorld(config) {
    this.config = Object.assign({}, Defaults, config || {});
    this.integrator = new PhysicsIntegratorBlock(this.config);
    this.collision = new CollisionBlock(this.config);
    this.drag = new DragBlock(this.config);
    this.clock = new FixedStepClockBlock(this.config.fixedDt, this.config.maxFrame);
    this.levelCount = Levels.length;
    this.events = [];
    this.pendingDamage = Object.create(null);
    this.damagePairs = Object.create(null);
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
  SiegeWorld.prototype.reset = function (levelIndex) {
    var index = clamp(Math.floor(Number(levelIndex) || 0), 0, Levels.length - 1);
    this.level = index;
    var definition = Levels[index];
    this.bodies = [];
    for (var i = 0; i < definition.blocks.length; i++) {
      var block = definition.blocks[i];
      this.bodies.push(createBody({
        id: block.id || 'b' + i,
        material: block.material,
        x: block.x,
        y: block.y,
        w: block.w,
        h: block.h
      }));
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
    this.pendingDamage = Object.create(null);
    this.events = [];
    this.drag.cancel();
    this.clock.reset();
    var settleSteps = Math.round(this.config.settleTime / this.config.fixedDt);
    for (i = 0; i < settleSteps; i++) this.fixedStep(this.config.fixedDt);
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
  SiegeWorld.prototype.fixedStep = function (dt) {
    if (this.isTerminal()) { this.settleStep(dt); return; }
    this.simTime += dt;
    var flying = this.state === 'FLYING';
    if (flying) this.flightTime += dt;
    var bodies = this.bodies;
    var i, body;
    for (i = 0; i < bodies.length; i++) {
      body = bodies[i];
      if (!body.alive) continue;
      if (body.isProjectile && !flying) continue;
      this.integrator.integrate(body, dt);
      this.integrator.ground(body, World.groundY);
    }
    this.detectDamage(flying);
    this.processDamageQueue();
    this.resolvePairs(flying);
    if (flying) {
      this.checkCrownDisplacement();
      if (this.state === 'FLYING') this.checkShotResolution(dt);
    }
  };
  // After a round ends, the pieces keep moving and settle for endSettle seconds so nothing freezes
  // in mid-air (the owner's live test, 18 Dec 2026). No damage, score or state changes happen.
  SiegeWorld.prototype.settleStep = function (dt) {
    if (!(this.settleLeft > 0)) return;
    this.settleLeft -= dt;
    this.simTime += dt;
    var bodies = this.bodies;
    for (var i = 0; i < bodies.length; i++) {
      var body = bodies[i];
      if (!body.alive) continue;
      this.integrator.integrate(body, dt);
      this.integrator.ground(body, World.groundY);
    }
    this.resolvePairs(true);
  };
  SiegeWorld.prototype.detectDamage = function (flying) {
    this.pendingDamage = Object.create(null);
    var bodies = this.bodies;
    var n = bodies.length;
    for (var i = 0; i < n; i++) {
      var a = bodies[i];
      if (!a.alive) continue;
      for (var j = i + 1; j < n; j++) {
        var b = bodies[j];
        if (!a.alive || !b.alive) continue;
        if ((a.isProjectile || b.isProjectile) && !flying) continue;
        var contact = this.collision.contact(a, b);
        if (contact) this.recordDamage(a, b, contact.closingSpeed);
      }
    }
  };
  SiegeWorld.prototype.resolvePairs = function (flying) {
    var bodies = this.bodies;
    var n = bodies.length;
    var iter, i, j, a, b, contact, body;
    for (iter = 0; iter < this.config.solverIterations; iter++) {
      for (i = 0; i < n; i++) {
        a = bodies[i];
        for (j = i + 1; j < n; j++) {
          b = bodies[j];
          if (!a.alive || !b.alive) continue;
          if ((a.isProjectile || b.isProjectile) && !flying) continue;
          contact = this.collision.contact(a, b);
          if (!contact) continue;
          this.collision.resolve(a, b, contact);
        }
      }
      for (i = 0; i < n; i++) {
        body = bodies[i];
        if (body.alive && !(body.isProjectile && !flying)) {
          this.integrator.groundClamp(body, World.groundY);
        }
      }
    }
  };
  SiegeWorld.prototype.recordDamage = function (a, b, closingSpeed) {
    if (!(closingSpeed > this.config.damageMinSpeed)) return;
    var key = a.id < b.id ? a.id + '|' + b.id : b.id + '|' + a.id;
    var existing = this.pendingDamage[key];
    if (!existing || closingSpeed > existing.closingSpeed) {
      this.pendingDamage[key] = { a: a, b: b, closingSpeed: closingSpeed };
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
  SiegeWorld.prototype.applyImpactDamage = function (a, b, closingSpeed) {
    var cfg = this.config;
    var excess = closingSpeed - cfg.damageBase;
    if (!(excess > 0)) return;
    if (!a.isProjectile) this.applyDamage(a, excess * cfg.damageScale * Math.min(b.mass, 5), 'impact');
    if (!b.isProjectile) this.applyDamage(b, excess * cfg.damageScale * Math.min(a.mass, 5), 'impact');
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
    var isCrown = body.material === 'crown';
    var points = 0;
    if (isCrown) {
      if (!this.crownScored) {
        points = this.config.scoreCrown;
        this.crownScored = true;
        this.score += points;
      }
    } else {
      points = this.config.scorePerBlock;
      this.score += points;
    }
    this.emit({
      type: 'destroy',
      id: body.id,
      material: body.material,
      x: body.x,
      y: body.y,
      points: points,
      cause: cause
    });
    if (body.material === 'powder') this.detonate(body);
  };
  SiegeWorld.prototype.detonate = function (body) {
    if (body.exploded) return;
    body.exploded = true;
    this.explosionCount += 1;
    this.emit({ type: 'explode', id: body.id, x: body.x, y: body.y });
    var cfg = this.config;
    for (var i = 0; i < this.bodies.length; i++) {
      var other = this.bodies[i];
      if (other === body || !other.alive || other.isProjectile) continue;
      var dx = other.x - body.x;
      var dy = other.y - body.y;
      var d = Math.hypot(dx, dy);
      if (d >= cfg.blastRadius) continue;
      var falloff = 1 - d / cfg.blastRadius;
      var inv = 1 / Math.max(other.mass, 1);
      var nx = 0, ny = -1;
      if (d > 0.001) {
        nx = dx / d;
        ny = dy / d;
      }
      other.vx += nx * cfg.blastImpulse * falloff * inv;
      other.vy += (ny * cfg.blastImpulse * falloff - cfg.blastLift * falloff) * inv;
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
    this.emit({ type: 'lose', level: this.level, score: this.score });
  };
  SiegeWorld.prototype.checkShotResolution = function (dt) {
    var cfg = this.config;
    var p = this.projectile;
    var gone = p.x < -60 || p.x > World.width + 60 || p.y > World.height + 60;
    var castleQuiet = true;
    var i, body, speed;
    for (i = 0; i < this.bodies.length; i++) {
      body = this.bodies[i];
      if (!body.alive || body.isProjectile) continue;
      speed = Math.hypot(body.vx, body.vy);
      if (speed > cfg.restSpeed) {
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
  SiegeWorld.prototype.resolveShot = function () {
    if (this.state !== 'FLYING') return;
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
    p.x = Sling.x;
    p.y = Sling.y;
    p.vx = 0;
    p.vy = 0;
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
    this.flightTime = 0;
    this.quietTimer = 0;
    var p = this.projectile;
    p.x = Sling.x + mx;
    p.y = Sling.y + my;
    p.vx = -mx * cfg.pullVelocity;
    p.vy = -my * cfg.pullVelocity;
    p.alive = true;
    p.grounded = false;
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
          hw: b.hw,
          hh: b.hh,
          vx: b.vx,
          vy: b.vy,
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
    World: World,
    Sling: Sling,
    BoulderSpec: BoulderSpec,
    Defaults: Defaults,
    Materials: Materials,
    Levels: Levels,
    createBody: createBody,
    pullFromAim: pullFromAim,
    DragBlock: DragBlock,
    PhysicsIntegratorBlock: PhysicsIntegratorBlock,
    CollisionBlock: CollisionBlock,
    TrajectoryPredictorBlock: TrajectoryPredictorBlock,
    SessionStorageBlock: SessionStorageBlock,
    FixedStepClockBlock: FixedStepClockBlock,
    SiegeWorld: SiegeWorld
  };
})(typeof window !== 'undefined' ? window : this);
