// Authoritative volleyball simulation. No DOM / no rendering: runs in the browser,
// on the multiplayer host, and in Node tests.
import { COURT, BALL_R, PLAYER, PHYS_DT, G, GROUND_RESTITUTION, DIFFICULTY } from './constants.js';
import { integrate, solveLaunch, netCrossHeight, topspin, clamp, lerp, makeRng, dist, predict } from './physics.js';
import { Match, FORMATS } from './rules.js';
import { BotBrain } from './ai.js';

const BODY_MAX_SPEED = 11; // m/s on court – a sprinting human, with movement boost
const sideOfTeam = (t) => (t === 0 ? 1 : -1);
const teamOfSide = (s) => (s === 1 ? 0 : 1);

export class Game {
  constructor(opts = {}) {
    this.teamSize = opts.teamSize || 1;
    this.format = opts.format || FORMATS.single;
    this.practice = !!opts.practice;
    this.rng = makeRng(opts.seed || ((Math.random() * 1e9) | 0));
    this.match = new Match(this.format, this.teamSize, opts.firstServer ?? 0);
    this.players = [];
    this.bots = new Map();
    this.time = 0;
    this.acc = 0;
    this.state = 'countdown';
    this.countdownLen = opts.countdown ?? 3;
    this.stateT = this.countdownLen;
    this.paused = false;
    this.events = [];
    this.lastPoint = null;
    this.lastResult = null;
    this.rallyHits = 0;
    this.stats = { rallies: 0, maxRally: 0, hits: {} };
    this.ball = {
      p: [0, 1, 6], v: [0, 0, 0], w: [0, 0, 0],
      held: null, tossed: false, lastTouch: null, touchSide: 1, touches: 0,
      side: 1, hitId: 0, dead: false,
    };
  }

  // ---------- setup ----------
  addPlayer({ id, team, name = 'Player', bot = false, difficulty = 'medium' }) {
    const slot = this.players.filter((p) => p.team === team).length;
    const pl = {
      id, team, slot, side: sideOfTeam(team), name, bot, difficulty: bot ? difficulty : null,
      x: 0, y: 0, z: sideOfTeam(team) * 5, vx: 0, vy: 0, vz: 0,
      onGround: true, jumpCd: 0, landT: -9, speedMul: 1,
      input: { jx: 0, jy: 0 }, aim: null, pend: [0, 0], bvx: 0, bvz: 0,
      act: null, actCd: 0, serveHold: null, lastHitT: -9, lastHitKind: null, bodyCd: 0,
      anim: 'ready', animT: 0, scatter: 0,
    };
    if (bot) pl.scatter = DIFFICULTY[difficulty].scatter;
    this.players.push(pl);
    if (bot) this.bots.set(id, new BotBrain(this, pl, difficulty));
    return pl;
  }
  player(id) { return this.players.find((p) => p.id === id); }
  teammates(pl) { return this.players.filter((p) => p.team === pl.team && p !== pl); }
  get server() {
    const t = this.match.serverTeam;
    const team = this.players.filter((p) => p.team === t).sort((a, b) => a.slot - b.slot);
    if (!team.length) return null;
    return team[this.match.serveIdx[t] % team.length];
  }

  start() { this.resetForServe(); this.state = 'countdown'; this.stateT = this.countdownLen; this.emit({ type: 'countdown' }); }

  resetForServe() {
    const srv = this.server;
    for (const pl of this.players) {
      const s = pl.side;
      pl.vx = pl.vz = pl.vy = 0; pl.y = 0; pl.onGround = true; pl.act = null; pl.serveHold = null; pl.actCd = 0; pl.jumpCd = 0;
      if (this.teamSize === 1) { pl.x = 0; pl.z = s * 5.5; }
      else { pl.x = (pl.slot === 0 ? -1.8 : 1.8) * s; pl.z = s * (pl.slot === 0 ? 5.5 : 3.0); }
      if (pl === srv) { pl.x = s * 1.5; pl.z = s * 9.7; }
      else if (srv && pl.team === srv.team && this.teamSize > 1) { pl.x = 0; pl.z = s * 2.2; }
      // body-tracked players restart from their START mark (back-centre of their real play area)
      if (pl.home) { pl.x = pl.home[0]; pl.z = pl.home[1]; pl.pend[0] = pl.pend[1] = 0; }
    }
    const b = this.ball;
    b.held = srv ? srv.id : null; b.tossed = false; b.dead = false;
    b.v = [0, 0, 0]; b.w = [0, 0, 0]; b.lastTouch = null; b.touches = 0;
    b.touchSide = srv ? srv.side : 1; b.side = b.touchSide; b.hitId++;
    if (srv) b.p = this.handPos(srv);
    this.rallyHits = 0;
    for (const bot of this.bots.values()) bot.reset();
  }

  handPos(pl) { return [pl.x + pl.side * 0.18, pl.y + 1.05, pl.z - pl.side * 0.4]; }

  emit(e) { e.t = this.time; this.events.push(e); }
  drainEvents() { const e = this.events; this.events = []; return e; }

  // ---------- input API (used by touch controls, network and AI) ----------
  setInput(id, jx, jy) {
    const pl = this.player(id); if (!pl) return;
    pl.input.jx = clamp(jx, -1, 1); pl.input.jy = clamp(jy, -1, 1);
  }
  // Real-world body movement (phone tracking / step counting), already converted to court metres
  // in world coordinates. It is applied over the next frames at up to BODY_MAX_SPEED.
  addDisplacement(id, dx, dz) {
    const pl = this.player(id); if (!pl || !Number.isFinite(dx) || !Number.isFinite(dz)) return;
    pl.pend[0] += dx; pl.pend[1] += dz;
    const b = Math.hypot(pl.pend[0], pl.pend[1]);
    if (b > 4) { pl.pend[0] *= 4 / b; pl.pend[1] *= 4 / b; } // never let a backlog build up
  }
  // Body movement with a mapped play area: the court spot that matches where the player really is.
  // The player runs there at up to BODY_MAX_SPEED (so tracking glitches can't teleport anyone).
  setBodyTarget(id, x, z) {
    const pl = this.player(id); if (!pl || !Number.isFinite(x) || !Number.isFinite(z)) return;
    pl.pend[0] = x - pl.x; pl.pend[1] = z - pl.z;
    const b = Math.hypot(pl.pend[0], pl.pend[1]);
    if (b > 4) { pl.pend[0] *= 4 / b; pl.pend[1] *= 4 / b; }
  }
  setHome(id, x, z) { const pl = this.player(id); if (pl) pl.home = [x, z]; }
  press(id, action, look) {
    const pl = this.player(id);
    if (!pl || this.paused || this.state === 'matchEnd') return false;
    if (action === 'hitL' || action === 'hitR') {
      // where the player is looking, relative to facing the net: yaw (+ = right), pitch (+ = up), radians
      const y = Array.isArray(look) && Number.isFinite(look[0]) ? clamp(look[0], -1.4, 1.4) : 0;
      const p = Array.isArray(look) && Number.isFinite(look[1]) ? clamp(look[1], -1.4, 1.5) : 0.3;
      pl.look = [y, p];
    }
    if (action === 'jump') return this.tryJump(pl);
    if (action === 'serve') return this.pressServe(pl);
    if (action === 'throw' && this.state === 'serve') return this.toss(pl);
    return this.arm(pl, action);
  }
  release(id, action, powerOverride) {
    const pl = this.player(id); if (!pl) return;
    if (action === 'serve') this.releaseServe(pl, powerOverride);
  }

  canAct() { return this.state === 'rally' || this.state === 'free' || this.state === 'serve'; }

  tryJump(pl) {
    if (!pl.onGround || pl.jumpCd > 0 || !this.canAct()) return false;
    const hs = Math.hypot(pl.vx + pl.bvx, pl.vz + pl.bvz);
    let v = PLAYER.jumpV;
    if (hs > 2.0) v = lerp(PLAYER.jumpV, PLAYER.highJumpV, clamp((hs - 2.0) / 2.4, 0, 1)); // approach = high jump
    if (pl.act && pl.act.kind === 'block' && !pl.act.done) v = PLAYER.blockJumpV;
    pl.vy = v; pl.onGround = false;
    if (pl.act && !pl.act.done && this.time - pl.act.t0 < 0.2) pl.act.until = Infinity; // JUMP + action combo
    this.emit({ type: 'jump', pid: pl.id, high: v > PLAYER.jumpV + 0.2 });
    return true;
  }

  arm(pl, kind) {
    if (!this.canAct()) return false;
    if (this.state === 'serve' && kind !== 'serve') return false;
    // one action at a time: a different button within 0.12 s replaces a mis-tap, otherwise wait for the cooldown
    if (pl.actCd > 0 && pl.act && this.time - pl.act.t0 > 0.12) return false;
    const air = !pl.onGround;
    const win = { pass: 0.42, set: 0.42, spike: 0.38, block: 0.6, throw: 0.4, serve: 0.38, hitL: 0.45, hitR: 0.45 }[kind] ?? 0.4;
    pl.act = { kind, t0: this.time, until: air ? Infinity : this.time + win, done: false, power: 0.7 };
    pl.actCd = 0.38;
    this.emit({ type: 'arm', pid: pl.id, kind });
    return true;
  }

  pressServe(pl) {
    if (this.state !== 'serve' || pl !== this.server) { this.emit({ type: 'hint', pid: pl.id, text: 'Not your serve' }); return false; }
    pl.serveHold = this.time;
    return true;
  }
  releaseServe(pl, powerOverride) {
    if (pl.serveHold == null) return;
    const held = this.time - pl.serveHold;
    pl.serveHold = null;
    const power = powerOverride ?? (held < 0.12 ? 0.62 : clamp(0.3 + (held / 0.9) * 0.7, 0.3, 1));
    if (this.state !== 'serve' || pl !== this.server) return;
    const b = this.ball;
    if (b.held === pl.id) this.doServe(pl, 'under', power, 0.9);
    else if (b.tossed) { this.arm(pl, 'serve'); pl.act.power = power; }
  }
  servePowerPreview(pl) {
    if (pl.serveHold == null) return 0;
    return clamp(0.3 + ((this.time - pl.serveHold) / 0.9) * 0.7, 0.3, 1);
  }

  toss(pl) {
    const b = this.ball;
    if (this.state !== 'serve' || pl !== this.server || b.held !== pl.id) return false;
    const f = -pl.side;
    const high = pl.input.jy > 0.3 || Math.hypot(pl.vx, pl.vz) > 1.5;
    b.held = null; b.tossed = true; b.hitId++;
    b.p = [pl.x - pl.side * 0.1, pl.y + 1.55, pl.z + f * 0.35];
    b.v = high ? [0, 6.0, f * 1.25] : [0, 4.3, f * 0.18];
    b.w = [0, 0, 0];
    pl.act = { kind: 'toss', t0: this.time, until: this.time + 0.3, done: true, power: 0 };
    this.emit({ type: 'toss', pid: pl.id, high });
    return true;
  }

  // ---------- main loop ----------
  update(dt) {
    if (this.paused) return;
    this.acc += Math.min(dt, 0.1);
    while (this.acc >= PHYS_DT) { this.step(PHYS_DT); this.acc -= PHYS_DT; }
  }

  step(dt) {
    this.time += dt;
    // state machine
    if (this.state === 'countdown') {
      this.stateT -= dt;
      if (this.stateT <= 0) { this.state = 'serve'; this.emit({ type: 'whistle' }); }
    } else if (this.state === 'point') {
      this.stateT -= dt;
      if (this.stateT <= 0) this.afterPoint();
    } else if (this.state === 'setBreak') {
      this.stateT -= dt;
      if (this.stateT <= 0) { this.resetForServe(); this.state = 'serve'; this.emit({ type: 'whistle' }); }
    }

    for (const bot of this.bots.values()) bot.update(dt);
    for (const pl of this.players) this.movePlayer(pl, dt);
    this.stepBall(dt);
    for (const pl of this.players) this.updateAnim(pl, dt);
  }

  movePlayer(pl, dt) {
    const s = pl.side;
    const frozen = this.state === 'countdown' || this.state === 'setBreak' || this.state === 'matchEnd';
    let mx = frozen ? 0 : pl.input.jx * s, mz = frozen ? 0 : -pl.input.jy * s;
    const m = Math.hypot(mx, mz); if (m > 1) { mx /= m; mz /= m; }
    const sp = PLAYER.runSpeed * pl.speedMul;
    const a = PLAYER.accel * (pl.onGround ? 1 : PLAYER.airControl) * dt;
    pl.vx += clamp(mx * sp - pl.vx, -a, a);
    pl.vz += clamp(mz * sp - pl.vz, -a, a);
    pl.x += pl.vx * dt; pl.z += pl.vz * dt;
    // body movement
    let bx = 0, bz = 0;
    if (frozen) { pl.pend[0] = pl.pend[1] = 0; }
    else if (pl.pend[0] || pl.pend[1]) {
      const d = Math.hypot(pl.pend[0], pl.pend[1]), max = BODY_MAX_SPEED * dt;
      const k = d > max ? max / d : 1;
      bx = pl.pend[0] * k; bz = pl.pend[1] * k;
      pl.x += bx; pl.z += bz; pl.pend[0] -= bx; pl.pend[1] -= bz;
      if (Math.abs(pl.pend[0]) < 1e-4) pl.pend[0] = 0;
      if (Math.abs(pl.pend[1]) < 1e-4) pl.pend[1] = 0;
    }
    const kb = Math.min(1, dt * 12);
    pl.bvx += (bx / dt - pl.bvx) * kb; pl.bvz += (bz / dt - pl.bvz) * kb;
    // boundaries
    const maxX = COURT.halfW + COURT.freeZone, maxZ = COURT.halfL + COURT.freeZone;
    if (Math.abs(pl.x) > maxX) { pl.x = Math.sign(pl.x) * maxX; pl.vx = 0; }
    const zs = pl.z * s;
    if (zs < PLAYER.netGap) { pl.z = s * PLAYER.netGap; pl.vz = 0; } // net collision for players
    if (zs > maxZ) { pl.z = s * maxZ; pl.vz = 0; }
    // server stays behind the end line until the ball is hit (may jump over it)
    if (this.state === 'serve' && pl === this.server && pl.onGround && pl.z * s < COURT.halfL + 0.15) pl.z = s * (COURT.halfL + 0.15);
    // vertical
    if (!pl.onGround) {
      pl.vy -= G * dt; pl.y += pl.vy * dt;
      if (pl.y <= 0) {
        pl.y = 0; pl.vy = 0; pl.onGround = true; pl.landT = this.time; pl.jumpCd = PLAYER.jumpCooldown;
        if (pl.act && pl.act.until === Infinity) pl.act.until = this.time;
        this.emit({ type: 'land', pid: pl.id });
      }
    } else if (pl.jumpCd > 0) pl.jumpCd -= dt;
    if (pl.actCd > 0) pl.actCd -= dt;
    if (pl.bodyCd > 0) pl.bodyCd -= dt;
  }

  updateAnim(pl, dt) {
    let a = 'ready';
    const sp = Math.hypot(pl.vx + pl.bvx, pl.vz + pl.bvz);
    if (this.state === 'point' && this.lastPoint) a = this.lastPoint.team === pl.team ? 'celebrate' : 'sad';
    else if (this.state === 'matchEnd') a = this.match.winner === pl.team ? 'celebrate' : 'sad';
    else if (this.time - pl.lastHitT < 0.3 && (pl.lastHitKind === 'spike' || pl.lastHitKind === 'serve')) a = 'swing';
    else if (this.time - pl.lastHitT < 0.35 && pl.lastHitKind === 'serve-under') a = 'swingUnder';
    else if (pl.act && this.time - pl.act.t0 < 0.55 && (pl.act.kind !== 'toss' || this.time - pl.act.t0 < 0.4)) a = pl.act.kind === 'serve' ? (pl.lastHitKind === 'serve-under' ? 'serveUnder' : 'serveOver') : pl.act.kind;
    else if (pl.act && pl.act.until === Infinity && !pl.act.done) a = pl.act.kind;
    else if (this.state === 'serve' && pl === this.server && this.ball.held === pl.id) a = 'holdBall';
    else if (!pl.onGround) a = 'jump';
    else if (this.time - pl.landT < 0.22) a = 'land';
    else if (sp > 0.5) a = 'run';
    if (a !== pl.anim) { pl.anim = a; pl.animT = 0; } else pl.animT += dt;
  }

  // ---------- ball ----------
  stepBall(dt) {
    const b = this.ball;
    if (b.held != null) {
      const pl = this.player(b.held);
      if (pl) b.p = this.handPos(pl);
      return;
    }
    if (b.dead) return;
    const prevZ = b.p[2];
    integrate(b.p, b.v, b.w, dt);
    const live = this.state === 'rally' || this.state === 'free' || this.state === 'serve';

    // net plane crossing
    if ((prevZ > 0) !== (b.p[2] > 0)) this.netCross(prevZ > 0 ? 1 : -1);

    // contacts with players
    if (live) {
      for (const pl of this.players) {
        if (pl.act && !pl.act.done && this.time <= pl.act.until) {
          if (pl.act.kind === 'block') this.checkBlock(pl);
          else this.checkHit(pl);
        }
      }
      if (this.state !== 'serve') for (const pl of this.players) this.checkBody(pl);
    }

    // ground
    if (b.p[1] <= BALL_R && b.v[1] < 0) {
      const sp = Math.abs(b.v[1]);
      if (this.state === 'serve' && b.tossed) {
        // dropped toss: give the ball back to the server (re-toss)
        const srv = this.server; b.tossed = false; b.held = srv?.id ?? null; b.v = [0, 0, 0];
        if (srv) srv.act = null;
        this.emit({ type: 'retoss' });
        return;
      }
      b.p[1] = BALL_R;
      b.v[1] = -b.v[1] * GROUND_RESTITUTION;
      if (Math.abs(b.v[1]) < 0.7) b.v[1] = 0;
      b.v[0] *= 0.72; b.v[2] *= 0.72; b.w[0] *= 0.5; b.w[1] *= 0.5; b.w[2] *= 0.5;
      b.hitId++;
      this.emit({ type: 'bounce', speed: sp, p: b.p.slice() });
      if (this.state === 'rally') this.judgeLanding();
      else if (this.state === 'free') { this.emit({ type: 'drop', p: b.p.slice() }); this.state = 'freeDone'; }
    }
    if (b.p[1] <= BALL_R + 0.001 && b.v[1] === 0) {
      const k = 1 - 2.2 * dt; b.v[0] *= k; b.v[2] *= k;
      if (Math.hypot(b.v[0], b.v[2]) < 0.05) b.dead = true;
    }
  }

  netCross(fromSide) {
    const b = this.ball;
    const [x, y] = b.p;
    const live = this.state === 'rally' || this.state === 'free';
    if (Math.abs(x) <= COURT.antennaX + 0.6 && y + BALL_R > COURT.netBottom && y - BALL_R < COURT.netTop) {
      if (y < COURT.netTop - BALL_R * 0.35) {
        // into the net mesh: bounce back weakly on the same side
        b.p[2] = fromSide * (BALL_R + 0.03);
        b.v[2] *= -0.2; b.v[0] *= 0.55; b.v[1] *= 0.35; b.w = [0, 0, 0];
        b.hitId++;
        this.emit({ type: 'net', p: b.p.slice(), cord: false });
        return;
      }
      // net cord: slows down, pops up, carries on over
      b.v[2] *= 0.45; b.v[1] = Math.abs(b.v[1]) * 0.3 + 0.7; b.hitId++;
      this.emit({ type: 'net', p: b.p.slice(), cord: true });
    }
    if (!live) return;
    const offender = b.lastTouch ? b.lastTouch.side : fromSide;
    if (Math.abs(x) > COURT.antennaX + BALL_R) return this.fault(offender, 'Outside the antenna');
    if (y < COURT.netBottom) return this.fault(offender, 'Under the net');
    b.side = -fromSide; b.touchSide = -fromSide; b.touches = 0;
    this.emit({ type: 'cross', to: -fromSide });
  }

  judgeLanding() {
    const b = this.ball;
    const [x, , z] = b.p;
    const inside = Math.abs(x) <= COURT.halfW + BALL_R && Math.abs(z) <= COURT.halfL + BALL_R;
    const landSide = z >= 0 ? 1 : -1;
    if (inside) this.pointTo(teamOfSide(-landSide), landSide === b.lastTouch?.side ? 'Ball down' : 'Ball in!', b.p);
    else {
      const off = b.lastTouch ? b.lastTouch.side : landSide;
      this.pointTo(teamOfSide(-off), 'Ball out', b.p);
    }
  }

  fault(side, reason) { this.pointTo(teamOfSide(-side), reason, this.ball.p); }

  pointTo(team, reason, p) {
    if (this.state !== 'rally') return;
    this.stats.rallies++; this.stats.maxRally = Math.max(this.stats.maxRally, this.rallyHits);
    if (this.practice) {
      this.lastPoint = { team, reason, p: p?.slice() };
      this.emit({ type: 'practicePoint', team, reason });
      this.state = 'point'; this.stateT = 1.6;
      return;
    }
    const res = this.match.pointTo(team);
    this.lastPoint = { team, reason, p: p?.slice(), ...res };
    this.state = 'point'; this.stateT = res.matchWon ? 2.5 : 2.3;
    this.emit({ type: 'point', team, reason, setWon: res.setWon, matchWon: res.matchWon });
  }

  afterPoint() {
    const lp = this.lastPoint;
    if (this.match.winner >= 0) { this.state = 'matchEnd'; this.emit({ type: 'match', winner: this.match.winner }); return; }
    if (lp && lp.setWon) { this.state = 'setBreak'; this.stateT = 3; this.emit({ type: 'setEnd' }); return; }
    this.resetForServe();
    this.state = 'serve';
    this.emit({ type: 'whistle' });
  }

  // ---------- touches ----------
  registerTouch(pl, kind) {
    const b = this.ball;
    const s = pl.side;
    this.rallyHits++;
    this.stats.hits[kind] = (this.stats.hits[kind] || 0) + 1;
    b.hitId++;
    if (kind === 'block') {
      // a block does not count as one of the three touches; the attacking team gets three new touches
      if (b.p[2] * s < 0) { b.touchSide = -s; b.touches = 0; }
      b.lastTouch = { pid: pl.id, side: s, kind };
      return true;
    }
    if (kind === 'serve') { b.lastTouch = { pid: pl.id, side: s, kind }; b.touchSide = s; b.touches = 0; return true; }
    if (b.touchSide !== s) { b.touchSide = s; b.touches = 0; }
    b.touches++;
    const lt = b.lastTouch;
    b.lastTouch = { pid: pl.id, side: s, kind };
    if (b.touches > 3) { this.fault(s, 'Four touches'); return false; }
    if (this.teamSize > 1 && lt && lt.pid === pl.id && lt.kind !== 'block' && lt.side === s && b.touches > 1) {
      this.fault(s, 'Double contact'); return false;
    }
    return true;
  }

  reach(pl, kind) {
    const s = pl.side, f = -s;
    const b = this.ball.p;
    if (b[2] * s < -0.15) return null; // cannot reach over the net
    const y = pl.y;
    let hp, r;
    switch (kind) {
      case 'pass': {
        hp = [pl.x, y + 0.8, pl.z + f * 0.45];
        const dh = Math.hypot(b[0] - hp[0], b[2] - hp[2]);
        if (dh > 1.2 || b[1] < y + 0.12 || b[1] > y + 1.55) return null;
        return { q: 1 - dh / 1.2 * 0.7 - Math.abs(b[1] - hp[1]) * 0.25 };
      }
      case 'hitL': case 'hitR': {
        // that hand can reach anywhere from knee height to full stretch (higher when jumping)
        const hand = kind === 'hitR' ? 1 : -1;
        const hx = pl.x + hand * 0.32 * s, hz = pl.z + f * 0.35;
        const cy = clamp(b[1], y + 0.3, y + 2.5);
        const d = Math.hypot(b[0] - hx, b[1] - cy, b[2] - hz);
        if (d > 0.95) return null;
        return { q: 1 - (d / 0.95) * 0.6 };
      }
      case 'set': hp = [pl.x, y + 2.1, pl.z + f * 0.2]; r = 0.95; if (b[1] < y + 1.45) return null; break;
      case 'spike': hp = [pl.x + s * 0.15, y + 2.4, pl.z + f * 0.35]; r = 1.0; if (b[1] < y + 1.6) return null; break;
      case 'throw': hp = [pl.x, y + 1.3, pl.z + f * 0.3]; r = 1.15; break;
      case 'serve': hp = [pl.x + s * 0.15, y + 2.25, pl.z + f * 0.3]; r = 1.0; break;
      default: return null;
    }
    const d = dist(b, hp);
    if (d > r) return null;
    return { q: 1 - (d / r) * 0.7 };
  }

  checkHit(pl) {
    const b = this.ball;
    if (b.held != null || this.time - pl.lastHitT < 0.25) return;
    const kind = pl.act.kind;
    if (this.state === 'serve') {
      if (kind !== 'serve' || pl !== this.server || !b.tossed) return;
      const r = this.reach(pl, 'serve');
      if (!r) return;
      this.doServe(pl, pl.onGround ? 'over' : 'jump', pl.act.power, r.q);
      pl.act.done = true;
      return;
    }
    if (kind === 'serve') return;
    const r = this.reach(pl, kind);
    if (!r) return;
    pl.act.done = true;
    this.doHit(pl, kind, clamp(r.q, 0, 1));
  }

  scatter(pl, base, q) {
    const mag = (1 - q) * base + pl.scatter * (pl.bot ? 1 : 0);
    const a = this.rng() * Math.PI * 2, r = mag * Math.sqrt(this.rng());
    return [Math.cos(a) * r, Math.sin(a) * r];
  }

  // make sure a trajectory clears the net; lengthen flight time (loftier shot) if needed
  clearNet(p0, target, T, w, maxIter = 6) {
    let v = solveLaunch(p0, target, T, w);
    for (let i = 0; i < maxIter; i++) {
      const c = netCrossHeight(p0, v, w, T + 1);
      if (!c || c[1] > COURT.netTop + BALL_R + 0.1) break;
      T *= 1.13;
      v = solveLaunch(p0, target, T, w);
    }
    return v;
  }

  doServe(pl, type, power, q) {
    const b = this.ball, s = pl.side, f = -s;
    const aim = pl.aim || pl.input;
    const depth = aim.jy < -0.3 ? 7.6 : aim.jy > 0.3 ? 3.8 : 6.0;
    const [ex, ez] = this.scatter(pl, 1.2, q);
    const target = [clamp(aim.jx * 3.6 * s, -3.9, 3.9) + ex, BALL_R, f * depth + ez];
    if (b.held === pl.id) b.p = this.handPos(pl);
    b.held = null; b.tossed = false;
    let T, w;
    const dir = [target[0] - b.p[0], 0, target[2] - b.p[2]];
    if (type === 'under') { T = 2.1 - 0.55 * power; w = topspin(dir, -4); }
    else if (type === 'over') { T = 1.6 - 0.5 * power; w = power > 0.75 ? topspin(dir, 20 * power) : [0, 0, 0]; }
    else { T = 1.05 - 0.32 * power; w = topspin(dir, 45 * power); }
    b.w = w;
    b.v = this.clearNet(b.p, target, T, w);
    pl.lastHitT = this.time; pl.lastHitKind = type === 'under' ? 'serve-under' : 'serve';
    if (pl.act) pl.act.done = true; else pl.act = { kind: 'serve', t0: this.time, until: this.time, done: true };
    this.state = 'rally';
    this.registerTouch(pl, 'serve');
    this.emit({ type: 'hit', kind: 'serve', serve: type, pid: pl.id, power, p: b.p.slice(), speed: Math.hypot(...b.v) });
  }

  doHit(pl, kind, q) {
    const b = this.ball, s = pl.side, f = -s;
    const aim = pl.aim || pl.input;
    const jx = aim.jx || 0, jy = aim.jy || 0;
    let target, T, w = [0, 0, 0], v = null, power = 0.4;
    if (kind === 'pass') {
      if (jy > 0.55) {
        const [ex, ez] = this.scatter(pl, 1.4, q);
        target = [clamp(pl.x * 0.3 + jx * 3.4 * s, -3.8, 3.8) + ex, BALL_R, f * lerp(4.5, 7.0, this.rng()) + ez];
        T = 1.6;
        v = this.clearNet(b.p, target, T, w);
      } else {
        const mate = this.teammates(pl)[0];
        const [ex, ez] = this.scatter(pl, 1.3, q);
        const sx = mate ? clamp(mate.x * 0.5, -2.5, 2.5) : clamp(pl.x * 0.5 + jx * 2.0 * s, -3, 3);
        target = [sx + ex, 2.35, s * 2.1 + ez * 0.6];
        if (target[2] * s < 0.6) target[2] = s * 0.6;
        T = 1.45;
      }
      w = [this.rng() - 0.5, 0, this.rng() - 0.5];
    } else if (kind === 'set') {
      const [ex, ez] = this.scatter(pl, 0.9, q);
      if (jy > 0.6) {
        target = [clamp(pl.x + jx * 2.5 * s, -4, 4) + ex, BALL_R, f * 2.3 + ez * 0.5];
        T = 1.0;
        v = this.clearNet(b.p, target, T, w);
      } else {
        target = [clamp(pl.x * 0.4 + jx * 3.2 * s, -3.6, 3.6) + ex * 0.7, 2.95, s * 1.2 + ez * 0.4];
        if (target[2] * s < 0.55) target[2] = s * 0.55;
        T = 1.3;
      }
    } else if (kind === 'spike') {
      const air = !pl.onGround;
      power = (air ? 1 : 0.6) * (0.55 + 0.45 * q) * (pl.powerMul ?? 1);
      const depth = jy < -0.35 ? 7.8 : jy > 0.4 ? 3.0 : 5.8;
      const [ex, ez] = this.scatter(pl, 1.0, q);
      target = [clamp(pl.x * 0.3 + jx * 3.8 * s, -4.1, 4.1) + ex, BALL_R, f * depth + ez];
      const dh = Math.hypot(target[0] - b.p[0], target[2] - b.p[2]);
      T = dh / ((12 + 15 * power) * 0.9);
      w = topspin([target[0] - b.p[0], 0, target[2] - b.p[2]], 20 + 30 * power);
      v = this.clearNet(b.p, target, T, w, 7);
    } else if (kind === 'throw') {
      v = [jx * s * 0.8, 5.2, f * 0.5];
    } else if (kind === 'hitL' || kind === 'hitR') {
      // LEFT / RIGHT HAND tap: the ball goes where you look
      const [yaw, pitch] = pl.look || [0, 0.3];
      const high = b.p[1] > pl.y + 2.0, air = !pl.onGround;
      let el, speed;
      if (pitch < -0.05 && high) {                 // looking down at a high ball: a smash
        el = Math.max(-0.6, pitch); speed = (air ? 19 : 14) * (0.8 + 0.2 * q); power = air ? 0.95 : 0.7;
      } else if (pitch > 0.6) {                    // looking up: the ball goes up (lob / set)
        el = Math.min(1.45, pitch + 0.1); speed = 7.5 + 2.5 * Math.min(1, (pitch - 0.6) / 0.8); power = 0.3;
      } else {                                     // looking ahead (or down at a low ball): a forward hit
        el = pitch + 0.2; speed = (air ? 13 : 11) * (0.85 + 0.15 * q); power = 0.55;
      }
      const err = (1 - q) * 0.12 + pl.scatter * 0.05;
      const yw = yaw + (this.rng() - 0.5) * err, e = el + (this.rng() - 0.5) * err;
      const h = Math.cos(e) * speed;
      // player frame: right = (s,0,0), forward (towards the net) = (0,0,-s)
      v = [Math.sin(yw) * h * s, Math.sin(e) * speed, -Math.cos(yw) * h * s];
      w = el < 0.3 ? topspin(v, 10 + 25 * power) : [0, 0, 0];
    }
    if (!v) v = solveLaunch(b.p, target, T, w);
    b.v = v; b.w = w;
    pl.lastHitT = this.time; pl.lastHitKind = kind;
    const ok = this.registerTouch(pl, kind);
    this.emit({ type: 'hit', kind, pid: pl.id, power, q, p: b.p.slice(), speed: Math.hypot(...v), ok });
  }

  checkBlock(pl) {
    const b = this.ball, s = pl.side, f = -s;
    if (this.time - pl.lastHitT < 0.3) return;
    if (!b.lastTouch || b.lastTouch.side === s) return;      // only opponent attacks are blocked
    if (b.v[2] * s <= 0) return;                             // ball must be coming towards us
    const cz = pl.z + f * 0.28;
    const top = pl.y + 2.5 + (pl.onGround ? 0 : 0.12), bot = pl.y + 1.85;
    const [x, y, z] = b.p;
    if (Math.abs(x - pl.x) > 0.62 + BALL_R || Math.abs(z - cz) > 0.4 + BALL_R || y < bot - BALL_R || y > top + BALL_R) return;
    const stuff = top > COURT.netTop + 0.12 && y > COURT.netTop - 0.05;
    if (stuff) {
      b.v = [b.v[0] * 0.3 + (this.rng() - 0.5) * 1.5, -Math.abs(b.v[1]) * 0.25 - 1.2, -b.v[2] * 0.5];
    } else {
      b.v = [b.v[0] * 0.45, Math.abs(b.v[1]) * 0.25 + 2.6, b.v[2] * 0.22];
    }
    b.w = [0, 0, 0];
    pl.act.done = true; pl.lastHitT = this.time; pl.lastHitKind = 'block';
    this.registerTouch(pl, 'block');
    this.emit({ type: 'hit', kind: 'block', stuff, pid: pl.id, power: stuff ? 0.9 : 0.4, p: b.p.slice(), speed: Math.hypot(...b.v) });
  }

  checkBody(pl) {
    const b = this.ball;
    if (pl.bodyCd > 0 || this.time - pl.lastHitT < 0.35) return;
    const [x, y, z] = b.p;
    const cy = clamp(y, pl.y + 0.25, pl.y + 1.65);
    const dx = x - pl.x, dy = y - cy, dz = z - pl.z;
    const d = Math.hypot(dx, dy, dz);
    const R = PLAYER.radius * 0.9 + BALL_R;
    if (d >= R || d < 1e-6) return;
    const n = [dx / d, dy / d, dz / d];
    const vn = b.v[0] * n[0] + b.v[1] * n[1] + b.v[2] * n[2];
    if (vn >= 0) return;
    b.v = [(b.v[0] - 1.6 * vn * n[0]) * 0.55, (b.v[1] - 1.6 * vn * n[1]) * 0.55, (b.v[2] - 1.6 * vn * n[2]) * 0.55];
    b.p = [pl.x + n[0] * R, cy + n[1] * R, pl.z + n[2] * R];
    pl.bodyCd = 0.4; pl.lastHitT = this.time; pl.lastHitKind = 'body';
    this.registerTouch(pl, 'body');
    this.emit({ type: 'hit', kind: 'body', pid: pl.id, power: 0.3, p: b.p.slice(), speed: Math.hypot(...b.v) });
  }

  // ---------- helpers for tutorial / practice ----------
  feedBall(from, target, T, spin = [0, 0, 0], lastTouchSide = -1) {
    const b = this.ball;
    b.held = null; b.tossed = false; b.dead = false;
    b.p = from.slice(); b.w = spin.slice(); b.v = solveLaunch(from, target, T, spin);
    b.lastTouch = { pid: -1, side: lastTouchSide, kind: 'feed' };
    b.touchSide = lastTouchSide; b.touches = 0; b.side = from[2] > 0 ? 1 : -1; b.hitId++;
    this.state = 'free';
    this.emit({ type: 'hit', kind: 'feed', pid: -1, power: 0.4, p: from.slice(), speed: Math.hypot(...b.v) });
  }

  // predicted landing point of the ball (for the on-court landing marker)
  landingPoint() {
    const b = this.ball;
    if (b.held != null || b.dead) return null;
    const r = predict(b.p, b.v, b.w, 4, null, 1 / 60);
    return r && r.ground ? r.p : null;
  }

  // ---------- network snapshot ----------
  snapshot() {
    const b = this.ball;
    const r = (n) => Math.round(n * 1000) / 1000;
    return {
      tm: r(this.time), st: this.state, stT: r(this.stateT), pa: this.paused,
      b: { p: b.p.map(r), v: b.v.map(r), w: b.w.map(r), h: b.held, ts: b.touchSide, tc: b.touches, d: b.dead },
      pl: this.players.map((p) => [p.id, r(p.x), r(p.y), r(p.z), r(p.vx + p.bvx), r(p.vz + p.bvz), p.anim, r(p.animT), p.onGround ? 1 : 0, p.serveHold != null ? r(this.servePowerPreview(p)) : 0]),
      m: this.match.toJSON(),
      lp: this.lastPoint,
    };
  }
}
