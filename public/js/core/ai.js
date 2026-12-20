// Computer opponent. It plays through exactly the same input API as a human
// (joystick vector + button presses), so it obeys the same physics, reach and rules.
import { DIFFICULTY, PLAYER, COURT } from './constants.js';
import { predict, clamp } from './physics.js';

const HEIGHT = { pass: 0.85, set: 2.15, spike: 2.95 };

export class BotBrain {
  constructor(game, pl, diff = 'medium') {
    this.g = game; this.pl = pl; this.diff = diff; this.d = DIFFICULTY[diff];
    this.reset();
  }
  reset() { this.plan = null; this.seen = -1; this.noticeAt = 0; this.serve = null; this.pl.aim = null; }
  r() { return this.g.rng(); }
  gauss() { return (this.r() + this.r() + this.r() - 1.5) * 1.2; }

  update() {
    const g = this.g, pl = this.pl;
    pl.speedMul = this.d.speed / PLAYER.runSpeed;
    pl.powerMul = 0.55 + 0.5 * this.d.spikePower;
    if (g.paused) return;
    if (g.state === 'serve') return this.serveLogic();
    if (g.state === 'rally') return this.rallyLogic();
    this.plan = null; this.serve = null;
    if (g.state === 'point' || g.state === 'countdown') this.steer(this.receivePos());
    else g.setInput(pl.id, 0, 0);
  }

  // drive the joystick toward a world position; returns remaining distance
  steer(t, full = false) {
    const pl = this.pl, s = pl.side;
    const dx = t[0] - pl.x, dz = t[1] - pl.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.05) { this.g.setInput(pl.id, 0, 0); return d; }
    const m = full ? 1 : clamp(d / 0.45, 0, 1);
    const wx = (dx / d) * m, wz = (dz / d) * m;
    this.g.setInput(pl.id, wx * s, -wz * s);
    return d;
  }

  front() {
    // in 2v2 the player nearer to the net is the blocker
    const mates = this.g.teammates(this.pl);
    return mates.every((m) => Math.abs(m.z) >= Math.abs(this.pl.z) - 0.01);
  }

  receivePos() {
    const g = this.g, pl = this.pl, s = pl.side;
    if (g.teamSize === 1) return [0, s * 6.0];
    const srv = g.server;
    if (srv && srv.team === pl.team && srv !== pl) return [0, s * 2.2];
    return [(pl.slot ? 1.8 : -1.8) * s, s * 5.6];
  }
  basePos() {
    const g = this.g, pl = this.pl, s = pl.side;
    const follow = this.diff === 'easy' ? 0.15 : 0.35;
    if (g.teamSize === 1) return [g.ball.p[0] * follow, s * 5.2];
    return this.front() ? [g.ball.p[0] * 0.5, s * 1.6] : [g.ball.p[0] * follow, s * 5.6];
  }

  // pick where to send an attack / free ball: away from the nearest opponent
  attackAim(kind) {
    const g = this.g, pl = this.pl, s = pl.side;
    const opps = g.players.filter((p) => p.team !== pl.team);
    const scale = kind === 'spike' ? 3.8 : 3.4;
    if (opps.length && this.r() < this.d.aimSmart) {
      const o = opps.reduce((a, b) => (Math.abs(a.x) < Math.abs(b.x) ? a : b));
      const tx = (o.x > 0 ? -1 : 1) * (2.6 + this.r() * 1.0);
      const deep = Math.abs(o.z) < 5;
      return { jx: clamp((tx - pl.x * 0.3) / (scale * s), -1, 1), jy: kind === 'spike' ? (deep ? -0.7 : 0.7) : 1 };
    }
    return { jx: this.r() * 2 - 1, jy: kind === 'spike' ? [-0.7, 0, 0.7][(this.r() * 3) | 0] : 1 };
  }

  // ---------------- serving ----------------
  serveLogic() {
    const g = this.g, pl = this.pl, b = g.ball, s = pl.side, f = -s;
    if (g.server !== pl) { this.steer(this.receivePos()); return; }
    if (!this.serve) {
      const p = this.r(), sp = this.d.serve;
      const type = p < sp.under ? 'under' : p < sp.under + sp.over ? 'over' : 'jump';
      const aim = this.attackAim('spike');
      aim.jy = clamp(aim.jy, -0.6, 0.6) * (this.r() < 0.5 ? 1 : 0);
      this.serve = { type, t0: g.time + 0.9 + this.r() * 1.1, stage: 0, aim, pressed: false, jumped: false,
        power: clamp(this.d.servePower + (this.r() - 0.5) * 0.2, 0.3, 1) };
    }
    const sv = this.serve;
    pl.aim = sv.aim;
    if (sv.stage === 0) {
      const spot = [s * 1.5, s * (sv.type === 'jump' ? 11.3 : 9.7)];
      const d = this.steer(spot);
      if (g.time >= sv.t0 && d < 0.15) {
        if (sv.type === 'under') { g.press(pl.id, 'serve'); sv.stage = 1; sv.rel = g.time + 0.25; }
        else {
          if (sv.type === 'jump') g.setInput(pl.id, 0, 1);
          if (g.press(pl.id, 'throw')) { sv.stage = 2; sv.pressed = false; sv.jumped = false; }
        }
      }
    } else if (sv.stage === 1) {
      if (g.time >= sv.rel) { g.release(pl.id, 'serve', sv.power); sv.stage = 9; }
    } else if (sv.stage === 2) {
      if (b.held === pl.id) { sv.stage = 0; sv.t0 = g.time + 0.4; return; } // dropped toss
      const h = sv.type === 'jump' ? 3.0 : 2.3;
      const r = predict(b.p, b.v, b.w, 2, (t, p, v) => v[1] < 0 && p[1] <= h);
      if (!r) return;
      const stand = [r.p[0] - s * 0.15, r.p[2] - f * 0.3];
      if (sv.type === 'jump') {
        if (pl.onGround && !sv.jumped) {
          this.steer(stand, r.t > 0.4);
          if (r.t <= 0.37) { g.press(pl.id, 'jump'); sv.jumped = true; }
        } else if (!sv.pressed && !pl.onGround) {
          g.press(pl.id, 'serve'); g.release(pl.id, 'serve', sv.power); sv.pressed = true;
        }
      } else {
        this.steer(stand);
        if (!sv.pressed && r.t <= 0.12) { g.press(pl.id, 'serve'); g.release(pl.id, 'serve', sv.power); sv.pressed = true; }
      }
    }
  }

  // ---------------- rally ----------------
  rallyLogic() {
    const g = this.g, b = g.ball;
    if (b.hitId !== this.seen) {
      this.seen = b.hitId; this.plan = null;
      this.noticeAt = g.time + this.d.reaction * (0.6 + 0.8 * this.r());
    }
    if (g.time < this.noticeAt) { if (this.plan) this.exec(); return; }
    if (!this.plan) this.plan = this.makePlan();
    this.exec();
  }

  standFor(kind, p) {
    const s = this.pl.side, f = -s;
    let st;
    if (kind === 'pass') st = [p[0], p[2] - f * 0.45];
    else if (kind === 'set') st = [p[0], p[2] - f * 0.2];
    else st = [p[0] - s * 0.15, p[2] - f * 0.35];
    if (st[1] * s < PLAYER.netGap) st[1] = s * PLAYER.netGap;
    return st;
  }

  makePlan() {
    const g = this.g, b = g.ball, pl = this.pl, s = pl.side, d = this.d;
    const land = predict(b.p, b.v, b.w, 5, null, 1 / 60);
    if (!land || land.p[2] * s <= 0) return this.defendPlan();
    const touches = b.touchSide === s ? b.touches : 0;
    const lt = b.lastTouch;

    // 2v2: who takes this ball?
    const mates = g.teammates(pl);
    const iTouchedLast = lt && lt.pid === pl.id && lt.side === s && touches > 0;
    if (iTouchedLast && mates.length) return this.supportPlan(mates[0]);

    // let balls that are going out drop
    if (touches === 0 && lt && lt.side !== s) {
      const out = Math.abs(land.p[0]) > COURT.halfW + 0.2 || Math.abs(land.p[2]) > COURT.halfL + 0.2;
      if (out && this.r() < d.smartLeave) return { type: 'leave' };
    }

    let order;
    if (touches === 0) order = ['pass'];
    else if (touches === 1) order = this.r() < d.attackChance ? ['set', 'pass'] : ['setOver', 'passOver'];
    else order = this.r() < d.attackChance ? ['spike', 'setOver', 'passOver'] : ['setOver', 'passOver'];
    if (touches === 0 && this.r() > d.attackChance + 0.55) order = ['passOver'];

    const speed = PLAYER.runSpeed * pl.speedMul;
    let choice = null;
    for (const o of order) {
      const kind = o.startsWith('set') ? 'set' : o.startsWith('pass') ? 'pass' : 'spike';
      const h = HEIGHT[kind];
      const r = predict(b.p, b.v, b.w, 4, (t, p, v) => p[2] * s > 0.15 && v[1] < 0 && p[1] <= h);
      if (!r) continue;
      const stand = this.standFor(kind, r.p);
      const need = Math.hypot(stand[0] - pl.x, stand[1] - pl.z) / speed + (kind === 'spike' ? 0.15 : 0);
      if (need <= r.t + 0.2 || o === order[order.length - 1]) { choice = { o, kind, r, stand }; break; }
    }
    if (!choice) return { type: 'leave' };

    // a closer team-mate takes it
    for (const m of mates) {
      if (lt && lt.pid === m.id && touches > 0) continue;
      const dm = Math.hypot(choice.stand[0] - m.x, choice.stand[1] - m.z);
      const dme = Math.hypot(choice.stand[0] - pl.x, choice.stand[1] - pl.z);
      if (dm + 0.3 < dme) return this.supportPlan(m);
    }

    const noise = d.predictNoise * 0.45;
    choice.stand[0] += this.gauss() * noise; choice.stand[1] += this.gauss() * noise;
    let aim;
    if (choice.o === 'spike') aim = this.attackAim('spike');
    else if (choice.o.endsWith('Over')) aim = this.attackAim('over');
    else if (choice.kind === 'set' && mates.length) aim = { jx: clamp((mates[0].x - pl.x * 0.4) / (3.2 * s), -1, 1), jy: 0 };
    else aim = { jx: 0, jy: 0 };
    return {
      type: 'play', kind: choice.kind, t: g.time + choice.r.t, stand: choice.stand, aim,
      whiff: this.r() < d.mistake, jumped: false, pressed: false,
    };
  }

  supportPlan(mate) {
    const s = this.pl.side;
    const pos = Math.abs(mate.z) > 3.5 ? [clamp(-mate.x * 0.3, -2, 2), s * 2.2] : [clamp(-mate.x * 0.5, -3, 3), s * 5.4];
    return { type: 'support', pos };
  }

  defendPlan() {
    const g = this.g, b = g.ball, s = this.pl.side, d = this.d;
    const lt = b.lastTouch;
    const oppTouches = b.touchSide === -s ? b.touches : 0;
    const attackComing = b.p[2] * s < 0 && (oppTouches >= 2 || (lt && lt.kind === 'set' && lt.side === -s) || (this.diff === 'hard' && oppTouches >= 1));
    if (attackComing && (g.teamSize === 1 || this.front())) {
      const r = predict(b.p, b.v, b.w, 3, (t, p, v) => v[1] < 0 && p[1] <= 2.95);
      if (r && Math.abs(r.p[2]) < 3.2 && Math.abs(r.p[0]) < COURT.halfW + 0.3 && this.r() < d.blockChance) {
        const lead = 0.3 + (this.diff === 'hard' ? 0.02 : this.gauss() * 0.07);
        return { type: 'block', x: r.p[0], t: g.time + r.t, lead, jumped: false };
      }
    }
    return { type: 'base' };
  }

  exec() {
    const g = this.g, pl = this.pl, p = this.plan;
    if (!p) return;
    switch (p.type) {
      case 'leave': this.steer([pl.x, pl.z]); return;
      case 'support': this.steer(p.pos); return;
      case 'base': this.steer(this.basePos()); return;
      case 'block': {
        this.steer([p.x, pl.side * (PLAYER.netGap + 0.02)], true);
        const tl = p.t - g.time;
        if (pl.onGround && !p.jumped && tl <= p.lead) {
          g.press(pl.id, 'block'); g.press(pl.id, 'jump'); p.jumped = true;
        }
        if (p.jumped && pl.onGround && g.time - p.t > 0.4) this.plan = { type: 'base' };
        return;
      }
      case 'play': {
        const tl = p.t - g.time;
        if (pl.onGround) this.steer(p.stand, p.kind === 'spike' && tl > 0.5);
        if (tl < -0.6) { this.plan = null; return; } // missed it, re-plan
        if (p.whiff) return;
        pl.aim = p.aim;
        if (p.kind === 'spike') {
          if (pl.onGround && !p.jumped && tl <= 0.37) { if (g.press(pl.id, 'jump')) p.jumped = true; else if (tl < 0.1) p.kind = 'set'; }
          if (!pl.onGround && !p.pressed) p.pressed = g.press(pl.id, 'spike');
        } else if (!p.pressed && tl <= 0.14) p.pressed = g.press(pl.id, p.kind);
      }
    }
  }
}
